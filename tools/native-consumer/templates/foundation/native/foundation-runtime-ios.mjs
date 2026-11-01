import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { produceRuntimeIdentity } from "@foundation/federation-build/runtime-identity";

const root = fileURLToPath(new URL("../", import.meta.url));
const env = process.env;
const required = (key) => {
  if (!env[key]) throw Error("Missing actual Xcode build setting: " + key);
  return env[key];
};
const configuration = required("CONFIGURATION");
if (!["Debug", "Release"].includes(configuration))
  throw Error("Unsupported consumer Xcode configuration");
const platformName = required("PLATFORM_NAME");
if (!["iphoneos", "iphonesimulator"].includes(platformName))
  throw Error("Unsupported consumer target platform");
const candidatePlatform = "__IOS_POLICY_PLATFORM__";
if (
  __CANDIDATE_ENABLED__ &&
  required("PRODUCT_BUNDLE_IDENTIFIER") !== "__IDENTITY__"
)
  throw Error("Candidate policy appId differs from this actual Xcode target");
if (
  candidatePlatform &&
  candidatePlatform !==
    (platformName === "iphoneos" ? "ios-device" : "ios-simulator")
)
  throw Error("Candidate signing policy does not match actual Xcode target");
const build = path.resolve(required("TARGET_BUILD_DIR"));
const relativeResources = required("UNLOCALIZED_RESOURCES_FOLDER_PATH");
if (
  path.isAbsolute(relativeResources) ||
  relativeResources.split(path.sep).includes("..")
)
  throw Error("Invalid Xcode resource path");
const resources = path.join(build, relativeResources);
fs.mkdirSync(resources, { recursive: true });
for (const name of [
  "native-host-manifest.json",
  "host-modules.json",
  "module-host-acceptance.json",
])
  fs.copyFileSync(
    path.join(root, "native-policy", name),
    path.join(resources, name),
  );
const derived = path.resolve(
  required("DERIVED_FILE_DIR"),
  "foundation-runtime",
);
fs.mkdirSync(derived, { recursive: true });
const generatedInputs = ["ios/build/generated/ios"].filter((p) =>
  fs.existsSync(path.join(root, p)),
);
const sourceInputs = [
  "index.js",
  "App.tsx",
  "consumer.ts",
  "resource-host-v3.ts",
  "foundation-site.ts",
  "native-policy",
  "foundation-native-policy-inputs.json",
  "ios/__APP_NAME__",
  "ios/__APP_NAME__.xcodeproj/project.pbxproj",
  "ios/Podfile",
  "ios/Podfile.lock",
  "scripts/foundation-runtime-ios.mjs",
  "scripts/foundation-runtime-ios.sh",
];
if (fs.existsSync(path.join(root, "federation")))
  sourceInputs.push("federation");
for (const p of ["rspack.config.mjs", "metro.config.cjs"])
  if (fs.existsSync(path.join(root, p))) sourceInputs.push(p);
if (fs.existsSync(path.join(root, "native-policy-review")))
  sourceInputs.push("native-policy-review");
const settings = {
  schemaVersion: 1,
  appName: "__APP_NAME__",
  applicationId: required("PRODUCT_BUNDLE_IDENTIFIER"),
  bundler: "__BUNDLER__",
  configuration,
  debuggable: configuration === "Debug",
  internalHost: false,
  hermesEnabled: ["true", "1", "YES"].includes(required("USE_HERMES")),
  newArchitectureEnabled: true,
  architectures: required("ARCHS").trim().split(/\s+/u),
  platformName,
  sdkVersion: required("SDK_VERSION"),
  deploymentTarget: required("IPHONEOS_DEPLOYMENT_TARGET"),
  versionName: required("MARKETING_VERSION"),
  versionCode: Number(required("CURRENT_PROJECT_VERSION")),
  candidateEnabled: __CANDIDATE_ENABLED__,
  candidateSigningPolicyHash: "__IOS_POLICY_HASH__",
  sourceInputs,
  generatedInputs,
};
fs.writeFileSync(
  path.join(derived, "settings.json"),
  JSON.stringify(settings) + "\n",
);
await produceRuntimeIdentity({
  platform: "ios",
  profile: configuration === "Debug" ? "module-acceptance" : "production",
  projectRoot: root,
  settings,
  output: path.join(resources, "native-runtime-compatibility.json"),
  reportDir: path.join(
    root,
    "build/runtime-identity/ios",
    configuration + "-" + platformName,
  ),
});
