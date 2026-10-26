import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  checkMobilePreservation,
  root,
  android,
  ios,
  legacyEquivalent,
  originalSource,
} from "./mobile-source-locations.mjs";
test("all 19 Android and 17 iOS Session ownership files preserve original bodies across explicit native dependency/IO adaptations", () => {
  const rows = checkMobilePreservation();
  assert.equal(rows.filter((r) => r.platform === "android").length, 19);
  assert.equal(rows.filter((r) => r.platform === "ios").length, 17);
});
test("a Store AAD change and enrollment BusinessUnavailable bypass cannot hide in dependency normalization", () => {
  for (const [file, from, to] of [
    [
      path.join(android, "FoundationSessionPackage.kt"),
      "foundation.session.v2.aes.",
      "changed.session.v2.aes.",
    ],
    [
      path.join(ios, "FoundationSessionCandidateEnrollmentGateV1.h"),
      "FoundationCandidateEnrollmentSchema3BusinessUnavailable",
      "FoundationCandidateEnrollmentLegacyV2",
    ],
  ]) {
    assert.throws(
      () =>
        checkMobilePreservation((p, encoding) => {
          const raw = fs.readFileSync(p, encoding);
          return p === file
            ? (encoding ? raw : raw.toString()).replace(from, to)
            : raw;
        }),
      /Unexpected native behavior change/,
    );
  }
});
test("single library Session bridge registration with host-only ModuleStorage native adapters", () => {
  const main = fs.readFileSync(
    path.join(
      root,
      "apps/mobile/android/app/src/main/java/com/boilerplate/MainApplication.kt",
    ),
    "utf8",
  );
  assert.match(
    main,
    /import org\.foundation\.session\.FoundationSessionPackage/,
  );
  assert.equal([...main.matchAll(/FoundationSessionPackage\(\)/g)].length, 1);
  assert.ok(
    main.indexOf("FoundationSessionHost.configure(sessionConfiguration)") <
      main.indexOf("FoundationBootLedger.beginHostBoot(this)"),
  );
  const app = fs.readFileSync(
    path.join(root, "apps/mobile/ios/Boilerplate/AppDelegade.swift"),
    "utf8",
  );
  assert.ok(
    app.indexOf("FoundationSessionHostAdapter.configure()") <
      app.indexOf("FoundationBootLedger.beginHostBoot()"),
  );
  const pbx = fs.readFileSync(
    path.join(root, "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj"),
    "utf8",
  );
  assert.doesNotMatch(pbx, /FoundationSession\.mm in Sources/);
  assert.match(pbx, /FoundationSessionHostAdapter\.mm in Sources/);
  assert.equal(
    fs.existsSync(
      path.join(
        root,
        "apps/mobile/android/app/src/main/java/com/boilerplate/FoundationSessionPackage.kt",
      ),
    ),
    false,
  );
});
