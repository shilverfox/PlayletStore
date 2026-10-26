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
    /if \(BuildConfig\.FOUNDATION_INTERNAL_HOST\) CameraAvailability\.SYSTEM_FEATURE_CAMERA_ANY else CameraAvailability\.UNAVAILABLE/,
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
test("native scanner behavior unchanged except importing the unique packaged broker", () => {
  const a =
    "apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationScanActivity.kt";
  const i = "apps/mobile/ios/Boilerplate/FoundationScannerViewController.mm";
  assert.equal(
    read(a),
    original[a].source.replace(
      "package com.boilerplate\n",
      "package com.boilerplate\nimport org.foundation.permissions.FoundationPermissionBroker\n",
    ),
  );
  assert.equal(
    read(i),
    original[i].source.replace(
      '#import "FoundationPermissions.h"',
      "#import <FoundationNativePermissions/FoundationPermissions.h>",
    ),
  );
});
