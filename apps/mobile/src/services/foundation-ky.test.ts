import type { PortableHostResources } from '@/foundation/host-session-port';
import type {
  AuthProvider,
  AuthSnapshot,
  NetworkRequest,
  NetworkResponse,
} from '@foundation/network';
import type { IdentityTicket, LiteIdentity } from '@foundation/session/lite';
import type { QueryClient } from '@tanstack/react-query';

import {
  createNetworkClient,
  NetworkClient,
  NetworkError,
} from '@foundation/network';
import { describe, expect, jest, test } from '@jest/globals';

import {
  createBusinessKyClient,
  createKyNetworkTransport,
} from './foundation-ky';

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_SERVICE_UNAVAILABLE = 503;
const RETRY_MAX_TWO = 2;
const EXPECTED_THREE_ATTEMPTS = 3;
const EXPECTED_FOUR_FETCH_CALLS = 4;
const DEFAULT_TIMEOUT_MS = 2000;

function createJsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, {
    headers,
    status,
  });
}

function createMockResources(options?: {
  onRequest?: (
    input: NetworkRequest,
    signal?: AbortSignal,
  ) => Promise<NetworkResponse<unknown>>;
}): {
  controller: AbortController;
  requests: { input: NetworkRequest; signal?: AbortSignal }[];
  resources: PortableHostResources;
  revokeSession: () => void;
} {
  const controller = new AbortController();
  const requests: { input: NetworkRequest; signal?: AbortSignal }[] = [];
  let currentGeneration = 1;

  const identity: LiteIdentity = Object.freeze({
    environment: 'development',
    generation: currentGeneration,
    installation: 'install-1',
  });

  const makeTicket = (): IdentityTicket =>
    Object.freeze({
      identity: Object.freeze({
        ...identity,
        generation: currentGeneration,
      }),
      realm: Object.freeze({
        processNonce: 'boot-1',
        realmId: `realm-${currentGeneration}`,
      }),
    });

  const resources: PortableHostResources = {
    assertCurrent(ticket) {
      if (
        controller.signal.aborted ||
        ticket.identity.generation !== currentGeneration
      ) {
        throw new Error('session-lite-stale');
      }
    },
    capture() {
      if (controller.signal.aborted) {
        throw new Error('session-lite-stale');
      }
      return makeTicket();
    },
    identity,
    identityKey: '["install-1","development",1]',
    openStorage() {
      return Promise.reject(new Error('unused-in-test'));
    },
    ownDisposable(resource) {
      return {
        dispose: async () => {
          await resource.dispose();
        },
      };
    },
    query: {} as QueryClient,
    async request(input, signal) {
      requests.push({ input, signal });
      if (options?.onRequest) {
        return options.onRequest(input, signal);
      }
      return {
        attempts: 1,
        data: { ok: true, path: input.path },
        headers: { 'x-mock': '1' },
        requestId: 'network:1:1',
        status: HTTP_OK,
      };
    },
    resourceProtocol: 'lite-1',
    signal: controller.signal,
    transfer() {
      return Promise.reject(new Error('unused-in-test'));
    },
  };

  return {
    controller,
    requests,
    resources,
    revokeSession() {
      currentGeneration += 1;
      controller.abort();
    },
  };
}

function createTextResponse(
  body: string,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, {
    headers,
    status,
  });
}

function toRequest(input: Request | string | URL): Request {
  if (input instanceof Request) {
    return input;
  }
  return new Request(typeof input === 'string' ? input : input.toString());
}

describe('createKyNetworkTransport', () => {
  test('rejects nativeSession: true before calling fetch', async () => {
    const fetchMock = jest.fn<typeof fetch>();
    const transport = createKyNetworkTransport({ fetch: fetchMock });
    const controller = new AbortController();

    await expect(
      transport(
        {
          headers: {},
          method: 'GET',
          nativeSession: true,
          requestId: 'network:1:1',
          url: 'https://api.example.com/profile',
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({
      code: 'auth',
      name: 'NetworkError',
      requestId: 'network:1:1',
    });

    expect(fetchMock).not.toHaveBeenCalled();

    const client = new NetworkClient({
      auth: {
        capture: () => ({
          generation: 1,
          nativeSession: true,
          scopeId: 'scope-1',
        }),
        isCurrent: () => true,
        refresh: () =>
          Promise.resolve({
            generation: 1,
            nativeSession: true,
            scopeId: 'scope-1',
          }),
      },
      context: () => ({
        baseUrl: 'https://api.example.com',
        environmentId: 'development',
        moduleId: 'user',
        sessionId: 'session-1',
      }),
      transport,
    });

    await expect(
      client.request({ path: '/profile' }).promise,
    ).rejects.toMatchObject({
      code: 'auth',
      name: 'NetworkError',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('normalizes lowercase response headers, bodyText, credentials, and redirect policy', async () => {
    let observedBodyText: string | undefined;
    let observedRequest: Request | undefined;
    const fetchMock = jest.fn<typeof fetch>(async (input) => {
      observedRequest = toRequest(input);
      observedBodyText = await observedRequest.text();
      return createTextResponse('{"id":42}', HTTP_CREATED, {
        'X-Custom-Header': 'alpha',
        'X-Trace-Id': 'trace-9',
      });
    });

    const transport = createKyNetworkTransport({ fetch: fetchMock });
    const controller = new AbortController();

    const response = await transport(
      {
        body: '{"name":"alice"}',
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        requestId: 'network:1:2',
        url: 'https://api.example.com/users',
      },
      controller.signal,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(observedRequest?.method).toBe('POST');
    expect(observedRequest?.credentials).toBe('omit');
    expect(observedRequest?.redirect).toBe('error');
    expect(observedBodyText).toBe('{"name":"alice"}');
    expect(response).toEqual({
      bodyText: '{"id":42}',
      headers: {
        'content-type': 'text/plain;charset=UTF-8',
        'x-custom-header': 'alpha',
        'x-trace-id': 'trace-9',
      },
      status: HTTP_CREATED,
    });
  });

  test('disables ky internal retries and throwHttpErrors so NetworkClient owns error normalization and retries', async () => {
    let attemptCount = 0;
    const fetchMock = jest.fn<typeof fetch>(() => {
      attemptCount += 1;
      if (attemptCount <= RETRY_MAX_TWO) {
        return Promise.resolve(
          createJsonResponse(
            { error: 'unavailable' },
            HTTP_SERVICE_UNAVAILABLE,
          ),
        );
      }
      return Promise.resolve(createJsonResponse({ ok: true }, HTTP_OK));
    });

    const client = createNetworkClient({
      context: () => ({
        baseUrl: 'https://api.example.com',
        environmentId: 'development',
        moduleId: 'catalog',
        sessionId: 'session-1',
      }),
      timeoutMs: DEFAULT_TIMEOUT_MS,
      transport: createKyNetworkTransport({ fetch: fetchMock }),
    });

    // Without NetworkClient retry policy, 4xx/5xx returns cleanly once without ky retrying.
    const singleFetch = jest.fn<typeof fetch>(() =>
      Promise.resolve(createJsonResponse({ error: 'missing' }, HTTP_NOT_FOUND)),
    );
    const singleClient = createNetworkClient({
      context: () => ({
        baseUrl: 'https://api.example.com',
        environmentId: 'development',
        moduleId: 'catalog',
        sessionId: 'session-1',
      }),
      transport: createKyNetworkTransport({ fetch: singleFetch }),
    });

    await expect(
      singleClient.request({ path: '/missing' }).promise,
    ).rejects.toMatchObject({
      code: 'http',
      name: 'NetworkError',
      status: HTTP_NOT_FOUND,
    });
    expect(singleFetch).toHaveBeenCalledTimes(1);

    // With NetworkClient retry policy, exact retry count is owned by NetworkClient (no double retry).
    const response = await client.request<{ ok: boolean }>({
      path: '/items',
      retry: {
        baseDelayMs: 1,
        maxRetries: RETRY_MAX_TWO,
        statuses: [HTTP_SERVICE_UNAVAILABLE],
      },
    }).promise;

    expect(response.status).toBe(HTTP_OK);
    expect(response.data).toEqual({ ok: true });
    expect(response.attempts).toBe(EXPECTED_THREE_ATTEMPTS);
    expect(fetchMock).toHaveBeenCalledTimes(EXPECTED_THREE_ATTEMPTS);
  });

  test('401 triggers NetworkClient single-flight auth refresh without ky double-retrying', async () => {
    let token = 'Bearer stale-token';
    let refreshCalls = 0;

    const fetchMock = jest.fn<typeof fetch>((input) => {
      const request = toRequest(input);
      if (request.headers.get('authorization') === 'Bearer fresh-token') {
        return Promise.resolve(createJsonResponse({ ok: true }, HTTP_OK));
      }
      return Promise.resolve(
        createJsonResponse({ error: 'unauthorized' }, HTTP_UNAUTHORIZED),
      );
    });

    const authProvider: AuthProvider = {
      capture: (): AuthSnapshot => ({
        authorization: token,
        generation: 1,
        scopeId: 'account-1',
      }),
      isCurrent: () => true,
      refresh: async (): Promise<AuthSnapshot> => {
        refreshCalls += 1;
        await Promise.resolve();
        token = 'Bearer fresh-token';
        return {
          authorization: token,
          generation: 1,
          scopeId: 'account-1',
        };
      },
    };

    const client = createNetworkClient({
      auth: authProvider,
      context: () => ({
        baseUrl: 'https://api.example.com',
        environmentId: 'development',
        moduleId: 'user',
        sessionId: 'session-1',
      }),
      timeoutMs: DEFAULT_TIMEOUT_MS,
      transport: createKyNetworkTransport({ fetch: fetchMock }),
    });

    const [first, second] = await Promise.all([
      client.request<{ ok: boolean }>({ path: '/me' }).promise,
      client.request<{ ok: boolean }>({ path: '/settings' }).promise,
    ]);

    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(EXPECTED_FOUR_FETCH_CALLS);
    expect(first.attempts).toBe(RETRY_MAX_TWO);
    expect(second.attempts).toBe(RETRY_MAX_TWO);
    expect(first.data).toEqual({ ok: true });
    expect(second.data).toEqual({ ok: true });
  });

  test('AbortSignal cancellation aborts underlying ky/fetch request immediately', async () => {
    let observedSignal: AbortSignal | undefined;
    let rejectInFlight: ((reason?: unknown) => void) | undefined;

    const fetchMock = jest.fn<typeof fetch>(
      (input) =>
        new Promise<Response>((_resolve, reject) => {
          const request = toRequest(input);
          observedSignal = request.signal;
          rejectInFlight = reject;
          request.signal.addEventListener(
            'abort',
            () => {
              reject(new Error('aborted-by-signal'));
            },
            { once: true },
          );
        }),
    );

    const client = createNetworkClient({
      context: () => ({
        baseUrl: 'https://api.example.com',
        environmentId: 'development',
        moduleId: 'feed',
        sessionId: 'session-1',
      }),
      timeoutMs: DEFAULT_TIMEOUT_MS,
      transport: createKyNetworkTransport({ fetch: fetchMock }),
    });

    const task = client.request({ path: '/feed' });

    // Wait one microtask so ky enters fetchMock.
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(observedSignal?.aborted).toBe(false);

    task.cancel();

    expect(observedSignal?.aborted).toBe(true);
    await expect(task.promise).rejects.toBeInstanceOf(NetworkError);
    await expect(task.promise).rejects.toMatchObject({
      code: 'cancelled',
      name: 'NetworkError',
    });

    // Ensure no dangling rejection handler warning if fetch didn't settle via listener.
    rejectInFlight?.(new Error('cleanup'));
  });

  test('already-aborted signal rejects without calling fetch', async () => {
    const fetchMock = jest.fn<typeof fetch>();
    const transport = createKyNetworkTransport({ fetch: fetchMock });
    const controller = new AbortController();
    controller.abort();

    await expect(
      transport(
        {
          headers: {},
          method: 'GET',
          requestId: 'network:1:9',
          url: 'https://api.example.com/ping',
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({
      code: 'cancelled',
      name: 'NetworkError',
      requestId: 'network:1:9',
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('createBusinessKyClient', () => {
  test('routes requests through PortableHostResources.request with ky ergonomics', async () => {
    const { requests, resources } = createMockResources({
      onRequest: (input) =>
        Promise.resolve({
          attempts: 1,
          data:
            input.responseType === 'text'
              ? 'hello-text'
              : { id: 7, method: input.method, path: input.path },
          headers: { 'content-type': 'application/json' },
          requestId: 'network:2:1',
          status: HTTP_OK,
        }),
    });

    const api = createBusinessKyClient(resources, {
      headers: {
        Accept: 'application/json',
        'X-Client': 'mobile',
      },
      prefixPath: '/api/v1/',
    });

    const user = await api
      .get('users/7', {
        headers: { 'X-Client': undefined, 'X-Trace': 't-1' },
        searchParams: new URLSearchParams({ expand: 'profile' }),
      })
      .json<{ id: number; method: string; path: string }>();

    expect(user).toEqual({
      id: 7,
      method: 'GET',
      path: '/api/v1/users/7',
    });

    const created = await api
      .extend({ prefixPath: '/api/v2' })
      .post('/orders', {
        idempotencyKey: 'idem-1',
        json: { sku: 'book-1' },
      })
      .networkResponse<{ method: string; path: string }>();

    expect(created.status).toBe(HTTP_OK);
    expect(created.data).toEqual({
      id: 7,
      method: 'POST',
      path: '/api/v2/orders',
    });

    const plainText = await api.get('health').text();
    expect(plainText).toBe('hello-text');

    expect(requests).toHaveLength(EXPECTED_THREE_ATTEMPTS);
    expect(requests[0]?.input).toEqual({
      headers: {
        Accept: 'application/json',
        'X-Trace': 't-1',
      },
      method: 'GET',
      path: '/api/v1/users/7',
      query: { expand: 'profile' },
      responseType: 'json',
    });
    expect(requests[1]?.input).toEqual({
      headers: {
        Accept: 'application/json',
        'X-Client': 'mobile',
      },
      idempotencyKey: 'idem-1',
      json: { sku: 'book-1' },
      method: 'POST',
      path: '/api/v2/orders',
    });
    expect(requests[2]?.input).toEqual({
      headers: {
        Accept: 'application/json',
        'X-Client': 'mobile',
      },
      method: 'GET',
      path: '/api/v1/health',
      responseType: 'text',
    });
  });

  test('propagates session cancellation and rejects when session realm becomes stale', async () => {
    let observedSignal: AbortSignal | undefined;
    const { resources, revokeSession } = createMockResources({
      onRequest: (_input, signal) =>
        new Promise((_resolve, reject) => {
          observedSignal = signal;
          signal?.addEventListener(
            'abort',
            () => {
              reject(new NetworkError('cancelled', 'network:3:1'));
            },
            { once: true },
          );
        }),
    });

    const callerController = new AbortController();
    const api = createBusinessKyClient(resources);
    const pending = api
      .get('/users/1', { signal: callerController.signal })
      .json();

    await Promise.resolve();
    await Promise.resolve();

    expect(observedSignal?.aborted).toBe(false);

    revokeSession();

    expect(observedSignal?.aborted).toBe(true);
    await expect(pending).rejects.toMatchObject({
      code: 'cancelled',
      name: 'NetworkError',
    });

    await expect(api.get('/users/2').json()).rejects.toThrow(
      'session-lite-stale',
    );
  });

  test('caller AbortSignal cancels in-flight request and post-response realm change fails closed', async () => {
    let observedSignal: AbortSignal | undefined;
    const { resources, revokeSession } = createMockResources({
      onRequest: (_input, signal) =>
        new Promise((resolve, reject) => {
          observedSignal = signal;
          if (signal?.aborted) {
            reject(new NetworkError('cancelled', 'network:4:1'));
            return;
          }
          const timer = setTimeout(() => {
            resolve({
              attempts: 1,
              data: { ok: true },
              headers: {},
              requestId: 'network:4:1',
              status: HTTP_OK,
            });
          }, DEFAULT_TIMEOUT_MS);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new NetworkError('cancelled', 'network:4:1'));
            },
            { once: true },
          );
        }),
    });

    const callerController = new AbortController();
    const api = createBusinessKyClient(resources);
    const pending = api
      .get('/users/3', { signal: callerController.signal })
      .json();

    await Promise.resolve();
    await Promise.resolve();

    expect(observedSignal?.aborted).toBe(false);
    callerController.abort();
    expect(observedSignal?.aborted).toBe(true);

    await expect(pending).rejects.toMatchObject({
      code: 'cancelled',
      name: 'NetworkError',
    });

    // Simulate realm change occurring right as an un-aborted request resolves.
    const lateMock = createMockResources({
      onRequest: () => {
        lateMock.revokeSession();
        return Promise.resolve({
          attempts: 1,
          data: { ok: true },
          headers: {},
          requestId: 'network:5:1',
          status: HTTP_OK,
        });
      },
    });
    const lateApi = createBusinessKyClient(lateMock.resources);
    await expect(lateApi.get('/users/4').json()).rejects.toThrow(
      'session-lite-stale',
    );

    revokeSession();
  });
});
