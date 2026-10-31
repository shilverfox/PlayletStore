import { isOwnedScopeDirectory } from "./scope.mjs";
import { readEntryFixture } from "./run.mjs";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createFederationConfig } from "@foundation/federation-build";
const repository = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const context = path.join(repository, "apps/mobile");
const require = createRequire(path.join(context, "package.json"));
const Repack = require("@callstack/repack");
const { DefinePlugin, NormalModuleReplacementPlugin } = require("@rspack/core");
const { ReanimatedPlugin } = require("@callstack/repack-plugin-reanimated");
const raw = process.env.FOUNDATION_DEBUG_QUALIFICATION_DIRECTORY;
if (!raw) throw Error("Explicit qualification directory required");
const directory = fs.realpathSync(raw);
if (!isOwnedScopeDirectory(repository, directory))
  throw Error("Qualification directory outside owned root");
const fixture = readEntryFixture(
  directory,
  process.env.FOUNDATION_DEBUG_QUALIFICATION_FIXTURE,
);
if (
  fixture.appId !== "org.foundation.debug.v3qualification.r1" &&
  fixture.appId !== "com.playlet.foundation.debugqualification.r1"
)
  throw Error("Qualification app identity rejected");
export default Repack.defineRspackConfig(({ mode, platform }) => {
  const config = createFederationConfig({
    mode,
    platform,
    context,
    role: "host",
    name: "foundation_host",
    entry: path.join(repository, "tools/runtime-acceptance/debug-v3/entry.jsx"),
    resolve: { alias: { "@": path.join(context, "src") } },
    output: {},
    remotes: {
      demo_a:
        "demo_a@http://127.0.0.1:9100/" + platform + "/demo_a/mf-manifest.json",
      demo_b:
        "demo_b@http://127.0.0.1:9100/" + platform + "/demo_b/mf-manifest.json",
    },
    beforePlugins: [
      ...(fixture.debugFlowObserver === true
        ? [
            new NormalModuleReplacementPlugin(/^react-native$/, (resource) => {
              const relative = path.relative(
                path.join(context, "src/foundation"),
                resource.context,
              );
              if (
                relative === ".." ||
                relative.startsWith(".." + path.sep) ||
                path.isAbsolute(relative)
              )
                return;
              resource.request = path.join(
                repository,
                "tools/runtime-acceptance/debug-v3/react-native-observer.cjs",
              );
            }),
          ]
        : []),
      new DefinePlugin({
        __FOUNDATION_ACCEPTANCE_BASELINE__: "undefined",
        __FOUNDATION_DEBUG_QUALIFICATION__: JSON.stringify(fixture),
      }),
      new NormalModuleReplacementPlugin(
        /(?:installationFixture|configFixture|upgradeFixture)\.json$/,
        (resource) => {
          const name = path.basename(resource.request);
          resource.request = path.join(directory, "policy", name);
        },
      ),
    ],
    plugins: [new ReanimatedPlugin({ unstable_disableTransform: true })],
  });
  // Acceptance scopes use explicit cold boots; source edits must never inject
  // a hot update into a live native identity/realm.
  config.devServer = { hot: false };
  return config;
});
