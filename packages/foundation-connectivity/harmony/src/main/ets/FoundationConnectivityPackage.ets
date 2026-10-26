import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationConnectivity } from './FoundationConnectivity';

export class FoundationConnectivityPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationConnectivity', (ctx: UITurboModuleContext) => new FoundationConnectivity(ctx));
  }
}
