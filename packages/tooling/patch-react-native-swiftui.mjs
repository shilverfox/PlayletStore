#!/usr/bin/env node
/** Exact two-hunk upstream backport for locked RN 0.84.0; no linker surgery. */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
export const swiftUIPatch = JSON.parse(fs.readFileSync(path.join(here, "react-native-084-swiftui.patch.json"), "utf8"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function plain(root, relative) {
  let current = root;
  const parts = relative.split("/");
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile()))
      throw Error("Plain dependency path required: " + relative);
  }
  return current;
}
export function applySwiftUIPatch(root = path.resolve(here, "../..")) {
  const directory = "apps/mobile/node_modules/react-native/";
  const pkg = JSON.parse(fs.readFileSync(plain(root, directory + "package.json"), "utf8"));
  if (pkg.version !== swiftUIPatch.reactNativeVersion)
    throw Error("Unreviewed React Native version; SwiftUI patch refused");
  // Validate BOTH files before changing either; unknown or partial edits fail closed.
  const files = swiftUIPatch.patches.map((patch) => {
    const file = plain(root, directory + patch.path), original = fs.readFileSync(file);
    const hash = sha(original);
    if (hash === patch.patchedSha256) return { file, original, patched: original, changed: false };
    if (hash !== patch.originalSha256) throw Error("Unreviewed SwiftUI podspec bytes: " + patch.path);
    const text = original.toString("utf8");
    if (text.split(patch.original).length !== 2) throw Error("SwiftUI patch hunk mismatch");
    const patched = Buffer.from(text.replace(patch.original, patch.replacement));
    if (sha(patched) !== patch.patchedSha256) throw Error("SwiftUI patch output mismatch");
    return { file, original, patched, changed: true };
  });
  try {
    for (const file of files) if (file.changed) fs.writeFileSync(file.file, file.patched);
  } catch (error) {
    const rollback = [];
    for (const file of files) if (file.changed) {
      try { fs.writeFileSync(file.file, file.original); } catch (failure) { rollback.push(failure); }
    }
    if (rollback.length) throw new AggregateError([error, ...rollback], "SwiftUI patch write/rollback failed");
    throw error;
  }
  return { reactNativeVersion: pkg.version, changed: files.filter((f) => f.changed).length };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(applySwiftUIPatch()));
