import { RNOHPackage, RNPackageContext, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationSecurity } from './FoundationSecurity';
import { SecurityErrorFactory, defaultSecurityErrorFactory } from './FoundationSecurityError';
export class FoundationSecurityPackage extends RNOHPackage {
  private errorFactory: SecurityErrorFactory;
  constructor(ctx: RNPackageContext, errorFactory: SecurityErrorFactory = defaultSecurityErrorFactory) { super(ctx); this.errorFactory = errorFactory; }
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationSecurity', (ctx: UITurboModuleContext) => new FoundationSecurity(ctx, this.errorFactory));
  }
}
