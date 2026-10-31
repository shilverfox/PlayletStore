import {
  constants,
  lstatSync,
  readdirSync,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
  mkdirSync,
  unlinkSync,
  writeFileSync,
  renameSync,
  fsyncSync,
  rmSync,
  rmdirSync,
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readModuleDefinitions, plainPath } from "./module-definitions.mjs";
import { describeRuntime } from "./runtime-baseline.mjs";
import {
  minimalRuntimeDescriptor,
  validateNativeBuildSettings,
} from "./native-runtime-compatibility.mjs";
import { captureFederationBuildInputs } from "./federation-build-inputs.mjs";
import {
  canonicalJson,
  sha256,
  FOUNDATION_MANIFEST_FILENAME,
  validateArtifactPath,
} from "@foundation/module-contracts";
import { validateArtifacts } from "../module-contracts/validate-artifacts.mjs";

// Local build evidence, not a signature or a measured native runtime. Never stored in artifact inventory.
const MAX_FILES = 8192,
  MAX_FILE_BYTES = 128 * 1024 * 1024,
  MAX_TREE_BYTES = 512 * 1024 * 1024;
const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;
const CONFIGURATION = [
  "apps/mobile/src/foundation/host-acceptance.ts",
  "apps/mobile/src/foundation/ModuleAcceptanceRoot.tsx",
  "apps/mobile/src/foundation/BootHost.tsx",
  "apps/mobile/src/foundation/ReleaseHost.tsx",
  "apps/mobile/src/foundation/host-control-services.ts",
  "apps/mobile/src/foundation/host-configuration.ts",
  "apps/mobile/src/foundation/HostContext.tsx",
  "apps/mobile/module-host-acceptance.json",
  "apps/mobile/index.module-acceptance.js",
  "packages/tooling/host-acceptance.mjs",
  "packages/tooling/compile-host-acceptance.mjs",
  "packages/foundation-module-runtime/src/host-acceptance.ts",
  "packages/foundation-config/src/schema.ts",
  "apps/mobile/host-modules.json",
  "packages/tooling/host-module-declarations.mjs",
  "packages/foundation-module-runtime/src/host-declarations.ts",
  "apps/mobile/package.json",
  "apps/mobile/yarn.lock",
  "apps/mobile/rspack.config.mjs",
  "apps/mobile/runtime/module-fallback.js",
  "apps/mobile/babel.config.js",
  "packages/tooling/module-definitions.mjs",
  "packages/tooling/module-build-receipt.mjs",
  "packages/tooling/build-modules.mjs",
  "packages/tooling/federation-shared.mjs",
  "packages/tooling/runtime-baseline.mjs",
  "packages/tooling/native-runtime-compatibility.mjs",
  "packages/tooling/runtime-production-inputs.mjs",
  "packages/tooling/generate-module-manifests.mjs",
  "packages/tooling/check-module-manifests.mjs",
  "packages/module-contracts/artifact-manifest.mjs",
  "packages/module-contracts/platform-artifact-policy.mjs",
  "packages/module-contracts/validate-artifacts.mjs",
  "packages/tooling/federation-build-inputs.mjs",
];
const BUILD_PACKAGES = [
  "@react-native-community/cli",
  "@callstack/repack",
  "@callstack/repack-plugin-reanimated",
  "@rspack/core",
  "@babel/core",
];
function same(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}
function fileBytes(file, limit = MAX_FILE_BYTES) {
  const before = plainPath(file);
  if (before.size > limit) throw Error("Build receipt file exceeds size limit");
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.dev !== before.dev ||
      stat.ino !== before.ino ||
      stat.size > limit
    )
      throw Error("Build receipt file changed");
    const raw = readFileSync(fd),
      after = fstatSync(fd);
    if (
      raw.length !== stat.size ||
      raw.length > limit ||
      stat.size !== after.size ||
      stat.mtimeMs !== after.mtimeMs ||
      stat.ctimeMs !== after.ctimeMs
    )
      throw Error("Build receipt file changed");
    return raw;
  } finally {
    closeSync(fd);
  }
}

/** Optional actual native-build selection for module artifacts. This recomputes
 * the recorded baseline; it never stamps a caller's runtimeId onto a bundle.
 * The publisher must still match the final binary's embedded descriptor. */
export function moduleHostBuildBaseline(
  root,
  platform,
  reportPath,
) {
  if (reportPath === undefined)
    return { baseline: describeRuntime(platform, root) };
  if (!path.isAbsolute(reportPath) || !reportPath)
    throw Error("Absolute native build report required");
  let report;
  try {
    report = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        fileBytes(reportPath, MAX_RECEIPT_BYTES),
      ),
    );
  } catch {
    throw Error("Invalid native build report");
  }
  if (
    report.schemaVersion !== 1 ||
    report.deviceGate !== false ||
    report.descriptor?.platform !== platform ||
    report.descriptor?.profile !== "module-acceptance" ||
    !report.nativeBuildSettings
  )
    throw Error("Native build report platform/profile mismatch");
  const settings = validateNativeBuildSettings(report.nativeBuildSettings);
  const baseline = describeRuntime(platform, root, { buildSettings: settings });
  const descriptor = minimalRuntimeDescriptor(baseline);
  if (
    !same(report.descriptor, descriptor) ||
    !same(report.baseline, baseline) ||
    report.descriptorSHA256 !== sha256(canonicalJson(descriptor) + "\n")
  )
    throw Error(
      "Native build report differs from current inputs; rebuild required",
    );
  return {
    baseline,
    nativeBuildSelection: {
      settings,
      descriptorSHA256: report.descriptorSHA256,
    },
  };
}
function record(file, name) {
  const raw = fileBytes(file);
  return { path: name, size: raw.length, sha256: sha256(raw) };
}
export function inventoryBuildTree(
  directory,
  { excludeManifest = false } = {},
) {
  plainPath(directory, true);
  const result = [];
  let total = 0;
  function walk(relative) {
    const location = path.join(directory, relative);
    plainPath(location, true);
    for (const name of readdirSync(location).sort()) {
      const rel = relative ? `${relative}/${name}` : name;
      validateArtifactPath(rel);
      const file = path.join(directory, rel),
        stat = lstatSync(file);
      if (stat.isSymbolicLink()) throw Error("Build tree contains a symlink");
      if (stat.isDirectory()) walk(rel);
      else if (stat.isFile()) {
        if (excludeManifest && rel === FOUNDATION_MANIFEST_FILENAME) continue;
        const item = record(file, rel);
        total += item.size;
        result.push(item);
        if (result.length > MAX_FILES || total > MAX_TREE_BYTES)
          throw Error("Build tree exceeds receipt capacity");
      } else throw Error("Build tree contains a nonregular file");
    }
  }
  walk("");
  return result.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}
function coordinates(root, moduleId, platform) {
  if (
    !["android", "ios"].includes(platform) ||
    typeof moduleId !== "string" ||
    !/^[a-z][a-z0-9_]{1,63}$/.test(moduleId)
  )
    throw Error("Invalid build receipt scope");
  return {
    output: path.join(root, "artifacts/modules", platform, moduleId),
    directory: path.join(
      root,
      "artifacts/runtime/module-build-receipts",
      platform,
    ),
  };
}
export function moduleBuildReceiptPath(root, moduleId, platform) {
  return path.join(
    coordinates(root, moduleId, platform).directory,
    `${moduleId}.json`,
  );
}
function directory(file) {
  // Check every existing ancestor before mkdir; never follow an output/receipt alias.
  const missing = [];
  let current = file;
  for (;;) {
    try {
      plainPath(current, true);
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missing.push(current);
      current = path.dirname(current);
    }
  }
  for (const next of missing.reverse()) {
    mkdirSync(next);
    plainPath(next, true);
  }
}
function syncDirectory(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function captureModuleBuildInputs(root, moduleId, platform) {
  root = path.resolve(root);
  const definition = readModuleDefinitions(root).find(
    (m) => m.moduleId === moduleId,
  );
  if (!definition || !definition.platforms.includes(platform))
    throw Error("Unknown or unsupported module");
  const moduleFiles = inventoryBuildTree(definition.directory);
  const federationBuild = captureFederationBuildInputs(root);
  const configuration = [
    ...CONFIGURATION.map((rel) => record(path.join(root, rel), rel)),
    ...federationBuild.files,
    ...federationBuild.locks,
  ].filter(
    (item, index, items) =>
      items.findIndex((other) => other.path === item.path) === index,
  );
  const installedBuildPackages = Object.fromEntries(
    BUILD_PACKAGES.map((name) => [
      name,
      JSON.parse(
        fileBytes(
          path.join(root, "apps/mobile/node_modules", name, "package.json"),
        ),
      ).version,
    ]),
  );
  // Must read the actual generated/native baseline. Missing codegen is never replaced by a synthetic fingerprint.
  const { baseline, nativeBuildSelection } = moduleHostBuildBaseline(
    root,
    platform,
    process.env.FOUNDATION_MODULE_NATIVE_BUILD_REPORT,
  );
  const {
    directory: _directory,
    entryFile: _entryFile,
    metadata: _metadata,
    ...descriptor
  } = definition;
  const inputs = {
    moduleId,
    platform,
    moduleDirectory: path
      .relative(root, definition.directory)
      .split(path.sep)
      .join("/"),
    descriptor,
    moduleFiles,
    configuration,
    installedBuildPackages,
    ...(nativeBuildSelection ? { nativeBuildSelection } : {}),
    runtime: {
      profile: baseline.profile,
      deviceGate: false,
      sourceCoverage: baseline.sourceCoverage,
      runtimeId: baseline.runtimeId,
      engineId: baseline.engineId,
      bundleFormat: baseline.bundleFormat,
      runtimeScope: baseline.scope,
      basePackageFingerprint: baseline.basePackageFingerprint,
      components: baseline.components,
      inputsHash: sha256(canonicalJson(baseline.inputs)),
    },
    invocation: {
      hostProfile: "module-acceptance",
      command: "react-native bundle",
      platform,
      dev: false,
      moduleId,
      origin: process.env.FOUNDATION_MODULE_ORIGIN || "http://localhost:9100",
    },
  };
  return { inputs, baseline, definition };
}
export function invalidateModuleBuildReceipt(root, moduleId, platform) {
  const file = moduleBuildReceiptPath(root, moduleId, platform);
  try {
    plainPath(file);
    unlinkSync(file);
    syncDirectory(path.dirname(file));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
export function withModuleBuildLock(root, moduleId, platform, action) {
  const { directory: base } = coordinates(root, moduleId, platform);
  directory(base);
  const lock = path.join(base, `.${moduleId}.building`);
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST")
      throw Error(
        `Module build already running or interrupted; inspect and remove owned lock before rebuilding: ${lock}`,
      );
    throw error;
  }
  try {
    return action();
  } finally {
    rmdirSync(lock);
  }
}
export function prepareModuleBuildOutput(root, moduleId, platform) {
  const { output } = coordinates(root, moduleId, platform);
  directory(path.dirname(output));
  try {
    inventoryBuildTree(output);
    rmSync(output, { recursive: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  mkdirSync(output);
  plainPath(output, true);
  return output;
}
function receiptFor(inputs, outputs) {
  const inputDigest = sha256(canonicalJson(inputs)),
    outputDigest = sha256(canonicalJson(outputs));
  const body = {
    schemaVersion: 1,
    scope: "local-build-inputs",
    inputs,
    outputs,
    inputDigest,
    outputDigest,
  };
  return { ...body, buildId: sha256(canonicalJson(body)).slice(0, 32) };
}
export function recordSuccessfulModuleBuild(root, moduleId, platform, before) {
  const after = captureModuleBuildInputs(root, moduleId, platform);
  if (!same(before.inputs, after.inputs))
    throw Error(
      "Module build inputs changed during bundling; rebuild required",
    );
  const { output } = coordinates(root, moduleId, platform);
  validateArtifacts(output, moduleId);
  const outputs = inventoryBuildTree(output, { excludeManifest: true });
  const receipt = receiptFor(before.inputs, outputs),
    bytes = Buffer.from(canonicalJson(receipt) + "\n");
  if (bytes.length > MAX_RECEIPT_BYTES)
    throw Error("Module build receipt exceeds capacity");
  const file = moduleBuildReceiptPath(root, moduleId, platform);
  directory(path.dirname(file));
  const temporary = path.join(
    path.dirname(file),
    `.${moduleId}.${randomUUID()}.tmp`,
  );
  try {
    writeFileSync(temporary, bytes, { flag: "wx", mode: 0o600 });
    const fd = openSync(temporary, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // Check again immediately before publishing a success receipt.
    if (
      !same(
        before.inputs,
        captureModuleBuildInputs(root, moduleId, platform).inputs,
      ) ||
      !same(outputs, inventoryBuildTree(output, { excludeManifest: true }))
    )
      throw Error("Module inputs or output changed before receipt publication");
    renameSync(temporary, file);
    syncDirectory(path.dirname(file));
    return receipt;
  } catch (error) {
    // A failed invocation must never leave a published success receipt.
    try {
      unlinkSync(temporary);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    invalidateModuleBuildReceipt(root, moduleId, platform);
    throw error;
  }
}
export function verifyModuleBuildReceipt(root, moduleId, platform) {
  const file = moduleBuildReceiptPath(root, moduleId, platform);
  let raw;
  try {
    raw = fileBytes(file, MAX_RECEIPT_BYTES);
  } catch (error) {
    if (error.code === "ENOENT")
      throw Error("Module build receipt missing; rebuild required");
    throw error;
  }
  let receipt;
  try {
    receipt = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw Error("Invalid module build receipt; rebuild required");
  }
  const current = captureModuleBuildInputs(root, moduleId, platform),
    { output } = coordinates(root, moduleId, platform);
  const expected = receiptFor(
    current.inputs,
    inventoryBuildTree(output, { excludeManifest: true }),
  );
  if (!same(receipt, expected))
    throw Error(
      "Module build receipt does not match current descriptor, inputs or output; rebuild required",
    );
  validateArtifacts(output, moduleId);
  return {
    receipt,
    baseline: current.baseline,
    definition: current.definition,
  };
}
