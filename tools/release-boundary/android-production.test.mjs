import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const app = fileURLToPath(
  new URL("../../apps/mobile/android/app/", import.meta.url),
);
const read = (name) => fs.readFileSync(path.join(app, name), "utf8");
function sources(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const name = path.join(directory, item.name);
    return item.isDirectory()
      ? sources(name)
      : name.endsWith(".kt")
        ? [name]
        : [];
  });
}

test("production source closure cannot import scanner, CameraX or ZXing implementations", () => {
  const closure = [
    ...sources(path.join(app, "src/main/java")),
    ...sources(path.join(app, "src/production/java")),
    ...[
      "native-http",
      "native-storage",
      "native-image",
      "native-files",
      "native-app-info",
    ].flatMap((name) =>
      sources(
        fileURLToPath(
          new URL(
            `../../packages/foundation-${name}/android/src/main/java/`,
            import.meta.url,
          ),
        ),
      ),
    ),
  ];
  for (const name of closure) {
    const source = fs.readFileSync(name, "utf8");
    assert.doesNotMatch(
      source,
      /(?:import\s+androidx\.camera\.|import\s+com\.google\.zxing\.|FoundationScanActivity)/,
      name,
    );
  }
  assert.equal(
    fs.existsSync(
      path.join(app, "src/main/java/com/boilerplate/FoundationScanActivity.kt"),
    ),
    false,
  );
  assert.match(
    read("src/internal/java/com/boilerplate/FoundationScanActivity.kt"),
    /class FoundationScanActivity/,
  );
  const production = read(
    "src/production/java/com/boilerplate/FoundationInternalDebugAdapter.kt",
  );
  assert.match(production, /fun hasCamera\(context: Context\) = false/);
  assert.match(
    production,
    /cameraPermission\(context: Context\) = "unavailable"/,
  );
  assert.match(production, /throw UnsupportedOperationException/);
});

test("camera permission, scan Activity and debug link are only in the internal manifest", () => {
  const main = read("src/main/AndroidManifest.xml");
  assert.doesNotMatch(
    main,
    /android\.permission\.CAMERA|FoundationScanActivity|foundation-debug/,
  );
  const internal = read("src/internal/AndroidManifest.xml");
  assert.match(internal, /android\.permission\.CAMERA/);
  assert.match(internal, /FoundationScanActivity/);
  assert.match(internal, /android:scheme="foundation-debug"/);
  const gradle = read("build.gradle");
  assert.match(gradle, /debug\s*\{[^}]*java\.srcDir "src\/internal\/java"/);
  assert.match(gradle, /release\s*\{[^}]*java\.srcDir "src\/internal\/java"/);
  assert.doesNotMatch(
    gradle,
    /\bimplementation\("(?:androidx\.camera:|com\.google\.zxing:)/,
  );
  assert.match(gradle, /debugImplementation\("androidx\.camera:/);
  assert.match(gradle, /releaseImplementation\("com\.google\.zxing:/);
});

test("production transport rejects cleartext while internal diagnostics retain explicit loopback policy", () => {
  assert.doesNotMatch(
    read("src/main/res/xml/network_security_config.xml"),
    /localhost|127\.0\.0\.1|cleartextTrafficPermitted="true"/,
  );
  assert.match(
    read("src/internal/res/xml/network_security_config.xml"),
    /cleartextTrafficPermitted="true"/,
  );
  assert.match(
    read(
      "src/production/java/com/boilerplate/FoundationHostTransportPolicy.kt",
    ),
    /fun allows\(url: HttpUrl\): Boolean = url\.isHttps\s*\}/,
  );
  const internal = read(
    "src/internal/java/com/boilerplate/FoundationHostTransportPolicy.kt",
  );
  assert.match(internal, /localhost/);
  assert.match(internal, /127\.0\.0\.1/);
  assert.equal(
    (
      fs
        .readFileSync(
          fileURLToPath(
            new URL(
              "../../packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkModule.kt",
              import.meta.url,
            ),
          ),
          "utf8",
        )
        .match(/configuration\.transportPolicy\.allows\(url\)/g) ?? []
    ).length,
    3,
  );
  assert.match(
    read("src/main/java/com/boilerplate/MainApplication.kt"),
    /FoundationNetworkPackage\(HttpHostConfiguration\(ExistingSessionHttpService\(this@MainApplication\), FoundationHostTransportPolicy\)\)/,
  );
  const httpConfiguration = fs.readFileSync(
    fileURLToPath(
      new URL(
        "../../packages/foundation-native-http/android/src/main/java/org/foundation/http/HttpHostConfiguration.kt",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  assert.match(
    httpConfiguration,
    /val sessionService: NativeHttpSessionService\? = null/,
  );
  assert.match(
    httpConfiguration,
    /val transportPolicy: HttpTransportPolicy = HttpsOnlyHttpTransportPolicy/,
  );
  assert.match(
    httpConfiguration,
    /override fun allows\(url: HttpUrl\): Boolean = url\.isHttps/,
  );
  const imageRoot = fileURLToPath(
    new URL(
      "../../packages/foundation-native-image/android/src/main/java/org/foundation/image/",
      import.meta.url,
    ),
  );
  assert.match(
    fs.readFileSync(path.join(imageRoot, "FoundationImageModule.kt"), "utf8"),
    /configuration\.transportPolicy\.allows\(url\)/,
  );
  const configuration = fs.readFileSync(
    path.join(imageRoot, "ImageHostConfiguration.kt"),
    "utf8",
  );
  assert.match(
    configuration,
    /override fun allows\(url: HttpUrl\) = url\.isHttps/,
  );
  assert.match(
    configuration,
    /val transportPolicy: TransportPolicy = HttpsOnlyTransportPolicy/,
  );
  assert.match(
    read("src/main/java/com/boilerplate/MainApplication.kt"),
    /FoundationImagePackage\(ImageHostConfiguration\(ExistingSessionInstallationProvider, FoundationHostTransportPolicy\)\)/,
  );
});

test("production retains durable identity cleanup independently of the absent scanner", () => {
  const debug = read("src/main/java/com/boilerplate/FoundationDebugModule.kt");
  for (const method of [
    "getIdentityCapabilities",
    "prepareIdentity",
    "registerIdentitySession",
    "registerIdentityStage",
    "registerIdentityRepair",
    "markIdentityExecuting",
    "beginIdentityCleanup",
    "completeIdentityCleanup",
    "registerIdentityHandoff",
    "clearIdentityHandoff",
    "consumeIdentityHandoff",
    "cancelScope",
  ]) {
    assert.match(
      debug,
      new RegExp("@ReactMethod fun " + method + "\\("),
      method,
    );
  }
  assert.match(debug, /FoundationDebugIdentityCleanup\.run/);
  assert.match(debug, /captureDebugOwnerCancellation/);
  assert.match(debug, /FoundationDebugIdentityFiles\.cleanup/);
  assert.match(
    fs.readFileSync(
      path.join(
        root,
        "packages/foundation-native-permissions/android/src/main/java/org/foundation/permissions/FoundationPermissionsPackage.kt",
      ),
      "utf8",
    ),
    /val\s+available\s*=\s*FoundationPermissionBroker\.hasCamera\(ctx\)/,
  );
  const host = read("src/main/java/com/boilerplate/MainApplication.kt");
  assert.match(
    host,
    /if \(BuildConfig\.FOUNDATION_INTERNAL_HOST\) CameraAvailability\.SYSTEM_FEATURE_CAMERA_ANY else CameraAvailability\.UNAVAILABLE/,
  );
  assert.ok(
    host.indexOf(
      "FoundationPermissionBroker.configure(permissionsConfiguration)",
    ) < host.indexOf("loadReactNative(this)"),
  );
});

test("production cannot inherit a debug signature or silently select the diagnostic JS entry", () => {
  const gradle = read("build.gradle");
  const start = gradle.indexOf("        production {");
  const end = gradle.indexOf("\n    sourceSets {", start);
  const production = gradle.slice(start, end);
  assert.match(production, /signingConfig = null/);
  assert.doesNotMatch(production, /signingConfigs\.debug/);
  assert.match(production, /debuggable false/);
  assert.match(
    production,
    /buildConfigField "boolean", "FOUNDATION_INTERNAL_HOST", "false"/,
  );
  assert.match(gradle, /productionRequested && internalHostInput != "false"/);
  assert.match(gradle, /Incomplete production signing inputs/);
  assert.match(
    gradle,
    /Production requires an external non-debug signing identity/,
  );
  assert.match(
    gradle,
    /productionEntry = file\("\.\.\/\.\.\/index\.production\.js"\)/,
  );
  assert.match(
    gradle,
    /tasks\.withType\(com\.facebook\.react\.tasks\.BundleHermesCTask\)/,
  );
  assert.match(gradle, /name == "createBundleProductionJsAndAssets"/);
  assert.match(gradle, /entryFile\.set\(productionEntry\)/);
  assert.match(gradle, /bundleConfig\.set\(productionBundleConfig\)/);
  assert.match(gradle, /Production bundle configuration override rejected/);
  assert.match(gradle, /devEnabled\.set\(false\)/);
  assert.match(gradle, /Production entry override is forbidden/);
});

test("production AppStore has no development catalog and fails unavailable", () => {
  assert.equal(
    fs.existsSync(
      path.join(
        app,
        "src/main/java/com/boilerplate/FoundationAppStoreTargets.kt",
      ),
    ),
    false,
  );
  const catalog = read(
    "src/production/java/com/boilerplate/FoundationAppStoreTargets.kt",
  );
  assert.match(catalog, /scope: Map<String, String> = emptyMap\(\)/);
  assert.match(catalog, /targets: List<Map<String, String>> = emptyList\(\)/);
  assert.doesNotMatch(
    catalog,
    /foundation-diagnostic|diagnostic-android|development|https:\/\//,
  );
  assert.match(
    read("src/internal/java/com/boilerplate/FoundationAppStoreTargets.kt"),
    /diagnostic-android/,
  );
  assert.equal(
    fs.existsSync(
      path.join(
        app,
        "src/main/java/com/boilerplate/FoundationAppStorePackage.kt",
      ),
    ),
    false,
  );
  assert.match(
    read("src/main/java/com/boilerplate/FoundationAppStoreHostAdapter.kt"),
    /FoundationAppStoreConfiguration\.configure/,
  );
  const nativeStore = fs.readFileSync(
    fileURLToPath(
      new URL(
        "../../packages/foundation-native-app-store/android/src/main/java/org/foundation/appstore/FoundationAppStorePackage.kt",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  assert.match(
    nativeStore,
    /configuration\.targets\.isEmpty\(\).*E_UNAVAILABLE/,
  );
});

test("Files library defaults deny debug cleanup and only trusted host configuration enables it", () => {
  const filesRoot = fileURLToPath(
    new URL(
      "../../packages/foundation-native-files/android/src/main/java/org/foundation/files/",
      import.meta.url,
    ),
  );
  const configuration = fs.readFileSync(
    path.join(filesRoot, "FilesHostConfiguration.kt"),
    "utf8",
  );
  const module = fs.readFileSync(
    path.join(filesRoot, "FoundationFilesModule.kt"),
    "utf8",
  );
  assert.match(
    configuration,
    /val allowDebugNamespaceCleanup: Boolean = false/,
  );
  assert.doesNotMatch(configuration, /\bvar\b/);
  assert.match(module, /require\(configuration\.allowDebugNamespaceCleanup\)/);
  assert.doesNotMatch(module, /com\.boilerplate|BuildConfig/);
  assert.match(
    module,
    /class FoundationFilesPackage\(private val configuration: FilesHostConfiguration = FilesHostConfiguration\(\)\)/,
  );
  assert.equal(
    fs.existsSync(
      path.join(app, "src/main/java/com/boilerplate/FoundationFilesModule.kt"),
    ),
    false,
  );
  const host = read("src/main/java/com/boilerplate/MainApplication.kt");
  assert.match(host, /import org\.foundation\.files\.FoundationFilesPackage/);
  assert.equal((host.match(/add\(FoundationFilesPackage\(/g) ?? []).length, 1);
  assert.match(
    host,
    /FoundationFilesPackage\(FilesHostConfiguration\(BuildConfig\.FOUNDATION_INTERNAL_HOST\)\)/,
  );
  const gradle = read("build.gradle");
  const production = gradle.slice(
    gradle.indexOf("        production {"),
    gradle.indexOf("\n    sourceSets {"),
  );
  assert.match(
    production,
    /buildConfigField "boolean", "FOUNDATION_INTERNAL_HOST", "false"/,
  );
});
