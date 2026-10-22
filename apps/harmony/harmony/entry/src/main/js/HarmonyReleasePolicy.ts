import type { HostCompatibility } from "../../../../../../../packages/foundation-module-runtime/src/index.ts";
import type { Scope } from "../../../../../../../packages/foundation-release-runtime/src/validator.ts";
export type HarmonyReleasePolicy = Readonly<{
  schemaVersion: 1;
  enabled: boolean;
  scope: Scope;
  host: HostCompatibility;
  audienceId: string;
  releaseOrigin: string;
  trustedArtifactOrigins: readonly string[];
  releasePublicKeys: Readonly<Record<string, string>>;
  artifactPublicKeys: Readonly<Record<string, string>>;
}>;
export class PreparationError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "PreparationError";
    this.code = code;
  }
}
export function need(value: unknown, code: string): asserts value {
  if (!value) throw new PreparationError(code);
}
function exact(value: any, keys: string[]) {
  need(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join("|") === keys.sort().join("|"),
    "release-policy-schema",
  );
}
const id = (v: unknown) =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
export function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
  return value;
}
export function parseHarmonyReleasePolicy(
  input: unknown,
  testOnlyLoopback = false,
): HarmonyReleasePolicy {
  const p = JSON.parse(JSON.stringify(input));
  exact(p, [
    "schemaVersion",
    "enabled",
    "scope",
    "host",
    "audienceId",
    "releaseOrigin",
    "trustedArtifactOrigins",
    "releasePublicKeys",
    "artifactPublicKeys",
  ]);
  need(
    p.schemaVersion === 1 && typeof p.enabled === "boolean",
    "release-policy-schema",
  );
  if (!p.enabled) return freeze(p) as HarmonyReleasePolicy;
  exact(p.scope, ["appId", "environment", "channel"]);
  need(
    id(p.scope.appId) &&
      id(p.scope.channel) &&
      ["development", "staging", "production"].includes(p.scope.environment) &&
      id(p.audienceId),
    "release-policy-scope",
  );
  exact(p.host, [
    "platform",
    "engineId",
    "bundleFormat",
    "runtimeId",
    "runtimeScope",
    "basePackageFingerprint",
    "sdkVersion",
    "sdkCapabilities",
    "osApi",
  ]);
  need(
    p.host.platform === "harmony" &&
      p.host.bundleFormat === "metro-js" &&
      p.host.runtimeScope === "build-inputs" &&
      /^harmony:sha256:[a-f0-9]{64}$/.test(p.host.runtimeId) &&
      /^[a-f0-9]{64}$/.test(p.host.basePackageFingerprint) &&
      id(p.host.engineId) &&
      /^\d+\.\d+\.\d+$/.test(p.host.sdkVersion) &&
      Number.isSafeInteger(p.host.osApi) &&
      p.host.osApi >= 23,
    "release-policy-host",
  );
  need(
    Array.isArray(p.host.sdkCapabilities) &&
      p.host.sdkCapabilities.length <= 128 &&
      new Set(p.host.sdkCapabilities).size === p.host.sdkCapabilities.length &&
      p.host.sdkCapabilities.every(id),
    "release-policy-host",
  );
  need(
    Array.isArray(p.trustedArtifactOrigins) &&
      p.trustedArtifactOrigins.length >= 1 &&
      p.trustedArtifactOrigins.length <= 16 &&
      new Set(p.trustedArtifactOrigins).size ===
        p.trustedArtifactOrigins.length,
    "release-policy-origin",
  );
  for (const origin of [p.releaseOrigin, ...p.trustedArtifactOrigins]) {
    const u = new URL(origin);
    const loopback =
      testOnlyLoopback &&
      p.scope.environment === "development" &&
      p.scope.appId === "foundation-h17-test" &&
      u.protocol === "http:" &&
      u.hostname === "127.0.0.1";
    need(
      u.origin === origin &&
        !u.username &&
        !u.password &&
        (u.protocol === "https:" || loopback),
      "release-policy-origin",
    );
  }
  for (const keys of [p.releasePublicKeys, p.artifactPublicKeys]) {
    need(
      keys &&
        typeof keys === "object" &&
        !Array.isArray(keys) &&
        Object.keys(keys).length >= 1 &&
        Object.keys(keys).length <= 16 &&
        Object.keys(keys).every(id) &&
        Object.values(keys).every(
          (v) => typeof v === "string" && v.length <= 256,
        ),
      "release-policy-keys",
    );
  }
  return freeze(p) as HarmonyReleasePolicy;
}
