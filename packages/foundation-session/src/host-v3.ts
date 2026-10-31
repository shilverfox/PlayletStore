import { FencedSessionCoordinator, SessionV2Error } from "./fenced-v2.ts";
import type {
  FencedSessionV3Options,
  LifecycleCurrentV3,
  LifecycleIdentityV3,
  NativeDomainLifecycleV3,
  PublicSessionV2,
} from "./fenced-v2.ts";
import type { SessionSecrets } from "./restoration.ts";
import type { AuthProvider, NetworkClient } from "@foundation/network";
import type {
  FencedNativeSessionNetworkProviderV3,
  NetworkRuntimeV3,
} from "@foundation/native-network/v3";
import { ScopedStorageV3 } from "@foundation/scoped-storage/v3";
import type {
  Json,
  NativeStorageBindingV3,
  Schema,
} from "@foundation/scoped-storage/v3";

/** The host supplies a new, empty Query client, not a global account-independent cache. */
export interface HostQueryClientV3 {
  cancelQueries(): Promise<unknown>;
  clear(): void;
  getQueryCache(): { getAll(): readonly unknown[] };
  getMutationCache(): { getAll(): readonly unknown[] };
}
export type HostSessionSnapshotV3 = Readonly<{
  error?: string;
  identityKey: string;
  session: PublicSessionV2;
  status: "blocked" | "disposed" | "ready" | "restoring" | "transitioning";
}>;
export type HostStorageOptionsV3<T extends Record<string, Json>> = Readonly<{
  moduleId: string;
  schema: Schema<T>;
  maxBytes?: number;
  maxEntries?: number;
}>;
export type HostOwnedDisposableV3 = Readonly<{ dispose(): Promise<void> }>;
export type HostResourcesV3<Q extends HostQueryClientV3> = Readonly<{
  resourceProtocol: 3;
  identity: LifecycleIdentityV3;
  identityKey: string;
  signal: AbortSignal;
  query: Q;
  network: NetworkClient;
  transfers: Pick<
    NetworkRuntimeV3,
    "downloader" | "uploader" | "releaseTransfer"
  >;
  captureFence(): LifecycleCurrentV3["fence"];
  captureCurrent(): LifecycleCurrentV3;
  ownNetwork(
    provider: FencedNativeSessionNetworkProviderV3,
  ): Promise<NetworkRuntimeV3>;
  /** Register a real controller/job; retirement waits for its actual drain.
   * The returned idempotent handle unregisters only after disposal succeeds. */
  ownDisposable(resource: {
    dispose(): void | Promise<void>;
  }): HostOwnedDisposableV3;
  openStorage<T extends Record<string, Json>>(
    options: HostStorageOptionsV3<T>,
  ): Promise<ScopedStorageV3<T>>;
}>;
export type HostSessionV3<Q extends HostQueryClientV3> = Readonly<{
  resourceProtocol: 3;
  snapshot(): HostSessionSnapshotV3;
  subscribe(listener: () => void): () => void;
  resources(): HostResourcesV3<Q>;
  restore(): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
  switchAccount(accountId: string, credentials: SessionSecrets): Promise<void>;
  runMutation<T>(
    work: (input: {
      network: NetworkClient;
      query: Q;
      signal: AbortSignal;
    }) => Promise<T>,
  ): Promise<T>;
  dispose(): Promise<void>;
}>;
export type HostSessionOptionsV3<Q extends HostQueryClientV3> = Omit<
  FencedSessionV3Options,
  "lifecycleV3"
> &
  Readonly<{
    appId: string;
    signal?: AbortSignal;
    domains: Readonly<
      Record<"debug" | "image" | "storage" | "network", NativeDomainLifecycleV3>
    >;
    network: FencedNativeSessionNetworkProviderV3;
    storage: NativeStorageBindingV3;
    digest(value: string): Promise<string>;
    createQuery(): Q;
    /** Close the actual JS Debug controllers. Native lifecycle cleanup remains independent. */
    settleDebug(
      identity: LifecycleIdentityV3,
      signal: AbortSignal,
    ): Promise<void>;
    beforeRestore?(state: PublicSessionV2): void | Promise<void>;
  }>;

function key(identity: LifecycleIdentityV3): string {
  return JSON.stringify([
    identity.installation,
    identity.appId,
    identity.environment,
    identity.accountId,
    identity.generation,
  ]);
}
type Group<Q extends HostQueryClientV3> = {
  identity: LifecycleIdentityV3;
  controller: AbortController;
  query: Q;
  network?: NetworkRuntimeV3;
  networks: Set<Promise<NetworkRuntimeV3>>;
  stores: Set<{ dispose(): void }>;
  disposables: Set<HostOwnedDisposableV3>;
};

/** Shared runtime kernel. Native V3 admission is mandatory; no V2 cleanup adapter or fallback. */
export async function createHostSessionV3<Q extends HostQueryClientV3>(
  options: HostSessionOptionsV3<Q>,
): Promise<HostSessionV3<Q>> {
  const lifetime = new AbortController();
  const listeners = new Set<() => void>();
  const groups = new Map<string, Group<Q>>();
  const queries = new WeakSet<object>();
  let coordinator: FencedSessionCoordinator | undefined;
  let active: Group<Q> | undefined;
  let snapshot: HostSessionSnapshotV3;
  let closed = false,
    busy = false,
    serial = 0;
  let unsubscribe: (() => void) | undefined;
  let disposal: Promise<void> | undefined;
  const timeout = options.timeoutMs ?? 5000;
  if (
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 60000 ||
    typeof options.createQuery !== "function" ||
    typeof options.settleDebug !== "function" ||
    typeof options.digest !== "function" ||
    typeof options.network?.create !== "function" ||
    options.network.capabilities?.controlledTransfers !== 1
  )
    throw Error("host-session-provider-unsupported");
  for (const name of [
    "openStorageLeaseV3",
    "readStorageV3",
    "writeStorageAtomicV3",
    "inspectStorageWriteV3",
  ] as const) {
    if (typeof options.storage?.[name] !== "function")
      throw Error("host-session-storage-v3-required");
  }
  const guard = () => {
    if (closed || lifetime.signal.aborted) throw Error("host-session-disposed");
  };
  const session = () => {
    if (!coordinator) throw Error("host-session-not-attached");
    return coordinator;
  };
  const identity = (state: PublicSessionV2): LifecycleIdentityV3 => {
    if (
      state.fence.environment !== options.environment ||
      !["development", "staging", "production"].includes(
        state.fence.environment,
      )
    )
      throw Error("host-session-identity-scope");
    return {
      installation: state.fence.installation,
      appId: options.appId,
      environment: state.fence
        .environment as LifecycleIdentityV3["environment"],
      accountId: state.accountId,
      generation: state.fence.generation,
    };
  };
  const publish = (status: HostSessionSnapshotV3["status"], error?: string) => {
    const state = session().snapshot();
    snapshot = Object.freeze({
      identityKey: key(identity(state)),
      session: state,
      status,
      ...(error ? { error } : {}),
    });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observation never authorizes IO. */
      }
    }
  };
  const assertEmpty = (query: Q) => {
    if (
      query.getQueryCache().getAll().length ||
      query.getMutationCache().getAll().length
    )
      throw Error("host-session-query-not-settled");
  };
  async function settleGroup(group: Group<Q>) {
    group.controller.abort();
    for (const store of group.stores) store.dispose();
    group.stores.clear();
    await Promise.all(
      [...group.disposables].map((resource) => resource.dispose()),
    );
    // A rejected/late network factory is still observed and disposed; timeout
    // never turns an unsettled resource into a cleanup certificate.
    await Promise.all(
      [...group.networks].map((pending) =>
        pending.then(
          (value) => value.dispose(),
          () => {},
        ),
      ),
    );
    await group.query.cancelQueries();
    group.query.clear();
    assertEmpty(group.query);
    if (active === group) active = undefined;
    groups.delete(key(group.identity));
  }
  async function limited<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error("host-session-timeout")), timeout);
    });
    try {
      return await Promise.race([work, abort]);
    } finally {
      clearTimeout(timer);
    }
  }
  const capture = (group: Group<Q>): LifecycleCurrentV3 => {
    guard();
    if (
      snapshot.status !== "ready" ||
      active !== group ||
      group.controller.signal.aborted
    )
      throw Error("host-session-admission-closed");
    const current = session().currentV3();
    if (key(current.identity) !== key(group.identity))
      throw Error("host-session-stale");
    return current;
  };
  const auth: AuthProvider = {
    capture() {
      const current = session().currentV3();
      if (!session().isCurrent(current.fence))
        throw Error("host-session-auth-closed");
      return {
        scopeId: JSON.stringify([
          key(current.identity),
          current.fence.bootId,
          current.fence.realmId,
        ]),
        generation: current.identity.generation,
        nativeSession: true,
        signal: session().scope.signal,
      };
    },
    isCurrent(value) {
      try {
        const current = session().currentV3();
        return (
          !value.signal?.aborted &&
          value.generation === current.identity.generation &&
          session().isCurrent(current.fence) &&
          value.scopeId ===
            JSON.stringify([
              key(current.identity),
              current.fence.bootId,
              current.fence.realmId,
            ])
        );
      } catch {
        return false;
      }
    },
    async refresh(value, context, signal) {
      if (!auth.isCurrent(value, context) || signal.aborted)
        throw Error("host-session-stale-auth");
      await session().refresh();
      if (!auth.isCurrent(value, context) || signal.aborted)
        throw Error("host-session-stale-auth");
      return auth.capture(context, signal);
    },
  };
  async function bind() {
    const current = session().currentV3();
    const identityKey = key(current.identity);
    if (
      active &&
      key(active.identity) === identityKey &&
      !active.controller.signal.aborted
    ) {
      publish("ready");
      return;
    }
    const existing = groups.get(identityKey);
    if (existing) await settleGroup(existing);
    guard();
    const query = options.createQuery();
    if (!query || typeof query !== "object" || queries.has(query))
      throw Error("host-session-query-reused");
    queries.add(query);
    assertEmpty(query);
    const controller = new AbortController();
    let group: Group<Q>;
    const pendingNetwork = options.network.create({
      identity: current.identity,
      fence: current.fence,
      auth,
      signal: controller.signal,
      captureCurrent: () => capture(group),
    });
    group = {
      identity: current.identity,
      controller,
      query,
      networks: new Set([pendingNetwork]),
      stores: new Set(),
      disposables: new Set(),
    };
    groups.set(identityKey, group);
    void pendingNetwork.then(
      (value) => {
        if (controller.signal.aborted || closed)
          void value.dispose().catch(() => {});
      },
      () => {},
    );
    group.network = await limited(pendingNetwork);
    guard();
    if (controller.signal.aborted) throw Error("host-session-stale");
    active = group;
    publish("ready");
  }
  async function transition(work: () => Promise<void>) {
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
      await bind();
    } catch (error) {
      if (!closed)
        publish(
          "blocked",
          error instanceof SessionV2Error
            ? error.code
            : "session-transition-failed",
        );
      throw error;
    } finally {
      busy = false;
    }
  }
  function resources(): HostResourcesV3<Q> {
    const group = active;
    if (!group || !group.network) throw Error("host-session-admission-closed");
    capture(group);
    return Object.freeze({
      resourceProtocol: 3,
      identity: group.identity,
      identityKey: key(group.identity),
      signal: group.controller.signal,
      query: group.query,
      network: group.network.client,
      transfers: group.network,
      captureCurrent: () => capture(group),
      captureFence: () => capture(group).fence,
      ownDisposable(resource: { dispose(): void | Promise<void> }) {
        capture(group);
        if (typeof resource?.dispose !== "function")
          throw Error("host-session-disposable-required");
        const drain = resource.dispose.bind(resource);
        let flight: Promise<void> | undefined;
        const owned: HostOwnedDisposableV3 = Object.freeze({
          dispose() {
            flight ??= Promise.resolve()
              .then(drain)
              .then(() => {
                group.disposables.delete(owned);
              });
            return flight;
          },
        });
        group.disposables.add(owned);
        return owned;
      },
      async ownNetwork(provider: FencedNativeSessionNetworkProviderV3) {
        const current = capture(group);
        const pending = provider.create({
          identity: current.identity,
          fence: current.fence,
          auth,
          signal: group.controller.signal,
          captureCurrent: () => capture(group),
        });
        group.networks.add(pending);
        void pending.then(
          (value) => {
            if (group.controller.signal.aborted || closed)
              void value.dispose().catch(() => {});
          },
          () => {},
        );
        const runtime = await limited(pending);
        try {
          capture(group);
        } catch (error) {
          await runtime.dispose();
          throw error;
        }
        return runtime;
      },
      async openStorage<T extends Record<string, Json>>(
        value: HostStorageOptionsV3<T>,
      ) {
        capture(group);
        const store = await ScopedStorageV3.open({
          ...value,
          binding: options.storage,
          current: () => capture(group),
          digest: options.digest,
          operationId: options.operationId,
        });
        try {
          capture(group);
        } catch (error) {
          store.dispose();
          throw error;
        }
        group.stores.add(store);
        return store;
      },
    });
  }
  function dispose(): Promise<void> {
    disposal ??= (async () => {
      closed = true;
      ++serial;
      lifetime.abort();
      options.signal?.removeEventListener("abort", onAbort);
      unsubscribe?.();
      coordinator?.dispose();
      const owned = [...groups.values()];
      for (const group of owned) group.controller.abort();
      if (coordinator) publish("disposed");
      listeners.clear();
      const results = await Promise.allSettled(
        owned.map((group) => limited(settleGroup(group))),
      );
      if (results.some((value) => value.status === "rejected"))
        throw Error("host-session-dispose-incomplete");
    })();
    return disposal;
  }
  const onAbort = () => {
    void dispose().catch(() => {});
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (options.signal?.aborted) lifetime.abort();
    guard();
    coordinator = await FencedSessionCoordinator.createV3({
      native: options.native,
      bootId: options.bootId,
      environment: options.environment,
      operationId: options.operationId,
      authProvider: options.authProvider,
      ...(options.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.timeoutMs }),
      ...(options.bootstrapTimeoutMs === undefined
        ? {}
        : { bootstrapTimeoutMs: options.bootstrapTimeoutMs }),
      ...(options.now === undefined ? {} : { now: options.now }),
      lifecycleV3: {
        appId: options.appId,
        domains: options.domains,
        async settleQuery(context) {
          guard();
          const previous = identity(context.previous);
          await options.settleDebug(previous, context.signal);
          const group = groups.get(key(previous));
          if (group) await settleGroup(group);
          guard();
          if (context.signal.aborted) throw Error("host-session-cancelled");
          // The owned registry has been drained, including pending factories.
          // Realm-ID inequality is never used as proof that Query state vanished.
          return {
            realmId: context.next.fence.realmId,
            cleanupTicket: context.ticket,
            previousIdentity: previous,
            status: "settled",
            mode: "old-realm-settled",
          };
        },
      },
    });
    if (closed || lifetime.signal.aborted) coordinator.dispose();
    guard();
    if (options.native.authenticationMode === "anonymous-only") {
      const state = coordinator.snapshot();
      if (
        state.accountId !== null ||
        state.expiresAt !== null ||
        state.phase === "authenticated"
      )
        throw Error("host-session-native-auth-provider-required");
    }
    if (options.beforeRestore)
      await limited(
        Promise.resolve(options.beforeRestore(coordinator.snapshot())),
      );
    guard();
    publish("restoring");
    unsubscribe = coordinator.subscribe((state) => {
      if (closed) return;
      if (
        state.phase === "blocked" ||
        state.phase === "transitioning" ||
        state.cleanupPending
      ) {
        active?.controller.abort();
        publish(state.phase === "blocked" ? "blocked" : "transitioning");
      } else if (state.phase === "anonymous" && !busy) {
        void transition(async () => {}).catch(() => {});
      }
    });
    try {
      await transition(() => session().restore());
    } catch (error) {
      // A known failed restoration must leave an accessible login surface.
      // Unknown outcomes remain blocked in the coordinator and cannot mutate.
      if (
        !(error instanceof SessionV2Error) ||
        ![
          "authentication-failed",
          "restore-required",
          "cleanup-failed",
          "restart-required",
          "outcome-unknown",
        ].includes(error.code)
      )
        throw error;
    }
    return {
      resourceProtocol: 3,
      snapshot: () => snapshot,
      resources,
      dispose,
      subscribe(listener) {
        guard();
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      restore: () => transition(() => session().restore()),
      logout: () => transition(() => session().logout()),
      async switchAccount(accountId, credentials) {
        guard();
        // A compiled guest-only host rejects before retiring its usable guest
        // resources. Native policy independently enforces the same restriction.
        if (options.native.authenticationMode === "anonymous-only")
          throw new SessionV2Error("unsupported");
        return transition(() =>
          session().switchAccount(accountId, credentials),
        );
      },
      async refresh() {
        guard();
        const operation = serial;
        try {
          await session().refresh();
          guard();
          if (operation === serial) publish("ready");
        } catch (error) {
          if (!closed && operation === serial)
            publish("blocked", "session-refresh-failed");
          throw error;
        }
      },
      async runMutation(work) {
        const owned = resources();
        const value = await work(owned);
        owned.captureCurrent();
        return value;
      },
    };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }
}
