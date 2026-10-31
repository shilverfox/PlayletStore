import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign, verify } from "node:crypto";
import {
  canonicalJson,
  createArtifactManifest,
} from "@foundation/module-contracts";
import {
  prepareQualificationIssuer,
  loadQualificationIssuer,
  readQualificationArtifact,
  signQualificationArtifact,
  qualificationModuleSelection,
  readQualificationNativeResources,
} from "./issuer.mjs";
import { prepareRuntimeRun, loadRuntimeRun, readEntryFixture } from "./run.mjs";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function fixture(t) {
  // Synthetic host files/keypair only. No App, native authority, real APK,
  // actual compiled policy or existing user's private issuer is touched.
  const temporary = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "foundation-issuer-unit-")),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "workspace"),
    directory = path.join(root, "scope"),
    privateDirectory = path.join(temporary, "private-issuer"),
    policy = path.join(directory, "policy");
  fs.mkdirSync(policy, { recursive: true, mode: 0o700 });
  const put = (name, value) =>
    fs.writeFileSync(path.join(policy, name), JSON.stringify(value) + "\n");
  put("native-host-manifest.json", { artifactPublicKeys: {} });
  put("host-modules.json", {
    modules: {
      demo_a: { runtimeIdentity: "demo_a:v1" },
      demo_b: { runtimeIdentity: "demo_b:v1" },
    },
  });
  put("module-host-acceptance.json", { enabled: false });
  put("installationFixture.json", {
    android: { publicKey: "old-public-input", host: {} },
  });
  put("configFixture.json", { enabled: true, publicKeys: {} });
  put("upgradeFixture.json", { enabled: false });
  fs.writeFileSync(
    path.join(directory, "pinned-policy.json"),
    JSON.stringify({ android: { appId: "synthetic.unit.only" } }),
  );
  const options = { root, directory, privateDirectory, platform: "android" };
  return { options, policy, directory, privateDirectory };
}
function policyHashes(f) {
  return Object.fromEntries(
    fs
      .readdirSync(f.policy)
      .sort()
      .map((name) => [name, hash(fs.readFileSync(path.join(f.policy, name)))]),
  );
}
function signedSnapshot(f, moduleId = "demo_a") {
  const binding = prepareQualificationIssuer(f.options),
    moduleBase = binding.snapshotNamespace
      ? path.join(
          f.privateDirectory,
          "snapshots",
          binding.snapshotNamespace.id +
            "-" +
            hash(binding.snapshotNamespace.scope),
        )
      : f.privateDirectory,
    moduleRoot = path.join(
      moduleBase,
      moduleId === "demo_a" ? "compiled-module" : `compiled-module-${moduleId}`,
    );
  fs.mkdirSync(moduleBase, { recursive: true, mode: 0o700 });
  fs.mkdirSync(moduleRoot, { mode: 0o700 });
  fs.writeFileSync(
    path.join(moduleRoot, `${moduleId}.container.bundle`),
    "synthetic container; not executed\n",
  );
  fs.writeFileSync(
    path.join(moduleRoot, "App.chunk.bundle"),
    "synthetic expose; not executed\n",
  );
  fs.writeFileSync(
    path.join(moduleRoot, "mf-manifest.json"),
    JSON.stringify({
      name: moduleId,
      metaData: { remoteEntry: { name: `${moduleId}.container.bundle` } },
      exposes: [{ assets: { js: { sync: ["App.chunk.bundle"] } } }],
    }),
  );
  const descriptor = {
    schemaVersion: 1,
    platform: "android",
    engineId: "hermes-synthetic-unit",
    bundleFormat: "repack-federation-js",
    runtimeId: "android:sha256:" + "1".repeat(64),
    basePackageFingerprint: "2".repeat(64),
    profile: "module-acceptance",
    runtimeScope: "build-inputs",
  };
  const manifest = createArtifactManifest(moduleRoot, {
    moduleId,
    moduleVersion: "0.1.0",
    buildId: "synthetic-unit-build",
    platform: "android",
    engineId: descriptor.engineId,
    bundleFormat: descriptor.bundleFormat,
    runtimeId: descriptor.runtimeId,
    runtimeScope: descriptor.runtimeScope,
    basePackageFingerprint: descriptor.basePackageFingerprint,
    sdkVersionRange: "*",
    sdkCapabilities: [],
    routes: ["App"],
    dependencies: {},
    entry: `${moduleId}.container.bundle`,
    federationManifest: "mf-manifest.json",
  });
  const privateKey = createPrivateKey(
    fs.readFileSync(path.join(f.privateDirectory, "artifact-signing-key.pem")),
  );
  const envelope = {
    manifest,
    signature: {
      algorithm: "ecdsa-p256-sha256",
      keyId: "diagnostic-only",
      value: sign(
        "sha256",
        Buffer.from(canonicalJson(manifest)),
        privateKey,
      ).toString("base64"),
    },
  };
  fs.writeFileSync(
    path.join(
      f.directory,
      moduleId === "demo_a"
        ? "signed-artifact.json"
        : `signed-artifact-${moduleId}.json`,
    ),
    JSON.stringify(envelope),
  );
  fs.writeFileSync(
    path.join(f.directory, "native-runtime-compatibility-final.json"),
    JSON.stringify(descriptor),
  );
  return { binding, manifest, descriptor, envelope };
}
test("prepare persists two independent private issuers and repeated prepare cannot rotate them", (t) => {
  const f = fixture(t),
    first = prepareQualificationIssuer(f.options),
    artifact = path.join(f.privateDirectory, "artifact-signing-key.pem"),
    config = path.join(f.privateDirectory, "config/signing-key.pem");
  const before = [
      hash(fs.readFileSync(artifact)),
      hash(fs.readFileSync(config)),
    ],
    policy = policyHashes(f);
  assert.notEqual(first.artifactPublicSpkiSHA256, first.configPublicSpkiSHA256);
  assert.equal(fs.statSync(f.privateDirectory).mode & 0o777, 0o700);
  assert.equal(fs.statSync(artifact).mode & 0o777, 0o600);
  assert.equal(fs.statSync(config).mode & 0o777, 0o600);
  assert.deepEqual(prepareQualificationIssuer(f.options), first);
  assert.deepEqual(
    [hash(fs.readFileSync(artifact)), hash(fs.readFileSync(config))],
    before,
  );
  assert.deepEqual(policyHashes(f), policy);
});
test("fresh serving-input processes retain issuer and never rewrite compiled public policy", (t) => {
  const f = fixture(t),
    { binding } = signedSnapshot(f),
    before = policyHashes(f);
  const source = `import {readQualificationArtifact} from ${JSON.stringify(new URL("./issuer.mjs", import.meta.url).href)}; const result=readQualificationArtifact(${JSON.stringify(f.options)}); console.log(JSON.stringify({key:result.binding.artifactPublicSpkiSHA256,artifact:result.manifest.artifactId}));`;
  const read = () =>
    JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", source], {
        encoding: "utf8",
      }),
    );
  const first = read(),
    second = read();
  assert.deepEqual(first, second);
  assert.equal(first.key, binding.artifactPublicSpkiSHA256);
  assert.deepEqual(policyHashes(f), before);
});
test("serving refuses a changed descriptor and mismatched artifact bytes without repairing policy", (t) => {
  const f = fixture(t),
    { descriptor } = signedSnapshot(f),
    before = policyHashes(f),
    file = path.join(f.directory, "native-runtime-compatibility-final.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...descriptor,
      runtimeId: "android:sha256:" + "3".repeat(64),
    }),
  );
  assert.throws(() => readQualificationArtifact(f.options), /mismatch/);
  fs.writeFileSync(file, JSON.stringify(descriptor));
  fs.appendFileSync(
    path.join(f.privateDirectory, "compiled-module/App.chunk.bundle"),
    "tamper",
  );
  assert.throws(() => readQualificationArtifact(f.options), /mismatch/);
  assert.deepEqual(policyHashes(f), before);
});
test("missing keys, broad permissions and policy drift never generate replacement authority", (t) => {
  const f = fixture(t);
  prepareQualificationIssuer(f.options);
  const file = path.join(f.privateDirectory, "artifact-signing-key.pem"),
    keyHash = hash(fs.readFileSync(file));
  fs.chmodSync(file, 0o644);
  assert.throws(() => loadQualificationIssuer(f.options), /mismatch/);
  fs.chmodSync(file, 0o600);
  fs.appendFileSync(path.join(f.policy, "host-modules.json"), " ");
  assert.throws(() => prepareQualificationIssuer(f.options), /mismatch/);
  assert.equal(hash(fs.readFileSync(file)), keyHash);
  fs.unlinkSync(file);
  assert.throws(() => loadQualificationIssuer(f.options));
  assert.equal(fs.existsSync(file), false);
});
test("sign reads actual ZIP descriptor bytes and rejects malformed scope before module IO", (t) => {
  const f = fixture(t);
  prepareQualificationIssuer(f.options);
  const input = path.join(f.directory, "zip-input");
  fs.mkdirSync(path.join(input, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(input, "assets/native-runtime-compatibility.json"),
    JSON.stringify({
      schemaVersion: 1,
      platform: "android",
      engineId: "unit",
      bundleFormat: "repack-federation-js",
      runtimeId: "android:sha256:" + "1".repeat(64),
      basePackageFingerprint: "2".repeat(64),
      profile: "production",
      runtimeScope: "build-inputs",
    }),
  );
  const zip = path.join(f.directory, "synthetic-not-installable.apk");
  execFileSync(
    "/usr/bin/zip",
    ["-q", zip, "assets/native-runtime-compatibility.json"],
    { cwd: input },
  );
  assert.throws(() => signQualificationArtifact(f.options, zip), /mismatch/);
  assert.equal(
    fs.existsSync(path.join(f.directory, "signed-artifact.json")),
    false,
  );
});

test("prepared native key map independently verifies each A/B envelope and both reload without cross-module substitution", (t) => {
  const f = fixture(t),
    a = signedSnapshot(f),
    b = signedSnapshot(f, "demo_b"),
    before = policyHashes(f);
  const host = JSON.parse(
    fs.readFileSync(path.join(f.policy, "native-host-manifest.json")),
  );
  const installation = JSON.parse(
    fs.readFileSync(path.join(f.policy, "installationFixture.json")),
  );
  assert.equal(
    host.artifactPublicKeys["diagnostic-only"],
    installation.android.publicKey,
  );
  for (const result of [a, b])
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonicalJson(result.envelope.manifest)),
        {
          key: Buffer.from(
            host.artifactPublicKeys["diagnostic-only"],
            "base64",
          ),
          type: "spki",
          format: "der",
        },
        Buffer.from(result.envelope.signature.value, "base64"),
      ),
      true,
    );
  assert.notEqual(a.manifest.artifactId, b.manifest.artifactId);
  assert.equal(
    readQualificationArtifact(f.options).manifest.moduleId,
    "demo_a",
  );
  assert.equal(
    readQualificationArtifact(f.options, "demo_b").manifest.moduleId,
    "demo_b",
  );
  assert.deepEqual(policyHashes(f), before);
  fs.copyFileSync(
    path.join(f.directory, "signed-artifact-demo_b.json"),
    path.join(f.directory, "signed-artifact.json"),
  );
  assert.throws(() => readQualificationArtifact(f.options), /mismatch/);
  assert.equal(
    readQualificationArtifact(f.options, "demo_b").manifest.artifactId,
    b.manifest.artifactId,
  );
});

test("prepare rejects conflicting compiled native key without changing any public policy", (t) => {
  const first = fixture(t),
    firstBinding = prepareQualificationIssuer(first.options);
  const key = JSON.parse(
    fs.readFileSync(path.join(first.policy, "native-host-manifest.json")),
  ).artifactPublicKeys["diagnostic-only"];
  assert.equal(
    hash(Buffer.from(key, "base64")),
    firstBinding.artifactPublicSpkiSHA256,
  );
  const second = fixture(t);
  fs.writeFileSync(
    path.join(second.policy, "native-host-manifest.json"),
    JSON.stringify({ artifactPublicKeys: { "diagnostic-only": key } }),
  );
  const before = policyHashes(second);
  assert.throws(
    () => prepareQualificationIssuer(second.options),
    /conflicting compiled artifact key/,
  );
  assert.deepEqual(policyHashes(second), before);
  assert.equal(
    fs.existsSync(path.join(second.directory, "prepared-issuer.json")),
    false,
  );
});

test("legacy preparation without an explicit compiled native key is rejected even with recomputed public snapshot", (t) => {
  const f = fixture(t);
  prepareQualificationIssuer(f.options);
  const host = path.join(f.policy, "native-host-manifest.json");
  fs.writeFileSync(host, JSON.stringify({ artifactPublicKeys: {} }));
  const file = path.join(f.directory, "prepared-issuer.json"),
    binding = JSON.parse(fs.readFileSync(file));
  binding.policy["native-host-manifest.json"] = hash(fs.readFileSync(host));
  fs.writeFileSync(file, JSON.stringify(binding));
  assert.throws(() => loadQualificationIssuer(f.options), /mismatch/);
  assert.equal(
    JSON.parse(fs.readFileSync(host)).artifactPublicKeys["diagnostic-only"],
    undefined,
  );
});

test("explicit module selection preserves default A and rejects duplicates, path forms and unknown declared modules", (t) => {
  assert.deepEqual(qualificationModuleSelection(), ["demo_a"]);
  assert.deepEqual(qualificationModuleSelection("demo_a,demo_b"), [
    "demo_a",
    "demo_b",
  ]);
  for (const value of [
    "",
    "demo_a,demo_a",
    "demo_a,../other",
    "demo_a,",
    "demo_a, demo_b",
  ])
    assert.throws(() => qualificationModuleSelection(value), /mismatch/);
  const f = fixture(t);
  signedSnapshot(f);
  assert.throws(
    () => readQualificationArtifact(f.options, "not_declared"),
    /mismatch/,
  );
});

test("sign never replaces either existing module snapshot, even when the caller asks to re-sign", (t) => {
  const f = fixture(t);
  signedSnapshot(f);
  signedSnapshot(f, "demo_b");
  const envelopeFiles = ["signed-artifact.json", "signed-artifact-demo_b.json"];
  const before = envelopeFiles.map((file) =>
    hash(fs.readFileSync(path.join(f.directory, file))),
  );
  for (const id of ["demo_a", "demo_b"])
    assert.throws(
      () =>
        signQualificationArtifact(
          f.options,
          "/no-apk-is-read-for-an-existing-snapshot.apk",
          id,
        ),
      /snapshot already exists/,
    );
  assert.deepEqual(
    envelopeFiles.map((file) =>
      hash(fs.readFileSync(path.join(f.directory, file))),
    ),
    before,
  );
});

test("iOS issuer reads exact compiled app resources and binds their bytes without claiming a full app digest", (t) => {
  const f = fixture(t),
    app = path.join(f.directory, "Synthetic.app");
  fs.mkdirSync(app);
  for (const name of [
    ...Object.keys(policyHashes(f)),
    "native-runtime-compatibility.json",
  ])
    fs.writeFileSync(
      path.join(app, name),
      name === "native-runtime-compatibility.json"
        ? '{"platform":"ios"}\n'
        : fs.readFileSync(path.join(f.policy, name)),
    );
  const first = readQualificationNativeResources("ios", app);
  assert.equal(Object.keys(first.resources).length, 7);
  assert.deepEqual(
    first.resources["native-runtime-compatibility.json"],
    Buffer.from('{"platform":"ios"}\n'),
  );
  assert.match(first.identity.iosResourceSHA256, /^[a-f0-9]{64}$/);
  assert.equal(first.identity.apkSHA256, undefined);
  fs.appendFileSync(path.join(app, "host-modules.json"), " ");
  assert.notEqual(
    readQualificationNativeResources("ios", app).identity.iosResourceSHA256,
    first.identity.iosResourceSHA256,
  );
  fs.symlinkSync(app, path.join(f.directory, "Linked.app"));
  assert.throws(
    () =>
      readQualificationNativeResources(
        "ios",
        path.join(f.directory, "Linked.app"),
      ),
    /mismatch/,
  );
  fs.unlinkSync(path.join(app, "host-modules.json"));
  fs.symlinkSync(
    path.join(f.policy, "host-modules.json"),
    path.join(app, "host-modules.json"),
  );
  assert.throws(() => readQualificationNativeResources("ios", app), /mismatch/);
});

test("iOS sign checks compiled policy before any module receipt or snapshot is created", (t) => {
  const f = fixture(t);
  f.options.platform = "ios";
  const install = JSON.parse(
    fs.readFileSync(path.join(f.policy, "installationFixture.json")),
  );
  install.ios = { publicKey: "old-public-input", host: {} };
  fs.writeFileSync(
    path.join(f.policy, "installationFixture.json"),
    JSON.stringify(install),
  );
  fs.writeFileSync(
    path.join(f.directory, "pinned-policy.json"),
    JSON.stringify({ ios: { appId: "synthetic.unit.only" } }),
  );
  prepareQualificationIssuer(f.options);
  const app = path.join(f.directory, "Synthetic.app");
  fs.mkdirSync(app);
  for (const name of Object.keys(policyHashes(f)))
    fs.copyFileSync(path.join(f.policy, name), path.join(app, name));
  fs.writeFileSync(
    path.join(app, "native-runtime-compatibility.json"),
    JSON.stringify({
      schemaVersion: 1,
      platform: "ios",
      engineId: "unit",
      bundleFormat: "repack-federation-js",
      runtimeId: "ios:sha256:" + "1".repeat(64),
      basePackageFingerprint: "2".repeat(64),
      profile: "module-acceptance",
      runtimeScope: "build-inputs",
    }),
  );
  assert.throws(
    () => signQualificationArtifact(f.options, app),
    /receipt|ENOENT/,
  );
  fs.appendFileSync(path.join(app, "installationFixture.json"), " ");
  assert.throws(() => signQualificationArtifact(f.options, app), /mismatch/);
  assert.equal(
    fs.existsSync(path.join(f.directory, "signed-artifact.json")),
    false,
  );
  assert.equal(
    fs.existsSync(path.join(f.privateDirectory, "compiled-module")),
    false,
  );
});

function nextScope(f, name) {
  const directory = path.join(f.options.root, name),
    policy = path.join(directory, "policy");
  fs.mkdirSync(policy, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(f.policy))
    fs.copyFileSync(path.join(f.policy, name), path.join(policy, name));
  fs.copyFileSync(
    path.join(f.directory, "pinned-policy.json"),
    path.join(directory, "pinned-policy.json"),
  );
  return {
    ...f,
    directory,
    policy,
    options: { ...f.options, directory, snapshotNamespace: name },
  };
}
test("later binary namespace reuses existing issuer while preserving legacy snapshots and binds platform/scope/appId", (t) => {
  const f = fixture(t);
  const old = signedSnapshot(f);
  const oldBytes = fs.readFileSync(
    path.join(f.privateDirectory, "compiled-module/demo_a.container.bundle"),
  );
  const next = nextScope(f, "android-r9"),
    binding = prepareQualificationIssuer(next.options);
  assert.equal(
    binding.artifactPublicSpkiSHA256,
    old.binding.artifactPublicSpkiSHA256,
  );
  assert.deepEqual(binding.snapshotNamespace, {
    id: "android-r9",
    platform: "android",
    scope: "android-r9",
  });
  signedSnapshot(next);
  const read = readQualificationArtifact(next.options);
  assert.notEqual(
    read.moduleRoot,
    path.join(f.privateDirectory, "compiled-module"),
  );
  assert.deepEqual(
    fs.readFileSync(
      path.join(f.privateDirectory, "compiled-module/demo_a.container.bundle"),
    ),
    oldBytes,
  );
  assert.equal(
    readQualificationArtifact(f.options).manifest.artifactId,
    old.manifest.artifactId,
  );
  const pin = path.join(next.directory, "pinned-policy.json"),
    original = fs.readFileSync(pin);
  fs.writeFileSync(
    pin,
    JSON.stringify({ android: { appId: "different.synthetic" } }),
  );
  assert.throws(() => loadQualificationIssuer(next.options), /mismatch/);
  fs.writeFileSync(pin, original);
  assert.throws(
    () =>
      prepareQualificationIssuer({
        ...next.options,
        snapshotNamespace: "android-r10",
      }),
    /mismatch/,
  );
  const parent = path.dirname(read.moduleRoot);
  fs.chmodSync(parent, 0o755);
  assert.throws(() => readQualificationArtifact(next.options), /mismatch/);
  fs.chmodSync(parent, 0o700);
  const real = parent + "-owned";
  fs.renameSync(parent, real);
  fs.symlinkSync(real, parent);
  assert.throws(() => readQualificationArtifact(next.options), /mismatch/);
});
test("namespaced reuse refuses missing existing key and never rotates it", (t) => {
  const f = fixture(t);
  prepareQualificationIssuer(f.options);
  const next = nextScope(f, "android-r9");
  const key = path.join(f.privateDirectory, "artifact-signing-key.pem");
  fs.unlinkSync(key);
  assert.throws(() => prepareQualificationIssuer(next.options));
  assert.equal(fs.existsSync(key), false);
  assert.equal(
    fs.existsSync(path.join(next.directory, "prepared-issuer.json")),
    false,
  );
});
test("named service run preserves timing fixture and rejects disabled compiled control gate", (t) => {
  const f = fixture(t);
  signedSnapshot(f);
  signedSnapshot(f, "demo_b");
  const snapshots = new Map(
    ["demo_a", "demo_b"].map((id) => [
      id,
      readQualificationArtifact(f.options, id),
    ]),
  );
  const timing = path.join(f.directory, "qualification.json");
  fs.writeFileSync(
    timing,
    JSON.stringify({ timingOnly: true, runId: "old-timing" }),
  );
  const original = fs.readFileSync(timing);
  const config = path.join(f.policy, "configFixture.json"),
    enabled = fs.readFileSync(config);
  fs.writeFileSync(config, JSON.stringify({ enabled: false }));
  assert.throws(
    () =>
      prepareRuntimeRun(
        f.directory,
        "android",
        "qr-ab-r1",
        ["demo_a", "demo_b"],
        snapshots,
      ),
    /Compiled configuration gate disabled/,
  );
  assert.equal(fs.existsSync(path.join(f.directory, "runs")), false);
  fs.writeFileSync(config, enabled);
  const run = prepareRuntimeRun(
    f.directory,
    "android",
    "qr-ab-r1",
    ["demo_a", "demo_b"],
    snapshots,
  );
  assert.equal(run.fixture, "runs/qr-ab-r1/entry.json");
  assert.deepEqual(
    prepareRuntimeRun(
      f.directory,
      "android",
      "qr-ab-r1",
      ["demo_a", "demo_b"],
      snapshots,
    ),
    run,
  );
  assert.deepEqual(
    loadRuntimeRun(
      f.directory,
      "android",
      "qr-ab-r1",
      ["demo_a", "demo_b"],
      snapshots,
    ).value.moduleIds,
    ["demo_a", "demo_b"],
  );
  assert.equal(
    readEntryFixture(f.directory, run.fixture).controlPlane,
    "signed-config",
  );
  assert.throws(
    () =>
      loadRuntimeRun(f.directory, "android", "qr-ab-r1", ["demo_a"], snapshots),
    /differs/,
  );
  assert.throws(
    () => readEntryFixture(f.directory, "../qualification.json"),
    /Explicit/,
  );
  assert.deepEqual(fs.readFileSync(timing), original);
});

test("explicit private observer opt-in preserves normal immutable runs and rejects false/unknown options", (t) => {
  const f = fixture(t);
  signedSnapshot(f);
  const snapshots = new Map([["demo_a", readQualificationArtifact(f.options)]]);
  const original = prepareRuntimeRun(
    f.directory,
    "android",
    "normal-r1",
    ["demo_a"],
    snapshots,
  );
  const before = fs.readFileSync(path.join(original.directory, "entry.json"));
  assert.equal(Object.hasOwn(original.value, "debugFlowObserver"), false);
  const observed = prepareRuntimeRun(
    f.directory,
    "android",
    "observe-r2",
    ["demo_a"],
    snapshots,
    { debugFlowObserver: true },
  );
  assert.equal(observed.value.debugFlowObserver, true);
  assert.equal(
    readEntryFixture(f.directory, observed.fixture).debugFlowObserver,
    true,
  );
  assert.throws(
    () =>
      prepareRuntimeRun(
        f.directory,
        "android",
        "bad-r3",
        ["demo_a"],
        snapshots,
        { debugFlowObserver: false },
      ),
    /explicit private/,
  );
  assert.throws(
    () =>
      prepareRuntimeRun(
        f.directory,
        "android",
        "bad-r4",
        ["demo_a"],
        snapshots,
        { observer: true },
      ),
    /explicit private/,
  );
  assert.deepEqual(
    fs.readFileSync(path.join(original.directory, "entry.json")),
    before,
  );
  assert.equal(fs.existsSync(path.join(f.directory, "runs/bad-r3")), false);
  assert.equal(fs.existsSync(path.join(f.directory, "runs/bad-r4")), false);
});
