import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const fixture = JSON.parse(
  fs.readFileSync(
    new URL("./fixtures/preservation-format-pairs.json", import.meta.url),
    "utf8",
  ),
);
const hash = (value) => createHash("sha256").update(value).digest("hex");
for (const row of fixture.files) {
  assert.equal(
    hash(row.beforeUTF8),
    row.beforeSHA256,
    "Formatting before-capture hash mismatch",
  );
  assert.match(row.afterSHA256, /^[a-f0-9]{64}$/);
  assert.match(row.proof.semanticSHA256, /^[a-f0-9]{64}$/);
}
/** Exact one-time formatter outputs only. Does not strip whitespace, literals,
 * comments or arbitrary source, and does not replace the original extraction adaptations. */
export function beforeNativeFormatting(
  file,
  source,
  message = "Unexpected native behavior change",
) {
  const name = file.replaceAll("\\", "/");
  const rows = fixture.files.filter(
    (row) =>
      row.path === name ||
      row.path.endsWith("/" + name) ||
      (!name.includes("/") && path.basename(row.path) === name),
  );
  if (!rows.length) return source;
  const digest = hash(source);
  const matching = rows.filter(
    (row) => row.beforeSHA256 === digest || row.afterSHA256 === digest,
  );
  assert.equal(
    matching.length,
    1,
    message + ": source is outside exact formatting allowlist: " + file,
  );
  return matching[0].beforeUTF8;
}
export const formattingPairs = fixture.files;
