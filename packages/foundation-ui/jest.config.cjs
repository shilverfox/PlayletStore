const path = require("node:path");
const runtime = path.resolve(__dirname, "../../apps/mobile/node_modules");
module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["**/*.renderer.cjs"],
  moduleDirectories: [runtime, "node_modules"],
  moduleNameMapper: { "\\.png$": "<rootDir>/test-tools/image.cjs" },
  transform: {
    "^.+\\.[jt]sx?$": [
      path.join(runtime, "babel-jest"),
      {
        babelrc: false,
        configFile: false,
        presets: [path.join(runtime, "@react-native/babel-preset")],
      },
    ],
  },
};
