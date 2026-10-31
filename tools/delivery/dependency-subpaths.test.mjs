import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPackages, dependencyTypePaths } from "./build-packages.mjs";

function item(directory) {
  return {
    name: "@fixture/config",
    absoluteDirectory: directory,
    entry: "src/index.ts",
    sourceFiles: ["src/index.ts", "src/schema.ts"],
    manifest: {
      exports: {
        ".": { types: "./dist/index.d.ts" },
        "./schema": { types: "./dist/schema.d.ts" },
      },
    },
  };
}

test("dependency aliases expose explicit public declarations, without wildcard source access", () => {
  const aliases = dependencyTypePaths(item("/example/config"));
  assert.deepEqual(aliases, {
    "@fixture/config": ["/example/config/dist/index.d.ts"],
    "@fixture/config/schema": ["/example/config/dist/schema.d.ts"],
  });
});

test("native dependencies expose only registered wire types and no executable root", () => {
  const native = {
    name: "@foundation/native-fixture",
    nativeOnly: true,
    absoluteDirectory: "/example/native",
    nativeTypeExports: { "./wire": "wire.d.ts" },
    nativeFiles: ["wire.d.ts"],
    nativeApiFiles: ["wire.d.ts"],
    manifest: {
      files: ["wire.d.ts"],
      exports: {
        "./package.json": "./package.json",
        "./wire": { types: "./wire.d.ts" },
      },
    },
  };
  assert.deepEqual(dependencyTypePaths(native), {
    "@foundation/native-fixture/wire": ["/example/native/wire.d.ts"],
  });
  for (const invalid of [
    { ...native, nativeTypeExports: { "./wire": "../wire.d.ts" } },
    { ...native, nativeApiFiles: [] },
    {
      ...native,
      manifest: {
        ...native.manifest,
        exports: { "./wire": { types: "./wire.d.ts", default: "./wire.js" } },
      },
    },
  ])
    assert.throws(
      () => dependencyTypePaths(invalid),
      /Unregistered native dependency declaration/,
    );
});

test("unregistered, escaping and wildcard declaration aliases reject", () => {
  for (const [entry, types] of [
    ["./schema", "./src/schema.ts"],
    ["./schema", "./dist/private.d.ts"],
    ["./schema", "./dist/../schema.d.ts"],
    ["./*", "./dist/schema.d.ts"],
    ["./../schema", "./dist/schema.d.ts"],
    ["./schema", undefined],
  ]) {
    const value = item("/example/config");
    value.manifest.exports = { [entry]: { types } };
    assert.throws(() => dependencyTypePaths(value), /declaration/);
  }
});

test("strict build consumes a dependency public subpath, not sibling source", () => {
  const work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-subpath-build-"),
  );
  const write = (name, text) => {
    const file = path.join(work, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof text === "string" ? text : JSON.stringify(text),
    );
  };
  try {
    const config = item(path.join(work, "config"));
    write("foundation.packages.json", {
      schemaVersion: 1,
      release: "1.0.0",
      packages: [
        {
          ...config,
          directory: "config",
          manifest: undefined,
          absoluteDirectory: undefined,
        },
        {
          name: "@fixture/upgrade",
          directory: "upgrade",
          entry: "src/index.ts",
        },
      ],
    });
    write("config/package.json", {
      name: config.name,
      version: "1.0.0",
      exports: config.manifest.exports,
    });
    write("config/src/index.ts", 'export type { Scope } from "./schema.ts";\n');
    write(
      "config/src/schema.ts",
      "export type Scope = { identity: string }; export const protocol = 1;\n",
    );
    write("upgrade/package.json", {
      name: "@fixture/upgrade",
      version: "1.0.0",
      dependencies: { "@fixture/config": "1.0.0" },
    });
    write(
      "upgrade/src/index.ts",
      'import { protocol, type Scope } from "@fixture/config/schema"; export const version = protocol; export function identity(scope: Scope): string { return scope.identity; }\n',
    );
    assert.deepEqual(buildPackages(work), [
      "@fixture/config",
      "@fixture/upgrade",
    ]);
    const js = fs.readFileSync(
      path.join(work, "upgrade/dist/index.js"),
      "utf8",
    );
    assert.match(js, /from "@fixture\/config\/schema"/);
    assert.doesNotMatch(js, /config\/src/);
    fs.writeFileSync(
      path.join(work, "upgrade/src/index.ts"),
      'import { protocol } from "@fixture/config/private"; export { protocol };\n',
    );
    assert.throws(() => buildPackages(work), /Cannot find module/);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
