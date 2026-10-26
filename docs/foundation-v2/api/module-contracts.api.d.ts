// artifact-manifest.d.mts
export type FoundationPlatform = "android" | "ios" | "harmony";
export type BundleFormat =
  | "repack-federation-js"
  | "metro-js"
  | "hermes-bytecode";
/** Currently an input digest, never a statement of device compatibility. */
export type RuntimeScope = "build-inputs";
export interface RuntimeComponents {
  rn: string;
  engine: string;
  nativeDependencies: string;
  codegen: string;
  sharedDependencies: string;
  configuration: string;
}
export interface RuntimeFingerprint {
  scope: RuntimeScope;
  platform: FoundationPlatform;
  engineId: string;
  bundleFormat: BundleFormat;
  components: RuntimeComponents;
  runtimeId: string;
}
export interface ArtifactMetadata {
  moduleId: string;
  moduleVersion: string;
  buildId: string;
  platform: FoundationPlatform;
  engineId: string;
  bundleFormat: BundleFormat;
  runtimeId: string;
  runtimeScope: RuntimeScope;
  basePackageFingerprint: string;
  sdkVersionRange: string;
  sdkCapabilities: string[];
  routes: string[];
  entry: string;
  federationManifest?: string;
  dependencies: Record<string, string>;
  osApiRange?: { min: number; max?: number };
}
export interface ArtifactFile {
  path: string;
  size: number;
  sha256: string;
}
export interface ArtifactManifest extends ArtifactMetadata {
  schemaVersion: 1;
  artifactId: string;
  files: ArtifactFile[];
}
export interface HostCompatibility {
  platform: FoundationPlatform;
  engineId: string;
  bundleFormat: BundleFormat;
  runtimeId: string;
  runtimeScope: RuntimeScope;
  basePackageFingerprint: string;
  sdkVersion: string;
  sdkCapabilities: string[];
  osApi?: number;
  modules?: Record<string, string>;
}
export const FOUNDATION_MANIFEST_FILENAME: "foundation-manifest.json";
export const PLATFORMS: readonly FoundationPlatform[];
export const BUNDLE_FORMATS: readonly BundleFormat[];
export function sha256(data: string | Uint8Array): string;
export function canonicalJson(value: unknown): string;
export function validateArtifactPath(file: unknown): string;
export function satisfiesSdkRange(sdkVersion: string, range: string): boolean;
export function createRuntimeFingerprint(
  platform: FoundationPlatform,
  engineId: string,
  bundleFormat: BundleFormat,
  components: RuntimeComponents,
): RuntimeFingerprint;
export function createArtifactManifest(
  directory: string,
  metadata: ArtifactMetadata,
): ArtifactManifest;
export function validateArtifactManifest(manifest: unknown): ArtifactManifest;
export function validateArtifactDirectory(
  directory: string,
  manifest: ArtifactManifest,
  host?: HostCompatibility,
): {
  moduleId: string;
  platform: FoundationPlatform;
  artifactId: string;
  files: number;
};
export function assertHostCompatibility(
  manifest: ArtifactManifest,
  host: HostCompatibility,
): true;

// platform-artifact-policy.d.mts
import type { ArtifactManifest } from './artifact-manifest.mjs';
/** Run after general manifest validation; no new stored fields or identity. */
export function assertPlatformArtifactPaths(manifest: ArtifactManifest): void;
