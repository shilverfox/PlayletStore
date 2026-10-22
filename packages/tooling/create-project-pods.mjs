#!/usr/bin/env node
// RN's local/prebuilt podspec checksum can change after relocation; dependency versions cannot.
import * as fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applySwiftUIPatch, swiftUIPatch } from "./patch-react-native-swiftui.mjs";
import { applyPrebuiltCachePatch } from "./patch-react-native-prebuilt-cache.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const directory = path.join(root, "apps/mobile/ios"),
  lock = path.join(directory, "Podfile.lock");
const before = await fs.readFile(lock, "utf8");
const normalize = (text) =>
  swiftUIPatch.patches.reduce((result, patch) => {
    const name = path.basename(patch.path, ".podspec");
    const pattern = new RegExp(`^(  ${name}:) ([a-f0-9]{40})$`, "gm");
    if ([...result.matchAll(pattern)].length !== 1)
      throw Error("Missing/duplicate SwiftUI podspec checksum: " + name);
    return result.replace(pattern, (line, prefix, checksum) => {
      if (![patch.originalPodspecChecksum, patch.patchedPodspecChecksum].includes(checksum))
        throw Error("Unreviewed SwiftUI podspec checksum: " + name);
      return prefix + " <reviewed-swiftui-podspec-checksum>";
    });
  }, text).replace(
    /^(  (?:hermes-engine|React-Core-prebuilt|ReactNativeDependencies):) [a-f0-9]{40}$/gm,
    "$1 <relocatable-podspec-checksum>",
  );
// Reject unknown initial lock state before either dependency or Pods mutation.
const normalizedBefore = normalize(before);
applySwiftUIPatch(root);
console.log("Prebuilt cache guard:", applyPrebuiltCachePatch(root));
try {
  const { stdout, stderr } = await promisify(execFile)("pod", ["install"], {
    cwd: directory,
    maxBuffer: 16 * 1024 * 1024,
  });
  const after = await fs.readFile(lock, "utf8");
  if (normalizedBefore !== normalize(after))
    throw Error(
      "Unexpected Podfile.lock change: versions or unrelated spec checksums changed",
    );
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  console.log(
    "Verified: only reviewed relocatable and exact SwiftUI backport checksums may differ.",
  );
} catch (error) {
  await fs.writeFile(lock, before);
  throw error;
}
