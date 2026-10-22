import { FoundationReleaseRuntime } from './FoundationReleaseRuntime';
import { FoundationAppStore } from './FoundationAppStore';
import { FoundationPermissions } from './FoundationPermissions';
import { FoundationConnectivity } from './FoundationConnectivity';
import { FoundationAppInfo, FoundationLifecycle } from './FoundationHostServices';
import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationBoot } from './FoundationBoot';
import { FoundationBundleRuntime } from './FoundationBundleRuntime';
import { FoundationImage } from './FoundationImage';
import { FoundationDebug } from './FoundationDebug';
import { FoundationNetwork } from './FoundationNetwork';
import { FoundationFiles } from './FoundationFiles';
import { FoundationSecurity } from './FoundationSecurity';
export class FoundationPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationReleaseRuntime', (ctx: UITurboModuleContext) => new FoundationReleaseRuntime(ctx))
      .set('FoundationAppStore', (ctx: UITurboModuleContext) => new FoundationAppStore(ctx))
      .set('FoundationPermissions', (ctx: UITurboModuleContext) => new FoundationPermissions(ctx))
      .set('FoundationConnectivity', (ctx: UITurboModuleContext) => new FoundationConnectivity(ctx))
      .set('FoundationAppInfo', (ctx: UITurboModuleContext) => new FoundationAppInfo(ctx))
      .set('FoundationLifecycle', (ctx: UITurboModuleContext) => new FoundationLifecycle(ctx))
      .set('FoundationBoot', (ctx: UITurboModuleContext) => new FoundationBoot(ctx))
      .set('FoundationBundleRuntime', (ctx: UITurboModuleContext) => new FoundationBundleRuntime(ctx))
      .set('FoundationImage', (ctx: UITurboModuleContext) => new FoundationImage(ctx))
      .set('FoundationDebug', (ctx: UITurboModuleContext) => new FoundationDebug(ctx))
      .set('FoundationNetwork', (ctx: UITurboModuleContext) => new FoundationNetwork(ctx))
      .set('FoundationFiles', (ctx: UITurboModuleContext) => new FoundationFiles(ctx))
      .set('FoundationSecurity', (ctx: UITurboModuleContext) => new FoundationSecurity(ctx));
  }
}
