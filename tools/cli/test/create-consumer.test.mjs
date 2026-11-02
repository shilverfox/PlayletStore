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
  const expected = {};
  for (const name of ["core", "network", "sdk"]) {
    const dependency = JSON.parse(
      await fs.readFile(
        new URL(
          `../../../packages/foundation-${name}/package.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    expected[dependency.name] = dependency.version;
  }
  assert.deepEqual(pkg.dependencies, expected);
  const source = await fs.readFile(path.join(output, "src/index.mjs"), "utf8");
  assert.ok(!source.includes("packages/"));
  assert.ok(!source.includes("../"));
  assert.ok(!source.includes("node_modules/"));
});

async function isolatedCli(t, mutateMetadata) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "foundation-cli-pins-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sourceRoot = fileURLToPath(new URL("..", import.meta.url));
  await fs.cp(path.join(sourceRoot, "src"), path.join(directory, "src"), {
    recursive: true,
  });
  await fs.cp(
    path.join(sourceRoot, "templates"),
    path.join(directory, "templates"),
    { recursive: true },
  );
  const metadata = JSON.parse(
    await fs.readFile(path.join(sourceRoot, "package.json"), "utf8"),
  );
  mutateMetadata(metadata);
  await fs.writeFile(
    path.join(directory, "package.json"),
    JSON.stringify(metadata),
  );
  const destination = path.join(directory, "consumer");
  const result = spawnSync(
    process.execPath,
    [path.join(directory, "src/index.mjs"), "create-consumer", destination],
    { encoding: "utf8" },
  );
  return { destination, result, metadata };
}

test("independent CLI releases preserve packaged SDK coordinates", async (t) => {
  const { destination, result, metadata } = await isolatedCli(t, (metadata) => {
    metadata.version = "9.9.9";
  });
  assert.equal(result.status, 0, result.stderr);
  const generated = JSON.parse(
    await fs.readFile(path.join(destination, "package.json"), "utf8"),
  );
  assert.deepEqual(generated.dependencies, metadata.peerDependencies);
  assert.ok(
    Object.values(generated.dependencies).every(
      (version) => version !== "9.9.9",
    ),
  );
});

test("missing or inexact packaged coordinates fail before creating the destination", async (t) => {
  for (const version of [undefined, "^0.1.0", "latest", "file:../sdk", 42]) {
    await t.test(String(version), async (t) => {
      const { destination, result } = await isolatedCli(t, (metadata) => {
        if (version === undefined)
          delete metadata.peerDependencies["@foundation/sdk"];
        else metadata.peerDependencies["@foundation/sdk"] = version;
      });
      assert.notEqual(result.status, 0);
      assert.match(
        result.stderr,
        /Invalid packaged SDK coordinate: @foundation\/sdk/,
      );
      await assert.rejects(fs.access(destination), { code: "ENOENT" });
    });
  }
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
