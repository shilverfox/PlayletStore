import {
  copyExpandedRuntimeInputs,
  writeGeneratedRuntimeFixture,
} from "./runtime-fixture-inputs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createModule } from "./create-module.mjs";
import {
  moduleBuildReceiptPath,
  verifyModuleBuildReceipt,
  captureModuleBuildInputs,
  moduleHostBuildBaseline,
} from "./module-build-receipt.mjs";
import { minimalRuntimeDescriptor } from "./native-runtime-compatibility.mjs";
import { describeRuntime } from "./runtime-baseline.mjs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  ModuleInstaller,
  canonicalJson,
  moduleNamespace,
} from "../foundation-module-runtime/src/index.ts";
import {
  NodeModuleStorage,
  nodeManifestValidator,
  nodeSignatureVerifier,
} from "../foundation-module-runtime/src/node.ts";
import { createPortableManifestValidator } from "../foundation-module-runtime/src/portable-validator.ts";
const source = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const tools = [
  "host-acceptance",
  "compile-host-acceptance",
  "host-module-declarations",
  "module-definitions",
  "module-build-receipt",
  "build-modules",
  "generate-module-manifests",
  "check-module-manifests",
  "runtime-baseline",
];
const contracts = ["artifact-manifest", "validate-artifacts"];
const appFiles = [
  "host-modules.json",
  "module-host-acceptance.json",
  "index.module-acceptance.js",
  "src/foundation/host-acceptance.ts",
  "src/foundation/ModuleAcceptanceRoot.tsx",
  "src/foundation/BootHost.tsx",
  "src/foundation/ReleaseHost.tsx",
  "src/foundation/host-control-services.ts",
  "src/foundation/host-configuration.ts",
  "src/foundation/HostContext.tsx",
  "package.json",
  "yarn.lock",
  "rspack.config.mjs",
  "babel.config.js",
  "android/gradle.properties",
  "android/build.gradle",
  "android/app/build.gradle",
  "android/settings.gradle",
  "android/gradle/wrapper/gradle-wrapper.properties",
  "android/app/src/main/AndroidManifest.xml",
  "android/app/src/main/java/com/boilerplate/MainActivity.kt",
  "ios/Podfile",
  "ios/Podfile.lock",
  "ios/Boilerplate.xcodeproj/project.pbxproj",
  "ios/Boilerplate/Info.plist",
  "ios/Boilerplate/FoundationBoot.h",
];
function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "foundation-receipt-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copy = (rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(source, rel), path.join(root, rel));
  };
  for (const tool of tools) copy("packages/tooling/" + tool + ".mjs");
  for (const contract of contracts)
    copy("packages/module-contracts/" + contract + ".mjs");
  for (const file of appFiles) copy("apps/mobile/" + file);
  for (const name of ["foundation-sdk", "foundation-core"]) {
    const file = fs
      .readdirSync(path.join(source, "packages", name, "src"))
      .find((n) => /\.ts$/.test(n));
    copy(`packages/${name}/src/${file}`);
  }
  copy("packages/foundation-module-runtime/src/host-acceptance.ts");
  copy("packages/foundation-config/src/schema.ts");
  copy("packages/foundation-module-runtime/src/host-declarations.ts");
  copy("packages/foundation-ui/assets/foundation-sample.png");
  fs.mkdirSync(path.join(root, "modules"));
  for (const name of ["demo-a", "demo-b"])
    fs.cpSync(
      path.join(source, "modules", name),
      path.join(root, "modules", name),
      { recursive: true },
    );
  createModule({ root, moduleId: "receipt_probe" });
  const pkg = JSON.parse(
    fs.readFileSync(path.join(source, "apps/mobile/package.json")),
  );
  for (const name of new Set([
    ...Object.keys(pkg.dependencies),
    "@react-native-community/cli",
    "@callstack/repack",
    "@callstack/repack-plugin-reanimated",
    "@rspack/core",
    "@babel/core",
  ]))
    copy(`apps/mobile/node_modules/${name}/package.json`);
  copy(
    "apps/mobile/node_modules/react-native/sdks/hermes-engine/version.properties",
  );
  writeGeneratedRuntimeFixture(root);
  // Explicit synthetic child CLI tests the actual parent process/FS/receipt flow, not Re.Pack compilation.
  const cli = path.join(
    root,
    "apps/mobile/node_modules/@react-native-community/cli/build/bin.js",
  );
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(
    cli,
    `const fs=require('node:fs'),p=require('node:path');
const args=process.argv.slice(2),out=p.dirname(args[args.indexOf('--bundle-output')+1]),root=p.resolve(process.cwd(),'../..'),id=process.env.FOUNDATION_MODULE;
let mode='success';try{mode=fs.readFileSync(p.join(root,'child-mode'),'utf8')}catch{}
fs.writeFileSync(p.join(root,'child-started'),String(process.pid));
if(mode==='failure')process.exit(7);
if(mode==='signal')process.kill(process.pid,'SIGTERM');
if(mode==='sleep'){setInterval(()=>{},1000);}else{
fs.writeFileSync(p.join(out,id+'.container.bundle'),'synthetic child output '+id);
fs.writeFileSync(p.join(out,'mf-manifest.json'),JSON.stringify({name:id,metaData:{remoteEntry:{name:id+'.container.bundle'}}}));
if(mode==='source-change')fs.appendFileSync(p.join(root,'modules',id,'index.tsx'),'\\n// changed during child');
if(mode==='descriptor-change'){const file=p.join(root,'modules',id,'foundation-module.json'),d=JSON.parse(fs.readFileSync(file));d.moduleVersion='0.3.0';fs.writeFileSync(file,JSON.stringify(d));}
if(mode==='config-change')fs.appendFileSync(p.join(root,'apps/mobile/babel.config.js'),'\\n// changed during child');
if(mode==='missing-output')fs.unlinkSync(p.join(out,id+'.container.bundle'));
}
`,
  );
  copyExpandedRuntimeInputs(root, source);
  return root;
}
function run(root, tool, extra = [], platform = "android") {
  return spawnSync(
    process.execPath,
    [
      path.join(root, "packages/tooling", tool + ".mjs"),
      "--module",
      "receipt_probe",
      "--platform",
      platform,
      ...extra,
    ],
    { encoding: "utf8" },
  );
}
function success(root, tool) {
  const r = run(root, tool);
  assert.equal(r.status, 0, r.stderr + "\n" + r.stdout);
  return r;
}
function output(root) {
  return path.join(root, "artifacts/modules/android/receipt_probe");
}
function receipt(root) {
  return moduleBuildReceiptPath(root, "receipt_probe", "android");
}
function changeDescriptor(root, patch) {
  const f = path.join(root, "modules/receipt_probe/foundation-module.json"),
    d = JSON.parse(fs.readFileSync(f));
  Object.assign(d, patch);
  fs.writeFileSync(f, JSON.stringify(d));
}

test("modules reproduce an explicit native build selection without accepting a supplied runtimeId", (t) => {
  const root = fixture(t);
  const settings = {
    configuration: "Debug",
    internalHost: true,
    hermesEnabled: true,
    applicationId: "com.playlet.foundation.debugqualification.r1",
    platformName: "iphonesimulator",
    candidateEnabled: true,
    candidateSigningPolicyHash: "a".repeat(64),
    qualificationInputsHash: "b".repeat(64),
  };
  const baseline = describeRuntime("ios", root, { buildSettings: settings });
  const descriptor = minimalRuntimeDescriptor(baseline);
  const report = {
    schemaVersion: 1,
    deviceGate: false,
    nativeBuildSettings: settings,
    descriptor,
    descriptorSHA256: createHash("sha256")
      .update(canonicalJson(descriptor) + "\n")
      .digest("hex"),
    baseline,
  };
  const first = path.join(root, "artifacts/native-selection-one.json"),
    second = path.join(root, "artifacts/native-selection-two.json");
  fs.mkdirSync(path.dirname(first), { recursive: true });
  fs.writeFileSync(first, JSON.stringify(report));
  fs.writeFileSync(second, JSON.stringify(report));
  assert.deepEqual(
    moduleHostBuildBaseline(root, "ios", first),
    moduleHostBuildBaseline(root, "ios", second),
  );
  assert.deepEqual(
    moduleHostBuildBaseline(root, "ios", first).baseline,
    baseline,
  );
  assert.notEqual(baseline.runtimeId, describeRuntime("ios", root).runtimeId);
  const previousReport = process.env.FOUNDATION_MODULE_NATIVE_BUILD_REPORT;
  try {
    process.env.FOUNDATION_MODULE_NATIVE_BUILD_REPORT = first;
    for (const tool of [
      "build-modules",
      "generate-module-manifests",
      "check-module-manifests",
    ]) {
      const result = run(root, tool, [], "ios");
      assert.equal(result.status, 0, result.stderr + result.stdout);
    }
    const built = verifyModuleBuildReceipt(root, "receipt_probe", "ios");
    assert.equal(built.baseline.runtimeId, descriptor.runtimeId);
    assert.deepEqual(
      built.receipt.inputs.nativeBuildSelection.settings,
      settings,
    );
  } finally {
    if (previousReport === undefined)
      delete process.env.FOUNDATION_MODULE_NATIVE_BUILD_REPORT;
    else process.env.FOUNDATION_MODULE_NATIVE_BUILD_REPORT = previousReport;
  }
  if (previousReport === undefined)
    assert.throws(
      () => verifyModuleBuildReceipt(root, "receipt_probe", "ios"),
      /does not match/,
    );
  for (const mutate of [
    (r) => {
      r.descriptor.runtimeId = "ios:sha256:" + "c".repeat(64);
    },
    (r) => {
      r.nativeBuildSettings.qualificationInputsHash = "d".repeat(64);
    },
    (r) => {
      r.deviceGate = true;
    },
    (r) => {
      r.nativeBuildSettings.unreviewed = true;
    },
  ]) {
    const changed = structuredClone(report);
    mutate(changed);
    fs.writeFileSync(first, JSON.stringify(changed));
    assert.throws(() => moduleHostBuildBaseline(root, "ios", first));
  }
  fs.writeFileSync(first, JSON.stringify(report));
  assert.throws(
    () => moduleHostBuildBaseline(root, "android", first),
    /platform\/profile/,
  );
  fs.appendFileSync(
    path.join(root, "apps/mobile/ios/Boilerplate/Info.plist"),
    "\n<!-- changed -->",
  );
  assert.throws(
    () => moduleHostBuildBaseline(root, "ios", first),
    /current inputs/,
  );
});

test("native selection requires bounded regular input and leaves the default module baseline unchanged", (t) => {
  const root = fixture(t);
  assert.deepEqual(moduleHostBuildBaseline(root, "android", undefined), {
    baseline: describeRuntime("android", root),
  });
  assert.throws(
    () => moduleHostBuildBaseline(root, "android", "relative.inputs.json"),
    /Absolute/,
  );
  const file = path.join(root, "report.json");
  fs.writeFileSync(file, "{}");
  assert.throws(
    () => moduleHostBuildBaseline(root, "android", file),
    /platform\/profile/,
  );
  const linked = path.join(root, "linked-report.json");
  fs.symlinkSync(file, linked);
  assert.throws(
    () => moduleHostBuildBaseline(root, "android", linked),
    /Invalid native/,
  );
});

test("actual build CLI publishes exact input/output receipt outside artifact inventory and manifest derives buildId", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  const r = verifyModuleBuildReceipt(root, "receipt_probe", "android").receipt;
  assert.equal(r.scope, "local-build-inputs");
  assert.ok(
    r.inputs.moduleFiles.some((f) => f.path === "foundation-module.json"),
  );
  assert.ok(r.inputs.moduleFiles.some((f) => f.path === "assets/sample.png"));
  assert.ok(
    r.inputs.configuration.some((f) =>
      f.path.endsWith("artifact-manifest.mjs"),
    ),
  );
  assert.ok(r.inputs.runtime.runtimeId.startsWith("android:sha256:"));
  success(root, "generate-module-manifests");
  success(root, "check-module-manifests");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(output(root), "foundation-manifest.json")),
  );
  assert.equal(manifest.buildId, r.buildId);
  assert.deepEqual(manifest.files, r.outputs);
  assert.ok(
    !manifest.files.some(
      (f) =>
        f.path === "receipt.json" || f.path.includes("module-build-receipts/"),
    ),
  );
  const again = fs.readFileSync(receipt(root));
  success(root, "generate-module-manifests");
  assert.deepEqual(fs.readFileSync(receipt(root)), again);
});
test("missing legacy receipt cannot mint provenance from preexisting artifact bytes", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  fs.unlinkSync(receipt(root));
  for (const tool of ["generate-module-manifests", "check-module-manifests"]) {
    const r = run(root, tool);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /receipt missing; rebuild/);
  }
  assert.equal(
    fs.existsSync(path.join(output(root), "foundation-manifest.json")),
    false,
  );
});
test("descriptor version/routes drift fails both generation and verification; rebuild produces a distinct buildId", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  const old = JSON.parse(fs.readFileSync(receipt(root)));
  changeDescriptor(root, { moduleVersion: "0.2.0", routes: ["NewRoute"] });
  for (const tool of ["generate-module-manifests", "check-module-manifests"])
    assert.match(run(root, tool).stderr, /receipt does not match/);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  success(root, "check-module-manifests");
  const next = JSON.parse(fs.readFileSync(receipt(root)));
  assert.notEqual(next.buildId, old.buildId);
  assert.deepEqual(next.outputs, old.outputs);
});
test("descriptor raw whitespace, nested local imports/assets, added files and removed files invalidate receipt", (t) => {
  for (const change of [
    "raw-descriptor",
    "import",
    "asset",
    "added",
    "removed",
  ]) {
    const root = fixture(t),
      base = path.join(root, "modules/receipt_probe");
    fs.mkdirSync(path.join(base, "nested"));
    fs.writeFileSync(
      path.join(base, "nested/local.ts"),
      "export const value=1;",
    );
    success(root, "build-modules");
    success(root, "generate-module-manifests");
    if (change === "raw-descriptor")
      fs.appendFileSync(path.join(base, "foundation-module.json"), "\n");
    else if (change === "import")
      fs.appendFileSync(path.join(base, "nested/local.ts"), "\n// changed");
    else if (change === "asset")
      fs.appendFileSync(path.join(base, "assets/sample.png"), "changed");
    else if (change === "added")
      fs.writeFileSync(path.join(base, "extra.ts"), "export {};");
    else fs.unlinkSync(path.join(base, "assets/sample.png"));
    for (const tool of ["generate-module-manifests", "check-module-manifests"])
      assert.notEqual(run(root, tool).status, 0, change);
  }
});
test("runtime source and actual bundler/config inputs cannot be relabelled onto old output", (t) => {
  for (const rel of [
    "apps/mobile/babel.config.js",
    "packages/tooling/module-definitions.mjs",
    "packages/module-contracts/artifact-manifest.mjs",
    "packages/foundation-core/src/index.ts",
  ]) {
    const root = fixture(t);
    success(root, "build-modules");
    success(root, "generate-module-manifests");
    fs.appendFileSync(path.join(root, rel), "\n// drift");
    assert.notEqual(run(root, "generate-module-manifests").status, 0, rel);
    assert.notEqual(run(root, "check-module-manifests").status, 0, rel);
  }
});
test("changed Federation sharing policy or runtime plugin rejects the persisted old receipt without rewriting it", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  const oldReceipt = fs.readFileSync(receipt(root));
  for (const relative of [
    "packages/tooling/federation-shared.mjs",
    "apps/mobile/runtime/module-fallback.js",
    ...[
      "index.mjs",
      "shared.mjs",
      "config.mjs",
      "runtime-plugin.cjs",
      "package.json",
    ].map((file) => "packages/foundation-federation-build/" + file),
    "package-lock.json",
    "apps/mobile/yarn.lock",
  ]) {
    const file = path.join(root, relative),
      original = fs.readFileSync(file);
    const key = relative.startsWith("packages/foundation-federation-build/")
      ? relative.replace(
          "packages/foundation-federation-build/",
          "node_modules/@foundation/federation-build/",
        )
      : relative;
    assert.ok(
      captureModuleBuildInputs(
        root,
        "receipt_probe",
        "android",
      ).inputs.configuration.some((item) => item.path === key),
    );
    fs.appendFileSync(
      file,
      relative.endsWith(".json") || relative.endsWith(".lock")
        ? "\n"
        : "\n// changed consumed sharing/runtime policy after compilation\n",
    );
    assert.throws(
      () => verifyModuleBuildReceipt(root, "receipt_probe", "android"),
      /receipt does not match/,
    );
    for (const tool of [
      "generate-module-manifests",
      "check-module-manifests",
    ]) {
      const result = run(root, tool);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /receipt does not match/);
      assert.deepEqual(fs.readFileSync(receipt(root)), oldReceipt);
    }
    fs.writeFileSync(file, original);
    assert.deepEqual(fs.readFileSync(receipt(root)), oldReceipt);
    verifyModuleBuildReceipt(root, "receipt_probe", "android");
  }
  const optional = path.join(root, "apps/mobile/package-lock.json"),
    priorOptional = fs.existsSync(optional)
      ? fs.readFileSync(optional)
      : undefined;
  if (priorOptional) fs.unlinkSync(optional);
  else fs.writeFileSync(optional, '{"lockfileVersion":3}\n');
  assert.throws(
    () => verifyModuleBuildReceipt(root, "receipt_probe", "android"),
    /receipt does not match/,
  );
  assert.deepEqual(fs.readFileSync(receipt(root)), oldReceipt);
  if (priorOptional) fs.writeFileSync(optional, priorOptional);
  else fs.unlinkSync(optional);
  verifyModuleBuildReceipt(root, "receipt_probe", "android");
});
test("changed sharing contract refuses an old correctly signed module before download in Node and portable admission", async (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(output(root), "foundation-manifest.json")),
  );
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const signature = {
    algorithm: "ecdsa-p256-sha256",
    keyId: "sharing-test",
    value: sign(
      "sha256",
      Buffer.from(canonicalJson(manifest)),
      privateKey,
    ).toString("base64"),
  };
  const verifier = nodeSignatureVerifier({
    "sharing-test": publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
  });
  assert.equal(
    await verifier.verify({ payload: canonicalJson(manifest), signature }),
    true,
    "old manifest remains genuinely signed",
  );
  const host = () => ({
    ...describeRuntime("android", root),
    runtimeScope: "build-inputs",
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
  });
  const portable = createPortableManifestValidator(async (text) =>
    createHash("sha256").update(text).digest("hex"),
  );
  nodeManifestValidator(manifest, host());
  await portable(manifest, host());
  const policy = path.join(
      root,
      "packages/foundation-federation-build/shared.mjs",
    ),
    original = fs.readFileSync(policy, "utf8");
  assert.ok(original.includes("strictVersion: true"));
  fs.writeFileSync(
    policy,
    original.replace("strictVersion: true", "strictVersion: false"),
  );
  const changedHost = host();
  assert.notEqual(changedHost.runtimeId, manifest.runtimeId);
  assert.notEqual(
    changedHost.basePackageFingerprint,
    manifest.basePackageFingerprint,
  );
  for (const [name, validate] of [
    ["node", nodeManifestValidator],
    ["portable", portable],
  ]) {
    const storage = new NodeModuleStorage(
      path.join(root, "early-admission-" + name),
    );
    let downloads = 0,
      signatureCalls = 0,
      activationContinuation = 0;
    const installer = new ModuleInstaller({
      storage,
      host: changedHost,
      validate,
      verifier: {
        verify: async (request) => {
          signatureCalls++;
          return verifier.verify(request);
        },
      },
      downloader: {
        download: async () => {
          downloads++;
          throw Error("unexpected download");
        },
      },
    });
    const namespace = moduleNamespace(manifest.moduleId),
      before = await storage.readPointer(namespace);
    await assert.rejects(
      installer
        .install({ manifest, signature }, "https://example.invalid/", {
          signal: new AbortController().signal,
        })
        .then(() => {
          activationContinuation++;
        }),
      /Host runtimeId mismatch/,
    );
    assert.equal(downloads, 0);
    assert.equal(signatureCalls, 0);
    assert.equal(activationContinuation, 0);
    assert.deepEqual(await storage.readPointer(namespace), before);
  }
  fs.writeFileSync(policy, original);
});
test("changed, missing or extra output bytes and mutated receipt reject", (t) => {
  for (const change of ["changed", "missing", "extra", "receipt"]) {
    const root = fixture(t);
    success(root, "build-modules");
    success(root, "generate-module-manifests");
    const file = path.join(output(root), "receipt_probe.container.bundle");
    if (change === "changed") fs.appendFileSync(file, "changed");
    else if (change === "missing") fs.unlinkSync(file);
    else if (change === "extra")
      fs.writeFileSync(path.join(output(root), "unbuilt.js"), "extra");
    else {
      const r = JSON.parse(fs.readFileSync(receipt(root)));
      r.buildId = "wrong";
      fs.writeFileSync(receipt(root), JSON.stringify(r));
    }
    for (const tool of ["generate-module-manifests", "check-module-manifests"])
      assert.notEqual(run(root, tool).status, 0, change);
  }
});
test("failed, signalled, changing-input or missing-output child CLI cannot retain an old success receipt", (t) => {
  for (const mode of [
    "failure",
    "signal",
    "source-change",
    "descriptor-change",
    "config-change",
    "missing-output",
  ]) {
    const root = fixture(t);
    success(root, "build-modules");
    fs.writeFileSync(path.join(root, "child-mode"), mode);
    const r = run(root, "build-modules");
    assert.notEqual(r.status, 0, mode);
    assert.equal(fs.existsSync(receipt(root)), false, mode);
    assert.equal(
      fs.existsSync(
        path.join(path.dirname(receipt(root)), ".receipt_probe.building"),
      ),
      false,
    );
  }
});
test("SIGKILL of actual CLI leaves no receipt and does not auto-adopt its stale exclusive lock", async (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  fs.unlinkSync(path.join(root, "child-started"));
  fs.writeFileSync(path.join(root, "child-mode"), "sleep");
  const child = spawn(
    process.execPath,
    [
      path.join(root, "packages/tooling/build-modules.mjs"),
      "--module",
      "receipt_probe",
      "--platform",
      "android",
    ],
    { detached: true, stdio: "ignore" },
  );
  const closed = new Promise((resolve) =>
    child.once("exit", (code, signal) => resolve({ code, signal })),
  );
  t.after(() => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  });
  const until = performance.now() + 5000;
  while (
    !fs.existsSync(path.join(root, "child-started")) &&
    performance.now() < until
  )
    await new Promise((r) => setTimeout(r, 10));
  assert.ok(fs.existsSync(path.join(root, "child-started")));
  process.kill(-child.pid, "SIGKILL");
  assert.equal((await closed).signal, "SIGKILL");
  assert.equal(fs.existsSync(receipt(root)), false);
  const lock = path.join(
    path.dirname(receipt(root)),
    ".receipt_probe.building",
  );
  assert.ok(fs.statSync(lock).isDirectory());
  const r = run(root, "build-modules");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /already running or interrupted/);
  assert.ok(fs.statSync(lock).isDirectory());
  assert.equal(fs.existsSync(receipt(root)), false);
});
test("missing real native-generated input blocks before child CLI execution", (t) => {
  const root = fixture(t);
  fs.rmSync(path.join(root, "apps/mobile/android/app/build/generated"), {
    recursive: true,
  });
  const r = run(root, "build-modules");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Missing generated\/source inputs/);
  assert.equal(fs.existsSync(path.join(root, "child-started")), false);
  assert.equal(fs.existsSync(receipt(root)), false);
});
test("symlink output, receipt, module child and artifact ancestor refuse without modifying outside bytes", (t) => {
  for (const kind of ["output", "receipt", "module", "ancestor"]) {
    const root = fixture(t);
    success(root, "build-modules");
    const outside = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), "foundation-receipt-outside-"),
    );
    t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
    fs.writeFileSync(path.join(outside, "sentinel"), "unchanged");
    if (kind === "output") {
      fs.rmSync(output(root), { recursive: true });
      fs.symlinkSync(outside, output(root));
    }
    if (kind === "receipt") {
      fs.unlinkSync(receipt(root));
      fs.symlinkSync(path.join(outside, "sentinel"), receipt(root));
    }
    if (kind === "module")
      fs.symlinkSync(
        path.join(outside, "sentinel"),
        path.join(root, "modules/receipt_probe/outside.ts"),
      );
    if (kind === "ancestor") {
      fs.renameSync(
        path.join(root, "artifacts"),
        path.join(root, "old-artifacts"),
      );
      fs.symlinkSync(outside, path.join(root, "artifacts"));
    }
    assert.notEqual(run(root, "build-modules").status, 0, kind);
    assert.equal(
      fs.readFileSync(path.join(outside, "sentinel"), "utf8"),
      "unchanged",
    );
    assert.deepEqual(fs.readdirSync(outside), ["sentinel"]);
  }
});
test("existing lock failure never removes another invocation receipt or lock", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  const before = fs.readFileSync(receipt(root)),
    lock = path.join(path.dirname(receipt(root)), ".receipt_probe.building");
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "sentinel"), "owner");
  assert.notEqual(run(root, "build-modules").status, 0);
  assert.deepEqual(fs.readFileSync(receipt(root)), before);
  assert.equal(fs.readFileSync(path.join(lock, "sentinel"), "utf8"), "owner");
});
test("manifest metadata/buildId tampering cannot bypass the existing host or provenance gates", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  const file = path.join(output(root), "foundation-manifest.json"),
    original = fs.readFileSync(file);
  for (const patch of [
    { moduleVersion: "0.2.0" },
    { routes: ["Wrong"] },
    { buildId: "other" },
  ]) {
    fs.writeFileSync(
      file,
      JSON.stringify({ ...JSON.parse(original), ...patch }),
    );
    assert.notEqual(run(root, "check-module-manifests").status, 0);
  }
  changeDescriptor(root, { dependencies: { another_module: "0.1.0" } });
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  assert.match(
    run(root, "check-module-manifests").stderr,
    /Missing or incompatible module dependency/,
  );
});
test("receipt key is scoped to actual platform and module identity", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  assert.throws(
    () => verifyModuleBuildReceipt(root, "receipt_probe", "ios"),
    /receipt missing/,
  );
  for (const id of ["../outside", "bad/id", "bad-id"])
    assert.throws(() => moduleBuildReceiptPath(root, id, "android"));
  assert.throws(
    () => captureModuleBuildInputs(root, "receipt_probe", "harmony"),
    /unsupported/,
  );
});

test("runtime baseline publication rejects symlink/FIFO/directory targets without touching external bytes", (t) => {
  for (const kind of ["symlink", "fifo", "directory"]) {
    const root = fixture(t);
    success(root, "build-modules");
    const file = path.join(root, "artifacts/runtime/android.json"),
      outside = path.join(root, "outside-runtime.json");
    fs.writeFileSync(outside, "external unchanged");
    if (kind === "symlink") fs.symlinkSync(outside, file);
    else if (kind === "fifo")
      assert.equal(spawnSync("mkfifo", [file]).status, 0);
    else fs.mkdirSync(file);
    const r = run(root, "generate-module-manifests");
    assert.notEqual(r.status, 0, kind);
    assert.equal(fs.readFileSync(outside, "utf8"), "external unchanged");
    assert.equal(
      fs.existsSync(path.join(output(root), "foundation-manifest.json")),
      false,
    );
    if (kind === "symlink") assert.ok(fs.lstatSync(file).isSymbolicLink());
    else if (kind === "fifo") assert.ok(fs.lstatSync(file).isFIFO());
    else assert.ok(fs.lstatSync(file).isDirectory());
    assert.equal(
      fs
        .readdirSync(path.dirname(file))
        .some((name) => /^\.android\..+\.tmp$/.test(name)),
      false,
    );
  }
});
test("runtime baseline publication atomically replaces a regular file and leaves no temporary", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  const file = path.join(root, "artifacts/runtime/android.json");
  fs.writeFileSync(file, "old baseline");
  const before = fs.statSync(file);
  success(root, "generate-module-manifests");
  const after = fs.statSync(file),
    value = JSON.parse(fs.readFileSync(file));
  assert.notEqual(after.ino, before.ino);
  assert.equal(value.scope, "build-inputs");
  assert.equal(value.platform, "android");
  success(root, "check-module-manifests");
  assert.equal(
    fs
      .readdirSync(path.dirname(file))
      .some((name) => /^\.android\..+\.tmp$/.test(name)),
    false,
  );
});

test("actual CLI baseline rename failure preserves the previous regular file and removes only its own temporary", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  const file = path.join(root, "artifacts/runtime/android.json"),
    old = Buffer.from("previous baseline bytes");
  fs.writeFileSync(file, old);
  const previousReceipt = fs.readFileSync(receipt(root)),
    hook = path.join(root, "rename-failure.cjs");
  // Explicit filesystem fault seam, using the real publication implementation and actual temporary files.
  fs.writeFileSync(
    hook,
    `const fs=require('node:fs'),{syncBuiltinESMExports}=require('node:module');const rename=fs.renameSync;fs.renameSync=(from,to)=>{if(to.endsWith('/artifacts/runtime/android.json')){const error=Error('injected baseline rename failure');error.code='EIO';throw error;}return rename(from,to);};syncBuiltinESMExports();`,
  );
  const r = spawnSync(
    process.execPath,
    [
      "--require",
      hook,
      path.join(root, "packages/tooling/generate-module-manifests.mjs"),
      "--module",
      "receipt_probe",
      "--platform",
      "android",
    ],
    { encoding: "utf8" },
  );
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /injected baseline rename failure/);
  assert.deepEqual(fs.readFileSync(file), old);
  assert.deepEqual(fs.readFileSync(receipt(root)), previousReceipt);
  assert.equal(
    fs.existsSync(path.join(output(root), "foundation-manifest.json")),
    false,
  );
  assert.equal(
    fs
      .readdirSync(path.dirname(file))
      .some((name) => /^\.android\..+\.tmp$/.test(name)),
    false,
  );
});

test("explicit registry bytes and shared declaration policy are build inputs; old receipt cannot relabel after registry changes", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  const file = path.join(root, "apps/mobile/host-modules.json"),
    prior = fs.readFileSync(file),
    previous = fs.readFileSync(receipt(root));
  createModule({ root, moduleId: "catalog_final" });
  const declarations = JSON.parse(prior);
  declarations.modules.catalog_final = {
    runtimeIdentity: "catalog_final:v1",
    expose: "./App",
    entryRoute: "App",
    usages: ["release"],
  };
  fs.writeFileSync(file, JSON.stringify(declarations));
  for (const tool of ["generate-module-manifests", "check-module-manifests"])
    assert.notEqual(run(root, tool).status, 0);
  assert.deepEqual(fs.readFileSync(receipt(root)), previous);
  fs.writeFileSync(file, prior);
  success(root, "check-module-manifests");
  fs.appendFileSync(
    path.join(
      root,
      "packages/foundation-module-runtime/src/host-declarations.ts",
    ),
    "\n// actual policy input changed",
  );
  assert.notEqual(run(root, "generate-module-manifests").status, 0);
  assert.notEqual(run(root, "check-module-manifests").status, 0);
  assert.deepEqual(fs.readFileSync(receipt(root)), previous);
});

test("compiled acceptance config/entry/policy/reader/resolver and consumer bytes invalidate old provenance without relabelling", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  for (const rel of [
    "apps/mobile/module-host-acceptance.json",
    "apps/mobile/index.module-acceptance.js",
    "packages/tooling/host-acceptance.mjs",
    "packages/tooling/compile-host-acceptance.mjs",
    "packages/foundation-module-runtime/src/host-acceptance.ts",
    "apps/mobile/src/foundation/host-acceptance.ts",
    "apps/mobile/src/foundation/ModuleAcceptanceRoot.tsx",
    "apps/mobile/src/foundation/BootHost.tsx",
    "apps/mobile/src/foundation/ReleaseHost.tsx",
    "apps/mobile/src/foundation/host-control-services.ts",
    "apps/mobile/src/foundation/host-configuration.ts",
    "apps/mobile/src/foundation/HostContext.tsx",
  ]) {
    const file = path.join(root, rel),
      before = fs.readFileSync(file);
    fs.appendFileSync(
      file,
      rel.endsWith(".json") ? "\n" : "\n// input drift\n",
    );
    assert.notEqual(run(root, "generate-module-manifests").status, 0, rel);
    assert.notEqual(run(root, "check-module-manifests").status, 0, rel);
    fs.writeFileSync(file, before);
    success(root, "check-module-manifests");
  }
});

// Actual child process and persisted receipt, not a hand-written hash comparison.
test("compiled Config and Upgrade package bytes invalidate persisted receipts without relabelling outputs", (t) => {
  const root = fixture(t);
  success(root, "build-modules");
  success(root, "generate-module-manifests");
  const prior = fs.readFileSync(receipt(root));
  for (const rel of [
    "packages/foundation-config/package.json",
    "packages/foundation-config/dist/schema.js",
    "packages/foundation-config/dist/native-storage.js",
    "packages/foundation-app-upgrade/package.json",
    "packages/foundation-app-upgrade/dist/index.js",
    "packages/foundation-app-upgrade/dist/native.js",
    "packages/foundation-session/package.json",
    "packages/foundation-session/dist/index.js",
    "packages/foundation-session/dist/restoration.js",
    "packages/foundation-session/dist/fenced-v2.js",
    "packages/foundation-session/dist/storage-cleanup.js",
    "packages/foundation-session/dist/image-cleanup.js",
    "packages/foundation-storage/package.json",
    "packages/foundation-storage/dist/index.js",
    "packages/foundation-storage/dist/canonical.js",
    "packages/foundation-boot/package.json",
    "packages/foundation-boot/dist/index.js",
    "packages/foundation-release-contracts/package.json",
    "packages/foundation-release-contracts/dist/index.js",
    "packages/foundation-release-contracts/dist/validation.js",
  ]) {
    const file = path.join(root, rel),
      before = fs.readFileSync(file);
    fs.appendFileSync(
      file,
      rel.endsWith(".json")
        ? "\n"
        : "\n// actual compiled policy package input changed\n",
    );
    assert.throws(
      () => verifyModuleBuildReceipt(root, "receipt_probe", "android"),
      /receipt does not match/,
      rel,
    );
    assert.notEqual(run(root, "generate-module-manifests").status, 0, rel);
    assert.deepEqual(
      fs.readFileSync(receipt(root)),
      prior,
      "old receipt remains unchanged: " + rel,
    );
    fs.writeFileSync(file, before);
    success(root, "check-module-manifests");
  }
});

test("runtime wrapper extraction, iOS shared identity and Android variant adapters invalidate persisted receipts", (t) => {
  const root = fixture(t);
  for (const [platform, relative] of [
    ["android", "apps/mobile/src/foundation/BootHostRuntime.tsx"],
    ["android", "apps/mobile/src/foundation/host-session-identity.ts"],
    [
      "android",
      "apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationInternalDebugAdapter.kt",
    ],
    [
      "android",
      "apps/mobile/android/app/src/production/java/com/boilerplate/FoundationInternalDebugAdapter.kt",
    ],
    ["ios", "apps/mobile/ios/Boilerplate/FoundationDebugIdentityMethods.inc"],
    [
      "android",
      "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/BootHostConfiguration.kt",
    ],
    [
      "android",
      "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootLedger.kt",
    ],
    [
      "android",
      "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootPackage.kt",
    ],
    ["android", "packages/foundation-native-boot/android/build.gradle"],
    ["android", "packages/foundation-native-boot/package.json"],
    [
      "android",
      "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
    ],
    ["ios", "packages/foundation-native-boot/ios/FoundationBoot.mm"],
    [
      "ios",
      "packages/foundation-native-boot/ios/FoundationBootConfiguration.h",
    ],
    ["ios", "packages/foundation-native-boot/FoundationNativeBoot.podspec"],
    ["ios", "packages/foundation-native-boot/package.json"],
    ["ios", "apps/mobile/ios/Boilerplate/FoundationBootHostAdapter.m"],
  ]) {
    let result = run(root, "build-modules", [], platform);
    assert.equal(result.status, 0, result.stderr);
    const previous = verifyModuleBuildReceipt(
      root,
      "receipt_probe",
      platform,
    ).receipt;
    fs.appendFileSync(
      path.join(root, relative),
      "\n// changed implementation after receipt publication\n",
    );
    assert.throws(
      () => verifyModuleBuildReceipt(root, "receipt_probe", platform),
      /receipt does not match/,
    );
    const nextInputs = captureModuleBuildInputs(
      root,
      "receipt_probe",
      platform,
    );
    assert.notEqual(
      nextInputs.baseline.runtimeId,
      previous.inputs.runtime.runtimeId,
    );
    result = run(root, "build-modules", [], platform);
    assert.equal(result.status, 0, result.stderr);
    const next = verifyModuleBuildReceipt(
      root,
      "receipt_probe",
      platform,
    ).receipt;
    assert.notEqual(next.buildId, previous.buildId);
    assert.deepEqual(next.outputs, previous.outputs);
    assert.equal(next.inputs.runtime.profile, "module-acceptance");
    assert.equal(next.inputs.runtime.deviceGate, false);
  }
});
