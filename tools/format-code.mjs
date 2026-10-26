#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2];
if (!["--check", "--write"].includes(mode) || process.argv.length !== 3)
  throw Error("Usage: node tools/format-code.mjs --check|--write");
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (
      ["history", "node_modules", "build", "dist", "__pycache__"].includes(
        entry.name,
      )
    )
      return [];
    const name = path.join(dir, entry.name);
    return entry.isDirectory() ? files(name) : entry.isFile() ? [name] : [];
  });
}
const sources = files(path.join(root, "tools"));
const js = sources.filter((file) => /\.(?:[cm]?js|ts)$/.test(file));
const py = sources.filter((file) => file.endsWith(".py"));
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const prettier = path.join(root, "node_modules/prettier/bin/prettier.cjs");
run(process.execPath, [
  prettier,
  mode,
  ...js,
  "package.json",
  "foundation.packages.json",
  "foundation.bom.json",
]);
const black =
  process.env.FOUNDATION_BLACK ||
  [
    path.join(root, ".venv-format/bin/black"),
    path.join(os.homedir(), ".local/bin/black"),
  ].find((file) => fs.existsSync(file)) ||
  "black";
const blackVersion = spawnSync(black, ["--version"], { encoding: "utf8" });
if (blackVersion.error) throw blackVersion.error;
if (blackVersion.status !== 0 || !/\b25\.1\.0\b/.test(blackVersion.stdout))
  throw Error(
    "Install the locked Black version from tools/format-requirements.txt",
  );
run(black, [...(mode === "--check" ? ["--check"] : []), ...py]);
