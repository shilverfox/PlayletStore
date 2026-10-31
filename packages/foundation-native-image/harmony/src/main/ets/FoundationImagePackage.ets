import {
  RNOHPackage,
  RNPackageContext,
  UITurboModule,
  UITurboModuleContext
} from '@rnoh/react-native-openharmony';
import { ComponentBuilderContext } from '@rnoh/react-native-openharmony';
import { buildFoundationImageView } from './FoundationImageView';
import { FoundationImage } from './FoundationImage';
import { FoundationImageBuildPolicy } from './FoundationImagePolicy';
import { FoundationImageIdentityProvider } from './FoundationImageIdentity';
export class FoundationImagePackage extends RNOHPackage {
  private readonly production: boolean;
  private readonly debug: boolean;
  private readonly internal: boolean;
  private readonly identities: FoundationImageIdentityProvider | undefined;
  constructor(
    ctx: RNPackageContext,
    policy: FoundationImageBuildPolicy = { production: true, debug: false, internal: false },
    identities: FoundationImageIdentityProvider | undefined = undefined
  ) {
    super(ctx);
    this.production = policy.production !== false;
    this.debug = policy.debug === true;
    this.internal = policy.internal === true;
    this.identities = identities;
  }
  override createWrappedCustomRNComponentBuilderByComponentNameMap(): Map<
    string,
    WrappedBuilder<[ComponentBuilderContext]>
  > {
    return new Map<string, WrappedBuilder<[ComponentBuilderContext]>>().set(
      'FoundationImageView',
      wrapBuilder(buildFoundationImageView)
    );
  }
  override getUITurboModuleFactoryByNameMap(): Map<
    string,
    (ctx: UITurboModuleContext) => UITurboModule | null
  > {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>().set(
      'FoundationImage',
      (ctx: UITurboModuleContext) =>
        new FoundationImage(
          ctx,
          { production: this.production, debug: this.debug, internal: this.internal },
          this.identities
        )
    );
  }
}
