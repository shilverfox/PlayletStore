import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import {
  hash,
  tree,
  validateContext,
  verifyPackageLock,
  validateRelative,
} from "./build-support.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
const inputs = JSON.parse(
  fs.readFileSync(path.join(here, "inputs.json"), "utf8"),
);
function privateDir(root) {
  assert.ok(
    path.isAbsolute(root) && fs.realpathSync(root) === root,
    "canonical-private-parent-required",
  );
  const s = fs.lstatSync(root);
  assert.ok(
    s.isDirectory() && s.uid === process.getuid() && (s.mode & 0o077) === 0,
    "private-parent-required",
  );
}
export function selectedSource(root, rel) {
  validateRelative(rel);
  assert.ok(
    path.isAbsolute(root) && fs.realpathSync(root) === root,
    "canonical-source-required",
  );
  let cursor = root;
  for (const part of rel.split("/")) {
    cursor = path.join(cursor, part);
    assert.ok(!fs.lstatSync(cursor).isSymbolicLink(), "source-symlink");
  }
  const file = path.join(root, rel),
    before = fs.lstatSync(file);
  assert.ok(
    before.isFile() && before.nlink === 1 && before.size <= 2 * 1024 * 1024,
    "source-file-type-or-size",
  );
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let bytes;
  try {
    const opened = fs.fstatSync(fd);
    assert.ok(
      opened.ino === before.ino && opened.dev === before.dev,
      "source-raced",
    );
    bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    assert.ok(
      after.size === before.size &&
        after.mtimeMs === before.mtimeMs &&
        bytes.length === before.size,
      "source-changed",
    );
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(fs.realpathSync(file), file, "source-raced");
  assert.ok(
    !/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(
      bytes.toString("utf8"),
    ) && !/AGE-SECRET-KEY-[A-Z0-9]{59}/.test(bytes.toString("utf8")),
    "private-key-in-source-input",
  );
  return bytes;
}
export function stageSources(root, target) {
  assert.equal(fs.existsSync(target), false, "source-stage-must-be-new");
  fs.mkdirSync(target, { mode: 0o755 });
  for (const rel of inputs.sourceFiles) {
    const bytes = selectedSource(root, rel);
    if (rel.endsWith("package-lock.json")) verifyPackageLock(bytes);
    const dst = path.join(target, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o755 });
    fs.writeFileSync(dst, bytes, { flag: "wx", mode: 0o644 });
  }
  return tree(target);
}
export function verifyAsset(bytes, expected) {
  assert.ok(
    bytes.length > 0 && bytes.length <= 32 * 1024 * 1024,
    "upstream-asset-size",
  );
  assert.equal(hash(bytes), expected, "upstream-asset-digest-mismatch");
  return bytes;
}
function readAsset(p) {
  assert.ok(
    path.isAbsolute(p) && fs.realpathSync(p) === p,
    "canonical-upstream-asset-required",
  );
  const s = fs.lstatSync(p);
  assert.ok(
    s.isFile() && s.nlink === 1 && s.size > 0 && s.size <= 32 * 1024 * 1024,
    "upstream-asset-size",
  );
  const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const current = fs.fstatSync(fd);
    assert.ok(
      current.ino === s.ino && current.dev === s.dev,
      "upstream-asset-raced",
    );
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
async function download(url, signal) {
  const allowed = new Set([
    "github.com",
    "raw.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
  ]);
  let current = url;
  for (let i = 0; i < 5; i++) {
    const u = new URL(current);
    assert.ok(
      u.protocol === "https:" && allowed.has(u.hostname),
      "upstream-url",
    );
    const r = await fetch(u, { redirect: "manual", signal });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const to = r.headers.get("location");
      assert.ok(to, "upstream-location");
      current = new URL(to, current).href;
      continue;
    }
    assert.ok(r.ok, "upstream-http-failed");
    const parts = [];
    let size = 0;
    for await (const part of r.body) {
      size += part.length;
      assert.ok(size <= 32 * 1024 * 1024, "upstream-asset-size");
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  throw Error("upstream-redirect-limit");
}
export async function prepare({
  sourceRoot,
  output,
  ageArchive,
  license,
  signal,
}) {
  signal?.throwIfAborted();
  assert.equal(
    Number(process.versions.node.split(".")[0]),
    24,
    "node24-required",
  );
  assert.ok(path.isAbsolute(output), "absolute-output-required");
  privateDir(path.dirname(output));
  assert.ok(!fs.existsSync(output), "context-must-be-new");
  fs.mkdirSync(output, { mode: 0o700 });
  try {
    stageSources(sourceRoot, path.join(output, "source"));
    for (const name of inputs.buildFiles)
      fs.writeFileSync(path.join(output, name), selectedSource(here, name), {
        flag: "wx",
        mode: 0o644,
      });
    const bounded = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(90000),
    ]);
    const archive = verifyAsset(
      ageArchive
        ? readAsset(ageArchive)
        : await download(inputs.age.archiveURL, bounded),
      inputs.age.archiveSHA256,
    );
    const legal = verifyAsset(
      license
        ? readAsset(license)
        : await download(inputs.age.licenseURL, bounded),
      inputs.age.licenseSHA256,
    );
    fs.mkdirSync(path.join(output, "upstream"), { mode: 0o755 });
    fs.writeFileSync(path.join(output, "upstream/age.tar.gz"), archive, {
      flag: "wx",
      mode: 0o644,
    });
    fs.writeFileSync(path.join(output, "upstream/LICENSE"), legal, {
      flag: "wx",
      mode: 0o644,
    });
    fs.writeFileSync(
      path.join(output, ".dockerignore"),
      "*\n!Dockerfile\n!inputs.json\n!build-support.mjs\n!test-entrypoint.mjs\n!context-manifest.json\n!.dockerignore\n!source/\n!source/**\n!upstream/\n!upstream/**\n",
      { flag: "wx", mode: 0o644 },
    );
    bounded.throwIfAborted();
    const manifest = { schemaVersion: 1, files: tree(output) };
    fs.writeFileSync(
      path.join(output, "context-manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      { flag: "wx", mode: 0o644 },
    );
    return {
      schemaVersion: 1,
      ...validateContext(output),
      context: output,
      sourceFiles: inputs.sourceFiles.length,
      arm64Only: true,
      networkUsed: !ageArchive || !license,
    };
  } catch {
    throw Error("prepare-failed-context-retained");
  }
}
function parse(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    assert.ok(
      ["--source-root", "--output", "--age-archive", "--license"].includes(
        args[i],
      ) &&
        args[i + 1] &&
        !out[args[i]],
      "prepare-arguments",
    );
    out[args[i]] = args[i + 1];
  }
  assert.ok(out["--source-root"] && out["--output"], "prepare-arguments");
  return {
    sourceRoot: out["--source-root"],
    output: out["--output"],
    ageArchive: out["--age-archive"],
    license: out["--license"],
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(JSON.stringify(await prepare(parse(process.argv.slice(2)))));
  } catch {
    console.error("ops-age-image-prepare-failed-private-context-retained");
    process.exitCode = 1;
  }
}
