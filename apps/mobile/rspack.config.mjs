import { DefinePlugin } from '@rspack/core';
import {readHostAcceptance,selectHostEntry} from '../../packages/tooling/host-acceptance.mjs';
import {compileHostAcceptance} from '../../packages/tooling/compile-host-acceptance.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Repack from '@callstack/repack';
import { ReanimatedPlugin } from '@callstack/repack-plugin-reanimated';
import { readHostModuleDeclarations } from '../../packages/tooling/host-module-declarations.mjs';
import { readModuleDefinitions } from '../../packages/tooling/module-definitions.mjs';
import { createFederationConfig } from '@foundation/federation-build';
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
  return createFederationConfig({
    mode,
    platform,
    context: root,
    role: remote ? 'remote' : 'host',
    name: name || 'foundation_host',
    entry: remote ? definition.entryFile : hostEntry,
    resolve: { alias: { '@': path.join(root, 'src') } },
    output: {
      ...(remote
        ? { path: path.resolve(root, '../../artifacts/modules', platform, name) }
        : {}),
      ...(remote ? { publicPath: `${base}/${platform}/${name}/` } : {}),
    },
    ...(remote
      ? { filename: `${name}.container.bundle`, exposes: { './App': definition.entryFile } }
      : { remotes: {
          demo_a: `demo_a@${base}/${platform}/demo_a/mf-manifest.json`,
          demo_b: `demo_b@${base}/${platform}/demo_b/mf-manifest.json`,
        } }),
    beforePlugins: [
      new DefinePlugin({__FOUNDATION_ACCEPTANCE_BASELINE__:JSON.stringify(compiledAcceptance) ?? 'undefined'}),
    ],
    plugins: [new ReanimatedPlugin({ unstable_disableTransform: true })],
  });
});
