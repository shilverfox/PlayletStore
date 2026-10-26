import { NativeSessionAccess } from './NativeSessionAccess';
import { RNOHPackage, RNPackageContext, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationNetwork } from './FoundationNetwork';
import { FoundationHttpBuildPolicy } from './FoundationHttpPolicy';
import { TransferFilesFactory } from './TransferFilesAccess';
export class FoundationHttpPackage extends RNOHPackage {
  private readonly production: boolean;
  private readonly debug: boolean;
  private readonly internal: boolean;
  private readonly filesFactory: TransferFilesFactory | undefined;
  private readonly session: NativeSessionAccess | undefined;
  constructor(ctx: RNPackageContext, filesFactory?: TransferFilesFactory, policy: FoundationHttpBuildPolicy = {production:true,debug:false,internal:false}, session?: NativeSessionAccess) {
    super(ctx); this.filesFactory = filesFactory; this.session = session;
    this.production = policy.production !== false; this.debug = policy.debug === true; this.internal = policy.internal === true;
  }
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationNetwork', (ctx: UITurboModuleContext) => new FoundationNetwork(ctx, this.filesFactory?.(ctx), {production:this.production,debug:this.debug,internal:this.internal}, this.session));
  }
}
