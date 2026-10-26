import { configureHostPermissions } from '../../../main/ets/foundation/HostPermissionsConfiguration';
import { UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { InternalModuleRegistry, InternalModuleFactory } from '../../../main/ets/foundation/InternalModuleRegistry';
import { FoundationDebug, ScanSession } from './FoundationDebug';
import { FoundationBundleRuntime } from './FoundationBundleRuntime';
export function installInternalModules(): void {
  configureHostPermissions();
  InternalModuleRegistry.install(new Map<string, InternalModuleFactory>()
    .set('FoundationDebug', (ctx: UITurboModuleContext) => new FoundationDebug(ctx))
    .set('FoundationBundleRuntime', (ctx: UITurboModuleContext) => new FoundationBundleRuntime(ctx)),
    (text?: string, code?: string): boolean => ScanSession.finish(text, code));
}
