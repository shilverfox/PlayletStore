import type {
  ImageIdentityBinding,
  ImageSessionIdentity,
} from '../../../../packages/foundation-image/src/identity-cleanup.ts';
import type {
  AuthProvider,
  AuthSnapshot,
  NetworkClient,
} from '../../../../packages/foundation-network/src/index.ts';
import type {
  NativeSessionV2,
  PublicSessionV2,
  SessionFence,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';
import type {
  SessionAuthProvider,
  SessionSecrets,
} from '../../../../packages/foundation-session/src/restoration.ts';
import type {
  Json,
  Options,
  Scope,
} from '../../../../packages/foundation-storage/src/index.ts';

import { QueryClient } from '@tanstack/react-query';

import {
  createImageIdentityCleanup,
  validateImageCleanupReceipt,
  validateImageIdentity,
} from '../../../../packages/foundation-image/src/identity-cleanup.ts';
import {
  FencedSessionCoordinator,
  SessionV2Error,
} from '../../../../packages/foundation-session/src/fenced-v2.ts';
import { createNativeIdentityImageCleanup } from '../../../../packages/foundation-session/src/image-cleanup.ts';
import { createTransactionalStorageCleanup } from '../../../../packages/foundation-session/src/storage-cleanup.ts';
import { ScopedStorage } from '../../../../packages/foundation-storage/src/index.ts';

/** Durable identity excludes boot/realm/revision: a cold realm must retire the old target. */
export type HostSessionIdentity = Readonly<{
  accountId: null | string;
  appId: string;
  environment: Scope['environment'];
  generation: number;
  installation: string;
}>;
export function hostSessionIdentityKey(identity: HostSessionIdentity): string {
  return JSON.stringify([
    identity.installation,
    identity.appId,
    identity.environment,
    identity.accountId,
    identity.generation,
  ]);
}

/** This is a required native adapter contract, NOT implemented by cancelScope v1.
 * A provider must enforce the exact native session fence before starting authorized
 * IO and retire old durable owners across reload. Returning a client with JS-only
 * bearer headers does not satisfy this capability. */
export type HostSessionNetworkProvider = {
  readonly capabilities: {
    durableIdentityRetirement: 1;
    nativeRequestFence: 1;
  };
  create(input: {
    auth: AuthProvider;
    captureFence(): SessionFence;
    fence: SessionFence;
    identity: HostSessionIdentity;
    signal: AbortSignal;
  }): Promise<{ client: NetworkClient; dispose(): Promise<void> }>;
  retireIdentity(
    identity: HostSessionIdentity,
    signal: AbortSignal,
  ): Promise<void>;
};
/** closeIdentity must resolve the persisted exact identity's namespace and await
 * cleanup/reload. A current DebugController.close alone cannot prove cold cleanup. */
export type HostSessionDebugProvider = {
  readonly capabilities: { durableIdentityCleanup: 1 };
  closeIdentity(
    identity: HostSessionIdentity,
    signal: AbortSignal,
  ): Promise<void>;
  prepareIdentity(
    identity: HostSessionIdentity,
    fence: SessionFence,
    signal: AbortSignal,
  ): Promise<void>;
};
export type HostSessionOptions = {
  appId: string;
  authProvider: SessionAuthProvider;
  /** Site admission after the single validated attach, before any begin/tombstone. */
  beforeRestore?: (state: PublicSessionV2) => Promise<void> | void;
  bootId: string;
  debug: HostSessionDebugProvider;
  environment: Scope['environment'];
  images: {
    selectIdentity(input: {
      identity: ImageSessionIdentity;
      protocolVersion: 2;
    }): Promise<unknown>;
  } & ImageIdentityBinding;
  native: NativeSessionV2;
  network: HostSessionNetworkProvider;
  /** Host-owned anchor options; account ledger includes every module namespace. */
  operationId(): string;
  signal?: AbortSignal;
  storage(
    identity: { accountId: string } & HostSessionIdentity,
  ): Options<Record<string, Json>>;
  timeoutMs?: number;
};
export type HostSessionSnapshot = Readonly<{
  error?: string;
  identityKey: string;
  session: PublicSessionV2;
  status: 'blocked' | 'disposed' | 'ready' | 'restoring' | 'transitioning';
}>;
type Resource = {
  controller: AbortController;
  disposed: boolean;
  identity: HostSessionIdentity;
  network?: Awaited<ReturnType<HostSessionNetworkProvider['create']>>;
  query: QueryClient;
};

/** NativeSession owns credentials; the host never writes an independent token store. */
export type HostSession = Awaited<ReturnType<typeof createHostSession>>;

const DEFAULT_TIMEOUT_MS = 5000;
export async function createHostSession(options: HostSessionOptions) {
  if (!supportsProviders(options))
    throw new Error('host-session-provider-unsupported');
  const image = createImageIdentityCleanup(options.images);
  const resources = new Map<string, Resource>();
  const listeners = new Set<() => void>();
  let closed = false;
  let active: Resource | undefined;
  let serial = 0;
  let hostTransitionBusy = false;
  let coordinator: FencedSessionCoordinator | undefined;
  let snapshot: HostSessionSnapshot;
  let removeSession: (() => void) | undefined;
  let disposeFlight: Promise<void> | undefined;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const lifetime = new AbortController();
  const guard = () => {
    if (closed || lifetime.signal.aborted)
      throw new Error('host-session-disposed');
  };
  const identity = (state: PublicSessionV2): HostSessionIdentity => {
    if (
      state.fence.environment !== options.environment ||
      (coordinator &&
        state.fence.installation !== coordinator.snapshot().fence.installation)
    )
      throw new Error('host-session-identity-scope');
    return {
      accountId: state.accountId,
      appId: options.appId,
      environment: options.environment,
      generation: state.fence.generation,
      installation: state.fence.installation,
    };
  };
  const publish = (status: HostSessionSnapshot['status'], error?: string) => {
    if (!coordinator) return;
    const session = coordinator.snapshot();
    snapshot = Object.freeze({
      identityKey: hostSessionIdentityKey(identity(session)),
      session,
      status,
      ...(error ? { error } : {}),
    });
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Observers cannot authorize. */
      }
    }
  };
  const storageOptions = (
    target: { accountId: string } & HostSessionIdentity,
  ) => {
    const selected = options.storage(target);
    if (
      selected.scope.appId !== options.appId ||
      selected.scope.environment !== target.environment ||
      selected.scope.accountId !== target.accountId
    )
      throw new Error('host-session-storage-scope');
    return selected;
  };
  const retireQuery = async (target: HostSessionIdentity) => {
    const key = hostSessionIdentityKey(target);
    const resource = resources.get(key);
    // Query state is realm-local. Cold recovery cannot reach a previous JS heap;
    // native session fence remains required for all of its authorized IO.
    if (!resource) return;
    resource.disposed = true;
    resource.controller.abort();
    await resource.query.cancelQueries();
    resource.query.clear();
    if (active === resource) active = undefined;
    resources.delete(key);
  };
  const storageCleanup = createTransactionalStorageCleanup(async (previous) => {
    // eslint-disable-next-line unicorn/no-null -- Cleanup resolver protocol uses JSON null for anonymous.
    if (previous.accountId === null) return null;
    const target = { ...identity(previous), accountId: previous.accountId };
    const selected = storageOptions(target);
    // lookup ONLY: never prepare a missing old identity at cleanup time.
    const mapping = await ScopedStorage.lookupSessionIdentity(
      selected,
      storageIdentity(target),
    );
    return { ...mapping, options: selected };
  });
  const imageCleanup = createNativeIdentityImageCleanup(
    options.images,
    options.appId,
  );
  const aborted = () => {
    void dispose().catch(() => {});
  };
  options.signal?.addEventListener('abort', aborted, { once: true });
  if (options.signal?.aborted) lifetime.abort();
  try {
    guard();
    coordinator = await FencedSessionCoordinator.create({
      authProvider: options.authProvider,
      bootId: options.bootId,
      cleanup: {
        debug: async (context) => {
          await options.debug.closeIdentity(
            identity(context.previous),
            context.signal,
          );
          if (context.signal.aborted) throw new Error('host-session-cancelled');
        },
        images: imageCleanup,
        network: async (context) => {
          const target = identity(context.previous);
          const resource = resources.get(hostSessionIdentityKey(target));
          if (resource) {
            resource.controller.abort();
            await resource.network?.dispose();
          }
          await options.network.retireIdentity(target, context.signal);
          if (context.signal.aborted) throw new Error('host-session-cancelled');
        },
        query: async (context) => {
          await retireQuery(identity(context.previous));
          if (context.signal.aborted) throw new Error('host-session-cancelled');
        },
        storage: storageCleanup,
      },
      cleanupMode: 'sequential',
      environment: options.environment,
      native: options.native,
      operationId: () => options.operationId(),
      preCommitAnonymousIdentity: async (input) => {
        const target = {
          ...identity({ ...session().snapshot(), fence: input.fence }),
          // eslint-disable-next-line unicorn/no-null -- Native anonymous identity has explicit JSON null account.
          accountId: null,
        };
        await options.debug.prepareIdentity(target, input.fence, input.signal);
      },
      preCommitIdentity: async (input) => {
        guard();
        const target = {
          ...identity({ ...session().snapshot(), fence: input.fence }),
          accountId: input.accountId,
        };
        const selected = storageOptions(target);
        const anchor = await ScopedStorage.open(selected);
        try {
          await anchor.prepareSessionIdentity(storageIdentity(target));
          if (input.signal.aborted) throw new Error('host-session-cancelled');
          await image.prepareIdentity(
            validateImageIdentity(target),
            input.signal,
          );
          await options.debug.prepareIdentity(
            target,
            input.fence,
            input.signal,
          );
        } finally {
          anchor.dispose();
        }
      },
      requireDurableIdentity: true,
      timeoutMs,
    });
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Abort may close this factory while native attach is pending.
    if (closed) coordinator.dispose();
    guard();
    const beforeRestore = options.beforeRestore;
    if (beforeRestore) {
      const attached = coordinator.snapshot();
      await bounded(
        Promise.resolve().then(() =>
          beforeRestore(
            Object.freeze({
              ...attached,
              fence: Object.freeze({ ...attached.fence }),
            }),
          ),
        ),
        timeoutMs,
        lifetime.signal,
      );
      guard();
    }
    publish('restoring');
    removeSession = coordinator.subscribe((state) => {
      if (
        state.phase === 'transitioning' ||
        state.phase === 'blocked' ||
        state.cleanupPending
      ) {
        active?.controller.abort();
        publish(state.phase === 'blocked' ? 'blocked' : 'transitioning');
      } else if (state.phase === 'anonymous' && !hostTransitionBusy) {
        // Native-driven expiry/revocation already performed five-domain cleanup.
        // Rebind a fresh anonymous resource set without starting another native mutation.
        void transition(async () => {}).catch(() => {});
      }
    });
    await transition(() => session().restore());
    return {
      logout() {
        return transition(() => session().logout());
      },
      async refresh() {
        guard();
        const operation = serial;
        try {
          await session().refresh();
          guard();
          if (serial === operation) publish('ready');
        } catch (error) {
          if (!closed && serial === operation)
            publish('blocked', 'session-refresh-failed');
          throw error;
        }
      },
      restore() {
        return transition(() => session().restore());
      },
      snapshot: () => snapshot,
      subscribe(listener: () => void) {
        guard();
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      switchAccount(accountId: string, credentials: SessionSecrets) {
        return transition(() =>
          session().switchAccount(accountId, credentials),
        );
      },
      /** QueryClient belongs to this durable identity; callers must rebind Provider on key change. */
      dispose,
      resources() {
        return current();
      },
      async runMutation<T>(
        work: (input: {
          network: NetworkClient;
          query: QueryClient;
          signal: AbortSignal;
        }) => Promise<T>,
      ): Promise<T> {
        const captured = current();
        const result = await work({
          network: captured.network,
          query: captured.query,
          signal: captured.signal,
        });
        if (
          current().identityKey !== captured.identityKey ||
          captured.signal.aborted
        )
          throw new Error('host-session-stale-mutation');
        return result;
      },
    };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }

  function session() {
    if (!coordinator) throw new Error('host-session-not-attached');
    return coordinator;
  }
  function current() {
    guard();
    if (
      snapshot.status !== 'ready' ||
      !active ||
      active.disposed ||
      active.controller.signal.aborted ||
      !active.network
    )
      throw new Error('host-session-admission-closed');
    const state = session().snapshot();
    if (state.accountId !== null && !session().isCurrent(state.fence))
      throw new Error('host-session-admission-closed');
    const selected = active;
    return {
      captureFence: (): SessionFence => {
        guard();
        if (
          active !== selected ||
          selected.controller.signal.aborted ||
          snapshot.status !== 'ready'
        )
          throw new Error('host-session-stale');
        const latest = session().snapshot();
        if (
          hostSessionIdentityKey(identity(latest)) !==
          hostSessionIdentityKey(selected.identity)
        )
          throw new Error('host-session-stale');
        return session().snapshot().fence;
      },
      identity: active.identity,
      identityKey: hostSessionIdentityKey(active.identity),
      network: active.network.client,
      query: active.query,
      signal: active.controller.signal,
    };
  }
  async function transition(work: () => Promise<void>) {
    guard();
    if (hostTransitionBusy) throw new Error('host-session-busy');
    hostTransitionBusy = true;
    const operation = ++serial;
    active?.controller.abort();
    publish('transitioning');
    try {
      await work();
      guard();
      if (serial !== operation) throw new Error('host-session-stale');
      const state = session().snapshot();
      if (
        state.cleanupPending ||
        !['anonymous', 'authenticated'].includes(state.phase)
      )
        throw new Error('host-session-not-ready');
      const target = identity(state);
      if (target.accountId !== null) {
        const selectedIdentity = validateImageIdentity(target);
        const receipt = await bounded(
          options.images.selectIdentity({
            identity: selectedIdentity,
            protocolVersion: 2,
          }),
          timeoutMs,
          lifetime.signal,
        );
        validateImageCleanupReceipt(receipt, selectedIdentity, 'prepared');
        guard();
      }
      const controller = new AbortController();
      const resource: Resource = {
        controller,
        disposed: false,
        identity: target,
        query: new QueryClient({
          defaultOptions: {
            mutations: { retry: false },
            queries: { retry: false },
          },
        }),
      };
      resources.set(hostSessionIdentityKey(target), resource);
      const auth = createFencedSessionAuthProvider(session(), options.appId);
      try {
        const pending = options.network.create({
          auth,
          captureFence() {
            guard();
            const latest = session().snapshot();
            if (
              controller.signal.aborted ||
              hostSessionIdentityKey(identity(latest)) !==
                hostSessionIdentityKey(target) ||
              (latest.accountId !== null && !session().isCurrent(latest.fence))
            )
              throw new Error('host-session-stale-network');
            return latest.fence;
          },
          fence: state.fence,
          identity: target,
          signal: controller.signal,
        });
        // A late factory result is always disposed, including timeout/dispose.
        void pending.then(
          (value) => {
            if (resource.disposed || controller.signal.aborted)
              void value.dispose().catch(() => {});
          },
          () => {},
        );
        resource.network = await bounded(pending, timeoutMs, lifetime.signal);
        guard();
        if (serial !== operation) throw new Error('host-session-stale');
        active = resource;
        publish('ready');
      } catch (error) {
        resource.disposed = true;
        controller.abort();
        await retireQuery(target);
        throw error;
      }
    } catch (error) {
      if (!closed)
        publish(
          'blocked',
          error instanceof SessionV2Error && error.code === 'restart-required'
            ? 'restart-required'
            : 'session-transition-failed',
        );
      throw error;
    } finally {
      hostTransitionBusy = false;
    }
  }
  function dispose(): Promise<void> {
    disposeFlight ??= performDispose();
    return disposeFlight;
  }
  async function performDispose() {
    closed = true;
    ++serial;
    lifetime.abort();
    options.signal?.removeEventListener('abort', aborted);
    removeSession?.();
    coordinator?.dispose();
    const all = [...resources.values()];
    for (const resource of all) {
      resource.disposed = true;
      resource.controller.abort();
    }
    resources.clear();
    active = undefined;
    publish('disposed');
    listeners.clear();
    const results = await Promise.allSettled(
      all.map((resource) =>
        bounded(
          (async () => {
            await resource.query.cancelQueries();
            resource.query.clear();
            await resource.network?.dispose();
          })(),
          timeoutMs,
          new AbortController().signal,
        ),
      ),
    );
    if (results.some((result) => result.status === 'rejected'))
      throw new Error('host-session-dispose-incomplete');
  }
}
function noop() {
  /* Initial abort disposer until the promise installs its listener. */
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function storageIdentity(target: { accountId: string } & HostSessionIdentity) {
  return {
    accountId: target.accountId,
    environment: target.environment,
    generation: target.generation,
    installation: target.installation,
  };
}

function supportsProviders(value: unknown) {
  const options = record(value),
    auth = record(options.authProvider),
    debug = record(options.debug),
    network = record(options.network);
  const debugCapabilities = record(debug.capabilities),
    networkCapabilities = record(network.capabilities);
  return (
    typeof options.appId === 'string' &&
    options.appId.length > 0 &&
    ['development', 'production', 'staging'].includes(
      String(options.environment),
    ) &&
    typeof options.operationId === 'function' &&
    typeof auth.validate === 'function' &&
    typeof auth.refresh === 'function' &&
    networkCapabilities.nativeRequestFence === 1 &&
    networkCapabilities.durableIdentityRetirement === 1 &&
    typeof network.create === 'function' &&
    typeof network.retireIdentity === 'function' &&
    debugCapabilities.durableIdentityCleanup === 1 &&
    typeof debug.closeIdentity === 'function' &&
    typeof debug.prepareIdentity === 'function' &&
    typeof options.storage === 'function' &&
    typeof record(options.images).selectIdentity === 'function'
  );
}

/** Stable scope across refresh revisions; exact native request fencing remains the native provider's job. */
export function createFencedSessionAuthProvider(
  coordinator: FencedSessionCoordinator,
  appId: string,
): AuthProvider {
  const scope = () => {
    const state = coordinator.snapshot();
    return JSON.stringify([
      state.fence.installation,
      appId,
      state.fence.environment,
      state.accountId,
      state.fence.generation,
      state.fence.bootId,
      state.fence.realmId,
    ]);
  };
  const capture = (): AuthSnapshot => {
    const state = coordinator.snapshot();
    if (!coordinator.isCurrent(state.fence))
      throw new Error('host-session-auth-closed');
    return {
      generation: state.fence.generation,
      nativeSession: true,
      scopeId: scope(),
      signal: coordinator.scope.signal,
    };
  };
  const isCurrent = (value: AuthSnapshot) =>
    value.scopeId === scope() &&
    value.generation === coordinator.snapshot().fence.generation &&
    coordinator.isCurrent(coordinator.snapshot().fence) &&
    !value.signal?.aborted;
  return {
    capture,
    isCurrent,
    async refresh(value) {
      if (!isCurrent(value)) throw new Error('host-session-stale-auth');
      await coordinator.refresh();
      if (!isCurrent(value)) throw new Error('host-session-stale-auth');
      return capture();
    },
  };
}

async function bounded<T>(
  pending: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = noop;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        abort = () => {
          reject(new Error('host-session-disposed'));
        };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        timer = setTimeout(() => {
          reject(new Error('host-session-timeout'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
