import {
  assertPreservedNativeDeclarations,
  assertPreservedNativeTokens,
} from "../../../tools/native-format/preservation.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  preserveAndroidBootStorage,
  preserveAndroidBootBridge,
  preserveIOSBootStorageAndBridge,
  originalBootBridgeMethods,
  failureJournalBridgeMethods,
} from "./source-locations.mjs";

import {
  legacyEquivalent,
  originalSource,
} from "../../foundation-native-session/tests/mobile-source-locations.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const library = path.join(root, "packages/foundation-native-boot");
const android = path.join(library, "android/src/main/java/org/foundation/boot");
const host = path.join(
  root,
  "apps/mobile/android/app/src/main/java/com/boilerplate",
);
const iosHost = path.join(root, "apps/mobile/ios/Boilerplate");
const read = (p) => fs.readFileSync(p, "utf8");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const baseline = JSON.parse(
  read(path.join(import.meta.dirname, "fixtures/mobile-original.json")),
);
const original = (suffix) => {
  const rows = baseline.files.filter((entry) => entry.path.endsWith(suffix));
  assert.equal(rows.length, 1);
  assert.equal(hash(rows[0].utf8Source), rows[0].sha256);
  return rows[0].utf8Source;
};

test(
  "original Android crypto/storage/boot recovery and all original bridge bodies remain unchanged; failure journal is additive",
  { skip: process.env.FOUNDATION_NATIVE_PRESERVATION_TESTS !== "1" },
  () => {
    const ledger = read(path.join(android, "FoundationBootLedger.kt"));
    preserveAndroidBootStorage(ledger, original("/FoundationBootLedger.kt"));
    const source = read(path.join(android, "FoundationBootPackage.kt"));
    preserveAndroidBootBridge(source, original("/FoundationBootPackage.kt"));
    const methods = [...source.matchAll(/@ReactMethod\s+fun\s+(\w+)/g)].map(
      (m) => m[1],
    );
    assert.deepEqual(
      methods.filter((n) => !failureJournalBridgeMethods.includes(n)),
      originalBootBridgeMethods,
    );
    assert.deepEqual(
      methods.filter((n) => failureJournalBridgeMethods.includes(n)),
      failureJournalBridgeMethods,
    );
  },
);
test(
  "original iOS crypto/storage/recovery UI and nine bridge bodies remain unchanged; begin-release guards and failure methods are explicit changes",
  { skip: process.env.FOUNDATION_NATIVE_PRESERVATION_TESTS !== "1" },
  () => {
    const source = read(path.join(library, "ios/FoundationBoot.mm"));
    preserveIOSBootStorageAndBridge(source, original("/FoundationBoot.mm"));
    const methods = [...source.matchAll(/RCT_EXPORT_METHOD\((\w+)/g)].map(
      (m) => m[1],
    );
    assert.deepEqual(
      methods.filter((n) => !failureJournalBridgeMethods.includes(n)),
      originalBootBridgeMethods,
    );
    assert.deepEqual(
      methods.filter((n) => failureJournalBridgeMethods.includes(n)),
      failureJournalBridgeMethods,
    );
    const header = read(path.join(library, "ios/FoundationBoot.h"));
    assert.match(header, /#import "FoundationBootConfiguration.h"/);
    // Existing methods are preserved; the new native-only configure/gate APIs
    // deliberately extend this header, so it no longer claims whole-byte identity.
    for (const method of [
      "beginHostBoot",
      "snapshot",
      "prepareReload",
      "retryHostBoot",
      "recoveryControllerWithRetry",
      "recoveryControllerWithSnapshot",
    ])
      assert.match(header, new RegExp("\\b" + method + "\\b"));
  },
);

test(
  "original enrollment authority is single-owned by Session library and reached by thin host adapters",
  { skip: process.env.FOUNDATION_NATIVE_PRESERVATION_TESTS !== "1" },
  () => {
    for (const record of baseline.authorityHashes) {
      const file = path.basename(record.path);
      const previous = originalSource(record.path);
      assert.equal(
        hash(previous),
        record.sha256,
        "Original authority fixture must remain intact",
      );
      const current = read(
        path.join(
          root,
          "packages/foundation-native-session",
          file.endsWith(".kt")
            ? "android/src/main/java/org/foundation/session"
            : "ios",
          file,
        ),
      );
      if (file === "FoundationSessionPackage.kt")
        assertPreservedNativeDeclarations(
          file,
          current,
          previous,
          [
            "root",
            "alias",
            "key",
            "hasKey",
            "file",
            "atomic",
            "installation",
            "crypt",
            "compositeCrypt",
            "sealExisting",
          ].map((n) => "FoundationSessionStore." + n),
        );
      else if (file === "FoundationSession.mm")
        assertPreservedNativeDeclarations(file, current, previous, [
          "FSRandom",
          "FSRead",
          "FSWrite",
          "FSHash",
          "FSAAD",
          "FSKeychainRead",
          "FSKeychainWrite",
          "FSCommitQuery",
        ]);
      else
        assertPreservedNativeDeclarations(file, current, previous, [
          "FCG1Require",
          "FCG1Root",
          "FCG1RootExists",
          "FCG1Tag",
          "FCG1Plain",
          "FCG1Final",
        ]);
    }
    for (const suffix of [
      "/FoundationCandidateEnrollmentGateV1.kt",
      "/FoundationCandidateEnrollmentGate.h",
    ]) {
      const before = baseline.files.find((f) => f.path.endsWith(suffix));
      const target = path.join(
        root,
        "packages/foundation-native-session",
        suffix.endsWith(".kt")
          ? "android/src/main/java/org/foundation/session"
          : "ios",
        path.basename(before.path),
      );
      const current = legacyEquivalent(path.basename(target), read(target));
      if (suffix.endsWith(".kt"))
        assertPreservedNativeDeclarations(
          path.basename(target),
          current,
          before.utf8Source,
          [
            "configured",
            "access",
            "preBootCheck",
            "beforeSessionLock",
            "beforeLegacyAccess",
            "beforeFreshMaterial",
          ].map((n) => "FoundationCandidateEnrollmentGateV1." + n),
        );
      else
        assertPreservedNativeTokens(
          path.basename(target),
          current,
          before.utf8Source,
        );
    }
    assert.equal(
      fs.existsSync(path.join(host, "FoundationBootPackage.kt")),
      false,
    );
    assert.equal(fs.existsSync(path.join(iosHost, "FoundationBoot.mm")), false);
    assert.match(
      read(path.join(host, "FoundationBootLedger.kt")),
      /^package com\.boilerplate\s+\/\*\*[^]*?\*\/\s+typealias FoundationBootLedger = org\.foundation\.boot\.FoundationBootLedger\s*$/,
    );
    assert.match(
      read(path.join(iosHost, "FoundationBoot.h")),
      /#import <FoundationNativeBoot\/FoundationBoot.h>/,
    );
  },
);

test("native preflight stays after each OS lock before original work; host config precedes early begin", () => {
  const ledger = read(path.join(android, "FoundationBootLedger.kt"));
  assert.match(
    ledger,
    /acquired\.use\s*\{\s*FoundationBootHost\.preflight\(context\)\s+work\(\)/,
  );
  const ios = read(path.join(library, "ios/FoundationBoot.mm"));
  assert.match(
    ios,
    /while\s*\(flock\(fd, LOCK_EX \| LOCK_NB\)[^]*?BootPreflightCheck\(\);\s*return work\(\);/,
  );
  const main = read(path.join(host, "MainApplication.kt"));
  assert.ok(
    main.indexOf("FoundationBootHost.configure(bootConfiguration)") <
      main.indexOf("FoundationBootLedger.beginHostBoot(this)"),
  );
  assert.match(
    main,
    /preflight = \{ context -> FoundationSessionHost\.preBootCheck\(context\) \}/,
  );
  const app = read(path.join(iosHost, "AppDelegade.swift"));
  assert.ok(
    app.indexOf("FoundationBootHostAdapter.configure()") <
      app.indexOf("FoundationBootLedger.beginHostBoot()"),
  );
  assert.match(
    read(path.join(iosHost, "FoundationBootHostAdapter.m")),
    /FoundationConfigureNativeBootPreflight\(\^\{\s+FoundationCandidateEnrollmentPreBootCheck\(\);/,
  );
});

test("publishable native sources have no host class or library BuildConfig dependency", () => {
  for (const file of [
    "FoundationBootLedger.kt",
    "FoundationBootPackage.kt",
    "BootHostConfiguration.kt",
  ]) {
    assert.doesNotMatch(
      read(path.join(android, file)),
      /com\.boilerplate|MainApplication|BuildConfig|FoundationCandidateEnrollmentGate/,
    );
  }
  assert.doesNotMatch(
    read(path.join(library, "ios/FoundationBoot.mm")),
    /FoundationCandidateEnrollment|FoundationSession/,
  );
  const pbx = read(
    path.join(root, "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
  );
  assert.doesNotMatch(pbx, /FoundationBoot\.mm/);
  assert.match(pbx, /FoundationBootHostAdapter\.m in Sources/);
});
