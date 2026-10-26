import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationLifecycle } from './FoundationLifecycle';
export class FoundationLifecyclePackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationLifecycle', (ctx: UITurboModuleContext) => new FoundationLifecycle(ctx));
  }
}
