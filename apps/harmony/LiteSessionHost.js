import { QueryClient } from "@tanstack/react-query";
import { LiteCoordinator } from "@foundation/session/lite";
import { NetworkClient } from "@foundation/network";

const VALID_ENVIRONMENTS = new Set(["development", "staging", "production"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

const REQUIRED_NATIVE_METHODS = [
  "getCapabilities",
  "open",
  "createRealm",
  "closeRealm",
  "getSnapshot",
  "login",
  "logout",
  "switchEnvironment",
  "refresh",
  "storageGet",
  "storageSet",
  "networkRequest",
];

const OPTIONAL_NATIVE_METHODS = [
  "cancelNetworkRequest",
  "readScoped",
  "compareAndSetScoped",
];

function validateEndpoint(baseUrl, internalHost) {
  if (
    typeof baseUrl !== "string" ||
    baseUrl.length === 0 ||
    baseUrl.includes("?") ||
    baseUrl.includes("#")
  ) {
    throw Error("host-session-https-endpoint-required");
  }
  let origin;
  try {
    origin = new URL(baseUrl);
  } catch {
    throw Error("host-session-https-endpoint-required");
  }
  if (
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    !origin.pathname.endsWith("/")
  ) {
    throw Error("host-session-https-endpoint-required");
  }
  if (origin.protocol === "https:") {
    return origin;
  }
  if (
    origin.protocol === "http:" &&
    internalHost === true &&
    LOOPBACK_HOSTS.has(origin.hostname.toLowerCase())
  ) {
    return origin;
  }
  throw Error("host-session-https-endpoint-required");
}

function validateConfiguration(configuration, options) {
  if (
    !configuration ||
    typeof configuration !== "object" ||
    Array.isArray(configuration) ||
    !VALID_ENVIRONMENTS.has(configuration.environment)
  ) {
    throw Error("host-session-trusted-configuration-required");
  }
  const internalHost =
    options?.internalHost === true || configuration.internalHost === true;
  const origin = validateEndpoint(configuration.baseUrl, internalHost);
  return {
    environment: configuration.environment,
    origin,
  };
}

function adaptNativeSessionLite(getNative, createEmitter) {
  if (typeof getNative !== "function") {
    throw Error("host-session-native-unavailable:FoundationSessionLite");
  }
  const raw = getNative("FoundationSessionLite");
  if (
    !raw ||
    typeof raw !== "object" ||
    REQUIRED_NATIVE_METHODS.some((method) => typeof raw[method] !== "function")
  ) {
    throw Error("host-session-native-unavailable:FoundationSessionLite");
  }
  const adapted = {};
  for (const method of REQUIRED_NATIVE_METHODS) {
    adapted[method] = raw[method].bind(raw);
  }
  for (const method of OPTIONAL_NATIVE_METHODS) {
    if (typeof raw[method] === "function") {
      adapted[method] = raw[method].bind(raw);
    }
  }
  if (typeof raw.subscribe === "function") {
    adapted.subscribe = raw.subscribe.bind(raw);
  } else if (typeof createEmitter === "function") {
    let emitter;
    adapted.subscribe = (listener) => {
      emitter ??= createEmitter(raw);
      if (!emitter || typeof emitter.addListener !== "function") {
        throw Error("host-session-native-unavailable:FoundationSessionLite");
      }
      const subscription = emitter.addListener(
        "FoundationSessionLiteChanged",
        listener,
      );
      return () => {
        subscription?.remove?.();
      };
    };
  }
  return Object.freeze(adapted);
}

function defaultCreateQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createSnapshotView(snapshot, status) {
  return Object.freeze({
    identityKey: JSON.stringify([
      snapshot.installation,
      snapshot.environment,
      snapshot.generation,
    ]),
    status,
    installation: snapshot.installation,
    environment: snapshot.environment,
    generation: snapshot.generation,
    accountId: snapshot.accountId,
    expiresAt: snapshot.expiresAt,
  });
}

/**
 * Composes a Protocol 4 HarmonyOS Lite session over FoundationSessionLite.
 * Pure JS/ESM with no top-level react-native import; callers may inject createEmitter.
 */
export async function createHarmonyLiteSession(options = {}) {
  const { configuration, getNative, createEmitter, signal, createQueryClient } =
    options ?? {};
  const { environment, origin } = validateConfiguration(configuration, options);
  if (signal?.aborted) {
    throw Error("host-session-cancelled");
  }
  const queryFactory =
    createQueryClient === undefined
      ? defaultCreateQueryClient
      : createQueryClient;
  if (typeof queryFactory !== "function") {
    throw Error("host-session-invalid-query-client");
  }

  const native = adaptNativeSessionLite(getNative, createEmitter);
  const coordinator = await LiteCoordinator.open(native, environment);
  if (signal?.aborted) {
    await coordinator.dispose().catch(() => {});
    throw Error("host-session-cancelled");
  }

  const query = queryFactory();
  let disposed = false;
  let disposeFlight;
  let active;
  let cachedSource;
  let cachedView;
  const listeners = new Set();

  const guard = () => {
    if (disposed) throw Error("host-session-disposed");
    if (signal?.aborted) throw Error("host-session-cancelled");
  };

  const snapshot = () => {
    const raw = coordinator.snapshot();
    if (disposed) {
      if (cachedView === undefined || cachedView.status !== "disposed") {
        cachedSource = raw;
        cachedView = createSnapshotView(
          { ...raw, accountId: null, expiresAt: null },
          "disposed",
        );
      }
      return cachedView;
    }
    let status = raw.status;
    if (status === "ready") {
      try {
        coordinator.capture();
      } catch {
        status = "cleaning";
      }
    }
    if (
      cachedView === undefined ||
      cachedSource !== raw ||
      cachedView.status !== status
    ) {
      cachedSource = raw;
      cachedView = createSnapshotView(raw, status);
    }
    return cachedView;
  };

  const notifyListeners = () => {
    const current = snapshot();
    for (const listener of [...listeners]) {
      try {
        listener(current);
      } catch {
        /* Observer failures cannot corrupt session transitions. */
      }
    }
  };

  const removeCoordinatorListener = coordinator.subscribe(() => {
    if (!disposed) {
      notifyListeners();
    }
  });

  const resources = () => {
    guard();
    const ticket = coordinator.capture();
    if (active) {
      try {
        active.assertCurrent(ticket);
        return active;
      } catch {
        active = undefined;
      }
    }
    const source = coordinator.resources(query);
    const network = new NetworkClient({
      allowInsecureHttp: origin.protocol === "http:",
      auth: {
        capture: () => {
          guard();
          source.assertCurrent(ticket);
          return {
            generation: ticket.identity.generation,
            nativeSession: true,
            scopeId: source.identityKey,
            signal: source.signal,
          };
        },
        isCurrent: () => {
          if (disposed || signal?.aborted) return false;
          try {
            source.assertCurrent(ticket);
            return true;
          } catch {
            return false;
          }
        },
        refresh: async () => {
          guard();
          source.assertCurrent(ticket);
          await coordinator.refresh();
          guard();
          source.assertCurrent(ticket);
          return {
            generation: ticket.identity.generation,
            nativeSession: true,
            scopeId: source.identityKey,
            signal: source.signal,
          };
        },
      },
      context: () => ({
        baseUrl: origin.href,
        environmentId: ticket.identity.environment,
        moduleId: "host-resources",
        sessionId: ticket.realm.realmId,
      }),
      transport: async (input, requestSignal) => {
        const response = await source.request(
          {
            method: input.method,
            url: input.url,
            ...(input.body === undefined ? {} : { body: input.body }),
            authenticated: input.nativeSession === true,
            headers: { ...input.headers },
          },
          requestSignal,
        );
        return {
          bodyText: response.body ?? "",
          headers: response.headers ?? {},
          status: response.status,
        };
      },
    });
    const value = Object.freeze({
      resourceProtocol: "lite-1",
      identity: source.identity,
      identityKey: source.identityKey,
      signal: source.signal,
      capture: source.capture,
      assertCurrent: source.assertCurrent,
      openStorage: source.openStorage,
      ownDisposable: source.ownDisposable,
      query: source.query,
      request: (input, requestSignal) => {
        if (disposed) return Promise.reject(Error("host-session-disposed"));
        if (signal?.aborted)
          return Promise.reject(Error("host-session-cancelled"));
        return network.request(input, { signal: requestSignal }).promise;
      },
      async transfer(input) {
        guard();
        if (
          !input ||
          typeof input.url !== "string" ||
          !Number.isSafeInteger(input.expectedSize) ||
          input.expectedSize < 0
        ) {
          throw Error("host-transfer-invalid-input");
        }
        const response = await source.transfer(input);
        if (
          !response.handle ||
          typeof response.sha256 !== "string" ||
          !SHA256_HEX_PATTERN.test(response.sha256)
        ) {
          throw Error("host-transfer-integrity-port-required");
        }
        if (response.bytes !== input.expectedSize) {
          throw Error("host-transfer-size");
        }
        return Object.freeze({
          handle: response.handle,
          requestId: "lite-" + ticket.realm.realmId,
          sha256: response.sha256,
          size: response.bytes,
        });
      },
    });
    source.signal.addEventListener(
      "abort",
      () => {
        if (active === value) active = undefined;
        network.dispose();
        void query.cancelQueries();
        query.clear();
      },
      { once: true },
    );
    active = value;
    return active;
  };

  function dispose() {
    if (disposeFlight) return disposeFlight;
    disposed = true;
    active = undefined;
    signal?.removeEventListener("abort", onExternalAbort);
    removeCoordinatorListener?.();
    notifyListeners();
    listeners.clear();
    disposeFlight = (async () => {
      const coordinatorDone = coordinator.dispose();
      const results = await Promise.allSettled([
        (async () => {
          await query.cancelQueries();
          query.clear();
        })(),
        coordinatorDone,
      ]);
      if (results.some((result) => result.status === "rejected")) {
        throw Error("host-session-dispose-incomplete");
      }
    })();
    return disposeFlight;
  }

  function onExternalAbort() {
    void dispose().catch(() => {});
  }

  signal?.addEventListener("abort", onExternalAbort, { once: true });
  if (signal?.aborted) {
    await dispose().catch(() => {});
    throw Error("host-session-cancelled");
  }

  return Object.freeze({
    snapshot,
    subscribe(listener) {
      guard();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    resources,
    async login(accountIdHint = null) {
      guard();
      await coordinator.login(
        accountIdHint === undefined ? null : accountIdHint,
      );
      guard();
      return snapshot();
    },
    async logout() {
      guard();
      await coordinator.logout();
      guard();
      return snapshot();
    },
    async refresh() {
      guard();
      await coordinator.refresh();
      guard();
      return snapshot();
    },
    async switchEnvironment(nextEnvironment) {
      guard();
      await coordinator.switchEnvironment(nextEnvironment);
      guard();
      return snapshot();
    },
    dispose,
  });
}
