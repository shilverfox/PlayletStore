import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {parseDebugLink,createDebugLink} from '../foundation-debug/src/index.ts';
const require=createRequire(new URL('../../apps/mobile/package.json',import.meta.url));
const babel=require('@babel/core');
const root=path.dirname(require.resolve('react-native-url-polyfill/package.json'));
const transform=source=>babel.transformSync(source,{configFile:false,babelrc:false,plugins:[require.resolve('@babel/plugin-transform-flow-strip-types'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
function runtime(){
 const context=vm.createContext({});const cache=new Map();
 function load(file){
  if(file==='react-native')return {Platform:{OS:'android',Version:36},NativeModules:{}};
  if(cache.has(file))return cache.get(file).exports;
  const module={exports:{}};cache.set(file,module);
  if(file.endsWith('.json')){module.exports=JSON.parse(fs.readFileSync(file));return module.exports;}
  const localRequire=name=>load(name==='react-native'?name:require.resolve(path.resolve(path.dirname(file),name)));
  const wrapper=vm.runInContext(`(function(require,module,exports){${transform(fs.readFileSync(file,'utf8'))}\n})`,context);
  wrapper(localRequire,module,module.exports);return module.exports;
 }
 load(path.join(root,'auto.js'));return context;
}
test('actual RN 0.84 baseline cannot parse custom-scheme hostname',()=>{
 let source=fs.readFileSync(require.resolve('react-native/Libraries/Blob/URL.js'),'utf8')
 .replace("import type Blob from './Blob';",'').replace("import NativeBlobModule from './NativeBlobModule';",'const NativeBlobModule=null;').replace("export {URLSearchParams} from './URLSearchParams';",'').replace('export class URL','class URL');
 const context=vm.createContext({});vm.runInContext(transform(source+'\nglobalThis.BaselineURL=URL;'),context);
 assert.equal(new context.BaselineURL('foundation-debug://session?url=x').hostname,'');
});
test('installed auto polyfill replaces globals and supports actual debug parser',()=>{
 const context=runtime();assert.equal(context.REACT_NATIVE_URL_POLYFILL,'react-native-url-polyfill@4.0.0');
 const original=globalThis.URL;try{globalThis.URL=context.URL;
 const target='http://127.0.0.1:9300/sessions/example?token=test-only';assert.equal(parseDebugLink(createDebugLink(target),{enabled:true}),target);
 assert.throws(()=>parseDebugLink('foundation-debug://owner:pass@session?url='+encodeURIComponent(target),{enabled:true}));
 assert.throws(()=>parseDebugLink(createDebugLink(target)+'&url=duplicate',{enabled:true}));
 assert.throws(()=>parseDebugLink('foundation-debug://session?url='+encodeURIComponent('https://owner:pass@example.com/session'),{enabled:true}));
 }finally{globalThis.URL=original;}
});
test('installed URL enforces credential, origin, port and query boundaries',()=>{
 const {URL,URLSearchParams}=runtime();const value=new URL('https://owner:secret@example.com:8443/a?token=a%2Bb&token=c');
 assert.equal(value.username,'owner');assert.equal(value.password,'secret');assert.equal(value.port,'8443');assert.equal(value.origin,'https://example.com:8443');assert.deepEqual([...value.searchParams.getAll('token')],['a+b','c']);
 assert.equal(new URL('https://example.com:443/a').origin,'https://example.com');
 assert.throws(()=>new URL('https://example.com:99999/a'));
 assert.deepEqual([...new URLSearchParams('x=1&x=2').keys()],['x','x']);
});
test('host imports auto before application initialization',()=>{
 const source=fs.readFileSync(new URL('../../apps/mobile/index.js',import.meta.url),'utf8');assert.match(source,/^import 'react-native-url-polyfill\/auto';/);
});
