import {
  UITurboModule,
  UITurboModuleContext,
} from "@rnoh/react-native-openharmony";
import { HostLifecycle } from "@foundation/native-lifecycle";
import {
  AppStoreTarget,
  TrustedAppStoreConfiguration,
  FoundationAppStoreConfiguration,
} from "./FoundationAppStoreConfiguration";
export interface AppStoreRequest {
  protocolVersion: number;
  appId: string;
  binaryAppId: string;
  environment: string;
  platform: string;
  channel: string;
  targetId: string;
  uri: string;
}
export interface AppStoreReceipt {
  schemaVersion: number;
  opened: boolean;
  platform: string;
  channel: string;
  targetId: string;
}
export class AppStoreError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
export class FoundationAppStore extends UITurboModule {
  private closed: boolean = false;
  private static busy: boolean = false;
  private readonly configuration: TrustedAppStoreConfiguration;
  constructor(ctx: UITurboModuleContext) {
    super(ctx);
    this.configuration = FoundationAppStoreConfiguration.snapshot();
  }
  private foreground(): void {
    if (this.closed) throw new AppStoreError("E_DISPOSED");
    try {
      HostLifecycle.capture(this.ctx.uiAbilityContext);
    } catch (error) {
      throw new AppStoreError("E_BACKGROUND");
    }
  }
  private target(input: AppStoreRequest): AppStoreTarget {
    const appStoreScope = this.configuration.scope;
    const appStoreTargets = this.configuration.targets;
    if (
      !input ||
      Object.keys(input).sort().join(",") !==
        "appId,binaryAppId,channel,environment,platform,protocolVersion,targetId,uri" ||
      input.protocolVersion !== 1
    )
      throw new AppStoreError("E_INVALID_ARGUMENT");
    const strings: string[] = [
      input.appId,
      input.binaryAppId,
      input.environment,
      input.platform,
      input.channel,
      input.targetId,
      input.uri,
    ];
    if (
      strings.some(
        (value: string) =>
          typeof value !== "string" ||
          value.length < 1 ||
          value.length > 256 ||
          /[\x00-\x1f]/.test(value),
      )
    )
      throw new AppStoreError("E_INVALID_ARGUMENT");
    if (appStoreTargets.length === 0) throw new AppStoreError("E_UNSUPPORTED");
    if (
      appStoreTargets.length > 64 ||
      appStoreScope.platform !== "harmony" ||
      appStoreScope.binaryAppId !==
        this.ctx.uiAbilityContext.abilityInfo.bundleName ||
      input.appId !== appStoreScope.appId ||
      input.binaryAppId !== appStoreScope.binaryAppId ||
      input.environment !== appStoreScope.environment ||
      input.platform !== appStoreScope.platform ||
      input.channel !== appStoreScope.channel
    )
      throw new AppStoreError("E_TARGET_REJECTED");
    const matched: AppStoreTarget[] = appStoreTargets.filter(
      (target: AppStoreTarget) => target.targetId === input.targetId,
    );
    if (matched.length !== 1) throw new AppStoreError("E_TARGET_REJECTED");
    const target: AppStoreTarget = matched[0];
    if (
      target.appId !== input.appId ||
      target.binaryAppId !== input.binaryAppId ||
      target.environment !== input.environment ||
      target.platform !== input.platform ||
      target.channel !== input.channel ||
      target.uri !== input.uri ||
      target.distribution !== "internal" ||
      !/^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[1-9]\d{0,4})?(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$/.test(
        target.uri,
      )
    )
      throw new AppStoreError("E_TARGET_REJECTED");
    return target;
  }
  async openAppStore(input: AppStoreRequest): Promise<AppStoreReceipt> {
    if (this.closed) throw new AppStoreError("E_DISPOSED");
    const target: AppStoreTarget = this.target(input);
    this.foreground();
    if (FoundationAppStore.busy) throw new AppStoreError("E_BUSY");
    FoundationAppStore.busy = true;
    try {
      await this.ctx.uiAbilityContext.openLink(target.uri, {
        appLinkingOnly: false,
      });
      if (this.closed) throw new AppStoreError("E_DISPOSED");
      return {
        schemaVersion: 1,
        opened: true,
        platform: "harmony",
        channel: target.channel,
        targetId: target.targetId,
      };
    } catch (error) {
      if (this.closed) throw new AppStoreError("E_DISPOSED");
      throw new AppStoreError("E_UNAVAILABLE");
    } finally {
      FoundationAppStore.busy = false;
    }
  }
  override __onDestroy__(): void {
    this.closed = true;
  }
}
