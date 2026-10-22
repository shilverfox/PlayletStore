const path = require('node:path');
const runtime = path.resolve(__dirname, '../node_modules');
module.exports = {
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['**/host-module-admission.renderer.cjs'],
  moduleDirectories: [runtime, 'node_modules'],
  transform: {
    '^.+\\.[jt]sx?$': [
      path.join(runtime, 'babel-jest'),
      {
        babelrc: false,
        configFile: false,
        presets: [path.join(runtime, '@react-native/babel-preset')],
        plugins: [path.join(runtime, '@babel/plugin-transform-dynamic-import')],
      },
    ],
  },
};
