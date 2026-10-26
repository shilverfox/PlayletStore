import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildPackages,
  deliverySource,
  packageBuildLayout,
} from "./build-packages.mjs";

function fixture(t) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-source-graph-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const directory = path.join(base, "capability");
  fs.mkdirSync(path.join(directory, "src/detail"), { recursive: true });
  fs.writeFileSync(
    path.join(directory, "package.json"),
    JSON.stringify({
      name: "@foundation/example",
      version: "0.1.0-next.0",
      type: "module",
    }),
  );
  const item = {
    name: "@foundation/example",
    directory: "capability",
    entry: "src/index.ts",
    sourceFiles: ["src/index.ts", "src/detail/value.ts"],
  };
  fs.writeFileSync(
    path.join(base, "foundation.packages.json"),
    JSON.stringify({
      schemaVersion: 1,
      release: "0.1.0-next.0",
      packages: [item],
    }),
  );
  return { base, directory, item };
}

test("closed multi-file package compiles, removes stale outputs and executes without source imports", async (t) => {
  const { base, directory } = fixture(t);
  fs.writeFileSync(
    path.join(directory, "src/index.ts"),
    'export { value } from "./detail/value.ts"; export type Value = import("./detail/value.ts").Value; export const lazy = () => import("./detail/value.ts");',
  );
  fs.writeFileSync(
    path.join(directory, "src/detail/value.ts"),
    "export type Value = { count: number }; export const value: Value = {count: 7};",
  );
  fs.mkdirSync(path.join(directory, "dist"));
  fs.writeFileSync(
    path.join(directory, "dist/stale.js"),
    'throw Error("obsolete")',
  );
  assert.deepEqual(buildPackages(base), ["@foundation/example"]);
  assert.equal(fs.existsSync(path.join(directory, "dist/stale.js")), false);
  const output = await import(
    pathToFileURL(path.join(directory, "dist/index.js"))
  );
  assert.equal(output.value.count, 7);
  assert.equal((await output.lazy()).value, output.value);
  assert.match(
    fs.readFileSync(path.join(directory, "dist/index.d.ts"), "utf8"),
    /detail\/value\.js/,
  );
  assert.doesNotMatch(
    fs.readFileSync(path.join(directory, "dist/index.js"), "utf8"),
    /\.ts["']/,
  );
});

test("unregistered sibling, symlink escape and own-source type errors fail before publication", (t) => {
  const { base, directory } = fixture(t);
  fs.writeFileSync(
    path.join(directory, "src/index.ts"),
    'export { value } from "./hidden.ts";',
  );
  fs.writeFileSync(
    path.join(directory, "src/hidden.ts"),
    "export const value = 1;",
  );
  fs.writeFileSync(
    path.join(directory, "src/detail/value.ts"),
    "export const value = 1;",
  );
  assert.throws(
    () => buildPackages(base),
    /Unregistered local delivery import/,
  );
  assert.equal(fs.existsSync(path.join(directory, "dist")), false);
  fs.writeFileSync(
    path.join(directory, "src/index.ts"),
    'export { value } from "./detail/value.ts";',
  );
  const outside = path.join(base, "outside.ts");
  fs.writeFileSync(outside, "export const value = 1;");
  fs.rmSync(path.join(directory, "src/detail/value.ts"));
  fs.symlinkSync(outside, path.join(directory, "src/detail/value.ts"));
  assert.throws(() => buildPackages(base), /symbolic links/);
  fs.rmSync(path.join(directory, "src/detail/value.ts"));
  fs.writeFileSync(
    path.join(directory, "src/detail/value.ts"),
    'export const value: number = "wrong";',
  );
  assert.throws(() => buildPackages(base), /not assignable to type 'number'/);
  assert.equal(fs.existsSync(path.join(directory, "dist")), false);
});

test("multi-source graph rejects output collisions, graph escapes and undeclared lazy modules", () => {
  const item = {
    name: "example",
    entry: "src/index.ts",
    sourceFiles: ["src/index.ts", "src/index.tsx"],
  };
  assert.throws(() => packageBuildLayout(item), /colliding output/);
  assert.throws(
    () =>
      packageBuildLayout({
        ...item,
        sourceFiles: ["src/index.ts", "src/../outside.ts"],
      }),
    /Invalid delivery source path/,
  );
  const context = {
    filename: "src/detail/value.ts",
    sourceFiles: ["src/detail/value.ts", "src/index.ts"],
  };
  assert.match(
    deliverySource('export type X = import("../index.ts").X;', {}, {}, context),
    /\.\.\/index\.js/,
  );
  assert.throws(
    () => deliverySource('import("../../outside.ts")', {}, {}, context),
    /Unregistered local/,
  );
  assert.throws(
    () => deliverySource("import(variable)", {}, {}, context),
    /Computed module imports/,
  );
});
