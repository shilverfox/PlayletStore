import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateArtifacts } from "./validate-artifacts.mjs";
function fixture(t, entry = "entry.bundle") {
  const dir = mkdtempSync(path.join(tmpdir(), "foundation-artifacts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, "entry.bundle"), "entry");
  writeFileSync(
    path.join(dir, "mf-manifest.json"),
    JSON.stringify({
      name: "demo_a",
      metaData: { remoteEntry: { name: entry } },
      exposes: [{ assets: { js: { sync: ["chunk.bundle"], async: [] } } }],
    }),
  );
  return dir;
}
test("rejects a missing referenced chunk", (t) =>
  assert.throws(() => validateArtifacts(fixture(t), "demo_a"), /Missing/));
test("rejects traversal outside artifact root", (t) =>
  assert.throws(
    () => validateArtifacts(fixture(t, "../entry.bundle"), "demo_a"),
    /unsafe/,
  ));
test("rejects mismatched module identity", (t) =>
  assert.throws(() => validateArtifacts(fixture(t), "demo_b"), /Unexpected/));
test("accepts a complete artifact set", (t) => {
  const dir = fixture(t);
  writeFileSync(path.join(dir, "chunk.bundle"), "chunk");
  assert.deepEqual(validateArtifacts(dir, "demo_a"), {
    name: "demo_a",
    files: 2,
  });
});
