// H04 experiment: based on Huawei RNOH MultiBundle sample's Metro split strategy.
// Huawei sample copyright 2024, MIT; see LICENSE-RNOH.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {mergeConfig} = require('@react-native/metro-config');
const config = require('./metro.config');
const name = process.env.FOUNDATION_HARMONY_BUNDLE;
if (!['base','a','b'].includes(name)) throw new Error('Set FOUNDATION_HARMONY_BUNDLE=base|a|b');
const out = path.join(__dirname,'.module-build');
fs.mkdirSync(out,{recursive:true});
const baseline = name === 'base' ? null : JSON.parse(fs.readFileSync(path.join(out,'base.json'),'utf8'));
const included = new Map();
const idPaths = new Map();
const relative = value => path.relative(__dirname,value).split(path.sep).join('/');
function idFor(value) {
  const key = relative(value);
  const id = crypto.createHash('sha256').update(key).digest('hex');
  if (idPaths.has(id) && idPaths.get(id)!==key) throw new Error('Module ID collision');
  idPaths.set(id,key);
  return id;
}
process.on('exit',()=>fs.writeFileSync(path.join(out,`${name}.json`),JSON.stringify(Object.fromEntries(included),null,2)));
module.exports=mergeConfig(config,{
  serializer:{
    createModuleIdFactory:()=>idFor,
    processModuleFilter:module=>{
      const key=relative(module.path);
      // Shared runtime/prelude must only be emitted in base. The base manifest
      // contains the actual serialized modules, not merely resolved dependencies.
      if (baseline && (Object.hasOwn(baseline,key)||key.includes('__prelude__')||key.includes('metro-runtime/src/polyfills/'))) return false;
      included.set(key,idFor(module.path));
      return true;
    }
  }
});
