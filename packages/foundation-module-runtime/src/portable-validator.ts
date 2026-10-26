import { canonicalJson, safePath } from "./index.ts";
import type {
  ArtifactManifest,
  HostCompatibility,
  ManifestValidator,
} from "./index.ts";
function object(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected object");
}
function text(value: unknown) {
  if (
    typeof value !== "string" ||
    !value ||
    value !== value.trim() ||
    /[\x00-\x1f]/.test(value)
  )
    throw Error("Invalid text");
}
function identifier(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value))
    throw Error("Invalid identifier");
}
function digest(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    throw Error("Invalid digest");
}
function version(value: string) {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)
  )
    throw Error("Invalid version");
  const parts = value.split(".").map(Number);
  if (parts.some((n) => !Number.isSafeInteger(n)))
    throw Error("Invalid version");
  return parts as [number, number, number];
}
function strings(value: unknown) {
  if (!Array.isArray(value)) throw Error("Expected strings");
  value.forEach(text);
  if (new Set(value).size !== value.length) throw Error("Duplicate strings");
}
export function satisfiesPortableRange(actual: string, range: string): boolean {
  const current = version(actual);
  if (range === "*") return true;
  if (typeof range !== "string") throw Error("Missing SDK range");
  const short = /^(\^|~)(.*)$/.exec(range);
  if (short) {
    const [major, minor, patch] = version(short[2]!);
    const upper =
      short[1] === "~"
        ? `${major}.${minor + 1}.0`
        : major
          ? `${major + 1}.0.0`
          : minor
            ? `0.${minor + 1}.0`
            : `0.0.${patch + 1}`;
    return satisfiesPortableRange(actual, `>=${short[2]} <${upper}`);
  }
  // Match the publishing contract: a bare exact version is a single range;
  // intersections require an explicit comparator on every term. Parse all terms
  // before evaluation so an early false result cannot hide invalid syntax.
  const chunks = /^\d+\.\d+\.\d+$/.test(range)
    ? [`=${range}`]
    : range.split(" ");
  const checks = chunks.map((chunk) => {
    const match = /^(>=|<=|>|<|=)(\d+\.\d+\.\d+)$/.exec(chunk);
    if (!match) throw Error("Unsupported SDK range");
    return { operator: match[1], expected: version(match[2]!) };
  });
  return checks.every(({ operator, expected }) => {
    let comparison = 0;
    for (let i = 0; i < 3; i++)
      if (current[i] !== expected[i]) {
        comparison = current[i]! < expected[i]! ? -1 : 1;
        break;
      }
    return operator === ">"
      ? comparison > 0
      : operator === ">="
        ? comparison >= 0
        : operator === "<"
          ? comparison < 0
          : operator === "<="
            ? comparison <= 0
            : comparison === 0;
  });
}
/** Digest implementation must be trusted native SHA-256 over UTF-8, not a remote server. */
export function createPortableManifestValidator(
  sha256Text: (text: string) => Promise<string>,
): ManifestValidator {
  return async (input: unknown, host: HostCompatibility) => {
    object(input);
    const m = input as ArtifactManifest;
    const fields = [
      "schemaVersion",
      "moduleId",
      "moduleVersion",
      "buildId",
      "platform",
      "engineId",
      "bundleFormat",
      "runtimeId",
      "runtimeScope",
      "basePackageFingerprint",
      "sdkVersionRange",
      "sdkCapabilities",
      "routes",
      "entry",
      "federationManifest",
      "dependencies",
      "files",
      "artifactId",
      "osApiRange",
    ];
    if (
      Object.keys(m).some((key) => !fields.includes(key)) ||
      m.schemaVersion !== 1
    )
      throw Error("Unknown manifest schema");
    identifier(m.moduleId);
    identifier(m.buildId);
    version(m.moduleVersion);
    text(m.engineId);
    if (
      !["android", "ios", "harmony"].includes(m.platform) ||
      !["repack-federation-js", "metro-js", "hermes-bytecode"].includes(
        m.bundleFormat,
      ) ||
      m.runtimeScope !== "build-inputs" ||
      !new RegExp(`^${m.platform}:sha256:[a-f0-9]{64}$`).test(m.runtimeId)
    )
      throw Error("Invalid runtime");
    digest(m.basePackageFingerprint);
    strings(m.sdkCapabilities);
    strings(m.routes);
    safePath(m.entry);
    if (m.bundleFormat === "repack-federation-js" && !m.federationManifest)
      throw Error("Missing Federation manifest");
    if (m.federationManifest !== undefined) safePath(m.federationManifest);
    object(m.dependencies);
    for (const [name, required] of Object.entries(m.dependencies)) {
      identifier(name);
      version(required);
      if (name === m.moduleId) throw Error("Self dependency");
    }
    if (!Array.isArray(m.files) || !m.files.length)
      throw Error("Empty inventory");
    const names = new Set<string>();
    for (const file of m.files) {
      object(file);
      if (
        Object.keys(file).some(
          (key) => !["path", "size", "sha256"].includes(key),
        )
      )
        throw Error("Unknown inventory field");
      safePath(file.path);
      digest(file.sha256);
      if (
        !Number.isSafeInteger(file.size) ||
        file.size < 0 ||
        names.has(file.path) ||
        ["foundation-manifest.json", "signed-artifact.json"].includes(file.path)
      )
        throw Error("Invalid inventory");
      names.add(file.path);
    }
    for (const reference of [m.entry, m.federationManifest])
      if (reference && !names.has(reference))
        throw Error("Missing entry in inventory");
    if (m.osApiRange !== undefined) {
      object(m.osApiRange);
      const { min, max } = m.osApiRange;
      if (
        Object.keys(m.osApiRange).some(
          (key) => !["min", "max"].includes(key),
        ) ||
        !Number.isSafeInteger(min) ||
        min < 1 ||
        (max !== undefined && (!Number.isSafeInteger(max) || max < min))
      )
        throw Error("Invalid API range");
      if (
        !Number.isSafeInteger(host.osApi) ||
        host.osApi! < min ||
        (max !== undefined && host.osApi! > max)
      )
        throw Error("Incompatible API");
    }
    for (const field of [
      "platform",
      "engineId",
      "bundleFormat",
      "runtimeId",
      "runtimeScope",
      "basePackageFingerprint",
    ] as const)
      if (m[field] !== host[field]) throw Error(`Host ${field} mismatch`);
    if (!satisfiesPortableRange(host.sdkVersion, m.sdkVersionRange))
      throw Error("Incompatible SDK");
    strings(host.sdkCapabilities);
    for (const capability of m.sdkCapabilities)
      if (!host.sdkCapabilities.includes(capability))
        throw Error("Missing capability");
    for (const [name, required] of Object.entries(m.dependencies))
      if (
        !host.modules ||
        !Object.hasOwn(host.modules, name) ||
        host.modules[name] !== required
      )
        throw Error("Missing module dependency");
    const { artifactId, ...payload } = m;
    const computed = await sha256Text(canonicalJson(payload));
    digest(computed);
    if (artifactId !== `sha256:${computed}`)
      throw Error("Invalid immutable artifact identity");
    return m;
  };
}
