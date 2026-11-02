import { copyExpandedRuntimeInputs } from "./runtime-fixture-inputs.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  cp,
  symlink,
  appendFile,
  rm,
  realpath,
  readFile,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { describeRuntime } from "./runtime-baseline.mjs";
const nativeInputsEnabled =
  process.env.FOUNDATION_MOBILE_RUNTIME_INPUT_TESTS === "1";
test("unverified Harmony runtime cannot get Android baseline", () =>
  assert.throws(() => describeRuntime("harmony"), /No verified/));
test(
  "platforms have separate repeatable runtime identities",
  { skip: !nativeInputsEnabled },
  () => {
    const android = describeRuntime("android");
    assert.deepEqual(android, describeRuntime("android"));
    assert.notEqual(android.runtimeId, describeRuntime("ios").runtimeId);
    assert.equal(android.inputs.dependencies["react-native"], "0.84.0");
  },
);

test(
  "actual foundation policy/connectivity SDK source changes invalidate both runtime and shared fingerprint",
  { skip: !nativeInputsEnabled },
  async (t) => {
    const root = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../..",
    );
    const fixture = await realpath(
      await mkdtemp(path.join(tmpdir(), "foundation-baseline-")),
    );
    t.after(() => rm(fixture, { recursive: true, force: true }));
    const app = path.join(fixture, "apps/mobile");
    await mkdir(app, { recursive: true });
    await symlink(
      path.join(root, "apps/mobile/node_modules"),
      path.join(app, "node_modules"),
      "dir",
    );
    const files = [
      "package.json",
      "yarn.lock",
      "rspack.config.mjs",
      "babel.config.js",
      "host-modules.json",
      "module-host-acceptance.json",
      "index.module-acceptance.js",
      "src/foundation/host-acceptance.ts",
      "src/foundation/ModuleAcceptanceRoot.tsx",
      "src/foundation/BootHost.tsx",
      "src/foundation/ReleaseHost.tsx",
      "src/foundation/host-control-services.ts",
      "src/foundation/host-configuration.ts",
      "src/foundation/HostContext.tsx",
      "android/gradle.properties",
      "android/build.gradle",
      "android/app/build.gradle",
      "android/settings.gradle",
      "android/gradle/wrapper/gradle-wrapper.properties",
      "android/app/src/main/AndroidManifest.xml",
      "ios/Podfile",
      "ios/Podfile.lock",
      "ios/Boilerplate.xcodeproj/project.pbxproj",
      "ios/Boilerplate/Info.plist",
    ];
    for (const file of files) {
      await mkdir(path.dirname(path.join(app, file)), { recursive: true });
      await cp(path.join(root, "apps/mobile", file), path.join(app, file));
    }
    for (const dir of [
      "android/app/src/main",
      "android/app/build/generated/autolinking",
      "ios/Boilerplate",
      "ios/build/generated/ios",
    ])
      await cp(path.join(root, "apps/mobile", dir), path.join(app, dir), {
        recursive: true,
      });
    await cp(path.join(root, "modules"), path.join(fixture, "modules"), {
      recursive: true,
    });
    await mkdir(path.join(fixture, "packages"), { recursive: true });
    await mkdir(path.join(fixture, "packages/tooling"), { recursive: true });
    await cp(
      path.join(root, "packages/tooling/module-definitions.mjs"),
      path.join(fixture, "packages/tooling/module-definitions.mjs"),
    );
    await cp(
      path.join(root, "packages/tooling/host-module-declarations.mjs"),
      path.join(fixture, "packages/tooling/host-module-declarations.mjs"),
    );
    for (const file of ["host-acceptance.mjs", "compile-host-acceptance.mjs"])
      await cp(
        path.join(root, "packages/tooling", file),
        path.join(fixture, "packages/tooling", file),
      );
    const { readdir } = await import("node:fs/promises");
    for (const dir of await readdir(path.join(root, "packages"), {
      withFileTypes: true,
    })) {
      if (!dir.isDirectory() || !dir.name.startsWith("foundation-")) continue;
      try {
        await cp(
          path.join(root, "packages", dir.name, "src"),
          path.join(fixture, "packages", dir.name, "src"),
          { recursive: true },
        );
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    copyExpandedRuntimeInputs(fixture, root);
    for (const platform of ["android", "ios"]) {
      const before = describeRuntime(platform, fixture);
      assert.ok(before.inputs.shared.sdkPackages["foundation-module-policy"]);
      assert.ok(before.inputs.shared.sdkPackages["foundation-connectivity"]);
      const input = path.join(
        fixture,
        "packages/foundation-module-policy/src/index.ts",
      );
      await appendFile(
        input,
        "\n// real policy contract input changed for regression\n",
      );
      const after = describeRuntime(platform, fixture);
      assert.notEqual(after.runtimeId, before.runtimeId);
      assert.notEqual(
        after.basePackageFingerprint,
        before.basePackageFingerprint,
      );
      assert.equal(
        after.components.nativeDependencies,
        before.components.nativeDependencies,
      );
      assert.deepEqual(after, describeRuntime(platform, fixture));
      const guideKey = "packages/foundation-app-upgrade/src/UpgradeGuide.tsx";
      assert.ok(
        after.inputs.shared.sdkPackages["foundation-app-upgrade"][guideKey],
      );
      await appendFile(
        path.join(fixture, guideKey),
        "\n// public SDK renderer changed for compatibility regression\n",
      );
      const afterGuide = describeRuntime(platform, fixture);
      assert.notEqual(afterGuide.runtimeId, after.runtimeId);
      assert.notEqual(
        afterGuide.basePackageFingerprint,
        after.basePackageFingerprint,
      );
      assert.notEqual(
        afterGuide.components.sharedDependencies,
        after.components.sharedDependencies,
      );
      assert.equal(
        afterGuide.components.nativeDependencies,
        after.components.nativeDependencies,
      );
      assert.deepEqual(afterGuide, describeRuntime(platform, fixture));
      await appendFile(
        path.join(
          fixture,
          "packages/foundation-module-runtime/src/host-declarations.ts",
        ),
        "\n// explicit compiled declaration policy changed\n",
      );
      const afterHostPolicy = describeRuntime(platform, fixture);
      assert.notEqual(
        afterHostPolicy.components.configuration,
        afterGuide.components.configuration,
      );
      assert.notEqual(afterHostPolicy.runtimeId, afterGuide.runtimeId);
      await appendFile(path.join(app, "host-modules.json"), "\n");
      const afterHostRegistry = describeRuntime(platform, fixture);
      assert.notEqual(
        afterHostRegistry.components.configuration,
        afterHostPolicy.components.configuration,
      );
      assert.notEqual(afterHostRegistry.runtimeId, afterHostPolicy.runtimeId);
      const sharingKey = "packages/tooling/federation-shared.mjs";
      assert.ok(afterHostRegistry.inputs.configuration[sharingKey]);
      assert.ok(afterHostRegistry.inputs.shared.federationSharedPolicy);
      await appendFile(
        path.join(fixture, sharingKey),
        "\n// compiled Federation sharing policy changed\n",
      );
      const afterSharing = describeRuntime(platform, fixture);
      assert.notEqual(afterSharing.runtimeId, afterHostRegistry.runtimeId);
      assert.notEqual(
        afterSharing.basePackageFingerprint,
        afterHostRegistry.basePackageFingerprint,
      );
      assert.notEqual(
        afterSharing.components.configuration,
        afterHostRegistry.components.configuration,
      );
      assert.equal(
        afterSharing.components.nativeDependencies,
        afterHostRegistry.components.nativeDependencies,
      );
      const fallbackKey = "apps/mobile/runtime/module-fallback.js";
      assert.ok(
        afterSharing.inputs.configuration["runtime/module-fallback.js"],
      );
      assert.ok(afterSharing.inputs.shared.federationRuntimePlugin);
      await appendFile(
        path.join(fixture, fallbackKey),
        "\n// consumed runtime plugin changed\n",
      );
      const afterFallback = describeRuntime(platform, fixture);
      assert.notEqual(afterFallback.runtimeId, afterSharing.runtimeId);
      assert.notEqual(
        afterFallback.basePackageFingerprint,
        afterSharing.basePackageFingerprint,
      );
      assert.notEqual(
        afterFallback.components.configuration,
        afterSharing.components.configuration,
      );
      assert.equal(
        afterFallback.components.nativeDependencies,
        afterSharing.components.nativeDependencies,
      );
      assert.equal(
        afterFallback.inputs.shared.federationBuild.name,
        "@foundation/federation-build",
      );
      for (const relative of [
        "index.mjs",
        "shared.mjs",
        "config.mjs",
        "runtime-plugin.cjs",
        "package.json",
      ]) {
        const installed = path.join(
          fixture,
          "packages/foundation-federation-build",
          relative,
        );
        const beforeInstalled = describeRuntime(platform, fixture),
          original = await readFile(installed);
        assert.ok(
          beforeInstalled.inputs.shared.federationBuild.files.some(
            (file) =>
              file.path ===
              "node_modules/@foundation/federation-build/" + relative,
          ),
        );
        await appendFile(
          installed,
          relative === "package.json"
            ? "\n"
            : "\n// actual installed tool implementation changed\n",
        );
        const changed = describeRuntime(platform, fixture);
        assert.notEqual(changed.runtimeId, beforeInstalled.runtimeId, relative);
        assert.notEqual(
          changed.basePackageFingerprint,
          beforeInstalled.basePackageFingerprint,
          relative,
        );
        assert.equal(
          changed.components.nativeDependencies,
          beforeInstalled.components.nativeDependencies,
          relative,
        );
        await writeFile(installed, original);
        assert.deepEqual(describeRuntime(platform, fixture), beforeInstalled);
      }
      for (const relative of ["package-lock.json", "apps/mobile/yarn.lock"]) {
        const lock = path.join(fixture, relative),
          original = await readFile(lock),
          beforeLock = describeRuntime(platform, fixture);
        await appendFile(lock, "\n");
        const changed = describeRuntime(platform, fixture);
        assert.notEqual(changed.runtimeId, beforeLock.runtimeId, relative);
        assert.notEqual(
          changed.basePackageFingerprint,
          beforeLock.basePackageFingerprint,
          relative,
        );
        assert.equal(
          changed.components.nativeDependencies,
          beforeLock.components.nativeDependencies,
          relative,
        );
        await writeFile(lock, original);
        assert.deepEqual(describeRuntime(platform, fixture), beforeLock);
      }
      const optionalLock = path.join(app, "package-lock.json");
      const optionalOriginal = await readFile(optionalLock).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (optionalOriginal) await rm(optionalLock);
      const beforeOptional = describeRuntime(platform, fixture);
      await writeFile(optionalLock, '{"lockfileVersion":3}\n');
      const withOptional = describeRuntime(platform, fixture);
      assert.notEqual(withOptional.runtimeId, beforeOptional.runtimeId);
      assert.notEqual(
        withOptional.basePackageFingerprint,
        beforeOptional.basePackageFingerprint,
      );
      assert.equal(
        withOptional.components.nativeDependencies,
        beforeOptional.components.nativeDependencies,
      );
      await appendFile(optionalLock, "\n");
      assert.notEqual(
        describeRuntime(platform, fixture).runtimeId,
        withOptional.runtimeId,
      );
      await rm(optionalLock);
      assert.deepEqual(describeRuntime(platform, fixture), beforeOptional);
      if (optionalOriginal) await writeFile(optionalLock, optionalOriginal);
      // Moving code behind a wrapper must not remove it from the build identity.
      let previous = describeRuntime(platform, fixture);
      for (const name of [
        "BootHostRuntime.tsx",
        "host-control-runtime.ts",
        "host-session-identity.ts",
        "host-session-platform-runtime.ts",
        "host-session-bootstrap-runtime.ts",
      ]) {
        const key = "apps/mobile/src/foundation/" + name;
        assert.ok(previous.inputs.shared.hostImplementation[key], key);
        await appendFile(
          path.join(fixture, key),
          "\n// authored runtime change\n",
        );
        const changed = describeRuntime(platform, fixture);
        assert.notEqual(changed.runtimeId, previous.runtimeId, key);
        assert.notEqual(
          changed.basePackageFingerprint,
          previous.basePackageFingerprint,
          key,
        );
        assert.equal(
          changed.components.nativeDependencies,
          previous.components.nativeDependencies,
        );
        previous = changed;
      }
      for (const key of [
        "packages/foundation-environment/dist/index.js",
        "packages/foundation-app-info/dist/index.js",
        "packages/foundation-environment/package.json",
        "packages/foundation-lifecycle/dist/index.js",
        "packages/foundation-lifecycle/package.json",
        "packages/foundation-security/dist/index.js",
        "packages/foundation-security/package.json",
        "packages/foundation-config/package.json",
        "packages/foundation-config/dist/index.js",
        "packages/foundation-config/dist/schema.js",
        "packages/foundation-config/dist/native-storage.js",
        "packages/foundation-app-upgrade/package.json",
        "packages/foundation-app-upgrade/dist/index.js",
        "packages/foundation-app-upgrade/dist/schema.js",
        "packages/foundation-app-upgrade/dist/native.js",
        "packages/foundation-app-upgrade/dist/transport.js",
        "packages/foundation-app-upgrade/dist/UpgradeGuide.js",
        "packages/foundation-session/package.json",
        "packages/foundation-session/dist/index.js",
        "packages/foundation-session/dist/restoration.js",
        "packages/foundation-session/dist/fenced-v2.js",
        "packages/foundation-session/dist/storage-cleanup.js",
        "packages/foundation-session/dist/image-cleanup.js",
        "packages/foundation-storage/package.json",
        "packages/foundation-storage/dist/index.js",
        "packages/foundation-storage/dist/canonical.js",
        "packages/foundation-boot/package.json",
        "packages/foundation-boot/dist/index.js",
        "packages/foundation-release-contracts/package.json",
        "packages/foundation-release-contracts/dist/index.js",
        "packages/foundation-release-contracts/dist/validation.js",
      ]) {
        const packageName = key.split("/")[1];
        assert.ok(previous.inputs.shared.sdkCompiled[packageName][key], key);
        await appendFile(
          path.join(fixture, key),
          "\n// compiled SDK input changed without authored source change\n",
        );
        const changed = describeRuntime(platform, fixture);
        assert.notEqual(changed.runtimeId, previous.runtimeId, key);
        assert.notEqual(
          changed.basePackageFingerprint,
          previous.basePackageFingerprint,
          key,
        );
        assert.equal(
          changed.components.nativeDependencies,
          previous.components.nativeDependencies,
          key,
        );
        previous = changed;
      }
      const nativeChanges =
        platform === "ios"
          ? [
              "apps/mobile/ios/Boilerplate/AppDelegade.swift",
              "apps/mobile/ios/Boilerplate/FoundationSceneDelegate.swift",
              "apps/mobile/ios/Boilerplate/FoundationSceneHostState.swift",
              "apps/mobile/ios/Boilerplate/Info.plist",
              "apps/mobile/ios/Boilerplate/Info.Production.plist",
              "apps/mobile/ios/Boilerplate/FoundationDebugIdentityMethods.inc",
              "packages/foundation-connectivity/ios/FoundationConnectivity.mm",
              "packages/foundation-native-storage/ios/FoundationNativeStorage.h",
              "packages/foundation-native-image/ios/FoundationImageHostConfiguration.h",
              "packages/foundation-native-http/ios/FoundationNetworkHostConfiguration.mm",
              "packages/foundation-native-http/ios/FoundationNetwork.mm",
              "apps/mobile/ios/Boilerplate/FoundationNetworkHostAdapter.mm",
              "packages/foundation-native-files/ios/FoundationFiles.m",
              "packages/foundation-native-files/ios/FoundationFilesHostConfiguration.m",
              "apps/mobile/ios/Boilerplate/FoundationFilesHostAdapter.m",
              "packages/foundation-native-app-info/ios/FoundationAppInfo.mm",
              "packages/foundation-native-lifecycle/ios/FoundationLifecycle.mm",
              "packages/foundation-native-security/ios/FoundationSecurity.mm",
              "packages/foundation-native-permissions/ios/configure-host-variants.rb",
              "apps/mobile/ios/Boilerplate/FoundationAppStoreHostAdapter.mm",
              "packages/foundation-native-app-store/ios/FoundationAppStore.mm",
              "packages/foundation-native-app-store/ios/FoundationAppStoreHostConfiguration.mm",
              "packages/foundation-native-boot/ios/FoundationBoot.mm",
              "packages/foundation-native-boot/ios/FoundationBoot.h",
              "packages/foundation-native-boot/ios/FoundationBootConfiguration.h",
              "packages/foundation-native-boot/FoundationNativeBoot.podspec",
              "packages/foundation-native-boot/package.json",
              "apps/mobile/ios/Boilerplate/FoundationBootHostAdapter.m",
            ]
          : [
              "apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationInternalDebugAdapter.kt",
              "apps/mobile/android/app/src/production/java/com/boilerplate/FoundationInternalDebugAdapter.kt",
              "apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationAppStoreTargets.kt",
              "apps/mobile/android/app/src/production/java/com/boilerplate/FoundationAppStoreTargets.kt",
              "packages/foundation-connectivity/android/src/main/java/org/foundation/connectivity/FoundationConnectivityPackage.kt",
              "packages/foundation-native-image/android/consumer-rules.pro",
              "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/FoundationRecoverableCommit.kt",
              "packages/foundation-native-storage/android/consumer-rules.pro",
              "packages/foundation-native-storage/android/src/main/cpp/CMakeLists.txt",
              "packages/foundation-native-storage/android/src/main/cpp/FoundationFileTransactions.cpp",
              "packages/foundation-native-http/android/src/main/java/org/foundation/http/NativeHttpSessionService.kt",
              "packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkModule.kt",
              "apps/mobile/android/app/src/main/java/com/boilerplate/ExistingSessionHttpService.kt",
              "packages/foundation-native-files/android/src/main/java/org/foundation/files/FoundationFilesModule.kt",
              "packages/foundation-native-files/android/src/main/java/org/foundation/files/FilesHostConfiguration.kt",
              "packages/foundation-native-app-info/android/src/main/java/org/foundation/appinfo/FoundationAppInfoPackage.kt",
              "packages/foundation-native-lifecycle/android/src/main/java/org/foundation/lifecycle/FoundationLifecyclePackage.kt",
              "packages/foundation-native-security/android/src/main/java/org/foundation/security/FoundationSecurityModule.kt",
              "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationAppStoreHostAdapter.kt",
              "packages/foundation-native-app-store/android/src/main/java/org/foundation/appstore/FoundationAppStorePackage.kt",
              "packages/foundation-native-app-store/android/src/main/java/org/foundation/appstore/AppStoreHostConfiguration.kt",
              "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/BootHostConfiguration.kt",
              "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootLedger.kt",
              "packages/foundation-native-boot/android/src/main/java/org/foundation/boot/FoundationBootPackage.kt",
              "packages/foundation-native-boot/android/build.gradle",
              "packages/foundation-native-boot/package.json",
              "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
            ];
      for (const key of nativeChanges) {
        assert.ok(previous.inputs.nativeSources[key], key);
        const androidBeforeRuby = key.endsWith("/configure-host-variants.rb")
          ? describeRuntime("android", fixture)
          : undefined;
        await appendFile(
          path.join(fixture, key),
          key.endsWith(".rb")
            ? "\n# native configuration helper changed\n"
            : "\n// native implementation change\n",
        );
        const changed = describeRuntime(platform, fixture);
        assert.notEqual(changed.runtimeId, previous.runtimeId, key);
        assert.notEqual(
          changed.components.nativeDependencies,
          previous.components.nativeDependencies,
          key,
        );
        assert.equal(
          changed.basePackageFingerprint,
          previous.basePackageFingerprint,
        );
        if (androidBeforeRuby)
          assert.deepEqual(
            describeRuntime("android", fixture),
            androidBeforeRuby,
            "iOS Ruby helper does not alter Android inputs",
          );
        previous = changed;
      }
      assert.equal(previous.profile, "module-acceptance");
      assert.equal(previous.deviceGate, false);
    }
  },
);

test(
  "Production has a separate explicit build-input profile without device qualification",
  { skip: !nativeInputsEnabled },
  () => {
    for (const platform of ["android", "ios"]) {
      const actual = describeRuntime(platform, undefined, {
        profile: "production",
      });
      assert.equal(actual.profile, "production");
      assert.equal(actual.runtimeScope, "build-inputs");
      assert.equal(actual.deviceGate, false);
      assert.ok(actual.inputs.production.generatedSelection);
      const selected = Object.keys(actual.inputs.production.generatedSelection);
      if (platform === "android") {
        assert.equal(
          selected.filter((file) => file.endsWith("/BuildConfig.java")).length,
          1,
        );
        assert.ok(
          selected.every((file) =>
            file.startsWith(
              "apps/mobile/android/app/build/generated/source/buildConfig/production/",
            ),
          ),
        );
        assert.ok(
          selected.every(
            (file) => !file.includes("/debug/") && !file.includes("/release/"),
          ),
        );
      } else assert.deepEqual(selected, ["apps/mobile/ios/Pods/Manifest.lock"]);
      assert.equal(
        actual.inputs.production.selection.configuration,
        platform === "android" ? "production" : "Production",
      );
      assert.ok(
        actual.inputs.shared.productionSources[
          "apps/mobile/src/production/ProductionApp.tsx"
        ],
      );
      assert.notEqual(actual.runtimeId, describeRuntime(platform).runtimeId);
    }
  },
);
