export { createPortableReleaseIO } from './release-native-io';
export type {
  PortableReleaseIOFactory,
  PortableReleaseIOOptions,
  ReleaseNativeFiles,
  ReleaseNativeIO,
} from './release-native-io';

// Kept for internal host tooling until P3c removes its old protocol producer.
import type { NativeModuleFileBinding } from '@foundation/module-runtime/native-storage';
import type { NativeNetworkBindingV3 } from '@foundation/native-network/v3';
import type {
  NativeReleaseNetworkBindingV3,
  NativeReleaseSessionBindingV3,
} from '@foundation/native-session/release-v3';

import { ScriptManager } from '@callstack/repack/client';
import { createReleaseNativeIOV3 as createNativeIO } from '@foundation/release-runtime/native-io-v3';
import { NativeModules } from 'react-native';

/** Build-owned bindings only; SDK owns the reusable release IO implementation. */
export function createReleaseNativeIOV3(
  options: Omit<
    Parameters<typeof createNativeIO>[0],
    'locks' | 'native' | 'network' | 'scriptManager'
  >,
) {
  return createNativeIO({
    ...options,
    locks: NativeModules.FoundationFiles as Pick<
      NativeModuleFileBinding,
      'acquireModuleLock' | 'releaseModuleLock'
    >,
    native: NativeModules.FoundationSession as NativeReleaseSessionBindingV3,
    network: NativeModules.FoundationNetwork as NativeNetworkBindingV3 &
      NativeReleaseNetworkBindingV3,
    scriptManager: ScriptManager.shared,
  });
}
