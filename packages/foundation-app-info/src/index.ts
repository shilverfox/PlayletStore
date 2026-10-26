import { validateAppInfo, type AppInfo } from "@foundation/environment";
export type NativeAppInfoBinding = {
  getInfo(request: { protocolVersion: 1 }): Promise<unknown>;
};
export class AppInfoError extends Error {
  readonly code: "unsupported" | "native-unavailable" | "invalid-native-info";
  constructor(
    code: "unsupported" | "native-unavailable" | "invalid-native-info",
  ) {
    super(code);
    this.code = code;
  }
}
export function createAppInfoProvider(
  binding: NativeAppInfoBinding,
  trusted: { runtimeId: string; capabilities: readonly string[] },
) {
  if (!binding || typeof binding.getInfo !== "function")
    throw new AppInfoError("unsupported");
  const getInfo = binding.getInfo.bind(binding);
  const runtimeId = trusted.runtimeId,
    capabilities = Object.freeze([...trusted.capabilities]);
  if (
    !runtimeId?.trim() ||
    runtimeId.length > 512 ||
    capabilities.some((x) => typeof x !== "string" || !x.trim()) ||
    new Set(capabilities).size !== capabilities.length
  )
    throw new AppInfoError("invalid-native-info");
  return Object.freeze({
    async getInfo(): Promise<
      Readonly<{ appInfo: AppInfo; installationId: string }>
    > {
      let raw: unknown;
      try {
        raw = await getInfo({ protocolVersion: 1 });
      } catch (error) {
        if ((error as { code?: string })?.code === "E_UNSUPPORTED")
          throw new AppInfoError("unsupported");
        throw new AppInfoError("native-unavailable");
      }
      try {
        if (!raw || typeof raw !== "object" || Array.isArray(raw))
          throw Error();
        const value = raw as Record<string, unknown>;
        const keys = [
          "schemaVersion",
          "appId",
          "hostVersion",
          "buildId",
          "platform",
          "systemVersion",
          "apiVersion",
          "language",
          "timeZone",
          "screen",
          "installationId",
        ];
        if (
          Object.keys(value).length !== keys.length ||
          keys.some((key) => !Object.hasOwn(value, key)) ||
          Object.keys(value).some((key) => !keys.includes(key)) ||
          value.schemaVersion !== 1
        )
          throw Error();
        const { installationId, schemaVersion: _, ...info } = value;
        if (
          typeof installationId !== "string" ||
          !/^[a-f0-9]{32}$/.test(installationId)
        )
          throw Error();
        for (const key of [
          "appId",
          "hostVersion",
          "buildId",
          "systemVersion",
          "apiVersion",
          "language",
          "timeZone",
        ])
          if (
            typeof info[key] !== "string" ||
            (info[key] as string).length > 256 ||
            /[\u0000-\u001f]/.test(info[key] as string)
          )
            throw Error();
        const appInfo = validateAppInfo({ ...info, runtimeId, capabilities });
        if (
          appInfo.screen.width > 65536 ||
          appInfo.screen.height > 65536 ||
          appInfo.screen.scale > 16
        )
          throw Error();
        return Object.freeze({ appInfo, installationId });
      } catch {
        throw new AppInfoError("invalid-native-info");
      }
    },
  });
}
