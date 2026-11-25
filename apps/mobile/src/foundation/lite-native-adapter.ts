import type { NativeLiteControlBinding } from './host-control-network-lite';
import type { NativeSessionLite, Realm } from '@foundation/session/lite';

export type ComposeNativeSessionLiteInput = Readonly<{
  files?: NativeSessionLiteFilesFallback;
  network?: NativeSessionLiteNetworkFallback;
  raw?: NativeSessionLiteRaw;
  subscribe?: NativeSessionLite['subscribe'];
}>;

export type NativeSessionLiteCore = Pick<
  NativeSessionLite,
  | 'closeRealm'
  | 'createRealm'
  | 'getCapabilities'
  | 'getSnapshot'
  | 'login'
  | 'logout'
  | 'open'
  | 'refresh'
  | 'switchEnvironment'
>;

export type NativeSessionLiteFilesFallback = Partial<
  Pick<
    Required<NativeSessionLite>,
    'compareAndSetScoped' | 'readScoped' | 'storageGet' | 'storageSet'
  >
>;

export type NativeSessionLiteNetworkFallback = Readonly<{
  cancel?: (input: { realm: Realm; requestId: string }) => Promise<boolean>;
  request?: NativeSessionLite['networkRequest'];
}>;

export type NativeSessionLiteRaw = {
  controlRequest?: NativeLiteControlBinding['controlRequest'];
  networkOrigin?: unknown;
} & Partial<NativeSessionLiteCore> &
  Partial<
    Pick<
      NativeSessionLite,
      | 'cancelNetworkRequest'
      | 'compareAndSetScoped'
      | 'networkRequest'
      | 'readScoped'
      | 'storageGet'
      | 'storageSet'
      | 'subscribe'
    >
  >;

export type ResolvedLiteNetworkOrigin = Readonly<{
  baseUrl: string;
  nativeOrigin: string;
}>;

function resolveOptionalMethod<
  TArguments extends readonly unknown[],
  TResult,
  TPrimary extends object,
  TFallback extends object = object,
>(
  primaryOwner: TPrimary | undefined,
  primaryMethod:
    | ((this: TPrimary, ...parameters: TArguments) => TResult)
    | undefined,
  fallbackOwner?: TFallback,
  fallbackMethod?: (this: TFallback, ...parameters: TArguments) => TResult,
): ((...parameters: TArguments) => TResult) | undefined {
  if (primaryOwner && typeof primaryMethod === 'function') {
    return (...parameters: TArguments) =>
      Reflect.apply(primaryMethod, primaryOwner, parameters);
  }
  if (fallbackOwner && typeof fallbackMethod === 'function') {
    return (...parameters: TArguments) =>
      Reflect.apply(fallbackMethod, fallbackOwner, parameters);
  }
  return undefined;
}

function resolveRequiredMethod<
  TArguments extends readonly unknown[],
  TResult,
  TPrimary extends object,
  TFallback extends object = object,
>(
  methodName: string,
  primaryOwner: TPrimary | undefined,
  primaryMethod:
    | ((this: TPrimary, ...parameters: TArguments) => TResult)
    | undefined,
  fallbackOwner?: TFallback,
  fallbackMethod?: (this: TFallback, ...parameters: TArguments) => TResult,
): (...parameters: TArguments) => TResult {
  const resolved = resolveOptionalMethod(
    primaryOwner,
    primaryMethod,
    fallbackOwner,
    fallbackMethod,
  );
  if (!resolved) {
    throw new Error(`lite-native-binding-missing:${methodName}`);
  }
  return resolved;
}

/**
 * Composes a `NativeSessionLite` binding from either a unified Protocol 4 native
 * module (iOS / HarmonyOS) or Android's split `FoundationFiles` + `FoundationNetwork`
 * native modules, failing closed if any required method is absent.
 */
export function composeNativeSessionLite({
  files,
  network,
  raw,
  subscribe,
}: ComposeNativeSessionLiteInput): NativeSessionLite {
  const boundSubscribe =
    typeof subscribe === 'function'
      ? subscribe
      : resolveOptionalMethod(raw, raw?.subscribe);

  return {
    cancelNetworkRequest: resolveRequiredMethod(
      'cancelNetworkRequest',
      raw,
      raw?.cancelNetworkRequest,
      network,
      network?.cancel,
    ),
    closeRealm: resolveRequiredMethod('closeRealm', raw, raw?.closeRealm),
    compareAndSetScoped: resolveRequiredMethod(
      'compareAndSetScoped',
      raw,
      raw?.compareAndSetScoped,
      files,
      files?.compareAndSetScoped,
    ),
    createRealm: resolveRequiredMethod('createRealm', raw, raw?.createRealm),
    getCapabilities: resolveRequiredMethod(
      'getCapabilities',
      raw,
      raw?.getCapabilities,
    ),
    getSnapshot: resolveRequiredMethod('getSnapshot', raw, raw?.getSnapshot),
    login: resolveRequiredMethod('login', raw, raw?.login),
    logout: resolveRequiredMethod('logout', raw, raw?.logout),
    networkRequest: resolveRequiredMethod(
      'networkRequest',
      raw,
      raw?.networkRequest,
      network,
      network?.request,
    ),
    open: resolveRequiredMethod('open', raw, raw?.open),
    readScoped: resolveRequiredMethod(
      'readScoped',
      raw,
      raw?.readScoped,
      files,
      files?.readScoped,
    ),
    refresh: resolveRequiredMethod('refresh', raw, raw?.refresh),
    storageGet: resolveRequiredMethod(
      'storageGet',
      raw,
      raw?.storageGet,
      files,
      files?.storageGet,
    ),
    storageSet: resolveRequiredMethod(
      'storageSet',
      raw,
      raw?.storageSet,
      files,
      files?.storageSet,
    ),
    ...(boundSubscribe ? { subscribe: boundSubscribe } : {}),
    switchEnvironment: resolveRequiredMethod(
      'switchEnvironment',
      raw,
      raw?.switchEnvironment,
    ),
  };
}

/**
 * Resolves the optional native Lite control transport binding.
 * Returns `undefined` when `controlRequest` is absent (for example on unified
 * Protocol 4 hosts that do not expose Android's control port).
 */
export function resolveLiteControlBinding(
  raw: NativeSessionLiteRaw | undefined,
  network?: NativeSessionLiteNetworkFallback,
): NativeLiteControlBinding | undefined {
  if (!raw || typeof raw.controlRequest !== 'function') {
    return undefined;
  }
  const controlRequest = resolveRequiredMethod(
    'controlRequest',
    raw,
    raw.controlRequest,
  );
  const cancelNetworkRequest = resolveRequiredMethod(
    'cancelNetworkRequest',
    raw,
    raw.cancelNetworkRequest,
    network,
    network?.cancel,
  );
  return {
    cancelNetworkRequest,
    controlRequest,
  };
}

/**
 * Validates the native Session Lite origin as a strict HTTPS origin and ensures
 * any configured `siteBaseUrl` shares the exact same origin.
 */
export function resolveLiteNetworkOrigin(
  nativeOrigin: unknown,
  siteBaseUrl?: string,
  options?: Readonly<{ allowLoopbackHttp?: boolean }>,
): ResolvedLiteNetworkOrigin {
  if (typeof nativeOrigin !== 'string' || nativeOrigin.trim().length === 0) {
    throw new Error('lite-native-origin-configuration');
  }
  let parsedNativeOrigin: URL;
  try {
    parsedNativeOrigin = new URL(nativeOrigin);
  } catch {
    throw new Error('lite-native-origin-configuration');
  }
  const isAllowedLoopbackHttp =
    options?.allowLoopbackHttp === true &&
    parsedNativeOrigin.protocol === 'http:' &&
    (parsedNativeOrigin.hostname === '127.0.0.1' ||
      parsedNativeOrigin.hostname === 'localhost');
  if (
    (parsedNativeOrigin.protocol !== 'https:' && !isAllowedLoopbackHttp) ||
    parsedNativeOrigin.username ||
    parsedNativeOrigin.password ||
    parsedNativeOrigin.pathname !== '/' ||
    parsedNativeOrigin.search ||
    parsedNativeOrigin.hash ||
    nativeOrigin.includes('?') ||
    nativeOrigin.includes('#')
  ) {
    throw new Error('lite-native-origin-configuration');
  }
  if (siteBaseUrl !== undefined) {
    let parsedSiteBaseUrl: URL;
    try {
      parsedSiteBaseUrl = new URL(siteBaseUrl);
    } catch {
      throw new Error('lite-native-origin-configuration-mismatch');
    }
    if (parsedSiteBaseUrl.origin !== parsedNativeOrigin.origin) {
      throw new Error('lite-native-origin-configuration-mismatch');
    }
  }
  const normalizedNativeOrigin = parsedNativeOrigin.toString();
  return {
    baseUrl: siteBaseUrl ?? normalizedNativeOrigin,
    nativeOrigin: normalizedNativeOrigin,
  };
}
