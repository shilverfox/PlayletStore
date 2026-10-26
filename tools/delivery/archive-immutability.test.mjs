import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { publishArchive } from "./pack-packages.mjs";

function directory(t) {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-archive-immutability-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("publishing an identical archive preserves the existing inode and shared evidence", (t) => {
  const dir = directory(t),
    candidate = path.join(dir, "candidate"),
    target = path.join(dir, "archive");
  fs.writeFileSync(candidate, "reviewed immutable bytes");
  publishArchive(candidate, target);
  const inode = fs.statSync(target).ino;
  fs.unlinkSync(candidate);
  fs.writeFileSync(candidate, "reviewed immutable bytes");
  publishArchive(candidate, target);
  assert.equal(fs.statSync(target).ino, inode);
  assert.equal(fs.readFileSync(target, "utf8"), "reviewed immutable bytes");
});
test("different bytes cannot truncate an old archive or its hard-linked baseline", (t) => {
  const dir = directory(t),
    candidate = path.join(dir, "candidate"),
    target = path.join(dir, "archive"),
    baseline = path.join(dir, "baseline");
  fs.writeFileSync(target, "old migration bytes");
  fs.linkSync(target, baseline);
  fs.writeFileSync(candidate, "new unrelated bytes");
  assert.throws(
    () => publishArchive(candidate, target),
    /Refusing to overwrite immutable archive/,
  );
  assert.equal(fs.readFileSync(target, "utf8"), "old migration bytes");
  assert.equal(fs.readFileSync(baseline, "utf8"), "old migration bytes");
});
test("archive publication rejects symbolic source and target paths", (t) => {
  const dir = directory(t),
    source = path.join(dir, "source"),
    alias = path.join(dir, "alias"),
    target = path.join(dir, "target");
  fs.writeFileSync(source, "bytes");
  fs.symlinkSync(source, alias);
  assert.throws(() => publishArchive(alias, target), /regular file/);
  fs.symlinkSync(source, target);
  assert.throws(() => publishArchive(source, target), /regular file/);
});
