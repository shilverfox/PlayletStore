import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const directory = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(directory, "../../apps/mobile");
const require = createRequire(path.join(mobile, "package.json"));
const Repack = require("@callstack/repack");
const { DefinePlugin } = require("@rspack/core");

// Test-only bundle; never a Production application entry or release config.
export default Repack.defineRspackConfig(({ mode, platform }) => {
  if (mode !== "production" || platform !== "ios")
    throw Error("Expected production-mode iOS acceptance probe");
  return {
    mode,
    context: mobile,
    entry: path.join(directory, "ios-main-scene-probe.js"),
    resolve: {
      ...Repack.getResolveOptions({ enablePackageExports: true }),
      modules: [path.join(mobile, "node_modules"), "node_modules"],
    },
    output: { uniqueName: "foundation_main_scene_probe" },
    module: {
      rules: [
        {
          test: /\.[cm]?[jt]sx?$/,
          type: "javascript/auto",
          use: {
            loader: "@callstack/repack/babel-swc-loader",
            parallel: true,
            options: {},
          },
        },
        ...Repack.getAssetTransformRules({ inline: false }),
      ],
    },
    plugins: [
      new DefinePlugin({ __FOUNDATION_ACCEPTANCE_BASELINE__: "undefined" }),
      new Repack.RepackPlugin(),
    ],
  };
});
