import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  deepLinkAndroidRoot,
  deepLinkIosRoot,
  deepLinkKotlinPackage,
} from "../../tooling/tests/deeplink-native-sources.mjs";
import {
  androidNames,
  iosNames,
  androidSource,
  iosSource,
  androidRoot,
  iosRoot,
} from "./sources.mjs";

const baseline = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/host-extraction-hashes.json", import.meta.url),
    "utf8",
  ),
);
const digest = (value) => createHash("sha256").update(value).digest("hex");

test("retired Android core preserves original bytes except the approved Kotlin namespace", () => {
  assert.equal(androidNames.length, 25);
  for (const name of androidNames) {
    const actual = fs.readFileSync(androidSource(name), "utf8");
    assert.match(actual, /^package org\.foundation\.deeplink\r?$/m);
    const restored = actual
      .replace(
        /^package org\.foundation\.deeplink\r?$/m,
        "package com.boilerplate",
      )
      .replace(
        /^import org\.foundation\.deeplink\./gm,
        "import com.boilerplate.",
      );
    const before = baseline.files.find(
      (row) => row.platform === "android" && row.file === name,
    );
    assert.ok(before, name);
    assert.equal(digest(restored), before.sha256, name);
  }
});

test("retired iOS core preserves all 47 original implementation bytes", () => {
  assert.equal(iosNames.length, 47);
  for (const name of iosNames) {
    const before = baseline.files.find(
      (row) => row.platform === "ios" && row.file === name,
    );
    assert.ok(before, name);
    assert.equal(digest(fs.readFileSync(iosSource(name))), before.sha256, name);
  }
});

test("all DeepLink harnesses resolve the unique library owner without host fallback", () => {
  assert.equal(androidRoot, deepLinkAndroidRoot);
  assert.equal(iosRoot, deepLinkIosRoot);
  assert.equal(deepLinkKotlinPackage, "org.foundation.deeplink");
  for (const name of androidNames) {
    assert.equal(path.dirname(androidSource(name)), androidRoot);
    assert.equal(
      fs.existsSync(
        new URL(
          "../../../apps/mobile/android/app/src/main/java/com/boilerplate/" +
            name,
          import.meta.url,
        ),
      ),
      false,
    );
  }
  for (const name of iosNames) {
    assert.equal(path.dirname(iosSource(name)), iosRoot);
    assert.equal(
      fs.existsSync(
        new URL(
          "../../../apps/mobile/ios/Boilerplate/" + name,
          import.meta.url,
        ),
      ),
      false,
    );
  }
});
