import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assertHostCompatibility,
  canonicalJson,
  createArtifactManifest,
  createRuntimeFingerprint,
  sha256,
  satisfiesSdkRange,
  validateArtifactDirectory,
  validateArtifactManifest,
  validateArtifactPath,
} from "./artifact-manifest.mjs";
const hash = sha256("test build inputs");
const components = Object.fromEntries(
  [
    "rn",
    "engine",
    "nativeDependencies",
    "codegen",
    "sharedDependencies",
    "configuration",
  ].map((key) => [key, sha256(key)]),
);
function fixture(t, platform = "android") {
  const directory = mkdtempSync(path.join(tmpdir(), "foundation-manifest-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const runtime = createRuntimeFingerprint(
    platform,
    "hermes-test",
    "repack-federation-js",
    components,
  );
  const metadata = {
    moduleId: "demo_a",
    moduleVersion: "1.0.0",
    buildId: "build-123",
    platform,
    engineId: runtime.engineId,
    bundleFormat: runtime.bundleFormat,
    runtimeId: runtime.runtimeId,
    runtimeScope: runtime.scope,
    basePackageFingerprint: hash,
    sdkVersionRange: ">=1.0.0 <2.0.0",
    sdkCapabilities: ["storage.kv"],
    routes: ["App"],
    entry: "entry.bundle",
    federationManifest: "mf-manifest.json",
    dependencies: {},
  };
  writeFileSync(path.join(directory, "entry.bundle"), "entry");
  writeFileSync(path.join(directory, "chunk.bundle"), "chunk");
  mkdirSync(path.join(directory, "assets"));
  writeFileSync(
    path.join(directory, "assets", "logo.png"),
    Buffer.from([0, 1, 255]),
  );
  writeFileSync(path.join(directory, "entry.bundle.map"), "{}");
  const mf = {
    name: metadata.moduleId,
    metaData: { remoteEntry: { name: metadata.entry } },
    exposes: [{ assets: { js: { sync: ["chunk.bundle"], async: [] } } }],
  };
  writeFileSync(path.join(directory, "mf-manifest.json"), JSON.stringify(mf));
  const host = { ...metadata, sdkVersion: "1.2.0" };
  return { directory, metadata, host, mf };
}
function reseal(manifest) {
  const { artifactId: _artifactId, ...payload } = manifest;
  return { ...payload, artifactId: `sha256:${sha256(canonicalJson(payload))}` };
}
for (const platform of ["android", "ios", "harmony"])
  test(`complete ${platform} artifact: files, resources, maps and host contract`, (t) => {
    const { directory, metadata, host } = fixture(t, platform);
    const manifest = createArtifactManifest(directory, metadata);
    assert.equal(manifest.files.length, 5);
    assert(
      manifest.files.some(
        (file) => file.path === "assets/logo.png" && file.size === 3,
      ),
    );
    writeFileSync(
      path.join(directory, "foundation-manifest.json"),
      JSON.stringify(manifest),
    );
    assert.equal(
      validateArtifactDirectory(directory, manifest, host).artifactId,
      manifest.artifactId,
    );
    assert.equal(
      createArtifactManifest(directory, metadata).artifactId,
      manifest.artifactId,
    );
  });
test("runtime fingerprint is deterministic, platform-specific and covers Codegen", () => {
  const a = createRuntimeFingerprint(
    "android",
    "hermes-test",
    "metro-js",
    components,
  );
  const reversed = Object.fromEntries(Object.entries(components).reverse());
  assert.equal(
    createRuntimeFingerprint("android", "hermes-test", "metro-js", reversed)
      .runtimeId,
    a.runtimeId,
  );
  assert.notEqual(
    createRuntimeFingerprint("ios", "hermes-test", "metro-js", components)
      .runtimeId,
    a.runtimeId,
  );
  assert.notEqual(
    createRuntimeFingerprint("android", "hermes-test", "metro-js", {
      ...components,
      codegen: hash,
    }).runtimeId,
    a.runtimeId,
  );
  assert.equal(a.scope, "build-inputs");
  const { codegen: _codegen, ...missing } = components;
  assert.throws(
    () =>
      createRuntimeFingerprint("android", "hermes-test", "metro-js", missing),
    /codegen/,
  );
});
test("changing content at the same version changes immutable artifact identity", (t) => {
  const { directory, metadata } = fixture(t);
  const first = createArtifactManifest(directory, metadata);
  writeFileSync(path.join(directory, "chunk.bundle"), "other");
  const second = createArtifactManifest(directory, metadata);
  assert.notEqual(first.artifactId, second.artifactId);
  assert.throws(
    () => validateArtifactDirectory(directory, first),
    /SHA-256 mismatch/,
  );
});
test("rejects changing release metadata without resealing its identity", (t) => {
  const { directory, metadata } = fixture(t);
  const manifest = createArtifactManifest(directory, metadata);
  assert.throws(
    () => validateArtifactManifest({ ...manifest, moduleVersion: "2.0.0" }),
    /artifactId/,
  );
});
test("rejects truncated artifacts", (t) => {
  const { directory, metadata } = fixture(t),
    manifest = createArtifactManifest(directory, metadata);
  writeFileSync(path.join(directory, "entry.bundle"), "");
  assert.throws(
    () => validateArtifactDirectory(directory, manifest),
    /size mismatch/,
  );
});
test("rejects missing and additional files", (t) => {
  const { directory, metadata } = fixture(t),
    manifest = createArtifactManifest(directory, metadata);
  writeFileSync(path.join(directory, "unregistered.bundle"), "extra");
  assert.throws(
    () => validateArtifactDirectory(directory, manifest),
    /unregistered/,
  );
  rmSync(path.join(directory, "unregistered.bundle"));
  rmSync(path.join(directory, "chunk.bundle"));
  assert.throws(
    () => validateArtifactDirectory(directory, manifest),
    /incomplete/,
  );
});
test("rejects omitted referenced Federation chunk even with correctly recomputed identity", (t) => {
  const { directory, metadata } = fixture(t),
    manifest = createArtifactManifest(directory, metadata);
  rmSync(path.join(directory, "chunk.bundle"));
  const omitted = reseal({
    ...manifest,
    files: manifest.files.filter((file) => file.path !== "chunk.bundle"),
  });
  assert.throws(
    () => validateArtifactDirectory(directory, omitted),
    /Missing referenced file/,
  );
});
test("rejects Federation identity and entry mismatch", (t) => {
  const { directory, metadata, mf } = fixture(t);
  writeFileSync(
    path.join(directory, "mf-manifest.json"),
    JSON.stringify({ ...mf, name: "demo_b" }),
  );
  assert.throws(
    () => createArtifactManifest(directory, metadata),
    /identity mismatch/,
  );
  writeFileSync(
    path.join(directory, "mf-manifest.json"),
    JSON.stringify({
      ...mf,
      metaData: { remoteEntry: { name: "chunk.bundle" } },
    }),
  );
  assert.throws(
    () => createArtifactManifest(directory, metadata),
    /entry does not match/,
  );
});
test("rejects directory entries and symlinks even if the link targets a file inside root", (t) => {
  const { directory, metadata } = fixture(t);
  symlinkSync(
    path.join(directory, "entry.bundle"),
    path.join(directory, "alias.bundle"),
  );
  assert.throws(
    () => createArtifactManifest(directory, metadata),
    /Symbolic link/,
  );
});
test("rejects escape and ambiguous portable file paths", () => {
  for (const file of [
    "../entry.bundle",
    "/entry.bundle",
    "a/../../b",
    "a//b",
    "./entry.bundle",
    "a\\b",
    "C:/b",
    "a/%2e%2e/b",
    "a?token=1",
    "a#fragment",
    "a\u0000b",
  ])
    assert.throws(() => validateArtifactPath(file), /unsafe/);
});
test("rejects duplicates, negative size, and fake runtime IDs", (t) => {
  const { directory, metadata } = fixture(t),
    manifest = createArtifactManifest(directory, metadata);
  assert.throws(
    () =>
      validateArtifactManifest(
        reseal({ ...manifest, files: [...manifest.files, manifest.files[0]] }),
      ),
    /Duplicate/,
  );
  assert.throws(
    () =>
      validateArtifactManifest(
        reseal({
          ...manifest,
          files: [
            { ...manifest.files[0], size: -1 },
            ...manifest.files.slice(1),
          ],
        }),
      ),
    /file.size/,
  );
  assert.throws(
    () =>
      createArtifactManifest(directory, { ...metadata, runtimeId: "rn-0.84" }),
    /runtimeId/,
  );
  assert.throws(
    () =>
      createArtifactManifest(directory, {
        ...metadata,
        runtimeScope: "device-validated",
      }),
    /runtimeScope/,
  );
  assert.throws(
    () => createArtifactManifest(directory, { ...metadata, platform: "ohos" }),
    /platform/,
  );
  assert.throws(
    () =>
      createArtifactManifest(directory, {
        ...metadata,
        bundleFormat: "unknown",
      }),
    /bundleFormat/,
  );
});
test("rejects all cross-runtime and cross-platform host mismatches before loading", (t) => {
  const { directory, metadata, host } = fixture(t),
    manifest = createArtifactManifest(directory, metadata);
  for (const [field, changed] of Object.entries({
    platform: "ios",
    engineId: "another-engine",
    bundleFormat: "hermes-bytecode",
    runtimeId: `android:sha256:${hash}`,
    runtimeScope: "device-validated",
    basePackageFingerprint: sha256("other-base"),
  }))
    assert.throws(
      () => assertHostCompatibility(manifest, { ...host, [field]: changed }),
      new RegExp(field),
    );
});
test("rejects missing capabilities, SDK range and module dependency mismatch", (t) => {
  const { directory, metadata, host } = fixture(t),
    manifest = createArtifactManifest(directory, {
      ...metadata,
      dependencies: { demo_b: "2.0.0" },
    });
  assert.throws(
    () => assertHostCompatibility(manifest, { ...host, sdkCapabilities: [] }),
    /capability/,
  );
  assert.throws(
    () => assertHostCompatibility(manifest, { ...host, sdkVersion: "2.0.0" }),
    /SDK version/,
  );
  assert.throws(
    () =>
      assertHostCompatibility(manifest, {
        ...host,
        modules: { demo_b: "1.0.0" },
      }),
    /dependency/,
  );
  assert.equal(
    assertHostCompatibility(manifest, {
      ...host,
      modules: { demo_b: "2.0.0" },
    }),
    true,
  );
});
test("rejects absent or out of range OS API", (t) => {
  const { directory, metadata, host } = fixture(t),
    manifest = createArtifactManifest(directory, {
      ...metadata,
      osApiRange: { min: 12, max: 15 },
    });
  for (const osApi of [undefined, 11, 16])
    assert.throws(
      () => assertHostCompatibility(manifest, { ...host, osApi }),
      /OS API/,
    );
  assert.equal(assertHostCompatibility(manifest, { ...host, osApi: 12 }), true);
});
test("SDK semver ranges use numeric ordering and reject unsupported/prerelease syntax", () => {
  assert(satisfiesSdkRange("1.10.0", ">=1.2.0 <2.0.0"));
  assert(satisfiesSdkRange("1.3.0", "^1.2.0"));
  assert(!satisfiesSdkRange("0.3.0", "^0.2.3"));
  assert(!satisfiesSdkRange("1.3.0", "~1.2.0"));
  assert(satisfiesSdkRange("1.2.3", "1.2.3"));
  assert(satisfiesSdkRange("1.2.3", "*"));
  assert.throws(() => satisfiesSdkRange("1.2.3", "1.x"), /Unsupported/);
  assert.throws(() => satisfiesSdkRange("1.2.3-beta", "*"), /stable semver/);
});

test("rejects unsafe semver integers and prevents inherited dependency lookup", (t) => {
  assert.throws(
    () => satisfiesSdkRange("9007199254740992.0.0", "*"),
    /safe integer/,
  );
  assert.throws(
    () => satisfiesSdkRange("1.0.0", "9007199254740992.0.0"),
    /safe integer/,
  );
  assert.throws(
    () => satisfiesSdkRange("1.0.0", "^9007199254740991.0.0"),
    /safe integer/,
  );
  const { directory, metadata, host } = fixture(t);
  const manifest = createArtifactManifest(directory, {
    ...metadata,
    dependencies: { inherited: "1.0.0" },
  });
  assert.throws(
    () =>
      assertHostCompatibility(manifest, {
        ...host,
        modules: Object.create({ inherited: "1.0.0" }),
      }),
    /dependency/,
  );
});
test("rejects malformed Federation asset arrays and directory entries", (t) => {
  const { directory, metadata, mf } = fixture(t);
  assert.throws(
    () => createArtifactManifest(directory, { ...metadata, entry: "assets" }),
    /Missing referenced file/,
  );
  writeFileSync(
    path.join(directory, "mf-manifest.json"),
    JSON.stringify({ ...mf, exposes: [{ assets: { js: { sync: null } } }] }),
  );
  assert.throws(
    () => createArtifactManifest(directory, metadata),
    /asset list/,
  );
});
test("published schema paths/platform enums agree with procedural contract", async () => {
  const { readFileSync } = await import("node:fs");
  const schema = JSON.parse(
    readFileSync(
      new URL("./artifact-manifest.schema.json", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(schema.properties.platform.enum, [
    "android",
    "ios",
    "harmony",
  ]);
  assert.deepEqual(schema.properties.bundleFormat.enum, [
    "repack-federation-js",
    "metro-js",
    "hermes-bytecode",
  ]);
  const rule = new RegExp(schema.properties.entry.pattern);
  for (const file of [
    "a",
    "entry.bundle",
    "assets/logo@2x.png",
    "assets/a-b.png",
  ]) {
    assert(rule.test(file));
    assert.equal(validateArtifactPath(file), file);
  }
  for (const file of [
    ".",
    "..",
    "../a",
    "/a",
    "a/",
    "a//b",
    "a/../b",
    "a\\b",
    "a%2fb",
    "a?x",
    "a#x",
    "C:/b",
  ]) {
    assert(!rule.test(file), file);
    assert.throws(() => validateArtifactPath(file));
  }
});
