import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const context = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const platform = process.argv[2];
if (!["android", "ios"].includes(platform) || process.argv.length !== 3)
  throw Error("Choose android or ios");
const declaration = JSON.parse(
  fs.readFileSync(new URL("./modules.json", import.meta.url), "utf8"),
);
const target = path.join(
  context,
  "dist/federation",
  platform,
  declaration.remote.name,
);
fs.mkdirSync(target, { recursive: true });
const require = createRequire(path.join(context, "package.json"));
const cli = require.resolve("@react-native-community/cli/build/bin.js");
const result = spawnSync(
  process.execPath,
  [
    cli,
    "bundle",
    "--platform",
    platform,
    "--dev",
    "false",
    "--config",
    "rspack.config.mjs",
    "--bundle-output",
    path.join(target, "index.bundle"),
    "--sourcemap-output",
    path.join(target, "index.map"),
    "--assets-dest",
    path.join(target, "assets"),
  ],
  {
    cwd: context,
    env: {
      ...process.env,
      FOUNDATION_FEDERATION_REMOTE: declaration.remote.name,
    },
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
