import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { sourceDigest, lockFiles } from "./ci-foundation.mjs";

function fixture(t) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-source-fonts-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  function put(file, value = "fixture") {
    const target = path.join(base, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
    return target;
  }
  for (const file of [
    ...lockFiles,
    "apps/mobile/package.json",
    "apps/mobile/rspack.config.mjs",
    "apps/mobile/babel.config.js",
    "apps/harmony/package.json",
    "apps/harmony/metro.modules.config.js",
  ])
    put(file);
  return { base, put };
}
const raw = "apps/harmony/harmony/entry/src/main/resources/rawfile";
test("authored rawfile font and license changes invalidate real source identity while generated artifacts do not", (t) => {
  const { base, put } = fixture(t);
  put(`${raw}/fonts/sample.ttf`, "native-font-one");
  put(`${raw}/fonts/OFL.txt`, "license-one");
  const first = sourceDigest(base);
  put(`${raw}/assets/assets/image.png`, "generated-image");
  put(`${raw}/bundle.harmony.bundle`, "generated-bundle");
  assert.equal(sourceDigest(base), first);
  put(`${raw}/fonts/sample.ttf`, "native-font-two");
  const second = sourceDigest(base);
  assert.notEqual(second, first);
  put(`${raw}/fonts/OFL.txt`, "license-two");
  const third = sourceDigest(base);
  assert.notEqual(third, second);
  fs.unlinkSync(path.join(base, raw, "fonts/sample.ttf"));
  assert.notEqual(sourceDigest(base), third);
});
test("static rawfile fonts reject symlinked directories and members rather than hashing outside checkout", (t) => {
  const { base, put } = fixture(t);
  const fonts = path.join(base, raw, "fonts");
  fs.mkdirSync(path.dirname(fonts), { recursive: true });
  const outside = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-fonts-outside-"),
  );
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "sample.ttf"), "outside");
  fs.symlinkSync(outside, fonts);
  assert.throws(() => sourceDigest(base), /Source symlink forbidden/);
  fs.unlinkSync(fonts);
  put(`${raw}/fonts/OFL.txt`, "license");
  fs.symlinkSync(
    path.join(outside, "sample.ttf"),
    path.join(fonts, "sample.ttf"),
  );
  assert.throws(() => sourceDigest(base), /Source symlink forbidden/);
  fs.rmSync(fonts, { recursive: true });
  fs.symlinkSync(path.join(outside, "missing-font-directory"), fonts);
  assert.throws(() => sourceDigest(base), /Source symlink forbidden/);
  fs.unlinkSync(fonts);
  fs.rmSync(path.join(base, raw), { recursive: true });
  fs.mkdirSync(path.join(outside, "fonts"));
  fs.writeFileSync(path.join(outside, "fonts/sample.ttf"), "outside");
  fs.symlinkSync(outside, path.join(base, raw));
  assert.throws(() => sourceDigest(base), /Source symlink forbidden/);
});
