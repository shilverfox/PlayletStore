import fs from "node:fs";
import path from "node:path";
import {
  canonicalJson,
  createRuntimeFingerprint,
  sha256,
} from "@foundation/module-contracts";

function record(file, root) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024)
    throw Error("Runtime input must be a bounded regular file: " + file);
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const before = fs.fstatSync(fd),
      bytes = fs.readFileSync(fd),
      after = fs.fstatSync(fd);
    if (
      before.dev !== stat.dev ||
      before.ino !== stat.ino ||
      bytes.length !== before.size ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      throw Error("Runtime input changed: " + file);
    return sha256(bytes.toString("utf8").replaceAll(root, "<WORKSPACE>"));
  } finally {
    fs.closeSync(fd);
  }
}
function inventory(directory, root) {
  if (!fs.existsSync(directory))
    throw Error("Missing Production source input: " + directory);
  const files = {};
  function walk(dir) {
    for (const item of fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) throw Error("Runtime source symlink: " + file);
      if (item.isDirectory()) walk(file);
      else if (
        item.isFile() &&
        /\.(?:[cm]?[jt]sx?|java|json|h|inc|m|mm|kt|swift|gradle|sh|plist)$/.test(
          item.name,
        )
      )
        files[path.relative(root, file).split(path.sep).join("/")] = record(
          file,
          root,
        );
    }
  }
  walk(directory);
  if (!Object.keys(files).length)
    throw Error("Empty Production source inventory");
  return files;
}
export function validateNativeBuildSettings(value) {
  if (value === undefined) return undefined;
  const allowed = new Set([
    "configuration",
    "variant",
    "internalHost",
    "hermesEnabled",
    "newArchitectureEnabled",
    "architectures",
    "minSdk",
    "targetSdk",
    "compileSdk",
    "ndkVersion",
    "applicationId",
    "sdkVersion",
    "platformName",
    "deploymentTarget",
    "versionCode",
    "versionName",
    "candidateEnabled",
    "candidateSigningPolicyHash",
    "qualificationInputsHash",
    "evidence",
  ]);
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.has(key))
  )
    throw Error("Unknown native build setting");
  if (
    typeof value.configuration !== "string" ||
    value.configuration.length > 64
  )
    throw Error("Native configuration required");
  for (const [key, item] of Object.entries(value)) {
    if (
      [
        "internalHost",
        "hermesEnabled",
        "newArchitectureEnabled",
        "candidateEnabled",
      ].includes(key)
    ) {
      if (typeof item !== "boolean") throw Error("Invalid native boolean");
    } else if (key === "architectures") {
      if (
        !Array.isArray(item) ||
        item.length < 1 ||
        item.length > 8 ||
        item.some(
          (arch) =>
            typeof arch !== "string" || !/^[-A-Za-z0-9_]{1,32}$/.test(arch),
        )
      )
        throw Error("Invalid native architectures");
    } else if (typeof item === "number") {
      if (!Number.isSafeInteger(item) || item < 0)
        throw Error("Invalid native integer");
    } else if (
      typeof item !== "string" ||
      item.length > 256 ||
      /[\u0000-\u001f]/.test(item)
    )
      throw Error("Invalid native setting value");
  }
  if (
    value.qualificationInputsHash !== undefined &&
    (!/^[a-f0-9]{64}$/.test(value.qualificationInputsHash) ||
      value.configuration !== "Debug" ||
      value.platformName !== "iphonesimulator" ||
      value.internalHost !== true ||
      value.candidateEnabled !== true ||
      !/^[a-f0-9]{64}$/.test(value.candidateSigningPolicyHash ?? ""))
  )
    throw Error("Invalid qualification native build binding");
  if (value.hermesEnabled === false)
    throw Error("Runtime descriptor supports Hermes inputs only");
  return JSON.parse(JSON.stringify(value));
}

/** Pure authored/build-input profile. It deliberately does not measure an ABI,
 * load a JS engine, prove Federation initialization or grant device qualification. */
export function productionRuntime(
  base,
  platform,
  root,
  { buildSettings } = {},
) {
  if (!["android", "ios"].includes(platform) || base.scope !== "build-inputs")
    throw Error("Unsupported Production build-input platform");
  const app = path.join(root, "apps/mobile");
  const productionSources = inventory(path.join(app, "src/production"), root);
  const nativePolicy = {};
  for (const relative of [
    "native-host-manifest.json",
    "host-modules.json",
    "module-host-acceptance.json",
  ])
    nativePolicy[relative] = record(path.join(app, relative), root);
  const producer = {};
  for (const relative of [
    "packages/tooling/runtime-production-inputs.mjs",
    "packages/tooling/native-runtime-compatibility.mjs",
    "packages/tooling/native-runtime-xcode.mjs",
    "apps/mobile/android/app/foundation-runtime.gradle",
    "apps/mobile/ios/scripts/native-runtime-compatibility.sh",
  ])
    producer[relative] = record(path.join(root, relative), root);
  const generatedSelection = {};
  if (platform === "android") {
    const dir = path.join(
      app,
      "android/app/build/generated/source/buildConfig/production",
    );
    Object.assign(generatedSelection, inventory(dir, root));
    const values = Object.keys(generatedSelection).filter((file) =>
      file.endsWith("/BuildConfig.java"),
    );
    if (values.length !== 1)
      throw Error("Production BuildConfig must be generated exactly once");
    const text = fs.readFileSync(path.join(root, values[0]), "utf8");
    for (const expression of [
      /boolean DEBUG = false;/,
      /String BUILD_TYPE = "production";/,
      /boolean FOUNDATION_INTERNAL_HOST = false;/,
      /boolean IS_HERMES_ENABLED = true;/,
    ])
      if (!expression.test(text))
        throw Error(
          "Generated Production BuildConfig differs from the Hermes/non-internal profile",
        );
  } else {
    const manifest = path.join(app, "ios/Pods/Manifest.lock");
    if (
      !fs.existsSync(manifest) ||
      !fs
        .readFileSync(manifest)
        .equals(fs.readFileSync(path.join(app, "ios/Podfile.lock")))
    )
      throw Error("Production Pods lock and installed manifest differ");
    if (!/^  - hermes-engine \(/m.test(fs.readFileSync(manifest, "utf8")))
      throw Error("Installed Production Pods do not select Hermes");
    generatedSelection["apps/mobile/ios/Pods/Manifest.lock"] = record(
      manifest,
      root,
    );
  }
  for (const map of [
    base.inputs.nativeSources,
    base.inputs.generated,
    productionSources,
    generatedSelection,
  ])
    if (
      Object.keys(map).some(
        (file) => path.basename(file) === "native-runtime-compatibility.json",
      )
    )
      throw Error(
        "Runtime descriptor must not be included in its own source inventory",
      );
  const selection = buildSettings ?? {
    configuration: platform === "android" ? "production" : "Production",
    evidence: "authored-source-and-current-generated-inputs",
  };
  if (
    selection.configuration !==
    (platform === "android" ? "production" : "Production")
  )
    throw Error("Production build selection required");
  if (selection.internalHost === true || selection.hermesEnabled === false)
    throw Error("Production requires non-internal Hermes inputs");
  const shared = { ...base.inputs.shared, productionSources };
  const components = {
    ...base.components,
    nativeDependencies: sha256(
      canonicalJson({
        baseline: base.components.nativeDependencies,
        nativePolicy,
      }),
    ),
    codegen: sha256(
      canonicalJson({ baseline: base.inputs.generated, generatedSelection }),
    ),
    sharedDependencies: sha256(canonicalJson(shared)),
    configuration: sha256(
      canonicalJson({
        baseline: base.inputs.configuration,
        producer,
        selection,
        profile: "production",
      }),
    ),
  };
  const fingerprint = createRuntimeFingerprint(
    platform,
    base.engineId,
    base.bundleFormat,
    components,
  );
  return {
    ...fingerprint,
    profile: "production",
    runtimeScope: "build-inputs",
    deviceGate: false,
    sourceCoverage:
      "conservative authored/native/codegen/lock/shared and selected Production inputs; not measured ABI, linked Federation or device qualification",
    basePackageFingerprint: components.sharedDependencies,
    inputs: {
      ...base.inputs,
      shared,
      production: { nativePolicy, generatedSelection, producer, selection },
    },
  };
}
