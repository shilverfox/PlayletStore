// The production entry is supplied explicitly by the build invocation.
const config = require('../../metro.config.js');
module.exports = {...config, maxWorkers: 2};
