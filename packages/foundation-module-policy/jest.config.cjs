const path = require("node:path");
const runtime = path.resolve(__dirname, "../../apps/mobile/node_modules");
module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  roots: [__dirname,path.resolve(__dirname,'../../apps/mobile/scripts')],
  testMatch: ["**/callers.renderer.cjs", "**/generic-release-host.renderer.cjs", "**/host-acceptance.renderer.cjs", "**/host-acceptance-config.renderer.cjs"],
  moduleDirectories: [runtime, "node_modules"],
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
