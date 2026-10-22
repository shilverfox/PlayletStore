import {
  declaration,
  identifier,
  integer,
  record,
  canonical,
} from "../../foundation-config/src/schema.ts";
import type { Declaration, Scope } from "../../foundation-config/src/schema.ts";

export class UpgradeError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "UpgradeError";
    this.code = code;
  }
}
export function fail(code: string): never {
  throw new UpgradeError(code);
}
export function checkCancellation(signal: AbortSignal, code: string): void {
  if (signal.aborted) fail(code);
}
export type Version = readonly [number, number, number];
export type Target = Readonly<{
  id: string;
  appId: string;
  binaryAppId: string;
  environment: Scope["environment"];
  channel: string;
  platform: Scope["platform"];
  distribution: "public" | "internal";
  label: string;
  uri: string;
}>;
export type Catalog = Readonly<{
  targets: readonly Target[];
  reasons: Readonly<Record<string, string>>;
}>;
export type Policy = Readonly<{
  minimumVersion: string;
  recommendedVersion: string;
  minimumBuild: number;
  recommendedBuild: number;
  targetId: string;
  reasonId: string;
}>;
export const version = (raw: unknown): Version => {
  if (
    typeof raw !== "string" ||
    !/^(0|[1-9]\d{0,5})(?:\.(0|[1-9]\d{0,5})){0,2}$/.test(raw)
  )
    fail("invalid-host-version");
  const parts = raw.split(".").map(Number);
  while (parts.length < 3) parts.push(0);
  return Object.freeze(parts) as unknown as Version;
};
export function compareVersion(a: Version, b: Version): number {
  for (const i of [0, 1, 2] as const) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}
export function buildNumber(raw: unknown): number {
  if (typeof raw !== "string" || !/^(0|[1-9]\d{0,15})$/.test(raw))
    fail("invalid-host-build");
  return integer(Number(raw));
}
function label(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    raw.length < 1 ||
    raw.length > 256 ||
    /[\x00-\x1f]/.test(raw)
  )
    fail("invalid-compiled-catalog");
  return raw;
}
export function catalog(raw: unknown): Catalog {
  const r = record(raw, ["targets", "reasons"]);
  if (!Array.isArray(r.targets) || !r.targets.length || r.targets.length > 64)
    fail("invalid-compiled-catalog");
  const targets = r.targets.map((v): Target => {
    const t = record(v, [
      "id",
      "appId",
      "binaryAppId",
      "environment",
      "channel",
      "platform",
      "distribution",
      "label",
      "uri",
    ]);
    if (
      !["development", "staging", "production"].includes(
        String(t.environment),
      ) ||
      !["android", "ios", "harmony"].includes(String(t.platform)) ||
      !["internal", "public"].includes(String(t.distribution))
    )
      fail("invalid-compiled-catalog");
    const uri = label(t.uri);
    // Targets are compiled constants. Public schemes are restricted to verified store listing formats.
    if (t.distribution === "public") {
      const valid =
        t.platform === "android"
          ? /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(
              uri,
            )
          : t.platform === "ios" &&
            /^https:\/\/itunes\.apple\.com\/app\/id[1-9]\d{0,19}$/.test(uri);
      if (!valid) fail("unsupported-store-target");
      if (
        t.platform === "android" &&
        uri !==
          "https://play.google.com/store/apps/details?id=" +
            identifier(t.binaryAppId)
      )
        fail("store-binary-identity-mismatch");
    } else if (
      !/^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[1-9]\d{0,4})?(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$/.test(
        uri,
      ) ||
      /(?:^|\/)\.\.?($|\/)|%2e|%2f|%5c/i.test(uri)
    )
      fail("invalid-internal-target");
    return Object.freeze({
      id: identifier(t.id),
      appId: identifier(t.appId),
      binaryAppId: identifier(t.binaryAppId),
      environment: t.environment as Target["environment"],
      channel: identifier(t.channel),
      platform: t.platform as Target["platform"],
      distribution: t.distribution as Target["distribution"],
      label: label(t.label),
      uri,
    });
  });
  if (new Set(targets.map((t) => t.id)).size !== targets.length)
    fail("duplicate-target");
  const reasons = record(
    r.reasons,
    [],
    Object.keys((r.reasons ?? {}) as object),
  );
  if (!Object.keys(reasons).length || Object.keys(reasons).length > 64)
    fail("invalid-compiled-catalog");
  const fixed = Object.fromEntries(
    Object.entries(reasons).map(([key, text]) => [
      identifier(key),
      label(text),
    ]),
  );
  return Object.freeze({
    targets: Object.freeze(targets),
    reasons: Object.freeze(fixed),
  });
}
export function upgradeDeclaration(c: Catalog): Declaration {
  const fixed = catalog(c),
    features: Record<string, unknown> = {};
  for (const prefix of ["minimum", "recommended"]) {
    for (const part of ["Major", "Minor", "Patch"])
      features[prefix + part] = {
        type: "number",
        default: 0,
        min: 0,
        max: 999999,
      };
    features[prefix + "Build"] = {
      type: "number",
      default: 0,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    };
  }
  const firstTarget = fixed.targets[0],
    firstReason = Object.keys(fixed.reasons)[0];
  if (!firstTarget || firstReason === undefined)
    fail("invalid-compiled-catalog");
  features.targetId = {
    type: "string",
    default: firstTarget.id,
    values: fixed.targets.map((t) => t.id),
  };
  features.reasonId = {
    type: "string",
    default: firstReason,
    values: Object.keys(fixed.reasons),
  };
  return declaration({
    features,
    modules: ["host-recovery"],
    protectedModules: ["host-recovery"],
  });
}
export function policy(
  raw: unknown,
  c: Catalog,
  s: Pick<Scope, "appId" | "environment" | "channel" | "platform">,
): Policy {
  const r = record(raw, [
    "minimumVersion",
    "recommendedVersion",
    "minimumBuild",
    "recommendedBuild",
    "targetId",
    "reasonId",
  ]);
  const min = version(r.minimumVersion),
    rec = version(r.recommendedVersion),
    minimumBuild = integer(r.minimumBuild),
    recommendedBuild = integer(r.recommendedBuild);
  if (compareVersion(min, rec) > 0 || minimumBuild > recommendedBuild)
    fail("inconsistent-upgrade-policy");
  const targetId = identifier(r.targetId),
    reasonId = identifier(r.reasonId),
    target = c.targets.find((t) => t.id === targetId);
  if (
    !target ||
    canonical({
      appId: target.appId,
      environment: target.environment,
      channel: target.channel,
      platform: target.platform,
    }) !==
      canonical({
        appId: s.appId,
        environment: s.environment,
        channel: s.channel,
        platform: s.platform,
      }) ||
    !Object.hasOwn(c.reasons, reasonId)
  )
    fail("upgrade-target-scope-mismatch");
  return Object.freeze({
    minimumVersion: min.join("."),
    recommendedVersion: rec.join("."),
    minimumBuild,
    recommendedBuild,
    targetId,
    reasonId,
  });
}
export function policyFeatures(
  p: Policy,
): Readonly<Record<string, number | string>> {
  const [minimumMajor, minimumMinor, minimumPatch] = version(p.minimumVersion),
    [recommendedMajor, recommendedMinor, recommendedPatch] = version(
      p.recommendedVersion,
    );
  return Object.freeze({
    minimumMajor,
    minimumMinor,
    minimumPatch,
    recommendedMajor,
    recommendedMinor,
    recommendedPatch,
    minimumBuild: p.minimumBuild,
    recommendedBuild: p.recommendedBuild,
    targetId: p.targetId,
    reasonId: p.reasonId,
  });
}
export function featuresPolicy(
  f: Readonly<Record<string, unknown>>,
  c: Catalog,
  s: Pick<Scope, "appId" | "environment" | "channel" | "platform">,
): Policy {
  record(f, [
    "minimumMajor",
    "minimumMinor",
    "minimumPatch",
    "recommendedMajor",
    "recommendedMinor",
    "recommendedPatch",
    "minimumBuild",
    "recommendedBuild",
    "targetId",
    "reasonId",
  ]);
  return policy(
    {
      minimumVersion: [f.minimumMajor, f.minimumMinor, f.minimumPatch]
        .map((v) => integer(v, 0, 999999))
        .join("."),
      recommendedVersion: [
        f.recommendedMajor,
        f.recommendedMinor,
        f.recommendedPatch,
      ]
        .map((v) => integer(v, 0, 999999))
        .join("."),
      minimumBuild: f.minimumBuild,
      recommendedBuild: f.recommendedBuild,
      targetId: f.targetId,
      reasonId: f.reasonId,
    },
    c,
    s,
  );
}
