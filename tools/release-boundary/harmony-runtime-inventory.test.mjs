import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  assertHostCompatibility,
  createArtifactManifest,
} from "../../packages/module-contracts/artifact-manifest.mjs";

const repo = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const { baseline, platformSourceRecords } = createRequire(import.meta.url)(
  path.join(repo, "apps/harmony/tooling/runtime-baseline.cjs"),
);
const harRoot = "packages/foundation-probe/harmony";

// Only prerequisite files/selection markers are synthetic. Every identity below
// is computed by the actual exported baseline, not a reconstructed hash model.
// This fixture proves inventory behavior, never native ABI or SDK/toolchain use.
function fixture(t) {
  const work = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-inventory-review-"),
  );
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const root = path.join(work, "root"),
    sdk = path.join(work, "sdk");
  const put = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
  };
  const json = (relative, value) => put(relative, JSON.stringify(value));
  const remove = (relative) =>
    fs.rmSync(path.join(root, relative), { recursive: true, force: true });
  const fixed = [
    "apps/harmony/package-lock.json",
    "apps/harmony/native-deps/NOTICE",
    "apps/harmony/harmony/entry/oh-package.json5",
    "apps/harmony/harmony/oh-package.json5",
    "apps/harmony/harmony/oh-package-lock.json5",
    "apps/harmony/harmony/entry/src/main/cpp/generated/Fixture.h",
    "apps/harmony/harmony/entry/src/main/cpp/autolinking.cmake",
    "apps/harmony/harmony/entry/src/main/ets/RNOHPackagesFactory.ets",
    "apps/harmony/harmony/entry/src/main/ets/PackageProvider.ets",
    "apps/harmony/index.production.js",
    "apps/harmony/production-host-config.js",
    "apps/harmony/index.js",
    "apps/harmony/NativeDiagnostics.js",
    "apps/harmony/BootHost.js",
    "apps/harmony/HostServices.js",
    "apps/harmony/NativeSessionHost.js",
    "apps/harmony/modules/base.js",
    "packages/foundation-ui/assets/StintUltraCondensed-Regular.ttf",
    "packages/foundation-ui/assets/OFL.txt",
    "packages/foundation-ui/assets/foundation-sample.png",
    "apps/harmony/release/base.js",
    "apps/harmony/release/module-a.js",
    "apps/harmony/release/module-b.js",
    "apps/harmony/modules/DebugControllerHost.js",
    "apps/harmony/harmony/entry/src/main/js/Fixture.ts",
    "packages/module-contracts/package.json",
    "packages/module-contracts/platform-artifact-policy.mjs",
    "packages/module-contracts/platform-artifact-policy.d.mts",
    "packages/module-contracts/artifact-manifest.mjs",
    "packages/module-contracts/artifact-manifest.d.mts",
    "apps/harmony/harmony/production/boundary.mjs",
    "apps/harmony/metro.config.js",
    "apps/harmony/metro.modules.config.js",
    "apps/harmony/metro.release.config.js",
    "apps/harmony/release/metro-layout.json",
    "apps/harmony/tooling/build-release-modules.cjs",
    "apps/harmony/babel.config.js",
    "apps/harmony/tooling/build-modules.sh",
    "apps/harmony/build-unsigned.sh",
    "apps/harmony/harmony/build-profile.json5",
    "apps/harmony/harmony/entry/build-profile.json5",
    "packages/foundation-probe/src/index.ts",
    `${harRoot}/Index.ets`,
    `${harRoot}/src/main/ets/Native.ets`,
    `${harRoot}/build-profile.json5`,
    `${harRoot}/oh-package.json5`,
    `${harRoot}/README.md`,
    "packages/foundation-probe/vendor/archive.tar.xz",
    "packages/foundation-probe/vendor/cacert.pem",
    "packages/foundation-core/src/index.ts",
    "packages/foundation-core/dist/index.js",
  ];
  for (const file of fixed) put(file, `// fixed prerequisite ${file}\n`);
  json("apps/harmony/package.json", {
    dependencies: { "@react-native-oh/react-native-harmony": "0.84.4" },
  });
  json("apps/harmony/node_modules/react-native/package.json", {
    version: "0.84.1",
  });
  json(
    "apps/harmony/node_modules/@react-native-oh/react-native-harmony/package.json",
    { version: "0.84.4" },
  );
  put(
    "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
    "SYNTHETIC HAR PREREQUISITE, NOT A NATIVE BINARY",
  );
  put(
    "apps/harmony/harmony/oh_modules/.ohpm/@rnoh+react-native-openharmony@0.84.4/oh_modules/@rnoh/react-native-openharmony/src/main/cpp/RNOH/CMakeLists.txt",
    "// synthetic prerequisite JSEngine/hermes USE_HERMES=1",
  );
  put(
    "apps/harmony/harmony/entry/.cxx/default/default/debug/arm64-v8a/build.ninja",
    "// synthetic prerequisite -DUSE_HERMES=1",
  );
  put(
    "apps/harmony/harmony/entry/src/main/ets/foundation/InternalBuild.ets",
    "export const FOUNDATION_INTERNAL_HOST: boolean = false;\n",
  );
  json("apps/harmony/modules/host-config.json", {
    enabled: false,
    host: { runtimeId: "", basePackageFingerprint: "" },
  });
  json("apps/harmony/release/release-host-config.json", {
    enabled: false,
    host: {},
  });
  json("apps/harmony/release/release-control-config.json", { enabled: false });
  json("apps/harmony/.module-build/base.json", {
    "modules/base.js": "base",
    "../../packages/foundation-core/src/index.ts": "legacy",
    "../../packages/foundation-core/dist/index.js": "public",
  });
  json("apps/harmony/.release-build/base.graph.json", {
    "release/base.js": "base",
    "../../packages/foundation-core/dist/index.js": "public",
  });
  const sdkFiles = [
    "default/sdk-pkg.json",
    "default/openharmony/native/oh-uni-package.json",
    "default/openharmony/ets/oh-uni-package.json",
    "default/openharmony/toolchains/oh-uni-package.json",
    ...[
      "@ohos.file.fs.d.ts",
      "@ohos.net.http.d.ts",
      "@ohos.security.huks.d.ts",
      "@ohos.security.cryptoFramework.d.ts",
      "@ohos.multimedia.image.d.ts",
      "@ohos.multimedia.camera.d.ts",
      "@ohos.systemDateTime.d.ts",
      "@ohos.window.d.ts",
    ].map((name) => "default/openharmony/ets/api/" + name),
  ];
  for (const file of sdkFiles) {
    const absolute = path.join(sdk, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(
      absolute,
      file === "default/sdk-pkg.json"
        ? '{"data":{"synthetic":true}}'
        : "SYNTHETIC SDK PREREQUISITE",
    );
  }
  return {
    root,
    sdk,
    put,
    json,
    remove,
    run: (extra = {}) => baseline({ root, sdk, ...extra }),
  };
}

function identity(result) {
  return {
    runtimeId: result.runtime.runtimeId,
    basePackageFingerprint: result.basePackageFingerprint,
  };
}

test("actual legacy identity survives HAR generated create/mutate/delete with fixed authored inputs", (t) => {
  const f = fixture(t),
    clean = f.run();
  f.put(`${harRoot}/BuildProfile.ets`, "export const DEBUG = false;\n");
  f.json(`${harRoot}/oh-package-lock.json5`, {
    resolved: "/machine-a/workspace",
    integrity: "unchanged",
  });
  const built = f.run();
  assert.deepEqual(identity(built), identity(clean));
  assert.equal(built.inventoryPolicyVersion, 2);
  const generated = built.evidence.provenance.harGeneratedMetadata;
  assert.equal(generated.policyVersion, 2);
  assert.equal(generated.scope, "first-party-har-root-only");
  assert.equal(generated.files.length, 2);
  for (const row of generated.files) {
    assert.equal(row.present, true);
    assert.equal(
      row.sha256,
      createHash("sha256")
        .update(fs.readFileSync(path.join(f.root, row.path)))
        .digest("hex"),
    );
  }
  assert(
    generated.files.every(
      (row) =>
        !built.evidence.inputs.nativeDependencies.some(
          (input) => input.path === row.path,
        ),
    ),
  );
  assert.deepEqual(built.runtime.components, clean.runtime.components);
  assert(
    clean.evidence.provenance.harGeneratedMetadata.files.every(
      (row) => !row.present && !Object.hasOwn(row, "sha256"),
    ),
  );
  f.put(`${harRoot}/BuildProfile.ets`, "export const DEBUG = true;\n");
  f.json(`${harRoot}/oh-package-lock.json5`, {
    resolved: "/machine-b/workspace",
    integrity: "unchanged",
  });
  const changed = f.run();
  assert.deepEqual(identity(changed), identity(clean));
  assert.notDeepEqual(
    built.evidence,
    changed.evidence,
    "generated diagnostic hashes must still be observable",
  );
  f.remove(`${harRoot}/BuildProfile.ets`);
  f.remove(`${harRoot}/oh-package-lock.json5`);
  assert.deepEqual(identity(f.run()), identity(clean));
  assert.equal(clean.deviceGate, false);
});

test("only the two direct first-party HAR generated paths leave native digest records", (t) => {
  const f = fixture(t);
  const bound = [
    `${harRoot}/nested/BuildProfile.ets`,
    `${harRoot}/nested/oh-package-lock.json5`,
    "packages/foundation-probe/vendor/BuildProfile.ets",
    "packages/foundation-probe/vendor/oh-package-lock.json5",
    "apps/harmony/harmony/entry/src/main/ets/BuildProfile.ets",
    "apps/harmony/harmony/entry/src/main/ets/oh-package-lock.json5",
  ];
  for (const file of [
    ...bound,
    `${harRoot}/BuildProfile.ets`,
    `${harRoot}/oh-package-lock.json5`,
  ])
    f.put(file, "// distinct path identity fixture\n");
  const rows = platformSourceRecords(f.root).map((row) => row.path);
  for (const file of bound) assert(rows.includes(file), file);
  assert(!rows.includes(`${harRoot}/BuildProfile.ets`));
  assert(!rows.includes(`${harRoot}/oh-package-lock.json5`));
});

test("same-length native, vendor, HAR configuration, host lock and both Core graph inputs remain identity-sensitive", (t) => {
  const f = fixture(t),
    clean = identity(f.run());
  const files = [
    `${harRoot}/src/main/ets/Native.ets`,
    `${harRoot}/build-profile.json5`,
    `${harRoot}/oh-package.json5`,
    "packages/foundation-probe/vendor/archive.tar.xz",
    "packages/foundation-probe/vendor/cacert.pem",
    "apps/harmony/harmony/oh-package-lock.json5",
    "apps/harmony/harmony/entry/src/main/cpp/generated/Fixture.h",
    "packages/foundation-core/src/index.ts",
    "packages/foundation-core/dist/index.js",
  ];
  for (const file of files) {
    const original = fs.readFileSync(path.join(f.root, file));
    const changed = Buffer.from(original);
    changed[changed.length - 1] ^= 1;
    f.put(file, changed);
    const next = identity(f.run());
    assert.notEqual(next.runtimeId, clean.runtimeId, file);
    assert.notEqual(
      next.basePackageFingerprint,
      clean.basePackageFingerprint,
      file,
    );
    f.put(file, original);
    assert.deepEqual(identity(f.run()), clean, file);
  }
  assert.notEqual(
    f.run({ internalHost: true }).runtime.runtimeId,
    clean.runtimeId,
  );
  assert.notEqual(
    f.run({ buildMode: "release" }).runtime.runtimeId,
    clean.runtimeId,
  );
});

test("symlink rejection precedes generated exclusions and capability discovery", (t) => {
  const f = fixture(t);
  f.put("outside.txt", "untrusted outside bytes");
  for (const file of [
    `${harRoot}/BuildProfile.ets`,
    `${harRoot}/oh-package-lock.json5`,
  ]) {
    fs.symlinkSync(path.join(f.root, "outside.txt"), path.join(f.root, file));
    assert.throws(() => platformSourceRecords(f.root), /symlink/i, file);
    f.remove(file);
  }
  for (const folder of [harRoot, "packages/foundation-probe"]) {
    const original = path.join(f.root, folder),
      moved = original + "-preserved";
    fs.renameSync(original, moved);
    fs.symlinkSync(moved, original);
    try {
      assert.throws(() => platformSourceRecords(f.root), /symlink/i, folder);
    } finally {
      fs.unlinkSync(original);
      fs.renameSync(moved, original);
    }
  }
  // Dangling generated links must fail closed too; existsSync alone misses them.
  fs.symlinkSync(
    path.join(f.root, "missing"),
    path.join(f.root, harRoot, "BuildProfile.ets"),
  );
  assert.throws(() => platformSourceRecords(f.root), /symlink/i);
});

test("unbound HAR generated-profile imports, reexports and host private paths fail closed", (t) => {
  const f = fixture(t);
  f.put(`${harRoot}/BuildProfile.ets`, "export const DEBUG = false;\n");
  const cases = [
    [
      `${harRoot}/src/main/ets/Native.ets`,
      'import Profile from "../../../BuildProfile"; export const enabled = Profile.DEBUG;',
    ],
    [
      `${harRoot}/Index.ets`,
      'export { DEBUG as nativeDebug } from "./BuildProfile.ets";',
    ],
    [
      "apps/harmony/HostServices.js",
      'import Profile from "../../packages/foundation-probe/harmony/BuildProfile"; export const enabled = Profile.DEBUG;',
    ],
  ];
  for (const [file, content] of cases) {
    const original = fs.readFileSync(path.join(f.root, file));
    f.put(file, content);
    assert.throws(
      () => f.run(),
      /BuildProfile|generated.*profile|unbound/i,
      file,
    );
    f.put(file, original);
  }
  // Host's own build profile remains a real source/configuration boundary, not
  // a reason to disallow normal host build-intent imports globally.
  f.put(
    "apps/harmony/harmony/entry/src/main/ets/HostProfile.ets",
    'import BuildProfile from "BuildProfile"; export const enabled = BuildProfile.DEBUG;',
  );
  assert.doesNotThrow(() => f.run());
});

test("Production and invalid release/internal intent still refuse before fixture access", () => {
  assert.throws(
    () =>
      baseline({ root: "/missing-independent-fixture", profile: "production" }),
    /Production HAP runtime baseline unsupported/,
  );
  assert.throws(
    () =>
      baseline({
        root: "/missing-independent-fixture",
        buildMode: "release",
        internalHost: true,
      }),
    /Invalid native build intent/,
  );
});

test("real manifest compatibility keeps generated lifecycle stable and rejects authored-source drift", (t) => {
  const f = fixture(t),
    clean = f.run();
  f.put("artifact/index.js", "module.exports = 1;\n");
  const host = {
    platform: "harmony",
    engineId: clean.runtime.engineId,
    bundleFormat: "metro-js",
    runtimeId: clean.runtime.runtimeId,
    runtimeScope: "build-inputs",
    basePackageFingerprint: clean.basePackageFingerprint,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
  };
  const { sdkVersion: _sdkVersion, ...artifactHost } = host;
  const manifest = createArtifactManifest(path.join(f.root, "artifact"), {
    moduleId: "inventory_review",
    moduleVersion: "1.0.0",
    buildId: "fixture",
    ...artifactHost,
    sdkVersionRange: "^1.0.0",
    routes: ["/review"],
    entry: "index.js",
    dependencies: {},
  });
  assertHostCompatibility(manifest, host);
  f.put(`${harRoot}/BuildProfile.ets`, "export const DEBUG = false;\n");
  f.json(`${harRoot}/oh-package-lock.json5`, { path: "/new-build-machine" });
  const generated = f.run();
  assertHostCompatibility(manifest, { ...host, ...identity(generated) });
  f.put(
    `${harRoot}/src/main/ets/Native.ets`,
    "export const behavior = 'changed';\n",
  );
  assert.throws(
    () => assertHostCompatibility(manifest, { ...host, ...identity(f.run()) }),
    /Host runtimeId mismatch/,
  );
});

test("optional host entry lock presence, bytes and deletion bind both actual identities", (t) => {
  const f = fixture(t),
    missing = identity(f.run());
  const file = "apps/harmony/harmony/entry/oh-package-lock.json5";
  f.json(file, { specifiers: {}, packages: {} });
  const present = identity(f.run());
  assert.notEqual(present.runtimeId, missing.runtimeId);
  assert.notEqual(
    present.basePackageFingerprint,
    missing.basePackageFingerprint,
  );
  f.json(file, { specifiers: { "@fixture/runtime": "1.0.0" }, packages: {} });
  const changed = identity(f.run());
  assert.notEqual(changed.runtimeId, present.runtimeId);
  assert.notEqual(
    changed.basePackageFingerprint,
    present.basePackageFingerprint,
  );
  f.remove(file);
  assert.deepEqual(identity(f.run()), missing);
});

test("optional host entry lock rejects symlink, directory and FIFO before any read", (t) => {
  const f = fixture(t),
    file = "apps/harmony/harmony/entry/oh-package-lock.json5";
  const absolute = path.join(f.root, file);
  const rejected = (label) => {
    // A broken implementation must not hang the test runner by opening a FIFO.
    const child = spawnSync(
      process.execPath,
      [
        "-e",
        `require(${JSON.stringify(path.join(repo, "apps/harmony/tooling/runtime-baseline.cjs"))}).baseline(${JSON.stringify({ root: f.root, sdk: f.sdk })})`,
      ],
      { encoding: "utf8", timeout: 2000 },
    );
    assert.equal(
      child.error,
      undefined,
      `${label}: should fail closed without blocking`,
    );
    assert.equal(child.status, 1, label);
    assert.match(child.stderr, /symlink|regular|file type/i, label);
    f.remove(file);
  };
  fs.symlinkSync(path.join(f.root, "missing-lock-target"), absolute);
  rejected("dangling symlink");
  fs.mkdirSync(absolute);
  rejected("directory");
  const made = spawnSync("mkfifo", [absolute], { encoding: "utf8" });
  assert.equal(made.status, 0, `POSIX FIFO fixture: ${made.stderr}`);
  rejected("FIFO");
});

test("profile guard never treats an import in a comment as a real binding", (t) => {
  const f = fixture(t);
  f.put(
    `${harRoot}/src/main/ets/Native.ets`,
    "// import BuildProfile from './nested/Profile';\nexport const enabled = BuildProfile.DEBUG;\n",
  );
  assert.throws(() => f.run(), /BuildProfile|generated.*profile|unbound/i);
});

test("unresolved dynamic module templates cannot silently consume an excluded profile", (t) => {
  const f = fixture(t);
  const expression =
    '`../../packages/foundation-probe/harmony/Build${"Profile"}`';
  assert.equal(
    new Function(`return ${expression}`)(),
    "../../packages/foundation-probe/harmony/BuildProfile",
  );
  f.put(
    "apps/harmony/HostServices.js",
    `export const privateProfile = import(${expression});\n`,
  );
  assert.throws(
    () => f.run(),
    /BuildProfile|profile|dynamic|unbound|unsupported/i,
  );
});

test("native and CMake direct generated-profile consumption is not silently excluded", (t) => {
  const f = fixture(t);
  const missed = [];
  for (const [file, content] of [
    [
      `${harRoot}/src/main/cpp/Profile.cpp`,
      '#include <fstream>\nauto openProfile() { return std::ifstream("../../../BuildProfile.ets"); }\n',
    ],
    [
      `${harRoot}/src/main/cpp/CMakeLists.txt`,
      'file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../../../BuildProfile.ets" GENERATED_NATIVE_POLICY)\n',
    ],
  ]) {
    f.put(file, content);
    try {
      f.run();
      missed.push(file);
    } catch (error) {
      assert.match(
        error.message,
        /BuildProfile|profile|unbound|unsupported/i,
        file,
      );
    }
    f.remove(file);
  }
  assert.deepEqual(
    missed,
    [],
    "all executable profile readers must fail closed",
  );
});

test("declared OH alias is read as configuration, not a name-shaped comment", (t) => {
  const f = fixture(t);
  f.put(
    `${harRoot}/oh-package.json5`,
    `{
    /* historical example:
    name: '@comment-only/old',
    */
    name: '@actual/native-probe',
    version: '1.0.0',
  }`,
  );
  f.put(
    "apps/harmony/HostServices.js",
    'export const privateProfile = import("@actual/native-probe/BuildProfile");',
  );
  assert.throws(() => f.run(), /BuildProfile|profile|unbound|unsupported/i);
});

test("imported names renamed away and type-only declarations are not runtime profile bindings", (t) => {
  const f = fixture(t),
    file = `${harRoot}/src/main/ets/Native.ets`;
  const missed = [];
  for (const content of [
    'import { BuildProfile as Unrelated } from "./Authored"; export const enabled = BuildProfile.DEBUG;',
    'import type BuildProfile from "./Authored"; export const enabled = BuildProfile.DEBUG;',
    "interface BuildProfile { DEBUG: boolean }; export const enabled = BuildProfile.DEBUG;",
  ]) {
    f.put(file, content);
    try {
      f.run();
      missed.push(content);
    } catch (error) {
      assert.match(error.message, /BuildProfile|profile|unbound|unsupported/i);
    }
  }
  assert.deepEqual(
    missed,
    [],
    "only actual value bindings may justify excluding a compiler-global profile",
  );
});

test("explicit compiler-generated profile paths are rejected while authored nested profiles stay bound", (t) => {
  const f = fixture(t);
  f.put(
    `${harRoot}/Index.ets`,
    'import Profile from "./build/default/generated/profile/default/BuildProfile"; export const enabled = Profile.DEBUG;',
  );
  assert.throws(() => f.run(), /BuildProfile|profile|unbound|unsupported/i);
  f.put(
    `${harRoot}/nested/BuildProfile.ets`,
    "export default { DEBUG: false };\n",
  );
  f.put(
    `${harRoot}/Index.ets`,
    'import Profile from "./nested/BuildProfile"; export const enabled = Profile.DEBUG;',
  );
  const first = identity(f.run());
  f.put(
    `${harRoot}/nested/BuildProfile.ets`,
    "export default { DEBUG: true };\n",
  );
  const changed = identity(f.run());
  assert.notEqual(first.runtimeId, changed.runtimeId);
  assert.notEqual(first.basePackageFingerprint, changed.basePackageFingerprint);
});
