import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createFederationShared } from "../../packages/tooling/federation-shared.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.resolve(directory, "../../apps/mobile");
const require = createRequire(path.join(mobile, "package.json"));
const Repack = require("@callstack/repack");
const { DefinePlugin } = require("@rspack/core");

// Explicit runtime acceptance configuration; never imported by a product build.
export default Repack.defineRspackConfig(({ mode, platform }) => {
  const role = process.env.CORE_FEDERATION_ROLE;
  const variant = process.env.CORE_FEDERATION_VARIANT;
  const origin = process.env.CORE_FEDERATION_ORIGIN;
  const runId = process.env.CORE_FEDERATION_RUN_ID;
  const output = process.env.CORE_FEDERATION_OUTPUT;
  if (mode !== "production" || !["android", "ios"].includes(platform))
    throw Error("Release-mode mobile probe required");
  if (
    !["host", "remote"].includes(role) ||
    !["good", "incompatible", "no-provider"].includes(variant)
  )
    throw Error("Invalid probe role/variant");
  if (role === "remote" && variant === "no-provider")
    throw Error("No-provider is a host-only negative");
  if (
    !/^http:\/\/localhost:[0-9]{4,5}$/.test(origin ?? "") ||
    !/^core-mf-[A-Za-z0-9-]+$/.test(runId ?? "")
  )
    throw Error("Loopback probe identity required");
  const allowed = path.resolve(
    mobile,
    "../../artifacts/foundation-v2/core-federation",
  );
  if (!output || !path.resolve(output).startsWith(allowed + path.sep))
    throw Error("Fresh probe artifact output required");
  const remote = role === "remote";
  const name = remote
    ? `core_remote_${variant}`
    : `core_probe_host_${variant.replace("-", "_")}`;
  const shared = createFederationShared({ remote, context: mobile });
  if (remote && variant === "incompatible")
    shared["@foundation/core"] = {
      ...shared["@foundation/core"],
      requiredVersion: "0.2.0",
    };
  if (!remote && variant === "no-provider") delete shared["@foundation/core"];
  return {
    mode,
    context: mobile,
    entry: path.join(
      directory,
      remote ? "core-federation-remote.js" : "core-federation-host.js",
    ),
    resolve: {
      ...Repack.getResolveOptions({ enablePackageExports: true }),
      modules: [path.join(mobile, "node_modules"), "node_modules"],
    },
    output: {
      path: path.resolve(output),
      uniqueName: name,
      publicPath: remote
        ? `${origin}/remote/${platform}/${variant}/`
        : `${origin}/host/${platform}/${variant}/`,
    },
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
        ...Repack.getAssetTransformRules({ inline: true }),
      ],
    },
    plugins: [
      new DefinePlugin({
        __CORE_FEDERATION_SERVER__: JSON.stringify(origin),
        __CORE_FEDERATION_RUN_ID__: JSON.stringify(runId),
        __CORE_FEDERATION_VARIANT__: JSON.stringify(variant),
      }),
      new Repack.RepackPlugin(),
      new Repack.plugins.ModuleFederationPluginV2({
        name,
        dts: false,
        ...(remote
          ? {
              filename: `${name}.container.bundle`,
              exposes: {
                "./Probe": path.join(directory, "core-federation-remote.js"),
              },
            }
          : {
              remotes: {
                core_remote_good: `core_remote_good@${origin}/remote/${platform}/good/mf-manifest.json`,
                core_remote_incompatible: `core_remote_incompatible@${origin}/remote/${platform}/incompatible/mf-manifest.json`,
              },
            }),
        shared,
      }),
    ],
  };
});
