import { beforeNativeFormatting } from "../../../tools/native-format/preservation.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const root = path.resolve(import.meta.dirname, "../../..");
const pkg = path.join(root, "packages/foundation-native-permissions");
const original = JSON.parse(
  fs.readFileSync(
    path.join(pkg, "tests/fixtures/original-native.json"),
    "utf8",
  ),
).files;
const read = (p) => original[p].source;
const oldAndroid =
  "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationPermissionsPackage.kt";
const oldIos = "apps/mobile/ios/Boilerplate/";
const inserted = ` @Volatile private var configuration:PermissionsHostConfiguration?=null
 /** Configure before first use. An availability query freezes the default too. */
 @Synchronized fun configure(value:PermissionsHostConfiguration) {
  val previous=configuration
  if(previous!=null){check(previous==value){"Permissions host configuration is process-wide and frozen"};return}
  check(!busy.get()){"Cannot configure permissions while physical UI is active"}
  configuration=value
 }
 @Synchronized private fun hostConfiguration():PermissionsHostConfiguration = configuration ?: PermissionsHostConfiguration().also{configuration=it}
 internal fun freezeConfiguration(){hostConfiguration()}
 fun hasCamera(context:android.content.Context):Boolean = hostConfiguration().cameraAvailability.hasCamera(context)
`;
test("portable test-only original fixture matches fixed pre-extraction hashes", () => {
  const expected = {
    "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationPermissionsPackage.kt":
      "2af45bd6f3ca5e95e1f5e8600488cd45a779a5357269f80decf46d7dbe55c2c7",
    "apps/mobile/ios/Boilerplate/FoundationPermissions.h":
      "bf3605df08fa07bd25ccd0e740cfca915859041dbdaa09f9661ebde32b9d2bc1",
    "apps/mobile/ios/Boilerplate/FoundationPermissions.mm":
      "2a3ce8c8039b76fe0b4ae36e70668abc06824bb425dfa14ed2d48eed48f2e264",
    "apps/mobile/ios/Boilerplate/FoundationPermissionsProduction.mm":
      "5f766376735e4fa050fb0aac6a8c5da9581aad9b4e450470b1f2bc1a56de0202",
    "apps/mobile/android/app/src/internal/java/com/boilerplate/FoundationScanActivity.kt":
      "cf59e108bb0175bde385cff8362662ea9b251cd52e44a4c4720799b5e2a579ee",
    "apps/mobile/ios/Boilerplate/FoundationScannerViewController.mm":
      "009a100e06554a382f7f562bf3419a4aa84a9da325d1ebc41d93b7ea992ca035",
  };
  for (const [p, hash] of Object.entries(expected)) {
    assert.equal(original[p].sha256, hash, p);
    assert.equal(
      crypto.createHash("sha256").update(original[p].source).digest("hex"),
      hash,
      p,
    );
    assert.equal(Buffer.byteLength(original[p].source), original[p].bytes, p);
  }
});
test("Android full old implementation differs only in declared namespace/configuration adaptations", () => {
  let expected = read(oldAndroid).replace(
    "package com.boilerplate",
    "package org.foundation.permissions",
  );
  expected = expected.replace(
    "object FoundationPermissionBroker {\n",
    "object FoundationPermissionBroker {\n" + inserted,
  );
  expected = expected
    .replace(
      "FoundationInternalDebugAdapter.hasCamera(activity)",
      "hasCamera(activity)",
    )
    .replace(
      "FoundationInternalDebugAdapter.hasCamera(ctx)",
      "FoundationPermissionBroker.hasCamera(ctx)",
    );
  expected = expected.replace(
    "class FoundationPermissionsPackage:ReactPackage {override fun createNativeModules(c:ReactApplicationContext):List<NativeModule> = listOf(FoundationPermissionsModule(c));",
    "class FoundationPermissionsPackage(private val configuration:PermissionsHostConfiguration?=null):ReactPackage {override fun createNativeModules(c:ReactApplicationContext):List<NativeModule> {if(configuration==null)FoundationPermissionBroker.freezeConfiguration()else FoundationPermissionBroker.configure(configuration);return listOf(FoundationPermissionsModule(c))};",
  );
  const actual = fs.readFileSync(
    path.join(
      pkg,
      "android/src/main/java/org/foundation/permissions/FoundationPermissionsPackage.kt",
    ),
    "utf8",
  );
  assert.equal(
    beforeNativeFormatting("FoundationPermissionsPackage.kt", actual),
    expected,
  );
  assert.equal((actual.match(/@ReactMethod/g) || []).length, 4);
  assert.doesNotMatch(
    actual,
    /com\.boilerplate|FoundationInternalDebugAdapter|FoundationSession|FoundationBoot/,
  );
});
test("iOS full implementations are exact original bodies following variant guard", () => {
  for (const [v, f] of [
    ["camera", "FoundationPermissions.mm"],
    ["production", "FoundationPermissionsProduction.mm"],
  ]) {
    const actual = fs.readFileSync(path.join(pkg, "ios", v, f), "utf8");
    assert.equal(
      beforeNativeFormatting(f, actual).split("\n").slice(3).join("\n"),
      read(oldIos + f),
    );
    assert.match(actual, /^#if /);
    assert.equal((actual.match(/RCT_EXPORT_METHOD\(/g) || []).length, 4);
  }
  assert.ok(
    fs
      .readFileSync(path.join(pkg, "ios/FoundationPermissions.h"), "utf8")
      .startsWith(read(oldIos + "FoundationPermissions.h")),
  );
});
