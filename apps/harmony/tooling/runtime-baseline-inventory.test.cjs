const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const {
  baseline,
  platformSourceRecords,
  digest,
} = require("./runtime-baseline.cjs");
test("legacy baseline refuses Production before reading missing graph or SDK", () => {
  assert.throws(
    () => baseline({ root: "/intentionally/missing", profile: "production" }),
    /Production HAP runtime baseline unsupported/,
  );
  const cli = spawnSync(
    process.execPath,
    [path.join(__dirname, "runtime-baseline.cjs"), "--profile", "production"],
    { encoding: "utf8" },
  );
  assert.equal(cli.status, 1);
  assert.equal(cli.stdout, "");
  assert.match(cli.stderr, /Production HAP runtime baseline unsupported/);
});
test("actual inventory binds shared, internal, production and independent HAR source mutations", (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-authored-inventory-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = [
    "apps/harmony/harmony/entry/src/main/ets/foundation/Identity.ets",
    "apps/harmony/harmony/entry/src/internal/ets/foundation/Debug.ets",
    "apps/harmony/harmony/entry/src/production/module.json5",
    "packages/foundation-connectivity/harmony/src/main/ets/Connectivity.ets",
    "packages/foundation-native-files/harmony/src/main/ets/FoundationFiles.ets",
    "packages/foundation-native-app-info/harmony/src/main/ets/FoundationAppInfo.ets",
    "packages/foundation-native-lifecycle/harmony/src/main/ets/FoundationLifecycle.ets",
    "packages/foundation-native-security/harmony/src/main/ets/HuksStateSeal.ets",
    "packages/foundation-native-boot/harmony/src/main/ets/FoundationBoot.ets",
  ];
  for (const file of paths) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "initial authored input");
  }
  assert.deepEqual(
    platformSourceRecords(root)
      .map((x) => x.path)
      .sort(),
    paths.slice().sort(),
  );
  let before = digest(platformSourceRecords(root));
  for (const file of paths) {
    fs.appendFileSync(path.join(root, file), " changed");
    const after = digest(platformSourceRecords(root));
    assert.notEqual(after, before, file);
    before = after;
  }
  // Generated rawfile payload and build caches are deliberately outside authored
  // compatibility inputs. This does not certify their actual packaged contents.
  const omitted = path.join(
    root,
    "apps/harmony/harmony/entry/src/main/resources/rawfile/generated.js",
  );
  fs.mkdirSync(path.dirname(omitted), { recursive: true });
  fs.writeFileSync(omitted, "generated payload");
  assert.equal(digest(platformSourceRecords(root)), before);
  fs.symlinkSync(
    path.join(root, paths[0]),
    path.join(root, "apps/harmony/harmony/entry/src/main/linked.ets"),
  );
  assert.throws(() => platformSourceRecords(root), /Unexpected source symlink/);
});
test("current authored inventory includes actual moved source sets and capability library", () => {
  const root = path.resolve(__dirname, "../../.."),
    list = platformSourceRecords(root).map((x) => x.path);
  assert(
    list.some((x) =>
      x.includes("/src/internal/ets/foundation/FoundationDebug.ets"),
    ),
  );
  assert(list.some((x) => x.includes("/src/production/module.json5")));
  assert(
    list.some((x) => x.startsWith("packages/foundation-connectivity/harmony/")),
  );
  for (const relative of [
    "Index.ets",
    "src/main/ets/FoundationFiles.ets",
    "src/main/ets/FilesBuildPolicy.ets",
    "src/main/ets/FoundationFileError.ets",
    "src/main/ets/FoundationFilesPackage.ets",
    "src/main/cpp/FoundationFilesPackage.h",
  ])
    assert(
      list.includes("packages/foundation-native-files/harmony/" + relative),
      relative,
    );
  for (const relative of [
    "Index.ets",
    "src/main/ets/FoundationAppInfo.ets",
    "src/main/ets/FoundationAppInfoPackage.ets",
    "src/main/cpp/FoundationAppInfoPackage.h",
  ])
    assert(
      list.includes("packages/foundation-native-app-info/harmony/" + relative),
      relative,
    );
  for (const relative of [
    "Index.ets",
    "src/main/ets/FoundationLifecycle.ets",
    "src/main/ets/FoundationLifecyclePackage.ets",
    "src/main/cpp/FoundationLifecyclePackage.h",
  ])
    assert(
      list.includes("packages/foundation-native-lifecycle/harmony/" + relative),
      relative,
    );
  for (const relative of [
    "Index.ets",
    "src/main/ets/FoundationSecurity.ets",
    "src/main/ets/HuksCredentialStore.ets",
    "src/main/ets/HuksStateSeal.ets",
    "src/main/ets/FoundationSecurityError.ets",
    "src/main/ets/FoundationSecurityPackage.ets",
    "src/main/cpp/FoundationSecurityPackage.h",
  ])
    assert(
      list.includes("packages/foundation-native-security/harmony/" + relative),
      relative,
    );
});

const vendorFiles = [
  "archives/curl-8.22.0.tar.xz",
  "archives/mbedtls-3.6.7.tar.bz2",
  "archives/mbedtls-3.6.7-sha256sum.txt",
  "cacert.pem",
  "licenses/curl-COPYING",
  "licenses/mbedtls-LICENSE",
  "licenses/Mozilla-MPL-2.0.txt",
  "sources.json",
];
test("actual HTTP inventory hashes every delivered archive, CA, license and provenance byte", () => {
  const root = path.resolve(__dirname, "../../.."),
    rows = platformSourceRecords(root),
    byPath = new Map(rows.map((row) => [row.path, row.sha256]));
  for (const suffix of vendorFiles) {
    const relative = "packages/foundation-native-http/vendor/" + suffix;
    assert.equal(
      byPath.get(relative),
      createHash("sha256")
        .update(fs.readFileSync(path.join(root, relative)))
        .digest("hex"),
      relative,
    );
  }
  assert.equal(
    rows.filter((row) =>
      row.path.startsWith("packages/foundation-native-http/vendor/"),
    ).length,
    vendorFiles.length,
  );
});
test("actual inventory changes for same-length binary/archive/CA/license mutations without changing the manifest", (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-vendor-inventory-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const entry = path.join(root, "apps/harmony/harmony/entry/src/main");
  fs.mkdirSync(entry, { recursive: true });
  const module = path.join(root, "packages/foundation-native-http/harmony");
  fs.mkdirSync(module, { recursive: true });
  fs.writeFileSync(path.join(module, "Index.ets"), "export {};");
  const vendor = path.join(root, "packages/foundation-native-http/vendor");
  for (const [i, suffix] of vendorFiles.entries()) {
    const file = path.join(vendor, suffix);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      suffix === "sources.json"
        ? Buffer.from('{"sources":[]}')
        : Buffer.from([0, 255, 128, i, 4, 5]),
    );
  }
  const manifest = fs.readFileSync(path.join(vendor, "sources.json"));
  let prior = digest(platformSourceRecords(root));
  for (const suffix of vendorFiles) {
    const file = path.join(vendor, suffix),
      bytes = fs.readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    fs.writeFileSync(file, bytes);
    const after = digest(platformSourceRecords(root));
    assert.notEqual(after, prior, suffix);
    prior = after;
    if (suffix !== "sources.json")
      assert.deepEqual(
        fs.readFileSync(path.join(vendor, "sources.json")),
        manifest,
      );
  }
  const added = path.join(vendor, "licenses/new-upstream-NOTICE");
  fs.writeFileSync(added, "new notice");
  assert.notEqual(digest(platformSourceRecords(root)), prior);
  prior = digest(platformSourceRecords(root));
  fs.unlinkSync(added);
  assert.notEqual(digest(platformSourceRecords(root)), prior);
  // A capability added later gets the same conservative authored/vendor coverage.
  const next = path.join(root, "packages/foundation-new/harmony");
  fs.mkdirSync(next, { recursive: true });
  const nextVendor = path.join(root, "packages/foundation-new/vendor");
  fs.mkdirSync(nextVendor);
  fs.writeFileSync(path.join(nextVendor, "native.a"), "new archive");
  assert(
    platformSourceRecords(root).some(
      (row) => row.path === "packages/foundation-new/vendor/native.a",
    ),
  );
});
test("HTTP vendor source symlinks fail closed instead of hashing data outside the native package", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harmony-vendor-link-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "apps/harmony/harmony/entry/src"), {
    recursive: true,
  });
  const module = path.join(root, "packages/foundation-native-http/harmony");
  fs.mkdirSync(module, { recursive: true });
  const vendor = path.join(root, "packages/foundation-native-http/vendor");
  fs.mkdirSync(vendor);
  const outside = path.join(root, "outside");
  fs.writeFileSync(outside, "not a package source");
  fs.symlinkSync(outside, path.join(vendor, "cacert.pem"));
  assert.throws(() => platformSourceRecords(root), /Unexpected source symlink/);
  fs.unlinkSync(path.join(vendor, "cacert.pem"));
  fs.rmdirSync(vendor);
  fs.symlinkSync(path.dirname(outside), vendor);
  assert.throws(() => platformSourceRecords(root), /Unexpected source symlink/);
});

const { createBaselineFixture } = require("./runtime-baseline-fixture.cjs");
const identity = (r) => ({
  runtimeId: r.runtime.runtimeId,
  basePackageFingerprint: r.basePackageFingerprint,
});
test("separate Harmony test source sets never enter production fingerprints or runtime path checks", (t) => {
  const f = createBaselineFixture(t),
    clean = f.run();
  const paths = [
    f.nativeRoot + "src/test/diagnostics.test.mjs",
    f.nativeRoot + "src/ohosTest/ets/Probe.ets",
    "apps/harmony/harmony/entry/src/test/Probe.mjs",
    "apps/harmony/harmony/entry/src/ohosTest/ets/Probe.ets",
  ];
  const source =
    "const modulePath = './BuildProfile'; void import(modulePath);";
  for (const file of paths) f.put(file, source);
  const withTests = f.run();
  assert.deepEqual(identity(withTests), identity(clean));
  assert(
    paths.every(
      (file) =>
        !withTests.evidence.inputs.nativeDependencies.some(
          (row) => row.path === file,
        ),
    ),
  );
  for (const file of paths) {
    f.put(file, source + "\n// test-only mutation " + file);
    assert.deepEqual(identity(f.run()), identity(clean), file);
  }
  for (const file of [
    f.nativeRoot + "src/main/ets/Probe.ets",
    f.nativeRoot + "src/main/ets/test/Probe.ets",
    "apps/harmony/harmony/entry/src/internal/ets/Probe.ets",
    "apps/harmony/harmony/entry/src/production/ets/Probe.ets",
  ]) {
    f.put(file, source);
    assert.throws(() => f.run(), /Unsupported dynamic module path/, file);
    f.remove(file);
  }
});
test("test source-set exclusion does not omit delivered vendor bytes with the same directory names", (t) => {
  const f = createBaselineFixture(t),
    clean = f.run();
  const file = "packages/foundation-probe/vendor/src/test/cacert.pem";
  f.put(file, "delivered vendor data");
  const added = f.run();
  assert.notDeepEqual(identity(added), identity(clean));
  assert(
    added.evidence.inputs.nativeDependencies.some((row) => row.path === file),
  );
  f.put(file, "different vendor data");
  assert.notDeepEqual(identity(f.run()), identity(added));
});
test("HAR generated metadata lifecycle is diagnostic evidence without changing either actual baseline identity", (t) => {
  const f = createBaselineFixture(t),
    clean = f.run();
  const absent = clean.evidence.provenance?.harGeneratedMetadata;
  assert.equal(clean.inventoryPolicyVersion, 2);
  assert.equal(absent.files.length, 2);
  assert(absent.files.every((row) => row.present === false));
  for (const file of ["BuildProfile.ets", "oh-package-lock.json5"]) {
    const p = f.nativeRoot + file;
    f.put(
      p,
      file === "BuildProfile.ets"
        ? "export const DEBUG=false;"
        : '{"dependency":"file:/machineA/rnoh.har"}',
    );
    const created = f.run();
    assert.deepEqual(identity(created), identity(clean));
    const evidence =
      created.evidence.provenance.harGeneratedMetadata.files.find(
        (row) => row.path === p,
      );
    assert.equal(evidence.present, true);
    assert.equal(
      evidence.sha256,
      createHash("sha256")
        .update(fs.readFileSync(path.join(f.root, p)))
        .digest("hex"),
    );
    assert(
      !created.evidence.inputs.nativeDependencies.some((row) => row.path === p),
    );
    f.put(
      p,
      file === "BuildProfile.ets"
        ? "export const DEBUG=true;"
        : '{"dependency":"file:/machineB/rnoh.har"}',
    );
    const mutated = f.run();
    assert.deepEqual(identity(mutated), identity(clean));
    assert.notDeepEqual(
      mutated.evidence.provenance,
      created.evidence.provenance,
    );
    f.remove(p);
    const removed = f.run();
    assert.deepEqual(identity(removed), identity(clean));
    assert.deepEqual(removed.evidence.provenance, clean.evidence.provenance);
  }
});
test("only first-party HAR root generated basenames are excluded; same names elsewhere remain inputs", (t) => {
  const f = createBaselineFixture(t);
  const included = [
    f.nativeRoot + "src/main/ets/BuildProfile.ets",
    f.nativeRoot + "src/oh-package-lock.json5",
    f.nativeRoot + "BuildProfile.ets.map",
    "apps/harmony/harmony/entry/src/main/ets/BuildProfile.ets",
    "apps/harmony/harmony/entry/src/main/oh-package-lock.json5",
  ];
  for (const file of included) f.put(file, "authored input");
  f.put(f.nativeRoot + "BuildProfile.ets", "export const DEBUG=false;");
  f.put(f.nativeRoot + "oh-package-lock.json5", "{}");
  const rows = platformSourceRecords(f.root).map((row) => row.path);
  for (const file of included) assert(rows.includes(file), file);
  assert(!rows.includes(f.nativeRoot + "BuildProfile.ets"));
  assert(!rows.includes(f.nativeRoot + "oh-package-lock.json5"));
});
test("generated metadata policy retains native/vendor/configuration/host-lock, authored Core provenance and compiled Core input sensitivity", (t) => {
  const f = createBaselineFixture(t),
    clean = f.run();
  for (const file of [
    f.nativeRoot + "src/main/ets/Native.ets",
    f.nativeRoot + "build-profile.json5",
    f.nativeRoot + "oh-package.json5",
    f.nativeRoot + "README.md",
    "packages/foundation-probe/vendor/archive.tar.xz",
    "apps/harmony/harmony/oh-package-lock.json5",
    "apps/harmony/harmony/entry/build-profile.json5",
    "packages/foundation-core/src/index.ts",
    "packages/foundation-core/dist/index.js",
  ]) {
    const before = fs.readFileSync(path.join(f.root, file));
    f.put(file, Buffer.concat([before, Buffer.from(" changed")]));
    const changed = f.run();
    assert.notEqual(changed.runtime.runtimeId, clean.runtime.runtimeId, file);
    assert.notEqual(
      changed.basePackageFingerprint,
      clean.basePackageFingerprint,
      file,
    );
    f.put(file, before);
    assert.deepEqual(identity(f.run()), identity(clean));
  }
  assert.throws(
    () => f.run({ profile: "production" }),
    /Production HAP runtime baseline unsupported/,
  );
});
test("unbound HAR BuildProfile imports/reexports and private host imports are refused, while bound nested and app profiles remain inputs", (t) => {
  const f = createBaselineFixture(t),
    library = f.nativeRoot + "Index.ets",
    host = "apps/harmony/HostServices.js",
    oldLibrary = fs.readFileSync(path.join(f.root, library)),
    oldHost = fs.readFileSync(path.join(f.root, host));
  for (const code of [
    "import p from 'BuildProfile';",
    "export {DEBUG} from './BuildProfile';",
    String.raw`import p from './Build\u0050rofile';`,
    String.raw`void import('./Build\u0050rofile');`,
  ]) {
    f.put(library, code);
    assert.throws(() => f.run(), /Unbound.*BuildProfile/, code);
    f.put(library, oldLibrary);
  }
  for (const code of [
    "import p from '../../packages/foundation-probe/harmony/BuildProfile';",
    String.raw`import p from '../../packages/foundation-probe/harmony/Build\u0050rofile';`,
    "import p from '@foundation/probe/BuildProfile';",
  ]) {
    f.put(host, code);
    assert.throws(() => f.run(), /Unbound.*BuildProfile/, code);
    f.put(host, oldHost);
  }
  f.put(host, "import p from 'BuildProfile';");
  assert.doesNotThrow(() => f.run());
  f.put(host, oldHost);
  f.put(
    f.nativeRoot + "src/main/ets/BuildProfile.ets",
    "export const DEBUG=false;",
  );
  f.put(library, "export {DEBUG} from './src/main/ets/BuildProfile';");
  assert.doesNotThrow(() => f.run());
});

test("profile bindings ignore comments and unrelated string literals; runtime computed loads fail closed", (t) => {
  const f = createBaselineFixture(t),
    file = f.nativeRoot + "Index.ets";
  for (const source of [
    "// import BuildProfile from './authored';\nexport const enabled = BuildProfile.DEBUG;",
    "const note = \"import BuildProfile from './authored';\"; export const enabled = BuildProfile.DEBUG;",
    "export const profile = import(`./Build${'Profile'}`);",
    "const path = './authored'; export const profile = require(path);",
    "export const enabled = `${BuildProfile.DEBUG}`;",
  ]) {
    f.put(file, source);
    assert.throws(() => f.run(), /BuildProfile|dynamic|profile/i, source);
  }
  f.put(
    file,
    "import BuildProfile from './src/main/ets/AuthoredProfile'; export const enabled = BuildProfile.DEBUG;",
  );
  f.put(
    f.nativeRoot + "src/main/ets/AuthoredProfile.ets",
    "export default { DEBUG: false };",
  );
  assert.doesNotThrow(() => f.run());
});

test("native and CMake profile readers require a future explicitly bound policy", (t) => {
  const f = createBaselineFixture(t);
  for (const [name, source] of [
    [
      "Reader.cpp",
      'auto profile = std::ifstream("../../../BuildProfile.ets");',
    ],
    [
      "CMakeLists.txt",
      'file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../../../BuildProfile.ets" POLICY)',
    ],
    ["Profile.h", "const bool enabled = BuildProfile.DEBUG;"],
  ]) {
    const file = f.nativeRoot + "src/main/cpp/" + name;
    f.put(file, source);
    assert.throws(() => f.run(), /Unsupported native.*BuildProfile/);
    f.remove(file);
  }
});

test("optional host entry lock is an identity input and rejects nonregular objects before read", (t) => {
  const f = createBaselineFixture(t),
    file = "apps/harmony/harmony/entry/oh-package-lock.json5";
  const absent = identity(f.run());
  f.put(file, '{"specifiers":{},"packages":{}}');
  const present = f.run();
  assert(
    present.evidence.inputs.nativeDependencies.some((row) => row.path === file),
  );
  assert.notEqual(identity(present).runtimeId, absent.runtimeId);
  assert.notEqual(
    identity(present).basePackageFingerprint,
    absent.basePackageFingerprint,
  );
  f.put(file, '{"specifiers":{"dep":"1"},"packages":{}}');
  assert.notDeepEqual(identity(f.run()), identity(present));
  f.remove(file);
  assert.deepEqual(identity(f.run()), absent);
  const absolute = path.join(f.root, file);
  fs.mkdirSync(absolute);
  assert.throws(() => f.run(), /regular.*lock file/i);
  f.remove(file);
  fs.symlinkSync(path.join(f.root, "missing-lock"), absolute);
  assert.throws(() => f.run(), /symlink/i);
});

test("HAR compiler-generated BuildProfile paths stay unbound even with another imported name", (t) => {
  const f = createBaselineFixture(t),
    file = f.nativeRoot + "Index.ets";
  for (const source of [
    "import BP from './build/default/generated/profile/default/BuildProfile'; export const enabled = BP.DEBUG;",
    "export { DEBUG } from '@foundation/probe/build/default/generated/profile/default/BuildProfile.ets';",
    "import BP from './.hvigor/profile/BuildProfile';",
  ]) {
    f.put(file, source);
    assert.throws(() => f.run(), /Unbound.*BuildProfile/);
  }
  f.put(
    file,
    "import BP from './src/main/ets/BuildProfile'; export const enabled = BP.DEBUG;",
  );
  f.put(
    f.nativeRoot + "src/main/ets/BuildProfile.ets",
    "export default { DEBUG: false };",
  );
  assert.doesNotThrow(() => f.run());
});
