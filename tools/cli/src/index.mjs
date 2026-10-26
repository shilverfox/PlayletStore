#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const metadata = JSON.parse(
  await fs.readFile(path.join(here, "../package.json"), "utf8"),
);

/** SDK-only consumer: no native host, source checkout or dependency installation is copied. */
export async function createConsumer(
  target,
  { name = "foundation-consumer" } = {},
) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name))
    throw new Error("Invalid consumer package name");
  target = path.resolve(target);
  // Only the final directory is created. Existing directories are never merged or replaced.
  await fs.mkdir(target);
  try {
    const manifest = {
      name,
      version: "0.0.1",
      private: true,
      type: "module",
      scripts: { start: "node src/index.mjs" },
      engines: { node: ">=24 <25" },
      dependencies: {
        "@foundation/core": metadata.version,
        "@foundation/network": metadata.version,
        "@foundation/sdk": metadata.version,
      },
    };
    await fs.mkdir(path.join(target, "src"));
    await fs.writeFile(
      path.join(target, "package.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      { flag: "wx" },
    );
    await fs.copyFile(
      path.join(here, "../templates/index.mjs"),
      path.join(target, "src/index.mjs"),
    );
    await fs.copyFile(
      path.join(here, "../templates/README.md"),
      path.join(target, "README.md"),
    );
    return target;
  } catch (error) {
    await fs.rm(target, { recursive: true, force: true });
    throw error;
  }
}

if (
  process.argv[1] &&
  (await fs.realpath(process.argv[1])) === fileURLToPath(import.meta.url)
) {
  const [command, target, ...extra] = process.argv.slice(2);
  if (command !== "create-consumer" || !target || extra.length) {
    console.error(
      "Usage: foundation create-consumer <new-directory>\nCreates an SDK-only consumer; native app generation is not yet migrated.",
    );
    process.exitCode = 1;
  } else {
    try {
      console.log(await createConsumer(target));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
