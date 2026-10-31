import type {
  NativeReleaseSessionBindingV3,
  NativeReleaseNetworkBindingV3,
} from '@foundation/native-session/release-v3';
import type { NativeNetworkBindingV3 } from '@foundation/native-network/v3';
import type { NativeModuleFileBinding } from '@foundation/module-runtime/native-storage';
import { NativeModules } from 'react-native';
import { ScriptManager } from '@callstack/repack/client';
import { createReleaseNativeIOV3 as createNativeIO } from '@foundation/release-runtime/native-io-v3';
export type {
  ReleaseNativeIO,
  ReleaseNativeFiles,
} from '@foundation/release-runtime/native-io-v3';

/** Build-owned bindings only; SDK owns the reusable release IO implementation. */
export function createReleaseNativeIOV3(
  options: Omit<
    Parameters<typeof createNativeIO>[0],
    'native' | 'network' | 'locks' | 'scriptManager'
  >,
) {
  return createNativeIO({
    ...options,
    native: NativeModules.FoundationSession as NativeReleaseSessionBindingV3,
    network: NativeModules.FoundationNetwork as NativeNetworkBindingV3 &
      NativeReleaseNetworkBindingV3,
    locks: NativeModules.FoundationFiles as Pick<
      NativeModuleFileBinding,
      'acquireModuleLock' | 'releaseModuleLock'
    >,
    scriptManager: ScriptManager.shared,
  });
}
