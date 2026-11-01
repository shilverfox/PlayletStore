import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { readCatalog, root } from "./catalog.mjs";
import { deliverySource } from "./build-packages.mjs";
import {
  checkPackages,
  checkNativeApi,
  validateNativeApiClosure,
} from "./check-packages.mjs";
import { validatePublishedFiles } from "./pack-packages.mjs";

test("public native re-exports cannot bypass API baselines through an Index file", (t) => {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-api-closure-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, "harmony"));
  fs.writeFileSync(
    path.join(base, "harmony/Index.ets"),
    "export { Value } from './Value';",
  );
  fs.writeFileSync(
    path.join(base, "harmony/Value.ets"),
    "export interface Value { count: number; }",
  );
  const item = {
    absoluteDirectory: base,
    nativeApiFiles: ["harmony/Index.ets"],
  };
  assert.throws(
    () => validateNativeApiClosure(item),
    /absent from API baseline/,
  );
  item.nativeApiFiles.push("harmony/Value.ets");
  validateNativeApiClosure(item);
});

test("catalog allows a reviewed per-package patch and rejects an undeclared version", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-catalog-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, "capability"));
  fs.writeFileSync(
    path.join(base, "capability/package.json"),
    JSON.stringify({ name: "@foundation/capability", version: "0.1.0-next.1" }),
  );
  const catalog = {
    schemaVersion: 1,
    release: "0.1.0-next.0",
    packages: [
      {
        directory: "capability",
        name: "@foundation/capability",
        version: "0.1.0-next.1",
        entry: "src/index.ts",
      },
    ],
  };
  const filename = path.join(base, "foundation.packages.json");
  fs.writeFileSync(filename, JSON.stringify(catalog));
  assert.equal(readCatalog(base).packages[0].manifest.version, "0.1.0-next.1");
  delete catalog.packages[0].version;
  fs.writeFileSync(filename, JSON.stringify(catalog));
  assert.throws(() => readCatalog(base), /identity\/release mismatch/);
});

test("native-only delivery requires registered API sources and cannot advertise fake JS", (t) => {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-native-catalog-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.mkdirSync(path.join(base, "capability"));
  const metadata = {
    name: "@foundation/native-capability",
    version: "0.1.0-next.0",
    exports: { "./package.json": "./package.json" },
    files: ["ios/Capability.h"],
  };
  fs.mkdirSync(path.join(base, "capability/ios"));
  fs.writeFileSync(
    path.join(base, "capability/ios/Capability.h"),
    "// capability\n",
  );
  fs.writeFileSync(
    path.join(base, "capability/bridge.d.ts"),
    "export type Wire = number;\n",
  );
  const item = {
    directory: "capability",
    name: metadata.name,
    nativeOnly: true,
    nativeFiles: ["ios/Capability.h"],
    nativeApiFiles: ["ios/Capability.h"],
  };
  const save = () => {
    fs.writeFileSync(
      path.join(base, "capability/package.json"),
      JSON.stringify(metadata),
    );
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
  assert.equal(readCatalog(base).packages[0].nativeOnly, true);
  metadata.main = "index.js";
  save();
  assert.throws(
    () => readCatalog(base),
    /must not advertise a JavaScript entry/,
  );
  delete metadata.main;
  metadata.exports["."] = "./index.js";
  save();
  assert.throws(
    () => readCatalog(base),
    /must not advertise a JavaScript entry/,
  );
  delete metadata.exports["."];
  item.nativeTypeExports = { "./bridge": "bridge.d.ts" };
  item.nativeFiles.push("bridge.d.ts");
  item.nativeApiFiles.push("bridge.d.ts");
  metadata.files = ["ios/Capability.h", "bridge.d.ts"];
  metadata.exports["./bridge"] = { types: "./bridge.d.ts" };
  save();
  assert.equal(
    readCatalog(base).packages[0].nativeTypeExports["./bridge"],
    "bridge.d.ts",
  );
  metadata.exports["./bridge"].default = "./bridge.js";
  save();
  assert.throws(
    () => readCatalog(base),
    /must not advertise a JavaScript entry/,
  );
  delete metadata.exports["./bridge"].default;
  item.nativeTypeExports["./bridge"] = "../bridge.d.ts";
  save();
  assert.throws(() => readCatalog(base), /Unregistered native type export/);
  item.nativeTypeExports["./bridge"] = "bridge.d.ts";
  metadata.files = [];
  save();
  assert.throws(() => readCatalog(base), /Unregistered native type export/);
  delete metadata.exports["./bridge"];
  delete item.nativeTypeExports;
  item.nativeFiles.pop();
  item.nativeApiFiles.pop();
  item.nativeApiFiles = ["../host/Capability.h"];
  save();
  assert.throws(() => readCatalog(base), /Unregistered native API/);
  item.nativeApiFiles = [];
  save();
  assert.throws(() => readCatalog(base), /requires reviewed native API/);
});

test("hybrid native API snapshots retain the JS entry and reject unregistered or linked sources", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-hybrid-api-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const directory = path.join(base, "hybrid");
  fs.mkdirSync(path.join(directory, "ios"), { recursive: true });
  const header = path.join(directory, "ios/Host.h");
  fs.writeFileSync(header, "void ConfigureHost(void);\n");
  const manifest = {
    name: "@foundation/hybrid",
    version: "0.1.0-next.0",
    main: "./dist/index.js",
    types: "./dist/index.d.ts",
    exports: { ".": "./dist/index.js" },
    files: ["dist/index.js", "dist/index.d.ts", "ios/Host.h"],
  };
  const item = {
    name: manifest.name,
    directory: "hybrid",
    entry: "src/index.ts",
    nativeFiles: ["ios/Host.h"],
    nativeApiFiles: ["ios/Host.h"],
  };
  const save = () => {
    fs.writeFileSync(
      path.join(directory, "package.json"),
      JSON.stringify(manifest),
    );
    fs.writeFileSync(
      path.join(base, "foundation.packages.json"),
      JSON.stringify({
        schemaVersion: 1,
        release: manifest.version,
        packages: [item],
      }),
    );
  };
  const current = () => {
    save();
    return readCatalog(base).packages[0];
  };
  assert.equal(current().manifest.main, "./dist/index.js");
  assert.throws(
    () => checkNativeApi(current(), { base }),
    /Native API baseline changed/,
  );
  checkNativeApi(current(), { base, updateApi: true });
  checkNativeApi(current(), { base });
  const snapshot = path.join(
    base,
    "docs/foundation-v2/api/hybrid.native-api.txt",
  );
  assert.equal(
    fs.readFileSync(snapshot, "utf8"),
    "// ios/Host.h\nvoid ConfigureHost(void);\n",
  );
  fs.writeFileSync(header, "void ConfigureHost(int changed);\n");
  assert.throws(
    () => checkNativeApi(current(), { base }),
    /Native API baseline changed/,
  );
  item.nativeFiles = [];
  assert.throws(current, /Unregistered native API/);
  item.nativeFiles = ["ios/Host.h"];
  manifest.files = ["dist/index.js", "dist/index.d.ts"];
  assert.throws(current, /Unregistered native API/);
  manifest.files.push("ios/Host.h");
  for (const file of [
    "../Host.h",
    "/absolute.h",
    "ios/../Host.h",
    "ios/./Host.h",
    "ios\\Host.h",
    "secret.txt",
  ]) {
    item.nativeApiFiles = [file];
    assert.throws(current, /Unregistered native API/);
  }
  item.nativeApiFiles = ["ios/Host.h", "ios/Host.h"];
  assert.throws(current, /Invalid native API/);
  item.nativeApiFiles = ["ios/Host.h"];
  fs.renameSync(header, path.join(directory, "ios/Actual.h"));
  fs.symlinkSync("Actual.h", header);
  assert.throws(current, /cannot be symbolic links/);
  fs.unlinkSync(header);
  fs.renameSync(path.join(directory, "ios/Actual.h"), header);
  fs.renameSync(path.join(directory, "ios"), path.join(directory, "real-ios"));
  fs.symlinkSync("real-ios", path.join(directory, "ios"), "dir");
  assert.throws(current, /cannot be symbolic links/);
});

test("delivery helpers can be imported from a stdin module without running their CLI", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
    cwd: root,
    input:
      'import {packPackages} from "./tools/delivery/pack-packages.mjs"; console.log(typeof packPackages);',
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "function");
});

test("catalog identities, dependency versions, public declarations and built imports agree", () => {
  const checked = checkPackages();
  assert.equal(checked.length, readCatalog().packages.length);
  assert.ok(checked.some((item) => item.name === "@foundation/connectivity"));
  assert.ok(checked.every((item) => item.status === "passed"));
  const workspace = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  const publicDirectories = readCatalog().packages.map(
    (item) => item.directory,
  );
  const privateDirectories = workspace.workspaces.filter(
    (directory) => !publicDirectories.includes(directory),
  );
  assert.deepEqual(privateDirectories, ["services/release-api"]);
  assert.deepEqual(
    workspace.workspaces
      .filter((directory) => !privateDirectories.includes(directory))
      .sort(),
    [...publicDirectories].sort(),
  );
  const releaseService = JSON.parse(
    fs.readFileSync(
      path.join(root, privateDirectories[0], "package.json"),
      "utf8",
    ),
  );
  assert.equal(releaseService.private, true);
  assert.equal(
    releaseService.dependencies["@foundation/module-contracts"],
    readCatalog().packages.find(
      (item) => item.name === "@foundation/module-contracts",
    ).manifest.version,
  );
});

test("generated Harmony profiles and dependency locks cannot become published source even through an explicit whitelist", () => {
  for (const file of [
    "harmony/BuildProfile.ets",
    "harmony/oh-package-lock.json5",
  ]) {
    const item = {
      name: "@foundation/native-example",
      nativeFiles: [file],
      manifest: { files: [file] },
    };
    const archive = {
      size: 100,
      unpackedSize: 100,
      files: [{ path: file }, { path: "package.json" }],
    };
    assert.throws(
      () => validatePublishedFiles(item, archive),
      /Invalid native publication file|Development files leaked/,
    );
  }
});

test("native publication requires explicit files and rejects development/build leakage", () => {
  const file = "android/src/main/AndroidManifest.xml";
  const item = {
    name: "@foundation/capability",
    nativeFiles: [file],
    manifest: { files: [file, "dist/index.js"] },
  };
  const archive = {
    size: 100,
    unpackedSize: 200,
    files: [file, "dist/index.js", "package.json"].map((path) => ({ path })),
  };
  validatePublishedFiles(item, archive);
  assert.throws(
    () => validatePublishedFiles({ ...item, nativeFiles: [] }, archive),
    /Unregistered native/,
  );
  for (const forbidden of [
    "android/build/output.aar",
    "harmony/BuildProfile.ets",
    "harmony/oh-package-lock.json5",
    "harmony/tests/fixture.ets",
    "ios/../secret",
    "harmony/oh_modules/dependency.ets",
  ]) {
    assert.throws(
      () =>
        validatePublishedFiles(
          {
            name: item.name,
            nativeFiles: [forbidden],
            manifest: { files: [forbidden] },
          },
          {
            ...archive,
            files: [{ path: forbidden }, { path: "package.json" }],
          },
        ),
      /Invalid native publication/,
    );
  }
  assert.throws(
    () =>
      validatePublishedFiles(item, {
        ...archive,
        files: [...archive.files, { path: "secret.txt" }],
      }),
    /whitelist/,
  );
});

test("registered native wire types may ship at root without opening a JS or arbitrary-root publication path", () => {
  const item = {
    name: "@foundation/native-example",
    nativeOnly: true,
    nativeFiles: ["wire.d.ts"],
    nativeApiFiles: ["wire.d.ts"],
    nativeTypeExports: { "./wire": "wire.d.ts" },
    manifest: {
      files: ["wire.d.ts"],
      exports: {
        "./package.json": "./package.json",
        "./wire": { types: "./wire.d.ts" },
      },
    },
  };
  const archive = {
    size: 100,
    unpackedSize: 100,
    files: [{ path: "wire.d.ts" }, { path: "package.json" }],
  };
  validatePublishedFiles(item, archive);
  for (const changed of [
    { ...item, nativeOnly: false },
    { ...item, nativeApiFiles: [] },
    { ...item, nativeTypeExports: {} },
    {
      ...item,
      manifest: {
        ...item.manifest,
        exports: { "./wire": { types: "./wire.d.ts", default: "./wire.js" } },
      },
    },
    {
      ...item,
      nativeFiles: ["wire.js"],
      nativeTypeExports: { "./wire": "wire.js" },
    },
  ])
    assert.throws(
      () => validatePublishedFiles(changed, archive),
      /Invalid native/,
    );
});

test("larger native source delivery requires a bounded explicit review and does not enlarge JS budgets", () => {
  const native = {
    name: "@foundation/native-example",
    nativeOnly: true,
    nativeFiles: ["ios/Native.mm"],
    manifest: { files: ["ios/Native.mm"] },
    sizeBudget: {
      archiveBytes: 512 * 1024,
      unpackedBytes: 2 * 1024 * 1024,
      reason: "Reviewed multi-platform source, no generated files",
    },
  };
  const archive = {
    size: 300000,
    unpackedSize: 1500000,
    files: [{ path: "ios/Native.mm" }, { path: "package.json" }],
  };
  validatePublishedFiles(native, archive);
  for (const changed of [
    { ...native, nativeOnly: false },
    { ...native, sizeBudget: { ...native.sizeBudget, reason: "" } },
    {
      ...native,
      sizeBudget: { ...native.sizeBudget, archiveBytes: 2 * 1024 * 1024 },
    },
    {
      ...native,
      sizeBudget: { ...native.sizeBudget, unpackedBytes: 8 * 1024 * 1024 },
    },
  ])
    assert.throws(
      () => validatePublishedFiles(changed, archive),
      /Invalid reviewed/,
    );
});

test("legacy delivery bridge only rewrites declared imports, not strings, comments or local logic", () => {
  const source =
    'import type { A } from "../../old/src/index.ts";\n// ../../old/src/index.ts\nconst text = "../../old/src/index.ts";\n';
  const result = deliverySource(
    source,
    { "../../old/src/index.ts": "@foundation/core" },
    { "@foundation/core": "0.1.0-next.0" },
  );
  assert.match(result, /from "@foundation\/core"/);
  assert.match(result, /\/\/ ..\/..\/old\/src\/index.ts/);
  assert.match(result, /const text = "..\/..\/old\/src\/index.ts"/);
});

test("delivery rejects source escapes and undeclared package dependencies", () => {
  assert.throws(
    () => deliverySource('export { A } from "../../unlisted/index.ts";', {}),
    /Unmapped source escape/,
  );
  assert.throws(
    () =>
      deliverySource('import { A } from "../../old/index.ts";', {
        "../../old/index.ts": "@foundation/core",
      }),
    /Undeclared package dependency/,
  );
});

test("dynamic and type-only imports cannot evade the package boundary", () => {
  assert.throws(
    () => deliverySource('const lazy = import("../../outside.js");', {}),
    /Unmapped source escape/,
  );
  assert.throws(
    () => deliverySource('type A = import("../../outside.js").A;', {}),
    /Unmapped source escape/,
  );
  assert.throws(
    () => deliverySource("const lazy = import(variable);", {}),
    /Computed module imports/,
  );
});

test("SDK wire envelope and lifecycle remain backed by the unchanged legacy implementation", async () => {
  const { ModuleScope } = await import("@foundation/core");
  const { FoundationClient } = await import("@foundation/sdk");
  const scope = new ModuleScope({
    moduleId: "packed-sdk",
    sessionId: "stable-session",
  });
  const client = new FoundationClient(scope, [
    { name: "network", protocolVersions: [1] },
  ]);
  let sends = 0;
  await assert.rejects(
    client.call(
      "missing",
      {},
      async () => {
        sends++;
      },
      { timeoutMs: 100 },
    ),
    /Unsupported/,
  );
  assert.equal(sends, 0);
  const ids = [];
  for (const value of [1, 2]) {
    assert.equal(
      await client.call(
        "network",
        value,
        async (request) => {
          assert.equal(request.protocolVersion, 1);
          assert.equal(request.moduleId, "packed-sdk");
          assert.equal(request.sessionId, "stable-session");
          ids.push(request.requestId);
          return request.payload;
        },
        { timeoutMs: 100 },
      ),
      value,
    );
  }
  assert.equal(new Set(ids).size, 2);
  scope.dispose();
  await assert.rejects(
    client.call(
      "network",
      {},
      async () => {
        sends++;
      },
      { timeoutMs: 100 },
    ),
    { code: "disposed" },
  );
  assert.equal(sends, 0);
});
