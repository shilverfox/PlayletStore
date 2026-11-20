import type { createDurableHostSessionDebugProvider } from './host-session-debug';
import type { NativeNetworkBindingV3 } from '@foundation/native-network/v3';
import type { NativeSecurityBinding } from '@foundation/security';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';

import {
  createLiteHostDebugPort,
  type PortableDebugBinding,
} from './host-debug-port.ts';

/** removed in P3c. Only project the actual source capture; native retains authorization. */
export function createV3HostDebugPort<Q extends HostQueryClientV3>(
  source: HostResourcesV3<Q>,
  _runtime: Awaited<ReturnType<typeof createDurableHostSessionDebugProvider>>,
  bindings: {
    debug: PortableDebugBinding;
    network: NativeNetworkBindingV3;
    security: NativeSecurityBinding;
  },
) {
  return createLiteHostDebugPort(
    {
      capture() {
        const { fence, identity } = source.captureCurrent();
        return {
          identity: {
            environment: identity.environment,
            generation: identity.generation,
            installation: identity.installation,
          },
          realm: { processNonce: fence.bootId, realmId: fence.realmId },
        };
      },
      signal: source.signal,
    },
    bindings.debug,
  );
}
