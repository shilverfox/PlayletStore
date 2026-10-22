import { readHostAcceptanceSnapshot } from "./host-acceptance.mjs";
import { describeRuntime } from "./runtime-baseline.mjs";
/** Builds from raw inputs without writing back a derived runtimeId into those inputs. */
export function compileHostAcceptance(platform, root) {
  if (!["android", "ios"].includes(platform))
    throw Error("Host acceptance platform unsupported");
  const before = readHostAcceptanceSnapshot(root),
    config = before.configuration;
  if (!config) return undefined;
  let baseline;
  try {
    baseline = describeRuntime(platform, root);
  } catch (error) {
    throw Error(
      "Host acceptance needs actual selected-platform native/codegen inputs before compilation: " +
        error.message,
    );
  }
  const after = readHostAcceptanceSnapshot(root);
  if (
    before.rawSha256 !== after.rawSha256 ||
    before.rawSha256 !==
      baseline.inputs.configuration["module-host-acceptance.json"]
  )
    throw Error("Host acceptance changed during compilation");
  const declared = config.platforms[platform];
  const host = Object.freeze({
    platform,
    engineId: baseline.engineId,
    bundleFormat: baseline.bundleFormat,
    runtimeId: baseline.runtimeId,
    runtimeScope: baseline.scope,
    basePackageFingerprint: baseline.basePackageFingerprint,
    sdkVersion: declared.sdkVersion,
    sdkCapabilities: declared.sdkCapabilities,
    modules: declared.modules,
    osApi: declared.osApi,
  });
  return Object.freeze({ platform, host });
}
