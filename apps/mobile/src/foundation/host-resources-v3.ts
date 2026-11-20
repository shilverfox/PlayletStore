import type { NativeDownloadResult } from '@foundation/native-network';
import type { NetworkRequest, NetworkResponse } from '@foundation/network';
import type { Json } from '@foundation/scoped-storage/v3';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';
import type {
  HostResources,
  HostStorage,
  HostTransferInput,
  IdentityTicket,
  LiteIdentity,
} from '@foundation/session/lite';

/** removed in P3c. Projection of existing guarantees; never creates authority. */
type V2ResourceSource<Q> = Readonly<{
  captureFence(): Readonly<{
    bootId: string;
    environment: string;
    generation: number;
    installation: string;
    realmId: string;
  }>;
  identityKey: string;
  network: {
    request(
      input: NetworkRequest,
      options?: { signal?: AbortSignal },
    ): { promise: Promise<NetworkResponse<unknown>> };
  };
  query: Q;
  signal: AbortSignal;
}>;

export function narrowV3Resources<Q extends HostQueryClientV3>(
  source: HostResourcesV3<Q>,
) {
  const identity: LiteIdentity = Object.freeze({
    environment: source.identity.environment,
    generation: source.identity.generation,
    installation: source.identity.installation,
  });
  const capture = (): IdentityTicket => {
    const current = source.captureCurrent();
    return Object.freeze({
      identity,
      realm: Object.freeze({
        processNonce: current.fence.bootId,
        realmId: current.fence.realmId,
      }),
    });
  };
  const assertCurrent = (ticket: IdentityTicket) => {
    const current = capture();
    if (
      source.signal.aborted ||
      ticket.identity.installation !== current.identity.installation ||
      ticket.identity.environment !== current.identity.environment ||
      ticket.identity.generation !== current.identity.generation ||
      ticket.realm.processNonce !== current.realm.processNonce ||
      ticket.realm.realmId !== current.realm.realmId
    )
      throw new Error('host-resources-stale');
  };
  const result = {
    assertCurrent,
    capture,
    identity,
    identityKey: source.identityKey,
    async openStorage<T extends Record<string, Json>>(
      moduleId: string,
      validate: (data: unknown) => T,
    ): Promise<HostStorage<T>> {
      const ticket = capture();
      const store = await source.openStorage({
        moduleId,
        schema: {
          dataClassification: 'non-sensitive',
          validate,
          version: 1,
        },
      });
      assertCurrent(ticket);
      return {
        async compareAndSet(version, data) {
          assertCurrent(ticket);
          const value = await store.compareAndSwap(version, validate(data));
          assertCurrent(ticket);
          return value;
        },
        dispose: () => {
          store.dispose();
        },
        async read() {
          assertCurrent(ticket);
          const value = await store.snapshot();
          assertCurrent(ticket);
          return { data: validate(value.data), version: value.revision };
        },
      };
    },
    ownDisposable: source.ownDisposable,
    query: source.query,
    async request(input: NetworkRequest, signal?: AbortSignal) {
      const ticket = capture();
      const value = await source.network.request(input, { signal }).promise;
      assertCurrent(ticket);
      return value;
    },
    resourceProtocol: 'lite-1',
    signal: source.signal,
    async transfer(input: HostTransferInput) {
      const ticket = capture();
      const value = await source.transfers.downloader.downloadWithResult(input);
      assertCurrent(ticket);
      return value;
    },
  } satisfies HostResources<
    NetworkRequest,
    NetworkResponse<unknown>,
    HostTransferInput,
    NativeDownloadResult,
    Q
  >;
  return result;
}

/**
 * removed in P3c. Forward-only projection of the internal V2 host. V2 never
 * offered scoped storage or transfers, so those fail explicitly instead of
 * being synthesized.
 */
export function narrowV2Resources<Q>(source: V2ResourceSource<Q>) {
  const capture = (): IdentityTicket => {
    const fence = source.captureFence();
    return Object.freeze({
      identity: Object.freeze({
        environment: fence.environment as LiteIdentity['environment'],
        generation: fence.generation,
        installation: fence.installation,
      }),
      realm: Object.freeze({
        processNonce: fence.bootId,
        realmId: fence.realmId,
      }),
    });
  };
  const identity = capture().identity;
  const assertCurrent = (ticket: IdentityTicket) => {
    const current = capture();
    if (
      source.signal.aborted ||
      ticket.identity.installation !== current.identity.installation ||
      ticket.identity.environment !== current.identity.environment ||
      ticket.identity.generation !== current.identity.generation ||
      ticket.realm.processNonce !== current.realm.processNonce ||
      ticket.realm.realmId !== current.realm.realmId
    )
      throw new Error('host-resources-stale');
  };
  const result = {
    assertCurrent,
    capture,
    identity,
    identityKey: source.identityKey,
    openStorage<T extends Record<string, Json>>(): Promise<HostStorage<T>> {
      return Promise.reject(new Error('host-storage-unavailable-v2'));
    },
    ownDisposable(resource: { dispose(): Promise<void> | void }) {
      let settled: Promise<void> | undefined;
      const dispose = () =>
        (settled ??= Promise.resolve().then(() => resource.dispose()));
      const onAbort = () => void dispose();
      if (source.signal.aborted) void dispose();
      else source.signal.addEventListener('abort', onAbort, { once: true });
      return Object.freeze({
        dispose: () => {
          source.signal.removeEventListener('abort', onAbort);
          return dispose();
        },
      });
    },
    query: source.query,
    async request(input: NetworkRequest, signal?: AbortSignal) {
      const ticket = capture();
      const value = await source.network.request(input, { signal }).promise;
      assertCurrent(ticket);
      return value;
    },
    resourceProtocol: 'lite-1',
    signal: source.signal,
    transfer(): Promise<NativeDownloadResult> {
      return Promise.reject(new Error('host-transfer-unavailable-v2'));
    },
  } satisfies HostResources<
    NetworkRequest,
    NetworkResponse<unknown>,
    HostTransferInput,
    NativeDownloadResult,
    Q
  >;
  return result;
}
