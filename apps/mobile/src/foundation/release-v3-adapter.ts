import type { PortableReleaseIOFactory } from './release-native-io-v3';
import type {
  HostQueryClientV3,
  HostResourcesV3,
} from '@foundation/session/host-v3';

import { createReleaseNativeIOV3 as createNativeIO } from '@foundation/release-runtime/native-io-v3';

export type ReleaseV3Bindings = Pick<
  Parameters<typeof createNativeIO>[0],
  'locks' | 'native' | 'network' | 'scriptManager'
>;

/** Portable ticket is checked against the real old capture; it is never a forged fence. */
export function createV3ReleaseIOFactory<Q extends HostQueryClientV3>(
  source: () => HostResourcesV3<Q>,
  bindings: ReleaseV3Bindings,
): PortableReleaseIOFactory {
  return async ({ ticket, ...options }) => {
    const resources = source();
    const current = resources.captureCurrent();
    if (
      ticket.identity.installation !== current.identity.installation ||
      ticket.identity.environment !== current.identity.environment ||
      ticket.identity.generation !== current.identity.generation ||
      ticket.realm.processNonce !== current.fence.bootId ||
      ticket.realm.realmId !== current.fence.realmId
    )
      throw new Error('release-native-stale-ticket');
    return createNativeIO({ ...options, ...bindings, resources });
  };
}
