import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  produceRuntimeIdentity,
  candidateSigningPolicyHash,
} from "../runtime-identity.mjs";
import { signingPolicyHash } from "../../tooling/ios-candidate-key-signing-gate.mjs";

// Small installed-package filesystem fixtures exercise the producer, not an RN
// build or device. A separate explicit integration uses actual installed SDK/RN.
function fixture(platform = "android") {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "external-runtime-inputs-")),
  );
  const write = (name, value) => {
    const p = path.join(root, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(
      p,
      typeof value === "object" ? JSON.stringify(value) : value,
    );
    return p;
  };
  write("package.json", {
    name: "external-app",
    version: "1.0.0",
    dependencies: {
      "@foundation/sdk": "1.0.0",
      react: "19.2.3",
      "react-native": "0.84.0",
    },
  });
  write("yarn.lock", "# controlled installed package fixture lock\n");
  for (const [name, version] of [
    ["react", "19.2.3"],
    ["react-native", "0.84.0"],
    ["@foundation/sdk", "1.0.0"],
  ])
    write("node_modules/" + name + "/package.json", { name, version });
  write(
    "node_modules/react-native/sdks/hermes-engine/version.properties",
    "HERMES_VERSION=fixture-1\n",
  );
  write(
    "node_modules/@foundation/sdk/dist/index.js",
    "export const value=1;\n",
  );
  write(
    "node_modules/@foundation/sdk/android/src/main/Owner.kt",
    "class Owner\n",
  );
  write("node_modules/@foundation/sdk/ios/Owner.h", "void owner(void);\n");
  write("native/App.kt", "class App\n");
  write("generated/Native.h", "void native(void);\n");
  const settings = {
    schemaVersion: 1,
    appName: "External",
    applicationId: "org.example.external",
    bundler: "federation",
    configuration: platform === "android" ? "production" : "Production",
    debuggable: false,
    internalHost: false,
    hermesEnabled: true,
    newArchitectureEnabled: true,
    architectures: ["arm64"],
    candidateEnabled: false,
    candidateSigningPolicyHash: "",
    sourceInputs: ["native"],
    generatedInputs: ["generated"],
    ...(platform === "android"
      ? {
          buildType: "production",
          variant: "production",
          minSdk: 24,
          targetSdk: 35,
          compileSdk: 35,
          ndkVersion: "27.1.12297006",
        }
      : {
          sdkVersion: "26.5",
          platformName: "iphonesimulator",
          deploymentTarget: "15.1",
        }),
  };
  if (platform === "ios") {
    write("ios/Podfile.lock", "PODS:\n  - hermes-engine (0.84.0)\n");
    write(
      "ios/Pods/Manifest.lock",
      fs.readFileSync(path.join(root, "ios/Podfile.lock"), "utf8"),
    );
  }
  const options = {
    platform,
    profile: "production",
    projectRoot: root,
    settings,
    output: path.join(root, "build/assets/native-runtime-compatibility.json"),
    reportDir: path.join(root, "buildlogs"),
  };
  return {
    root,
    write,
    settings,
    options,
    run: (change = {}) => produceRuntimeIdentity({ ...options, ...change }),
    close: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
function using(fn, platform) {
  const f = fixture(platform);
  try {
    fn(f);
  } finally {
    f.close();
  }
}

test("portable identity binds installed SDK/native/codegen/locks and atomically replaces only build output", () =>
  using((f) => {
    const first = f.run();
    assert.deepEqual(
      Object.keys(first.descriptor).sort(),
      [
        "schemaVersion",
        "platform",
        "engineId",
        "bundleFormat",
        "runtimeId",
        "basePackageFingerprint",
        "profile",
        "runtimeScope",
      ].sort(),
    );
    assert.equal(first.report.deviceGate, false);
    assert.equal(first.descriptor.bundleFormat, "repack-federation-js");
    const report = fs.readFileSync(first.reportFile);
    assert.equal(f.run().descriptor.runtimeId, first.descriptor.runtimeId);
    assert.deepEqual(fs.readFileSync(first.reportFile), report);
    f.write("generated/Native.h", "void changed_native(void);\n");
    const codegen = f.run();
    assert.notEqual(codegen.descriptor.runtimeId, first.descriptor.runtimeId);
    assert.equal(
      codegen.descriptor.basePackageFingerprint,
      first.descriptor.basePackageFingerprint,
    );
    assert.deepEqual(fs.readFileSync(first.reportFile), report);
    f.write(
      "node_modules/@foundation/sdk/dist/index.js",
      "export const value=2;\n",
    );
    const sdk = f.run();
    assert.notEqual(
      sdk.descriptor.basePackageFingerprint,
      codegen.descriptor.basePackageFingerprint,
    );
    f.write("yarn.lock", "# changed lock\n");
    assert.notEqual(f.run().descriptor.runtimeId, sdk.descriptor.runtimeId);
    assert.notEqual(
      f.run({ settings: { ...f.settings, bundler: "metro" } }).descriptor
        .bundleFormat,
      "repack-federation-js",
    );
  }));
test("installed import-only SDK exports do not require a CommonJS entry or exported package.json", () =>
  using((f) => {
    f.write("node_modules/@foundation/sdk/package.json", {
      name: "@foundation/sdk",
      version: "1.0.0",
      exports: { ".": { import: "./dist/index.js" } },
    });
    assert.match(f.run().descriptor.runtimeId, /^android:sha256:/);
  }));
test("settings/platform/production are exact; no caller runtimeId or false Hermes claim", () =>
  using((f) => {
    for (const patch of [
      { runtimeId: "android:sha256:" + "a".repeat(64) },
      { internalHost: true },
      { debuggable: true },
      { hermesEnabled: false },
      { architectures: [] },
      { candidateEnabled: true, candidateSigningPolicyHash: "" },
    ])
      assert.throws(() => f.run({ settings: { ...f.settings, ...patch } }));
    assert.throws(() => f.run({ platform: "harmony" }));
    assert.throws(() => f.run({ profile: "unverified" }));
    assert.throws(() =>
      f.run({
        settings: { ...f.settings, generatedInputs: ["native"] },
        output: path.join(f.root, "native/native-runtime-compatibility.json"),
      }),
    );
  }));
test("missing locks, symlinks, descriptor self-input and immutable report tampering reject", () =>
  using((f) => {
    fs.rmSync(path.join(f.root, "yarn.lock"));
    assert.throws(() => f.run(), /LOCK_MISSING/);
    f.write("yarn.lock", "lock");
    fs.symlinkSync(
      path.join(f.root, "native/App.kt"),
      path.join(f.root, "native/Alias.kt"),
    );
    assert.throws(() => f.run(), /SYMLINK/);
    fs.rmSync(path.join(f.root, "native/Alias.kt"));
    f.write("native/native-runtime-compatibility.json", {});
    assert.throws(() => f.run(), /SELF_INPUT/);
    fs.rmSync(path.join(f.root, "native/native-runtime-compatibility.json"));
    const result = f.run();
    fs.writeFileSync(result.reportFile, "changed historic report");
    assert.throws(() => f.run(), /REPORT_EXISTS/);
  }));
test("iOS binds exact installed Pods lock and actual Hermes selection", () =>
  using((f) => {
    assert.equal(f.run().descriptor.platform, "ios");
    f.write("ios/Pods/Manifest.lock", "PODS:\n  - hermes-engine (changed)\n");
    assert.throws(() => f.run(), /PODS_LOCK_MISMATCH/);
    f.write("ios/Podfile.lock", "PODS:\n  - other-engine (1)\n");
    f.write("ios/Pods/Manifest.lock", "PODS:\n  - other-engine (1)\n");
    assert.throws(() => f.run(), /PODS_ENGINE/);
  }, "ios"));
test("iOS identity binds explicit Xcode project and signing entitlements bytes", () =>
  using((f) => {
    const project = "ios/External.xcodeproj/project.pbxproj";
    const entitlements = "ios/External/Foundation.entitlements";
    f.write(
      "ios/External/AppDelegate.swift",
      "import UIKit\nclass AppDelegate {}\n",
    );
    f.write("ios/Podfile", "platform :ios, '15.1'\n");
    f.write(
      project,
      "// !$*UTF8*$!\n{ archiveVersion = 1; objectVersion = 77; }\n",
    );
    f.write(
      entitlements,
      '<?xml version="1.0"?><plist version="1.0"><dict><key>keychain-access-groups</key><array><string>LOCALTEST.org.example.external</string></array></dict></plist>\n',
    );
    f.settings.sourceInputs = [
      "ios/External",
      project,
      "ios/Podfile",
      "ios/Podfile.lock",
    ];
    const first = f.run();
    assert.equal(first.descriptor.platform, "ios");
    assert.ok(Object.hasOwn(first.report.inputs.source, project));
    assert.ok(Object.hasOwn(first.report.inputs.source, entitlements));
    const sealed = fs.readFileSync(first.reportFile);
    f.write(
      project,
      "// !$*UTF8*$!\n{ archiveVersion = 1; objectVersion = 78; }\n",
    );
    const changedProject = f.run();
    assert.notEqual(
      changedProject.descriptor.runtimeId,
      first.descriptor.runtimeId,
    );
    assert.equal(
      changedProject.descriptor.basePackageFingerprint,
      first.descriptor.basePackageFingerprint,
    );
    assert.notEqual(
      changedProject.report.inputs.source[project],
      first.report.inputs.source[project],
    );
    f.write(
      entitlements,
      '<?xml version="1.0"?><plist version="1.0"><dict><key>keychain-access-groups</key><array><string>LOCALTEST.org.example.changed</string></array></dict></plist>\n',
    );
    const changedEntitlements = f.run();
    assert.notEqual(
      changedEntitlements.descriptor.runtimeId,
      changedProject.descriptor.runtimeId,
    );
    assert.equal(
      changedEntitlements.descriptor.basePackageFingerprint,
      first.descriptor.basePackageFingerprint,
    );
    assert.notEqual(
      changedEntitlements.report.inputs.source[entitlements],
      changedProject.report.inputs.source[entitlements],
    );
    assert.deepEqual(fs.readFileSync(first.reportFile), sealed);
  }, "ios"));
test("Xcode inputs keep unknown-file and file/directory symlink rejection", () =>
  using((f) => {
    const project = "ios/External.xcodeproj/project.pbxproj";
    f.write(project, "// !$*UTF8*$!\n{}\n");
    f.write("native/opaque.unsupported", "not a supported source input\n");
    assert.throws(
      () =>
        f.run({
          settings: {
            ...f.settings,
            sourceInputs: ["native", "native/opaque.unsupported"],
          },
        }),
      /E_RUNTIME_EMPTY_INPUT/,
    );
    fs.symlinkSync(
      path.join(f.root, project),
      path.join(f.root, "ios/alias.pbxproj"),
    );
    assert.throws(
      () =>
        f.run({
          settings: {
            ...f.settings,
            sourceInputs: ["native", "ios/alias.pbxproj"],
          },
        }),
      /E_RUNTIME_INPUT_SYMLINK/,
    );
    fs.symlinkSync(
      path.join(f.root, "ios/External.xcodeproj"),
      path.join(f.root, "ios/Alias.xcodeproj"),
    );
    assert.throws(
      () =>
        f.run({
          settings: {
            ...f.settings,
            sourceInputs: ["native", "ios/Alias.xcodeproj/project.pbxproj"],
          },
        }),
      /E_RUNTIME_INPUT_SYMLINK/,
    );
    f.write("native/Foundation.entitlements", "<plist><dict/></plist>\n");
    fs.symlinkSync(
      path.join(f.root, "native/Foundation.entitlements"),
      path.join(f.root, "native/Alias.entitlements"),
    );
    assert.throws(() => f.run(), /E_RUNTIME_INPUT_SYMLINK/);
  }, "ios"));
test("public CLI runs with an external project root and no monorepo path assumptions", () =>
  using((f) => {
    const file = f.write("build/native-settings.json", f.settings),
      script = path.resolve(import.meta.dirname, "../runtime-identity.mjs");
    const r = spawnSync(
      process.execPath,
      [
        script,
        "--platform",
        "android",
        "--profile",
        "production",
        "--project-root",
        f.root,
        "--settings",
        file,
        "--output",
        f.options.output,
        "--report-dir",
        f.options.reportDir,
      ],
      { cwd: f.root, encoding: "utf8" },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).descriptor.runtimeScope, "build-inputs");
    const bin = path.join(f.root, "foundation-runtime-identity");
    fs.symlinkSync(script, bin);
    const again = spawnSync(
      process.execPath,
      [
        bin,
        ...[
          "--platform",
          "android",
          "--profile",
          "production",
          "--project-root",
          f.root,
          "--settings",
          file,
          "--output",
          f.options.output,
          "--report-dir",
          f.options.reportDir,
        ],
      ],
      { cwd: f.root, encoding: "utf8" },
    );
    assert.equal(again.status, 0, again.stderr);
  }));
test("candidate policies share original iOS exact canonical hash and reject unknown/invalid Android fields", () => {
  const ios = {
    formatVersion: 1,
    protocolVersion: 1,
    platform: "ios-simulator",
    appId: "org.example.app",
    appIdentifierPrefix: "LOCALTEST",
    accessGroup: "LOCALTEST.org.example.app",
    teamIdentifier: null,
  };
  assert.equal(candidateSigningPolicyHash(ios), signingPolicyHash(ios));
  assert.equal(
    candidateSigningPolicyHash(
      Object.fromEntries(Object.entries(ios).reverse()),
    ),
    signingPolicyHash(ios),
  );
  const android = {
    formatVersion: 1,
    protocolVersion: 1,
    platform: "android-debug-emulator",
    appId: "org.example.app",
    signingCertificateSha256: "a".repeat(64),
  };
  assert.match(candidateSigningPolicyHash(android), /^[a-f0-9]{64}$/);
  for (const p of [
    { ...android, signingCertificateSha256: "A".repeat(64) },
    { ...android, runtimeId: "fake" },
    { ...ios, teamIdentifier: "NOT_NULL" },
  ])
    assert.throws(() => candidateSigningPolicyHash(p));
});

test("independent Android scanner implementation and Gradle are actual SDK identity inputs", () =>
  using((f) => {
    const first = f.run();
    f.write(
      "node_modules/@foundation/sdk/android/scanner/src/main/Scanner.kt",
      "class Scanner {}\n",
    );
    const source = f.run();
    assert.notEqual(source.descriptor.runtimeId, first.descriptor.runtimeId);
    assert.notEqual(
      source.descriptor.basePackageFingerprint,
      first.descriptor.basePackageFingerprint,
    );
    f.write(
      "node_modules/@foundation/sdk/android/scanner/build.gradle",
      "apply plugin: 'com.android.library'\n",
    );
    assert.notEqual(
      f.run().descriptor.basePackageFingerprint,
      source.descriptor.basePackageFingerprint,
    );
    f.write(
      "node_modules/@foundation/sdk/android/scanner/src/main/Scanner.kt",
      "class ChangedScanner {}\n",
    );
    assert.notEqual(f.run().descriptor.runtimeId, source.descriptor.runtimeId);
  }));
