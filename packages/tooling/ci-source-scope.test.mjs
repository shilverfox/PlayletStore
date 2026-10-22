import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { canonicalJson } from "../module-contracts/artifact-manifest.mjs";
import { sourceDigest, lockFiles, run } from "./ci-foundation.mjs";

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ci-source-scope-"));
  const base = path.join(directory, "checkout"),
    out = path.join(directory, "archive");
  fs.mkdirSync(base);
  fs.mkdirSync(out, { mode: 0o700 });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const put = (relative, bytes = "first") => {
    const file = path.join(base, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    return file;
  };
  for (const file of [
    ...lockFiles,
    "apps/mobile/package.json",
    "apps/mobile/rspack.config.mjs",
    "apps/mobile/babel.config.js",
    "apps/harmony/package.json",
    "apps/harmony/metro.modules.config.js",
  ])
    put(file, "required fixture");
  return { base, out, put };
}
const mobileRoots = [
  "index.js",
  "index.d.ts",
  "app.json",
  "host-modules.json",
  "module-host-acceptance.json",
  "index.module-acceptance.js",
  "tsconfig.json",
  "jest.config.js",
  "jest.setup.js",
  "eslint.config.mjs",
  "react-native.config.js",
  "metro.config.js",
  "Gemfile",
  ".prettierrc.mjs",
  ".watchmanconfig",
];
const harmonyRoots = [
  "BootHost.js",
  "HostServices.js",
  "NativeDiagnostics.js",
  "index.js",
  "babel.config.js",
  "metro.config.js",
  "build-unsigned.sh",
  "verify-artifact.py",
];
for (const [name, files] of [
  [
    "control-plane deployment, root package and Docker context policy",
    [
      "ops/Dockerfile",
      "ops/compose.yaml",
      "ops/deployment.example.json",
      "package.json",
      ".dockerignore",
      "apps/harmony/release/release-host-config.json",
      "apps/harmony/release/release-control-config.json",
      "apps/harmony/release/base.js",
      "apps/harmony/release/module-a.js",
      "apps/harmony/release/module-b.js",
      "apps/harmony/release/metro-layout.json",
      "apps/harmony/metro.release.config.js",
    ],
  ],
  [
    "console source, server, style, HTML, dependency and container configuration",
    [
      "app.mjs",
      "api.mjs",
      "server.mjs",
      "index.html",
      "style.css",
      "package.json",
      "package-lock.json",
      "Dockerfile",
      "pagination.test.mjs",
      "src/new/nested.mjs",
    ].map((f) => "apps/release-console/" + f),
  ],
  [
    "mobile root configuration and actual runtime/test/plugin scripts",
    [
      ...mobileRoots.map((f) => "apps/mobile/" + f),
      "apps/mobile/scripts/new/nested.renderer.cjs",
      "apps/mobile/plugins/new/plugin.js",
      "apps/mobile/runtime/module-fallback.js",
    ],
  ],
  [
    "Harmony root runtime/build inputs and tooling",
    [
      ...harmonyRoots.map((f) => "apps/harmony/" + f),
      "apps/harmony/tooling/new/nested.cjs",
    ],
  ],
])
  test(`${name}: real add/change/delete each invalidate source identity`, (t) => {
    const { base, put } = fixture(t);
    for (const relative of files) {
      const missing = sourceDigest(base);
      const file = put(relative);
      const first = sourceDigest(base);
      assert.notEqual(first, missing, `add ${relative}`);
      put(relative, "second");
      const changed = sourceDigest(base);
      assert.notEqual(changed, first, `change ${relative}`);
      fs.unlinkSync(file);
      assert.equal(sourceDigest(base), missing, `delete ${relative}`);
    }
  });

test("explicit app-root boundary ignores unrelated disk content and generated/dependency/cache outputs", (t) => {
  const { base, put } = fixture(t);
  const initial = sourceDigest(base);
  for (const relative of [
    "apps/mobile/unselected-local-data/private.txt",
    "apps/harmony/unselected-local-data/private.txt",
    "apps/mobile/node_modules/pkg/index.js",
    "apps/mobile/ios/Pods/generated.m",
    "apps/mobile/android/app/build/generated/java.java",
    "apps/mobile/android/.gradle/cache",
    "apps/harmony/research/copied-app/index.js",
    "apps/harmony/.module-build/stage/module.js",
    "apps/harmony/.release-build/artifacts/module-a/private.js",
    "apps/harmony/harmony/oh_modules/pkg/index.ets",
    "apps/harmony/harmony/build/module.hap",
    "apps/harmony/harmony/entry/src/main/resources/rawfile/assets/generated.png",
    "apps/harmony/harmony/entry/src/main/resources/rawfile/modules/a.bundle.js",
    "apps/release-console/node_modules/pkg/index.js",
    "apps/release-console/build/app.js",
    "apps/release-console/dist/app.js",
    "apps/release-console/coverage/report.html",
    "apps/release-console/research/scratch.mjs",
    "apps/harmony/tooling/__pycache__/ignored.pyc",
  ]) {
    const file = put(relative);
    assert.equal(sourceDigest(base), initial, `add excluded ${relative}`);
    put(relative, "changed generated output");
    assert.equal(sourceDigest(base), initial, `change excluded ${relative}`);
    fs.unlinkSync(file);
    assert.equal(sourceDigest(base), initial, `delete excluded ${relative}`);
  }
});

test("environment, credential and signing material are not opened or hashed in selected trees", (t) => {
  const { base, put } = fixture(t);
  const initial = sourceDigest(base);
  const files = [
    "apps/release-console/.env",
    "apps/release-console/.env.production",
    "apps/release-console/credentials.json",
    "apps/release-console/secrets/token.txt",
    "apps/release-console/signing-config.json",
    "apps/harmony/tooling/signing/profile.json",
    "apps/harmony/harmony/signing.p12",
    "apps/mobile/scripts/private.pem",
    "apps/mobile/ios/secret.mobileprovision",
    "packages/new/credentials/token.txt",
    "ops/secrets/token.txt",
    "ops/.env.production",
    "ops/signing/key.pem",
  ].map((f) => put(f, "synthetic-secret-not-a-real-credential"));
  const original = fs.readFileSync;
  const reads = [];
  t.mock.method(fs, "readFileSync", function (file, ...args) {
    if (typeof file === "string") reads.push(file);
    return original.call(this, file, ...args);
  });
  assert.equal(sourceDigest(base), initial);
  assert.ok(files.every((f) => !reads.includes(f)));
});

for (const kind of ["existing target", "broken target"])
  test(`optional roots, script trees and files reject symlinks with ${kind}`, (t) => {
    const { base, put } = fixture(t);
    const target = path.join(base, "outside-selection");
    if (kind === "existing target") fs.mkdirSync(target);
    for (const relative of [
      "apps/release-console",
      "apps/mobile/scripts",
      "apps/harmony/tooling",
      "apps/mobile/index.js",
      "apps/harmony/BootHost.js",
      "packages",
      "ops",
      ".dockerignore",
      "package.json",
      "apps/harmony/release",
      "apps/harmony/release/release-host-config.json",
      "apps/harmony/release/release-control-config.json",
      "apps/harmony/release/base.js",
      "apps/harmony/release/module-a.js",
      "apps/harmony/release/module-b.js",
      "apps/harmony/release/metro-layout.json",
      "apps/harmony/metro.release.config.js",
    ]) {
      const file = path.join(base, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(target, file);
      assert.throws(
        () => sourceDigest(base),
        /Source symlink forbidden/,
        relative,
      );
      fs.unlinkSync(file);
    }
    put("apps/harmony/tooling/real.cjs");
    fs.symlinkSync(target, path.join(base, "apps/harmony/tooling/new.cjs"));
    assert.throws(() => sourceDigest(base), /Source symlink forbidden/);
  });

test("selected ancestors and non-file source types fail closed", (t) => {
  const { base, put } = fixture(t);
  const mobile = path.join(base, "apps/mobile"),
    relocated = path.join(base, "mobile-elsewhere");
  fs.renameSync(mobile, relocated);
  fs.symlinkSync(relocated, mobile);
  assert.throws(() => sourceDigest(base), /Source symlink forbidden/);
  fs.unlinkSync(mobile);
  fs.renameSync(relocated, mobile);
  fs.mkdirSync(path.join(base, "apps/mobile/index.js"));
  assert.throws(() => sourceDigest(base), /Source regular file required/);
  fs.rmdirSync(path.join(base, "apps/mobile/index.js"));
  put("apps/release-console", "not a directory");
  assert.throws(() => sourceDigest(base), /Source directory required/);
});

test("a newly covered console edit invalidates an actual cached CI receipt before any child can run", async (t) => {
  const { base, out, put } = fixture(t);
  const config = {
    scope: {
      appId: "fixture",
      environment: "staging",
      channel: "internal",
      runId: "scope",
    },
    outputDirectory: out,
  };
  put("apps/release-console/app.mjs", "first");
  fs.writeFileSync(
    path.join(out, "validate.json"),
    JSON.stringify({
      scope: config.scope,
      stage: "validate",
      sourceDigest: sourceDigest(base),
      configDigest: createHash("sha256")
        .update(canonicalJson(config))
        .digest("hex"),
    }),
  );
  const receipt = fs.readFileSync(path.join(out, "validate.json"));
  put("apps/release-console/app.mjs", "second");
  await assert.rejects(
    run("validate", config, base),
    /Source changed after receipt/,
  );
  assert.deepEqual(fs.readFileSync(path.join(out, "validate.json")), receipt);
  assert.deepEqual(fs.readdirSync(out), ["validate.json"]);
});

test("Harmony release inputs are explicit exact files; sensitive and unknown neighbors are never opened or hashed", (t) => {
  const { base, put } = fixture(t);
  put(
    "apps/harmony/release/release-host-config.json",
    JSON.stringify({ schemaVersion: 1, enabled: false }),
  );
  const initial = sourceDigest(base);
  const neighbors = [
    ".env.production",
    "credentials.json",
    "secrets/token.txt",
    "signing/key.pem",
    "unknown-private.json",
    "unselected-private.js",
    "secrets/neighbor.js",
  ].map((name) => "apps/harmony/release/" + name);
  const original = fs.readFileSync,
    reads = [];
  t.mock.method(fs, "readFileSync", function (file, ...args) {
    if (typeof file === "string") reads.push(file);
    return original.call(this, file, ...args);
  });
  for (const relative of neighbors) {
    const file = put(relative, "synthetic-private-sentinel");
    assert.equal(sourceDigest(base), initial, `add ignored ${relative}`);
    fs.writeFileSync(file, "changed synthetic-private-sentinel");
    assert.equal(sourceDigest(base), initial, `change ignored ${relative}`);
    fs.unlinkSync(file);
    assert.equal(sourceDigest(base), initial, `delete ignored ${relative}`);
    assert(!reads.includes(file), `never read ${relative}`);
  }
});

// Actual source identity, not an assertion that mirrors native implementation.
test("Harmony native control trust changes invalidate CI while secret neighbors remain outside closure", t => {
 const {base,put}=fixture(t);const before=sourceDigest(base),target="apps/harmony/release/release-control-config.json";
 const file=put(target,JSON.stringify({schemaVersion:1,enabled:false}));const first=sourceDigest(base);assert.notEqual(first,before);
 fs.writeFileSync(file,JSON.stringify({schemaVersion:1,enabled:true}));assert.notEqual(sourceDigest(base),first);
 fs.unlinkSync(file);assert.equal(sourceDigest(base),before);
 for(const neighbor of ["credentials.json","secrets/authority.key","private-floor.json"]){const path=put("apps/harmony/release/"+neighbor,"synthetic");assert.equal(sourceDigest(base),before);fs.unlinkSync(path);}
});
