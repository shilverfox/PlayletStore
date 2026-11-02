import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p: string) =>
  readFileSync(new URL("../../" + p, import.meta.url), "utf8");
test("scanner authorization source routes through common platform broker", () => {
  const a = read(
    "packages/foundation-native-debug/android/scanner/src/main/java/org/foundation/debugtools/FoundationScannerActivity.kt",
  );
  const i = read(
    "packages/foundation-native-debug/ios/Scanner/FoundationNativeScannerViewController.mm",
  );
  const h = read(
    "apps/harmony/harmony/entry/src/internal/ets/foundation/FoundationDebug.ets",
  );
  assert.match(a, /FoundationPermissionBroker.request\(this\)/);
  assert.doesNotMatch(a, /requestPermissions\(/);
  assert.match(i, /FoundationRequestCameraPermission\(/);
  assert.doesNotMatch(i, /requestAccessForMediaType/);
  assert.match(
    h,
    /FoundationPermissionBroker.request\(this.ctx.uiAbilityContext\)/,
  );
  assert.doesNotMatch(h, /requestPermissionsFromUser\(/);
  const broker = read(
    "packages/foundation-native-permissions/android/src/main/java/org/foundation/permissions/FoundationPermissionsPackage.kt",
  );
  assert.match(
    broker,
    /code\s*!=\s*activeCode\s*\|\|\s*activityOwner\?\.get\(\)\s*!==\s*activity/,
  );
  assert.match(
    broker,
    /finally\s*\{\s*FoundationPermissionBroker.release\(\)\s*\}/,
  );
});
