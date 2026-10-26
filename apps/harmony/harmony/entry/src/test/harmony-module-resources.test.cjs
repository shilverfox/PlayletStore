// Executes actual ArkTS runtime/policy after type erasure, with real temporary
// files and SHA256. RNOH, image decode, OS lock and font ports are explicit test
// doubles; these tests cannot establish device execution or rendered pixels.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const foundation=path.resolve(__dirname,'../main/ets/foundation');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const erase=name=>stripTypeScriptTypes(fs.readFileSync(name==='FoundationBundleRuntime.ets'?path.resolve(__dirname,'../internal/ets/foundation',name):path.join(foundation,name),'utf8').replace(/^import .*;\n/gm,'')).replace(/^export /gm,'');
function policy(){return new Function(erase('HarmonyBundlePlan.ets')+'\n'+erase('HarmonyModuleResources.ets')+'\nreturn {validateLocalPlan,selectedModuleResource,assertModuleResourcePointer,moduleFontFamily};')();}
function createFixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'harmony-resource-runtime-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const bytes={'base.bundle.js':Buffer.from('base'),'a.bundle.js':Buffer.from('A'),'b.bundle.js':Buffer.from('B'),'resources/sample.png':fs.readFileSync(path.resolve(__dirname,'../../../../modules/assets/foundation-sample.png')),'resources/font.ttf':Buffer.from([0,1,0,0,1,2,3,4]),'resources/readme.txt':Buffer.from('not a resource')};
 const plan={namespace:'debug/session/module',artifactId:'sha256:'+'a'.repeat(64),directory:'installed/debug/session/module/'+'a'.repeat(64),bundleFormat:'metro-js',expiresAt:Date.now()+60000,launchGeneration:4,runtimeId:'harmony:test',basePackageFingerprint:'b'.repeat(64),scripts:[],files:[]};
 plan.files=Object.entries(bytes).map(([path,bytes])=>({path,size:bytes.length,sha256:sha(bytes)}));
 plan.scripts=plan.files.slice(0,3).map(item=>({...item}));
 for(const [name,value]of Object.entries(bytes)){const file=path.join(root,plan.directory,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
 const pointer=path.join(root,'pointers',plan.namespace,'active.json');fs.mkdirSync(path.dirname(pointer),{recursive:true});
 const writePointer=value=>fs.writeFileSync(pointer,JSON.stringify(value));
 writePointer({generation:4,launching:plan.artifactId,current:null});
 const saved=new Map();let inspections=0,held=0,registrations=[],decode;
 class Files{
  constructor(ctx){this.ctx=ctx;}
  async acquireModuleLock(){held++;return 'lock';}
  async releaseModuleLock(){held--;}
  target(name){const full=path.join(root,name);let node=root;for(const part of name.split('/')){node=path.join(node,part);if(fs.existsSync(node)&&fs.lstatSync(node).isSymbolicLink())throw Error('symlink');}return full;}
  async inspectFile(name){inspections++;const bytes=fs.readFileSync(this.target(name));if(decode?.inspect)await decode.inspect(name);return {size:bytes.length,sha256:sha(bytes)};}
  async readText(name){try{return fs.readFileSync(this.target(name),'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}}
  async fileUrl(name){return 'file://'+this.target(name);}
 }
 class Store{async read(ns,k){return saved.get(ns+'/'+k)??null;}async write(ns,k,value){saved.set(ns+'/'+k,value);}async delete(ns,k){saved.delete(ns+'/'+k);}}
 class UITurboModule{constructor(ctx){this.ctx=ctx;}}
 class FoundationError extends Error{constructor(code,message){super(message);this.code=code;}}
 class FileJSBundleProvider{constructor(file){this.file=file;}}
 const nativeFs={OpenMode:{READ_ONLY:0,NOFOLLOW:0},openSync(file){return {fd:fs.openSync(file,'r')};},readSync(fd,buffer){return fs.readSync(fd,new Uint8Array(buffer));},closeSync(file){fs.closeSync(file.fd);}};
 const image={createImageSource(file){return {async getImageInfo(){if(decode?.getInfo)return decode.getInfo(file);return {size:{width:1,height:1}};},async release(){}};}};
 const {validateLocalPlan,selectedModuleResource,assertModuleResourcePointer,moduleFontFamily}=policy();
 const Runtime=new Function('UITurboModule','FileJSBundleProvider','BuildProfile','FOUNDATION_INTERNAL_HOST','HuksCredentialStore','FoundationFiles','FoundationError','validateLocalPlan','selectedModuleResource','assertModuleResourcePointer','moduleFontFamily','image','fs','hostSecurityErrorFactory',erase('FoundationBundleRuntime.ets')+'\nreturn FoundationBundleRuntime;')(UITurboModule,FileJSBundleProvider,{DEBUG:true},true,Store,Files,FoundationError,validateLocalPlan,selectedModuleResource,assertModuleResourcePointer,moduleFontFamily,image,nativeFs,(code,message)=>new FoundationError(code,message));
 const runtime=new Runtime({uiAbilityContext:{filesDir:root},rnInstance:{getName:()=> 'foundation-modules',registerFont:(family,file)=>{registrations.push({family,file,held});}},devToolsController:{reload(){}}});
 runtime.configuration=()=>({enabled:true,host:{runtimeId:plan.runtimeId,basePackageFingerprint:plan.basePackageFingerprint},orderedPaths:plan.scripts.map(s=>s.path)});
 Runtime.pending=plan;Runtime.loaded=true;Runtime.loadedInstance=runtime.ctx.rnInstance;
 const input=(file='resources/sample.png',kind='image')=>({protocolVersion:1,namespace:plan.namespace,artifactId:plan.artifactId,launchGeneration:plan.launchGeneration,path:file,kind});
 return {root,bytes,plan,pointer,writePointer,Runtime,runtime,input,registrations,saved,inspections:()=>inspections,held:()=>held,setDecode(value){decode=value;}};
}
test('complete plan rejects missing asset inventory, script substitution and file/parent collision',()=>{
 const p=policy();const script={path:'base.js',size:1,sha256:'c'.repeat(64)};
 const plan={namespace:'debug/session/module',artifactId:'sha256:'+'a'.repeat(64),directory:'installed/debug/session/module/'+'a'.repeat(64),bundleFormat:'metro-js',expiresAt:Date.now()+60000,launchGeneration:1,runtimeId:'r',basePackageFingerprint:'f',scripts:[script],files:[script]};
 p.validateLocalPlan(plan);
 for(const patch of [{files:undefined},{files:[]},{files:[{...script,sha256:'d'.repeat(64)}]},{files:[script,{...script,path:'base.js/child.png'}]},{files:[script,{...script,path:'../escape.png'}]},{files:[script,{...script,path:'x',size:536870912}]}])assert.throws(()=>p.validateLocalPlan({...plan,...patch}));
 assert.throws(()=>p.validateLocalPlan({...plan,unknown:true}));
});
test('actual native resolver validates pointer and complete file digest; font alias is exact and registration once',async t=>{
 const x=createFixture(t);const image=await x.runtime.resolveResource(x.input());
 assert.equal(image.sha256,sha(x.bytes['resources/sample.png']));assert.equal(image.uri,'file://'+path.join(x.root,x.plan.directory,'resources/sample.png'));assert.equal(image.fontFamily,null);assert.equal(x.held(),0);
 const font=await x.runtime.resolveResource(x.input('resources/font.ttf','font'));await x.runtime.resolveResource(x.input('resources/font.ttf','font'));
 assert.equal(font.fontFamily,'FoundationModule_'+'a'.repeat(64)+'_'+sha(x.bytes['resources/font.ttf']));assert.equal(x.registrations.length,1);assert.equal(x.registrations[0].held,1);
 x.writePointer({generation:5,launching:null,current:x.plan.artifactId});assert.equal((await x.runtime.resolveResource(x.input())).schemaVersion,1);
 fs.writeFileSync(path.join(x.root,x.plan.directory,'resources/sample.png'),'bad');
 await assert.rejects(x.runtime.resolveResource(x.input()),e=>e.code==='E_SECURITY');assert.equal(x.held(),0);
});
test('actual native resolver rejects wrong owner, stale generation, scripts, outside path, expiry and unsupported kind',async t=>{
 const x=createFixture(t);
 for(const input of [{...x.input(),namespace:'debug/other/module'},{...x.input(),launchGeneration:3},{...x.input(),path:'base.bundle.js'},{...x.input(),path:'../outside.png'},{...x.input(),kind:'svg'},{...x.input(),extra:true}])await assert.rejects(x.runtime.resolveResource(input));
 assert.equal(x.inspections(),0);
 x.writePointer({generation:6,current:x.plan.artifactId,launching:null});await assert.rejects(x.runtime.resolveResource(x.input()),e=>e.code==='E_STALE_RESOURCE');
 x.plan.expiresAt=Date.now()-1;await assert.rejects(x.runtime.resolveResource(x.input()),e=>e.code==='E_EXPIRED');
});
test('actual native resolver holds bounded physical flights and rejects destroy or pointer withdrawal during decode',async t=>{
 const x=createFixture(t);let finish;let entered;
 const waiting=new Promise(r=>{entered=r;});x.setDecode({getInfo:async()=>{entered();await new Promise(r=>finish=r);return {size:{width:1,height:1}};}});
 const pending=x.runtime.resolveResource(x.input());await waiting;
 x.writePointer({generation:5,current:null,launching:null});finish();await assert.rejects(pending,e=>e.code==='E_STALE_RESOURCE');assert.equal(x.held(),0);
 let decoded;const wait=new Promise(r=>decoded=r);x.writePointer({generation:4,current:null,launching:x.plan.artifactId});x.setDecode({getInfo:async()=>{decoded();await new Promise(r=>finish=r);return {size:{width:1,height:1}};}});
 const after=x.runtime.resolveResource(x.input());await wait;x.runtime.__onDestroy__();finish();await assert.rejects(after,e=>e.code==='E_DISPOSED');assert.equal(x.held(),0);
});
test('actual native resolver does not accept invalid font bytes or oversized decoded image',async t=>{
 const x=createFixture(t);x.setDecode({getInfo:async()=>({size:{width:16384,height:16384}})});
 await assert.rejects(x.runtime.resolveResource(x.input()),e=>e.code==='E_RESOURCE_REJECTED');
 const file=x.plan.files.find(f=>f.path==='resources/font.ttf');const value=Buffer.from('invalid!');fs.writeFileSync(path.join(x.root,x.plan.directory,file.path),value);file.sha256=sha(value);file.size=value.length;
 await assert.rejects(x.runtime.resolveResource(x.input(file.path,'font')),e=>e.code==='E_RESOURCE_REJECTED');assert.equal(x.registrations.length,0);
});
test('actual native resolver retains eight physical decode slots until their callbacks settle',async t=>{
 const x=createFixture(t);const callbacks=[];let entered;
 const allEntered=new Promise(r=>entered=r);
 x.setDecode({getInfo:()=>new Promise(resolve=>{callbacks.push(resolve);if(callbacks.length===8)entered();})});
 const work=Array.from({length:8},()=>x.runtime.resolveResource(x.input()));await allEntered;
 await assert.rejects(x.runtime.resolveResource(x.input()),e=>e.code==='E_BUSY');
 callbacks.forEach(resolve=>resolve({size:{width:1,height:1}}));await Promise.all(work);assert.equal(x.held(),0);
});
test('actual native resource methods reject another RN instance and invalidated capability calls',async t=>{
 const x=createFixture(t);x.Runtime.loadedInstance={};
 await assert.rejects(x.runtime.resolveResource(x.input()),e=>e.code==='E_OWNER');
 assert.equal(x.inspections(),0);x.runtime.__onDestroy__();
 await assert.rejects(x.runtime.getResourceCapabilities(),e=>e.code==='E_DISPOSED');
});
test('actual native font registration is bounded for the whole process',async t=>{
 const x=createFixture(t);x.Runtime.processFonts=new Set(Array.from({length:128},(_,i)=>'previous-font-'+i));
 await assert.rejects(x.runtime.resolveResource(x.input('resources/font.ttf','font')),e=>e.code==='E_BUSY');
 assert.equal(x.registrations.length,0);assert.equal(x.held(),0);
});
test('actual native prepare checks complete assets and compiled order before persisting a plan',async t=>{
 const x=createFixture(t);x.Runtime.pending=undefined;x.Runtime.loaded=false;x.Runtime.loadedInstance=undefined;
 await assert.rejects(x.runtime.prepare({...x.plan,scripts:[...x.plan.scripts].reverse()}),e=>e.code==='E_SECURITY');
 assert.equal(x.inspections(),0);
 fs.writeFileSync(path.join(x.root,x.plan.directory,'resources/sample.png'),'bad');
 await assert.rejects(x.runtime.prepare(x.plan),e=>e.code==='E_SECURITY');
 assert.equal(x.Runtime.pending,undefined);assert.equal(x.saved.size,0);assert.equal(x.held(),0);
});
test('actual native loader checks every signed asset before any bundle execution',async t=>{
 const x=createFixture(t);let executed=0;x.Runtime.started=false;x.Runtime.pending=x.plan;
 const instance={getTurboModule(name){return name==='FoundationBundleRuntime'?x.runtime:new class{async acquireModuleLock(){return 'x';}async releaseModuleLock(){}async readText(){return fs.readFileSync(x.pointer,'utf8');}async inspectFile(name){const b=fs.readFileSync(path.join(x.root,name));return {size:b.length,sha256:sha(b)};}target(name){return path.join(x.root,name);}};},async runJSBundle(){executed++;}};
 fs.unlinkSync(path.join(x.root,x.plan.directory,'resources/sample.png'));
 await assert.rejects(x.Runtime.loadFresh(instance));assert.equal(executed,0);assert.equal(x.Runtime.pending,undefined);
});
