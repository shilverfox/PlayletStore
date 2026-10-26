// Tiny synthetic files exercise the actual inventory algorithm without an SDK,
// dependency installation, native build or ABI/device claim.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { baseline } = require("./runtime-baseline.cjs");
function createBaselineFixture(t) {
  const work = fs.mkdtempSync(
    path.join(os.tmpdir(), "harmony-baseline-fixture-"),
  );
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const root = path.join(work, "root"),
    sdk = path.join(work, "sdk");
  const put = (relative, value) => {
    const p = path.join(root, relative);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, value);
  };
  const json = (relative, value) => put(relative, JSON.stringify(value));
  const remove = (relative) =>
    fs.rmSync(path.join(root, relative), { recursive: true, force: true });
  const nativeRoot = "packages/foundation-probe/harmony/";
  const fixedFiles = [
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
    nativeRoot + "Index.ets",
    nativeRoot + "src/main/ets/Native.ets",
    nativeRoot + "build-profile.json5",
    nativeRoot + "oh-package.json5",
    nativeRoot + "README.md",
    "packages/foundation-probe/vendor/archive.tar.xz",
    "packages/foundation-probe/vendor/cacert.pem",
    "packages/foundation-probe/vendor/LICENSE",
    "packages/foundation-core/src/index.ts",
    "packages/foundation-core/dist/index.js",
  ];
  function initialize() {
    for (const file of fixedFiles) put(file, "fixed fixture " + file + "\n");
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
      "SYNTHETIC FIXED HAR NOT A NATIVE BINARY",
    );
    put(
      "apps/harmony/harmony/oh_modules/.ohpm/@rnoh+react-native-openharmony@0.84.4/oh_modules/@rnoh/react-native-openharmony/src/main/cpp/RNOH/CMakeLists.txt",
      "// synthetic source-marker prerequisite JSEngine/hermes USE_HERMES=1",
    );
    put(
      "apps/harmony/harmony/entry/.cxx/default/default/debug/arm64-v8a/build.ninja",
      "// synthetic selection-marker prerequisite -DUSE_HERMES=1",
    );
    put(
      "apps/harmony/harmony/entry/src/main/ets/foundation/InternalBuild.ets",
      "export const FOUNDATION_INTERNAL_HOST: boolean = false;\n",
    );
    json("apps/harmony/modules/host-config.json", {
      schemaVersion: 1,
      enabled: false,
      host: { runtimeId: "", basePackageFingerprint: "" },
      artifactBaseUrl: "https://fixture.invalid/",
    });
    json("apps/harmony/release/release-host-config.json", {
      enabled: false,
      host: { runtimeId: "", basePackageFingerprint: "" },
    });
    json("apps/harmony/release/release-control-config.json", {
      enabled: false,
      scope: { platform: "harmony" },
    });
    json("apps/harmony/.module-build/base.json", {
      "modules/base.js": "base",
      "../../packages/foundation-core/dist/index.js": "public-core",
    });
    json("apps/harmony/.release-build/base.graph.json", {
      "release/base.js": "base",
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
      ].map((n) => "default/openharmony/ets/api/" + n),
    ];
    for (const name of sdkFiles) {
      const f = path.join(sdk, name);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(
        f,
        name === "default/sdk-pkg.json"
          ? JSON.stringify({ data: { fixture: true } })
          : "SYNTHETIC FIXED SDK MARKER " + name,
      );
    }
  }

  initialize();
  return {
    root,
    sdk,
    put,
    json,
    remove,
    nativeRoot,
    run: (options = {}) => baseline({ root, sdk, ...options }),
  };
}
module.exports = { createBaselineFixture };
