import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { androidNativeSourceClosure } from "../../tooling/tests/android-native-closure.mjs";
import { android } from "./mobile-source-locations.mjs";

test("Session host native compilation closure includes current Boot, Storage V3 and Files production declarations", () => {
  const files = androidNativeSourceClosure([
    path.join(android, "SessionHostConfiguration.kt"),
  ]);
  const names = files.map((file) => path.basename(file));
  for (const expected of [
    "FoundationBootLedger.kt",
    "FoundationSessionCandidateKeyProviderV1.kt",
    "FoundationSessionStorageLeaseV3.kt",
    "ResourceSessionAuthorityV3.kt",
    "FoundationSessionResourceAuthorityV3.kt",
    "FoundationSessionAnonymousPolicyV3.kt",
    "FoundationReleaseModuleFilesGuardV3.kt",
  ])
    assert.ok(
      names.includes(expected),
      `Missing production dependency: ${expected}`,
    );
  assert.equal(new Set(files).size, files.length);
  assert.deepEqual(androidNativeSourceClosure(files), files);
});

test("native source closure fails on a missing requested source without a fallback", () => {
  const file = path.join(android, "MissingHarnessDependency.kt");
  assert.throws(
    () => androidNativeSourceClosure([file]),
    (error) => error.code === "ENOENT" && error.path === file,
  );
});
