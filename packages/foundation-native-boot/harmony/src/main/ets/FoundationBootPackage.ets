import {
  RNOHPackage,
  UITurboModule,
  UITurboModuleContext,
} from '@rnoh/react-native-openharmony';
import { FoundationBoot } from './FoundationBoot';

/** Initialization is native-only: Ability calls BootCoordinator.begin before RN. */
export class FoundationBootPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationBoot', (ctx: UITurboModuleContext) => new FoundationBoot(ctx));
  }
}
