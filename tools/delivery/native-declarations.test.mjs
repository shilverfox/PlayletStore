import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  readPodDeclarations,
  podRequestedVersion,
  validateExternalNativeRegistry,
  registeredExternalNative,
} from "./native-declarations.mjs";
import { buildBom, serializeBom } from "./bom.mjs";
import { root } from "./catalog.mjs";

test("Pod metadata pins are read without evaluating Ruby", () => {
  const deps = { "@foundation/native-storage": "1.2.3" };
  for (const expression of [
    "'1.2.3'",
    "'= 1.2.3'",
    '"= #{metadata["dependencies"]["@foundation/native-storage"]}"',
    "metadata.fetch('dependencies').fetch('@foundation/native-storage')",
  ])
    assert.equal(podRequestedVersion(expression, deps), "1.2.3");
  for (const expression of [
    'system("touch /tmp/no")',
    "metadata.fetch('devDependencies').fetch('x')",
    "metadata.fetch('dependencies').fetch('missing')",
    "metadata.fetch('dependencies').fetch('@foundation/native-storage'); run()",
  ])
    assert.equal(podRequestedVersion(expression, deps), null);
});

test("native-only CocoaPods pin has explicit distribution, provenance and license without a fake npm wrapper", () => {
  const pin = {
    version: "1.12.2",
    source: "https://github.com/microsoft/plcrashreporter",
    license: "MIT",
  };
  const item = {
    externalNativeDependencies: { iosPods: { PLCrashReporter: pin } },
  };
  validateExternalNativeRegistry(item, {});
  assert.deepEqual(
    registeredExternalNative(item, {}, "iosPods", "PLCrashReporter"),
    { name: "PLCrashReporter", distribution: "cocoapods", ...pin },
  );
  for (const bad of [
    { ...pin, version: "^1.12.2" },
    { ...pin, version: 1 },
    { ...pin, source: "http://example.invalid" },
    { ...pin, source: "https://user:secret@example.invalid" },
    { ...pin, source: "https://example.invalid/?token=secret" },
    { ...pin, license: "" },
    { ...pin, unreviewed: true },
  ])
    assert.throws(() =>
      validateExternalNativeRegistry(
        { externalNativeDependencies: { iosPods: { PLCrashReporter: bad } } },
        {},
      ),
    );
  assert.throws(() =>
    validateExternalNativeRegistry(
      {
        externalNativeDependencies: {
          androidProjects: { PLCrashReporter: pin },
        },
      },
      {},
    ),
  );
});
test("subspec dependencies retain their owner and reject unknown variables or duplicate scopes", () => {
  const parsed = readPodDeclarations(
    "s.dependency 'React-Core'\ns.subspec 'Scanner' do |v|\nv.dependency 'Permissions/Camera', '= 1.2.3'\nend\ns.subspec 'Bridge' do |v|\nv.dependency 'Own/Scanner'\nend",
    "fixture",
  );
  assert.deepEqual(parsed.subspecs, ["Scanner", "Bridge"]);
  assert.deepEqual(parsed.dependencies[1], {
    name: "Permissions/Camera",
    expression: "'= 1.2.3'",
    subspec: "Scanner",
  });
  assert.equal(parsed.dependencies[2].subspec, "Bridge");
  for (const source of [
    "v.dependency 'Escaped'",
    "s.subspec 'A' do |v|\nx.dependency 'Wrong'\nend",
    "s.subspec 'A' do |v|\nend\ns.subspec 'A' do |v|\nend",
    "s.dependency dynamic()",
  ])
    assert.throws(() => readPodDeclarations(source, "fixture"), /Unsupported/);
});
test("external native mappings require an exact matching npm pin and reviewed platform", () => {
  const item = {
    name: "fixture",
    externalNativeDependencies: {
      androidProjects: { callstack_repack: "@callstack/repack" },
    },
  };
  validateExternalNativeRegistry(item, {
    peerDependencies: { "@callstack/repack": "5.4.2" },
  });
  for (const manifest of [
    {},
    { peerDependencies: { "@callstack/repack": "^5.4.2" } },
    {
      dependencies: { "@callstack/repack": "5.4.2" },
      peerDependencies: { "@callstack/repack": "5.4.3" },
    },
  ])
    assert.throws(
      () => validateExternalNativeRegistry(item, manifest),
      /Unpinned/,
    );
  assert.throws(
    () =>
      validateExternalNativeRegistry(
        { externalNativeDependencies: { dynamic: { anything: "x" } } },
        {},
      ),
    /Invalid/,
  );
});

// Use current declaration inputs, not the intentionally unrefreshed release BOM.
// This checks graph accounting, not binary/native build qualification.
test("current DevTools BOM accounts for scanner Maven pins, Pod subspecs and explicit Repack pairs", () => {
  const bom = buildBom(),
    p = bom.packages.find((p) => p.name === "@foundation/native-debug");
  assert.equal(serializeBom(buildBom()), serializeBom(bom));
  assert.equal(
    p.native.android.dependencies.find((d) => d.project === ":callstack_repack")
      .selected.name,
    "@callstack/repack",
  );
  const scanner = p.native.android.subprojects.find(
    (d) => d.name === "foundation-native-debug-scanner",
  );
  assert(
    scanner.dependencies.some(
      (d) => d.artifact === "androidx.camera:camera-view:1.4.2",
    ),
  );
  assert(bom.generation.sources.some((s) => s.path === scanner.buildFile));
  assert(
    p.native.ios.dependencies.some(
      (d) =>
        d.subspec === "Scanner" &&
        d.name === "FoundationNativePermissions/HostVariants",
    ),
  );
  assert(
    p.native.ios.dependencies.some(
      (d) =>
        d.name === "callstack-repack" &&
        d.selected.name === "@callstack/repack" &&
        d.requested === "5.4.2",
    ),
  );
});
test("unknown native subspecs, unpinned external Pods and scanner projects fail closed", () => {
  const bom = buildBom(),
    base = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-native-bom-"));
  try {
    // Native API files are catalog validation inputs even when they do not
    // declare BOM dependencies. Include them so each mutation reaches its gate.
    const inputs = new Set(bom.generation.sources.map((source) => source.path));
    const catalogInputs = JSON.parse(
      fs.readFileSync(path.join(root, "foundation.packages.json"), "utf8"),
    );
    for (const item of catalogInputs.packages)
      for (const file of item.nativeApiFiles ?? [])
        inputs.add(path.posix.join(item.directory, file));
    for (const source of inputs) {
      const destination = path.join(base, source);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(path.join(root, source), destination);
    }
    const pod = path.join(
        base,
        "packages/foundation-native-debug/FoundationNativeDebug.podspec",
      ),
      original = fs.readFileSync(pod, "utf8");
    fs.writeFileSync(
      pod,
      original.replace(
        "FoundationNativePermissions/HostVariants",
        "FoundationNativePermissions/Unregistered",
      ),
    );
    assert.throws(() => buildBom({ base }), /Unregistered Pod/);
    fs.writeFileSync(
      pod,
      original.replace("'callstack-repack', '= 5.4.2'", "'callstack-repack'"),
    );
    assert.throws(() => buildBom({ base }), /exact native pin/);
    fs.writeFileSync(pod, original);
    const catalogPath = path.join(base, "foundation.packages.json"),
      catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    delete catalog.packages.find((p) => p.name === "@foundation/native-debug")
      .nativeAndroidSubprojects;
    fs.writeFileSync(catalogPath, JSON.stringify(catalog));
    assert.throws(() => buildBom({ base }), /Unregistered native Gradle/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
