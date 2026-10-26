// Simulator-only test-JS copy. Never alters a published/native source or app.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  lstatSync,
  existsSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { inspectSignedIOSApp } from "../../packages/tooling/ios-candidate-key-signing-gate.mjs";

const [original, bundle, target, reportPath] = process.argv.slice(2);
assert(original && bundle && target && reportPath && !existsSync(target));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function files(root) {
  const result = {};
  function walk(directory) {
    for (const name of readdirSync(directory)) {
      const file = path.join(directory, name),
        stat = lstatSync(file);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(file);
      else result[path.relative(root, file)] = hash(readFileSync(file));
    }
  }
  walk(root);
  return result;
}
function textSections(file) {
  const b = readFileSync(file),
    slices = [];
  if (b.length < 32) return null;
  if (b.readUInt32BE(0) === 0xcafebabe) {
    for (let n = 0; n < b.readUInt32BE(4); n++)
      slices.push({
        cpu: b.readUInt32BE(8 + n * 20),
        base: b.readUInt32BE(16 + n * 20),
      });
  } else if (b.readUInt32LE(0) === 0xfeedfacf)
    slices.push({ cpu: b.readUInt32LE(4), base: 0 });
  else return null;
  return slices.map(({ cpu, base }) => {
    assert.equal(b.readUInt32LE(base), 0xfeedfacf);
    let cmd = base + 32;
    for (let n = 0; n < b.readUInt32LE(base + 16); n++) {
      if (b.readUInt32LE(cmd) === 0x19)
        for (let i = 0; i < b.readUInt32LE(cmd + 64); i++) {
          const s = cmd + 72 + i * 80;
          if (
            b
              .subarray(s, s + 16)
              .toString()
              .replaceAll("\0", "") === "__text"
          ) {
            const size = Number(b.readBigUInt64LE(s + 40)),
              offset = base + b.readUInt32LE(s + 48);
            return { cpu, sha256: hash(b.subarray(offset, offset + size)) };
          }
        }
      cmd += b.readUInt32LE(cmd + 4);
    }
    throw Error("Mach-O lacks native __text: " + file);
  });
}
const before = inspectSignedIOSApp(original);
assert(
  [
    "org.example.nativebootconsumer",
    "org.reactjs.native.example.Boilerplate",
  ].includes(before.info.CFBundleIdentifier),
);
assert.equal(before.entitlementsSource, "simulator-embedded-der-and-xml");
assert.equal(before.adHoc, true);
const originalFiles = files(original),
  nativeText = {};
for (const file of Object.keys(originalFiles)) {
  const text = textSections(path.join(original, file));
  if (text) nativeText[file] = text;
}
assert(nativeText[before.info.CFBundleExecutable]);
run("cp", ["-cR", original, target]);
writeFileSync(path.join(target, "main.jsbundle"), readFileSync(bundle));
const outer = run("codesign", ["-d", "--entitlements", ":-", original]);
if (outer) {
  const decoded = spawnSync("plutil", ["-convert", "json", "-o", "-", "-"], {
    input: outer,
    encoding: "utf8",
  });
  assert.equal(decoded.status, 0);
  assert.deepEqual(JSON.parse(decoded.stdout), {});
}
const empty = target + ".outer-empty.plist";
writeFileSync(
  empty,
  '<?xml version="1.0"?><plist version="1.0"><dict/></plist>',
);
run("codesign", [
  "--force",
  "--sign",
  "-",
  "--entitlements",
  empty,
  "--timestamp=none",
  "--generate-entitlement-der",
  target,
]);
const after = inspectSignedIOSApp(target);
assert.deepEqual(after.info, before.info);
assert.deepEqual(after.entitlements, before.entitlements);
for (const [file, text] of Object.entries(nativeText))
  assert.deepEqual(textSections(path.join(target, file)), text);
const actualFiles = files(target),
  changes = [];
for (const file of new Set([
  ...Object.keys(originalFiles),
  ...Object.keys(actualFiles),
])) {
  if (originalFiles[file] === actualFiles[file]) continue;
  assert(
    [
      "main.jsbundle",
      "_CodeSignature/CodeResources",
      before.info.CFBundleExecutable,
    ].includes(file),
    "Unexpected change: " + file,
  );
  changes.push({
    path: file,
    before: originalFiles[file] ?? null,
    after: actualFiles[file] ?? null,
  });
}
writeFileSync(
  reportPath,
  JSON.stringify(
    {
      scope:
        "JS-only local Simulator test product; same Info/ATS, every native __text and embedded Keychain identity; no native rebuild or production signing",
      before,
      after,
      originalFiles,
      actualFiles,
      nativeText,
      changes,
      bundleSha256: hash(readFileSync(bundle)),
    },
    null,
    2,
  ) + "\n",
);
