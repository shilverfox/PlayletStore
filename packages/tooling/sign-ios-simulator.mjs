import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { inspectSignedIOSApp } from "./ios-candidate-key-signing-gate.mjs";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const appId = "org.reactjs.native.example.Boilerplate";

/** Fixed local Simulator policy; never accepts a device SDK, real identity or team. */
export function simulatorBuildPlan({ configuration = "Release", scheme } = {}) {
  if (!["Debug", "Release", "Production"].includes(configuration))
    throw Error("Unsupported simulator configuration");
  const expectedScheme =
    configuration === "Production" ? "Boilerplate-Production" : "Boilerplate";
  if (scheme !== undefined && scheme !== expectedScheme)
    throw Error("Scheme/configuration mismatch");
  return {
    configuration,
    scheme: expectedScheme,
    appId,
    internalHost: configuration === "Production" ? "NO" : "YES",
    entitlements: {
      "application-identifier": `LOCALTEST.${appId}`,
      "keychain-access-groups": [`LOCALTEST.${appId}`],
      "get-task-allow": true,
    },
  };
}

export function simulatorXcodeArguments(plan, entitlementsFile, base = root) {
  // Revalidate even for programmatic callers: these are local Simulator builds.
  const expected = simulatorBuildPlan(plan);
  assert.deepEqual(plan, expected);
  return [
    "-workspace",
    "Boilerplate.xcworkspace",
    "-scheme",
    plan.scheme,
    "-configuration",
    plan.configuration,
    "-sdk",
    "iphonesimulator",
    "-destination",
    "generic/platform=iOS Simulator",
    "-derivedDataPath",
    path.join(base, "artifacts/ios-derived"),
    "CODE_SIGNING_ALLOWED=YES",
    "CODE_SIGN_IDENTITY=-",
    `FOUNDATION_INTERNAL_HOST=${plan.internalHost}`,
    `CODE_SIGN_ENTITLEMENTS=${entitlementsFile}`,
    "build",
  ];
}

export function runSimulatorBuild(options = {}) {
  const plan = simulatorBuildPlan(options);
  const work = mkdtempSync(
    path.join(tmpdir(), "foundation-simulator-signing-"),
  );
  const entitlements = path.join(work, "local-simulator.plist");
  const report = {
    scope:
      "Local Simulator Xcode-linked ad-hoc signature only; no device/production signing or deployment",
    plan,
  };
  let exitCode = 1;
  try {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>application-identifier</key><string>${plan.entitlements["application-identifier"]}</string><key>keychain-access-groups</key><array><string>${plan.entitlements["keychain-access-groups"][0]}</string></array><key>get-task-allow</key><true/></dict></plist>`;
    writeFileSync(entitlements, xml, { mode: 0o600 });
    const args = simulatorXcodeArguments(plan, entitlements);
    report.command = ["xcodebuild", ...args];
    // Xcode embeds XML+DER Simulator entitlement sections and signs components.
    // Re-signing only the outer unsigned .app does not establish this identity.
    const result = spawnSync("xcodebuild", args, {
      cwd: path.join(root, "apps/mobile/ios"),
      stdio: "inherit",
    });
    exitCode = result.status ?? 1;
    report.buildExitCode = exitCode;
    if (result.error) report.error = String(result.error);
    if (exitCode === 0) {
      const app = path.join(
        root,
        "artifacts/ios-derived/Build/Products",
        `${plan.configuration}-iphonesimulator/Boilerplate.app`,
      );
      const actual = inspectSignedIOSApp(app);
      assert.deepEqual(actual.info.CFBundleSupportedPlatforms, [
        "iPhoneSimulator",
      ]);
      assert.equal(actual.info.CFBundleIdentifier, plan.appId);
      assert.equal(actual.info.FoundationInternalHost, plan.internalHost);
      assert.equal(actual.adHoc, true);
      assert.equal(
        actual.entitlements["application-identifier"],
        plan.entitlements["application-identifier"],
      );
      assert.deepEqual(
        actual.entitlements["keychain-access-groups"],
        plan.entitlements["keychain-access-groups"],
      );
      report.finalArtifact = actual;
      report.status = "LOCAL_SIMULATOR_BUILD_AND_SIGNATURE_PASSED";
    } else report.status = "BUILD_FAILED";
  } catch (error) {
    exitCode = 1;
    report.status = "FAILED";
    report.error = String(error.stack ?? error);
  } finally {
    rmSync(work, { recursive: true, force: true });
    report.temporaryEntitlementsRemoved = true;
    report.finishedAt = new Date().toISOString();
    const destination =
      options.report ??
      path.join(
        root,
        "artifacts/ios-simulator-builds",
        `${Date.now()}-${process.pid}.json`,
      );
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
    });
    console.log(`Simulator build report: ${destination}`);
  }
  return exitCode;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { values } = parseArgs({
    options: {
      configuration: { type: "string" },
      scheme: { type: "string" },
      report: { type: "string" },
    },
  });
  process.exitCode = runSimulatorBuild(values);
}
