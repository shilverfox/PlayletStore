export type EnvironmentConfig = Readonly<{
    environmentId: string;
    endpoints: Readonly<Record<string, string>>;
}>;
export type EnvironmentPolicy = {
    mode: "internal" | "release";
    allowed: Readonly<Record<string, Readonly<Record<string, string>>>>;
    releaseEnvironmentId: string;
};
export declare function validateEnvironmentConfig(input: unknown, policy: EnvironmentPolicy): EnvironmentConfig;
export type AppInfo = Readonly<{
    appId: string;
    hostVersion: string;
    buildId: string;
    runtimeId: string;
    platform: "android" | "ios" | "harmony";
    systemVersion: string;
    apiVersion: string;
    language: string;
    timeZone: string;
    screen: Readonly<{
        width: number;
        height: number;
        scale: number;
    }>;
    capabilities: readonly string[];
}>;
export declare function validateAppInfo(input: unknown): AppInfo;
/** Unambiguous key, not a filesystem path. Callers must use a storage adapter. */
export declare function namespace(environmentId: string, moduleId: string, accountId: string | null): string;
