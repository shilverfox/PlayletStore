/** Execute the installed RNOH JS resolver, not a copied path algorithm. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const root = path.resolve(__dirname, '..');
const localRequire = createRequire(path.join(root, 'package.json'));
const babel = localRequire('@babel/core');
const parser = localRequire('@babel/parser');
function assetMetadata(bundle) {
  const ast = parser.parse(fs.readFileSync(bundle, 'utf8'), {sourceType:'script'}), found = [];
  function literal(node) {
    if (['StringLiteral','NumericLiteral','BooleanLiteral'].includes(node?.type)) return node.value;
    if (node?.type === 'UnaryExpression' && node.operator === '!' && node.argument?.type === 'NumericLiteral') return !node.argument.value;
    if (node?.type === 'ArrayExpression') return node.elements.map(literal);
    return undefined;
  }
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ObjectExpression') {
      const record = Object.fromEntries(node.properties.filter((p) => p.type === 'ObjectProperty')
        .map((p) => [p.key.name ?? p.key.value, literal(p.value)]));
      if (record.__packager_asset === true && record.name === 'foundation-sample' && record.type === 'png') found.push(record);
    }
    for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else walk(value);
  }
  walk(ast); assert.equal(found.length, 1, 'Actual bundle must contain one sample asset metadata record');
  return found[0];
}
function actualResolver(scale = 1) {
  const file = path.join(root, 'node_modules/@react-native-oh/react-native-harmony/Libraries/Image/AssetSourceResolver.harmony.ts'),
    module = {exports:{}}, code = babel.transformFileSync(file, {babelrc:false, configFile:false,
      presets:[localRequire.resolve('@react-native/babel-preset')]}).code;
  vm.runInNewContext(code, {module, exports:module.exports, require(name) {
    if (name === '../Utilities/Dimensions') return {get:() => ({scale})};
    if (name === '../Utilities/Platform') return {OS:'harmony'};
    return localRequire(name);
  }});
  return module.exports.default;
}
function resolvedResource(bundle) {
  const asset = assetMetadata(bundle), Resolver = actualResolver(), resolved = new Resolver(undefined, 'bundle.harmony.js', asset).defaultAsset();
  assert.ok(resolved.uri.startsWith('asset://'));
  const suffix = resolved.uri.slice('asset://'.length);
  assert.ok(suffix && !suffix.includes('..') && !suffix.startsWith('/') && !suffix.includes('\\'));
  const cppFile = path.join(root, 'harmony/oh_modules/@rnoh/react-native-openharmony/src/main/cpp/RNOHCorePackage/ComponentInstances/ImageComponentInstance.cpp'),
    cpp = fs.readFileSync(cppFile, 'utf8'), prefix = /RAWFILE_PREFIX\s*=\s*"([^"]+)"/.exec(cpp)?.[1];
  assert.equal(prefix, 'resource://RAWFILE/assets/');
  const locator = prefix + suffix;
  return {asset, resolved, nativeLocator:locator,
    hapMember:'resources/rawfile/' + locator.slice('resource://RAWFILE/'.length)};
}
module.exports = {assetMetadata, actualResolver, resolvedResource};
if (require.main === module) {
  const raw = path.join(root, 'harmony/entry/src/main/resources/rawfile');
  const records = ['bundle.harmony.js','modules/base.bundle.js'].map((relative) => ({bundle:relative,
    ...resolvedResource(path.join(raw, relative))}));
  console.log(JSON.stringify({scope:'actual-installed-js-resolver-and-cpp-path-source',deviceRun:false,records},null,2));
}
