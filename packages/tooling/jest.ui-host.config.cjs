const path = require('node:path');
const shared = require('../foundation-ui/jest.config.cjs');
module.exports = {
  ...shared,
  rootDir: path.resolve(__dirname, '../..'),
  roots: ['<rootDir>/packages/tooling'],
  testMatch: ['<rootDir>/packages/tooling/ui-host.renderer.cjs'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/apps/mobile/src/$1',
    '\\.png$': '<rootDir>/packages/foundation-ui/test-tools/image.cjs',
  },
};
