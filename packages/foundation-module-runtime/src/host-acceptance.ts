import type { Declaration } from "../../foundation-config/src/schema.ts";
import type { HostModuleDeclarations } from "./host-declarations.ts";
import { declaration } from "../../foundation-config/src/schema.ts";
import { selectReleaseHostModules } from "./host-declarations.ts";

/** Public, compiled diagnostic policy. Validation never grants native/internal authority. */
export type AcceptanceScope = Readonly<{
  appId: string;
  environment: "development";
  channel: string;
}>;
export type HostAcceptance = Readonly<{
  schemaVersion: 1;
  enabled: true;
  profile: "diagnostic-services";
  scope: AcceptanceScope;
  expectedIdentities: Readonly<Record<string, string>>;
  platforms: Readonly<
    Record<
      "android" | "ios",
      Readonly<{
        binaryAppId: string;
        baseline: "build-inputs";
        sdkVersion: string;
        sdkCapabilities: readonly [];
        modules: Readonly<Record<string, never>>;
        osApi: number;
      }>
    >
  >;
  release: Readonly<{
    origin: string;
    provisionOrigin: string;
    releasePublicKeys: Readonly<Record<string, string>>;
    artifactPublicKeys: Readonly<Record<string, string>>;
  }>;
  configuration: Readonly<{
    origin: string;
    provisionOrigin: string;
    audienceId: string;
    publicKeys: Readonly<Record<string, string>>;
    declaration: Declaration;
  }>;
}>;
function fail(): never {
  throw Error("host-acceptance-rejected");
}
function object(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    fail();
  return value as Record<string, unknown>;
}
function exact(value: unknown, keys: string[]) {
  const raw = object(value);
  if (
    Object.keys(raw).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(raw, key))
  )
    fail();
  return raw;
}
function id(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) ||
    ["__proto__", "constructor", "prototype"].includes(value)
  )
    fail();
  return value;
}
export function acceptanceOrigin(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(value)
  )
    fail();
  const url = new URL(value),
    port = Number(url.port);
  if (url.origin !== value || port < 1 || port > 65535) fail();
  return value;
}
function keys(value: unknown): Readonly<Record<string, string>> {
  const raw = object(value),
    entries = Object.entries(raw);
  if (!entries.length || entries.length > 8) fail();
  const result: Record<string, string> = Object.create(null);
  for (const [name, key] of entries) {
    id(name);
    // Exact P-256 SPKI DER public point. Native verification remains authoritative.
    if (
      typeof key !== "string" ||
      !/^MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[A-Za-z0-9+/]{86}==$/.test(key)
    )
      fail();
    result[name] = key;
  }
  return Object.freeze(result);
}
function endpoint(value: unknown, signing: boolean) {
  const raw = exact(
    value,
    signing
      ? ["origin", "provisionOrigin", "releasePublicKeys", "artifactPublicKeys"]
      : [
          "origin",
          "provisionOrigin",
          "audienceId",
          "publicKeys",
          "declaration",
        ],
  );
  return {
    raw,
    origin: acceptanceOrigin(raw.origin),
    provisionOrigin: acceptanceOrigin(raw.provisionOrigin),
  };
}
export function validateHostAcceptance(
  input: unknown,
  declarations: HostModuleDeclarations,
): HostAcceptance | undefined {
  const raw = object(input);
  if (raw.enabled === false) {
    exact(raw, ["schemaVersion", "enabled"]);
    if (raw.schemaVersion !== 1) fail();
    return undefined;
  }
  exact(raw, [
    "schemaVersion",
    "enabled",
    "profile",
    "scope",
    "expectedIdentities",
    "platforms",
    "release",
    "configuration",
  ]);
  if (
    raw.schemaVersion !== 1 ||
    raw.enabled !== true ||
    raw.profile !== "diagnostic-services"
  )
    fail();
  const scope = exact(raw.scope, ["appId", "environment", "channel"]);
  if (scope.environment !== "development") fail();
  const selection = selectReleaseHostModules(
    declarations,
    raw.expectedIdentities,
  );
  const platforms = exact(raw.platforms, ["android", "ios"]);
  const resultPlatforms = Object.create(null) as Record<
    "android" | "ios",
    {
      binaryAppId: string;
      baseline: "build-inputs";
      sdkVersion: string;
      sdkCapabilities: readonly [];
      modules: Readonly<Record<string, never>>;
      osApi: number;
    }
  >;
  for (const platform of ["android", "ios"] as const) {
    const p = exact(platforms[platform], [
      "binaryAppId",
      "baseline",
      "sdkVersion",
      "sdkCapabilities",
      "modules",
      "osApi",
    ]);
    if (
      p.baseline !== "build-inputs" ||
      typeof p.sdkVersion !== "string" ||
      !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(p.sdkVersion) ||
      !Array.isArray(p.sdkCapabilities) ||
      p.sdkCapabilities.length !== 0 ||
      Object.keys(object(p.modules)).length !== 0 ||
      !Number.isSafeInteger(p.osApi) ||
      (p.osApi as number) < 1 ||
      (p.osApi as number) > 10000
    )
      fail();
    resultPlatforms[platform] = Object.freeze({
      binaryAppId: id(p.binaryAppId),
      baseline: "build-inputs",
      sdkVersion: p.sdkVersion,
      sdkCapabilities: Object.freeze([]) as readonly [],
      modules: Object.freeze({}),
      osApi: p.osApi as number,
    });
  }
  const release = endpoint(raw.release, true),
    config = endpoint(raw.configuration, false);
  const declared = declaration(config.raw.declaration);
  if (
    selection.moduleIds.some(
      (moduleId) =>
        !declared.modules.includes(moduleId) ||
        declared.protectedModules.includes(moduleId),
    )
  )
    fail();
  return Object.freeze({
    schemaVersion: 1,
    enabled: true,
    profile: "diagnostic-services",
    scope: Object.freeze({
      appId: id(scope.appId),
      environment: "development",
      channel: id(scope.channel),
    }),
    expectedIdentities: selection.identities,
    platforms: Object.freeze(resultPlatforms),
    release: Object.freeze({
      origin: release.origin,
      provisionOrigin: release.provisionOrigin,
      releasePublicKeys: keys(release.raw.releasePublicKeys),
      artifactPublicKeys: keys(release.raw.artifactPublicKeys),
    }),
    configuration: Object.freeze({
      origin: config.origin,
      provisionOrigin: config.provisionOrigin,
      audienceId: id(config.raw.audienceId),
      publicKeys: keys(config.raw.publicKeys),
      declaration: declared,
    }),
  });
}
