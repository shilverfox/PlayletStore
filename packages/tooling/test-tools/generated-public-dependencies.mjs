import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Legacy generated reader compatibility after explicit public dependency install.
// This is test preparation, not a self-contained generated App delivery path.
export function installGeneratedConfigDependency(project, source) {
  const packageDirectory = path.join(source, "packages/foundation-config");
  const coreDirectory = path.join(source, "packages/foundation-core");
  const coreExpected = JSON.parse(
    fs.readFileSync(path.join(coreDirectory, "package.json"), "utf8"),
  );
  assert.equal(coreExpected.name, "@foundation/core");
  const expected = JSON.parse(
    fs.readFileSync(path.join(packageDirectory, "package.json"), "utf8"),
  );
  assert.equal(expected.name, "@foundation/config");
  const consumer = path.join(project, "packages/foundation-module-runtime");
  const consumerManifest = JSON.parse(
    fs.readFileSync(path.join(consumer, "package.json"), "utf8"),
  );
  assert.equal(consumerManifest.dependencies[expected.name], expected.version);
  for (const member of expected.files)
    assert.ok(
      fs.statSync(path.join(packageDirectory, member)).isFile(),
      member,
    );
  const install = spawnSync(
    "npm",
    [
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--workspaces=false",
      "--omit=dev",
      "--install-links=true",
      "--package-lock=false",
      "--save-exact",
      packageDirectory,
      coreDirectory,
    ],
    {
      cwd: consumer,
      encoding: "utf8",
      timeout: 120000,
      env: {
        ...process.env,
        PATH:
          path.dirname(process.execPath) + path.delimiter + process.env.PATH,
      },
    },
  );
  assert.equal(
    install.status,
    0,
    `Public Config installation failed: ${install.error ?? ""}\n${install.stdout}\n${install.stderr}`,
  );
  const installedDirectory = path.join(
    consumer,
    "node_modules/@foundation/config",
  );
  assert.ok(
    fs.existsSync(installedDirectory),
    `Config entity absent after npm: ${install.stdout}\n${install.stderr}\n${fs.readFileSync(path.join(consumer, "package.json"), "utf8")}`,
  );
  assert.equal(fs.lstatSync(installedDirectory).isSymbolicLink(), false);
  const actual = JSON.parse(
    fs.readFileSync(path.join(installedDirectory, "package.json"), "utf8"),
  );
  assert.equal(actual.name, expected.name);
  assert.equal(actual.version, expected.version);
  for (const member of expected.files)
    assert.deepEqual(
      fs.readFileSync(path.join(installedDirectory, member)),
      fs.readFileSync(path.join(packageDirectory, member)),
      member,
    );
  const coreInstalled = path.join(consumer, "node_modules/@foundation/core");
  assert.equal(fs.lstatSync(coreInstalled).isSymbolicLink(), false);
  assert.equal(fs.existsSync(path.join(coreInstalled, "src")), false);
  const coreActual = JSON.parse(
    fs.readFileSync(path.join(coreInstalled, "package.json"), "utf8"),
  );
  assert.equal(coreActual.name, coreExpected.name);
  assert.equal(coreActual.version, coreExpected.version);
  for (const member of coreExpected.files)
    assert.deepEqual(
      fs.readFileSync(path.join(coreInstalled, member)),
      fs.readFileSync(path.join(coreDirectory, member)),
      member,
    );
  const resolved = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const config = await import("@foundation/config");
       const core = await import("@foundation/core");
       const coreEntry = import.meta.resolve("@foundation/core");
       const canonicalCore = await import(coreEntry);
       if (core.ModuleScope !== canonicalCore.ModuleScope) throw Error("Core identity split");
       const scope = new core.ModuleScope({moduleId:"reader-test",sessionId:"test"});
       scope.dispose();
       try { import.meta.resolve("@foundation/core/src/index.ts"); throw Error("Core private source exposed"); }
       catch (error) { if(error.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error; }
       if (typeof config.ConfigError !== "function") throw Error("ConfigError missing");
       const entry = import.meta.resolve("@foundation/config");
       const schema = import.meta.resolve("@foundation/config/schema");
       console.log(JSON.stringify({ entry, schema, coreEntry, coreIdentity:true, errorName: new config.ConfigError("closed").name }));`,
    ],
    { cwd: consumer, encoding: "utf8", timeout: 10000 },
  );
  assert.equal(resolved.status, 0, resolved.stderr);
  const entry = JSON.parse(resolved.stdout);
  assert.equal(entry.errorName, "ConfigError");
  assert.equal(entry.coreIdentity, true);
  assert.equal(
    entry.coreEntry,
    new URL("dist/index.js", "file://" + coreInstalled + "/").href,
  );
  assert.equal(
    entry.entry,
    new URL("dist/index.js", "file://" + installedDirectory + "/").href,
  );
  assert.equal(
    entry.schema,
    new URL("dist/schema.js", "file://" + installedDirectory + "/").href,
  );
  return {
    consumer: consumerManifest.name,
    name: actual.name,
    version: actual.version,
    physicalPackage: true,
    compiledMembers: expected.files.filter((member) =>
      member.startsWith("dist/"),
    ),
    ...entry,
  };
}
