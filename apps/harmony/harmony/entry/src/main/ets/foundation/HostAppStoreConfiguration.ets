import BuildProfile from "BuildProfile";
import {
  AppStoreScope,
  AppStoreTarget,
  TrustedAppStoreConfiguration,
  FoundationAppStoreConfiguration,
} from "@foundation/native-app-store";
import { appStoreScope, appStoreTargets } from "./FoundationAppStoreTargets";
/** Data-only adapter: explicit classes avoid cross-HAR object-literal inference. */
class HostAppStoreScope implements AppStoreScope {
  appId: string;
  binaryAppId: string;
  environment: string;
  platform: string;
  channel: string;
  constructor(production: boolean) {
    this.appId = production ? "" : appStoreScope.appId;
    this.binaryAppId = production ? "" : appStoreScope.binaryAppId;
    this.environment = production ? "" : appStoreScope.environment;
    this.platform = production ? "" : appStoreScope.platform;
    this.channel = production ? "" : appStoreScope.channel;
  }
}
class HostAppStoreSnapshot implements TrustedAppStoreConfiguration {
  scope: AppStoreScope;
  targets: AppStoreTarget[];
  constructor(production: boolean) {
    this.scope = new HostAppStoreScope(production);
    this.targets = production ? [] : appStoreTargets;
  }
}
/** Trusted native initialization. Production has no approved target configuration. */
export function configureHostAppStore(): void {
  FoundationAppStoreConfiguration.configure(
    new HostAppStoreSnapshot(BuildProfile.FOUNDATION_PRODUCTION),
  );
}
