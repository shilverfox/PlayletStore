import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { applySwiftUIPatch, swiftUIPatch } from "./patch-react-native-swiftui.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "swiftui-patch-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const rn = path.join(root, "apps/mobile/node_modules/react-native");
  fs.mkdirSync(rn, { recursive: true });
  fs.writeFileSync(path.join(rn, "package.json"), '{"version":"0.84.0"}');
  const files = swiftUIPatch.patches.map((patch) => {
    const file = path.join(rn, patch.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(new URL("./fixtures/rn084-swiftui/" + path.basename(file), import.meta.url), file);
    return file;
  });
  return { root, rn, files, bytes: () => files.map((f) => fs.readFileSync(f)) };
}
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
test("exact locked upstream fixtures apply only two reviewed hunks and repeat without writes", (t) => {
  const f = fixture(t);
  assert.deepEqual(f.bytes().map(sha), swiftUIPatch.patches.map((p) => p.originalSha256));
  assert.equal(applySwiftUIPatch(f.root).changed, 2);
  assert.deepEqual(f.bytes().map(sha), swiftUIPatch.patches.map((p) => p.patchedSha256));
  const before = f.bytes();
  assert.equal(applySwiftUIPatch(f.root).changed, 0);
  assert.deepEqual(f.bytes(), before);
});
test("unknown second input refuses before mutating the first podspec", (t) => {
  const f = fixture(t);
  fs.appendFileSync(f.files[1], "# unexpected drift\n");
  const before = f.bytes();
  assert.throws(() => applySwiftUIPatch(f.root), /Unreviewed SwiftUI podspec bytes/);
  assert.deepEqual(f.bytes(), before);
});
test("unreviewed RN version refuses even when spec bytes match", (t) => {
  const f = fixture(t), before = f.bytes();
  fs.writeFileSync(path.join(f.rn, "package.json"), '{"version":"0.84.1"}');
  assert.throws(() => applySwiftUIPatch(f.root), /Unreviewed React Native version/);
  assert.deepEqual(f.bytes(), before);
});
test("dependency symlinks refuse instead of patching another installation", (t) => {
  const f = fixture(t), moved = f.files[1] + ".original";
  fs.renameSync(f.files[1], moved);
  fs.symlinkSync(moved, f.files[1]);
  assert.throws(() => applySwiftUIPatch(f.root), /Plain dependency path required/);
  assert.equal(sha(fs.readFileSync(moved)), swiftUIPatch.patches[1].originalSha256);
  assert.equal(sha(fs.readFileSync(f.files[0])), swiftUIPatch.patches[0].originalSha256);
});
test("real first write is restored when second write fails", (t) => {
  const f = fixture(t), before = f.bytes(), original = fs.writeFileSync;
  let failed = false;
  t.mock.method(fs, "writeFileSync", function (file, bytes, ...args) {
    if (file === f.files[1] && !failed) { failed = true; throw Error("synthetic disk failure"); }
    return original.call(this, file, bytes, ...args);
  });
  assert.throws(() => applySwiftUIPatch(f.root), /synthetic disk failure/);
  assert.equal(failed, true);
  assert.deepEqual(f.bytes(), before);
});
