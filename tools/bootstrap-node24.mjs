#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// Copy an explicitly selected, already installed runtime into persistent user
// storage. This never changes the global Node installation or shell profile.
const [nodeInput, npmInput] = process.argv.slice(2);
if (!nodeInput || !npmInput || process.argv.length !== 4)
  throw Error(
    "Usage: node tools/bootstrap-node24.mjs /absolute/node24 /absolute/npm-package-directory",
  );
const version = fs
  .readFileSync(new URL("../.node-version", import.meta.url), "utf8")
  .trim();
const source = fs.realpathSync(nodeInput);
const npmSource = fs.realpathSync(npmInput);
if (
  execFileSync(source, ["--version"], { encoding: "utf8" }).trim() !==
  "v" + version
)
  throw Error("Source Node must match .node-version");
const npmVersion = JSON.parse(
  fs.readFileSync(path.join(npmSource, "package.json"), "utf8"),
).version;
if (npmVersion !== "11.12.1") throw Error("Expected reviewed npm 11.12.1");
const target = path.join(
  os.homedir(),
  ".local/share/foundation/toolchains/node-v" + version,
);
const digest = (p) =>
  createHash("sha256").update(fs.readFileSync(p)).digest("hex");
if (fs.existsSync(target)) {
  const receipt = JSON.parse(
    fs.readFileSync(path.join(target, "toolchain.json"), "utf8"),
  );
  if (
    receipt.nodeSha256 !== digest(source) ||
    receipt.nodeSha256 !== digest(path.join(target, "bin/node"))
  )
    throw Error("Existing persistent runtime differs; refusing overwrite");
} else {
  fs.mkdirSync(path.join(target, "bin"), { recursive: true });
  fs.copyFileSync(source, path.join(target, "bin/node"));
  fs.chmodSync(path.join(target, "bin/node"), 0o755);
  fs.cpSync(npmSource, path.join(target, "lib/node_modules/npm"), {
    recursive: true,
    dereference: true,
  });
  for (const name of ["npm", "npx"])
    fs.symlinkSync(
      "../lib/node_modules/npm/bin/" + name + "-cli.js",
      path.join(target, "bin", name),
    );
}
const env = {
  ...process.env,
  PATH: path.join(target, "bin") + path.delimiter + process.env.PATH,
};
const installedNpm = execFileSync(path.join(target, "bin/npm"), ["--version"], {
  env,
  encoding: "utf8",
}).trim();
if (installedNpm !== npmVersion) throw Error("Copied npm validation failed");
fs.writeFileSync(
  path.join(target, "toolchain.json"),
  JSON.stringify(
    { node: version, npm: npmVersion, nodeSha256: digest(source) },
    null,
    2,
  ) + "\n",
);
console.log(target);
