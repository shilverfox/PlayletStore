import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const native = path.resolve(import.meta.dirname, "../ios"),
  ports = path.join(import.meta.dirname, "ios-ports");
let work, exe;
function run(command, args) {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function prepare() {
  if (work) return;
  work = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-appstore-ios-"));
  const app = path.join(work, "Contract.app/Contents");
  fs.mkdirSync(path.join(app, "MacOS"), { recursive: true });
  fs.writeFileSync(
    path.join(app, "Info.plist"),
    '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.example.storefixture</string><key>CFBundleExecutable</key><string>runner</string></dict></plist>',
  );
  exe = path.join(app, "MacOS/runner");
  run("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-fblocks",
    "-I",
    ports,
    "-I",
    native,
    path.join(native, "FoundationAppStore.mm"),
    path.join(native, "FoundationAppStoreHostConfiguration.mm"),
    path.join(ports, "Platform.mm"),
    path.join(ports, "Contract.mm"),
    "-framework",
    "Foundation",
    "-o",
    exe,
  ]);
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const scenario of [
  "default",
  "config-copy",
  "policy",
  "busy-close",
  "foreground-acceptance",
  "launch-errors",
  "weak-close",
])
  test(
    "actual AppStore ObjC++ / real Foundation + controlled UIKit/RN ports: " +
      scenario,
    { skip: process.platform !== "darwin" },
    () => {
      prepare();
      assert.match(run(exe, [scenario]), /^PASS /);
    },
  );
