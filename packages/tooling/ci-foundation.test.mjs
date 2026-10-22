import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
import { captureFrozenIPA } from "./ci-ios-artifact.mjs";
import {
  assertScope,
  digestFile,
  regular,
  verifyEvidence,
  plan,
  run,
  executeReleaseTransport,
  sourceDigest,
} from "./ci-foundation.mjs";
const pair = generateKeyPairSync("ed25519");
const trust = {
  device: pair.publicKey.export({ type: "spki", format: "pem" }),
};
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-ci-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["log.txt", "screen.png"])
    fs.writeFileSync(path.join(dir, name), "real-evidence-fixture-" + name);
  const scope = {
      appId: "fixture",
      environment: "staging",
      channel: "internal",
      runId: "run-1",
    },
    expected = {
      ...scope,
      platform: "android",
      binaryAppId: "com.fixture",
      sourceDigest: "a".repeat(64),
      runtimeId: "android:sha256:" + "b".repeat(64),
      buildId: "native-1",
      archiveDigest: "c".repeat(64),
    };
  const payload = {
    schemaVersion: 1,
    ...expected,
    kind: "device",
    status: "passed",
    distribution: "release",
    deviceIdHash: "d".repeat(64),
    observedAt: 100000,
    checks: [
      "install",
      "cold-start",
      "native-bridge",
      "module-a",
      "module-b",
      "rollback",
      "logout-cleanup",
    ],
    modules: [
      { artifactId: "sha256:" + "e".repeat(64), buildId: "a-1" },
      { artifactId: "sha256:" + "f".repeat(64), buildId: "b-1" },
    ],
    files: ["log.txt", "screen.png"].map((f) => digestFile(dir, f)),
  };
  const envelope = (p) => ({
    payload: p,
    keyId: "device",
    signature: sign(
      null,
      Buffer.from(canonicalJson(p)),
      pair.privateKey,
    ).toString("base64"),
  });
  return { dir, scope, expected, payload, envelope };
}
test("signed fixture device protocol accepts exact scope and byte evidence", (t) => {
  const f = setup(t);
  assert.equal(
    verifyEvidence(f.envelope(f.payload), trust, f.expected, f.dir, 110000)
      .platform,
    "android",
  );
});
for (const [name, patch, pattern] of [
  ["simulator", { kind: "simulator" }, /physical-device/],
  ["unsigned HAP", { distribution: "unsigned" }, /physical-device/],
  [
    "wrong runtime",
    { runtimeId: "android:sha256:" + "0".repeat(64) },
    /runtimeId mismatch/,
  ],
  ["wrong build", { buildId: "another" }, /buildId mismatch/],
  ["wrong scope", { environment: "production" }, /environment mismatch/],
  ["stale", { observedAt: 0 }, /Stale/],
  ["missing checks", { checks: ["install"] }, /Incomplete/],
  ["missing modules", { modules: [] }, /Module exercise/],
])
  test("reject " + name, (t) => {
    const f = setup(t);
    assert.throws(
      () =>
        verifyEvidence(
          f.envelope({ ...f.payload, ...patch }),
          trust,
          f.expected,
          f.dir,
          name === "stale" ? 90000000 : 110000,
        ),
      pattern,
    );
  });
test("signature tamper and untrusted runner cannot satisfy gate", (t) => {
  const f = setup(t),
    e = f.envelope(f.payload);
  e.payload.deviceIdHash = "0".repeat(64);
  assert.throws(
    () => verifyEvidence(e, trust, f.expected, f.dir, 110000),
    /signature/,
  );
  assert.throws(
    () => verifyEvidence(f.envelope(f.payload), {}, f.expected, f.dir, 110000),
    /Untrusted/,
  );
});
test("changed runtime log rejects a still-valid signed attestation", (t) => {
  const f = setup(t),
    e = f.envelope(f.payload);
  fs.appendFileSync(path.join(f.dir, "log.txt"), "tamper");
  assert.throws(
    () => verifyEvidence(e, trust, f.expected, f.dir, 110000),
    /file mismatch/,
  );
});
test("archive paths deny traversal and symlinks", (t) => {
  const f = setup(t);
  assert.throws(() => regular(f.dir, "../escape"), /escapes/);
  fs.symlinkSync(path.join(f.dir, "log.txt"), path.join(f.dir, "linked"));
  assert.throws(() => regular(f.dir, "linked"), /Symlink/);
});
test("plan is executable without signing keys and clearly denies promotion", () => {
  const config = {
    scope: {
      appId: "app",
      environment: "staging",
      channel: "internal",
      runId: "run",
    },
    platforms: {},
  };
  assert.equal(plan(config).platforms.length, 3);
  assert.equal(
    plan(config).defaultPromotion,
    "denied-until-all-device-gates-pass",
  );
  assert.throws(
    () => assertScope({ ...config.scope, runId: "../../bad" }),
    /scope/,
  );
});
test("execution refuses output inside source checkout before invoking commands", async (t) => {
  const f = setup(t);
  await assert.rejects(
    run("gate", {
      scope: f.scope,
      outputDirectory: process.cwd() + "/artifacts/ci-test",
    }),
    /outside checkout/,
  );
});

// Protocol integration uses synthetic artifacts and a mocked HTTP transport.
// It proves request order/binding/CAS handling, never a device or release gate.
async function releaseFixture(t, withIPA = false) {
  const { createArtifactManifest, createRuntimeFingerprint, sha256 } =
    await import("../module-contracts/artifact-manifest.mjs");
  const { sourceDigest, lockFiles } = await import("./ci-foundation.mjs");
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-ci-release-protocol-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = path.join(dir, "checkout"),
    out = path.join(dir, "archive");
  fs.mkdirSync(base);
  fs.mkdirSync(out, { mode: 0o700 });
  for (const relative of [
    ...lockFiles,
    "apps/mobile/package.json",
    "apps/mobile/rspack.config.mjs",
    "apps/mobile/babel.config.js",
    "apps/harmony/package.json",
    "apps/harmony/metro.modules.config.js",
  ]) {
    fs.mkdirSync(path.dirname(path.join(base, relative)), { recursive: true });
    fs.writeFileSync(path.join(base, relative), "fixture");
  }
  const scope = {
    appId: "app",
    environment: "staging",
    channel: "internal",
    runId: "protocol-1",
  };
  const tokenFile = path.join(dir, "token");
  fs.writeFileSync(tokenFile, "test-not-a-real-token", { mode: 0o600 });
  const config = {
    scope,
    outputDirectory: out,
    archivePublicKeys: trust,
    devicePublicKeys: trust,
    release: {
      origin: "https://release.example.invalid/",
      tokenFile,
      expectedGeneration: 7,
      rolloutBps: 100,
      specFile: "release-spec.json",
      artifacts: [],
    },
  };
  if (withIPA) config.platforms = { ios: { binaryAppId: "com.fixture.ios" } };
  const native = {};
  const variants = {};
  for (const platform of ["android", "ios", "harmony"]) {
    const components = Object.fromEntries(
      [
        "rn",
        "engine",
        "nativeDependencies",
        "codegen",
        "sharedDependencies",
        "configuration",
      ].map((n) => [n, sha256(n)]),
    );
    const runtime = createRuntimeFingerprint(
      platform,
      "fixture-hermes",
      "metro-js",
      components,
    );
    const files = [];
    const modules = [];
    const artifacts = {};
    for (const moduleId of ["demo_a", "demo_b"]) {
      const rel = platform + "/" + moduleId,
        moddir = path.join(out, rel);
      fs.mkdirSync(moddir, { recursive: true });
      fs.writeFileSync(
        path.join(moddir, "entry.bundle"),
        "fixture " + platform + moduleId,
      );
      const manifest = createArtifactManifest(moddir, {
        moduleId,
        moduleVersion: "1.0.0",
        buildId: platform + "-" + moduleId,
        platform,
        engineId: runtime.engineId,
        bundleFormat: runtime.bundleFormat,
        runtimeId: runtime.runtimeId,
        runtimeScope: runtime.scope,
        basePackageFingerprint: sha256("base"),
        sdkVersionRange: "*",
        sdkCapabilities: [],
        routes: ["App"],
        entry: "entry.bundle",
        dependencies: {},
      });
      const envelopePath = rel + "/signed.json";
      fs.writeFileSync(
        path.join(out, envelopePath),
        JSON.stringify({ manifest, signature: { fixture: true } }),
      );
      const map = rel + "/entry.map";
      fs.writeFileSync(path.join(out, map), "fixture source map");
      config.release.artifacts.push({
        envelope: envelopePath,
        sourceMaps: [map],
      });
      modules.push({
        envelopePath,
        artifactId: manifest.artifactId,
        buildId: manifest.buildId,
      });
      artifacts[moduleId] = manifest.artifactId;
      for (const name of [envelopePath, rel + "/entry.bundle", map])
        files.push(digestFile(out, name));
    }
    native[platform] = {
      platform,
      binaryAppId: "com.fixture." + platform,
      runtimeId: runtime.runtimeId,
      buildId: platform + "-native",
      files,
      modules,
    };
    if (withIPA && platform === "ios") {
      // Only immutable-byte stage guards are tested here. This byte fixture is
      // deliberately not a valid signed IPA and cannot pass actual inspection.
      fs.writeFileSync(
        path.join(out, "ios", "artifact.ipa"),
        "synthetic-ipa-byte-binding-only",
      );
      files.push({ ...digestFile(out, "ios/artifact.ipa"), role: "binary" });
    }
    variants[platform] = {
      runtimeId: runtime.runtimeId,
      artifacts,
      host: { platform, runtimeId: runtime.runtimeId },
    };
  }
  fs.writeFileSync(
    path.join(out, "release-spec.json"),
    JSON.stringify({ schemaVersion: 1, buildSource: "fixture", variants }),
  );
  const source = sourceDigest(base),
    payload = {
      schemaVersion: 1,
      scope,
      sourceDigest: source,
      releaseSpec: digestFile(out, "release-spec.json"),
      platforms: native,
    },
    archive = {
      payload,
      keyId: "device",
      signature: sign(
        null,
        Buffer.from(canonicalJson(payload)),
        pair.privateKey,
      ).toString("base64"),
    };
  fs.writeFileSync(
    path.join(out, "archive-envelope.json"),
    JSON.stringify(archive),
  );
  const archiveDigest = sha256(canonicalJson(archive)),
    gates = {};
  for (const platform of ["android", "ios", "harmony"]) {
    const n = native[platform];
    const p = {
      schemaVersion: 1,
      ...scope,
      platform,
      binaryAppId: n.binaryAppId,
      kind: "device",
      status: "passed",
      distribution: "release",
      runtimeId: n.runtimeId,
      buildId: n.buildId,
      sourceDigest: source,
      archiveDigest,
      observedAt: Date.now(),
      deviceIdHash: "d".repeat(64),
      checks: [
        "install",
        "cold-start",
        "native-bridge",
        "module-a",
        "module-b",
        "rollback",
        "logout-cleanup",
      ],
      modules: n.modules.map(({ artifactId, buildId }) => ({
        artifactId,
        buildId,
      })),
      files: n.files.slice(0, 2),
    };
    gates[platform] = p;
    fs.writeFileSync(
      path.join(out, platform + "-device.json"),
      JSON.stringify({
        payload: p,
        keyId: "device",
        signature: sign(
          null,
          Buffer.from(canonicalJson(p)),
          pair.privateKey,
        ).toString("base64"),
      }),
    );
  }
  const receipt = {
    schemaVersion: 1,
    scope,
    sourceDigest: source,
    configDigest: sha256(canonicalJson(config)),
    stage: "gate",
    archiveDigest,
    gates,
  };
  fs.writeFileSync(path.join(out, "gate.json"), JSON.stringify(receipt));
  return { base, out, config, gate: receipt, archive };
}
test("upload registers exact files/maps/device gates, promotion uses explicit CAS without rebuild", async (t) => {
  const f = await releaseFixture(t),
    calls = [];
  let uploadCounter = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const pathname = new URL(url).pathname;
    calls.push({ pathname, ...options });
    let body = { ok: true };
    if (pathname.endsWith("/uploads"))
      body = { uploadId: (++uploadCounter).toString(16).padStart(32, "0") };
    if (pathname.endsWith("/source-maps"))
      body = { sourceMapId: "f".repeat(64) };
    if (pathname.endsWith("/releases")) body = { releaseId: "r-fixture" };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  await executeReleaseTransport("upload", f.config, f.base, f.gate, f.archive);
  await executeReleaseTransport("promote", f.config, f.base, f.gate, f.archive);
  assert.equal(calls.filter((c) => c.pathname.endsWith("/uploads")).length, 6);
  assert.equal(
    calls.filter((c) => c.pathname.endsWith("/gate") && c.method === "PUT")
      .length,
    6,
  );
  const final = calls.at(-1);
  assert.ok(final.pathname.endsWith("/channels/internal/promote"));
  assert.deepEqual(JSON.parse(final.body), {
    expectedGeneration: 7,
    releaseId: "r-fixture",
    rolloutBps: 100,
  });
  assert.match(final.headers["Idempotency-Key"], /^ci-[a-f0-9]{60}$/);
  assert.equal(final.redirect, "error");
  assert.ok(fs.existsSync(path.join(f.out, "promote.json")));
});
test("CAS conflict is terminal for this attempt and never retries with another generation", async (t) => {
  const f = await releaseFixture(t),
    calls = [];
  const gate = JSON.parse(fs.readFileSync(path.join(f.out, "gate.json")));
  const artifacts = Object.entries(
    JSON.parse(fs.readFileSync(path.join(f.out, "release-spec.json"))).variants,
  ).flatMap(([platform, v]) =>
    Object.values(v.artifacts).map((artifactId) => ({ platform, artifactId })),
  );
  fs.writeFileSync(
    path.join(f.out, "upload.json"),
    JSON.stringify({ ...gate, stage: "upload", artifacts }),
  );
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify(
        String(url).endsWith("/releases") ? { releaseId: "r-fixture" } : {},
      ),
      { status: String(url).endsWith("/promote") ? 409 : 200 },
    );
  });
  await assert.rejects(
    executeReleaseTransport("promote", f.config, f.base, f.gate, f.archive),
    /409/,
  );
  assert.equal(calls.filter((c) => c.endsWith("/promote")).length, 1);
  assert.equal(fs.existsSync(path.join(f.out, "promote.json")), false);
});

test("signed release spec tampering is rejected before any HTTP request", async (t) => {
  const f = await releaseFixture(t);
  fs.appendFileSync(path.join(f.out, "release-spec.json"), " ");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error("unexpected network");
  });
  await assert.rejects(run("upload", f.config, f.base), /spec changed/);
  assert.equal(calls, 0);
});
test("unsigned local gate receipt cannot add module exercises absent from signed device proof", async (t) => {
  const f = await releaseFixture(t),
    devicePath = path.join(f.out, "android-device.json"),
    device = JSON.parse(fs.readFileSync(devicePath));
  device.payload.modules = device.payload.modules.slice(0, 1);
  device.signature = sign(
    null,
    Buffer.from(canonicalJson(device.payload)),
    pair.privateKey,
  ).toString("base64");
  fs.writeFileSync(devicePath, JSON.stringify(device));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error("unexpected network");
  });
  await assert.rejects(
    run("upload", f.config, f.base),
    /Module exercise identities|exercise archived modules/,
  );
  assert.equal(calls, 0);
});
test("missing source map refuses all uploads in preflight", async (t) => {
  const f = await releaseFixture(t);
  f.config.release.artifacts[0].sourceMaps = [];
  const { sha256 } = await import("../module-contracts/artifact-manifest.mjs");
  const gatePath = path.join(f.out, "gate.json"),
    gate = JSON.parse(fs.readFileSync(gatePath));
  gate.configDigest = sha256(canonicalJson(f.config));
  fs.writeFileSync(gatePath, JSON.stringify(gate));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error("unexpected network");
  });
  await assert.rejects(
    executeReleaseTransport("upload", f.config, f.base, f.gate, f.archive),
    /source maps required/,
  );
  assert.equal(calls, 0);
});

test("run refuses signed protocol fixtures without final iOS IPA before any transport", async (t) => {
  const f = await releaseFixture(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw Error("unexpected network");
  });
  await assert.rejects(
    run("upload", f.config, f.base),
    /iOS site\/native app mismatch/,
  );
  assert.equal(calls, 0);
});

for (const stage of ["build:ios", "archive", "gate", "upload", "promote"])
  test("replaced IPA cannot reuse " + stage + " receipt or gate", async (t) => {
    const f = await releaseFixture(t, true);
    const receipt = { ...f.gate, stage, archiveDigest: f.gate.archiveDigest };
    if (stage === "gate")
      fs.writeFileSync(
        path.join(f.out, "archive.json"),
        JSON.stringify({ ...f.gate, stage: "archive" }),
      );
    if (stage === "build:ios") receipt.native = f.archive.payload.platforms.ios;
    if (stage !== "upload" && stage !== "promote")
      fs.writeFileSync(
        path.join(f.out, stage + ".json"),
        JSON.stringify(receipt),
      );
    fs.appendFileSync(path.join(f.out, "ios/artifact.ipa"), "replacement");
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => {
      calls++;
      throw Error("unexpected network");
    });
    await assert.rejects(
      run(stage, f.config, f.base),
      /IPA bytes changed|artifact changed|Artifact changed/i,
    );
    assert.equal(calls, 0);
  });

test("transport aborts after an awaited request replaces bound IPA and never promotes", async (t) => {
  const f = await releaseFixture(t, true),
    calls = [];
  fs.writeFileSync(
    path.join(f.out, "upload.json"),
    JSON.stringify({
      ...f.gate,
      stage: "upload",
      artifacts: Object.entries(f.archive.payload.platforms).flatMap(
        ([platform, n]) => n.modules.map((m) => ({ ...m, platform })),
      ),
    }),
  );
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(String(url));
    fs.appendFileSync(
      path.join(f.out, "ios/artifact.ipa"),
      "changed-during-request",
    );
    return new Response(JSON.stringify({ releaseId: "r-fixture" }), {
      status: 200,
    });
  });
  await assert.rejects(
    executeReleaseTransport(
      "promote",
      f.config,
      f.base,
      f.gate,
      f.archive,
      () => captureFrozenIPA(f.out, f.archive.payload.platforms.ios),
    ),
    /IPA bytes changed/,
  );
  assert.equal(calls.length, 1);
  assert.equal(
    calls.some((url) => url.endsWith("/promote")),
    false,
  );
  assert.equal(fs.existsSync(path.join(f.out, "promote.json")), false);
});

// Real child processes in a private synthetic checkout test scheduling only.
// Generated sentinels are deliberately not native/codegen or signing evidence.
async function buildOrderFixture(t, platform, fail = null, nativePatch = {}) {
  const f = await releaseFixture(t);
  const marker = path.join(path.dirname(f.base), "build-order.jsonl");
  const put = (relative, bytes) => {
    const file = path.join(f.base, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  };
  const native = {
    ...f.archive.payload.platforms[platform],
    distribution: "release",
    signed: true,
    debugCertificate: false,
    simulator: false,
    internalHost: false,
    ...nativePatch,
  };
  for (const [role, name] of [
    ["binary", platform === "ios" ? "fixture.ipa" : "fixture.bin"],
    ["symbols", "fixture.symbols"],
    ["sourceMap", "fixture.map"],
  ]) {
    const relative = platform + "/" + name;
    fs.writeFileSync(path.join(f.out, relative), "synthetic-" + role);
    native.files.push({ ...digestFile(f.out, relative), role });
  }
  const child = (step) => `
import fs from 'node:fs'; import path from 'node:path';
const step=${JSON.stringify(step)}, platform=process.env.FOUNDATION_CI_PLATFORM;
const base=${JSON.stringify(f.base)}, out=process.env.FOUNDATION_CI_OUTPUT;
if (platform!==${JSON.stringify(platform)} || out!==${JSON.stringify(f.out)} ||
    process.env.FOUNDATION_CI_SCOPE!==${JSON.stringify(canonicalJson(f.config.scope))}) throw Error('CI environment binding');
fs.appendFileSync(${JSON.stringify(marker)},JSON.stringify({step,argv:process.argv.slice(2),cwd:process.cwd(),platform})+'\\n');
const generated=p=>path.join(base,'apps/mobile',p==='android'?'android/app/build/generated/autolinking/fixture.java':'ios/build/generated/ios/fixture.h');
const resources=path.join(base,'apps/harmony/harmony/entry/src/main/resources/rawfile/modules/fixture.bundle');
if (step==='modules' && platform!=='harmony') {
 if (JSON.stringify(process.argv.slice(2))!==JSON.stringify(['--platform',platform])) throw Error('Expected exactly one platform');
 if (!fs.existsSync(generated(platform)) || fs.existsSync(generated(platform==='ios'?'android':'ios'))) throw Error('Wrong generated prerequisite');
}
if (step==='host' && platform==='harmony' && !fs.existsSync(resources)) throw Error('Metro resources must precede HAP');
if (step===${JSON.stringify(fail)}) process.exit(23);
if (step==='host' && platform!=='harmony') {fs.mkdirSync(path.dirname(generated(platform)),{recursive:true});fs.writeFileSync(generated(platform),'synthetic codegen sentinel');}
if (step==='modules' && platform==='harmony') {fs.mkdirSync(path.dirname(resources),{recursive:true});fs.writeFileSync(resources,'synthetic Metro sentinel');}
if (step==='package') fs.writeFileSync(path.join(out,platform+'-native.json'),${JSON.stringify(JSON.stringify(native))});
`;
  for (const step of ["host", "verify", "package"])
    put("packages/tooling/fixture-" + step + ".mjs", child(step));
  put("packages/tooling/build-modules.mjs", child("modules"));
  put("apps/harmony/tooling/fixture-modules.mjs", child("modules"));
  put("apps/harmony/tooling/build-modules.sh", '#!/bin/sh\nset -eu\nexec "$1" tooling/fixture-modules.mjs\n'.replace('"$1"', JSON.stringify(process.execPath)));
  f.config.platforms = {
    [platform]: {
      binaryAppId: native.binaryAppId,
      buildHost: [process.execPath, "packages/tooling/fixture-host.mjs"],
      verifySigning: [process.execPath, "packages/tooling/fixture-verify.mjs"],
      packageModules: [process.execPath, "packages/tooling/fixture-package.mjs"],
    },
  };
  const { sha256 } = await import("../module-contracts/artifact-manifest.mjs");
  const receipt = {
    scope: f.config.scope,
    sourceDigest: sourceDigest(f.base),
    configDigest: sha256(canonicalJson(f.config)),
  };
  for (const stage of ["install", "validate"])
    fs.writeFileSync(path.join(f.out, stage + ".json"), JSON.stringify({ ...receipt, stage }));
  return {
    ...f,
    marker,
    trace: () => fs.existsSync(marker)
      ? fs.readFileSync(marker, "utf8").trim().split("\n").map(JSON.parse)
      : [],
  };
}
for (const platform of ["android", "ios", "harmony"]) {
  const order = platform === "harmony"
    ? ["modules", "host", "verify", "package"]
    : ["host", "modules", "verify", "package"];
  test(`CI ${platform} executes platform-specific prerequisite order with real subprocess argv`, async (t) => {
    const f = await buildOrderFixture(t, platform);
    if (platform === "ios") {
      // Scheduling reaches the real IPA inspector; byte fixtures cannot pass it.
      await assert.rejects(run("build:ios", f.config, f.base), /ZIP|IPA/);
      assert.equal(fs.existsSync(path.join(f.out, "build:ios.json")), false);
    } else {
      const result = await run("build:" + platform, f.config, f.base);
      assert.equal(result.native.platform, platform);
      assert.equal(result.sourceDigest, sourceDigest(f.base));
      assert.equal(fs.existsSync(path.join(f.out, "build:" + platform + ".json")), true);
    }
    const trace = f.trace();
    assert.deepEqual(trace.map((x) => x.step), order);
    const modules = trace.find((x) => x.step === "modules");
    assert.deepEqual(modules.argv, platform === "harmony" ? [] : ["--platform", platform]);
    assert.equal(modules.cwd, fs.realpathSync(platform === "harmony" ? path.join(f.base, "apps/harmony") : f.base));
    assert.ok(trace.every((x) => x.platform === platform));
  });
  for (const failure of ["host", "modules", "verify", "package"])
    test(`CI ${platform} ${failure} subprocess failure stops later commands and success receipt`, async (t) => {
      const f = await buildOrderFixture(t, platform, failure);
      await assert.rejects(run("build:" + platform, f.config, f.base), /CI command failed/);
      assert.deepEqual(f.trace().map((x) => x.step), order.slice(0, order.indexOf(failure) + 1));
      assert.equal(fs.existsSync(path.join(f.out, "build:" + platform + ".json")), false);
      for (const step of order.slice(order.indexOf(failure) + 1)) {
        const log = { host: "build-host", modules: "build-modules", verify: "verify-signing", package: "package-modules" }[step];
        assert.equal(fs.existsSync(path.join(f.out, log + "-" + platform + ".log")), false);
      }
    });
  for (const receipt of ["install", "validate"])
    test(`CI ${platform} stale ${receipt} prerequisite invokes no build command`, async (t) => {
      const f = await buildOrderFixture(t, platform);
      const file = path.join(f.out, receipt + ".json");
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      value.sourceDigest = "0".repeat(64);
      fs.writeFileSync(file, JSON.stringify(value));
      await assert.rejects(run("build:" + platform, f.config, f.base), /Source changed after receipt/);
      assert.deepEqual(f.trace(), []);
      assert.equal(fs.existsSync(path.join(f.out, "build:" + platform + ".json")), false);
    });
}
for (const [name, patch] of [
  ["debug signature", { debugCertificate: true }],
  ["simulator", { simulator: true }],
  ["unsigned", { signed: false }],
  ["internal host", { internalHost: true }],
])
  test(`reordered CI still refuses ${name} native output after successful subprocesses`, async (t) => {
    const f = await buildOrderFixture(t, "android", null, patch);
    await assert.rejects(run("build:android", f.config, f.base), /Native release verification failed/);
    assert.deepEqual(f.trace().map((x) => x.step), ["host", "modules", "verify", "package"]);
    assert.equal(fs.existsSync(path.join(f.out, "build:android.json")), false);
  });
