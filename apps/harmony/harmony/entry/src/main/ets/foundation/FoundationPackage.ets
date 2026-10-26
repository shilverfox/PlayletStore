import { InternalModuleRegistry } from './InternalModuleRegistry';
import { FoundationReleaseRuntime } from './FoundationReleaseRuntime';
import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationBundleRuntime } from './FoundationBundleRuntime';
import { FoundationDebug } from './FoundationDebug';
export class FoundationPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationReleaseRuntime', (ctx: UITurboModuleContext) => new FoundationReleaseRuntime(ctx))
      .set('FoundationBundleRuntime', (ctx: UITurboModuleContext) => (InternalModuleRegistry.factory('FoundationBundleRuntime')?.(ctx) ?? new FoundationBundleRuntime(ctx)))
      .set('FoundationDebug', (ctx: UITurboModuleContext) => (InternalModuleRegistry.factory('FoundationDebug')?.(ctx) ?? new FoundationDebug(ctx)));
  }
}
