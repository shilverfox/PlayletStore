import type {
  HostResources,
  HostStorage,
  HostTransferInput,
  IdentityTicket,
  LiteIdentity,
} from '@foundation/session/lite';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';
import type { Json } from '@foundation/scoped-storage/v3';
import type { NativeDownloadResult } from '@foundation/native-network';
import type { NetworkRequest, NetworkResponse } from '@foundation/network';

/** removed in P3c. Projection of existing guarantees; never creates authority. */
export function narrowV3Resources<Q extends HostQueryClientV3>(
  source: HostResourcesV3<Q>,
) {
  const identity: LiteIdentity = Object.freeze({
    installation: source.identity.installation,
    environment: source.identity.environment,
    generation: source.identity.generation,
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
    resourceProtocol: 'lite-1',
    identity,
    identityKey: source.identityKey,
    signal: source.signal,
    query: source.query,
    capture,
    assertCurrent,
    async request(input: NetworkRequest, signal?: AbortSignal) {
      const ticket = capture();
      const value = await source.network.request(input, { signal }).promise;
      assertCurrent(ticket);
      return value;
    },
    async transfer(input: HostTransferInput) {
      const ticket = capture();
      const value = await source.transfers.downloader.downloadWithResult(input);
      assertCurrent(ticket);
      return value;
    },
    async openStorage<T extends Record<string, Json>>(
      moduleId: string,
      validate: (data: unknown) => T,
    ): Promise<HostStorage<T>> {
      const ticket = capture();
      const store = await source.openStorage({
        moduleId,
        schema: {
          version: 1,
          dataClassification: 'non-sensitive',
          validate,
        },
      });
      assertCurrent(ticket);
      return {
        async read() {
          assertCurrent(ticket);
          const value = await store.snapshot();
          assertCurrent(ticket);
          return { version: value.revision, data: validate(value.data) };
        },
        async compareAndSet(version, data) {
          assertCurrent(ticket);
          const value = await store.compareAndSwap(version, validate(data));
          assertCurrent(ticket);
          return value;
        },
        dispose: () => store.dispose(),
      };
    },
    ownDisposable: source.ownDisposable,
  } satisfies HostResources<
    NetworkRequest,
    NetworkResponse<unknown>,
    HostTransferInput,
    NativeDownloadResult,
    Q
  >;
  return result;
}
