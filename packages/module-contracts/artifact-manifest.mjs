import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { assertPlatformArtifactPaths } from './platform-artifact-policy.mjs';

export const FOUNDATION_MANIFEST_FILENAME = "foundation-manifest.json";
export const PLATFORMS = Object.freeze(["android", "ios", "harmony"]);
export const BUNDLE_FORMATS = Object.freeze([
  "repack-federation-js",
  "metro-js",
  "hermes-bytecode",
]);
const COMPONENTS = [
  "rn",
  "engine",
  "nativeDependencies",
  "codegen",
  "sharedDependencies",
  "configuration",
];
const HEX = /^[a-f0-9]{64}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const fail = (message) => {
  throw new Error(message);
};
const object = (value, label) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(`${label} must be an object`);
};
const string = (value, label) => {
  if (
    typeof value !== "string" ||
    !value ||
    value.trim() !== value ||
    /[\x00-\x1f]/.test(value)
  )
    fail(`${label} must be a nonempty string`);
};
const sha = (value, label) => {
  if (typeof value !== "string" || !HEX.test(value))
    fail(`${label} must be a SHA-256 hex digest`);
};
const identifier = (value, label) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value))
    fail(`${label} must be a portable identifier`);
};
const version = (value, label) => {
  if (typeof value !== "string" || !VERSION.test(value))
    fail(`${label} must be a stable semver version`);
  if (value.split(".").some((part) => !Number.isSafeInteger(Number(part))))
    fail(`${label} semver component exceeds safe integer range`);
};
export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  const result = JSON.stringify(value);
  if (
    result === undefined ||
    (typeof value === "number" && !Number.isFinite(value))
  )
    fail("Cannot canonicalize non-JSON value");
  return result;
}
function checkPlatform(value) {
  if (!PLATFORMS.includes(value)) fail("Unsupported platform");
}
function checkFormat(value) {
  if (!BUNDLE_FORMATS.includes(value)) fail("Unsupported bundleFormat");
}
function checkRuntimeId(value, platform) {
  if (
    typeof value !== "string" ||
    !new RegExp(`^${platform}:sha256:[a-f0-9]{64}$`).test(value)
  )
    fail("runtimeId must contain platform and SHA-256 fingerprint");
}
export function validateArtifactPath(file) {
  if (
    typeof file !== "string" ||
    !file ||
    /[\\%?#:\x00-\x1f]/.test(file) ||
    path.posix.isAbsolute(file) ||
    file.split("/").some((part) => !part || part === "." || part === "..")
  )
    fail(`Invalid or unsafe artifact path: ${file}`);
  return file;
}
function inventory(directory) {
  const root = realpathSync(directory);
  const files = [];
  function walk(relative) {
    for (const name of readdirSync(path.join(root, relative)).sort()) {
      const file = relative ? `${relative}/${name}` : name;
      validateArtifactPath(file);
      const candidate = path.join(root, file);
      const stat = lstatSync(candidate);
      if (stat.isSymbolicLink()) fail(`Symbolic link is unsafe: ${file}`);
      if (stat.isDirectory()) walk(file);
      else if (stat.isFile()) {
        if (file === FOUNDATION_MANIFEST_FILENAME) continue;
        const bytes = readFileSync(candidate);
        files.push({ path: file, size: bytes.length, sha256: sha256(bytes) });
      } else fail(`Unsupported artifact file type: ${file}`);
    }
  }
  walk("");
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
function assertUniqueStrings(values, label) {
  if (!Array.isArray(values)) fail(`${label} must be an array`);
  values.forEach((value) => string(value, label));
  if (new Set(values).size !== values.length)
    fail(`${label} contains duplicates`);
}
function parseVersion(value) {
  return value.split(".").map(Number);
}
function compareVersions(a, b) {
  const av = parseVersion(a),
    bv = parseVersion(b);
  for (let i = 0; i < 3; i++)
    if (av[i] !== bv[i]) return av[i] < bv[i] ? -1 : 1;
  return 0;
}
function rangeChecks(range) {
  if (range === "*") return [];
  if (typeof range === "string" && VERSION.test(range)) {
    version(range, "sdkVersionRange");
    return [["=", range]];
  }
  const single = /^(\^|~)(\d+\.\d+\.\d+)$/.exec(range);
  if (single) {
    version(single[2], "sdkVersionRange");
    const [major, minor, patch] = parseVersion(single[2]);
    const upper =
      single[1] === "~"
        ? `${major}.${minor + 1}.0`
        : major
          ? `${major + 1}.0.0`
          : minor
            ? `0.${minor + 1}.0`
            : `0.0.${patch + 1}`;
    version(upper, "sdkVersionRange upper boundary");
    return [
      [">=", single[2]],
      ["<", upper],
    ];
  }
  const chunks = typeof range === "string" ? range.split(" ") : [];
  if (
    !chunks.length ||
    chunks.some((chunk) => !/^(>=|>|<=|<|=)\d+\.\d+\.\d+$/.test(chunk))
  )
    fail(
      "Unsupported sdkVersionRange; use *, exact, ^, ~ or comparator intersection",
    );
  return chunks.map((chunk) => {
    const match = /^(>=|>|<=|<|=)(.*)$/.exec(chunk);
    version(match[2], "sdkVersionRange");
    return [match[1], match[2]];
  });
}
export function satisfiesSdkRange(sdkVersion, range) {
  version(sdkVersion, "sdkVersion");
  return rangeChecks(range).every(([op, expected]) => {
    const diff = compareVersions(sdkVersion, expected);
    return op === "="
      ? diff === 0
      : op === ">="
        ? diff >= 0
        : op === ">"
          ? diff > 0
          : op === "<="
            ? diff <= 0
            : diff < 0;
  });
}
/** Hashes declared build inputs. This is not a measured/validated device runtime. */
export function createRuntimeFingerprint(
  platform,
  engineId,
  bundleFormat,
  components,
) {
  checkPlatform(platform);
  string(engineId, "engineId");
  checkFormat(bundleFormat);
  object(components, "components");
  if (Object.keys(components).some((key) => !COMPONENTS.includes(key)))
    fail("Unknown runtime fingerprint component");
  for (const name of COMPONENTS) sha(components[name], `components.${name}`);
  const descriptor = {
    scope: "build-inputs",
    platform,
    engineId,
    bundleFormat,
    components: { ...components },
  };
  return {
    ...descriptor,
    runtimeId: `${platform}:sha256:${sha256(canonicalJson(descriptor))}`,
  };
}
function artifactDigest(manifest) {
  const { artifactId: _artifactId, ...payload } = manifest;
  return `sha256:${sha256(canonicalJson(payload))}`;
}
export function validateModuleMetadata(metadata) {
  object(metadata, "module metadata");
  const keys = ["moduleId", "moduleVersion", "sdkVersionRange", "sdkCapabilities", "routes", "dependencies"];
  if (Object.keys(metadata).some((key) => !keys.includes(key))) fail("Unknown module metadata field");
  identifier(metadata.moduleId, "moduleId");
  version(metadata.moduleVersion, "moduleVersion");
  rangeChecks(metadata.sdkVersionRange);
  assertUniqueStrings(metadata.sdkCapabilities, "sdkCapabilities");
  assertUniqueStrings(metadata.routes, "routes");
  object(metadata.dependencies, "dependencies");
  for (const [name, required] of Object.entries(metadata.dependencies)) {
    identifier(name, "dependency moduleId");
    version(required, "dependency version");
    if (name === metadata.moduleId) fail("Self dependency is invalid");
  }
  return metadata;
}
export function validateArtifactManifest(manifest) {
  object(manifest, "manifest");
  const allowed = [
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
  if (Object.keys(manifest).some((key) => !allowed.includes(key)))
    fail("Unknown manifest field");
  if (manifest.schemaVersion !== 1) fail("Unsupported schemaVersion");
  validateModuleMetadata(Object.fromEntries(["moduleId", "moduleVersion", "sdkVersionRange", "sdkCapabilities", "routes", "dependencies"].map((key) => [key, manifest[key]])));
  identifier(manifest.buildId, "buildId");
  checkPlatform(manifest.platform);
  string(manifest.engineId, "engineId");
  checkFormat(manifest.bundleFormat);
  checkRuntimeId(manifest.runtimeId, manifest.platform);
  if (manifest.runtimeScope !== "build-inputs")
    fail(
      "runtimeScope must be build-inputs until native acceptance is implemented",
    );
  sha(manifest.basePackageFingerprint, "basePackageFingerprint");
  validateArtifactPath(manifest.entry);
  if (
    manifest.bundleFormat === "repack-federation-js" &&
    !manifest.federationManifest
  )
    fail("Federation manifest is required");
  if (manifest.federationManifest !== undefined)
    validateArtifactPath(manifest.federationManifest);
  if (!Array.isArray(manifest.files) || !manifest.files.length)
    fail("files must be a nonempty array");
  const names = new Set();
  for (const file of manifest.files) {
    object(file, "file");
    if (
      Object.keys(file).some((key) => !["path", "size", "sha256"].includes(key))
    )
      fail("Unknown file inventory field");
    validateArtifactPath(file.path);
    sha(file.sha256, "file.sha256");
    if (!Number.isSafeInteger(file.size) || file.size < 0)
      fail("file.size must be a nonnegative safe integer");
    if (file.path === FOUNDATION_MANIFEST_FILENAME || names.has(file.path))
      fail("Duplicate or self-referential file inventory");
    names.add(file.path);
  }
  for (const file of [manifest.entry, manifest.federationManifest].filter(
    Boolean,
  ))
    if (!names.has(file)) fail(`Missing referenced file in inventory: ${file}`);
  if (manifest.osApiRange !== undefined) {
    object(manifest.osApiRange, "osApiRange");
    if (
      Object.keys(manifest.osApiRange).some(
        (key) => !["min", "max"].includes(key),
      )
    )
      fail("Unknown osApiRange field");
    const { min, max } = manifest.osApiRange;
    if (
      !Number.isSafeInteger(min) ||
      min < 1 ||
      (max !== undefined && (!Number.isSafeInteger(max) || max < min))
    )
      fail("Invalid osApiRange");
  }
  if (manifest.artifactId !== artifactDigest(manifest))
    fail("artifactId does not match immutable manifest identity");
  return manifest;
}
export function createArtifactManifest(directory, metadata) {
  object(metadata, "metadata");
  if (["artifactId", "files", "schemaVersion"].some((key) => key in metadata))
    fail("Generated manifest fields cannot be supplied as metadata");
  const manifest = {
    ...metadata,
    schemaVersion: 1,
    files: inventory(directory),
  };
  manifest.artifactId = artifactDigest(manifest);
  validateArtifactDirectory(directory, manifest);
  // Fail before this creator returns an artifact to callers for signing.
  // Historical parsing/verification intentionally keeps its existing grammar.
  assertPlatformArtifactPaths(manifest);
  return manifest;
}
function federationReferences(directory, manifest) {
  const federation = JSON.parse(
    readFileSync(
      path.join(realpathSync(directory), manifest.federationManifest),
      "utf8",
    ),
  );
  if (federation.name !== manifest.moduleId)
    fail("Federation module identity mismatch");
  if (!federation.metaData?.remoteEntry?.name)
    fail("Federation entry is missing");
  const entry = `${federation.metaData.remoteEntry.path || ""}${federation.metaData.remoteEntry.name}`;
  validateArtifactPath(entry);
  if (entry !== manifest.entry)
    fail("Federation entry does not match foundation entry");
  const references = new Set([entry]);
  for (const group of ["shared", "exposes"]) {
    if (federation[group] !== undefined && !Array.isArray(federation[group]))
      fail(`Invalid Federation ${group}`);
    for (const item of federation[group] || [])
      for (const kind of ["js", "css"])
        for (const loading of ["sync", "async"]) {
          const raw = item.assets?.[kind]?.[loading];
          const assets = raw === undefined ? [] : raw;
          if (!Array.isArray(assets)) fail("Invalid Federation asset list");
          for (const file of assets) references.add(validateArtifactPath(file));
        }
  }
  return references;
}
export function validateArtifactDirectory(directory, manifest, host) {
  validateArtifactManifest(manifest);
  const expected = new Map(manifest.files.map((file) => [file.path, file]));
  const actual = inventory(directory);
  if (actual.length !== expected.size)
    fail("Artifact inventory is incomplete or contains unregistered files");
  for (const file of actual) {
    const record = expected.get(file.path);
    if (!record) fail(`Unregistered artifact file: ${file.path}`);
    if (record.size !== file.size) fail(`Artifact size mismatch: ${file.path}`);
    if (record.sha256 !== file.sha256)
      fail(`Artifact SHA-256 mismatch: ${file.path}`);
  }
  if (manifest.federationManifest)
    for (const file of federationReferences(directory, manifest))
      if (!expected.has(file))
        fail(`Missing referenced file in inventory: ${file}`);
  if (host) assertHostCompatibility(manifest, host);
  return {
    moduleId: manifest.moduleId,
    platform: manifest.platform,
    artifactId: manifest.artifactId,
    files: actual.length,
  };
}
export function assertHostCompatibility(manifest, host) {
  validateArtifactManifest(manifest);
  object(host, "host");
  for (const field of [
    "platform",
    "engineId",
    "bundleFormat",
    "runtimeId",
    "runtimeScope",
    "basePackageFingerprint",
  ])
    if (host[field] !== manifest[field]) fail(`Host ${field} mismatch`);
  if (!satisfiesSdkRange(host.sdkVersion, manifest.sdkVersionRange))
    fail("Host SDK version incompatible");
  assertUniqueStrings(host.sdkCapabilities, "host.sdkCapabilities");
  for (const required of manifest.sdkCapabilities)
    if (!host.sdkCapabilities.includes(required))
      fail(`Missing host capability: ${required}`);
  if (
    manifest.osApiRange &&
    (!Number.isSafeInteger(host.osApi) ||
      host.osApi < manifest.osApiRange.min ||
      (manifest.osApiRange.max !== undefined &&
        host.osApi > manifest.osApiRange.max))
  )
    fail("Host OS API incompatible");
  for (const [name, required] of Object.entries(manifest.dependencies))
    if (
      !host.modules ||
      !Object.hasOwn(host.modules, name) ||
      host.modules[name] !== required
    )
      fail(`Missing or incompatible module dependency: ${name}`);
  return true;
}
