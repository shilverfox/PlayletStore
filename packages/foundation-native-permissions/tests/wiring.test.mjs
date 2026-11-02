import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../../..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const original = JSON.parse(
  read(
    "packages/foundation-native-permissions/tests/fixtures/original-native.json",
  ),
).files;
test("mobile hosts remove old complete implementation and register only independent library", () => {
  for (const p of Object.keys(original).filter((p) => !p.includes("Scan")))
    assert.equal(fs.existsSync(path.join(root, p)), false, p);
  const android = read(
    "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
  );
  assert.match(
    android,
    /import org\.foundation\.permissions\.FoundationPermissionsPackage/,
  );
  assert.equal(
    (android.match(/add\(FoundationPermissionsPackage\(/g) || []).length,
    1,
  );
  assert.match(
    android,
    /if\s*\(BuildConfig\.FOUNDATION_INTERNAL_HOST\)\s+CameraAvailability\.SYSTEM_FEATURE_CAMERA_ANY\s+else\s+CameraAvailability\.UNAVAILABLE/,
  );
  assert.ok(
    android.indexOf(
      "FoundationPermissionBroker.configure(permissionsConfiguration)",
    ) < android.indexOf("bootSnapshot = FoundationBootLedger.beginHostBoot"),
  );
  assert.match(
    read("apps/mobile/android/settings.gradle"),
    /include ':foundation-native-permissions'/,
  );
  assert.match(
    read("apps/mobile/android/app/build.gradle"),
    /implementation project\(":foundation-native-permissions"\)/,
  );
  const pbx = read("apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj");
  assert.doesNotMatch(
    pbx,
    /Boilerplate\/FoundationPermissions(?:Production)?\.(?:mm|h)/,
  );
  const pod = read("apps/mobile/ios/Podfile");
  assert.match(pod, /pod 'FoundationNativePermissions\/HostVariants'/);
  assert.match(
    pod,
    /FoundationPermissionsHostVariants\.configure\(installer, camera_configurations: \['Debug', 'Release'\]\)/,
  );
});
test("host aliases delegate to the sole packaged scanner and its unique permission broker", () => {
  const androidAlias = read(
    "apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationScanActivity.kt",
  );
  const iosAlias = read(
    "apps/mobile/ios/Boilerplate/FoundationScannerViewController.mm",
  );
  const iosHeader = read(
    "apps/mobile/ios/Boilerplate/FoundationScannerViewController.h",
  );
  assert.match(
    androidAlias,
    /class\s+FoundationScanActivity\s*:\s*org\.foundation\.debugtools\.FoundationScannerActivity\(\)/,
  );
  for (const method of ["prepare", "cancel", "cancelAndDrain"])
    assert.match(
      androidAlias,
      new RegExp(
        "fun\\s+" +
          method +
          "\\(id: String\\)\\s*=\\s*org\\.foundation\\.debugtools\\.FoundationScannerActivity\\." +
          method +
          "\\(id\\)",
      ),
    );
  assert.match(
    iosHeader,
    /#import <FoundationNativeDebug\/FoundationNativeScannerViewController\.h>/,
  );
  assert.match(
    iosHeader,
    /@interface FoundationScannerViewController : FoundationNativeScannerViewController/,
  );
  assert.match(
    iosAlias,
    /@implementation FoundationScannerViewController\s*@end/,
  );
  for (const source of [androidAlias, iosAlias])
    assert.doesNotMatch(
      source,
      /requestPermissions\(|requestAccessForMediaType|androidx\.camera|AVCaptureSession/,
    );
  const scanner = read(
    "packages/foundation-native-debug/android/scanner/src/main/java/org/foundation/debugtools/FoundationScannerActivity.kt",
  );
  assert.match(
    scanner,
    /import org\.foundation\.permissions\.FoundationPermissionBroker/,
  );
  assert.match(scanner, /FoundationPermissionBroker\.request\(this\)/);
  assert.match(
    scanner,
    /FoundationPermissionBroker\.complete\(this, requestCode\)/,
  );
  const iosScanner = read(
    "packages/foundation-native-debug/ios/Scanner/FoundationNativeScannerViewController.mm",
  );
  assert.match(
    iosScanner,
    /#import <FoundationNativePermissions\/FoundationPermissions\.h>/,
  );
  assert.match(iosScanner, /FoundationRequestCameraPermission\(/);
  assert.doesNotMatch(iosScanner, /requestAccessForMediaType/);
  assert.match(
    read("apps/mobile/android/app/build.gradle"),
    /debugImplementation\s+project\(["']:foundation-native-debug-scanner["']\)/,
  );
  assert.match(
    read("apps/mobile/android/app/build.gradle"),
    /releaseImplementation\s+project\(["']:foundation-native-debug-scanner["']\)/,
  );
  assert.doesNotMatch(
    read("apps/mobile/android/app/build.gradle"),
    /(?:^|\n)\s*(?:implementation|productionImplementation)\s+project\(["']:foundation-native-debug-scanner["']\)/,
  );
  assert.match(
    read("apps/mobile/ios/Podfile"),
    /pod 'FoundationNativeDebug\/Scanner'[^\n]+:configurations => \['Debug', 'Release'\]/,
  );
});
