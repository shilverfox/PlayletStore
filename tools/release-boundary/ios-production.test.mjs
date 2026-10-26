import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../..");
const ios = path.join(root, "apps/mobile/ios");
const preflight = path.join(ios, "scripts/production-preflight.sh");
const read = (p) => fs.readFileSync(path.join(ios, p), "utf8");
const excluded = "FoundationDebug.mm FoundationScannerViewController.mm";
function fixture(t) {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "ios-production-gate-"),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  fs.mkdirSync(path.join(temporary, "ios"));
  fs.writeFileSync(
    path.join(temporary, "index.production.js"),
    "// dedicated entry",
  );
  return {
    temporary,
    env: {
      ...process.env,
      CONFIGURATION: "Production",
      FOUNDATION_INTERNAL_HOST: "NO",
      INFOPLIST_FILE: "Boilerplate/Info.Production.plist",
      ENTRY_FILE: "index.production.js",
      EXCLUDED_SOURCE_FILE_NAMES: excluded,
      SRCROOT: path.join(temporary, "ios"),
      SKIP_BUNDLING: "",
      DEV: "false",
      GCC_PREPROCESSOR_DEFINITIONS: "FOUNDATION_PRODUCTION=1",
    },
  };
}
function run(env) {
  return spawnSync("/bin/sh", [preflight], { env, encoding: "utf8" });
}
test("production gate rejects command-line internal flag and bundling/entry overrides", (t) => {
  const f = fixture(t);
  assert.equal(run(f.env).status, 0);
  for (const [name, value] of [
    ["FOUNDATION_INTERNAL_HOST", "YES"],
    ["ENTRY_FILE", "index.js"],
    ["INFOPLIST_FILE", "Boilerplate/Info.plist"],
    ["SKIP_BUNDLING", "YES"],
    ["SKIP_BUNDLING", "0"],
    ["DEV", "true"],
    ["EXCLUDED_SOURCE_FILE_NAMES", ""],
    ["GCC_PREPROCESSOR_DEFINITIONS", ""],
  ]) {
    const result = run({ ...f.env, [name]: value });
    assert.notEqual(result.status, 0, name);
    assert.match(result.stderr, /Production boundary/);
  }
  assert.equal(
    run({ ...f.env, CONFIGURATION: "Release", FOUNDATION_INTERNAL_HOST: "YES" })
      .status,
    0,
  );
  fs.unlinkSync(path.join(f.temporary, "index.production.js"));
  assert.notEqual(run(f.env).status, 0);
});
test("production plist has no developer scheme camera local transport or diagnostic font", () => {
  const result = spawnSync(
    "/usr/bin/plutil",
    [
      "-convert",
      "json",
      "-o",
      "-",
      path.join(ios, "Boilerplate/Info.Production.plist"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const plist = JSON.parse(result.stdout);
  assert.equal(plist.FoundationInternalHost, "NO");
  for (const key of [
    "CFBundleURLTypes",
    "NSCameraUsageDescription",
    "UIAppFonts",
  ])
    assert.equal(key in plist, false);
  assert.equal(
    "NSAllowsLocalNetworking" in plist.NSAppTransportSecurity,
    false,
  );
  assert.equal(plist.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
});
test("identity implementation is shared while production scanner and camera are absent", () => {
  const old = read("Boilerplate/FoundationDebug.mm"),
    production = read("Boilerplate/FoundationDebugProduction.mm"),
    common = read("Boilerplate/FoundationDebugIdentityMethods.inc");
  for (const source of [old, production])
    assert.match(source, /#include "FoundationDebugIdentityMethods.inc"/);
  for (const method of [
    "getIdentityCapabilities",
    "prepareIdentity",
    "beginIdentityCleanup",
    "completeIdentityCleanup",
    "consumeIdentityHandoff",
  ])
    assert.match(common, new RegExp(`RCT_EXPORT_METHOD\\(${method}`));
  assert.doesNotMatch(
    production,
    /AVFoundation|AVCapture|FoundationScannerViewController|RCTTriggerReload/,
  );
  assert.match(production, /- \(BOOL\)internalHost\{return NO;\}/);
  assert.doesNotMatch(
    fs.readFileSync(
      path.join(
        root,
        "packages/foundation-native-permissions/ios/production/FoundationPermissionsProduction.mm",
      ),
      "utf8",
    ),
    /AVFoundation|AVCapture/,
  );
});
test("diagnostic font build phase copies for legacy Release and copies nothing for Production", (t) => {
  const f = fixture(t);
  const result = spawnSync(
    "/usr/bin/plutil",
    [
      "-convert",
      "json",
      "-o",
      "-",
      path.join(ios, "Boilerplate.xcodeproj/project.pbxproj"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const project = JSON.parse(result.stdout),
    objects = Object.values(project.objects);
  const phase = objects.find(
    (x) =>
      x.isa === "PBXShellScriptBuildPhase" &&
      x.name === "Internal diagnostic fonts",
  );
  assert.ok(phase);
  const resource = objects
    .filter((x) => x.isa === "PBXResourcesBuildPhase")
    .flatMap((x) => x.files ?? [])
    .map((id) => project.objects[project.objects[id].fileRef].path);
  assert.ok(resource.every((p) => !p.includes("StintUltraCondensed")));
  const target = path.join(f.temporary, "target");
  fs.mkdirSync(target);
  let resultCopy = spawnSync("/bin/sh", ["-c", phase.shellScript], {
    encoding: "utf8",
    env: {
      ...f.env,
      SRCROOT: ios,
      TARGET_BUILD_DIR: target,
      UNLOCALIZED_RESOURCES_FOLDER_PATH: ".",
    },
  });
  assert.equal(resultCopy.status, 0, resultCopy.stderr);
  assert.deepEqual(fs.readdirSync(target), []);
  resultCopy = spawnSync("/bin/sh", ["-c", phase.shellScript], {
    encoding: "utf8",
    env: {
      ...f.env,
      CONFIGURATION: "Release",
      SRCROOT: ios,
      TARGET_BUILD_DIR: target,
      UNLOCALIZED_RESOURCES_FOLDER_PATH: ".",
    },
  });
  assert.equal(resultCopy.status, 0, resultCopy.stderr);
  assert.deepEqual(fs.readdirSync(target).sort(), [
    "StintUltraCondensed-OFL.txt",
    "StintUltraCondensed-Regular.ttf",
  ]);
});
