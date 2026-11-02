import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  checkMobilePreservation,
  checkHistoricalExtraction,
  checkCurrentSessionOwnership,
  root,
  android,
  ios,
} from "./mobile-source-locations.mjs";
const nativeEnabled = process.env.FOUNDATION_NATIVE_PRESERVATION_TESTS === "1";
test("initial extraction audit reconstructs all 36 immutable originals without Git or native tools", () => {
  const rows = checkHistoricalExtraction();
  assert.equal(rows.length, 36);
  assert.ok(rows.every((r) => r.historicalBodyEqual));
});
test("current Session core has one library owner and only explicit host IO/compatibility adapters", () => {
  const rows = checkCurrentSessionOwnership();
  assert.equal(rows.length, 36);
  assert.ok(rows.every((r) => r.currentWholeBodyEquivalent === false));
});
test(
  "initial 19 Android and 17 iOS extraction bodies remain auditable; current owners preserve declared crypto/floor/gate boundaries",
  { skip: !nativeEnabled },
  () => {
    const rows = checkMobilePreservation();
    assert.equal(rows.filter((r) => r.platform === "android").length, 19);
    assert.equal(rows.filter((r) => r.platform === "ios").length, 17);
    assert.ok(rows.every((r) => r.historicalBodyEqual));
    assert.ok(rows.every((r) => r.currentWholeBodyEquivalent === false));
  },
);
test(
  "Store key-alias/AAD and enrollment route mutants cannot hide in declared extraction projections",
  { skip: !nativeEnabled },
  () => {
    for (const [file, from, to] of [
      [
        path.join(android, "FoundationSessionPackage.kt"),
        "foundation.session.v2.aes.",
        "changed.session.v2.aes.",
      ],
      [
        path.join(android, "FoundationSessionPackage.kt"),
        "cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))",
        "cipher.updateAAD(ByteArray(0))",
      ],
      [
        path.join(ios, "FoundationSessionCandidateEnrollmentGateV1.h"),
        "FoundationCandidateEnrollmentSchema3BusinessUnavailable",
        "FoundationCandidateEnrollmentLegacyV2",
      ],
    ]) {
      const original = fs.readFileSync(file, "utf8");
      assert.ok(
        original.includes(from),
        "Mutant must target an actual current declaration",
      );
      const mutant = original.replace(from, to);
      assert.notEqual(mutant, original);
      assert.throws(
        () =>
          checkMobilePreservation((p, encoding) => {
            return p === file
              ? encoding
                ? mutant
                : Buffer.from(mutant)
              : fs.readFileSync(p, encoding);
          }),
        /Native declarations changed|Explicit Source3 witness binding missing/,
      );
    }
  },
);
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
