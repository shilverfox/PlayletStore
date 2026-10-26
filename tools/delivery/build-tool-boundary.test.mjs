import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateBuildToolBoundary } from "./build-tool-boundary.mjs";

function fixture(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-build-tool-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const files = {
    "index.mjs": 'export { create } from "./config.mjs";\n',
    "config.mjs":
      'import fs from "node:fs"; export function create() { return fs; }\n',
    "plugin.cjs": 'module.exports = () => require("react");\n',
    "index.d.ts": "export declare function create(): unknown;\n",
    "plugin.d.cts": "declare function plugin(): unknown; export = plugin;\n",
  };
  for (const [name, value] of Object.entries(files))
    fs.writeFileSync(path.join(directory, name), value);
  const item = {
    name: "@foundation/build-tool",
    absoluteDirectory: directory,
    buildTool: true,
    entry: "index.mjs",
    runtimeFiles: ["index.mjs", "config.mjs", "plugin.cjs"],
    declarationApiFiles: ["index.d.ts", "plugin.d.cts"],
    manifest: {
      files: Object.keys(files),
      types: "./index.d.ts",
      exports: {
        ".": { types: "./index.d.ts", import: "./index.mjs" },
        "./plugin": { types: "./plugin.d.cts", require: "./plugin.cjs" },
        "./package.json": "./package.json",
      },
      peerDependencies: { react: "19.2.3" },
      peerDependenciesMeta: { react: { optional: true } },
    },
  };
  return {
    directory,
    item,
    write: (name, text) => fs.writeFileSync(path.join(directory, name), text),
  };
}

test("build tools baseline complete explicit declarations including CommonJS plugin types", (t) => {
  const { item } = fixture(t);
  assert.match(validateBuildToolBoundary(item), /function create/);
  assert.match(validateBuildToolBoundary(item), /export = plugin/);
});

test("published exports and local imports cannot escape the reviewed runtime/declaration graph", (t) => {
  const { item, write } = fixture(t);
  item.manifest.exports["./hidden"] = "./hidden.mjs";
  assert.throws(() => validateBuildToolBoundary(item), /registered/);
  delete item.manifest.exports["./hidden"];
  write("config.mjs", 'export { missing } from "../host/private.mjs";');
  assert.throws(() => validateBuildToolBoundary(item), /registered|escape/);
  write("config.mjs", 'export { missing } from "./hidden.mjs";');
  assert.throws(() => validateBuildToolBoundary(item), /registered/);
  write("config.mjs", "export const value = 1;");
  write("index.d.ts", 'export type { Secret } from "./private.d.ts";');
  assert.throws(() => validateBuildToolBoundary(item), /registered/);
});

test("declared dependency closure does not allow undeclared imports or ranged build peers", (t) => {
  const { item, write } = fixture(t);
  write("config.mjs", 'import "unregistered-package";');
  assert.throws(() => validateBuildToolBoundary(item), /Undeclared/);
  write("config.mjs", 'export const value = require("react");');
  validateBuildToolBoundary(item);
  item.manifest.peerDependencies.react = "^19.2.3";
  assert.throws(() => validateBuildToolBoundary(item), /exact/);
});

test("NodeNext declaration edges require the matching published declaration, not only JavaScript", (t) => {
  const { item, write } = fixture(t);
  write("index.d.ts", 'export { default as plugin } from "./plugin.cjs";');
  validateBuildToolBoundary(item);
  item.declarationApiFiles = ["index.d.ts"];
  delete item.manifest.exports["./plugin"];
  item.manifest.files = item.manifest.files.filter(
    (name) => name !== "plugin.d.cts",
  );
  assert.throws(() => validateBuildToolBoundary(item), /registered/);
});

test("API and runtime files reject symlink escapes, test leaks and missing type exports", (t) => {
  const { item, directory } = fixture(t);
  fs.unlinkSync(path.join(directory, "config.mjs"));
  fs.symlinkSync(
    path.join(directory, "index.mjs"),
    path.join(directory, "config.mjs"),
  );
  assert.throws(() => validateBuildToolBoundary(item), /symbolic/);
  fs.unlinkSync(path.join(directory, "config.mjs"));
  fs.writeFileSync(
    path.join(directory, "config.mjs"),
    "export const value = 1;",
  );
  item.runtimeFiles.push("fixture.test.mjs");
  item.manifest.files.push("fixture.test.mjs");
  assert.throws(() => validateBuildToolBoundary(item), /development|Invalid/);
  item.runtimeFiles.pop();
  item.manifest.files.pop();
  delete item.manifest.exports["./plugin"].types;
  assert.throws(() => validateBuildToolBoundary(item), /types/);
});

test("context-loaded build peers are explicit exact requirements, separate from npm runtime peers", (t) => {
  const { item, write } = fixture(t);
  write(
    "config.mjs",
    'import { createRequire } from "node:module"; const require = createRequire(import.meta.url); export const value = require("build-peer");',
  );
  item.manifest.foundationBuildPeers = { "build-peer": "1.2.3" };
  validateBuildToolBoundary(item);
  item.manifest.foundationBuildPeers["build-peer"] = "^1.2.3";
  assert.throws(() => validateBuildToolBoundary(item), /exact/);
  item.manifest.foundationBuildPeers["build-peer"] = "1.2.3";
  item.manifest.peerDependencies["build-peer"] = "1.2.4";
  assert.throws(() => validateBuildToolBoundary(item), /unambiguous/);
});
