#!/usr/bin/env node
/** Portable, conservative native build-input identity. This never attests a
 * linked ABI, signing authority, Federation initialization, or a device run. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import {
  canonicalJson,
  createRuntimeFingerprint,
  sha256,
} from "@foundation/module-contracts";

const fail = (code) => {
  throw new Error(code);
};
const need = (ok, code) => {
  if (!ok) fail(code);
};
const plain = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const id = (x) =>
  typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(x);
const hex = (x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const own = (p, keys) =>
  plain(p) &&
  Object.keys(p).length === keys.length &&
  keys.every((k) => Object.hasOwn(p, k));

/** Shape/canonical hash only. Final signed artifacts require a separate gate. */
export function validateCandidateSigningPolicy(p, family) {
  need(
    family === undefined || ["ios", "android"].includes(family),
    "E_SIGNING_POLICY_VERSION",
  );
  const ios =
    family !== undefined
      ? family === "ios"
      : typeof p?.platform === "string" && p.platform.startsWith("ios-");
  const keys = ios
    ? [
        "formatVersion",
        "protocolVersion",
        "platform",
        "appId",
        "appIdentifierPrefix",
        "accessGroup",
        "teamIdentifier",
      ]
    : [
        "formatVersion",
        "protocolVersion",
        "platform",
        "appId",
        "signingCertificateSha256",
      ];
  need(own(p, keys), "E_SIGNING_POLICY_SHAPE");
  need(
    p.formatVersion === 1 &&
      p.protocolVersion === 1 &&
      (ios
        ? ["ios-simulator", "ios-device"]
        : ["android-device", "android-debug-emulator"]
      ).includes(p.platform),
    "E_SIGNING_POLICY_VERSION",
  );
  if (ios) {
    need(
      id(p.appId) &&
        id(p.accessGroup) &&
        typeof p.appIdentifierPrefix === "string" &&
        /^[A-Za-z0-9]{1,64}$/.test(p.appIdentifierPrefix) &&
        p.accessGroup.startsWith(p.appIdentifierPrefix + "."),
      "E_SIGNING_POLICY_LOCATOR",
    );
    need(
      p.platform === "ios-device"
        ? id(p.teamIdentifier)
        : p.teamIdentifier === null,
      "E_SIGNING_POLICY_TEAM",
    );
  } else
    need(
      id(p.appId) && hex(p.signingCertificateSha256),
      "E_SIGNING_POLICY_LOCATOR",
    );
  return p;
}
export function candidateSigningPolicyHash(policy) {
  validateCandidateSigningPolicy(policy);
  return sha256(canonicalJson(policy));
}

const SETTINGS = new Set([
  "schemaVersion",
  "appName",
  "applicationId",
  "bundler",
  "configuration",
  "buildType",
  "variant",
  "debuggable",
  "internalHost",
  "hermesEnabled",
  "newArchitectureEnabled",
  "architectures",
  "minSdk",
  "targetSdk",
  "compileSdk",
  "ndkVersion",
  "sdkVersion",
  "platformName",
  "deploymentTarget",
  "versionCode",
  "versionName",
  "candidateEnabled",
  "candidateSigningPolicyHash",
  "sourceInputs",
  "generatedInputs",
]);
const BOOLS = new Set([
  "debuggable",
  "internalHost",
  "hermesEnabled",
  "newArchitectureEnabled",
  "candidateEnabled",
]);
const NUMBERS = new Set(["minSdk", "targetSdk", "compileSdk", "versionCode"]);
function settings(value, platform, profile) {
  need(
    plain(value) && Object.keys(value).every((k) => SETTINGS.has(k)),
    "E_RUNTIME_SETTINGS_SHAPE",
  );
  const required = [
    "schemaVersion",
    "appName",
    "applicationId",
    "bundler",
    "configuration",
    "debuggable",
    "internalHost",
    "hermesEnabled",
    "newArchitectureEnabled",
    "architectures",
    "candidateEnabled",
    "candidateSigningPolicyHash",
    "sourceInputs",
    "generatedInputs",
    ...(platform === "android"
      ? [
          "buildType",
          "variant",
          "minSdk",
          "targetSdk",
          "compileSdk",
          "ndkVersion",
        ]
      : ["sdkVersion", "platformName", "deploymentTarget"]),
  ];
  need(
    required.every((k) => Object.hasOwn(value, k)) && value.schemaVersion === 1,
    "E_RUNTIME_SETTINGS_REQUIRED",
  );
  for (const [k, v] of Object.entries(value)) {
    if (k === "schemaVersion") continue;
    if (BOOLS.has(k))
      need(typeof v === "boolean", "E_RUNTIME_SETTINGS_BOOLEAN");
    else if (NUMBERS.has(k))
      need(Number.isSafeInteger(v) && v >= 0, "E_RUNTIME_SETTINGS_INTEGER");
    else if (["architectures", "sourceInputs", "generatedInputs"].includes(k)) {
      need(
        Array.isArray(v) &&
          v.length > 0 &&
          v.length <= 256 &&
          new Set(v).size === v.length &&
          v.every(
            (s) =>
              typeof s === "string" &&
              s.length > 0 &&
              s.length <= 1024 &&
              !/[\x00-\x1f]/.test(s),
          ),
        "E_RUNTIME_SETTINGS_LIST",
      );
      if (k === "architectures")
        need(
          v.length <= 8 && v.every((s) => /^[A-Za-z0-9_-]{1,32}$/.test(s)),
          "E_RUNTIME_ARCHITECTURES",
        );
    } else
      need(
        typeof v === "string" &&
          v.length <= 256 &&
          !/[\x00-\x1f]/.test(v) &&
          (v.length > 0 || k === "candidateSigningPolicyHash"),
        "E_RUNTIME_SETTINGS_VALUE",
      );
  }
  need(
    id(value.appName) &&
      id(value.applicationId) &&
      ["metro", "federation"].includes(value.bundler),
    "E_RUNTIME_APP_SETTINGS",
  );
  need(value.hermesEnabled, "E_RUNTIME_ENGINE_UNSUPPORTED");
  need(
    value.candidateEnabled
      ? hex(value.candidateSigningPolicyHash)
      : value.candidateSigningPolicyHash === "",
    "E_RUNTIME_CANDIDATE_POLICY",
  );
  need(
    profile !== "production" || (!value.debuggable && !value.internalHost),
    "E_RUNTIME_PRODUCTION_BOUNDARY",
  );
  if (platform === "ios")
    need(
      ["iphoneos", "iphonesimulator"].includes(value.platformName),
      "E_RUNTIME_PLATFORM_SETTINGS",
    );
  return JSON.parse(JSON.stringify(value));
}
const portable = (p) => p.split(path.sep).join("/");
const sourceName = (p) =>
  /\.(?:[cm]?[jt]sx?|[cm]?[jt]s|java|kt|h|hpp|inc|c|cc|cxx|cpp|m|mm|swift|xml|json|json5|plist|entitlements|pbxproj|xcprivacy|gradle|podspec|rb|sh|xcscheme|modulemap|pro|properties|lock|xcconfig)$/.test(
    p,
  ) || ["CMakeLists.txt", "Podfile", "Gemfile"].includes(path.basename(p));
const nativeName = (p) =>
  /\.(?:java|kt|h|hpp|c|cc|cxx|cpp|m|mm|swift)$/.test(p);
const within = (root, file) =>
  file === root || file.startsWith(root + path.sep);

function collector(root, output, reportDir) {
  let size = 0;
  const observed = new Map();
  function checked(file) {
    need(within(root, file), "E_RUNTIME_INPUT_OUTSIDE_PROJECT");
    let at = root;
    for (const part of path
      .relative(root, file)
      .split(path.sep)
      .filter(Boolean)) {
      at = path.join(at, part);
      need(!fs.lstatSync(at).isSymbolicLink(), "E_RUNTIME_INPUT_SYMLINK");
    }
    return fs.lstatSync(file);
  }
  function record(file) {
    checked(file);
    need(
      path.basename(file) !== "native-runtime-compatibility.json" &&
        file !== output &&
        !within(reportDir, file),
      "E_RUNTIME_SELF_INPUT",
    );
    const old = observed.get(file);
    if (old) return old.sha256;
    const fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    try {
      const a = fs.fstatSync(fd);
      need(a.isFile() && a.size <= 32 * 1024 * 1024, "E_RUNTIME_INPUT_FILE");
      const bytes = fs.readFileSync(fd),
        b = fs.fstatSync(fd),
        named = fs.lstatSync(file);
      need(
        a.dev === b.dev &&
          a.ino === b.ino &&
          a.size === bytes.length &&
          a.size === b.size &&
          a.mtimeMs === b.mtimeMs &&
          a.ctimeMs === b.ctimeMs &&
          a.ino === named.ino &&
          a.dev === named.dev &&
          !named.isSymbolicLink(),
        "E_RUNTIME_INPUT_CHANGED",
      );
      size += bytes.length;
      need(
        size <= 256 * 1024 * 1024 && observed.size < 50000,
        "E_RUNTIME_INPUT_BUDGET",
      );
      const digest = sha256(bytes);
      observed.set(file, {
        sha256: digest,
        size: bytes.length,
        dev: a.dev,
        ino: a.ino,
        mtime: a.mtimeMs,
        ctime: a.ctimeMs,
      });
      return digest;
    } finally {
      fs.closeSync(fd);
    }
  }
  function input(relative) {
    need(
      typeof relative === "string" &&
        !path.isAbsolute(relative) &&
        relative !== "" &&
        !relative
          .split(/[\\/]/)
          .some((p) => p === ".." || p === "." || p === ""),
      "E_RUNTIME_INPUT_PATH",
    );
    const file = path.resolve(root, relative);
    checked(file);
    return file;
  }
  function inventory(file) {
    const result = {};
    function walk(at) {
      const stat = checked(at);
      if (stat.isDirectory()) {
        need(
          !within(at, output) && !within(at, reportDir),
          "E_RUNTIME_OUTPUT_IN_INPUT",
        );
        for (const name of fs.readdirSync(at).sort()) walk(path.join(at, name));
      } else {
        need(stat.isFile(), "E_RUNTIME_INPUT_FILE");
        if (sourceName(at))
          result[portable(path.relative(root, at))] = record(at);
      }
    }
    walk(file);
    need(Object.keys(result).length > 0, "E_RUNTIME_EMPTY_INPUT");
    return result;
  }
  function recheck() {
    for (const [file, v] of observed) {
      checked(file);
      const s = fs.lstatSync(file);
      need(
        s.isFile() &&
          s.dev === v.dev &&
          s.ino === v.ino &&
          s.size === v.size &&
          s.mtimeMs === v.mtime &&
          s.ctimeMs === v.ctime,
        "E_RUNTIME_INPUT_CHANGED",
      );
    }
  }
  return { record, input, inventory, recheck, observed };
}

/** Produces the eight-field native descriptor plus an immutable detailed report.
 * The caller must freeze source/install inputs until its build consumes output. */
export function produceRuntimeIdentity({
  platform,
  profile,
  projectRoot,
  settings: raw,
  output,
  reportDir,
}) {
  need(
    ["android", "ios"].includes(platform) &&
      ["production", "module-acceptance"].includes(profile),
    "E_RUNTIME_PROFILE",
  );
  need(
    typeof projectRoot === "string" &&
      path.isAbsolute(projectRoot) &&
      fs.realpathSync(projectRoot) === path.resolve(projectRoot),
    "E_RUNTIME_PROJECT_ROOT",
  );
  const root = path.resolve(projectRoot);
  need(fs.lstatSync(root).isDirectory(), "E_RUNTIME_PROJECT_ROOT");
  const selection = settings(raw, platform, profile);
  need(
    typeof output === "string" &&
      path.isAbsolute(output) &&
      path.basename(output) === "native-runtime-compatibility.json",
    "E_RUNTIME_OUTPUT_PATH",
  );
  need(
    typeof reportDir === "string" &&
      path.isAbsolute(reportDir) &&
      !within(path.resolve(reportDir), path.resolve(output)),
    "E_RUNTIME_REPORT_PATH",
  );
  output = path.resolve(output);
  reportDir = path.resolve(reportDir);
  const c = collector(root, output, reportDir),
    appManifest = c.input("package.json");
  const project = JSON.parse(fs.readFileSync(appManifest, "utf8"));
  c.record(appManifest);
  const req = createRequire(appManifest),
    dependencies = {},
    sdk = {};
  function packageRoot(name, from = req) {
    need(
      /^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(name),
      "E_RUNTIME_PACKAGE_NAME",
    );
    let meta;
    try {
      meta = from.resolve(name + "/package.json");
    } catch {
      // Package metadata may be hidden by an import-only exports map. Use
      // Node's actual consumer search paths, not require() of its ESM entry.
      const candidates = (from.resolve.paths(name) ?? []).map((base) =>
        path.join(base, name, "package.json"),
      );
      meta = candidates.find((file) => fs.existsSync(file));
      need(meta !== undefined, "E_RUNTIME_PACKAGE_MISSING");
    }
    c.record(meta);
    const p = JSON.parse(fs.readFileSync(meta, "utf8"));
    need(
      p.name === name && typeof p.version === "string",
      "E_RUNTIME_PACKAGE_IDENTITY",
    );
    dependencies[name] = p.version;
    return { root: path.dirname(meta), manifest: p, meta };
  }
  const rn = packageRoot("react-native"),
    react = packageRoot("react");
  const hermes = path.join(rn.root, "sdks/hermes-engine/version.properties");
  c.record(hermes);
  const hermesText = fs.readFileSync(hermes, "utf8").trim();
  need(
    hermesText.length > 0 && hermesText.length <= 8192,
    "E_RUNTIME_HERMES_MISSING",
  );
  const engineId =
    "hermes-config:" +
    hermesText
      .split(/\r?\n/)
      .map((line) => line.split("=").slice(1).join("="))
      .join("+");
  const queue = Object.keys({
    ...project.dependencies,
    ...project.devDependencies,
  })
    .filter((n) => n.startsWith("@foundation/"))
    .map((name) => ({ name, from: req }));
  need(queue.length > 0, "E_RUNTIME_SDK_MISSING");
  const visited = new Map();
  while (queue.length) {
    const { name, from } = queue.shift();
    const pkg = packageRoot(name, from);
    if (visited.has(name)) {
      need(visited.get(name) === pkg.meta, "E_RUNTIME_SDK_DUPLICATE");
      continue;
    }
    visited.set(name, pkg.meta);
    need(visited.size <= 128, "E_RUNTIME_SDK_BUDGET");
    const maps = {
      [portable(path.relative(root, pkg.meta))]: c.record(pkg.meta),
    };
    for (const directory of [
      "dist",
      "src",
      ...(platform === "android"
        ? ["android/src", "android/scanner/src"]
        : ["ios"]),
    ]) {
      const p = path.join(pkg.root, directory);
      if (fs.existsSync(p)) Object.assign(maps, c.inventory(p));
    }
    for (const file of fs.readdirSync(pkg.root).sort()) {
      if (
        sourceName(file) &&
        !["README.md", "CHANGELOG.md"].includes(file) &&
        c.input(portable(path.relative(root, path.join(pkg.root, file)))) &&
        fs.lstatSync(path.join(pkg.root, file)).isFile()
      )
        maps[portable(path.relative(root, path.join(pkg.root, file)))] =
          c.record(path.join(pkg.root, file));
    }
    if (platform === "android")
      for (const file of [
        "android/build.gradle",
        "android/consumer-rules.pro",
        "android/scanner/build.gradle",
        "android/scanner/consumer-rules.pro",
      ]) {
        const p = path.join(pkg.root, file);
        if (fs.existsSync(p))
          maps[portable(path.relative(root, p))] = c.record(p);
      }
    need(Object.keys(maps).length > 1, "E_RUNTIME_SDK_CONTENT_MISSING");
    sdk[name] = { version: pkg.manifest.version, files: maps };
    queue.push(
      ...Object.keys(pkg.manifest.dependencies ?? {})
        .filter((n) => n.startsWith("@foundation/"))
        .map((name) => ({ name, from: createRequire(pkg.meta) })),
    );
  }
  const locks = {};
  for (const name of [
    "package-lock.json",
    "yarn.lock",
    "npm-shrinkwrap.json",
  ]) {
    const p = path.join(root, name);
    if (fs.existsSync(p)) locks[name] = c.record(p);
  }
  need(Object.keys(locks).length > 0, "E_RUNTIME_LOCK_MISSING");
  if (platform === "ios") {
    const lock = c.input("ios/Podfile.lock"),
      installed = c.input("ios/Pods/Manifest.lock");
    c.record(lock);
    c.record(installed);
    const bytes = fs.readFileSync(lock);
    need(
      bytes.equals(fs.readFileSync(installed)),
      "E_RUNTIME_PODS_LOCK_MISMATCH",
    );
    need(
      /^  - hermes-engine \(/m.test(bytes.toString()),
      "E_RUNTIME_PODS_ENGINE",
    );
    locks["ios/Podfile.lock"] = c.record(lock);
    locks["ios/Pods/Manifest.lock"] = c.record(installed);
  }
  const source = {},
    generated = {};
  for (const p of selection.sourceInputs)
    Object.assign(source, c.inventory(c.input(p)));
  for (const p of selection.generatedInputs)
    Object.assign(generated, c.inventory(c.input(p)));
  need(
    Object.keys(source).some(nativeName) &&
      Object.keys(generated).some(nativeName),
    "E_RUNTIME_NATIVE_CODEGEN_REQUIRED",
  );
  need(
    !Object.keys(generated).some((file) => Object.hasOwn(source, file)),
    "E_RUNTIME_INPUT_OVERLAP",
  );
  const components = {
    rn: sha256(
      canonicalJson({
        version: rn.manifest.version,
        manifest: c.record(rn.meta),
      }),
    ),
    engine: sha256(hermesText),
    nativeDependencies: sha256(
      canonicalJson({ dependencies, sdk, source, locks }),
    ),
    codegen: sha256(canonicalJson(generated)),
    sharedDependencies: sha256(
      canonicalJson({
        react: react.manifest.version,
        reactManifest: c.record(react.meta),
        sdk,
        project: c.record(appManifest),
        locks,
      }),
    ),
    configuration: sha256(canonicalJson({ profile, selection })),
  };
  const fingerprint = createRuntimeFingerprint(
    platform,
    engineId,
    selection.bundler === "federation" ? "repack-federation-js" : "metro-js",
    components,
  );
  const descriptor = {
    schemaVersion: 1,
    platform,
    engineId,
    bundleFormat: fingerprint.bundleFormat,
    runtimeId: fingerprint.runtimeId,
    basePackageFingerprint: components.sharedDependencies,
    profile,
    runtimeScope: "build-inputs",
  };
  const inputs = {
    selection,
    dependencies,
    hermes: {
      path: portable(path.relative(root, hermes)),
      sha256: c.record(hermes),
    },
    sdk,
    source,
    generated,
    locks,
    packageManifest: c.record(appManifest),
    installedFiles: Object.fromEntries(
      [...c.observed]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([file, value]) => [
          portable(path.relative(root, file)),
          { sha256: value.sha256, size: value.size },
        ]),
    ),
  };
  c.recheck();
  const report = {
    schemaVersion: 1,
    ...fingerprint,
    basePackageFingerprint: components.sharedDependencies,
    profile,
    runtimeScope: "build-inputs",
    deviceGate: false,
    sourceCoverage:
      "installed packages, authored native sources, generated code and selected build settings; not measured ABI",
    descriptor,
    inputs,
  };
  function safeDirectory(dir) {
    const resolved = path.resolve(dir);
    let at = path.parse(resolved).root;
    for (const part of resolved
      .slice(at.length)
      .split(path.sep)
      .filter(Boolean)) {
      at = path.join(at, part);
      if (!fs.existsSync(at)) fs.mkdirSync(at);
      need(
        fs.lstatSync(at).isDirectory() && !fs.lstatSync(at).isSymbolicLink(),
        "E_RUNTIME_OUTPUT_SYMLINK",
      );
    }
  }
  safeDirectory(path.dirname(output));
  safeDirectory(reportDir);
  const reportFile = path.join(
      reportDir,
      fingerprint.runtimeId.split(":").at(-1) + ".inputs.json",
    ),
    reportBytes = Buffer.from(JSON.stringify(report, null, 2) + "\n");
  if (fs.existsSync(reportFile)) {
    need(
      !fs.lstatSync(reportFile).isSymbolicLink() &&
        fs.readFileSync(reportFile).equals(reportBytes),
      "E_RUNTIME_REPORT_EXISTS",
    );
  } else fs.writeFileSync(reportFile, reportBytes, { flag: "wx", mode: 0o600 });
  if (fs.existsSync(output))
    need(
      fs.lstatSync(output).isFile() && !fs.lstatSync(output).isSymbolicLink(),
      "E_RUNTIME_OUTPUT_SYMLINK",
    );
  const temporary = path.join(
    path.dirname(output),
    ".runtime-identity-" + process.pid + "-" + randomUUID() + ".tmp",
  );
  try {
    fs.writeFileSync(temporary, JSON.stringify(descriptor) + "\n", {
      flag: "wx",
      mode: 0o644,
    });
    c.recheck();
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return { descriptor, report, reportFile, output };
}
if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { values } = parseArgs({
      options: Object.fromEntries(
        [
          "platform",
          "profile",
          "project-root",
          "settings",
          "output",
          "report-dir",
        ].map((k) => [k, { type: "string" }]),
      ),
    });
    need(Object.values(values).length === 6, "E_RUNTIME_CLI_ARGUMENTS");
    const file = path.resolve(values.settings);
    need(
      !fs.lstatSync(file).isSymbolicLink() && fs.lstatSync(file).isFile(),
      "E_RUNTIME_SETTINGS_FILE",
    );
    const result = produceRuntimeIdentity({
      platform: values.platform,
      profile: values.profile,
      projectRoot: path.resolve(values["project-root"]),
      settings: JSON.parse(fs.readFileSync(file, "utf8")),
      output: path.resolve(values.output),
      reportDir: path.resolve(values["report-dir"]),
    });
    console.log(
      JSON.stringify({
        descriptor: result.descriptor,
        reportFile: result.reportFile,
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
