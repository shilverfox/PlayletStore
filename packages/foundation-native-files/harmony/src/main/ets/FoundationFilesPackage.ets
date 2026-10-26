import { RNOHPackage, RNPackageContext, UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { FoundationFiles } from './FoundationFiles';
import { FilesBuildPolicy } from './FilesBuildPolicy';
export class FoundationFilesPackage extends RNOHPackage {
  private readonly production: boolean;
  private readonly debug: boolean;
  private readonly internal: boolean;
  constructor(ctx: RNPackageContext, policy: FilesBuildPolicy = {production:true,debug:false,internal:false}) {
    super(ctx); this.production = policy.production !== false; this.debug = policy.debug === true; this.internal = policy.internal === true;
  }
  override getUITurboModuleFactoryByNameMap(): Map<string, (ctx: UITurboModuleContext) => UITurboModule | null> {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set('FoundationFiles', (ctx: UITurboModuleContext) => new FoundationFiles(ctx, {production:this.production,debug:this.debug,internal:this.internal}));
  }
}
