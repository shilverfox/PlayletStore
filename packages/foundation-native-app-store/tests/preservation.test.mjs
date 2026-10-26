import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const pkg = path.resolve(import.meta.dirname, ".."),
  original = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, "fixtures/original-native.json"),
    ),
  );
const old = (name) =>
  Object.entries(original).find(([f]) => f.endsWith("/" + name))[1];
const source = (name) => fs.readFileSync(path.join(pkg, name), "utf8");
test("exact old policy and Objective-C header retained; Android namespace is the only policy delta", () => {
  assert.equal(
    source(
      "android/src/main/java/org/foundation/appstore/FoundationAppStorePolicy.kt",
    ).replace("package org.foundation.appstore", "package com.boilerplate"),
    old("FoundationAppStorePolicy.kt").utf8,
  );
  for (const f of ["FoundationAppStore.h", "FoundationAppStorePolicy.h"])
    assert.equal(source("ios/" + f), old(f).utf8);
  for (const row of Object.values(original))
    assert.equal(
      crypto.createHash("sha256").update(row.utf8).digest("hex"),
      row.sha256,
    );
});
test("Android complete old bridge body retained after explicit configuration and namespace substitutions", () => {
  let s = source(
    "android/src/main/java/org/foundation/appstore/FoundationAppStorePackage.kt",
  )
    .replace("package org.foundation.appstore", "package com.boilerplate")
    .replace(
      "  private val configuration = FoundationAppStoreConfiguration.snapshot()\n",
      "",
    )
    .replaceAll("configuration.targets", "FoundationAppStoreTargets.targets")
    .replaceAll("configuration.scope", "FoundationAppStoreTargets.scope")
    .replace(
      "class FoundationAppStorePackage(private val configuration: AppStoreHostConfiguration? = null) : ReactPackage {",
      "class FoundationAppStorePackage : ReactPackage {",
    )
    .replace(
      "  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> {\n    if (configuration == null) FoundationAppStoreConfiguration.snapshot() else FoundationAppStoreConfiguration.configure(configuration)\n    return listOf(FoundationAppStoreModule(context))\n  }",
      "  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(FoundationAppStoreModule(context))",
    );
  assert.equal(s, old("FoundationAppStorePackage.kt").utf8);
});
test("iOS complete old bridge body retained after explicit immutable configuration substitutions", () => {
  let s = source("ios/FoundationAppStore.mm")
    .replace(
      '#import "FoundationAppStoreHostConfiguration.h"',
      '#if FOUNDATION_PRODUCTION\n#import "FoundationAppStoreProductionTargets.h"\n#else\n#import "FoundationAppStoreTargets.h"\n#endif',
    )
    .replace(
      "std::atomic_bool _closed; FoundationAppStoreHostConfiguration *_configuration;",
      "std::atomic_bool _closed;",
    )
    .replace(
      "- (instancetype)init { if ((self = [super init])) { _closed.store(false); _configuration = FoundationAppStoreConfigurationSnapshot(); } return self; }",
      "- (instancetype)init { if ((self = [super init])) _closed.store(false); return self; }",
    )
    .replace(
      "_configuration.scope, _configuration.targets",
      "FoundationAppStoreCompiledScope(), FoundationAppStoreCompiledTargets()",
    );
  assert.equal(s, old("FoundationAppStore.mm").utf8);
});
