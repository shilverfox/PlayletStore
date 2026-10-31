import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  deepLinkAndroidSource,
  deepLinkIosSource,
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

// Transitional P1-P3 guard: replace with retained compatibility fixtures when
// each host copy is retired. Never broaden normalization to hide behavior changes.
test("candidate DeepLink Android core differs only by the approved Kotlin namespace", () => {
  assert.equal(androidNames.length, 25);
  for (const name of androidNames) {
    const host = fs.readFileSync(deepLinkAndroidSource(name), "utf8");
    assert.match(host, /^package com\.boilerplate\r?$/m);
    const expected = host
      .replace(
        /^package com\.boilerplate\r?$/m,
        "package org.foundation.deeplink",
      )
      .replace(
        /^import com\.boilerplate\./gm,
        "import org.foundation.deeplink.",
      );
    assert.equal(fs.readFileSync(androidSource(name), "utf8"), expected, name);
  }
});

test("candidate DeepLink iOS core preserves all 47 implementation bytes", () => {
  assert.equal(iosNames.length, 47);
  for (const name of iosNames) {
    assert.deepEqual(
      fs.readFileSync(iosSource(name)),
      fs.readFileSync(deepLinkIosSource(name)),
      name,
    );
  }
});

test("candidate source locators do not switch the P0 live-host owner", () => {
  assert.notEqual(androidRoot, deepLinkAndroidRoot);
  assert.notEqual(iosRoot, deepLinkIosRoot);
  assert.equal(deepLinkKotlinPackage, "com.boilerplate");
  assert.ok(
    deepLinkAndroidRoot.endsWith(
      path.join(
        "apps",
        "mobile",
        "android",
        "app",
        "src",
        "main",
        "java",
        "com",
        "boilerplate",
      ),
    ),
  );
  assert.ok(
    deepLinkIosRoot.endsWith(path.join("apps", "mobile", "ios", "Boilerplate")),
  );
  for (const name of androidNames)
    assert.equal(path.dirname(androidSource(name)), androidRoot);
  for (const name of iosNames)
    assert.equal(path.dirname(iosSource(name)), iosRoot);
});
