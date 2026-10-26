import {copyExpandedRuntimeInputs} from './runtime-fixture-inputs.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  validateHostAcceptance,
  acceptanceOrigin,
} from "../foundation-module-runtime/src/host-acceptance.ts";
import { validateHostModuleDeclarations } from "../foundation-module-runtime/src/host-declarations.ts";
import {
  readHostAcceptance,
  selectHostEntry,
  acceptanceEntry,
} from "./host-acceptance.mjs";
import { compileHostAcceptance } from "./compile-host-acceptance.mjs";
import { generateProject } from "./create-project.mjs";
import { installGeneratedConfigDependency } from "./test-tools/generated-public-dependencies.mjs";
const source = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const fixture = JSON.parse(
  fs.readFileSync(
    path.join(source, "apps/mobile/src/foundation/releaseFixture.json"),
  ),
);
const declarations = validateHostModuleDeclarations(
  JSON.parse(
    fs.readFileSync(path.join(source, "apps/mobile/host-modules.json")),
  ),
);
export function enabled() {
  return {
    schemaVersion: 1,
    enabled: true,
    profile: "diagnostic-services",
    scope: { ...fixture.scope },
    expectedIdentities: { demo_a: "demo_a:v1" },
    platforms: Object.fromEntries(
      ["android", "ios"].map((platform) => [
        platform,
        {
          binaryAppId:
            platform === "android"
              ? "com.boilerplate"
              : "org.reactjs.native.example.Boilerplate",
          baseline: "build-inputs",
          sdkVersion: "1.0.0",
          sdkCapabilities: [],
          modules: {},
          osApi: platform === "android" ? 34 : 26,
        },
      ]),
    ),
    release: {
      origin: "http://127.0.0.1:19500",
      provisionOrigin: "http://127.0.0.1:19501",
      releasePublicKeys: { ...fixture.releasePublicKeys },
      artifactPublicKeys: { ...fixture.artifactPublicKeys },
    },
    configuration: {
      origin: "http://127.0.0.1:19800",
      provisionOrigin: "http://127.0.0.1:19801",
      audienceId: "config-test",
      publicKeys: { ...fixture.releasePublicKeys },
      declaration: {
        features: {},
        modules: ["demo_a", "demo_b", "host-recovery"],
        protectedModules: ["host-recovery"],
      },
    },
  };
}
function temp(t) {
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "foundation-acceptance-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function copy(root, rel) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.cpSync(path.join(source, rel), path.join(root, rel), { recursive: true });
}
function runtimeFixture(t) {
  const root = temp(t);
  for (const rel of [
    "modules",
    "apps/mobile/package.json",
    "apps/mobile/yarn.lock",
    "apps/mobile/rspack.config.mjs",
    "apps/mobile/babel.config.js",
    "apps/mobile/host-modules.json",
    "apps/mobile/module-host-acceptance.json",
    "apps/mobile/index.module-acceptance.js",
    "apps/mobile/src/foundation/host-acceptance.ts",
    "apps/mobile/src/foundation/ModuleAcceptanceRoot.tsx",
    "apps/mobile/src/foundation/BootHost.tsx",
    "apps/mobile/src/foundation/ReleaseHost.tsx",
    "apps/mobile/src/foundation/host-control-services.ts",
    "apps/mobile/src/foundation/host-configuration.ts",
    "apps/mobile/src/foundation/HostContext.tsx",
    "apps/mobile/android",
    "apps/mobile/ios",
  ]) {
    // Exclude native caches/artifacts. Keep real source and actual generated codegen only.
    if (!["apps/mobile/android", "apps/mobile/ios"].includes(rel))
      copy(root, rel);
  }
  for (const rel of [
    "android/gradle.properties",
    "android/build.gradle",
    "android/app/build.gradle",
    "android/settings.gradle",
    "android/gradle/wrapper/gradle-wrapper.properties",
    "android/app/src/main",
    "android/app/build/generated/autolinking",
    "ios/Podfile",
    "ios/Podfile.lock",
    "ios/Boilerplate.xcodeproj",
    "ios/Boilerplate",
    "ios/build/generated/ios",
  ])
    copy(root, "apps/mobile/" + rel);
  for (const entry of fs.readdirSync(path.join(source, "packages"), {
    withFileTypes: true,
  }))
    if (
      entry.isDirectory() &&
      entry.name.startsWith("foundation-") &&
      fs.existsSync(path.join(source, "packages", entry.name, "src"))
    )
      copy(root, "packages/" + entry.name + "/src");
  for (const name of [
    "module-definitions",
    "host-module-declarations",
    "host-acceptance",
    "compile-host-acceptance",
    "runtime-baseline",
  ])
    copy(root, "packages/tooling/" + name + ".mjs");
  copy(root, "packages/module-contracts/artifact-manifest.mjs");
  fs.symlinkSync(
    path.join(source, "apps/mobile/node_modules"),
    path.join(root, "apps/mobile/node_modules"),
    "dir",
  );
  fs.writeFileSync(
    path.join(root, "apps/mobile/module-host-acceptance.json"),
    JSON.stringify(enabled()),
  );
  copyExpandedRuntimeInputs(root,source);
  return root;
}

test("exact disabled config has no acceptance; enabled is detached deeply frozen public policy", () => {
  assert.equal(
    validateHostAcceptance({ schemaVersion: 1, enabled: false }, declarations),
    undefined,
  );
  const raw = enabled(),
    out = validateHostAcceptance(raw, declarations);
  raw.scope.appId = "changed";
  raw.platforms.android.osApi = 99;
  raw.expectedIdentities.demo_a = "other";
  assert.equal(out.scope.appId, fixture.scope.appId);
  assert.equal(out.platforms.android.osApi, 34);
  assert.equal(out.expectedIdentities.demo_a, "demo_a:v1");
  assert.ok(Object.isFrozen(out.configuration.declaration.modules));
  for (const extra of [
    "privateKey",
    "adminToken",
    "authProvider",
    "runtimeSetter",
  ])
    assert.throws(() =>
      validateHostAcceptance(
        { ...enabled(), [extra]: "forbidden" },
        declarations,
      ),
    );
  assert.throws(() =>
    validateHostAcceptance(
      { schemaVersion: 1, enabled: false, origin: "anything" },
      declarations,
    ),
  );
});
test("loopback origin is canonical exact HTTP origin, rejecting aliases and address escapes", () => {
  assert.equal(
    acceptanceOrigin("http://127.0.0.1:19800"),
    "http://127.0.0.1:19800",
  );
  for (const input of [
    "http://localhost:19800",
    "http://127.1:19800",
    "http://2130706433:19800",
    "http://user@127.0.0.1:19800",
    "http://127.0.0.1:19800/",
    "http://127.0.0.1:19800/x",
    "http://127.0.0.1:19800?x",
    "http://127.0.0.1:19800#x",
    "http://127.0.0.1:019800",
    "http://127.0.0.1:80",
    "http://127.0.0.1:65536",
    "https://127.0.0.1:19800",
    "http://127.0.0.2:19800",
  ])
    assert.throws(() => acceptanceOrigin(input), input);
});
test("scope/profile/platform/selection/identity/declaration/runtime authority remain explicit and exact", () => {
  const mutations = [
    (v) => (v.scope.environment = "production"),
    (v) => (v.profile = "internal-tools"),
    (v) => (v.scope.extra = "x"),
    (v) => (v.expectedIdentities = { demo_a: "demo_a:wrong" }),
    (v) => (v.expectedIdentities = { unregistered: "unregistered:v1" }),
    (v) => (v.configuration.declaration.modules = ["demo_b"]),
    (v) => (v.configuration.declaration.protectedModules = ["demo_a"]),
    (v) => (v.platforms.android.modules = { demo_b: "1.0.0" }),
    (v) => (v.platforms.android.sdkCapabilities = ["fabricated"]),
    (v) => (v.platforms.android.runtimeId = "android:sha256:" + "a".repeat(64)),
    (v) => (v.platforms.android.baseline = "native"),
    (v) => (v.release.privateKey = "no"),
    (v) =>
      (v.configuration.provisionOrigin = "http://127.0.0.1:19801/provision"),
  ];
  for (const mutate of mutations) {
    const v = enabled();
    mutate(v);
    assert.throws(() => validateHostAcceptance(v, declarations));
  }
});
test("literal independent entry is opt-in and cannot be used by remote builds", () => {
  assert.equal(selectHostEntry({}), "./index.js");
  assert.equal(
    selectHostEntry({ entry: acceptanceEntry, acceptance: enabled() }),
    acceptanceEntry,
  );
  for (const entry of [
    "./src/App.tsx",
    "index.module-acceptance.js",
    "../index.js",
    "./index.js?x",
  ])
    assert.throws(() => selectHostEntry({ entry, acceptance: enabled() }));
  assert.throws(() => selectHostEntry({ entry: acceptanceEntry }));
  assert.throws(() =>
    selectHostEntry({
      entry: acceptanceEntry,
      acceptance: enabled(),
      moduleId: "demo_a",
    }),
  );
});
test("real resolver repeats without raw writes/cycles and binds config, entry, policy, reader and compiler bytes", (t) => {
  const root = runtimeFixture(t),
    file = path.join(root, "apps/mobile/module-host-acceptance.json"),
    raw = fs.readFileSync(file);
  const before = compileHostAcceptance("android", root);
    const ios = compileHostAcceptance('ios',root);assert.equal(ios.host.platform,'ios');assert.notEqual(ios.host.runtimeId,before.host.runtimeId);
  assert.deepEqual(before, compileHostAcceptance("android", root));
  assert.deepEqual(fs.readFileSync(file), raw);
  assert.equal(before.host.modules.demo_b, undefined);
  for (const change of [
    "origin",
    "key",
    "selection",
    "entry",
    "policy",
    "reader",
    "compiler",
  ]) {
    let rel = file,
      bytes = raw;
    if (["origin", "key", "selection"].includes(change)) {
      const v = enabled();
      if (change === "origin") v.release.origin = "http://127.0.0.1:19502";
      if (change === "key")
        v.release.releasePublicKeys = {
          "different-key": Object.values(fixture.releasePublicKeys)[0],
        };
      if (change === "selection")
        v.expectedIdentities = { demo_b: "demo_b:v1" };
      fs.writeFileSync(file, JSON.stringify(v));
    } else {
      rel = path.join(
        root,
        change === "entry"
          ? "apps/mobile/index.module-acceptance.js"
          : change === "policy"
            ? "packages/foundation-module-runtime/src/host-acceptance.ts"
            : `packages/tooling/${change === "reader" ? "host-acceptance" : "compile-host-acceptance"}.mjs`,
      );
      bytes = fs.readFileSync(rel);
      fs.appendFileSync(rel, "\n// input change\n");
    }
    assert.notEqual(
      compileHostAcceptance("android", root).host.runtimeId,
      before.host.runtimeId,
      change,
    );
    fs.writeFileSync(rel, bytes);
  }
  assert.deepEqual(compileHostAcceptance("android", root), before);
  fs.rmSync(path.join(root, "apps/mobile/ios/build/generated/ios"), {
    recursive: true,
  });
  assert.deepEqual(compileHostAcceptance("android", root), before);
  assert.throws(() => compileHostAcceptance("ios", root), /Missing/);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: false }));
  fs.rmSync(
    path.join(root, "apps/mobile/android/app/build/generated/autolinking"),
    { recursive: true },
  );
  assert.equal(compileHostAcceptance("android", root), undefined);
});
test("real Node child reader rejects disabled acceptance entry before Re.Pack build and default does not need generated baseline", (t) => {
  const root = runtimeFixture(t),
    file = path.join(root, "apps/mobile/module-host-acceptance.json");
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: false }));
  const config = path.join(root, "apps/mobile/rspack.config.mjs");
  const script = `const {default:f}=await import(${JSON.stringify("file://" + config)});const c=await f({platform:'android',mode:'production'});if(c.entry!=='./index.js')throw Error('wrong-default');`;
  const enabledScript = `const {default:f}=await import(${JSON.stringify("file://" + config)});const c=await f({platform:'android',mode:'production'});if(c.entry!=='./index.module-acceptance.js')throw Error('wrong-entry');const p=c.plugins.find(p=>p.name==='DefinePlugin');const b=JSON.parse(p._args[0].__FOUNDATION_ACCEPTANCE_BASELINE__);if(b.platform!=='android'||!b.host.runtimeId.startsWith('android:sha256:'))throw Error('wrong-runtime');`;
  const env = { ...process.env, FOUNDATION_HOST_ENTRY: "./index.js" };
  delete env.FOUNDATION_MODULE;
  fs.writeFileSync(file, JSON.stringify(enabled()));
  let enabledRun = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", enabledScript],
    {
      env: { ...env, FOUNDATION_HOST_ENTRY: acceptanceEntry },
      encoding: "utf8",
    },
  );
  assert.equal(enabledRun.status, 0, enabledRun.stderr);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, enabled: false }));
  fs.rmSync(
    path.join(root, "apps/mobile/android/app/build/generated/autolinking"),
    { recursive: true },
  );
  let r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...env, FOUNDATION_HOST_ENTRY: acceptanceEntry },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /disabled/);
  r = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...env, FOUNDATION_HOST_ENTRY: "./arbitrary.js" },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /entry not allowed/);
});
test("fresh generated project copies actual reader/compiler/policy/default config/literal entry closure", async (t) => {
  const root = temp(t),
    target = path.join(root, "generated"),
    out = path.join(target, "project");
  await generateProject({
    source,
    target,
    name: "acceptance-probe",
    androidId: "com.foundation.acceptanceprobe",
    iosId: "com.foundation.acceptanceprobe",
    harmonyId: "com.foundation.acceptanceprobe",
    environment: "development",
  });
  const installed = installGeneratedConfigDependency(out, source);
  t.diagnostic(JSON.stringify(installed));
  assert.equal(readHostAcceptance(out), undefined);
  for (const rel of [
    "packages/tooling/host-acceptance.mjs",
    "packages/tooling/compile-host-acceptance.mjs",
    "packages/foundation-module-runtime/src/host-acceptance.ts",
    "apps/mobile/module-host-acceptance.json",
    "apps/mobile/index.module-acceptance.js",
  ])
    assert.deepEqual(
      fs.readFileSync(path.join(out, rel)),
      fs.readFileSync(path.join(source, rel)),
      rel,
    );
  const r = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const {readHostAcceptance}=await import(${JSON.stringify("file://" + path.join(out, "packages/tooling/host-acceptance.mjs"))});if(readHostAcceptance(${JSON.stringify(out)})!==undefined)throw Error('enabled')`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
});

test("raw compiled reader rejects missing, invalid UTF8, over-cap and symlink/special config without following external bytes", (t) => {
  const root = runtimeFixture(t),
    file = path.join(root, "apps/mobile/module-host-acceptance.json"),
    outside = path.join(root, "external.json");
  fs.writeFileSync(outside, JSON.stringify(enabled()));
  const before = fs.readFileSync(outside);
  fs.unlinkSync(file);
  fs.symlinkSync(outside, file);
  assert.throws(() => readHostAcceptance(root));
  assert.deepEqual(fs.readFileSync(outside), before);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.throws(() => readHostAcceptance(root));
  fs.rmdirSync(file);
  assert.throws(() => readHostAcceptance(root));
  fs.writeFileSync(file, Buffer.from([0xc0, 0xaf]));
  assert.throws(() => readHostAcceptance(root));
  fs.writeFileSync(file, " ".repeat(65537));
  assert.throws(() => readHostAcceptance(root), /64KiB/);
});

test('new generated App never inherits enabled internal acceptance trust from its template',async t=>{
 const source=runtimeFixture(t),target=path.join(temp(t),'new-app');
 for(const rel of ['apps/harmony/package-lock.json','apps/harmony/harmony/AppScope/app.json5'])copy(source,rel);
 const out=await generateProject({source,target,name:'acceptance-probe',androidId:'com.foundation.acceptanceprobe',iosId:'com.foundation.acceptanceprobe',harmonyId:'com.foundation.acceptanceprobe',environment:'development'});
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out.directory,'apps/mobile/module-host-acceptance.json'))),{schemaVersion:1,enabled:false});assert.equal(readHostAcceptance(out.directory),undefined);
 const starter=fs.readFileSync(path.join(out.directory,'apps/mobile/src/GeneratedStarter.tsx'),'utf8');assert.match(starter,/runtime trust not configured/);assert.doesNotMatch(starter,/ModuleAcceptanceRoot/);
});
