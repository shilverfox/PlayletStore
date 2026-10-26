/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const { mergeConfig, getDefaultConfig } = require("@react-native/metro-config");
const {
  createHarmonyMetroConfig,
} = require("@react-native-oh/react-native-harmony/metro.config");

/**
 * @type {import("metro-config").MetroConfig}
 */
const config = {
  resolver: {
    nodeModulesPaths: [
      require("node:path").resolve(__dirname, "node_modules"),
      require("node:path").resolve(__dirname, "../../node_modules"),
    ],
    // Workspace development resolves public roots through package main/exports.
    // External consumers resolve their physically installed npm packages.
    extraNodeModules: {
      react: require("node:path").resolve(__dirname, "node_modules/react"),
      "react-native": require("node:path").resolve(
        __dirname,
        "node_modules/react-native",
      ),
      ...Object.fromEntries(
        require("../../foundation.packages.json")
          .packages.filter((item) => !item.nativeOnly)
          .map((item) => [
            item.name,
            require("node:path").resolve(__dirname, "../..", item.directory),
          ]),
      ),
    },
  },
  watchFolders: [
    require("node:path").resolve(__dirname, "../../packages"),
    require("node:path").resolve(__dirname, "../../node_modules"),
  ],
  transformer: {
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    }),
  },
};

module.exports = mergeConfig(
  getDefaultConfig(__dirname),
  createHarmonyMetroConfig({
    reactNativeHarmonyPackageName: "@react-native-oh/react-native-harmony",
  }),
  config,
);
