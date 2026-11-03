import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { sessionDebugPolicySource } from "./kotlin-declaration-source.mjs";

test("Session Debug facade extraction survives ktfmt KDoc wrapping", () => {
  const facade = "object SessionDebugPolicy {\n  fun validate() = Unit\n}\n";
  for (const comment of [
    "/** Native noBackup-directory checkpoint. */",
    "/**\n * Native noBackup-directory checkpoint.\n */",
  ]) {
    assert.equal(
      sessionDebugPolicySource(
        `${facade}\n${comment}\nclass SessionTrustedOsBase(context: Context) {}`,
      ),
      facade,
    );
  }
  const actual = fs.readFileSync(
    new URL(
      "../android/src/main/java/org/foundation/session/FoundationSessionNativeServices.kt",
      import.meta.url,
    ),
    "utf8",
  );
  const extracted = sessionDebugPolicySource(actual);
  assert.ok(extracted.startsWith("object SessionDebugPolicy {"));
  assert.ok(
    extracted.includes("FoundationDebugIdentityRegistry.validate(raw)"),
  );
  assert.ok(!extracted.includes("SessionTrustedOsBase"));
});

test("Session Debug facade extraction rejects missing declaration boundaries", () => {
  for (const source of [
    "",
    "object SessionDebugPolicy {",
    "object SessionDebugPolicy {\nclass SessionTrustedOsBase(",
  ])
    assert.throws(
      () => sessionDebugPolicySource(source),
      /Actual Session Debug facade boundary missing/,
    );
});
