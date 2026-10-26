// Explicit integration tool: requires apps/mobile's installed Re.Pack toolchain.
// This Node fixture proves sharing/runtime behavior, not native ScriptManager transport.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createFederationShared } from "./federation-shared.mjs";

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--output" || !path.isAbsolute(args[1]))
  throw Error(
    "Usage: node federation-shared-compile.mjs --output /absolute/new-directory",
  );
const output = args[1];
if (fs.existsSync(output)) throw Error("Evidence directory must be new");
fs.mkdirSync(output, { recursive: true });
const context = path.resolve(import.meta.dirname, "../../apps/mobile");
const require = createRequire(path.join(context, "package.json"));
const { rspack } = require("@rspack/core");
const { plugins } = require("@callstack/repack");
const temporary = fs.mkdtempSync(
  path.join(os.tmpdir(), "foundation-federation-"),
);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const report = {
  status: "RUNNING",
  scope:
    "Actual Re.Pack/Rspack Node container sharing; no RN/Hermes/native transport",
  executionInputs: {},
  fixtureSources: {},
  compilations: [],
  runtime: [],
  cleanup: {},
};
function source(name, utf8) {
  const file = path.join(temporary, name);
  fs.writeFileSync(file, utf8);
  report.fixtureSources[name] = { utf8, sha256: sha(utf8) };
  return file;
}
async function compile(name, entry, remote, conflict = false) {
  const shared = {
    "@foundation/core": createFederationShared({ context, remote })[
      "@foundation/core"
    ],
  };
  if (conflict) shared["@foundation/core"].requiredVersion = "0.2.0";
  const directory = path.join(output, name);
  const compiler = rspack({
    context,
    mode: "development",
    target: "node",
    entry,
    cache: false,
    devtool: false,
    output: {
      path: directory,
      filename: "main.cjs",
      chunkFilename: "[id].cjs",
      library: { type: "commonjs-module" },
      uniqueName: name,
    },
    resolve: {
      modules: [
        path.join(context, "node_modules"),
        path.resolve(context, "../../node_modules"),
        "node_modules",
      ],
    },
    optimization: { minimize: false },
    plugins: [
      new plugins.ModuleFederationPluginV2({
        name,
        shared,
        defaultRuntimePlugins: [],
        reactNativeDeepImports: false,
        dts: false,
        manifest: false,
        ...(remote
          ? {
              filename: "remote.cjs",
              library: { type: "commonjs-module" },
              exposes: { "./probe": entry },
            }
          : {}),
      }),
    ],
  });
  try {
    const stats = await new Promise((resolve, reject) =>
      compiler.run((error, result) =>
        error ? reject(error) : resolve(result),
      ),
    );
    const json = stats.toJson({
      all: false,
      errors: true,
      warnings: true,
      modules: true,
      nestedModules: true,
    });
    fs.writeFileSync(
      path.join(output, `${name}-stats.json`),
      JSON.stringify(json, null, 2),
    );
    if (stats.hasErrors()) throw Error(JSON.stringify(json.errors));
    const flat = [];
    const collect = (modules) => {
      for (const module of modules ?? []) {
        flat.push(module);
        collect(module.modules);
      }
    };
    collect(json.modules);
    const localCore = flat.filter(
      (module) =>
        module.moduleType?.startsWith("javascript/") &&
        /foundation-core[\\/]dist[\\/]index\.js/.test(module.name ?? ""),
    );
    assert.equal(
      localCore.length,
      remote ? 0 : 1,
      `${name}: Core local fallback count`,
    );
    report.compilations.push({
      name,
      shared,
      localCoreModules: localCore.map((item) => item.name),
      consumed: flat
        .filter((item) => /consume shared/.test(item.name ?? ""))
        .map((item) => item.name),
      warnings: json.warnings,
    });
  } finally {
    await new Promise((resolve, reject) =>
      compiler.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
try {
  for (const file of [
    import.meta.filename,
    path.join(import.meta.dirname, "federation-shared.mjs"),
    path.join(context, "rspack.config.mjs"),
  ]) {
    const utf8 = fs.readFileSync(file, "utf8");
    report.executionInputs[file] = { sha256: sha(utf8), utf8 };
  }
  for (const name of [
    "@callstack/repack",
    "@rspack/core",
    "@module-federation/enhanced",
    "@module-federation/runtime-core",
  ]) {
    let directory = path.dirname(require.resolve(name));
    while (
      !fs.existsSync(path.join(directory, "package.json")) ||
      JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"))
        .name !== name
    ) {
      const parent = path.dirname(directory);
      if (parent === directory) throw Error(`Metadata unavailable: ${name}`);
      directory = parent;
    }
    const file = path.join(directory, "package.json");
    report.executionInputs[name] = {
      path: file,
      sha256: sha(fs.readFileSync(file)),
      version: JSON.parse(fs.readFileSync(file, "utf8")).version,
    };
  }
  const shared = createFederationShared({ context, remote: true });
  const adapted = new plugins.ModuleFederationPluginV2({
    name: "wrapper",
    shared,
  }).adaptSharedDependencies(shared);
  assert.deepEqual(adapted["@foundation/core"], shared["@foundation/core"]);
  assert.equal(adapted["react-native/"].eager, false);
  assert.equal(adapted["@react-native/"].requiredVersion, "*");
  report.wrapperAdaptation =
    "Core import:false preserved; existing RN deep sharing preserved";
  const host = source(
    "host.cjs",
    'const core = require("@foundation/core"); module.exports = {core, init: async () => { await __webpack_init_sharing__("default"); return __webpack_share_scopes__.default; }};\n',
  );
  const probe = source(
    "probe.cjs",
    'const core = require("@foundation/core"); globalThis.__probeEvaluations = (globalThis.__probeEvaluations || 0) + 1; module.exports = core;\n',
  );
  await compile("host", host, false);
  await compile("compatible", probe, true);
  await compile("conflicting", probe, true, true);
  const runtime = source(
    "runtime.cjs",
    `const assert = require("node:assert/strict");
(async () => {
  const host = require(process.argv[2]); const scope = await host.init();
  const container = require(process.argv[3]); await container.init(scope);
  try {
    const factory = await container.get("./probe"); const remote = factory();
    if (process.argv[4] === "conflict") throw Error("CONFLICT_NOT_REJECTED");
    assert.equal(remote.ModuleScope, host.core.ModuleScope);
    assert.equal(remote.ScopeError, host.core.ScopeError);
    const value = new remote.ModuleScope({moduleId:"remote",sessionId:"test"});
    assert.ok(value instanceof host.core.ModuleScope); value.dispose();
    await assert.rejects(value.run(() => 1), error => error instanceof host.core.ScopeError && error.code === "disposed");
    console.log(JSON.stringify({status:"PASS", constructorIdentity:true, scopeErrorIdentity:true, evaluations:globalThis.__probeEvaluations}));
  } catch (error) {
    if (process.argv[4] !== "conflict" || !/0\\.2\\.0/.test(error.message) || error.message === "CONFLICT_NOT_REJECTED") throw error;
    assert.equal(globalThis.__probeEvaluations, undefined);
    console.log(JSON.stringify({status:"PASS", conflictRejected:true, evaluations:0, actualRuntimeError:error.message}));
  }
})().catch(error => {console.error(error);process.exitCode=1;});\n`,
  );
  for (const name of ["compatible", "conflicting"]) {
    const result = spawnSync(
      process.execPath,
      [
        runtime,
        path.join(output, "host/main.cjs"),
        path.join(output, name, "remote.cjs"),
        name === "conflicting" ? "conflict" : "compatible",
      ],
      { encoding: "utf8" },
    );
    fs.writeFileSync(
      path.join(output, `${name}-runtime.log`),
      result.stdout + result.stderr,
    );
    assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    report.runtime.push({
      name,
      result: JSON.parse(result.stdout.trim().split("\n").at(-1)),
    });
  }
  const products = spawnSync(
    "/usr/bin/tar",
    [
      "-czf",
      path.join(output, "compiled-containers.tgz"),
      "-C",
      output,
      "host",
      "compatible",
      "conflicting",
    ],
    { encoding: "utf8" },
  );
  assert.equal(products.status, 0, products.stderr);
  report.compiledProducts = {
    archive: "compiled-containers.tgz",
    sha256: sha(fs.readFileSync(path.join(output, "compiled-containers.tgz"))),
  };
  for (const name of ["host", "compatible", "conflicting"])
    fs.rmSync(path.join(output, name), { recursive: true, force: true });
  report.status = "PASS";
} catch (error) {
  report.status = "FAILED";
  report.error = { message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
  report.cleanup = {
    temporaryWorkspaceRemoved: !fs.existsSync(temporary),
    sharedCachesUntouched: true,
  };
  fs.writeFileSync(
    path.join(output, "verification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      status: report.status,
      report: path.join(output, "verification.json"),
    }),
  );
}
