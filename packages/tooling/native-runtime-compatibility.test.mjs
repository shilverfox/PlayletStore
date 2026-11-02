import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeRuntime } from "./runtime-baseline.mjs";
import { productionRuntime } from "./runtime-production-inputs.mjs";
import {
  minimalRuntimeDescriptor,
  writeRuntimeCompatibility,
  validateNativeBuildSettings,
} from "./native-runtime-compatibility.mjs";
const nativeInputsEnabled =
  process.env.FOUNDATION_MOBILE_RUNTIME_INPUT_TESTS === "1";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
test(
  "minimal descriptor has exact eight build-input fields and no input inventory or device grant",
  { skip: !nativeInputsEnabled },
  () => {
    const base = describeRuntime("android", root, { profile: "production" }),
      value = minimalRuntimeDescriptor(base);
    assert.deepEqual(Object.keys(value), [
      "schemaVersion",
      "platform",
      "engineId",
      "bundleFormat",
      "runtimeId",
      "basePackageFingerprint",
      "profile",
      "runtimeScope",
    ]);
    assert.equal(value.profile, "production");
    assert.equal(value.runtimeScope, "build-inputs");
    assert.equal("inputs" in value, false);
    assert.equal("deviceGate" in value, false);
    assert.equal(base.deviceGate, false);
    assert(Buffer.byteLength(JSON.stringify(value)) < 4096);
    assert.throws(
      () => minimalRuntimeDescriptor({ ...base, deviceGate: true }),
      /build-input/,
    );
  },
);
test(
  "actual source/codegen inputs generate repeatable minimal output and exclude descriptor output from its own hash",
  { skip: !nativeInputsEnabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-native-runtime-output-"),
    );
    try {
      const options = {
        root,
        platform: "android",
        profile: "production",
        descriptor: path.join(work, "native-runtime-compatibility.json"),
        reportDirectory: path.join(work, "reports"),
        buildSettings: {
          configuration: "production",
          internalHost: false,
          hermesEnabled: true,
          evidence: "unit-actual-authored-and-generated-inputs",
        },
      };
      const first = writeRuntimeCompatibility(options),
        bytes = fs.readFileSync(options.descriptor);
      const full = JSON.parse(fs.readFileSync(first.report));
      assert.equal(full.deviceGate, false);
      assert.equal(full.baseline.profile, "production");
      assert(full.baseline.inputs.production.productionSources === undefined);
      assert(
        full.baseline.inputs.shared.productionSources[
          "apps/mobile/src/production/ProductionApp.tsx"
        ],
      );
      assert(
        full.baseline.inputs.nativeSources[
          "apps/mobile/ios/Boilerplate/FoundationInstalledModulePolicyV3.inc"
        ] === undefined,
      );
      fs.writeFileSync(options.descriptor, '{"external":"not a source input"}');
      const second = writeRuntimeCompatibility(options);
      assert.deepEqual(second, first);
      assert.deepEqual(fs.readFileSync(options.descriptor), bytes);
      assert.equal(fs.readdirSync(options.reportDirectory).length, 1);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
test(
  "iOS Production includes actual preprocessed inc code and installed Pods lock, without ABI claims",
  { skip: !nativeInputsEnabled },
  () => {
    const actual = describeRuntime("ios", root, { profile: "production" });
    assert(
      actual.inputs.nativeSources[
        "apps/mobile/ios/Boilerplate/FoundationInstalledModulePolicyV3.inc"
      ],
    );
    assert(
      actual.inputs.production.generatedSelection[
        "apps/mobile/ios/Pods/Manifest.lock"
      ],
    );
    assert.equal(actual.deviceGate, false);
    assert.equal(actual.profile, "production");
    assert.match(actual.sourceCoverage, /not measured ABI/);
  },
);
test("unknown settings, handed runtime ids and secret keys never enter the input report", () => {
  for (const value of [
    { configuration: "production", runtimeId: "forged" },
    { configuration: "production", storePassword: "secret" },
    { configuration: "production", hermesEnabled: false },
    { configuration: "production", architectures: ["a/b"] },
  ])
    assert.throws(() => validateNativeBuildSettings(value));
  assert.throws(
    () =>
      writeRuntimeCompatibility({
        root,
        platform: "harmony",
        profile: "production",
        descriptor: "/tmp/no-descriptor",
        reportDirectory: "/tmp/no-report",
      }),
    /Explicit mobile/,
  );
});
test("native hooks select real build configuration and keep only the minimal descriptor in resources", () => {
  const gradle = fs.readFileSync(
    path.join(root, "apps/mobile/android/app/foundation-runtime.gradle"),
    "utf8",
  );
  assert.match(gradle, /generate\$\{capitalized\}BuildConfig/);
  assert.match(gradle, /generateCodegenArtifactsFromSchema/);
  assert.match(gradle, /addGeneratedSourceDirectory\(producer\)/);
  assert.match(gradle, /verify\$\{capitalized\}RuntimeCompatibilityAsset/);
  assert.match(gradle, /E_RUNTIME_ASSET_MISMATCH/);
  assert.match(
    gradle,
    /java\.util\.Arrays\.equals\(expected\.bytes, actual\.bytes\)/,
  );
  assert.match(gradle, /artifacts\/foundation-v2\/native-runtime-inputs/);
  const project = fs.readFileSync(
    path.join(root, "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
    "utf8",
  );
  assert.match(project, /native-runtime-compatibility\.sh/);
  // The PBX phase delegates to the real hook; resource policy names now live
  // behind its qualified copy planner, not as stale PBX string literals.
  const hook = fs.readFileSync(
    path.join(root, "apps/mobile/ios/scripts/native-runtime-compatibility.sh"),
    "utf8",
  );
  assert.match(
    hook,
    /exec "\$ROOT\/tools\/with-node24\.sh" node "\$ROOT\/packages\/tooling\/native-runtime-xcode\.mjs"/,
  );
  const xcode = fs.readFileSync(
    path.join(root, "packages/tooling/native-runtime-xcode.mjs"),
    "utf8",
  );
  assert.match(xcode, /TARGET_BUILD_DIR/);
  assert.match(xcode, /UNLOCALIZED_RESOURCES_FOLDER_PATH/);
  assert.match(xcode, /qualificationResourcePlan\(\{ root, env \}\)/);
  assert.match(xcode, /copyQualificationResources\(\{/);
  assert.match(xcode, /configuration: env\.CONFIGURATION/);
  assert.match(
    xcode,
    /profile: production \? "production" : "module-acceptance"/,
  );
  assert.match(xcode, /Production native runtime build flags differ/);
  const resources = fs.readFileSync(
    path.join(root, "apps/mobile/ios/scripts/qualification-resources.mjs"),
    "utf8",
  );
  for (const name of [
    "native-host-manifest.json",
    "host-modules.json",
    "module-host-acceptance.json",
  ])
    assert.ok(resources.includes("'" + name + "'"), name);
  assert.match(
    resources,
    /env\.FOUNDATION_INTERNAL_HOST === 'YES' &&\s*env\.CONFIGURATION !== 'Production'/,
  );
  assert.doesNotMatch(xcode, /installationFixture/);
});

test(
  "Production source, compiled policy resource, generated BuildConfig and native selection drift invalidate the appropriate inputs",
  { skip: !nativeInputsEnabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-production-profile-inputs-"),
    );
    try {
      const copied = [
        "apps/mobile/src/production",
        "apps/mobile/native-host-manifest.json",
        "apps/mobile/host-modules.json",
        "apps/mobile/module-host-acceptance.json",
        "packages/tooling/runtime-production-inputs.mjs",
        "packages/tooling/native-runtime-compatibility.mjs",
        "packages/tooling/native-runtime-xcode.mjs",
        "apps/mobile/android/app/foundation-runtime.gradle",
        "apps/mobile/ios/scripts/native-runtime-compatibility.sh",
        "apps/mobile/android/app/build/generated/source/buildConfig/production",
      ];
      for (const file of copied) {
        fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        fs.cpSync(path.join(root, file), path.join(work, file), {
          recursive: true,
        });
      }
      const base = describeRuntime("android", root);
      const selection = {
        configuration: "production",
        internalHost: false,
        hermesEnabled: true,
        architectures: ["arm64-v8a"],
      };
      // The helper receives exactly the common authored/codegen collector's snapshot;
      // this small fixture changes only the additional Production inputs.
      const produce = () =>
        productionRuntime(base, "android", work, { buildSettings: selection });
      const first = produce();
      // Mutations below are confined to this explicit temporary source fixture.
      // The actual tree's BuildConfig is generated only by the real AGP task.
      const generated = path.join(
        work,
        "apps/mobile/android/app/build/generated/source/buildConfig/production/com/boilerplate/BuildConfig.java",
      );
      const generatedOriginal = fs.readFileSync(generated, "utf8");
      for (const [before, after] of [
        ["boolean DEBUG = false;", "boolean DEBUG = true;"],
        ['String BUILD_TYPE = "production";', 'String BUILD_TYPE = "debug";'],
        [
          "boolean FOUNDATION_INTERNAL_HOST = false;",
          "boolean FOUNDATION_INTERNAL_HOST = true;",
        ],
        [
          "boolean IS_HERMES_ENABLED = true;",
          "boolean IS_HERMES_ENABLED = false;",
        ],
      ]) {
        assert.ok(
          generatedOriginal.includes(before),
          "Actual AGP field must be present: " + before,
        );
        fs.writeFileSync(generated, generatedOriginal.replace(before, after));
        assert.throws(produce, /Generated Production BuildConfig differs/);
      }
      fs.writeFileSync(generated, generatedOriginal);
      const duplicate = path.join(
        path.dirname(generated),
        "duplicate/BuildConfig.java",
      );
      fs.mkdirSync(path.dirname(duplicate));
      fs.writeFileSync(duplicate, generatedOriginal);
      assert.throws(produce, /generated exactly once/);
      fs.rmSync(path.dirname(duplicate), { recursive: true });
      const debug = path.join(
        work,
        "apps/mobile/android/app/build/generated/source/buildConfig/debug/com/boilerplate/BuildConfig.java",
      );
      fs.mkdirSync(path.dirname(debug), { recursive: true });
      fs.writeFileSync(
        debug,
        generatedOriginal.replace(
          'String BUILD_TYPE = "production";',
          'String BUILD_TYPE = "debug";',
        ),
      );
      assert.deepEqual(
        produce(),
        first,
        "Unselected Debug BuildConfig cannot certify or alter Production selection",
      );
      fs.renameSync(generated, generated + ".unselected");
      try {
        assert.throws(
          produce,
          /Empty Production source inventory/,
          "Debug BuildConfig cannot replace a missing Production selection",
        );
      } finally {
        fs.renameSync(generated + ".unselected", generated);
      }
      for (const change of [
        { configuration: "debug" },
        { internalHost: true },
        { hermesEnabled: false },
      ]) {
        assert.throws(
          () =>
            productionRuntime(base, "android", work, {
              buildSettings: { ...selection, ...change },
            }),
          /Production/,
        );
      }
      assert.deepEqual(produce(), first);
      const source = path.join(
        work,
        "apps/mobile/src/production/ProductionApp.tsx",
      );
      fs.appendFileSync(source, "\n// Production application changes\n");
      const changedSource = produce();
      assert.notEqual(changedSource.runtimeId, first.runtimeId);
      assert.notEqual(
        changedSource.basePackageFingerprint,
        first.basePackageFingerprint,
      );
      assert.equal(
        changedSource.components.nativeDependencies,
        first.components.nativeDependencies,
      );
      const policy = path.join(work, "apps/mobile/native-host-manifest.json");
      fs.appendFileSync(policy, "\n");
      const changedPolicy = produce();
      assert.notEqual(changedPolicy.runtimeId, changedSource.runtimeId);
      assert.notEqual(
        changedPolicy.components.nativeDependencies,
        changedSource.components.nativeDependencies,
      );
      assert.equal(
        changedPolicy.basePackageFingerprint,
        changedSource.basePackageFingerprint,
      );
      const config = path.join(
        work,
        "apps/mobile/android/app/build/generated/source/buildConfig/production/com/boilerplate/BuildConfig.java",
      );
      fs.appendFileSync(config, "\n// Actual generated source changed\n");
      const changedGenerated = produce();
      assert.notEqual(changedGenerated.runtimeId, changedPolicy.runtimeId);
      assert.notEqual(
        changedGenerated.components.codegen,
        changedPolicy.components.codegen,
      );
      assert.equal(
        changedGenerated.basePackageFingerprint,
        changedPolicy.basePackageFingerprint,
      );
      selection.architectures = ["x86_64"];
      const changedSelection = produce();
      assert.notEqual(changedSelection.runtimeId, changedGenerated.runtimeId);
      assert.equal(
        changedSelection.basePackageFingerprint,
        changedGenerated.basePackageFingerprint,
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);

test("controlled descriptor fixture checks algorithm shape without certifying actual native inputs", () => {
  const fixture = {
    scope: "build-inputs",
    profile: "production",
    deviceGate: false,
    platform: "android",
    engineId: "controlled-fixture-engine",
    bundleFormat: "controlled-fixture-format",
    runtimeId: "controlled-fixture-runtime",
    basePackageFingerprint: "controlled-fixture-base",
  };
  assert.deepEqual(minimalRuntimeDescriptor(fixture), {
    schemaVersion: 1,
    platform: fixture.platform,
    engineId: fixture.engineId,
    bundleFormat: fixture.bundleFormat,
    runtimeId: fixture.runtimeId,
    basePackageFingerprint: fixture.basePackageFingerprint,
    profile: fixture.profile,
    runtimeScope: "build-inputs",
  });
  for (const mutation of [
    { deviceGate: true },
    { scope: "device" },
    { profile: "unknown" },
  ])
    assert.throws(
      () => minimalRuntimeDescriptor({ ...fixture, ...mutation }),
      /build-input/,
    );
});
