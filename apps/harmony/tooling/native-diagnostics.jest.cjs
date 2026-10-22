const path=require('node:path');
const runtime=path.resolve(__dirname,'../../mobile/node_modules');
module.exports={rootDir:path.resolve(__dirname,'..'),testEnvironment:'node',testMatch:['**/native-diagnostics.renderer.cjs'],moduleDirectories:[runtime,'node_modules'],moduleNameMapper:{'^react$':path.join(runtime,'react')},transform:{'^.+\\.[jt]sx?$':[path.join(runtime,'babel-jest'),{babelrc:false,configFile:false,presets:[path.join(runtime,'@react-native/babel-preset')]}]}};
