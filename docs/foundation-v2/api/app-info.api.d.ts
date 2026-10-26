import { type AppInfo } from "@foundation/environment";
export type NativeAppInfoBinding = {
    getInfo(request: {
        protocolVersion: 1;
    }): Promise<unknown>;
};
export declare class AppInfoError extends Error {
    readonly code: "unsupported" | "native-unavailable" | "invalid-native-info";
    constructor(code: "unsupported" | "native-unavailable" | "invalid-native-info");
}
export declare function createAppInfoProvider(binding: NativeAppInfoBinding, trusted: {
    runtimeId: string;
    capabilities: readonly string[];
}): Readonly<{
    getInfo(): Promise<Readonly<{
        appInfo: AppInfo;
        installationId: string;
    }>>;
}>;
