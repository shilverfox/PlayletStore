import { type AppInfo } from "@foundation/environment";
export type NativeAppInfoBinding = {
    getInfo(request: {
        protocolVersion: 1;
    }): Promise<unknown>;
    getRuntimeCompatibility?(request: {
        protocolVersion: 1;
    }): Promise<unknown>;
};
export type NativeRuntimeCompatibility = Readonly<{
    schemaVersion: 1;
    platform: "android" | "ios";
    engineId: string;
    bundleFormat: string;
    runtimeId: string;
    basePackageFingerprint: string;
    profile: "module-acceptance" | "production";
    runtimeScope: "build-inputs";
}>;
/** Reads the descriptor actually packaged in the installed binary. Source input
 * identity is deliberately separate from ABI or device qualification. */
export declare function readNativeRuntimeCompatibility(binding: Pick<NativeAppInfoBinding, "getRuntimeCompatibility">, platform: NativeRuntimeCompatibility["platform"]): Promise<NativeRuntimeCompatibility>;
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
