export type EnvironmentConfig = Readonly<{
  environmentId: string;
  endpoints: Readonly<Record<string, string>>;
}>;
export type EnvironmentPolicy = {
  mode: "internal" | "release";
  allowed: Readonly<Record<string, Readonly<Record<string, string>>>>;
  releaseEnvironmentId: string;
};
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected object");
  return value as Record<string, unknown>;
}
function exact(value: Record<string, unknown>, fields: string[]) {
  if (Object.keys(value).some((key) => !fields.includes(key)))
    throw Error("Unknown public configuration field");
}
function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim())
    throw Error(`Invalid ${field}`);
  return value;
}
function endpoint(value: unknown, internal: boolean): string {
  const raw = text(value, "endpoint");
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (!internal && url.protocol !== "https:") ||
    !["https:", "http:"].includes(url.protocol)
  )
    throw Error(
      "Invalid endpoint: credentials, query and fragment forbidden; release requires HTTPS",
    );
  return url.href;
}
export function validateEnvironmentConfig(
  input: unknown,
  policy: EnvironmentPolicy,
): EnvironmentConfig {
  const config = record(input);
  exact(config, ["environmentId", "endpoints"]);
  const id = text(config.environmentId, "environmentId");
  if (policy.mode !== "release" && policy.mode !== "internal")
    throw Error("Invalid policy mode");
  if (policy.mode === "release" && id !== policy.releaseEnvironmentId)
    throw Error("Release environment is fixed");
  if (!Object.hasOwn(policy.allowed, id))
    throw Error("Environment not allowed");
  // Own-key membership was checked above; assertion changes no runtime behavior.
  const approved = policy.allowed[id]!;
  const supplied = record(config.endpoints);
  if (
    !Object.keys(approved).length ||
    Object.keys(approved).length !== Object.keys(supplied).length
  )
    throw Error("Endpoint set mismatch");
  const endpoints: Record<string, string> = Object.create(null);
  for (const name of Object.keys(supplied)) {
    if (!Object.hasOwn(approved, name)) throw Error("Endpoint not allowed");
    const actual = endpoint(supplied[name], policy.mode === "internal");
    if (actual !== endpoint(approved[name], policy.mode === "internal"))
      throw Error("Endpoint does not match policy");
    endpoints[name] = actual;
  }
  return Object.freeze({
    environmentId: id,
    endpoints: Object.freeze(endpoints),
  });
}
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
  screen: Readonly<{ width: number; height: number; scale: number }>;
  capabilities: readonly string[];
}>;
export function validateAppInfo(input: unknown): AppInfo {
  const info = record(input);
  exact(info, [
    "appId",
    "hostVersion",
    "buildId",
    "runtimeId",
    "platform",
    "systemVersion",
    "apiVersion",
    "language",
    "timeZone",
    "screen",
    "capabilities",
  ]);
  for (const key of [
    "appId",
    "hostVersion",
    "buildId",
    "runtimeId",
    "systemVersion",
    "apiVersion",
    "language",
    "timeZone",
  ])
    text(info[key], key);
  if (!["android", "ios", "harmony"].includes(String(info.platform)))
    throw Error("Invalid platform");
  const screen = record(info.screen);
  exact(screen, ["width", "height", "scale"]);
  for (const key of ["width", "height", "scale"])
    if (
      typeof screen[key] !== "number" ||
      !Number.isFinite(screen[key]) ||
      (screen[key] as number) <= 0
    )
      throw Error("Invalid screen");
  if (
    !Array.isArray(info.capabilities) ||
    info.capabilities.some((v) => typeof v !== "string" || !v.trim()) ||
    new Set(info.capabilities).size !== info.capabilities.length
  )
    throw Error("Invalid capabilities");
  return Object.freeze({
    ...info,
    screen: Object.freeze({ ...screen }),
    capabilities: Object.freeze([...info.capabilities]),
  }) as AppInfo;
}
/** Unambiguous key, not a filesystem path. Callers must use a storage adapter. */
export function namespace(
  environmentId: string,
  moduleId: string,
  accountId: string | null,
): string {
  for (const value of [environmentId, moduleId]) text(value, "namespace");
  if (accountId !== null) text(accountId, "accountId");
  return JSON.stringify([environmentId, moduleId, accountId]);
}
