import { beforeNativeFormatting } from "../../../tools/native-format/preservation.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  legacyEquivalentIOSBoot,
  legacyEquivalentAndroidLedger,
  legacyEquivalentAndroidPackage,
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

test("entire Android Boot ledger and all11 bridge bodies preserve the captured original", () => {
  assert.equal(
    legacyEquivalentAndroidLedger(
      read(path.join(android, "FoundationBootLedger.kt")),
    ),
    original("/FoundationBootLedger.kt"),
  );
  const source = read(path.join(android, "FoundationBootPackage.kt"));
  assert.equal(
    legacyEquivalentAndroidPackage(source),
    original("/FoundationBootPackage.kt"),
  );
  assert.deepEqual(
    [...source.matchAll(/@ReactMethod\s+fun\s+(\w+)/g)].map((m) => m[1]),
    [
      "getState",
      "markHostReady",
      "beginRelease",
      "beginReleaseScoped",
      "getPolicyCancellation",
      "ackPolicyCancellation",
      "prepareReleaseHealth",
      "getReleaseHealth",
      "ackReleaseHealth",
      "cancelRelease",
      "markRelease",
    ],
  );
});

test("entire iOS ledger, recovery UI and all11 bridge bodies preserve the captured original", () => {
  const source = read(path.join(library, "ios/FoundationBoot.mm"));
  assert.equal(legacyEquivalentIOSBoot(source), original("/FoundationBoot.mm"));
  assert.equal([...source.matchAll(/RCT_EXPORT_METHOD\(/g)].length, 11);
  assert.equal(
    read(path.join(library, "ios/FoundationBoot.h")),
    '#pragma once\n#import "FoundationBootConfiguration.h"\n' +
      original("/FoundationBoot.h"),
  );
});

test("original enrollment authority is single-owned by Session library and reached by thin host adapters", () => {
  for (const record of baseline.authorityHashes) {
    assert.equal(
      hash(
        legacyEquivalent(
          path.basename(record.path),
          read(
            path.join(
              root,
              "packages/foundation-native-session",
              record.path.endsWith(".kt")
                ? "android/src/main/java/org/foundation/session"
                : "ios",
              path.basename(record.path),
            ),
          ),
        ),
      ),
      record.sha256,
    );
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
    assert.equal(
      legacyEquivalent(path.basename(target), read(target)),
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
});

test("native preflight stays after each OS lock before original work; host config precedes early begin", () => {
  const ledger = beforeNativeFormatting(
    "FoundationBootLedger.kt",
    read(path.join(android, "FoundationBootLedger.kt")),
  );
  assert.match(
    ledger,
    /acquired\.use \{ FoundationBootHost\.preflight\(context\); work\(\) \}/,
  );
  const ios = beforeNativeFormatting(
    "FoundationBoot.mm",
    read(path.join(library, "ios/FoundationBoot.mm")),
  );
  assert.match(
    ios,
    /while\(flock\(fd,LOCK_EX\|LOCK_NB\)[^]*?BootPreflightCheck\(\);return work\(\);/,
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
