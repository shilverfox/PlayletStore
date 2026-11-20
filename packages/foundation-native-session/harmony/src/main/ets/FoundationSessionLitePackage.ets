import { RNOHPackage, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationSessionLite } from './FoundationSessionLite';

export class FoundationSessionLitePackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<
    string,
    (ctx: UITurboModuleContext) => UITurboModule | null
  > {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>().set(
      'FoundationSessionLite',
      (ctx: UITurboModuleContext) => new FoundationSessionLite(ctx)
    );
  }
}
