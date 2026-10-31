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
