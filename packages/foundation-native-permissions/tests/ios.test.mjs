import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../..");
const native = path.join(root, "packages/foundation-native-permissions/ios");
const ports = path.join(import.meta.dirname, "ios-ports");
let work;
const programs = {};
function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function prepare(variant) {
  if (programs[variant]) return programs[variant];
  if (!work)
    work = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-permission-ios-"));
  const app = path.join(work, variant + ".app");
  const executable = path.join(app, "Contents/MacOS/runner");
  fs.mkdirSync(path.dirname(executable), { recursive: true });
  const source =
    variant === "Camera"
      ? path.join(native, "camera/FoundationPermissions.mm")
      : path.join(native, "production/FoundationPermissionsProduction.mm");
  run("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-fblocks",
    "-Wno-deprecated-declarations",
    "-I",
    ports,
    "-I",
    native,
    "-DFOUNDATION_PERMISSIONS_" + variant.toUpperCase() + "_VARIANT=1",
    source,
    path.join(ports, "Platform.mm"),
    path.join(ports, "Contract.mm"),
    "-framework",
    "Foundation",
    "-o",
    executable,
  ]);
  programs[variant] = { app, executable };
  return programs[variant];
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const scenario of [
  "status-foreground",
  "broker-cancel-owner",
  "settings-cancel",
  "invalidate",
  "missing-declaration",
  "production",
])
  test(
    "actual Permissions Objective-C++ with controlled UIKit/AVFoundation ports: " +
      scenario,
    { skip: process.platform !== "darwin" },
    () => {
      const p = prepare(scenario === "production" ? "Production" : "Camera");
      fs.writeFileSync(
        path.join(p.app, "Contents/Info.plist"),
        '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.example.permissionports</string><key>CFBundleExecutable</key><string>runner</string>' +
          (scenario === "missing-declaration"
            ? ""
            : "<key>NSCameraUsageDescription</key><string>Test-only controlled permission ports</string>") +
          "</dict></plist>",
      );
      assert.match(run(p.executable, [scenario]), /^PASS /);
    },
  );
