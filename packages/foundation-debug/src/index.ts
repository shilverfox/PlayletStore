export type DebugSession = {
  schemaVersion: 1;
  sessionId: string;
  mode: "bundle" | "dev-server";
  appId: string;
  moduleId: string;
  platform: "android" | "ios" | "harmony";
  runtimeId: string;
  sdkVersionRange: string;
  expiresAt: number;
  entryRoute: string;
  artifactManifestUrl?: string;
  devServerUrl?: string;
};
function address(value: unknown): string {
  if (typeof value !== "string") throw Error("Missing session URL");
  const url = new URL(value);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash
  )
    throw Error("Invalid session URL");
  return url.href;
}
export function parseDebugLink(
  value: string,
  options: { enabled: boolean; scheme?: string | undefined },
): string {
  if (!options.enabled) throw Error("Debug disabled in this host");
  const url = new URL(value);
  if (
    url.protocol !== `${options.scheme ?? "foundation-debug"}:` ||
    url.hostname !== "session" ||
    (url.pathname && url.pathname !== "/") ||
    url.hash ||
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some((key) => key !== "url") ||
    url.searchParams.getAll("url").length !== 1
  )
    throw Error("Invalid debug link");
  return address(url.searchParams.get("url"));
}
export function createDebugLink(
  sessionUrl: string,
  scheme = "foundation-debug",
): string {
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) throw Error("Invalid scheme");
  return `${scheme}://session?url=${encodeURIComponent(address(sessionUrl))}`;
}
export function validateDebugSession(
  input: unknown,
  host: {
    appId: string;
    platform: string;
    runtimeId: string;
    sdkVersion: string;
    enabled: boolean;
  },
  now = Date.now(),
): DebugSession {
  if (!host.enabled) throw Error("Debug disabled in this host");
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("Invalid debug session");
  const value = input as DebugSession;
  const allowed = [
    "schemaVersion",
    "sessionId",
    "mode",
    "appId",
    "moduleId",
    "platform",
    "runtimeId",
    "sdkVersionRange",
    "expiresAt",
    "entryRoute",
    "artifactManifestUrl",
    "devServerUrl",
  ];
  if (
    Object.keys(value).some((key) => !allowed.includes(key)) ||
    value.schemaVersion !== 1 ||
    !["bundle", "dev-server"].includes(value.mode)
  )
    throw Error("Unsupported debug schema");
  for (const id of [value.sessionId, value.moduleId])
    if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))
      throw Error("Invalid session identity");
  if (
    value.appId !== host.appId ||
    value.platform !== host.platform ||
    value.runtimeId !== host.runtimeId
  )
    throw Error("Debug host mismatch");
  if (!sdkCompatible(host.sdkVersion, value.sdkVersionRange))
    throw Error("Debug SDK mismatch");
  if (!Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now)
    throw Error("Debug session expired");
  if (typeof value.entryRoute !== "string" || !value.entryRoute.trim())
    throw Error("Missing entry route");
  if (value.mode === "bundle") {
    address(value.artifactManifestUrl);
    if (value.devServerUrl !== undefined) throw Error("Conflicting debug mode");
  } else {
    address(value.devServerUrl);
    if (value.artifactManifestUrl !== undefined)
      throw Error("Conflicting debug mode");
  }
  return Object.freeze({ ...value });
}

function sdkCompatible(version: string, range: string): boolean {
  const parse = (value: string) => {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value))
      throw Error("Invalid SDK version");
    return value.split(".").map(Number) as [number, number, number];
  };
  const actual = parse(version);
  if (range === "*") return true;
  if (typeof range !== "string") throw Error("Missing SDK range");
  const shorthand = /^(\^|~)(.*)$/.exec(range);
  if (shorthand) {
    const [major, minor, patch] = parse(shorthand[2]!);
    const upper =
      shorthand[1] === "~"
        ? `${major}.${minor + 1}.0`
        : major
          ? `${major + 1}.0.0`
          : minor
            ? `0.${minor + 1}.0`
            : `0.0.${patch + 1}`;
    return sdkCompatible(version, `>=${shorthand[2]} <${upper}`);
  }
  return range.split(" ").every((chunk) => {
    const match = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(chunk);
    if (!match) throw Error("Unsupported SDK range");
    const expected = parse(match[2]!);
    let difference = 0;
    for (let i = 0; i < 3; i++) {
      if (actual[i] !== expected[i]) {
        difference = actual[i]! < expected[i]! ? -1 : 1;
        break;
      }
    }
    return match[1] === ">"
      ? difference > 0
      : match[1] === ">="
        ? difference >= 0
        : match[1] === "<"
          ? difference < 0
          : match[1] === "<="
            ? difference <= 0
            : difference === 0;
  });
}
