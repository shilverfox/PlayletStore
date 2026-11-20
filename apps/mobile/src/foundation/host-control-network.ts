import type {
  NativeNetworkBindingV3,
  NetworkRuntimeV3,
} from '@foundation/native-network/v3';
import type { NetworkTransport } from '@foundation/network';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';

import { createFencedNativeSessionNetworkProviderV3 } from '@foundation/native-network/v3';

const MAX_CONTROL_ORIGINS = 8;

export type HostControlNetwork = {
  create(
    moduleId: 'host-configuration' | 'host-upgrade',
    maxResponseBytes: number,
  ): HostControlTransport;
  readonly installedRuntime: true;
};
export type HostControlTransport = {
  dispose(): Promise<void>;
} & NetworkTransport;

/** External audience credentials remain separate from native Session credentials.
 * Native compiled module/origin/path policy authorizes every actual send. */
export function createHostControlNetwork<Q extends HostQueryClientV3>(options: {
  binding: NativeNetworkBindingV3;
  digest(value: string): Promise<string>;
  internalHost: boolean;
  resources(): HostResourcesV3<Q>;
}): HostControlNetwork {
  return {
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
            ['[::1]', '127.0.0.1', 'localhost'].includes(url.hostname);
          if (
            url.username ||
            url.password ||
            url.hash ||
            (url.protocol !== 'https:' && !loopback)
          )
            throw new Error('host-control-network-origin');
          let pending = runtimes.get(url.origin);
          if (!pending) {
            if (runtimes.size >= MAX_CONTROL_ORIGINS)
              throw new Error('host-control-network-origin-limit');
            pending = (async () => {
              const provider = await createFencedNativeSessionNetworkProviderV3(
                options.binding,
                {
                  allowInsecureHttp: loopback,
                  appId: owned.identity.appId,
                  baseUrl: url.origin + '/',
                  credentialMode: 'host-control',
                  digest: (value) => options.digest(value),
                  environment: owned.identity.environment,
                  maxResponseBytes,
                  moduleId,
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
              headers: request.headers,
              method: request.method,
              path: url.pathname + url.search,
              ...(request.body === undefined ? {} : { body: request.body }),
              auth: false,
              responseType: 'text',
              retry: { baseDelayMs: 1, maxRetries: 0 },
            },
            { signal },
          ).promise;
          guard();
          return {
            bodyText: result.data,
            headers: result.headers,
            status: result.status,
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
    installedRuntime: true,
  };
}
