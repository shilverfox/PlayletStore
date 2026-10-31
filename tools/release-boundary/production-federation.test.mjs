import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import production from "../../apps/mobile/rspack.production.mjs";
const context = path.resolve(import.meta.dirname, "../../apps/mobile"),
  require = createRequire(path.join(context, "package.json")),
  Repack = require("@callstack/repack");
for (const platform of ["android", "ios"])
  test(
    "Production " +
      platform +
      " initializes the real public Federation factory and one strict Core host provider without development remotes/fallback",
    () => {
      const config = production({ mode: "production", platform });
      assert.equal(config.entry, "./index.production.js");
      assert.equal(config.output.uniqueName, "foundation_production");
      const mf = config.plugins.filter(
        (plugin) => plugin instanceof Repack.plugins.ModuleFederationPluginV2,
      );
      assert.equal(mf.length, 1);
      assert.deepEqual(mf[0].config.remotes, {});
      assert.deepEqual(mf[0].config.runtimePlugins, []);
      const core = mf[0].config.shared["@foundation/core"];
      assert.deepEqual(core, {
        singleton: true,
        strictVersion: true,
        requiredVersion: "0.1.0-next.0",
        eager: true,
        import: "@foundation/core",
        version: "0.1.0-next.0",
      });
      assert.equal(
        config.plugins.filter((plugin) => plugin instanceof Repack.RepackPlugin)
          .length,
        1,
      );
    },
  );
test("Production never accepts a remote build, development mode or internal Host entry override", () => {
  const old = {
    module: process.env.FOUNDATION_MODULE,
    entry: process.env.FOUNDATION_HOST_ENTRY,
  };
  try {
    assert.throws(
      () => production({ mode: "development", platform: "android" }),
      /release mobile/,
    );
    assert.throws(
      () => production({ mode: "production", platform: "harmony" }),
      /release mobile/,
    );
    process.env.FOUNDATION_MODULE = "demo_a";
    assert.throws(
      () => production({ mode: "production", platform: "android" }),
      /override rejected/,
    );
    delete process.env.FOUNDATION_MODULE;
    process.env.FOUNDATION_HOST_ENTRY = "./index.module-acceptance.js";
    assert.throws(
      () => production({ mode: "production", platform: "ios" }),
      /override rejected/,
    );
  } finally {
    for (const [key, value] of [
      ["FOUNDATION_MODULE", old.module],
      ["FOUNDATION_HOST_ENTRY", old.entry],
    ])
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
});
