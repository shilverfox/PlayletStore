export type Scope = Readonly<{
  appId: string;
  environment: "development" | "staging" | "production";
  channel: string;
  platform: "android" | "ios" | "harmony";
  runtimeId: string;
  audienceId: string;
}>;
export type Feature = Readonly<
  | { type: "boolean"; default: boolean }
  | { type: "number"; default: number; min: number; max: number }
  | { type: "string"; default: string; values: readonly string[] }
>;
export type Declaration = Readonly<{
  features: Readonly<Record<string, Feature>>;
  modules: readonly string[];
  protectedModules: readonly string[];
}>;
export type Configuration = Readonly<{
  features: Readonly<Record<string, boolean | number | string>>;
  disabledModules: readonly string[];
  disableMode: "new-entry-and-next-restart";
}>;
export type Payload = Scope &
  Readonly<{
    schemaVersion: 1;
    declarationSha256: string;
    revision: number;
    issuedAt: number;
    expiresAt: number;
    config: Configuration;
  }>;
export type SignedConfig = Readonly<{
  payload: Payload;
  signature: Readonly<{
    algorithm: "ecdsa-p256-sha256";
    keyId: string;
    value: string;
  }>;
}>;
export class ConfigError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "ConfigError";
    this.code = code;
  }
}
export function fail(code: string): never {
  throw new ConfigError(code);
}
export function record(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("invalid-schema");
  const object = value as Record<string, unknown>;
  if (
    required.some((k) => !Object.hasOwn(object, k)) ||
    Object.keys(object).some((k) => ![...required, ...optional].includes(k))
  )
    fail("invalid-schema");
  return object;
}
export function identifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) ||
    ["__proto__", "constructor", "prototype"].includes(value)
  )
    fail("invalid-identifier");
  return value;
}
/** Runtime ABI digest IDs use colons; ordinary identifiers remain unchanged. */
export function runtimeIdentifier(value: unknown): string {
  if (
    typeof value === "string" &&
    /^(android|ios|harmony):sha256:[a-f0-9]{64}$/.test(value)
  )
    return value;
  return identifier(value);
}
export function integer(
  value: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    fail("invalid-number");
  return value;
}
function strings(value: unknown, max = 128): readonly string[] {
  if (!Array.isArray(value) || value.length > max) fail("invalid-list");
  const result = value.map(identifier);
  if (new Set(result).size !== result.length) fail("invalid-list");
  return Object.freeze(result.sort());
}
export function declaration(value: unknown): Declaration {
  const r = record(value, ["features", "modules", "protectedModules"]);
  const f = record(r.features, [], Object.keys((r.features ?? {}) as object));
  if (Object.keys(f).length > 128) fail("too-many-features");
  const features: Record<string, Feature> = Object.create(null) as Record<
    string,
    Feature
  >;
  for (const [name, raw] of Object.entries(f)) {
    identifier(name);
    if (
      name.startsWith("foundation-") ||
      [
        "appId",
        "environment",
        "channel",
        "platform",
        "runtimeId",
        "audienceId",
        "endpoints",
        "trustedKeys",
        "capabilities",
        "hostVersion",
        "hostRecovery",
        "internalHost",
      ].includes(name)
    )
      fail("reserved-feature");
    const t = record(raw, ["type", "default"], ["min", "max", "values"]);
    if (t.type === "boolean") {
      if (Object.keys(t).length !== 2 || typeof t.default !== "boolean")
        fail("invalid-declaration");
      features[name] = Object.freeze({ type: "boolean", default: t.default });
    } else if (t.type === "number") {
      if (
        Object.keys(t).length !== 4 ||
        typeof t.min !== "number" ||
        typeof t.max !== "number" ||
        !Number.isFinite(t.min) ||
        !Number.isFinite(t.max) ||
        t.min > t.max ||
        typeof t.default !== "number" ||
        !Number.isFinite(t.default) ||
        t.default < t.min ||
        t.default > t.max
      )
        fail("invalid-declaration");
      features[name] = Object.freeze({
        type: "number",
        default: t.default,
        min: t.min,
        max: t.max,
      });
    } else if (t.type === "string") {
      if (
        Object.keys(t).length !== 3 ||
        !Array.isArray(t.values) ||
        !t.values.length ||
        t.values.length > 64 ||
        t.values.some(
          (v) =>
            typeof v !== "string" || v.length > 256 || /[\x00-\x1f]/.test(v),
        ) ||
        new Set(t.values).size !== t.values.length ||
        typeof t.default !== "string" ||
        !t.values.includes(t.default)
      )
        fail("invalid-declaration");
      features[name] = Object.freeze({
        type: "string",
        default: t.default,
        values: Object.freeze(([...t.values] as string[]).sort()),
      });
    } else fail("invalid-declaration");
  }
  const modules = strings(r.modules),
    specified = strings(r.protectedModules);
  if (specified.some((m) => !modules.includes(m)))
    fail("invalid-protected-module");
  const protectedModules = Object.freeze([
    ...new Set([
      ...specified,
      ...modules.filter(
        (m) =>
          m.startsWith("foundation-") ||
          ["host", "recovery", "host-recovery"].includes(m),
      ),
    ]),
  ]);
  return Object.freeze({
    features: Object.freeze(features),
    modules,
    protectedModules,
  });
}
export function configuration(
  value: unknown,
  d: Declaration,
  fillDefaults = false,
): Configuration {
  const r = record(value, ["features", "disabledModules"], ["disableMode"]);
  if (
    r.disableMode !== undefined &&
    r.disableMode !== "new-entry-and-next-restart"
  )
    fail("invalid-disable-mode");
  const f = record(
      r.features,
      fillDefaults ? [] : Object.keys(d.features),
      Object.keys(d.features),
    ),
    features: Record<string, boolean | number | string> = Object.create(
      null,
    ) as Record<string, boolean | number | string>;
  for (const [key, def] of Object.entries(d.features)) {
    const v = Object.hasOwn(f, key) ? f[key] : def.default;
    if (
      (def.type === "boolean" && typeof v !== "boolean") ||
      (def.type === "number" &&
        (typeof v !== "number" ||
          !Number.isFinite(v) ||
          v < def.min ||
          v > def.max)) ||
      (def.type === "string" &&
        (typeof v !== "string" || !def.values.includes(v)))
    )
      fail("invalid-feature");
    features[key] = v as boolean | number | string;
  }
  const disabledModules = strings(r.disabledModules);
  if (
    disabledModules.some(
      (m) => !d.modules.includes(m) || d.protectedModules.includes(m),
    )
  )
    fail("invalid-kill-module");
  return Object.freeze({
    features: Object.freeze(features),
    disabledModules,
    disableMode: "new-entry-and-next-restart",
  });
}
export function scope(value: unknown): Scope {
  const r = record(value, [
    "appId",
    "environment",
    "channel",
    "platform",
    "runtimeId",
    "audienceId",
  ]);
  if (
    !["development", "staging", "production"].includes(String(r.environment)) ||
    !["android", "ios", "harmony"].includes(String(r.platform))
  )
    fail("invalid-scope");
  return Object.freeze({
    appId: identifier(r.appId),
    environment: r.environment as Scope["environment"],
    channel: identifier(r.channel),
    platform: r.platform as Scope["platform"],
    runtimeId: runtimeIdentifier(r.runtimeId),
    audienceId: identifier(r.audienceId),
  });
}
export function canonical(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(o)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(o[k]))
        .join(",") +
      "}"
    );
  }
  return fail("non-json-config");
}
export function envelope(
  value: unknown,
  d: Declaration,
  expected: Scope,
  declarationSha256: string,
  maxTtlMs: number,
  now: number,
  allowExpired = false,
): SignedConfig {
  const r = record(value, ["payload", "signature"]),
    p = record(r.payload, [
      "schemaVersion",
      "declarationSha256",
      "appId",
      "environment",
      "channel",
      "platform",
      "runtimeId",
      "audienceId",
      "revision",
      "issuedAt",
      "expiresAt",
      "config",
    ]);
  const s = scope(
    Object.fromEntries(Object.keys(expected).map((k) => [k, p[k]])),
  );
  if (canonical(s) !== canonical(expected)) fail("scope-mismatch");
  if (p.declarationSha256 !== declarationSha256) fail("declaration-mismatch");
  if (p.schemaVersion !== 1) fail("unsupported-schema");
  const revision = integer(p.revision, 1),
    issuedAt = integer(p.issuedAt),
    expiresAt = integer(p.expiresAt);
  if (
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > maxTtlMs ||
    issuedAt > now
  )
    fail("invalid-validity");
  if (!allowExpired && expiresAt <= now) fail("expired");
  const sig = record(r.signature, ["algorithm", "keyId", "value"]);
  if (
    sig.algorithm !== "ecdsa-p256-sha256" ||
    typeof sig.value !== "string" ||
    sig.value.length > 256 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      sig.value,
    ) ||
    sig.value.length < 8
  )
    fail("invalid-signature");
  return Object.freeze({
    payload: Object.freeze({
      ...s,
      schemaVersion: 1,
      declarationSha256,
      revision,
      issuedAt,
      expiresAt,
      config: configuration(p.config, d),
    }),
    signature: Object.freeze({
      algorithm: "ecdsa-p256-sha256",
      keyId: identifier(sig.keyId),
      value: sig.value,
    }),
  });
}
