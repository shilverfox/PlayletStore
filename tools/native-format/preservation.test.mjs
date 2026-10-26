import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { beforeNativeFormatting, formattingPairs } from "./preservation.mjs";
const root = new URL("../../", import.meta.url);
const hash = (value) => createHash("sha256").update(value).digest("hex");
test("only exact reviewed formatter outputs map back to unchanged before captures", () => {
  for (const row of formattingPairs) {
    const current = fs.readFileSync(new URL(row.path, root), "utf8");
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
    const current = fs.readFileSync(new URL(row.path, root), "utf8");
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
  const code = fs.readFileSync(new URL(kotlin.path, root), "utf8");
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
