import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
const [sourcePods, destinationPods, reportFile, omit] = process.argv.slice(2);
if (!sourcePods || !destinationPods || !reportFile || process.argv.length > 6)
  throw Error(
    "Usage: node reuse-rn-binary-downloads.mjs <existing-shared-Pods> <owned-temp-Pods> <new-report.json> [core-debug]",
  );
if (fs.existsSync(reportFile))
  throw Error("Refusing to overwrite cache receipt");
assert.notEqual(path.resolve(sourcePods), path.resolve(destinationPods));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const records = [];
for (const [directory, prefix, version] of [
  ["ReactNativeDependencies-artifacts", "reactnative-dependencies", "0.84.0"],
  ["ReactNativeCore-artifacts", "reactnative-core", "0.84.0"],
  ["hermes-engine-artifacts", "hermes-ios", "250829098.0.7"],
]) {
  for (const configuration of ["debug", "release"]) {
    const name = prefix + "-" + version + "-" + configuration + ".tar.gz";
    if (
      omit === "core-debug" &&
      directory === "ReactNativeCore-artifacts" &&
      configuration === "debug"
    ) {
      records.push({ name, status: "OMITTED_ACTIVE_DOWNLOAD" });
      continue;
    }
    const source = path.join(sourcePods, directory, name),
      target = path.join(destinationPods, directory, name);
    const stat = fs.lstatSync(source);
    assert.ok(stat.isFile() && !stat.isSymbolicLink());
    const check = spawnSync("gzip", ["-t", source]);
    assert.equal(check.status, 0, "Incomplete source archive " + source);
    const bytes = fs.readFileSync(source),
      hash = sha(bytes);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      assert.equal(
        sha(fs.readFileSync(target)),
        hash,
        "Existing cache differs",
      );
      records.push({
        source,
        target,
        bytes: bytes.length,
        sha256: hash,
        status: "EXISTING_EXACT_BYTES",
      });
    } else {
      const clone = spawnSync("cp", ["-c", source, target]);
      assert.equal(clone.status, 0, "APFS binary archive clone failed");
      assert.equal(sha(fs.readFileSync(target)), hash);
      records.push({
        source,
        target,
        bytes: bytes.length,
        sha256: hash,
        status: "APFS_CLONED_BINARY_DOWNLOAD",
      });
    }
  }
}
fs.mkdirSync(path.dirname(reportFile), { recursive: true });
fs.writeFileSync(
  reportFile,
  JSON.stringify(
    {
      scope:
        "Selective reuse of complete official-version RN/Hermes binary download archives only; no Pod project, sources, node_modules, or build cache copied. Active .download files untouched.",
      status: "PASSED",
      records,
      executedSource: {
        sha256: sha(fs.readFileSync(import.meta.filename)),
        utf8Source: fs.readFileSync(import.meta.filename, "utf8"),
      },
    },
    null,
    2,
  ) + "\n",
);
