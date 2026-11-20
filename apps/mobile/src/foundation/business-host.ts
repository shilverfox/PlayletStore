import type {
  PortableHostResources,
  PortableHostSession,
  PortableHostSnapshot,
} from './host-session-port';
import type { HostServices } from './HostContext';
import type {
  BusinessHeaderInit,
  BusinessKyClient,
  BusinessKyClientOptions,
  BusinessRequestOptions,
  BusinessResponsePromise,
} from '@/services/foundation-ky';
import type { ConnectivityObserver } from '@foundation/connectivity';
import type { AppInfo } from '@foundation/environment';
import type { LifecycleCoordinator } from '@foundation/lifecycle';
import type { NetworkRequest, NetworkResponse } from '@foundation/network';
import type { PermissionProvider } from '@foundation/permissions';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { createBusinessKyClient } from '@/services/foundation-ky';

import { useHostServices } from './HostContext';

export type BusinessBundler = 'metro-js' | 'repack-federation';

export type BusinessHostView = Readonly<{
  api: BusinessKyClient;
  appInfo: AppInfo;
  bundler: BusinessBundler;
  connectivity?: ConnectivityObserver;
  identity: BusinessIdentity;
  lifecycle: LifecycleCoordinator;
  loadModule: BusinessModuleLoader;
  permissions: PermissionProvider;
  platform: BusinessPlatform;
}>;

export type BusinessIdentity = Readonly<{
  authenticated: boolean;
  environment: string;
  generation: null | number;
  identityKey: string;
}>;

export type BusinessModuleLoader = (
  moduleId: string,
) => Promise<BusinessModuleLoadResult>;

export type BusinessModuleLoaderInput = (moduleId: string) => Promise<unknown>;

export type BusinessModuleLoadResult = Readonly<{
  exports: unknown;
  identity?: string;
  moduleId: string;
}>;

export type BusinessModuleMap = Readonly<Record<string, () => unknown>>;

export type BusinessPlatform = 'android' | 'harmony' | 'ios';

export type CreateBusinessHostOptions = Readonly<{
  apiOptions?: BusinessKyClientOptions;
  bundler?: BusinessBundler;
  loadModule?: BusinessModuleLoaderInput;
  modules?: BusinessModuleMap;
  platform?: BusinessPlatform;
}>;

const FORBIDDEN_HEADER_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const MODULE_ID_PATTERN = /^[\dA-Za-z][\w./:-]{0,127}$/;

const noop = () => {};

/**
 * Projects `HostServices` into a platform-agnostic `BusinessHostView` suitable for
 * Android, iOS, and HarmonyOS business modules without exposing Re.Pack, Metro,
 * V2/V3, or Lite session internals.
 */
export function createBusinessHost(
  hostServices: HostServices,
  options: CreateBusinessHostOptions = {},
): BusinessHostView {
  return buildBusinessHost(hostServices, options);
}

/**
 * React hook returning a live `BusinessHostView` subscribed to host session
 * identity transitions without leaking HostServices internals.
 */
export function useBusinessHost(
  options?: CreateBusinessHostOptions,
): BusinessHostView {
  const hostServices = useHostServices();
  const session = hostServices.session;
  const subscribe = useCallback(
    (listener: () => void) => (session ? session.subscribe(listener) : noop),
    [session],
  );
  const getSnapshot = useCallback(() => session?.snapshot(), [session]);
  const sessionSnapshot = useSyncExternalStore(subscribe, getSnapshot);

  const apiOptions = options?.apiOptions;
  const bundler = options?.bundler;
  const loadModule = options?.loadModule;
  const modules = options?.modules;
  const platform = options?.platform;

  return useMemo(
    () =>
      buildBusinessHost(
        hostServices,
        { apiOptions, bundler, loadModule, modules, platform },
        sessionSnapshot,
      ),
    [
      apiOptions,
      bundler,
      hostServices,
      loadModule,
      modules,
      platform,
      sessionSnapshot,
    ],
  );
}

function buildBusinessHost(
  hostServices: HostServices,
  options: CreateBusinessHostOptions,
  snapshotOverride?: PortableHostSnapshot,
): BusinessHostView {
  const platform = resolvePlatform(hostServices, options.platform);
  const bundler: BusinessBundler =
    options.bundler ??
    (platform === 'harmony' ? 'metro-js' : 'repack-federation');

  const getSession = () => hostServices.session;
  const api = createSessionApiClient(getSession, options.apiOptions);
  const loadModule = createModuleLoader(getSession, options);

  return Object.freeze({
    api,
    appInfo: hostServices.appInfo,
    bundler,
    connectivity: hostServices.connectivity,
    get identity(): BusinessIdentity {
      return deriveBusinessIdentity(hostServices, snapshotOverride);
    },
    lifecycle: hostServices.lifecycle,
    loadModule,
    permissions: hostServices.permissions,
    platform,
  });
}

function createModuleLoader(
  getSession: () => PortableHostSession | undefined,
  options: CreateBusinessHostOptions,
): BusinessModuleLoader {
  return async (moduleId: string): Promise<BusinessModuleLoadResult> => {
    const resources = requireActiveResources(getSession);
    if (isSignalAborted(resources.signal)) {
      throw new Error('host-session-cancelled');
    }
    const validId = validateModuleId(moduleId);

    let loaded: unknown;
    if (options.loadModule) {
      loaded = await options.loadModule(validId);
    } else if (options.modules && Object.hasOwn(options.modules, validId)) {
      const entry = options.modules[validId];
      loaded = typeof entry === 'function' ? await entry() : entry;
    } else {
      throw new Error(`host-module-unknown:${validId}`);
    }

    if (
      isSignalAborted(resources.signal) ||
      getSession()?.snapshot().status === 'disposed'
    ) {
      throw new Error('host-session-stale-resource');
    }

    return normalizeModuleResult(validId, loaded);
  };
}

function createSessionApiClient(
  getSession: () => PortableHostSession | undefined,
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
      const resources = requireActiveResources(getSession);
      const client = createBusinessKyClient(resources, defaultOptions);
      const effectiveOptions =
        responseTypeOverride === undefined
          ? requestOptions
          : { ...requestOptions, responseType: responseTypeOverride };
      return await client(path, effectiveOptions);
    });

    const resolveWithMode = (mode: NetworkRequest['responseType']) => {
      if (!started) {
        responseTypeOverride = mode;
      }
      return promise;
    };

    return Object.assign(promise, {
      json: async <T = unknown>(): Promise<T> => {
        const response = await resolveWithMode('json');
        return response.data as T;
      },
      networkResponse: async <T = unknown>(): Promise<NetworkResponse<T>> => {
        const response = await promise;
        return response as NetworkResponse<T>;
      },
      text: async (): Promise<string> => {
        const response = await resolveWithMode('text');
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
      createSessionApiClient(getSession, {
        auth: overrides.auth ?? defaultOptions.auth,
        headers: mergeHeaders(defaultOptions.headers, overrides.headers),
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

function deriveBusinessIdentity(
  hostServices: HostServices,
  snapshotOverride?: PortableHostSnapshot,
): BusinessIdentity {
  const session = hostServices.session;
  if (!session) {
    return Object.freeze({
      authenticated: false,
      environment: '',
      // eslint-disable-next-line unicorn/no-null -- BusinessIdentity contract exposes null generation when session is absent.
      generation: null,
      identityKey: hostServices.sessionIdentityKey ?? '',
    });
  }

  const snapshot = snapshotOverride ?? session.snapshot();
  const authenticated =
    snapshot.status === 'ready' &&
    typeof snapshot.accountId === 'string' &&
    snapshot.accountId.length > 0;

  return Object.freeze({
    authenticated,
    environment: snapshot.environment ?? '',
    generation:
      typeof snapshot.generation === 'number'
        ? snapshot.generation
        : // eslint-disable-next-line unicorn/no-null -- BusinessIdentity contract exposes null when generation is unavailable.
          null,
    identityKey: snapshot.identityKey,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSignalAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function mergeHeaders(
  baseHeaders?: BusinessHeaderInit,
  overrideHeaders?: BusinessHeaderInit,
): Readonly<Record<string, string | undefined>> | undefined {
  if (!baseHeaders && !overrideHeaders) {
    return undefined;
  }
  const merged = new Map<string, { key: string; value: string | undefined }>();
  const apply = (source?: BusinessHeaderInit) => {
    if (!source) {
      return;
    }
    for (const [key, value] of Object.entries(source)) {
      const normalized = key.toLowerCase();
      if (!FORBIDDEN_HEADER_KEYS.has(normalized)) {
        merged.set(normalized, { key, value });
      }
    }
  };
  apply(baseHeaders);
  apply(overrideHeaders);
  const output: Record<string, string | undefined> = {};
  for (const { key, value } of merged.values()) {
    Object.defineProperty(output, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  }
  return output;
}

function normalizeModuleResult(
  moduleId: string,
  loaded: unknown,
): BusinessModuleLoadResult {
  if (loaded === undefined || (typeof loaded === 'object' && !loaded)) {
    throw new Error(`host-module-unknown:${moduleId}`);
  }
  if (isRecord(loaded) && 'exports' in loaded) {
    const resolvedId =
      typeof loaded.moduleId === 'string' && loaded.moduleId.length > 0
        ? loaded.moduleId
        : moduleId;
    return Object.freeze({
      exports: loaded.exports,
      ...(typeof loaded.identity === 'string'
        ? { identity: loaded.identity }
        : {}),
      moduleId: resolvedId,
    });
  }
  return Object.freeze({
    exports: loaded,
    moduleId,
  });
}

function requireActiveResources(
  getSession: () => PortableHostSession | undefined,
): PortableHostResources {
  const session = getSession();
  if (!session) {
    throw new Error('host-session-required');
  }
  if (session.snapshot().status === 'disposed') {
    throw new Error('host-session-disposed');
  }
  return session.resources();
}

function resolvePlatform(
  hostServices: HostServices,
  override?: BusinessPlatform,
): BusinessPlatform {
  if (override) {
    return override;
  }
  const infoPlatform = (hostServices.appInfo as Partial<AppInfo> | undefined)
    ?.platform;
  if (infoPlatform) {
    return infoPlatform;
  }
  return Platform.OS === 'android' ? 'android' : 'ios';
}

function validateModuleId(moduleId: unknown): string {
  if (
    typeof moduleId !== 'string' ||
    !MODULE_ID_PATTERN.test(moduleId) ||
    moduleId.includes('..')
  ) {
    throw new Error(`host-module-unknown:${String(moduleId)}`);
  }
  return moduleId;
}
