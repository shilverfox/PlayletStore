const path = require("node:path");
const runtime = path.resolve(__dirname, "../../apps/mobile/node_modules");
module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["**/component.test.tsx"],
  moduleDirectories: [runtime, "node_modules"],
  moduleNameMapper: { "^react-native$": path.join(runtime, "react-native") },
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
