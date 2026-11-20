import type {
  HostControlNetwork,
  HostControlTransport,
} from './host-control-network';
import type { PortableHostResources } from './host-session-port';
import type { TransportRequest, TransportResponse } from '@foundation/network';
import type { IdentityTicket, Realm } from '@foundation/session/lite';
export type NativeLiteControlBinding = {
  cancelNetworkRequest(input: {
    realm: Realm;
    requestId: string;
  }): Promise<unknown>;
  controlRequest(input: {
    body: null | string;
    headers: Readonly<Record<string, string>>;
    maxResponseBytes: number;
    method: string;
    moduleId: string;
    requestId: string;
    ticket: IdentityTicket;
    url: string;
  }): Promise<TransportResponse>;
};
let sequence = 0;
/** External control credentials are checked by the native compiled control policy. */
export function createLiteControlNetwork(
  resources: () => PortableHostResources,
  native: NativeLiteControlBinding,
): HostControlNetwork {
  return {
    create(moduleId, maxResponseBytes) {
      const owned = resources();
      const ticket = owned.capture();
      const tasks = new Map<string, Promise<unknown>>();
      let closed = false;
      let disposal: Promise<void> | undefined;
      const check = () => {
        if (closed || owned.signal.aborted)
          throw new Error('host-control-network-closed');
        owned.assertCurrent(ticket);
      };
      const dispose = () =>
        (disposal ??= (async () => {
          closed = true;
          await Promise.allSettled(
            [...tasks.keys()].map((requestId) =>
              native.cancelNetworkRequest({ realm: ticket.realm, requestId }),
            ),
          );
          await Promise.allSettled(tasks.values());
        })());
      const onRetired = () => {
        void dispose();
      };
      owned.signal.addEventListener('abort', onRetired, { once: true });
      const send: HostControlTransport = Object.assign(
        async (request: TransportRequest, signal: AbortSignal) => {
          check();
          if (request.nativeSession)
            throw new Error('host-control-network-native-token-forbidden');
          if (
            typeof native.controlRequest !== 'function' ||
            typeof native.cancelNetworkRequest !== 'function'
          )
            throw new Error('host-control-native-lite-required');
          const requestId = `control-${++sequence}-${request.requestId}`;
          let drain: Promise<unknown> = Promise.resolve();
          const cancel = () => {
            drain = native.cancelNetworkRequest({
              realm: ticket.realm,
              requestId,
            });
            void drain.catch(() => {});
          };
          signal.addEventListener('abort', cancel, { once: true });
          if (signal.aborted) {
            signal.removeEventListener('abort', cancel);
            throw new Error('host-control-network-cancelled');
          }
          const work = native.controlRequest({
            // eslint-disable-next-line unicorn/no-null -- Native controlRequest bridge contract requires null when body is absent.
            body: request.body ?? null,
            headers: request.headers,
            maxResponseBytes,
            method: request.method,
            moduleId,
            requestId,
            ticket,
            url: request.url,
          });
          tasks.set(requestId, work);
          try {
            const reply = await work;
            check();
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal can abort while awaiting native.controlRequest.
            if (signal.aborted)
              throw new Error('host-control-network-cancelled');
            return reply;
          } finally {
            signal.removeEventListener('abort', cancel);
            tasks.delete(requestId);
            await drain;
          }
        },
        {
          dispose: async () => {
            owned.signal.removeEventListener('abort', onRetired);
            await dispose();
          },
        },
      );
      return send;
    },
    installedRuntime: true,
  };
}
