// index.d.mts
export * from "./shared.mjs";
export * from "./config.mjs";

// shared.d.mts
export declare const CORE_SHARED_VERSION: "0.1.0-next.0";
export interface CoreShareIdentity {
  name: "@foundation/core";
  version: "0.1.0-next.0";
  entry: string;
  manifestPath: string;
}
export interface SharedDependency {
  singleton: true;
  eager: boolean;
  requiredVersion: string;
  strictVersion?: true;
  import?: string | false;
  version?: string;
}
export interface FederationShared {
  react: SharedDependency;
  "react-native": SharedDependency;
  "@foundation/core": SharedDependency;
}
export declare function readCoreShareIdentity(
  context: string,
): CoreShareIdentity;
export declare function createFederationShared(options: {
  remote: boolean;
  context: string;
}): FederationShared;

// config.d.mts
export interface FederationConfigOptions {
  context: string;
  role: "host" | "remote";
  name: string;
  entry: string;
  mode: "production" | "development";
  platform: "android" | "ios";
  output: {
    path?: string;
    publicPath?: string;
    uniqueName?: string;
    [key: string]: unknown;
  };
  exposes?: Record<string, string>;
  remotes?: Record<string, string>;
  filename?: string;
  resolve?: Record<string, unknown>;
  runtimePlugins?: string[];
  beforePlugins?: unknown[];
  plugins?: unknown[];
}
export interface FederationConfig {
  mode: "production" | "development";
  context: string;
  entry: string;
  resolve: Record<string, unknown>;
  output: FederationConfigOptions["output"];
  module: { rules: unknown[] };
  plugins: unknown[];
}
/** Synchronous. Optional mobile build peers are resolved/validated from context on each invocation. */
export declare function createFederationConfig(
  options: FederationConfigOptions,
): FederationConfig;

// runtime-plugin.d.cts
declare function moduleFallback(): {
  name: "foundation-module-fallback";
  errorLoadRemote(context: {
    id: string;
    lifecycle: string;
    from?: string;
  }):
    | { __esModule: true; default: () => unknown }
    | (() => { __esModule: true; default: () => unknown })
    | undefined;
};
export = moduleFallback;

// runtime-identity.d.mts
export type RuntimePlatform = "android" | "ios";
export type RuntimeProfile = "production" | "module-acceptance";
export type CandidateSigningPolicy = {
  formatVersion: 1;
  protocolVersion: 1;
  appId: string;
} & (
  | {
      platform: "ios-device" | "ios-simulator";
      appIdentifierPrefix: string;
      accessGroup: string;
      teamIdentifier: string | null;
    }
  | {
      platform: "android-device" | "android-debug-emulator";
      signingCertificateSha256: string;
    }
);
/** Validates exact policy fields; does not verify an installed/signed artifact. */
export function validateCandidateSigningPolicy(
  policy: unknown,
  family?: "ios" | "android",
): CandidateSigningPolicy;
export function candidateSigningPolicyHash(
  policy: CandidateSigningPolicy,
): string;
export interface NativeRuntimeBuildSettings {
  schemaVersion: 1;
  appName: string;
  applicationId: string;
  bundler: "metro" | "federation";
  configuration: string;
  debuggable: boolean;
  internalHost: boolean;
  hermesEnabled: true;
  newArchitectureEnabled: boolean;
  architectures: string[];
  candidateEnabled: boolean;
  candidateSigningPolicyHash: string;
  sourceInputs: string[];
  generatedInputs: string[];
  buildType?: string;
  variant?: string;
  minSdk?: number;
  targetSdk?: number;
  compileSdk?: number;
  ndkVersion?: string;
  sdkVersion?: string;
  platformName?: "iphoneos" | "iphonesimulator";
  deploymentTarget?: string;
  versionCode?: number;
  versionName?: string;
}
export interface NativeRuntimeDescriptor {
  schemaVersion: 1;
  platform: RuntimePlatform;
  engineId: string;
  bundleFormat: "metro-js" | "repack-federation-js";
  runtimeId: string;
  basePackageFingerprint: string;
  profile: RuntimeProfile;
  runtimeScope: "build-inputs";
}
/** Requires installed public packages, a JS lock and actual native/codegen files.
 * Absolute output is atomically replaced; detailed reports are immutable. */
export function produceRuntimeIdentity(options: {
  platform: RuntimePlatform;
  profile: RuntimeProfile;
  projectRoot: string;
  settings: NativeRuntimeBuildSettings;
  output: string;
  reportDir: string;
}): {
  descriptor: NativeRuntimeDescriptor;
  report: Readonly<Record<string, unknown>>;
  reportFile: string;
  output: string;
};
