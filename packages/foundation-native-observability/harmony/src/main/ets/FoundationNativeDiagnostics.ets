import {
  UITurboModule,
  UITurboModuleContext,
} from "@rnoh/react-native-openharmony";
import { FoundationDiagnosticsHost } from "./FoundationDiagnosticsHost";
export { FoundationDiagnosticsHost } from "./FoundationDiagnosticsHost";
export type { NativeDiagnosticsConfiguration } from "./FoundationDiagnosticsHost";

export class FoundationNativeDiagnostics extends UITurboModule {
  constructor(ctx: UITurboModuleContext) {
    super(ctx);
  }
  async getStatus(): Promise<string> {
    return FoundationDiagnosticsHost.getStatus();
  }
  async readPending(limit: number): Promise<string> {
    return FoundationDiagnosticsHost.readPending(limit);
  }
  async acknowledge(reportId: string): Promise<string> {
    return FoundationDiagnosticsHost.acknowledge(reportId);
  }
  async clear(): Promise<string> {
    return FoundationDiagnosticsHost.clear();
  }
}
