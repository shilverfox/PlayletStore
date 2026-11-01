import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createFederationShared } from "./shared.mjs";

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function buildMatrix() {
  const metadata = JSON.parse(
    fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"),
  );
  const matrix = metadata.foundationBuildPeers;
  const names = [
    "@callstack/repack",
    "@rspack/core",
    "@module-federation/enhanced",
    "@module-federation/rspack",
  ];
  if (
    !object(matrix) ||
    Object.keys(matrix).length !== names.length ||
    names.some(
      (name) =>
        typeof matrix[name] !== "string" ||
        !/^\d+\.\d+\.\d+$/.test(matrix[name]),
    )
  )
    throw Error("Invalid published foundationBuildPeers exact-version matrix");
  return matrix;
}
function peerVersion(entry, name, expected) {
  let directory = path.dirname(fs.realpathSync(entry));
  for (;;) {
    const metadata = path.join(directory, "package.json");
    if (fs.existsSync(metadata)) {
      const manifest = JSON.parse(fs.readFileSync(metadata, "utf8"));
      if (manifest.name === name) {
        if (manifest.version !== expected)
          throw Error(
            `Federation build requires ${name}@${expected}; resolved ${manifest.version}`,
          );
        return;
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory)
      throw Error(`Federation build peer metadata unavailable: ${name}`);
    directory = parent;
  }
}

/** Module Federation can execute refresh/runtime modules before NativeEntry's
 * InitializeCore entry. Run RN's own dependency-free globals setup first; its
 * later normal InitializeCore require is a cache hit. */
class ReactNativeGlobalsBeforeFederationPlugin {
  constructor(setupGlobals) {
    this.setupGlobals = setupGlobals;
  }
  apply(compiler) {
    const setupGlobals = this.setupGlobals;
    compiler.hooks.entryOption.tap(
      { name: "FoundationNativeGlobals", before: "RepackNativeEntryPlugin" },
      (_context, entries) => {
        if (typeof entries === "function")
          throw Error("Foundation host requires fixed native entries");
        for (const [name, entry] of Object.entries(entries)) {
          new compiler.webpack.EntryPlugin(compiler.context, setupGlobals, {
            name: entry.runtime || name,
          }).apply(compiler);
        }
      },
    );
    compiler.hooks.compilation.tap("FoundationNativeGlobals", (compilation) => {
      compilation.hooks.additionalTreeRuntimeRequirements.tap(
        "FoundationNativeGlobals",
        (chunk, requirements) => {
          const { RuntimeGlobals, RuntimeModule } = compiler.webpack;
          requirements.add(RuntimeGlobals.require);
          requirements.add(RuntimeGlobals.moduleFactories);
          requirements.add(RuntimeGlobals.global);
          compilation.addRuntimeModule(
            chunk,
            new (class extends RuntimeModule {
              constructor() {
                super("foundation/native-globals", RuntimeModule.STAGE_BASIC);
              }
              generate() {
                const members = new Set(
                  this.compilation.chunkGraph.getChunkModules(this.chunk),
                );
                for (const module of this.compilation.modules)
                  if (module.resource === setupGlobals && members.has(module)) {
                    const id = this.compilation.chunkGraph.getModuleId(module);
                    if (id === null || id === undefined)
                      throw Error(
                        "Native globals entry has no module identity",
                      );
                    return `${RuntimeGlobals.require}(${JSON.stringify(id)});`;
                  }
                if (this.chunk.canBeInitial())
                  throw Error(
                    "Native globals missing from initial host runtime",
                  );
                return "";
              }
            })(),
          );
        },
      );
    });
  }
}

/** Resolve explicitly installed contextual build tools only when the factory is called. */
export function createFederationConfig(options) {
  if (!object(options)) throw Error("Federation config options required");
  const {
    context,
    role,
    name,
    entry,
    mode,
    platform,
    output,
    exposes,
    remotes,
    filename,
    resolve = {},
    runtimePlugins,
    beforePlugins = [],
    plugins = [],
  } = options;
  if (typeof context !== "string" || !path.isAbsolute(context))
    throw Error("Federation config requires an absolute consumer context");
  if (!["host", "remote"].includes(role))
    throw Error("Federation role must be host or remote");
  if (!["android", "ios"].includes(platform))
    throw Error("Federation platform must be android or ios");
  if (!["production", "development"].includes(mode))
    throw Error("Federation mode must be explicit");
  if (typeof name !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name))
    throw Error("Federation name must be an ASCII JavaScript identifier");
  if (typeof entry !== "string" || !entry)
    throw Error("Federation entry must be explicit");
  if (!object(output)) throw Error("Federation output object required");
  if (
    output.path !== undefined &&
    (typeof output.path !== "string" || !path.isAbsolute(output.path))
  )
    throw Error("Federation output.path must be absolute");
  if (output.uniqueName !== undefined && output.uniqueName !== name)
    throw Error("Federation output.uniqueName must match name");
  for (const [label, value] of Object.entries({ exposes, remotes })) {
    if (
      value !== undefined &&
      (!object(value) ||
        Object.values(value).some((item) => typeof item !== "string" || !item))
    )
      throw Error(`Federation ${label} must be a string mapping`);
  }
  if (role === "remote" && (!exposes || !Object.keys(exposes).length))
    throw Error("Federation remote exposes required");
  if (
    !object(resolve) ||
    !Array.isArray(beforePlugins) ||
    !Array.isArray(plugins) ||
    (runtimePlugins !== undefined &&
      (!Array.isArray(runtimePlugins) ||
        runtimePlugins.some((item) => typeof item !== "string")))
  )
    throw Error("Invalid Federation resolver or plugin configuration");
  if (filename !== undefined && (typeof filename !== "string" || !filename))
    throw Error("Invalid Federation container filename");

  const remote = role === "remote";
  const shared = createFederationShared({ remote, context });
  const versions = buildMatrix();
  const require = createRequire(path.join(context, "package.json"));
  const repackEntry = require.resolve("@callstack/repack");
  peerVersion(repackEntry, "@callstack/repack", versions["@callstack/repack"]);
  peerVersion(
    require.resolve("@rspack/core"),
    "@rspack/core",
    versions["@rspack/core"],
  );
  peerVersion(
    require.resolve("@module-federation/enhanced/rspack"),
    "@module-federation/enhanced",
    versions["@module-federation/enhanced"],
  );
  // Re.Pack loads enhanced from its own module, not from the caller's context.
  // Follow the real nested resolution chain before loading any peer implementation.
  const repackRequire = createRequire(repackEntry);
  peerVersion(
    repackRequire.resolve("@rspack/core"),
    "@rspack/core",
    versions["@rspack/core"],
  );
  const actualEnhanced = repackRequire.resolve(
    "@module-federation/enhanced/rspack",
  );
  peerVersion(
    actualEnhanced,
    "@module-federation/enhanced",
    versions["@module-federation/enhanced"],
  );
  const enhancedRequire = createRequire(actualEnhanced);
  const actualFederationRspack = enhancedRequire.resolve(
    "@module-federation/rspack/plugin",
  );
  peerVersion(
    actualFederationRspack,
    "@module-federation/rspack",
    versions["@module-federation/rspack"],
  );
  const federationRequire = createRequire(actualFederationRspack);
  peerVersion(
    federationRequire.resolve("@rspack/core"),
    "@rspack/core",
    versions["@rspack/core"],
  );
  const Repack = require("@callstack/repack");
  const fallback = fileURLToPath(
    new URL("./runtime-plugin.cjs", import.meta.url),
  );
  return {
    mode,
    context,
    entry,
    resolve: {
      ...Repack.getResolveOptions({ enablePackageExports: true }),
      modules: [path.join(context, "node_modules"), "node_modules"],
      ...resolve,
    },
    output: { ...output, uniqueName: name },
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
        ...Repack.getAssetTransformRules({ inline: remote }),
      ],
    },
    plugins: [
      ...beforePlugins,
      remote
        ? new Repack.RepackPlugin()
        : new Repack.RepackPlugin({
            extraChunks: [{ include: /.*/, type: "local" }],
          }),
      ...(!remote
        ? [
            new ReactNativeGlobalsBeforeFederationPlugin(
              require.resolve("react-native/Libraries/Core/setUpGlobals.js"),
            ),
          ]
        : []),
      ...plugins,
      new Repack.plugins.ModuleFederationPluginV2({
        name,
        dts: false,
        runtimePlugins: runtimePlugins ?? (remote ? [] : [fallback]),
        ...(remote ? { filename: filename ?? `${name}.container.bundle` } : {}),
        ...(exposes === undefined ? {} : { exposes }),
        ...(remotes === undefined ? {} : { remotes }),
        shared,
      }),
    ],
  };
}
