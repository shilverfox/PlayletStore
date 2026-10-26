import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefinePlugin } from '@rspack/core';
import * as Repack from '@callstack/repack';

const root = path.dirname(fileURLToPath(import.meta.url));
export default Repack.defineRspackConfig(({ mode, platform }) => {
  if (mode !== 'production' || !['android', 'ios'].includes(platform))
    throw Error('Production bundle requires a release mobile platform');
  if (
    process.env.FOUNDATION_MODULE ||
    (process.env.FOUNDATION_HOST_ENTRY &&
      process.env.FOUNDATION_HOST_ENTRY !== './index.production.js')
  )
    throw Error('Production bundle entry override rejected');
  return {
    mode,
    context: root,
    entry: './index.production.js',
    resolve: {
      ...Repack.getResolveOptions({ enablePackageExports: true }),
      modules: [path.join(root, 'node_modules'), 'node_modules'],
      alias: { '@': path.join(root, 'src') },
    },
    output: { uniqueName: 'foundation_production' },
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
        ...Repack.getAssetTransformRules({ inline: false }),
      ],
    },
    plugins: [
      new DefinePlugin({ __FOUNDATION_ACCEPTANCE_BASELINE__: 'undefined' }),
      new Repack.RepackPlugin(),
    ],
  };
});
