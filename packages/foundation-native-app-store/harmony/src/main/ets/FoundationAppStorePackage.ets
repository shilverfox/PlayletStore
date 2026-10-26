import {
  RNOHPackage,
  RNPackageContext,
  UITurboModule,
  UITurboModuleContext,
} from "@rnoh/react-native-openharmony";
import { FoundationAppStore } from "./FoundationAppStore";
import {
  FoundationAppStoreConfiguration,
  TrustedAppStoreConfiguration,
} from "./FoundationAppStoreConfiguration";
export class FoundationAppStorePackage extends RNOHPackage {
  constructor(
    ctx: RNPackageContext,
    configuration?: TrustedAppStoreConfiguration,
  ) {
    super(ctx);
    if (configuration !== undefined)
      FoundationAppStoreConfiguration.configure(configuration);
    FoundationAppStoreConfiguration.snapshot();
  }
  override getUITurboModuleFactoryByNameMap(): Map<
    string,
    (ctx: UITurboModuleContext) => UITurboModule | null
  > {
    return new Map<
      string,
      (ctx: UITurboModuleContext) => UITurboModule | null
    >().set(
      "FoundationAppStore",
      (ctx: UITurboModuleContext) => new FoundationAppStore(ctx),
    );
  }
}
