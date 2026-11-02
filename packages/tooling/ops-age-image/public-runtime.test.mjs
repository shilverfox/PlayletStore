import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stageSources } from "./prepare.mjs";

test("ops compiled allowlist supports a physical offline npm install and real public service imports", (t) => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-ops-public-runtime-"),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const root = path.resolve(
    fileURLToPath(new URL("../../..", import.meta.url)),
  );
  const staged = path.join(temporary, "candidate");
  stageSources(root, staged);
  const registry = JSON.parse(
    fs.readFileSync(path.join(root, "foundation.packages.json"), "utf8"),
  );
  const catalog = registry.packages;
  const stagedManifests = new Map();
  for (const name of ["config", "app-upgrade"]) {
    const relative = "packages/foundation-" + name;
    const source = JSON.parse(
      fs.readFileSync(path.join(staged, relative, "package.json"), "utf8"),
    );
    const actual = JSON.parse(
      fs.readFileSync(path.join(root, relative, "package.json"), "utf8"),
    );
    const entry = catalog.find((item) => item.name === "@foundation/" + name);
    assert.ok(entry, "Published capability must have a catalog entry: " + name);
    assert.equal(entry.directory, relative);
    assert.equal(source.name, entry.name);
    assert.equal(source.version, entry.version ?? registry.release);
    assert.deepEqual(
      source,
      actual,
      "Staged manifest must be exact current source, not an invented install coordinate",
    );
    stagedManifests.set(name, source);
  }
  // The old schema files are conservative source provenance, never a resolver fallback.
  for (const name of ["config", "app-upgrade"]) {
    fs.rmSync(path.join(staged, "packages/foundation-" + name, "src"), {
      recursive: true,
    });
  }
  const install = spawnSync(
    process.platform === "win32" ? "npm.cmd" : "npm",
    [
      "install",
      "--prefix",
      staged,
      "--offline",
      "--install-links",
      "--omit=dev",
      "--omit=optional",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--no-save",
      "--package-lock=false",
      path.join(staged, "packages/foundation-config"),
      path.join(staged, "packages/foundation-app-upgrade"),
    ],
    {
      cwd: temporary,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH:
          path.dirname(process.execPath) + path.delimiter + process.env.PATH,
      },
    },
  );
  assert.equal(install.status, 0, install.stdout + install.stderr);
  for (const name of ["config", "app-upgrade"]) {
    const installed = path.join(staged, "node_modules/@foundation", name);
    assert.equal(fs.lstatSync(installed).isSymbolicLink(), false);
    assert.equal(fs.existsSync(path.join(installed, "src")), false);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(installed, "package.json")),
    );
    const source = stagedManifests.get(name);
    assert.equal(manifest.name, source.name);
    assert.equal(manifest.version, source.version);
    assert.deepEqual(manifest.exports, source.exports);
    assert.deepEqual(manifest.dependencies, source.dependencies);
    for (const file of fs.readdirSync(path.join(installed, "dist"))) {
      assert.deepEqual(
        fs.readFileSync(path.join(installed, "dist", file)),
        fs.readFileSync(
          path.join(staged, "packages/foundation-" + name, "dist", file),
        ),
      );
    }
  }
  fs.writeFileSync(
    path.join(staged, "probe.mjs"),
    `
    import assert from 'node:assert/strict';
    import {createConfigClient, ConfigError} from '@foundation/config';
    import {ConfigError as SchemaError} from '@foundation/config/schema';
    import {createAppUpgradeClient} from '@foundation/app-upgrade';
    import {catalog} from '@foundation/app-upgrade/schema';
    import {createConfigService} from './services/config-api/service.mjs';
    import {createAppUpgradeService} from './services/app-upgrade-api/service.mjs';
    assert.equal(ConfigError, SchemaError);
    for (const fn of [createConfigClient,createAppUpgradeClient,catalog,createConfigService,createAppUpgradeService]) assert.equal(typeof fn,'function');
    assert.throws(() => import.meta.resolve('@foundation/config/src/schema.ts'), {code:'ERR_PACKAGE_PATH_NOT_EXPORTED'});
  `,
  );
  const run = spawnSync(process.execPath, [path.join(staged, "probe.mjs")], {
    cwd: staged,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
