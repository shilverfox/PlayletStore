import type { PortableHostResources } from '@/foundation/host-session-port';
import type {
  NetworkRequest,
  NetworkResponse,
  NetworkTransport,
  RetryPolicy,
  TransportRequest,
  TransportResponse,
} from '@foundation/network';
import type { KyInstance } from 'ky';

import { NetworkError } from '@foundation/network';
import ky from 'ky';

export type BusinessHeaderInit = Readonly<Record<string, string | undefined>>;

export type BusinessKyClient = ((
  path: string,
  options?: BusinessRequestOptions,
) => BusinessResponsePromise) &
  Readonly<{
    delete: (
      path: string,
      options?: BusinessRequestOptions,
    ) => BusinessResponsePromise;
    extend: (overrides: BusinessKyClientOptions) => BusinessKyClient;
    get: (
      path: string,
      options?: BusinessRequestOptions,
    ) => BusinessResponsePromise;
    head: (
      path: string,
      options?: BusinessRequestOptions,
    ) => BusinessResponsePromise;
    patch: (
      path: string,
      options?: BusinessRequestOptions,
    ) => BusinessResponsePromise;
    post: (
      path: string,
      options?: BusinessRequestOptions,
    ) => BusinessResponsePromise;
    put: (
      path: string,
      options?: BusinessRequestOptions,
    ) => BusinessResponsePromise;
  }>;

export type BusinessKyClientOptions = Readonly<{
  auth?: boolean;
  headers?: BusinessHeaderInit;
  prefixPath?: string;
  responseType?: NetworkRequest['responseType'];
  retry?: RetryPolicy;
}>;

export type BusinessQueryInit = Readonly<Record<string, BusinessQueryValue>>;

export type BusinessQueryValue = boolean | null | number | string | undefined;

export type BusinessRequestOptions = Readonly<{
  auth?: boolean;
  body?: string;
  headers?: BusinessHeaderInit;
  idempotencyKey?: string;
  json?: unknown;
  method?: string;
  prefixPath?: string;
  query?: BusinessQueryInit;
  responseType?: NetworkRequest['responseType'];
  retry?: RetryPolicy;
  searchParams?: BusinessQueryInit | URLSearchParams;
  signal?: AbortSignal;
}>;

export type BusinessResponsePromise = Promise<NetworkResponse<unknown>> &
  Readonly<{
    json: <T = unknown>() => Promise<T>;
    networkResponse: <T = unknown>() => Promise<NetworkResponse<T>>;
    text: () => Promise<string>;
  }>;

export type KyNetworkTransportOptions = Readonly<{
  credentials?: RequestInit['credentials'];
  fetch?: typeof fetch;
  kyInstance?: KyInstance;
  redirect?: RequestInit['redirect'];
}>;

const FORBIDDEN_HEADER_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Creates a `ky`-ergonomic business API client strictly bound to `PortableHostResources`.
 * Every request is routed through `resources.request`, inheriting Session realm fencing,
 * single-flight auth refresh, and immediate cancellation on realm change or logout.
 */
export function createBusinessKyClient(
  resources: PortableHostResources,
  defaultOptions: BusinessKyClientOptions = {},
): BusinessKyClient {
  const send = (
    path: string,
    requestOptions?: BusinessRequestOptions,
  ): BusinessResponsePromise => {
    let responseTypeOverride: NetworkRequest['responseType'] | undefined;
    let started = false;

    const promise = Promise.resolve().then(async () => {
      started = true;
      const ticket = resources.capture();
      const effectiveResponseType =
        responseTypeOverride ??
        requestOptions?.responseType ??
        defaultOptions.responseType;
      const networkRequest = buildNetworkRequest(
        path,
        defaultOptions,
        requestOptions,
        effectiveResponseType,
      );
      const linked = createLinkedAbortSignal(
        resources.signal,
        requestOptions?.signal,
      );
      try {
        const response = await resources.request(networkRequest, linked.signal);
        resources.assertCurrent(ticket);
        return response;
      } finally {
        linked.cleanup();
      }
    });

    const resolveWithMode = (
      mode: NetworkRequest['responseType'],
      overrideAllowed: boolean,
    ) => {
      if (overrideAllowed && !started) {
        responseTypeOverride = mode;
      }
      return promise;
    };

    return Object.assign(promise, {
      json: async <T = unknown>(): Promise<T> => {
        const response = await resolveWithMode('json', true);
        return response.data as T;
      },
      networkResponse: async <T = unknown>(): Promise<NetworkResponse<T>> => {
        const response = await promise;
        return response as NetworkResponse<T>;
      },
      text: async (): Promise<string> => {
        const response = await resolveWithMode('text', true);
        if (typeof response.data === 'string') {
          return response.data;
        }
        if (response.data === undefined) {
          return '';
        }
        return JSON.stringify(response.data);
      },
    });
  };

  const createMethodShortcut =
    (method: string) =>
    (path: string, options?: BusinessRequestOptions): BusinessResponsePromise =>
      send(path, { ...options, method });

  return Object.assign(send, {
    delete: createMethodShortcut('DELETE'),
    extend: (overrides: BusinessKyClientOptions): BusinessKyClient =>
      createBusinessKyClient(resources, {
        auth: overrides.auth ?? defaultOptions.auth,
        headers: mergeRequestHeaders(defaultOptions.headers, overrides.headers),
        prefixPath: overrides.prefixPath ?? defaultOptions.prefixPath,
        responseType: overrides.responseType ?? defaultOptions.responseType,
        retry: overrides.retry ?? defaultOptions.retry,
      }),
    get: createMethodShortcut('GET'),
    head: createMethodShortcut('HEAD'),
    patch: createMethodShortcut('PATCH'),
    post: createMethodShortcut('POST'),
    put: createMethodShortcut('PUT'),
  });
}

/**
 * Adapts `ky` as a single-send `@foundation/network` `NetworkTransport`.
 * Retries, auth refresh, timeouts, and error normalization remain solely with `NetworkClient`.
 * Requests carrying `nativeSession: true` are rejected before any JS HTTP I/O occurs.
 */
export function createKyNetworkTransport(
  options: KyNetworkTransportOptions = {},
): NetworkTransport {
  const baseClient = options.kyInstance ?? ky;
  const transportClient = baseClient.extend({
    credentials: options.credentials ?? 'omit',
    ...(options.fetch ? { fetch: options.fetch } : {}),
    redirect: options.redirect ?? 'error',
    retry: 0,
    throwHttpErrors: false,
    timeout: false,
  });

  return async (
    request: TransportRequest,
    signal: AbortSignal,
  ): Promise<TransportResponse> => {
    if (request.nativeSession) {
      throw new NetworkError('auth', request.requestId);
    }
    const isAborted = (): boolean => signal.aborted;
    if (isAborted()) {
      throw new NetworkError('cancelled', request.requestId);
    }

    let response: Response;
    try {
      response = await transportClient(request.url, {
        headers: request.headers,
        method: request.method,
        signal,
        ...(request.body === undefined ? {} : { body: request.body }),
      });
    } catch (error) {
      if (isAborted()) {
        throw new NetworkError('cancelled', request.requestId, {
          cause: error,
        });
      }
      throw error;
    }

    if (isAborted()) {
      throw new NetworkError('cancelled', request.requestId);
    }

    const headers = normalizeResponseHeaders(response.headers);
    let bodyText: string;
    try {
      bodyText = await response.text();
    } catch (error) {
      if (isAborted()) {
        throw new NetworkError('cancelled', request.requestId, {
          cause: error,
        });
      }
      throw error;
    }

    if (isAborted()) {
      throw new NetworkError('cancelled', request.requestId);
    }

    return {
      bodyText,
      headers,
      status: response.status,
    };
  };
}

function buildNetworkRequest(
  path: string,
  defaultOptions: BusinessKyClientOptions,
  requestOptions: BusinessRequestOptions | undefined,
  responseType: NetworkRequest['responseType'] | undefined,
): NetworkRequest {
  const effectivePrefix =
    requestOptions?.prefixPath ?? defaultOptions.prefixPath;
  const resolvedPath = joinRequestPath(effectivePrefix, path);
  const headers = mergeRequestHeaders(
    defaultOptions.headers,
    requestOptions?.headers,
  );
  const query = resolveQuery(
    requestOptions?.query,
    requestOptions?.searchParams,
  );
  const auth = requestOptions?.auth ?? defaultOptions.auth;
  const retry = requestOptions?.retry ?? defaultOptions.retry;

  return {
    ...(auth === undefined ? {} : { auth }),
    ...(requestOptions?.body === undefined
      ? {}
      : { body: requestOptions.body }),
    ...(headers === undefined ? {} : { headers }),
    ...(requestOptions?.idempotencyKey === undefined
      ? {}
      : { idempotencyKey: requestOptions.idempotencyKey }),
    ...(requestOptions?.json === undefined
      ? {}
      : { json: requestOptions.json }),
    ...(requestOptions?.method === undefined
      ? {}
      : { method: requestOptions.method }),
    path: resolvedPath,
    ...(query === undefined ? {} : { query }),
    ...(responseType === undefined ? {} : { responseType }),
    ...(retry === undefined ? {} : { retry }),
  };
}

function createLinkedAbortSignal(
  sessionSignal: AbortSignal,
  requestSignal?: AbortSignal,
): Readonly<{ cleanup: () => void; signal: AbortSignal }> {
  if (!requestSignal) {
    return { cleanup: () => {}, signal: sessionSignal };
  }
  const controller = new AbortController();
  const abort = () => {
    controller.abort();
  };
  if (sessionSignal.aborted || requestSignal.aborted) {
    controller.abort();
    return { cleanup: () => {}, signal: controller.signal };
  }
  sessionSignal.addEventListener('abort', abort, { once: true });
  requestSignal.addEventListener('abort', abort, { once: true });
  return {
    cleanup: () => {
      sessionSignal.removeEventListener('abort', abort);
      requestSignal.removeEventListener('abort', abort);
    },
    signal: controller.signal,
  };
}

function joinRequestPath(prefixPath: string | undefined, path: string): string {
  if (!prefixPath) {
    return path;
  }
  const base = prefixPath.replace(/\/+$/, '');
  const segment = path.replace(/^\/+/, '');
  if (!segment) {
    return base || '/';
  }
  return `${base}/${segment}`;
}

function mergeRequestHeaders(
  defaultHeaders?: BusinessHeaderInit,
  requestHeaders?: BusinessHeaderInit,
): Readonly<Record<string, string>> | undefined {
  if (!defaultHeaders && !requestHeaders) {
    return undefined;
  }
  const merged = new Map<string, { key: string; value: string }>();
  const apply = (source?: BusinessHeaderInit) => {
    if (!source) {
      return;
    }
    for (const [key, value] of Object.entries(source)) {
      const normalized = key.toLowerCase();
      if (value === undefined) {
        merged.delete(normalized);
      } else {
        merged.set(normalized, { key, value });
      }
    }
  };
  apply(defaultHeaders);
  apply(requestHeaders);

  if (merged.size === 0) {
    return undefined;
  }
  const output: Record<string, string> = {};
  for (const { key, value } of merged.values()) {
    if (!FORBIDDEN_HEADER_KEYS.has(key.toLowerCase())) {
      Object.defineProperty(output, key, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    }
  }
  return output;
}

function normalizeResponseHeaders(
  source: Headers,
): Readonly<Record<string, string>> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of source.entries()) {
    const lowerKey = key.toLowerCase();
    if (!FORBIDDEN_HEADER_KEYS.has(lowerKey)) {
      Object.defineProperty(normalized, lowerKey, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    }
  }
  return normalized;
}

function resolveQuery(
  query?: BusinessQueryInit,
  queryParameters?: BusinessQueryInit | URLSearchParams,
): BusinessQueryInit | undefined {
  if (query !== undefined && queryParameters !== undefined) {
    throw new Error('Cannot specify both query and searchParams');
  }
  if (query !== undefined) {
    return query;
  }
  if (queryParameters === undefined) {
    return undefined;
  }
  if (queryParameters instanceof URLSearchParams) {
    const entries: Record<string, string> = {};
    for (const [key, value] of queryParameters.entries()) {
      if (!FORBIDDEN_HEADER_KEYS.has(key)) {
        Object.defineProperty(entries, key, {
          configurable: true,
          enumerable: true,
          value,
          writable: true,
        });
      }
    }
    return entries;
  }
  return queryParameters;
}
