import {
  RNOHPackage,
  RNPackageContext,
  UITurboModule,
  UITurboModuleContext,
} from "@rnoh/react-native-openharmony";
import { FoundationPermissions } from "./FoundationPermissions";
import {
  FoundationPermissionsConfiguration,
  PermissionCameraAvailability,
} from "./FoundationPermissionsConfiguration";
export class FoundationPermissionsPackage extends RNOHPackage {
  constructor(
    ctx: RNPackageContext,
    availability?: PermissionCameraAvailability,
  ) {
    super(ctx);
    if (availability !== undefined)
      FoundationPermissionsConfiguration.configure(availability);
  }
  override getUITurboModuleFactoryByNameMap(): Map<
    string,
    (ctx: UITurboModuleContext) => UITurboModule | null
  > {
    return new Map<
      string,
      (ctx: UITurboModuleContext) => UITurboModule | null
    >().set(
      "FoundationPermissions",
      (ctx: UITurboModuleContext) => new FoundationPermissions(ctx),
    );
  }
}
