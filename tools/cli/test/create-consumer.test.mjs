import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createConsumer } from "../src/index.mjs";

test("installed CLI launched through a filesystem alias actually creates its consumer", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "foundation-cli-alias-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const alias = path.join(directory, "foundation.mjs");
  await fs.symlink(
    fileURLToPath(new URL("../src/index.mjs", import.meta.url)),
    alias,
  );
  const destination = path.join(directory, "consumer");
  const result = spawnSync(
    process.execPath,
    [alias, "create-consumer", destination],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    JSON.parse(
      await fs.readFile(path.join(destination, "package.json"), "utf8"),
    ).name,
    "foundation-consumer",
  );
});

test("consumer contains only application entry and exact package dependencies", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "foundation-generator-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const output = path.join(directory, "consumer");
  await createConsumer(output, { name: "independent-app" });
  assert.deepEqual((await fs.readdir(output)).sort(), [
    "README.md",
    "package.json",
    "src",
  ]);
  const pkg = JSON.parse(
    await fs.readFile(path.join(output, "package.json"), "utf8"),
  );
  assert.deepEqual(pkg.dependencies, {
    "@foundation/core": "0.1.0-next.0",
    "@foundation/network": "0.1.0-next.0",
    "@foundation/sdk": "0.1.0-next.0",
  });
  const source = await fs.readFile(path.join(output, "src/index.mjs"), "utf8");
  assert.ok(!source.includes("packages/"));
  assert.ok(!source.includes("../"));
  assert.ok(!source.includes("node_modules/"));
});

test("existing destination and invalid identities are rejected before changing user files", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "foundation-generator-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, "keep.txt"), "user-data");
  await assert.rejects(createConsumer(directory), { code: "EEXIST" });
  await assert.rejects(
    createConsumer(path.join(directory, "new"), { name: "../bad" }),
    /Invalid/,
  );
  assert.equal(
    await fs.readFile(path.join(directory, "keep.txt"), "utf8"),
    "user-data",
  );
  await assert.rejects(fs.access(path.join(directory, "new")), {
    code: "ENOENT",
  });
});
