#!/usr/bin/env node
// Extract only the pinned, reviewed public source archives already shipped in this template.
import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile),
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const deps = path.join(root, "apps/harmony/native-deps");
const pins = [
  [
    "curl-8.22.0.tar.xz",
    "f7ef3ae8a22e521f289803fe93543eb64c329b58aa73a9e224dfd915a2a5f4f7",
  ],
  [
    "mbedtls-3.6.7.tar.bz2",
    "a7e8bcbec0e6f761b4af24f25677626b35f762f68eef79c08677a363212d11f6",
  ],
];
let current = path.parse(deps).root;
for (const part of deps.slice(current.length).split(path.sep)) {
  current = path.join(current, part);
  if ((await fs.lstat(current)).isSymbolicLink())
    throw Error("Symlink dependency root");
}
const destination = path.join(deps, "src");
await fs.mkdir(destination); // New directory required. Never overwrite an existing extraction.
try {
  for (const [name, digest] of pins) {
    const archive = path.join(deps, "archives", name);
    const content = await fs.readFile(archive);
    if (createHash("sha256").update(content).digest("hex") !== digest)
      throw Error("Archive checksum mismatch");
    await run("tar", ["-xf", archive, "-C", destination]);
  }
  console.log(
    "Pinned Harmony native sources extracted. Install JS/SDK dependencies separately.",
  );
} catch (error) {
  await fs.rm(destination, { recursive: true, force: true });
  throw error;
}
