import { QueryClient } from "@tanstack/react-query";
import {
  FencedSessionCoordinator,
  SessionV2Error,
} from "@foundation/session/fenced-v2";
import { createNativeIdentityImageCleanup } from "@foundation/session/image-cleanup";
import { createTransactionalStorageCleanup } from "@foundation/session/storage-cleanup";
import { ScopedStorage } from "@foundation/scoped-storage";
import {
  createImageIdentityCleanup,
  validateImageCleanupReceipt,
  validateImageIdentity,
} from "@foundation/image/identity";
import { createFencedNativeSessionNetworkProvider } from "@foundation/native-network/fenced";
import { networkSessionIdentityKey } from "@foundation/native-network";

function capture(getNative, name, methods) {
  const module = getNative(name);
  if (!module || methods.some((method) => typeof module[method] !== "function"))
    throw Error(`host-session-native-unavailable:${name}`);
  return Object.fromEntries(
    methods.map((method) => [method, module[method].bind(module)]),
  );
}
const key = networkSessionIdentityKey;
const check = (signal) => {
  if (signal?.aborted) throw Error("host-session-cancelled");
};
function debugReceipt(raw, identity, status) {
  if (
    !raw ||
    Object.keys(raw).sort().join(",") !== "identity,protocolVersion,status" ||
    raw.protocolVersion !== 2 ||
    raw.status !== status ||
    !raw.identity ||
    Object.keys(raw.identity).sort().join(",") !==
      "accountId,appId,environment,generation,installation" ||
    key(raw.identity) !== key(identity)
  )
    throw Error("host-session-debug-protocol");
}
/** Host composition only. The public coordinator owns the Session state machine;
 * native Session owns credentials, locks, receipts and authorization. */
export async function createHarmonyNativeSession({
  configuration,
  bootId,
  getNative,
  signal,
}) {
  if (
    !configuration ||
    typeof configuration.appId !== "string" ||
    !configuration.appId ||
    !["production", "staging", "development"].includes(
      configuration.environment,
    ) ||
    typeof configuration.authProvider?.validate !== "function" ||
    typeof configuration.authProvider?.refresh !== "function"
  )
    throw Error("host-session-trusted-configuration-required");
  const { appId, environment, authProvider } = configuration;
  const origin = new URL(configuration.baseUrl);
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.hash ||
    origin.search ||
    !origin.pathname.endsWith("/")
  )
    throw Error("host-session-https-endpoint-required");
  const sessionNative = capture(getNative, "FoundationSession", [
    "getCapabilities",
    "attach",
    "execute",
    "inspect",
  ]);
  const files = capture(getNative, "FoundationFiles", [
    "acquireModuleLock",
    "releaseModuleLock",
    "readText",
    "writeTextAtomic",
    "listChildren",
  ]);
  const security = capture(getNative, "FoundationSecurity", ["sha256"]);
  const networkNative = capture(getNative, "FoundationNetwork", [
    "getCapabilities",
    "requestFenced",
    "retireIdentity",
    "cancel",
    "cancelScope",
  ]);
  const debug = capture(getNative, "FoundationDebug", [
    "getIdentityCapabilities",
    "prepareIdentity",
    "beginIdentityCleanup",
    "completeIdentityCleanup",
  ]);
  const rawImages = getNative("FoundationImage");
  const images = {
    ...capture(getNative, "FoundationImage", [
      "prepareIdentity",
      "selectIdentity",
      "cleanupIdentity",
    ]),
    capabilities: rawImages.capabilities,
  };
  const image = createImageIdentityCleanup(images);
  const caps = await debug.getIdentityCapabilities({ protocolVersion: 2 });
  if (
    !caps ||
    Object.keys(caps).sort().join(",") !==
      "durableIdentityCleanup,legacyInventory,protocolVersion,sessionFence" ||
    caps.protocolVersion !== 2 ||
    caps.durableIdentityCleanup !== true ||
    caps.legacyInventory !== true ||
    caps.sessionFence !== true
  )
    throw Error("host-session-debug-unsupported");
  const lifetime = new AbortController();
  let sequence = 0;
  const operationId = () => `host-${bootId}-${++sequence}`;
  const digest = (value) => security.sha256(value);
  const network = await createFencedNativeSessionNetworkProvider(
    networkNative,
    { appId, environment, baseUrl: origin.href, digest },
  );
  let coordinator,
    closed = false,
    busy = false,
    serial = 0,
    active,
    removeSession,
    disposeFlight;
  const resources = new Map(),
    listeners = new Set();
  const guard = () => {
    check(signal);
    check(lifetime.signal);
    if (closed) throw Error("host-session-disposed");
  };
  const identity = (state) => {
    if (state.fence.environment !== environment)
      throw Error("host-session-environment");
    return {
      appId,
      installation: state.fence.installation,
      environment,
      accountId: state.accountId,
      generation: state.fence.generation,
    };
  };
  const storageIdentity = (target) => ({
    installation: target.installation,
    environment: target.environment,
    accountId: target.accountId,
    generation: target.generation,
  });
  const storage = (target) => ({
    binding: files,
    digest,
    id: operationId,
    schema: {
      dataClassification: "non-sensitive",
      version: 1,
      validate(value) {
        if (
          !value ||
          typeof value !== "object" ||
          Array.isArray(value) ||
          Object.keys(value).length
        )
          throw Error("host-session-anchor-schema");
        return {};
      },
    },
    scope: {
      appId,
      environment,
      accountId: target.accountId,
      moduleId: "host-session-anchor",
    },
  });
  let snapshot;
  const publish = (status, error) => {
    if (!coordinator) return;
    const state = coordinator.snapshot();
    snapshot = Object.freeze({
      status,
      session: state,
      identityKey: key(identity(state)),
      ...(error ? { error } : {}),
    });
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch (_) {
        /* An observer cannot authorize. */
      }
    }
  };
  const retireQuery = async (target) => {
    const resource = resources.get(key(target));
    // A previous JS heap has no reachable QueryClient in this realm. All of its
    // authorized native IO is still fenced and durably retired separately.
    if (!resource) return;
    resource.controller.abort();
    resource.disposed = true;
    await resource.query.cancelQueries();
    resource.query.clear();
    resources.delete(key(target));
    if (active === resource) active = undefined;
  };
  const cleanupStorage = createTransactionalStorageCleanup(async (previous) => {
    if (previous.accountId === null) return null;
    const target = identity(previous),
      options = storage(target);
    const mapping = await ScopedStorage.lookupSessionIdentity(
      options,
      storageIdentity(target),
    );
    return { ...mapping, options };
  });
  const prepareDebug = async (target, fence, operationSignal) => {
    check(operationSignal);
    debugReceipt(
      await debug.prepareIdentity({
        protocolVersion: 2,
        identity: target,
        fence,
      }),
      target,
      "prepared",
    );
    check(operationSignal);
  };
  const abort = () => {
    void dispose().catch(() => {});
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    guard();
    coordinator = await FencedSessionCoordinator.create({
      native: sessionNative,
      bootId,
      environment,
      authProvider,
      operationId,
      cleanupMode: "sequential",
      requireDurableIdentity: true,
      cleanup: {
        network: async (context) => {
          const target = identity(context.previous),
            owned = resources.get(key(target));
          owned?.controller.abort();
          await owned?.network?.dispose();
          await network.retireIdentity(target, context.signal);
          check(context.signal);
        },
        query: async (context) => {
          await retireQuery(identity(context.previous));
          check(context.signal);
        },
        images: createNativeIdentityImageCleanup(images, appId),
        debug: async (context) => {
          const target = identity(context.previous),
            input = { protocolVersion: 2, identity: target };
          debugReceipt(
            await debug.beginIdentityCleanup(input),
            target,
            "pending",
          );
          check(context.signal);
          const receipt = await debug.completeIdentityCleanup(input);
          if (
            receipt?.status === "restart-required" &&
            receipt.protocolVersion === 2 &&
            key(receipt.identity) === key(target)
          ) {
            debugReceipt(receipt, target, "restart-required");
            throw new SessionV2Error("restart-required");
          }
          debugReceipt(receipt, target, "completed");
          check(context.signal);
        },
        storage: cleanupStorage,
      },
      preCommitAnonymousIdentity: (input) =>
        prepareDebug(
          {
            ...identity({ fence: input.fence, accountId: null }),
            accountId: null,
          },
          input.fence,
          input.signal,
        ),
      preCommitIdentity: async (input) => {
        guard();
        const target = identity({
          fence: input.fence,
          accountId: input.accountId,
        });
        const anchor = await ScopedStorage.open(storage(target));
        try {
          await anchor.prepareSessionIdentity(storageIdentity(target));
          check(input.signal);
          await image.prepareIdentity(
            validateImageIdentity(target),
            input.signal,
          );
          await prepareDebug(target, input.fence, input.signal);
        } finally {
          anchor.dispose();
        }
      },
    });
    guard();
    removeSession = coordinator.subscribe((state) => {
      if (
        state.cleanupPending ||
        ["transitioning", "blocked"].includes(state.phase)
      ) {
        active?.controller.abort();
        publish(state.phase === "blocked" ? "blocked" : "transitioning");
      } else if (state.phase === "anonymous" && !busy && !closed) {
        void bindResources().catch(() =>
          publish("blocked", "session-resource-binding-failed"),
        );
      }
    });
    await transition(() => coordinator.restore());
    return Object.freeze({
      snapshot: () => snapshot,
      subscribe(listener) {
        guard();
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      restore: () => transition(() => coordinator.restore()),
      logout: () => transition(() => coordinator.logout()),
      switchAccount: (accountId, credentials) =>
        transition(() => coordinator.switchAccount(accountId, credentials)),
      async refresh() {
        guard();
        try {
          await coordinator.refresh();
          publish("ready");
        } catch (error) {
          publish("blocked", "session-refresh-failed");
          throw error;
        }
      },
      resources() {
        guard();
        if (
          snapshot.status !== "ready" ||
          !active ||
          active.disposed ||
          active.controller.signal.aborted
        )
          throw Error("host-session-admission-closed");
        const captured = active;
        return Object.freeze({
          identity: captured.identity,
          identityKey: key(captured.identity),
          network: captured.network.client,
          query: captured.query,
          signal: captured.controller.signal,
          captureFence: () => captureFence(captured),
        });
      },
      async runMutation(work) {
        guard();
        const captured = active;
        if (snapshot.status !== "ready" || !captured || !captured.network)
          throw Error("host-session-admission-closed");
        captureFence(captured);
        const result = await work({
          network: captured.network.client,
          query: captured.query,
          signal: captured.controller.signal,
        });
        captureFence(captured);
        return result;
      },
      storageOptions(moduleId, schema) {
        guard();
        if (
          !active ||
          active.identity.accountId === null ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(moduleId)
        )
          throw Error("host-session-storage-admission");
        return {
          ...storage(active.identity),
          schema,
          scope: { ...storage(active.identity).scope, moduleId },
        };
      },
      dispose,
    });
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }

  function captureFence(resource) {
    guard();
    const state = coordinator.snapshot();
    if (
      resource !== active ||
      resource.disposed ||
      resource.controller.signal.aborted ||
      key(resource.identity) !== key(identity(state)) ||
      state.cleanupPending ||
      !["anonymous", "authenticated"].includes(state.phase) ||
      (state.accountId !== null && !coordinator.isCurrent(state.fence))
    )
      throw Error("host-session-stale-resource");
    return state.fence;
  }
  async function bindResources() {
    guard();
    const state = coordinator.snapshot();
    if (
      state.cleanupPending ||
      !["anonymous", "authenticated"].includes(state.phase)
    )
      throw Error("host-session-not-ready");
    const target = identity(state),
      previous = active;
    if (
      previous &&
      key(previous.identity) === key(target) &&
      !previous.controller.signal.aborted
    )
      return;
    if (target.accountId !== null)
      validateImageCleanupReceipt(
        await images.selectIdentity({
          protocolVersion: 2,
          identity: validateImageIdentity(target),
        }),
        target,
        "prepared",
      );
    guard();
    const resource = {
      identity: target,
      controller: new AbortController(),
      query: new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      }),
      disposed: false,
      network: undefined,
    };
    resources.set(key(target), resource);
    active = resource;
    const authScope = () =>
      JSON.stringify([
        key(target),
        coordinator.snapshot().fence.bootId,
        coordinator.snapshot().fence.realmId,
      ]);
    const auth = {
      capture() {
        const fence = captureFence(resource);
        if (!coordinator.isCurrent(fence))
          throw Error("host-session-auth-closed");
        return {
          generation: fence.generation,
          nativeSession: true,
          scopeId: authScope(),
          signal: resource.controller.signal,
        };
      },
      isCurrent(value) {
        try {
          return (
            !value.signal?.aborted &&
            value.scopeId === authScope() &&
            value.generation === captureFence(resource).generation &&
            coordinator.isCurrent(coordinator.snapshot().fence)
          );
        } catch (_) {
          return false;
        }
      },
      async refresh(value) {
        if (!this.isCurrent(value)) throw Error("host-session-stale-auth");
        await coordinator.refresh();
        if (!this.isCurrent(value)) throw Error("host-session-stale-auth");
        return this.capture();
      },
    };
    try {
      const pending = network.create({
        auth,
        identity: target,
        fence: state.fence,
        signal: resource.controller.signal,
        captureFence: () => captureFence(resource),
      });
      void pending.then(
        (value) => {
          if (closed || resource.disposed || resource.controller.signal.aborted)
            void value.dispose().catch(() => {});
        },
        () => {},
      );
      resource.network = await pending;
      guard();
      captureFence(resource);
      publish("ready");
    } catch (error) {
      resource.disposed = true;
      resource.controller.abort();
      await retireQuery(target);
      throw error;
    }
  }
  async function transition(work) {
    guard();
    if (busy) throw Error("host-session-busy");
    busy = true;
    const operation = ++serial;
    active?.controller.abort();
    publish("transitioning");
    try {
      await work();
      guard();
      if (operation !== serial) throw Error("host-session-stale");
      await bindResources();
    } catch (error) {
      if (!closed)
        publish(
          "blocked",
          error instanceof SessionV2Error && error.code === "restart-required"
            ? "restart-required"
            : "session-transition-failed",
        );
      throw error;
    } finally {
      busy = false;
    }
  }
  function dispose() {
    if (disposeFlight) return disposeFlight;
    disposeFlight = (async () => {
      closed = true;
      ++serial;
      lifetime.abort();
      signal?.removeEventListener("abort", abort);
      removeSession?.();
      coordinator?.dispose();
      const all = [...resources.values()];
      for (const resource of all) {
        resource.disposed = true;
        resource.controller.abort();
      }
      resources.clear();
      active = undefined;
      publish("disposed");
      listeners.clear();
      const results = await Promise.allSettled(
        all.map(async (resource) => {
          await resource.query.cancelQueries();
          resource.query.clear();
          await resource.network?.dispose();
        }),
      );
      if (results.some((result) => result.status === "rejected"))
        throw Error("host-session-dispose-incomplete");
    })();
    return disposeFlight;
  }
}
