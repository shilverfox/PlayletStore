/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { OhosPluginId, OhosAppContext, OhosHapContext, hapTasks } from '@ohos/hvigor-ohos-plugin';
import { createRNOHModulePlugin } from '@rnoh/hvigor-plugin';
import { applyModuleBoundary } from '../production/boundary.mjs';

export default {
  system: hapTasks,
  plugins: [
    {pluginId:'foundation.production.module', apply(node) { node.afterNodeEvaluate(() => { const project = node.getParentNode()!; const app = project.getContext(OhosPluginId.OHOS_APP_PLUGIN) as OhosAppContext; const context = node.getContext(OhosPluginId.OHOS_HAP_PLUGIN) as OhosHapContext; applyModuleBoundary(context, project.getNodeDir().getPath(), app.getCurrentProduct().getProductName() === 'production'); }); }},
    createRNOHModulePlugin({
      codegen: {
        rnohModulePath: './oh_modules/@rnoh/react-native-openharmony',
      },
    }),
  ],
};
