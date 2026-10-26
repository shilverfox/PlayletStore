import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, lstatSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { inspectSignedIOSApp } from "../../packages/tooling/ios-candidate-key-signing-gate.mjs";

const [original, bundle, target, reportPath] = process.argv.slice(2);
assert(original && bundle && target && reportPath);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function files(root) {
  const found = {};
  function walk(directory) {
    for (const name of readdirSync(directory)) {
      const file = path.join(directory, name),
        stat = lstatSync(file);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) walk(file);
      else found[path.relative(root, file)] = hash(readFileSync(file));
    }
  }
  walk(root);
  return found;
}
function nativeText(binary) {
  const b = readFileSync(binary),
    slices = [];
  if (b.readUInt32BE(0) === 0xcafebabe) {
    for (let n = 0; n < b.readUInt32BE(4); n++)
      slices.push({
        cpu: b.readUInt32BE(8 + n * 20),
        base: b.readUInt32BE(16 + n * 20),
      });
  } else slices.push({ cpu: b.readUInt32LE(4), base: 0 });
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
    throw Error("Missing native text");
  });
}
const before = inspectSignedIOSApp(original);
assert.equal(
  before.info.CFBundleIdentifier,
  "org.reactjs.native.example.Boilerplate",
);
assert.equal(before.info.FoundationInternalHost, "YES");
assert.equal(before.entitlementsSource, "simulator-embedded-der-and-xml");
const beforeFiles = files(original),
  text = nativeText(path.join(original, before.info.CFBundleExecutable));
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
const empty = path.join(
  path.dirname(target),
  path.basename(target) + ".outer-empty.plist",
);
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
assert.deepEqual(after.entitlements, before.entitlements);
assert.deepEqual(after.info, before.info);
assert.deepEqual(
  nativeText(path.join(target, before.info.CFBundleExecutable)),
  text,
);
const afterFiles = files(target),
  changed = [];
for (const file of new Set([
  ...Object.keys(beforeFiles),
  ...Object.keys(afterFiles),
])) {
  if (beforeFiles[file] === afterFiles[file]) continue;
  assert(
    [
      "main.jsbundle",
      "_CodeSignature/CodeResources",
      before.info.CFBundleExecutable,
    ].includes(file),
    "Unexpected app change: " + file,
  );
  changed.push({
    path: file,
    before: beforeFiles[file] ?? null,
    after: afterFiles[file] ?? null,
  });
}
writeFileSync(
  reportPath,
  JSON.stringify(
    {
      before,
      after,
      nativeText: text,
      changedFiles: changed,
      originalAppFiles: beforeFiles,
      actualAppFiles: afterFiles,
      originalNativeByteIdentical:
        before.executableSha256 === after.executableSha256,
      note: "Only test JS and outer-signature metadata may change. Native __text and embedded simulator identity are exact. No production app or release signature was modified.",
    },
    null,
    2,
  ) + "\n",
);
