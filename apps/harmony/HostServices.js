import { NativeEventEmitter, TurboModuleRegistry } from "react-native";
import { LifecycleCoordinator } from "@foundation/lifecycle";
import { PermissionProvider } from "@foundation/permissions";
import { createAppInfoProvider } from "@foundation/app-info";
import { startHarmonySession, harmonySession } from "./BootHost";

const FORBIDDEN_HEADER_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const MODULE_ID_PATTERN = /^[\dA-Za-z][\w./:-]{0,127}$/;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function joinRequestPath(prefixPath, path) {
  if (!prefixPath) return path;
  const base = prefixPath.replace(/\/+$/, "");
  const segment = path.replace(/^\/+/, "");
  if (!segment) return base || "/";
  return `${base}/${segment}`;
}

function mergeRequestHeaders(defaultHeaders, requestHeaders) {
  if (!defaultHeaders && !requestHeaders) return undefined;
  const merged = new Map();
  const apply = (source) => {
    if (!source) return;
    for (const [key, value] of Object.entries(source)) {
      const normalized = key.toLowerCase();
      if (value === undefined) merged.delete(normalized);
      else merged.set(normalized, { key, value });
    }
  };
  apply(defaultHeaders);
  apply(requestHeaders);
  if (merged.size === 0) return undefined;
  const output = {};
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

function resolveQuery(query, searchParams) {
  if (query !== undefined && searchParams !== undefined) {
    throw Error("Cannot specify both query and searchParams");
  }
  if (query !== undefined) return query;
  if (searchParams === undefined) return undefined;
  if (searchParams instanceof URLSearchParams) {
    const entries = {};
    for (const [key, value] of searchParams.entries()) {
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
  return searchParams;
}

function buildNetworkRequest(
  path,
  defaultOptions,
  requestOptions,
  responseType,
) {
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

function createLinkedAbortSignal(sessionSignal, requestSignal) {
  if (!sessionSignal && !requestSignal) {
    return { cleanup: () => {}, signal: undefined };
  }
  if (!sessionSignal) {
    return { cleanup: () => {}, signal: requestSignal };
  }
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
  sessionSignal.addEventListener("abort", abort, { once: true });
  requestSignal.addEventListener("abort", abort, { once: true });
  return {
    cleanup: () => {
      sessionSignal.removeEventListener("abort", abort);
      requestSignal.removeEventListener("abort", abort);
    },
    signal: controller.signal,
  };
}

function deriveHarmonyIdentity(session, options) {
  if (!session || typeof session.snapshot !== "function") {
    return Object.freeze({
      authenticated: false,
      environment: options.environment ?? "",
      generation: null,
      identityKey: options.identityKey ?? "",
    });
  }
  const snap = session.snapshot();
  if (!snap) {
    return Object.freeze({
      authenticated: false,
      environment: options.environment ?? "",
      generation: null,
      identityKey: options.identityKey ?? "",
    });
  }
  const state = isRecord(snap.session) ? snap.session : undefined;
  const fence = isRecord(state?.fence) ? state.fence : undefined;
  const environment =
    typeof snap.environment === "string"
      ? snap.environment
      : typeof fence?.environment === "string"
        ? fence.environment
        : (options.environment ?? "");
  const generation =
    typeof snap.generation === "number"
      ? snap.generation
      : typeof fence?.generation === "number"
        ? fence.generation
        : null;
  const accountId =
    snap.accountId !== undefined ? snap.accountId : (state?.accountId ?? null);
  const authenticated =
    snap.status === "ready" &&
    typeof accountId === "string" &&
    accountId.length > 0;
  const identityKey =
    typeof snap.identityKey === "string" ? snap.identityKey : "";
  return Object.freeze({
    authenticated,
    environment,
    generation,
    identityKey,
  });
}

function fencesEqual(left, right) {
  if (!left || !right) return false;
  return (
    left.generation === right.generation &&
    left.realmId === right.realmId &&
    left.bootId === right.bootId &&
    left.environment === right.environment &&
    left.installation === right.installation
  );
}

function requireActiveHarmonySession(getSession) {
  const activeSession = getSession();
  if (!activeSession) throw Error("host-session-required");
  const snap =
    typeof activeSession.snapshot === "function"
      ? activeSession.snapshot()
      : undefined;
  if (snap?.status === "disposed") throw Error("host-session-disposed");
  const resources =
    typeof activeSession.resources === "function"
      ? activeSession.resources()
      : undefined;
  if (!resources && snap?.status !== undefined && snap.status !== "ready") {
    throw Error("host-session-admission-closed");
  }
  const sessionSignal = resources?.signal ?? activeSession.signal;
  if (sessionSignal?.aborted) throw Error("host-session-cancelled");
  return { activeSession, resources, sessionSignal };
}

async function executeFencedHarmonyRequest(
  getSession,
  injectedRequest,
  networkRequest,
  requestSignal,
) {
  const { activeSession, resources, sessionSignal } =
    requireActiveHarmonySession(getSession);
  const ticket =
    typeof resources?.capture === "function" ? resources.capture() : undefined;
  const initialFence =
    ticket === undefined && typeof resources?.captureFence === "function"
      ? resources.captureFence()
      : undefined;
  const initialIdentityKey = resources?.identityKey;
  const linked = createLinkedAbortSignal(sessionSignal, requestSignal);
  try {
    let response;
    if (typeof injectedRequest === "function") {
      response = await injectedRequest(networkRequest, linked.signal);
    } else if (typeof resources?.request === "function") {
      response = await resources.request(networkRequest, linked.signal);
    } else if (typeof resources?.network?.request === "function") {
      const task = resources.network.request(networkRequest, {
        signal: linked.signal,
      });
      response =
        task && typeof task.then === "function"
          ? await task
          : await task.promise;
    } else if (typeof activeSession.request === "function") {
      response = await activeSession.request(networkRequest, linked.signal);
    } else {
      throw Error("host-session-network-unavailable");
    }

    if (sessionSignal?.aborted) throw Error("host-session-cancelled");
    const currentSession = getSession();
    if (
      currentSession !== activeSession ||
      currentSession?.snapshot?.()?.status === "disposed"
    ) {
      throw Error("host-session-stale-resource");
    }
    if (
      ticket !== undefined &&
      typeof resources?.assertCurrent === "function"
    ) {
      resources.assertCurrent(ticket);
    } else if (
      initialFence !== undefined &&
      typeof resources?.captureFence === "function"
    ) {
      const nextFence = resources.captureFence();
      if (
        !fencesEqual(initialFence, nextFence) ||
        (initialIdentityKey !== undefined &&
          resources.identityKey !== initialIdentityKey)
      ) {
        throw Error("host-session-stale-resource");
      }
    }
    return response;
  } finally {
    linked.cleanup();
  }
}

function createHarmonyBusinessClient(
  getSession,
  injectedRequest,
  defaultOptions = {},
) {
  const send = (path, requestOptions) => {
    let responseTypeOverride;
    let started = false;
    const promise = Promise.resolve().then(async () => {
      started = true;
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
      return executeFencedHarmonyRequest(
        getSession,
        injectedRequest,
        networkRequest,
        requestOptions?.signal,
      );
    });
    const resolveWithMode = (mode) => {
      if (!started) responseTypeOverride = mode;
      return promise;
    };
    return Object.assign(promise, {
      json: async () => {
        const response = await resolveWithMode("json");
        return response.data;
      },
      networkResponse: async () => promise,
      text: async () => {
        const response = await resolveWithMode("text");
        if (typeof response.data === "string") return response.data;
        if (response.data === undefined) return "";
        return JSON.stringify(response.data);
      },
    });
  };
  const createMethodShortcut = (method) => (path, options) =>
    send(path, { ...options, method });
  return Object.assign(send, {
    delete: createMethodShortcut("DELETE"),
    extend: (overrides = {}) =>
      createHarmonyBusinessClient(getSession, injectedRequest, {
        auth: overrides.auth ?? defaultOptions.auth,
        headers: mergeRequestHeaders(defaultOptions.headers, overrides.headers),
        prefixPath: overrides.prefixPath ?? defaultOptions.prefixPath,
        responseType: overrides.responseType ?? defaultOptions.responseType,
        retry: overrides.retry ?? defaultOptions.retry,
      }),
    get: createMethodShortcut("GET"),
    head: createMethodShortcut("HEAD"),
    patch: createMethodShortcut("PATCH"),
    post: createMethodShortcut("POST"),
    put: createMethodShortcut("PUT"),
  });
}

function normalizeLoadedModule(moduleId, loaded) {
  if (loaded === null || loaded === undefined) {
    throw Error(`host-module-unknown:${moduleId}`);
  }
  if (isRecord(loaded) && "exports" in loaded) {
    const resolvedId =
      typeof loaded.moduleId === "string" && loaded.moduleId.length > 0
        ? loaded.moduleId
        : moduleId;
    return Object.freeze({
      exports: loaded.exports,
      ...(typeof loaded.identity === "string"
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

function createHarmonyModuleLoader(getSession, options) {
  return async (moduleId) => {
    const { activeSession, sessionSignal } =
      requireActiveHarmonySession(getSession);
    if (
      typeof moduleId !== "string" ||
      !MODULE_ID_PATTERN.test(moduleId) ||
      moduleId.includes("..")
    ) {
      throw Error(`host-module-unknown:${String(moduleId)}`);
    }
    let loaded;
    if (typeof options.loadModule === "function") {
      loaded = await options.loadModule(moduleId);
    } else if (
      options.modules instanceof Map &&
      options.modules.has(moduleId)
    ) {
      const entry = options.modules.get(moduleId);
      loaded = typeof entry === "function" ? await entry() : entry;
    } else if (
      isRecord(options.modules) &&
      Object.hasOwn(options.modules, moduleId)
    ) {
      const entry = options.modules[moduleId];
      loaded = typeof entry === "function" ? await entry() : entry;
    } else {
      throw Error(`host-module-unknown:${moduleId}`);
    }
    if (
      sessionSignal?.aborted ||
      getSession() !== activeSession ||
      activeSession.snapshot?.()?.status === "disposed"
    ) {
      throw Error("host-session-stale-resource");
    }
    return normalizeLoadedModule(moduleId, loaded);
  };
}

/** runtimeId/capabilities come from the compiled host, never module input. */
export function createHarmonyHostServices(trusted, observe) {
  const getNative = (name) => TurboModuleRegistry.getEnforcing(name);
  const native = getNative("FoundationLifecycle");
  const lifecycle = new LifecycleCoordinator(
    native,
    new NativeEventEmitter(native),
  );
  const unsubscribe = lifecycle.subscribe(observe);
  const appInfo = createAppInfoProvider(
    getNative("FoundationAppInfo"),
    trusted,
  );
  const permissions = new PermissionProvider(
    getNative("FoundationPermissions"),
  );
  return {
    lifecycle,
    appInfo,
    permissions,
    get session() {
      return harmonySession();
    },
    startSession: () => startHarmonySession(getNative),
    start: () => lifecycle.start(),
    toBusinessHost(options = {}) {
      const getSession = () =>
        options && "session" in options ? options.session : harmonySession();
      const api = createHarmonyBusinessClient(
        getSession,
        options.request,
        options.apiOptions,
      );
      const loadModule = createHarmonyModuleLoader(getSession, options);
      return Object.freeze({
        platform: "harmony",
        bundler: "metro-js",
        appInfo: options.appInfo ?? appInfo,
        lifecycle,
        permissions,
        connectivity: options.connectivity,
        get identity() {
          return deriveHarmonyIdentity(getSession(), options);
        },
        api,
        loadModule,
      });
    },
    dispose: () => {
      permissions.dispose();
      unsubscribe();
      lifecycle.dispose();
    },
  };
}
