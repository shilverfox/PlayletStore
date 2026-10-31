import type { NetworkTransport } from '@foundation/network';
import type {
  NativeNetworkBindingV3,
  NetworkRuntimeV3,
} from '@foundation/native-network/v3';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';
import { createFencedNativeSessionNetworkProviderV3 } from '@foundation/native-network/v3';

export type HostControlTransport = NetworkTransport & {
  dispose(): Promise<void>;
};
export type HostControlNetwork = {
  readonly resourceProtocol: 3;
  create(
    moduleId: 'host-configuration' | 'host-upgrade',
    maxResponseBytes: number,
  ): HostControlTransport;
};

/** External audience credentials remain separate from native Session credentials.
 * Native compiled module/origin/path policy authorizes every actual send. */
export function createHostControlNetwork<Q extends HostQueryClientV3>(options: {
  binding: NativeNetworkBindingV3;
  resources(): HostResourcesV3<Q>;
  digest(value: string): Promise<string>;
  internalHost: boolean;
}): HostControlNetwork {
  return {
    resourceProtocol: 3,
    create(moduleId, maxResponseBytes) {
      const owned = options.resources();
      const runtimes = new Map<string, Promise<NetworkRuntimeV3>>();
      let closed = false;
      let disposal: Promise<void> | undefined;
      const guard = () => {
        if (closed || owned.signal.aborted)
          throw new Error('host-control-network-closed');
        owned.captureCurrent();
      };
      const send: HostControlTransport = Object.assign(
        async (
          request: Parameters<NetworkTransport>[0],
          signal: AbortSignal,
        ) => {
          guard();
          if (request.nativeSession)
            throw new Error('host-control-network-native-token-forbidden');
          const url = new URL(request.url);
          const loopback =
            options.internalHost &&
            url.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
          if (
            url.username ||
            url.password ||
            url.hash ||
            (url.protocol !== 'https:' && !loopback)
          )
            throw new Error('host-control-network-origin');
          let pending = runtimes.get(url.origin);
          if (!pending) {
            if (runtimes.size >= 8)
              throw new Error('host-control-network-origin-limit');
            pending = (async () => {
              const provider = await createFencedNativeSessionNetworkProviderV3(
                options.binding,
                {
                  appId: owned.identity.appId,
                  environment: owned.identity.environment,
                  moduleId,
                  baseUrl: url.origin + '/',
                  credentialMode: 'host-control',
                  allowInsecureHttp: loopback,
                  digest: options.digest,
                  maxResponseBytes,
                },
              );
              guard();
              const runtime = await owned.ownNetwork(provider);
              if (closed || owned.signal.aborted) {
                await runtime.dispose();
                throw new Error('host-control-network-closed');
              }
              return runtime;
            })();
            runtimes.set(url.origin, pending);
          }
          const runtime = await pending;
          guard();
          const result = await runtime.client.request<string>(
            {
              path: url.pathname + url.search,
              method: request.method,
              headers: request.headers,
              ...(request.body === undefined ? {} : { body: request.body }),
              auth: false,
              responseType: 'text',
              retry: { maxRetries: 0, baseDelayMs: 1 },
            },
            { signal },
          ).promise;
          guard();
          return {
            status: result.status,
            headers: result.headers,
            bodyText: result.data,
          };
        },
        {
          dispose(): Promise<void> {
            disposal ??= (async () => {
              closed = true;
              const results = await Promise.allSettled(
                [...runtimes.values()].map((p) =>
                  p.then(
                    (r) => r.dispose(),
                    () => {},
                  ),
                ),
              );
              if (results.some((r) => r.status === 'rejected'))
                throw new Error('host-control-network-dispose-incomplete');
            })();
            return disposal;
          },
        },
      );
      return send;
    },
  };
}
