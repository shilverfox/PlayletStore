import { beforeNativeFormatting } from "../../../tools/native-format/preservation.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (name) => readFileSync(path.join(root, name), "utf8");
const hash = (text) => createHash("sha256").update(text).digest("hex");
const base = "packages/foundation-native-lifecycle";

test("mobile extraction preserves the recorded pre-extraction implementations", () => {
  const kotlin = read(
    `${base}/android/src/main/java/org/foundation/lifecycle/FoundationLifecyclePackage.kt`,
  );
  assert.equal(
    hash(
      beforeNativeFormatting("FoundationLifecyclePackage.kt", kotlin).replace(
        "package org.foundation.lifecycle\n",
        "package com.boilerplate\n",
      ),
    ),
    "1290d91c20a4c1991990fc1bab14af4201199e2cdcdf8aa26acf4bf77d0fef24",
  );
  assert.equal(
    hash(read(`${base}/ios/FoundationLifecycle.h`)),
    "24cbae5eeef8dc46fc710df8145d6b22ccec7203af8f97360e39ce3dbfff0fe6",
  );
  assert.equal(
    hash(
      beforeNativeFormatting(
        "FoundationLifecycle.mm",
        read(`${base}/ios/FoundationLifecycle.mm`),
      ),
    ),
    "77f89f0db384931c8135a9a91570f214987f889afd20eb16d53f32e607f5abaa",
  );
  assert.doesNotMatch(
    kotlin,
    /com\.boilerplate|BuildConfig|Foundation(?:Session|Debug|Files)/,
  );
});

test("development hosts compile and register one library implementation", () => {
  for (const old of [
    "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationLifecyclePackage.kt",
    "apps/mobile/ios/Boilerplate/FoundationLifecycle.h",
    "apps/mobile/ios/Boilerplate/FoundationLifecycle.mm",
  ])
    assert.equal(existsSync(path.join(root, old)), false, old);
  const app = read(
    "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
  );
  assert.equal(app.match(/add\(FoundationLifecyclePackage\(\)\)/g)?.length, 1);
  assert.match(
    app,
    /import org\.foundation\.lifecycle\.FoundationLifecyclePackage/,
  );
  assert.equal(
    read("apps/mobile/android/app/build.gradle").match(
      /implementation project\(":foundation-native-lifecycle"\)/g,
    )?.length,
    1,
  );
  assert.equal(
    read("apps/mobile/android/settings.gradle").match(
      /include ':foundation-native-lifecycle'/g,
    )?.length,
    1,
  );
  assert.equal(
    read("apps/mobile/ios/Podfile").match(/pod 'FoundationNativeLifecycle'/g)
      ?.length,
    1,
  );
  assert.doesNotMatch(
    read("apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
    /FoundationLifecycle\.(?:h|mm)/,
  );
  assert.doesNotMatch(
    read("apps/mobile/ios/Boilerplate-Bridging-Header.h"),
    /FoundationLifecycle/,
  );
});
