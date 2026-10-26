import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

import {
  validateHostModuleDeclarations,
  selectReleaseHostModules,
  assertReleaseHostArtifact,
  assertReleaseHostModuleSet,
} from "../foundation-module-runtime/src/host-declarations.ts";
import { readHostModuleDeclarations } from "./host-module-declarations.mjs";
import { createModule } from "./create-module.mjs";

const source = path.resolve(import.meta.dirname, "../..");
const row = (id) => ({
  runtimeIdentity: id + ":v1",
  expose: "./App",
  entryRoute: "App",
  usages: ["release"],
});
const raw = () => ({
  schemaVersion: 1,
  modules: {
    demo_a: row("demo_a"),
    demo_b: row("demo_b"),
    catalog_final: row("catalog_final"),
  },
});
function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "foundation-host-declarations-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cp = (rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(source, rel), path.join(root, rel));
  };
  for (const rel of [
    "apps/mobile/host-modules.json",
    "packages/foundation-ui/assets/foundation-sample.png",
    "packages/foundation-module-runtime/src/host-declarations.ts",
    "packages/tooling/host-module-declarations.mjs",
    "packages/tooling/module-definitions.mjs",
    "packages/tooling/create-module.mjs",
    "packages/module-contracts/artifact-manifest.mjs",
  ])
    cp(rel);
  fs.mkdirSync(path.join(root, "modules"));
  for (const name of ["demo-a", "demo-b"])
    fs.cpSync(
      path.join(source, "modules", name),
      path.join(root, "modules", name),
      { recursive: true },
    );
  return root;
}
test("compiled root declares only A/B; a discovered new descriptor remains unapproved until explicit registration", (t) => {
  const root = fixture(t);
  createModule({ root, moduleId: "catalog_final" });
  assert.deepEqual(Object.keys(readHostModuleDeclarations(root).modules), [
    "demo_a",
    "demo_b",
  ]);
  assert.throws(() =>
    selectReleaseHostModules(readHostModuleDeclarations(root), {
      catalog_final: "catalog_final:v1",
    }),
  );
  fs.writeFileSync(
    path.join(root, "apps/mobile/host-modules.json"),
    JSON.stringify(raw()),
  );
  assert.ok(readHostModuleDeclarations(root).modules.catalog_final);
});
test("explicit selection is a nonempty subset, immutable, detached and not automatically the entire registry", () => {
  const input = raw(),
    expected = { catalog_final: "catalog_final:v1" },
    approved = validateHostModuleDeclarations(input),
    selected = selectReleaseHostModules(approved, expected);
  expected.catalog_final = "catalog_final:v2";
  input.modules.catalog_final.runtimeIdentity = "catalog_final:v3";
  assert.deepEqual(selected.moduleIds, ["catalog_final"]);
  assert.equal(selected.identities.catalog_final, "catalog_final:v1");
  assert.equal(
    approved.modules.catalog_final.runtimeIdentity,
    "catalog_final:v1",
  );
  assert.ok(Object.isFrozen(approved));
  assert.ok(Object.isFrozen(approved.modules.catalog_final.usages));
  assert.ok(Object.isFrozen(selected.identities));
});
test("exact registration shape and unsupported usage/expose/route/identity reject", () => {
  for (const patch of [
    { extra: true },
    { expose: "./Other" },
    { entryRoute: "Other" },
    { usages: ["debug"] },
    { usages: ["release", "release"] },
    { usages: [] },
    { runtimeIdentity: "other:v1" },
    { runtimeIdentity: "catalog_final:v1\n" },
  ]) {
    const value = raw();
    Object.assign(value.modules.catalog_final, patch);
    assert.throws(
      () => validateHostModuleDeclarations(value),
      JSON.stringify(patch),
    );
  }
  for (const bad of [
    { ...raw(), extra: true },
    { schemaVersion: true, modules: {} },
    { schemaVersion: 2, modules: {} },
    { schemaVersion: 1, modules: [] },
    Object.assign(Object.create({ inherited: true }), raw()),
  ])
    assert.throws(() => validateHostModuleDeclarations(bad));
  assert.throws(() =>
    validateHostModuleDeclarations({
      schemaVersion: 1,
      modules: { "bad-id": row("bad-id") },
    }),
  );
});
test("unknown ids, wrong identities, inherited selection and empty selection never grant registration", () => {
  const approved = validateHostModuleDeclarations(raw());
  for (const bad of [
    {},
    { unknown: "unknown:v1" },
    { catalog_final: "catalog_final:wrong" },
    { catalog_final: true },
    Object.create({ catalog_final: "catalog_final:v1" }),
  ])
    assert.throws(() => selectReleaseHostModules(approved, bad));
});
test("selected artifact and exact complete set must match, including duplicates/missing/App route", () => {
  const approved = validateHostModuleDeclarations(raw()),
    selected = selectReleaseHostModules(approved, {
      catalog_final: "catalog_final:v1",
    });
  assert.equal(
    assertReleaseHostArtifact(approved, selected, {
      moduleId: "catalog_final",
      routes: ["App"],
    }).expose,
    "./App",
  );
  assertReleaseHostModuleSet(selected, ["catalog_final"]);
  for (const bad of [
    { moduleId: "demo_a", routes: ["App"] },
    { moduleId: "unknown", routes: ["App"] },
    { moduleId: "catalog_final", routes: ["Other"] },
    { moduleId: "catalog_final" },
    null,
  ])
    assert.throws(() => assertReleaseHostArtifact(approved, selected, bad));
  for (const ids of [
    Array(1),
    [],
    ["catalog_final", "catalog_final"],
    ["catalog_final", "demo_a"],
    ["demo_a"],
    [1],
  ])
    assert.throws(() => assertReleaseHostModuleSet(selected, ids));
});
test("registry capacity allows 128 explicitly bounded declarations and rejects 129", () => {
  const modules = Object.fromEntries(
    Array.from({ length: 128 }, (_, i) => ["module_" + i, row("module_" + i)]),
  );
  assert.equal(
    Object.keys(
      validateHostModuleDeclarations({ schemaVersion: 1, modules }).modules,
    ).length,
    128,
  );
  modules.module_extra = row("module_extra");
  assert.throws(() =>
    validateHostModuleDeclarations({ schemaVersion: 1, modules }),
  );
});
test("Node reader validates exact descriptor identity/App routes and does not follow special or symlink files", (t) => {
  for (const kind of [
    "identity",
    "route",
    "symlink",
    "fifo",
    "utf8",
    "capacity",
  ]) {
    const root = fixture(t),
      file = path.join(root, "apps/mobile/host-modules.json");
    if (kind === "identity") {
      const value = JSON.parse(fs.readFileSync(file));
      value.modules.demo_a.runtimeIdentity = "demo_a:v2";
      fs.writeFileSync(file, JSON.stringify(value));
    }
    if (kind === "route") {
      const p = path.join(root, "modules/demo-a/foundation-module.json"),
        d = JSON.parse(fs.readFileSync(p));
      d.routes = ["Other"];
      fs.writeFileSync(p, JSON.stringify(d));
    }
    if (kind === "symlink") {
      fs.renameSync(file, file + ".original");
      fs.symlinkSync(file + ".original", file);
    }
    if (kind === "fifo") {
      fs.unlinkSync(file);
      assert.equal(spawnSync("mkfifo", [file]).status, 0);
    }
    if (kind === "utf8") fs.writeFileSync(file, Buffer.from([0xc0, 0xaf]));
    if (kind === "capacity") fs.writeFileSync(file, Buffer.alloc(65537, 32));
    assert.throws(() => readHostModuleDeclarations(root), kind);
  }
});
