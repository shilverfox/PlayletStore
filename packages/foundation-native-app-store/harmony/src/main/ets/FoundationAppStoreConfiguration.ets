/** Trusted native configuration only; never registered as an RN method. */
export interface AppStoreScope {
  appId: string;
  binaryAppId: string;
  environment: string;
  platform: string;
  channel: string;
}
export interface AppStoreTarget extends AppStoreScope {
  targetId: string;
  uri: string;
  distribution: string;
}
export interface TrustedAppStoreConfiguration {
  scope: AppStoreScope;
  targets: AppStoreTarget[];
}
export class FoundationAppStoreConfiguration {
  private static value: TrustedAppStoreConfiguration = {
    scope: {
      appId: "",
      binaryAppId: "",
      environment: "",
      platform: "",
      channel: "",
    },
    targets: [],
  };
  private static frozen: boolean = false;
  private static copyScope(scope: AppStoreScope): AppStoreScope {
    return {
      appId: scope.appId,
      binaryAppId: scope.binaryAppId,
      environment: scope.environment,
      platform: scope.platform,
      channel: scope.channel,
    };
  }
  private static copy(
    input: TrustedAppStoreConfiguration,
  ): TrustedAppStoreConfiguration {
    return {
      scope: FoundationAppStoreConfiguration.copyScope(input.scope),
      targets: input.targets.map(
        (target: AppStoreTarget): AppStoreTarget => ({
          appId: target.appId,
          binaryAppId: target.binaryAppId,
          environment: target.environment,
          platform: target.platform,
          channel: target.channel,
          targetId: target.targetId,
          uri: target.uri,
          distribution: target.distribution,
        }),
      ),
    };
  }
  private static validate(input: TrustedAppStoreConfiguration): void {
    if (
      !input ||
      Object.keys(input).sort().join(",") !== "scope,targets" ||
      !input.scope ||
      Object.keys(input.scope).sort().join(",") !==
        "appId,binaryAppId,channel,environment,platform" ||
      !Array.isArray(input.targets) ||
      input.targets.length > 64
    )
      throw new Error("E_INVALID_CONFIGURATION");
    const scopeValues: string[] = [
      input.scope.appId,
      input.scope.binaryAppId,
      input.scope.environment,
      input.scope.platform,
      input.scope.channel,
    ];
    if (
      scopeValues.some(
        (value: string) =>
          typeof value !== "string" ||
          value.length > 256 ||
          /[\x00-\x1f]/.test(value),
      )
    )
      throw new Error("E_INVALID_CONFIGURATION");
    if (
      input.targets.length > 0 &&
      (scopeValues.some((value: string) => value.length === 0) ||
        input.scope.platform !== "harmony")
    )
      throw new Error("E_INVALID_CONFIGURATION");
    input.targets.forEach((target: AppStoreTarget): void => {
      if (
        !target ||
        Object.keys(target).sort().join(",") !==
          "appId,binaryAppId,channel,distribution,environment,platform,targetId,uri"
      )
        throw new Error("E_INVALID_CONFIGURATION");
      const values: string[] = [
        target.appId,
        target.binaryAppId,
        target.environment,
        target.platform,
        target.channel,
        target.targetId,
        target.uri,
        target.distribution,
      ];
      if (
        values.some(
          (value: string) =>
            typeof value !== "string" ||
            value.length < 1 ||
            value.length > 256 ||
            /[\x00-\x1f]/.test(value),
        )
      )
        throw new Error("E_INVALID_CONFIGURATION");
    });
  }
  static configure(input: TrustedAppStoreConfiguration): void {
    FoundationAppStoreConfiguration.validate(input);
    const copied: TrustedAppStoreConfiguration =
      FoundationAppStoreConfiguration.copy(input);
    if (
      FoundationAppStoreConfiguration.frozen &&
      JSON.stringify(FoundationAppStoreConfiguration.value) !==
        JSON.stringify(copied)
    )
      throw new Error("E_CONFIGURATION_FROZEN");
    FoundationAppStoreConfiguration.value = copied;
    FoundationAppStoreConfiguration.frozen = true;
  }
  static snapshot(): TrustedAppStoreConfiguration {
    FoundationAppStoreConfiguration.frozen = true;
    return FoundationAppStoreConfiguration.copy(
      FoundationAppStoreConfiguration.value,
    );
  }
}
