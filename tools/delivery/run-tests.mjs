import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { directInvocation, root } from "./catalog.mjs";

/** One reviewed list serves local and CI runs. Empty patterns fail instead of
 * silently dropping a moved suite; overlapping patterns run each file once. */
export function testFiles(base = root, registry) {
  registry ??= JSON.parse(
    fs.readFileSync(
      path.join(base, "tools/delivery/test-patterns.json"),
      "utf8",
    ),
  );
  if (
    registry.schemaVersion !== 1 ||
    !Array.isArray(registry.patterns) ||
    !registry.patterns.length
  )
    throw Error("Invalid SDK regression registry");
  const files = new Set();
  for (const pattern of registry.patterns) {
    if (
      typeof pattern !== "string" ||
      path.isAbsolute(pattern) ||
      pattern.split("/").includes("..")
    )
      throw Error("Test pattern must remain inside the repository");
    const matches = [...fs.globSync(pattern, { cwd: base })];
    if (!matches.length)
      throw Error("Test pattern matched no files: " + pattern);
    for (const match of matches) {
      const file = path.join(base, match);
      if (
        !fs.lstatSync(file).isFile() ||
        fs.lstatSync(file).isSymbolicLink() ||
        !fs.realpathSync(file).startsWith(fs.realpathSync(base) + path.sep)
      )
        throw Error("Test input must be a regular repository file: " + match);
      files.add(match);
    }
  }
  return [...files].sort();
}

export function runTests(args = process.argv.slice(2)) {
  if (Number(process.versions.node.split(".")[0]) !== 24)
    throw Error("SDK regressions require the locked Node 24 runtime");
  let junit;
  if (args.length) {
    if (args.length !== 2 || args[0] !== "--junit" || !args[1])
      throw Error("Usage: run-tests.mjs [--junit REPORT.xml]");
    junit = path.resolve(args[1]);
    fs.mkdirSync(path.dirname(junit), { recursive: true });
  }
  const files = testFiles();
  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-concurrency=4",
      ...(junit
        ? ["--test-reporter=junit", "--test-reporter-destination=" + junit]
        : []),
      ...files,
    ],
    { cwd: root, env: process.env, stdio: "inherit" },
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (directInvocation(import.meta.url)) process.exitCode = runTests();
