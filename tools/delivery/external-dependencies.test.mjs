import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readCatalog } from "./catalog.mjs";
import { buildPackages } from "./build-packages.mjs";

function fixture(t) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-external-dependency-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const pkg = path.join(base, "capability");
  fs.mkdirSync(path.join(pkg, "src"), { recursive: true });
  const thirdParty = path.join(base, "node_modules/verified-library");
  fs.mkdirSync(thirdParty, { recursive: true });
  const metadata = {
    name: "@foundation/example",
    version: "0.1.0-next.0",
    type: "module",
    dependencies: { "verified-library": "1.2.3" },
  };
  const item = {
    directory: "capability",
    name: metadata.name,
    entry: "src/index.ts",
    externalDependencies: { "verified-library": "1.2.3" },
  };
  const save = () => {
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify(metadata));
    fs.writeFileSync(
      path.join(base, "foundation.packages.json"),
      JSON.stringify({
        schemaVersion: 1,
        release: metadata.version,
        packages: [item],
      }),
    );
  };
  save();
  fs.writeFileSync(
    path.join(pkg, "src/index.ts"),
    'import {value} from "verified-library"; export const answer: number = value + 1;',
  );
  fs.writeFileSync(
    path.join(thirdParty, "package.json"),
    JSON.stringify({
      name: "verified-library",
      version: "1.2.3",
      type: "module",
      types: "./index.d.ts",
      exports: "./index.js",
    }),
  );
  fs.writeFileSync(
    path.join(thirdParty, "index.d.ts"),
    "export declare const value: number;",
  );
  fs.writeFileSync(
    path.join(thirdParty, "index.js"),
    "export const value = 41;",
  );
  return { base, pkg, thirdParty, metadata, item, save };
}

test("pinned third-party dependency builds against its real declaration and remains external at runtime", async (t) => {
  const { base, pkg } = fixture(t);
  buildPackages(base);
  const api = await import(pathToFileURL(path.join(pkg, "dist/index.js")));
  assert.equal(api.answer, 42);
  assert.match(
    fs.readFileSync(path.join(pkg, "dist/index.js"), "utf8"),
    /from "verified-library"/,
  );
});

test("external dependency approval cannot use ranges, rewrite first-party dependencies or invent dependencies", (t) => {
  const { base, metadata, item, save } = fixture(t);
  metadata.dependencies["verified-library"] = "^1.2.3";
  item.externalDependencies["verified-library"] = "^1.2.3";
  save();
  assert.throws(() => readCatalog(base), /explicitly pinned/);
  metadata.dependencies = { "@foundation/hidden": "1.2.3" };
  item.externalDependencies = { "@foundation/hidden": "1.2.3" };
  save();
  assert.throws(() => readCatalog(base), /explicitly pinned/);
  metadata.dependencies = {};
  item.externalDependencies = { "verified-library": "1.2.3" };
  save();
  assert.throws(() => readCatalog(base), /explicitly pinned/);
});

test("installed external dependency drift and own-source type errors stop the build", (t) => {
  const { base, pkg, thirdParty } = fixture(t);
  const file = path.join(thirdParty, "package.json");
  const metadata = JSON.parse(fs.readFileSync(file, "utf8"));
  metadata.version = "1.2.4";
  fs.writeFileSync(file, JSON.stringify(metadata));
  assert.throws(() => buildPackages(base), /toolchain mismatch/);
  assert.equal(fs.existsSync(path.join(pkg, "dist")), false);
  metadata.version = "1.2.3";
  fs.writeFileSync(file, JSON.stringify(metadata));
  fs.writeFileSync(
    path.join(thirdParty, "index.d.ts"),
    "export declare const value: string;",
  );
  assert.throws(() => buildPackages(base), /not assignable to type 'number'/);
  assert.equal(fs.existsSync(path.join(pkg, "dist")), false);
});
