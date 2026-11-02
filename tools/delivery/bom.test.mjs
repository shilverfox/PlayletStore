import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildBom,
  checkBom,
  parseNativeManifest,
  serializeBom,
} from "./bom.mjs";
import { root } from "./catalog.mjs";

const baseline = JSON.parse(
  fs.readFileSync(path.join(root, "foundation.bom.json"), "utf8"),
);
const byName = (bom, name) => bom.packages.find((p) => p.name === name);
function fixture(work) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-bom-contract-"),
  );
  try {
    // Catalog validation also requires the registered native API files to exist.
    // They are contract inputs, not additional BOM dependency declarations.
    const catalog = JSON.parse(
      fs.readFileSync(path.join(root, "foundation.packages.json"), "utf8"),
    );
    const inputs = new Set(
      baseline.generation.sources.map((source) => source.path),
    );
    for (const item of catalog.packages)
      for (const file of item.nativeApiFiles ?? [])
        inputs.add(path.posix.join(item.directory, file));
    for (const source of inputs) {
      const destination = path.join(base, source);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(path.join(root, source), destination);
    }
    return work(base);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}
function json(base, relative, change) {
  const file = path.join(base, relative),
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  change(value);
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

test("BOM regenerates deterministically from all43 actual manifests without altering products", () => {
  const actual = buildBom();
  assert.equal(actual.packageCount, 43);
  assert.equal(actual.packages.length, 43);
  assert.equal(new Set(actual.packages.map((p) => p.name)).size, 43);
  assert.equal(serializeBom(actual), serializeBom(baseline));
  assert.equal(serializeBom(buildBom()), serializeBom(actual));
  assert.equal(
    byName(actual, "@foundation/native-debug").kind,
    "js-and-native-source",
  );
  assert.equal(
    byName(actual, "@foundation/native-debug").native.ios.name,
    "FoundationNativeDebug",
  );
  assert.equal(
    byName(actual, "@foundation/native-debug").native.android.subprojects[0]
      .name,
    "foundation-native-debug-scanner",
  );
  assert.equal(
    byName(actual, "@foundation/native-consumer").version,
    JSON.parse(
      fs.readFileSync(
        path.join(root, "tools/native-consumer/package.json"),
        "utf8",
      ),
    ).version,
  );
  assert.equal(
    byName(actual, "@foundation/federation-build").version,
    "0.1.0-next.3",
  );
  assert.equal(
    byName(actual, "@foundation/native-consumer").npm.dependencies[
      "@foundation/federation-build"
    ],
    "0.1.0-next.3",
  );
});
test("Session peer pairs, native Gradle/Pod pins and independent HAR coordinates retain actual meaning", () => {
  assert.deepEqual(byName(baseline, "@foundation/session").peerPairs, [
    {
      name: "@foundation/native-session",
      optional: true,
      version: JSON.parse(
        fs.readFileSync(
          path.join(root, "packages/foundation-native-session/package.json"),
          "utf8",
        ),
      ).version,
    },
  ]);
  const session = byName(baseline, "@foundation/native-session");
  assert.equal(
    session.native.android.dependencies.find(
      (d) => d.project === ":foundation-native-boot",
    ).selected.version,
    "0.1.0-next.4",
  );
  assert.equal(
    session.native.ios.dependencies.find(
      (d) => d.name === "FoundationNativeBoot",
    ).requested,
    "0.1.0-next.4",
  );
  const connectivity = byName(baseline, "@foundation/connectivity");
  assert.equal(connectivity.version, "0.1.0-next.2");
  assert.equal(connectivity.native.harmony.version, "0.1.0-next.1");
  assert.equal(
    byName(baseline, "@foundation/native-storage").native.harmony,
    undefined,
  );
  assert.equal(
    byName(baseline, "@foundation/native-http").native.harmony
      .localNativeModules[0].name,
    "libfoundation_upload.so",
  );
  assert.equal(
    byName(baseline, "@foundation/native-network").npm.dependencies.zod,
    "4.3.6",
  );
});
test("native observability retains its actual optional SDK peer and native-only CocoaPods artifact", () => {
  const native = byName(baseline, "@foundation/native-observability");
  assert.equal(native.kind, "native-source");
  assert.deepEqual(native.peerPairs, [
    {
      name: "@foundation/observability",
      optional: true,
      version: "0.1.0-next.1",
    },
  ]);
  const pl = native.native.ios.dependencies.find(
    (d) => d.name === "PLCrashReporter",
  );
  assert.equal(pl.subspec, "PLCrashReporter");
  assert.equal(pl.requested, "1.12.0");
  assert.equal(pl.selected.distribution, "cocoapods");
  assert.equal(pl.selected.name, "PLCrashReporter");
  assert.equal(pl.selected.version, "1.12.0");
  assert.equal(pl.selected.license, "MIT");
});
test("BOM baseline cannot drop a package or make an optional native peer required unnoticed", () => {
  const missing = structuredClone(baseline);
  missing.packages.pop();
  assert.throws(() => checkBom(missing), /BOM drift/);
  const peer = structuredClone(baseline);
  byName(peer, "@foundation/session").peerPairs[0].optional = false;
  assert.throws(() => checkBom(peer), /BOM drift/);
});
test("an actual npm runtime dependency mismatch fails even during regeneration", () =>
  fixture((base) => {
    json(base, "packages/foundation-native-session/package.json", (p) => {
      p.dependencies["@foundation/native-boot"] = "0.1.0-next.0";
    });
    assert.throws(() => buildBom({ base }), /exact dependency mismatch/);
  }));
test("an actual optional native peer mismatch fails even when no runtime dependency was changed", () =>
  fixture((base) => {
    json(base, "packages/foundation-session/package.json", (p) => {
      p.peerDependencies["@foundation/native-session"] = "0.1.0-next.0";
    });
    assert.throws(() => buildBom({ base }), /exact dependency mismatch/);
  }));
test("actual native Pod and OHPM wrong-version dependencies fail closed", () =>
  fixture((base) => {
    const pod = path.join(
      base,
      "packages/foundation-native-session/FoundationNativeSession.podspec",
    );
    const original = fs.readFileSync(pod, "utf8");
    fs.writeFileSync(
      pod,
      original.replace(
        "s.dependency 'FoundationNativeBoot', '0.1.0-next.4'",
        "s.dependency 'FoundationNativeBoot', '0.1.0-next.0'",
      ),
    );
    assert.throws(
      () => buildBom({ base }),
      /Pod\/BOM dependency version mismatch/,
    );
    fs.writeFileSync(pod, original);
    const har = path.join(
      base,
      "packages/foundation-native-session/harmony/oh-package.json5",
    );
    fs.writeFileSync(
      har,
      fs
        .readFileSync(har, "utf8")
        .replace(
          "'@foundation/native-boot':'0.1.0-next.2'",
          "'@foundation/native-boot':'0.1.0-next.0'",
        ),
    );
    assert.throws(() => buildBom({ base }), /HAR exact dependency mismatch/);
  }));
test("unregistered native Gradle projects and dynamic dependency expressions cannot disappear from BOM", () =>
  fixture((base) => {
    const file = path.join(
      base,
      "packages/foundation-native-session/android/build.gradle",
    );
    const original = fs.readFileSync(file, "utf8");
    fs.writeFileSync(
      file,
      original.replace(":foundation-native-boot", ":foundation-unregistered"),
    );
    assert.throws(
      () => buildBom({ base }),
      /Unregistered native Gradle project/,
    );
    fs.writeFileSync(
      file,
      original.replace(
        'implementation "com.facebook.react:react-android"',
        "implementation selectSomeDependency()",
      ),
    );
    assert.throws(
      () => buildBom({ base }),
      /Unsupported Gradle dependency expression/,
    );
  }));
test("mobile RN and Harmony RNOH trees must retain their separately reviewed combinations", () =>
  fixture((base) => {
    json(base, "apps/mobile/package.json", (p) => {
      p.dependencies["react-native"] = "0.84.1";
    });
    assert.throws(
      () => buildBom({ base }),
      /Unreviewed platform RN\/RNOH profile: android/,
    );
    json(base, "apps/mobile/package.json", (p) => {
      p.dependencies["react-native"] = "0.84.0";
    });
    const file = path.join(
      base,
      "packages/foundation-native-files/harmony/oh-package.json5",
    );
    fs.writeFileSync(
      file,
      fs.readFileSync(file, "utf8").replace('"0.84.4"', '"0.84.0"'),
    );
    assert.throws(() => buildBom({ base }), /HAR RNOH\/profile mismatch/);
  }));
test("stale native declarations, vendored source changes and mutable input aliases are rejected", () =>
  fixture((base) => {
    const file = path.join(
      base,
      "packages/foundation-native-files/android/build.gradle",
    );
    const original = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, original + "\n// Reviewed build metadata changed\n");
    assert.throws(() => checkBom(baseline, { base }), /BOM drift/);
    fs.writeFileSync(file, original);
    const ca = path.join(
      base,
      "packages/foundation-native-http/vendor/cacert.pem",
    );
    fs.appendFileSync(ca, "altered");
    assert.throws(() => buildBom({ base }), /Vendored source digest mismatch/);
    fs.rmSync(ca);
    fs.symlinkSync(
      path.join(root, "packages/foundation-native-http/vendor/cacert.pem"),
      ca,
    );
    assert.throws(
      () => buildBom({ base }),
      /BOM source must stay inside repository/,
    );
  }));
test("native JSON5 reader accepts data/comments only, never executes expressions or duplicate-key overrides", () => {
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        parseNativeManifest(
          "{/* c */name:'x',version:'1.0.0',dependencies:{'@x/y':'2.0.0',},}",
          "fixture",
        ),
      ),
    ),
    { name: "x", version: "1.0.0", dependencies: { "@x/y": "2.0.0" } },
  );
  for (const source of [
    "{name:'first',name:'override'}",
    "{...other}",
    "{name:process.exit(0)}",
    "{__proto__:{}}",
    "{}); globalThis.compromised = true; ({}",
    "{name:",
  ])
    assert.throws(() => parseNativeManifest(source, "fixture"));
});
