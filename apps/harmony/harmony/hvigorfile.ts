/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { OhosPluginId, OhosAppContext, appTasks } from '@ohos/hvigor-ohos-plugin';
import { createRNOHProjectPlugin } from '@rnoh/hvigor-plugin';
import { applyProductionProject } from './production/boundary.mjs';

export default {
  system: appTasks,
  plugins: [createRNOHProjectPlugin(), {pluginId:'foundation.production.project', apply(node) { node.afterNodeEvaluate(() => { const context = node.getContext(OhosPluginId.OHOS_APP_PLUGIN) as OhosAppContext; applyProductionProject(context, node.getNodeDir().getPath()); }); }}],
};
