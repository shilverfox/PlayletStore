import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
const root = path.resolve(import.meta.dirname, "../../..");
const api = await import("../index.mjs");
const context = root;

test("pure public entry preserves exact shared host/remote policies without mobile peers", () => {
  assert.equal(api.CORE_SHARED_VERSION, "0.1.0-next.0");
  for (const remote of [false, true]) {
    const shared = api.createFederationShared({ remote, context });
    assert.equal(
      shared["@foundation/core"].import,
      remote ? false : "@foundation/core",
    );
    assert.equal(shared["@foundation/core"].strictVersion, true);
    assert.equal(shared["@foundation/core"].eager, !remote);
    assert.deepEqual(shared.react, {
      singleton: true,
      eager: !remote,
      requiredVersion: "19.2.3",
    });
    assert.deepEqual(shared["react-native"], {
      singleton: true,
      eager: !remote,
      requiredVersion: "0.84.0",
    });
  }
});
test("factory validation is explicit and happens before optional toolchain resolution", () => {
  const valid = {
    context,
    role: "host",
    name: "consumer",
    entry: "./index.js",
    output: {},
    mode: "production",
    platform: "android",
  };
  assert.throws(
    () => api.createFederationConfig({ ...valid, context: "relative" }),
    /absolute/,
  );
  assert.throws(
    () => api.createFederationConfig({ ...valid, role: "anything" }),
    /role/,
  );
  assert.throws(
    () => api.createFederationConfig({ ...valid, platform: "harmony" }),
    /platform/,
  );
  assert.throws(
    () => api.createFederationConfig({ ...valid, name: "not-valid" }),
    /name/,
  );
  assert.throws(
    () => api.createFederationConfig({ ...valid, role: "remote" }),
    /exposes/,
  );
  assert.throws(
    () =>
      api.createFederationConfig({ ...valid, output: { uniqueName: "other" } }),
    /uniqueName/,
  );
});
test(
  "actual contextual Re.Pack keeps host chunks local and remote output defaults unchanged",
  {
    skip: !fs.existsSync(
      path.join(
        root,
        "apps/mobile/node_modules/@callstack/repack/package.json",
      ),
    ),
  },
  () => {
    // The package's pure tests remain usable without optional mobile build peers.
    // This integration assertion uses the actual pinned contextual Re.Pack constructor.
    const actualContext = path.join(root, "apps/mobile");
    for (const platform of ["android", "ios"])
      for (const mode of ["development", "production"]) {
        for (const role of ["host", "remote"]) {
          const config = api.createFederationConfig({
            context: actualContext,
            role,
            name: "ActualChunkPolicy",
            entry: "./index.js",
            output: {},
            mode,
            platform,
            ...(role === "remote"
              ? { exposes: { "./App": "./index.js" } }
              : {}),
          });
          const repack = config.plugins.find(
            (plugin) => plugin.constructor.name === "RepackPlugin",
          );
          assert.ok(repack, "Actual Re.Pack plugin is retained");
          if (role === "remote") {
            assert.equal(Object.hasOwn(repack.config, "extraChunks"), false);
          } else {
            assert.equal(repack.config.extraChunks.length, 1);
            const [destination] = repack.config.extraChunks;
            assert.equal(destination.type, "local");
            assert.ok(destination.include instanceof RegExp);
            assert.equal(destination.include.test("resource-host-v3"), true);
            assert.equal(destination.include.test("1234.chunk.bundle"), true);
            assert.deepEqual(Object.keys(destination).sort(), [
              "include",
              "type",
            ]);
          }
        }
      }
  },
);
test("no repository or implicit toolchain fallback exists for an isolated consumer", (t) => {
  const isolated = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-federation-api-"),
  );
  t.after(() => fs.rmSync(isolated, { recursive: true, force: true }));
  fs.writeFileSync(path.join(isolated, "package.json"), '{"private":true}');
  assert.throws(() => api.readCoreShareIdentity(isolated), {
    code: "MODULE_NOT_FOUND",
  });
  assert.throws(
    () =>
      api.createFederationConfig({
        context: isolated,
        role: "host",
        name: "isolated",
        entry: "./index.js",
        output: {},
        mode: "production",
        platform: "ios",
      }),
    /Cannot find module/,
  );
});
test("runtime fallback preserves onLoad/build wrapper and lazy native UI behavior", () => {
  const source = fs.readFileSync(
    new URL("../runtime-plugin.cjs", import.meta.url),
    "utf8",
  );
  let loads = 0;
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module,
    require(name) {
      loads++;
      if (name === "react") return { createElement: (...args) => args };
      if (name === "react-native") return { Text: "NativeText" };
      throw Error(name);
    },
  });
  const plugin = module.exports();
  assert.equal(plugin.name, "foundation-module-fallback");
  assert.equal(
    plugin.errorLoadRemote({ id: "remote", lifecycle: "beforeRequest" }),
    undefined,
  );
  const object = plugin.errorLoadRemote({
    id: "remote",
    lifecycle: "onLoad",
    from: "runtime",
  });
  const factory = plugin.errorLoadRemote({
    id: "remote",
    lifecycle: "onLoad",
    from: "build",
  });
  assert.equal(typeof factory, "function");
  assert.equal(loads, 0);
  assert.equal(factory().__esModule, true);
  const rendered = object.default();
  assert.equal(rendered[0], "NativeText");
  assert.equal(rendered[1].accessibilityRole, "alert");
  assert.equal(
    rendered[2],
    "Module unavailable: remote. Check the module server and restart the app.",
  );
  assert.equal(loads, 2);
});

test("factory rejects each wrong resolved build-peer version before executing peer code", (t) => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-federation-peer-"),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const coordinates = {
    "@callstack/repack": "5.4.2",
    "@rspack/core": "2.2.6",
    "@module-federation/enhanced": "2.9.1",
  };
  for (const bad of Object.keys(coordinates)) {
    const consumer = path.join(temporary, bad.replaceAll("/", "_"));
    fs.mkdirSync(consumer, { recursive: true });
    fs.writeFileSync(path.join(consumer, "package.json"), '{"private":true}');
    for (const [name, version] of Object.entries({
      "@foundation/core": "0.1.0-next.0",
      ...coordinates,
    })) {
      const directory = path.join(consumer, "node_modules", name);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(
        path.join(directory, "package.json"),
        JSON.stringify({
          name,
          version: name === bad ? "9.9.9" : version,
          exports: {
            ".": "./index.cjs",
            ...(name === "@module-federation/enhanced"
              ? { "./rspack": "./index.cjs" }
              : {}),
          },
        }),
      );
      fs.writeFileSync(
        path.join(directory, "index.cjs"),
        'throw Error("Peer implementation must not execute before validation");\n',
      );
    }
    assert.throws(
      () =>
        api.createFederationConfig({
          context: consumer,
          role: "host",
          name: "consumer",
          entry: "./index.js",
          output: {},
          mode: "production",
          platform: "android",
        }),
      new RegExp(`requires ${bad.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}@`),
    );
  }
});

test("factory validates the actual Re.Pack -> enhanced -> MF/Rspack -> Rspack resolution chain", (t) => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-federation-nested-"),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  function install(base, name, version) {
    const dir = path.join(base, "node_modules", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name,
        version,
        exports: {
          ".": "./index.cjs",
          ...(name === "@module-federation/enhanced"
            ? { "./rspack": "./index.cjs" }
            : {}),
          ...(name === "@module-federation/rspack"
            ? { "./plugin": "./index.cjs" }
            : {}),
        },
      }),
    );
    fs.writeFileSync(
      path.join(dir, "index.cjs"),
      'throw Error("Peer implementation must not execute before actual-closure validation");\n',
    );
    return dir;
  }
  for (const mismatch of ["enhanced", "mf-rspack", "rspack"]) {
    const consumer = path.join(temporary, mismatch);
    fs.mkdirSync(consumer, { recursive: true });
    fs.writeFileSync(path.join(consumer, "package.json"), '{"private":true}');
    install(consumer, "@foundation/core", "0.1.0-next.0");
    const repack = install(consumer, "@callstack/repack", "5.4.2");
    install(consumer, "@rspack/core", "2.2.6");
    install(consumer, "@module-federation/enhanced", "2.9.1");
    install(consumer, "@module-federation/rspack", "2.9.1");
    const enhanced = install(
      repack,
      "@module-federation/enhanced",
      mismatch === "enhanced" ? "2.8.0" : "2.9.1",
    );
    const mf = install(
      enhanced,
      "@module-federation/rspack",
      mismatch === "mf-rspack" ? "2.8.0" : "2.9.1",
    );
    install(mf, "@rspack/core", mismatch === "rspack" ? "2.1.0" : "2.2.6");
    const expected =
      mismatch === "enhanced"
        ? /requires @module-federation\/enhanced@2.9.1; resolved 2.8.0/
        : mismatch === "mf-rspack"
          ? /requires @module-federation\/rspack@2.9.1; resolved 2.8.0/
          : /requires @rspack\/core@2.2.6; resolved 2.1.0/;
    assert.throws(
      () =>
        api.createFederationConfig({
          context: consumer,
          role: "host",
          name: "consumer",
          entry: "./index.js",
          output: {},
          mode: "production",
          platform: "ios",
        }),
      expected,
    );
  }
});

test("actual context checks derive expected versions from the published contextual build matrix", async (t) => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-metadata-source-"),
  );
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const copy = path.join(temporary, "tool");
  fs.mkdirSync(copy);
  for (const file of ["package.json", "index.mjs", "shared.mjs", "config.mjs"])
    fs.copyFileSync(
      path.resolve(import.meta.dirname, "..", file),
      path.join(copy, file),
    );
  const manifest = JSON.parse(fs.readFileSync(path.join(copy, "package.json")));
  manifest.foundationBuildPeers = {
    ...(manifest.foundationBuildPeers ?? {}),
    "@callstack/repack": "9.9.9",
  };
  fs.writeFileSync(path.join(copy, "package.json"), JSON.stringify(manifest));
  const consumer = path.join(temporary, "consumer");
  fs.mkdirSync(consumer);
  fs.writeFileSync(path.join(consumer, "package.json"), '{"private":true}');
  for (const [name, version] of Object.entries({
    "@foundation/core": "0.1.0-next.0",
    "@callstack/repack": "5.4.2",
  })) {
    const directory = path.join(consumer, "node_modules", name);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, "package.json"),
      JSON.stringify({ name, version, exports: "./index.cjs" }),
    );
    fs.writeFileSync(
      path.join(directory, "index.cjs"),
      'throw Error("Context tool code must not execute");\n',
    );
  }
  const { pathToFileURL } = await import("node:url");
  const copied = await import(pathToFileURL(path.join(copy, "index.mjs")));
  assert.throws(
    () =>
      copied.createFederationConfig({
        context: consumer,
        role: "host",
        name: "consumer",
        entry: "./index.js",
        output: {},
        mode: "production",
        platform: "android",
      }),
    /requires @callstack\/repack@9.9.9; resolved 5.4.2/,
  );
});
