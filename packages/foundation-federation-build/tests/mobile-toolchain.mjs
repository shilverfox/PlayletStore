// Explicit integration check. Requires the consumer's real installed mobile toolchain.
// Does not compile or run an app, and is intentionally outside the pure *.test.mjs glob.
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { createFederationConfig } from "../index.mjs";
const context = path.resolve(import.meta.dirname, "../../../apps/mobile");
const require = createRequire(path.join(context, "package.json"));
const Repack = require("@callstack/repack");
for (const remote of [false, true]) {
  const before = { apply() {} };
  const after = { apply() {} };
  const config = createFederationConfig({
    context,
    mode: "production",
    platform: "android",
    role: remote ? "remote" : "host",
    name: remote ? "fixture_remote" : "fixture_host",
    entry: "./fixture.js",
    output: { path: path.join(context, "build/fixture") },
    ...(remote
      ? { exposes: { "./App": "./fixture.js" } }
      : {
          remotes: {
            fixture_remote:
              "fixture_remote@http://localhost:9100/mf-manifest.json",
          },
        }),
    beforePlugins: [before],
    plugins: [after],
  });
  assert.equal(config.plugins[0], before);
  assert.ok(config.plugins[1] instanceof Repack.RepackPlugin);
  const globals = config.plugins.filter(
    (plugin) =>
      plugin.constructor.name === "ReactNativeGlobalsBeforeFederationPlugin",
  );
  assert.equal(globals.length, remote ? 0 : 1);
  assert.equal(config.plugins[remote ? 2 : 3], after);
  const mf = config.plugins[remote ? 3 : 4];
  assert.ok(mf instanceof Repack.plugins.ModuleFederationPluginV2);
  assert.equal(
    mf.config.shared["@foundation/core"].import,
    remote ? false : "@foundation/core",
  );
  assert.equal(mf.config.shared["@foundation/core"].strictVersion, true);
  assert.equal(mf.config.name, remote ? "fixture_remote" : "fixture_host");
  assert.deepEqual(
    mf.adaptSharedDependencies(mf.config.shared)["@foundation/core"],
    mf.config.shared["@foundation/core"],
  );
  if (remote) assert.deepEqual(mf.config.runtimePlugins, []);
  else
    assert.match(
      mf.config.runtimePlugins[0],
      /foundation-federation-build\/runtime-plugin\.cjs$/,
    );
}
console.log(
  "PASS actual consumer-context Re.Pack5.4.2/Rspack2.2.6/enhanced2.9.1 config construction; no compilation/native runtime",
);
