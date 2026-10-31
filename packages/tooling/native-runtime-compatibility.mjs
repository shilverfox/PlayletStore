#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, sha256 } from "@foundation/module-contracts";
import { describeRuntime } from "./runtime-baseline.mjs";
import { validateNativeBuildSettings } from "./runtime-production-inputs.mjs";
const defaultRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const keys = [
  "schemaVersion",
  "platform",
  "engineId",
  "bundleFormat",
  "runtimeId",
  "basePackageFingerprint",
  "profile",
  "runtimeScope",
];
export function minimalRuntimeDescriptor(baseline) {
  if (
    baseline.scope !== "build-inputs" ||
    baseline.deviceGate !== false ||
    !["production", "module-acceptance"].includes(baseline.profile)
  )
    throw Error("Not a supported build-input runtime profile");
  return {
    schemaVersion: 1,
    platform: baseline.platform,
    engineId: baseline.engineId,
    bundleFormat: baseline.bundleFormat,
    runtimeId: baseline.runtimeId,
    basePackageFingerprint: baseline.basePackageFingerprint,
    profile: baseline.profile,
    runtimeScope: "build-inputs",
  };
}
function outputPath(file, root) {
  if (!path.isAbsolute(file))
    throw Error("Runtime output path must be absolute");
  const permitted = (candidate) => {
    const relative = path.relative(root, candidate).split(path.sep).join("/");
    return (
      relative &&
      (relative.startsWith("../") ||
        relative.startsWith("artifacts/") ||
        /^apps\/mobile\/android\/app\/build\/generated\/foundationNativeRuntime\//.test(
          relative,
        ))
    );
  };
  let ancestor = path.dirname(file);
  while (!fs.existsSync(ancestor)) {
    const next = path.dirname(ancestor);
    if (next === ancestor) throw Error("Runtime output ancestor unavailable");
    ancestor = next;
  }
  const canonical = path.resolve(
    fs.realpathSync(ancestor),
    path.relative(ancestor, file),
  );
  if (!permitted(file) || !permitted(canonical))
    throw Error("Runtime output must be outside source inventories");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.realpathSync(path.dirname(file)) !== path.dirname(canonical))
    throw Error("Runtime output directory changed");
  if (
    fs.existsSync(file) &&
    (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink())
  )
    throw Error("Runtime output is not a regular file");
  return file;
}

function atomic(file, bytes) {
  const temporary = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(temporary, bytes, { flag: "wx" });
    fs.renameSync(temporary, file);
  } finally {
    try {
      fs.unlinkSync(temporary);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
export { validateNativeBuildSettings } from "./runtime-production-inputs.mjs";
export function writeRuntimeCompatibility({
  platform,
  profile,
  root = defaultRoot,
  descriptor,
  reportDirectory,
  buildSettings,
}) {
  root = fs.realpathSync(root);
  buildSettings = validateNativeBuildSettings(buildSettings);
  if (
    !["android", "ios"].includes(platform) ||
    !["production", "module-acceptance"].includes(profile)
  )
    throw Error("Explicit mobile runtime platform/profile required");
  if (path.basename(descriptor) !== "native-runtime-compatibility.json")
    throw Error("Runtime descriptor filename must be fixed");
  descriptor = outputPath(path.resolve(descriptor), root);
  const a = describeRuntime(platform, root, { profile, buildSettings }),
    b = describeRuntime(platform, root, { profile, buildSettings });
  if (canonicalJson(a) !== canonicalJson(b))
    throw Error("Runtime inputs changed during generation");
  const minimal = minimalRuntimeDescriptor(a),
    bytes = Buffer.from(canonicalJson(minimal) + "\n");
  if (bytes.length > 4096 || Object.keys(minimal).join(",") !== keys.join(","))
    throw Error("Invalid minimal runtime descriptor");
  const report = {
    schemaVersion: 1,
    descriptor: minimal,
    descriptorSHA256: sha256(bytes),
    nativeBuildSettings: buildSettings ?? null,
    deviceGate: false,
    qualification:
      "build-inputs only; no native-link/Federation ABI or device qualification",
    baseline: a,
  };
  const directory = path.resolve(reportDirectory),
    reportFile = outputPath(
      path.join(
        directory,
        minimal.runtimeId.split(":").at(-1) +
          (profile === "module-acceptance"
            ? "-" + sha256(canonicalJson(buildSettings ?? null)).slice(0, 16)
            : "") +
          ".inputs.json",
      ),
      root,
    );
  const full = JSON.stringify(report, null, 2) + "\n";
  if (fs.existsSync(reportFile)) {
    if (fs.readFileSync(reportFile, "utf8") !== full)
      throw Error("Immutable runtime input report collision");
  } else atomic(reportFile, full);
  atomic(outputPath(path.resolve(descriptor), root), bytes);
  return {
    descriptor: minimal,
    descriptorSHA256: sha256(bytes),
    report: reportFile,
  };
}
function argumentsFor(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, "");
    if (
      !argv[i]?.startsWith("--") ||
      ![
        "platform",
        "profile",
        "root",
        "descriptor",
        "report-directory",
        "settings",
      ].includes(key) ||
      !argv[i + 1] ||
      Object.hasOwn(values, key)
    )
      throw Error("Invalid runtime descriptor argument");
    values[key] = argv[i + 1];
  }
  return values;
}
function main() {
  const args = argumentsFor(process.argv.slice(2));
  if (
    !args.platform ||
    !args.profile ||
    !args.descriptor ||
    !args["report-directory"]
  )
    throw Error(
      "Explicit platform/profile/descriptor/report-directory required",
    );
  let buildSettings;
  if (args.settings) {
    const stat = fs.lstatSync(args.settings);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384)
      throw Error("Invalid native build settings file");
    buildSettings = JSON.parse(fs.readFileSync(args.settings, "utf8"));
  }
  console.log(
    JSON.stringify(
      writeRuntimeCompatibility({
        platform: args.platform,
        profile: args.profile,
        root: args.root,
        descriptor: args.descriptor,
        reportDirectory: args["report-directory"],
        buildSettings,
      }),
    ),
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
