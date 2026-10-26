import fs from "node:fs";
import { execFileSync } from "node:child_process";
const version = fs
  .readFileSync(new URL("../.node-version", import.meta.url), "utf8")
  .trim();
const manager = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).packageManager;
if (process.versions.node !== version) throw Error("Expected Node " + version);
if (
  "npm@" + execFileSync("npm", ["--version"], { encoding: "utf8" }).trim() !==
  manager
)
  throw Error("Expected " + manager);
console.log("Locked toolchain verified: Node " + version + ", " + manager);
