import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHarmonyModuleResources} from '../main/js/HarmonyModuleResources.ts';
const caps={schemaVersion:1,completeInventory:true,images:true,fonts:true,verifiedInstallerRequired:true,internalOnly:true};
const plan=()=>({namespace:'debug/session/module',artifactId:'sha256:'+'a'.repeat(64),directory:'installed/debug/session/module/'+'a'.repeat(64),bundleFormat:'metro-js',runtimeId:'r',basePackageFingerprint:'f',expiresAt:Date.now()+60000,launchGeneration:2,scripts:[{path:'base.js',size:1,sha256:'b'.repeat(64)}],files:[{path:'base.js',size:1,sha256:'b'.repeat(64)},{path:'sample.png',size:5,sha256:'c'.repeat(64)},{path:'font.ttf',size:8,sha256:'d'.repeat(64)}]});
const receipt=input=>({schemaVersion:1,namespace:input.namespace,artifactId:input.artifactId,launchGeneration:input.launchGeneration,path:input.path,kind:input.kind,uri:'file:///private/module/'+input.path,size:input.kind==='font'?8:5,sha256:(input.kind==='font'?'d':'c').repeat(64),fontFamily:input.kind==='font'?'FoundationModule_'+'a'.repeat(64)+'_'+'d'.repeat(64):null});
test('real JS adapter captures native methods, exact identity and signed file inventory',async()=>{
 const owner=new AbortController();let calls=0;
 const native={async getResourceCapabilities(){return caps;},async resolveResource(input){calls++;return receipt(input);}};
 const source=plan(),service=createHarmonyModuleResources(native,source,owner);
 source.namespace='debug/other/module';source.files[1].sha256='e'.repeat(64);native.resolveResource=()=>{throw Error('mutated binding');};
 assert.equal((await service.resolveImage('sample.png')).namespace,'debug/session/module');
 assert.equal((await service.registerFont('font.ttf')).fontFamily,'FoundationModule_'+'a'.repeat(64)+'_'+'d'.repeat(64));
 await assert.rejects(service.resolveImage('../sample.png'),/E_RESOURCE_REJECTED/);await assert.rejects(service.resolveImage('base.js'),/E_RESOURCE_REJECTED/);assert.equal(calls,2);
 service.dispose();await assert.rejects(service.resolveImage('sample.png'),/E_RESOURCE_DISPOSED/);
});
test('real JS adapter prevents native dispatch after owner abort during capabilities',async()=>{
 let ready,entered;const pending=new Promise(r=>entered=r);let calls=0;
 const owner=new AbortController(),service=createHarmonyModuleResources({getResourceCapabilities:()=>{entered();return new Promise(r=>ready=r);},resolveResource:async input=>{calls++;return receipt(input);}},plan(),owner);
 const result=service.resolveImage('sample.png');await pending;owner.abort();await assert.rejects(result,/E_RESOURCE_DISPOSED/);ready(caps);await new Promise(r=>setTimeout(r,5));assert.equal(calls,0);
});
test('real JS adapter timeout retains physical capacity and late capabilities never dispatch native',async()=>{
 const waiting=[];let calls=0;
 const native={getResourceCapabilities:()=>new Promise(r=>waiting.push(r)),resolveResource:async input=>{calls++;return receipt(input);}};
 const service=createHarmonyModuleResources(native,plan(),new AbortController(),10);
 const results=Array.from({length:8},()=>service.resolveImage('sample.png').then(()=>null,error=>error.message));
 assert.deepEqual(await Promise.all(results),Array(8).fill('E_RESOURCE_TIMEOUT'));
 await assert.rejects(service.resolveImage('sample.png'),/E_RESOURCE_BUSY/);
 waiting.splice(0).forEach(resolve=>resolve(caps));await new Promise(r=>setTimeout(r,5));assert.equal(calls,0);
 native.getResourceCapabilities=async()=>caps;
 // The factory intentionally captured the old function; resolve its fresh call.
 const fresh=service.resolveImage('sample.png');await new Promise(r=>setImmediate(r));waiting.pop()(caps);assert.equal((await fresh).path,'sample.png');assert.equal(calls,1);service.dispose();
});
test('real JS adapter rejects wrong resource receipt and expired/unsupported provider',async()=>{
 const owner=new AbortController();
 for(const patch of [{launchGeneration:99},{uri:'https://outside.invalid/image.png'},{fontFamily:'System'},{sha256:'e'.repeat(64)},{extra:true}]){
  const service=createHarmonyModuleResources({getResourceCapabilities:async()=>caps,resolveResource:async input=>({...receipt(input),...patch})},plan(),owner);
  await assert.rejects(service.resolveImage('sample.png'),/E_RESOURCE_REJECTED/);service.dispose();
 }
 const expired=plan();expired.expiresAt=Date.now()-1;
 const service=createHarmonyModuleResources({getResourceCapabilities:async()=>caps,resolveResource:async input=>receipt(input)},expired,owner);
 await assert.rejects(service.resolveImage('sample.png'),/E_RESOURCE_EXPIRED/);
 assert.throws(()=>createHarmonyModuleResources({},plan(),owner),/E_RESOURCE_UNSUPPORTED/);service.dispose();
});
