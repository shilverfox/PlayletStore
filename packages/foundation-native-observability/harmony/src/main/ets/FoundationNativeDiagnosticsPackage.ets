import {
  RNOHPackage,
  UITurboModule,
  UITurboModuleContext,
} from "@rnoh/react-native-openharmony";
import { FoundationNativeDiagnostics } from "./FoundationNativeDiagnostics";

export class FoundationNativeDiagnosticsPackage extends RNOHPackage {
  override getUITurboModuleFactoryByNameMap(): Map<
    string,
    (ctx: UITurboModuleContext) => UITurboModule | null
  > {
    return new Map<
      string,
      (ctx: UITurboModuleContext) => UITurboModule | null
    >().set(
      "FoundationNativeDiagnostics",
      (ctx: UITurboModuleContext) => new FoundationNativeDiagnostics(ctx),
    );
  }
}
