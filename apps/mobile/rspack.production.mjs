import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefinePlugin } from '@rspack/core';
import * as Repack from '@callstack/repack';
import { ReanimatedPlugin } from '@callstack/repack-plugin-reanimated';
import { createFederationConfig } from '@foundation/federation-build';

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
  // Initialize the same verified public host runtime/Core provider policy as the
  // internal host, with no declared network/demo remotes or unavailable-module
  // stand-in. Signed native artifact selection still owns dynamic registration.
  return createFederationConfig({
    mode,
    platform,
    context: root,
    role: 'host',
    name: 'foundation_production',
    entry: './index.production.js',
    resolve: { alias: { '@': path.join(root, 'src') } },
    output: {},
    remotes: {},
    runtimePlugins: [],
    beforePlugins: [
      new DefinePlugin({ __FOUNDATION_ACCEPTANCE_BASELINE__: 'undefined' }),
    ],
    plugins: [new ReanimatedPlugin({ unstable_disableTransform: true })],
  });
});
