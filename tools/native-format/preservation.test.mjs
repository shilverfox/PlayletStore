import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import {
  beforeNativeFormatting,
  formattingPairs,
  reviewedFormattingOutput,
  assertPreservedNativeDeclarations,
} from "./preservation.mjs";
const root = new URL("../../", import.meta.url);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const outputs = new Map();
function capturedOutput(row) {
  if (!outputs.has(row.path))
    outputs.set(row.path, reviewedFormattingOutput(row));
  return outputs.get(row.path);
}
test("pinned real formatter reproduces historical outputs; exact pairs map to their immutable original captures", () => {
  for (const row of formattingPairs) {
    const current = capturedOutput(row);
    assert.equal(hash(current), row.afterSHA256, row.path);
    assert.equal(beforeNativeFormatting(row.path, current), row.beforeUTF8);
    assert.equal(
      beforeNativeFormatting(row.path, row.beforeUTF8),
      row.beforeUTF8,
    );
  }
});
test("semantic changes and unrecorded whitespace cannot hide in formatting normalization", () => {
  for (const row of formattingPairs) {
    const current = capturedOutput(row);
    assert.throws(
      () => beforeNativeFormatting(row.path, current + "\n"),
      /outside exact formatting allowlist/,
    );
    const mutated = current.replace(
      /[A-Za-z_][A-Za-z_0-9]*/,
      "MUTATED_NATIVE_OWNER",
    );
    assert.notEqual(mutated, current);
    assert.throws(
      () => beforeNativeFormatting(row.path, mutated),
      /outside exact formatting allowlist/,
    );
  }
  const kotlin = formattingPairs.find((row) =>
    row.path.endsWith("/FoundationSessionPackage.kt"),
  );
  const code = capturedOutput(kotlin);
  assert.ok(code.includes("foundation.session.v2.aes."));
  assert.throws(
    () =>
      beforeNativeFormatting(
        kotlin.path,
        code.replace("foundation.session.v2.aes.", "wrong.session.v2.aes."),
      ),
    /outside exact formatting allowlist/,
  );
});

test("later additive production edits are refused by the historical whole-source adapter", () => {
  let changed = 0;
  for (const row of formattingPairs) {
    const current = fs.readFileSync(new URL(row.path, root), "utf8");
    if ([row.beforeSHA256, row.afterSHA256].includes(hash(current)))
      assert.equal(beforeNativeFormatting(row.path, current), row.beforeUTF8);
    else {
      changed++;
      assert.throws(
        () => beforeNativeFormatting(row.path, current),
        /outside exact formatting allowlist/,
      );
    }
  }
  assert(
    changed > 0,
    "This test documents the explicit boundary after additive native changes",
  );
});

test("scoped native preservation permits a declared additive method but rejects key/AAD/body changes and duplicate declarations", () => {
  const kotlin =
    'object Ledger { private val alias = "foundation.key.v1"; fun crypt(v:String) = "aad:" + v }';
  const names = ["Ledger.alias", "Ledger.crypt"];
  assertPreservedNativeDeclarations(
    "Ledger.kt",
    kotlin + "\nfun newReadOnlyPort() = 1",
    kotlin,
    names,
  );
  assert.throws(
    () =>
      assertPreservedNativeDeclarations(
        "Ledger.kt",
        kotlin.replace("foundation.key.v1", "attacker.key"),
        kotlin,
        names,
      ),
    /Native declarations changed/,
  );
  assert.throws(
    () =>
      assertPreservedNativeDeclarations(
        "Ledger.kt",
        kotlin.replace('"aad:"', '"aad: "'),
        kotlin,
        names,
      ),
    /Native declarations changed/,
  );
  const objc = 'static const char *Key(void) { return "foundation.key.v1"; }';
  assertPreservedNativeDeclarations(
    "Key.mm",
    objc + "\nstatic int NewPort(void) { return 1; }",
    objc,
    ["Key"],
  );
  assert.throws(
    () =>
      assertPreservedNativeDeclarations(
        "Key.mm",
        objc.replace("foundation.key.v1", "attacker.key"),
        objc,
        ["Key"],
      ),
    /Native declarations changed/,
  );
  assert.throws(
    () =>
      assertPreservedNativeDeclarations("Key.mm", objc + "\n" + objc, objc, [
        "Key",
      ]),
    /Expected one complete/,
  );
});
