import { DefinePlugin } from '@rspack/core';
import {readHostAcceptance,selectHostEntry} from '../../packages/tooling/host-acceptance.mjs';
import {compileHostAcceptance} from '../../packages/tooling/compile-host-acceptance.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Repack from '@callstack/repack';
import { ReanimatedPlugin } from '@callstack/repack-plugin-reanimated';
import { readHostModuleDeclarations } from '../../packages/tooling/host-module-declarations.mjs';
import { readModuleDefinitions } from '../../packages/tooling/module-definitions.mjs';
const root = path.dirname(fileURLToPath(import.meta.url));
export default Repack.defineRspackConfig(({ mode, platform }) => {
  const name = process.env.FOUNDATION_MODULE;
  const acceptance = readHostAcceptance(path.resolve(root,'../..'));
  const hostEntry = selectHostEntry({entry:process.env.FOUNDATION_HOST_ENTRY,moduleId:name,acceptance});
  const compiledAcceptance = !name && hostEntry === './index.module-acceptance.js' ? compileHostAcceptance(platform,path.resolve(root,'../..')) : undefined;
  if (!name) readHostModuleDeclarations(path.resolve(root, '../..'));
  const definition = name ? readModuleDefinitions(path.resolve(root, '../..')).find((m) => m.moduleId === name) : undefined;
  if (name && (!definition || !definition.platforms.includes(platform))) throw new Error('Unknown or unsupported module');
  const remote = Boolean(name);
  const base = process.env.FOUNDATION_MODULE_ORIGIN || 'http://localhost:9100';
  return {
    mode,
    context: root,
    entry: remote ? definition.entryFile : hostEntry,
    resolve: {
      ...Repack.getResolveOptions({ enablePackageExports: true }),
      modules: [path.join(root, 'node_modules'), 'node_modules'],
      alias: { '@': path.join(root, 'src') },
    },
    output: {
      ...(remote
        ? {
            path: path.resolve(root, '../../artifacts/modules', platform, name),
          }
        : {}),
      uniqueName: name || 'foundation_host',
      ...(remote ? { publicPath: `${base}/${platform}/${name}/` } : {}),
    },
    module: {
      rules: [
        {
          test: /\.[cm]?[jt]sx?$/,
          type: 'javascript/auto',
          use: {
            loader: '@callstack/repack/babel-swc-loader',
            parallel: true,
            options: {},
          },
        },
        ...Repack.getAssetTransformRules({ inline: remote }),
      ],
    },
    plugins: [
      new DefinePlugin({__FOUNDATION_ACCEPTANCE_BASELINE__:JSON.stringify(compiledAcceptance) ?? 'undefined'}),
      new Repack.RepackPlugin(),
      new ReanimatedPlugin({ unstable_disableTransform: true }),
      new Repack.plugins.ModuleFederationPluginV2({
        name: name || 'foundation_host',
        dts: false,
        runtimePlugins: remote
          ? []
          : [path.join(root, 'runtime/module-fallback.js')],
        ...(remote
          ? {
              filename: `${name}.container.bundle`,
              exposes: { './App': definition.entryFile },
            }
          : {
              remotes: {
                demo_a: `demo_a@${base}/${platform}/demo_a/mf-manifest.json`,
                demo_b: `demo_b@${base}/${platform}/demo_b/mf-manifest.json`,
              },
            }),
        shared: {
          react: { singleton: true, eager: !remote, requiredVersion: '19.2.3' },
          'react-native': {
            singleton: true,
            eager: !remote,
            requiredVersion: '0.84.0',
          },
        },
      }),
    ],
  };
});
