import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationAppInfo } from './FoundationAppInfo';
export class FoundationAppInfoPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationAppInfo', (ctx: UITurboModuleContext) => new FoundationAppInfo(ctx));
  }
}
