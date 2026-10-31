import fs from "node:fs";
import path from "node:path";
import { writeRuntimeCompatibility } from "./native-runtime-compatibility.mjs";
import {
  qualificationResourcePlan,
  copyQualificationResources,
} from "../../apps/mobile/ios/scripts/qualification-resources.mjs";
const env = process.env;
for (const name of [
  "FOUNDATION_RUNTIME_ROOT",
  "CONFIGURATION",
  "TARGET_BUILD_DIR",
  "UNLOCALIZED_RESOURCES_FOLDER_PATH",
  "PRODUCT_BUNDLE_IDENTIFIER",
  "PLATFORM_NAME",
  "ARCHS",
])
  if (!env[name]) throw Error("Missing actual Xcode build setting " + name);
const production = env.CONFIGURATION === "Production";
if (
  production &&
  (env.FOUNDATION_INTERNAL_HOST !== "NO" ||
    !/\bFOUNDATION_PRODUCTION=1\b/.test(env.GCC_PREPROCESSOR_DEFINITIONS ?? ""))
)
  throw Error("Production native runtime build flags differ");
if (!["true", "1"].includes(env.USE_HERMES))
  throw Error("Runtime descriptor does not certify a JSC engine");
if (
  path.isAbsolute(env.UNLOCALIZED_RESOURCES_FOLDER_PATH) ||
  env.UNLOCALIZED_RESOURCES_FOLDER_PATH.split("/").some(
    (part) => !part || part === "." || part === "..",
  )
)
  throw Error("Invalid Xcode resource folder");
const root = fs.realpathSync(env.FOUNDATION_RUNTIME_ROOT);
const descriptor = path.join(
  env.TARGET_BUILD_DIR,
  env.UNLOCALIZED_RESOURCES_FOLDER_PATH,
  "native-runtime-compatibility.json",
);
const qualification = qualificationResourcePlan({ root, env });
const settings = {
  configuration: env.CONFIGURATION,
  internalHost: env.FOUNDATION_INTERNAL_HOST === "YES",
  hermesEnabled: true,
  architectures: env.ARCHS.trim().split(/\s+/),
  applicationId: env.PRODUCT_BUNDLE_IDENTIFIER,
  platformName: env.PLATFORM_NAME,
  sdkVersion: env.SDK_VERSION ?? "",
  deploymentTarget: env.IPHONEOS_DEPLOYMENT_TARGET ?? "",
  versionCode: env.CURRENT_PROJECT_VERSION ?? "",
  versionName: env.MARKETING_VERSION ?? "",
  evidence: "actual-xcode-build-environment-and-installed-pods-lock",
  ...(qualification.qualified
    ? {
        candidateEnabled: true,
        candidateSigningPolicyHash: qualification.policyHash,
        qualificationInputsHash: qualification.qualificationInputsHash,
      }
    : {}),
};
console.log(
  JSON.stringify(
    writeRuntimeCompatibility({
      root,
      platform: "ios",
      profile: production ? "production" : "module-acceptance",
      descriptor,
      reportDirectory: path.join(
        root,
        "artifacts/foundation-v2/native-runtime-inputs/ios",
        env.CONFIGURATION + "-" + env.PLATFORM_NAME,
      ),
      buildSettings: settings,
    }),
  ),
);

console.log(
  JSON.stringify(
    copyQualificationResources({
      root,
      env,
      ...(qualification.qualified
        ? { expectedInputsHash: qualification.qualificationInputsHash }
        : {}),
    }),
  ),
);
