// Actual ArkTS AppInfo. OHOS metadata/fs/clock APIs are host ports; no Harmony-device claim.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module'),{spawnSync,spawn}=require('node:child_process'),{once}=require('node:events');
const library=path.resolve(__dirname,'../../../packages/foundation-native-app-info/harmony/src/main/ets');
function load(file,names,ports={}){const source=stripTypeScriptTypes(fs.readFileSync(path.join(library,file),'utf8')).replace(/^import .*;\s*$/gm,'').replace(/^export /gm,'');return new Function(...Object.keys(ports),source+';return {'+names.join(',')+'};')(...Object.values(ports));}
class Base{constructor(ctx){this.ctx=ctx;}}
function flock(fd,unlock=false){const code='import fcntl,sys\ntry: fcntl.flock(3,fcntl.LOCK_UN if sys.argv[1]=="unlock" else fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(73)';const p=spawnSync('python3',['-c',code,unlock?'unlock':'lock'],{stdio:['ignore','pipe','pipe',fd],timeout:3000});if(p.status===73)throw {code:13900034};assert.equal(p.status,0,String(p.stderr));}
function harness(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'native-appinfo-')),events=[],live=new Map(),faults={};let bundleCalls=0;
 const nativeFs={OpenMode:{CREATE:fs.constants.O_CREAT,READ_WRITE:fs.constants.O_RDWR,WRITE_ONLY:fs.constants.O_WRONLY,READ_ONLY:fs.constants.O_RDONLY,NOFOLLOW:fs.constants.O_NOFOLLOW,DIR:fs.constants.O_DIRECTORY},accessSync:p=>fs.existsSync(p),mkdirSync:p=>fs.mkdirSync(p),lstatSync:p=>fs.lstatSync(p),
  openSync(p,flags){const fd=fs.openSync(p,flags,0o600);const f={fd,path:p,tryLock(){events.push('lock');flock(fd)},unlock(){events.push('unlock');flock(fd,true)}};live.set(fd,f);return f},
  closeSync(file){assert(live.has(file.fd));fs.closeSync(file.fd);live.delete(file.fd);events.push('close')},
  readTextSync(p){events.push('read');return fs.readFileSync(p,'utf8')},
  writeSync(fd,value){events.push('write');if(faults.shortWrite)return fs.writeSync(fd,value.slice(0,31));return fs.writeSync(fd,value)},
  fsyncSync(fd){if(faults.directorySync&&fs.fstatSync(fd).isDirectory())throw faults.directorySync;events.push('fsync');return fs.fsyncSync(fd)},
  renameSync(a,b){if(faults.rename)throw faults.rename;events.push('rename');fs.renameSync(a,b)},unlinkSync:p=>{events.push('unlink');fs.unlinkSync(p)},
 };
 const {FoundationAppInfo}=load('FoundationAppInfo.ets',['FoundationAppInfo'],{UITurboModule:Base,fs:nativeFs,util:{generateRandomUUID:()=>crypto.randomUUID()},bundleManager:{BundleFlag:{GET_BUNDLE_INFO_DEFAULT:0},getBundleInfoForSelf:async flag=>{assert.equal(flag,0);bundleCalls++;return {name:'org.foundation.info',versionName:'1.2.3',versionCode:42}}},deviceInfo:{osFullName:'HarmonyOS-host-port',sdkApiVersion:24},display:{getDefaultDisplaySync:()=>({width:1080,height:1920,densityPixels:3})},i18n:{System:{getSystemLanguage:()=> 'zh-Hans'},getTimeZone:()=>({getID:()=> 'Asia/Shanghai'})},systemDateTime:{TimeType:{STARTUP:0},getUptime:type=>{assert.equal(type,0);return Math.floor(performance.now())}}});
 const ctx={uiAbilityContext:{filesDir:directory}},info=new FoundationAppInfo(ctx),root=path.join(directory,'foundation-app-info');
 t.after(()=>{for(const fd of live.keys())fs.closeSync(fd);fs.rmSync(directory,{recursive:true,force:true})});
 return {FoundationAppInfo,ctx,info,root,directory,faults,events,live,bundleCalls:()=>bundleCalls};
}
test('actual getInfo preserves Harmony metadata values, logical screen and on-disk identity across instances',async t=>{
 const h=harness(t),first=await h.info.getInfo({protocolVersion:1});assert.match(first.installationId,/^[a-f0-9]{32}$/);
 assert.deepEqual(first,{schemaVersion:1,appId:'org.foundation.info',hostVersion:'1.2.3',buildId:'42',platform:'harmony',systemVersion:'HarmonyOS-host-port',apiVersion:'24',language:'zh-Hans',timeZone:'Asia/Shanghai',screen:{width:360,height:640,scale:3},installationId:first.installationId});
 const before=fs.statSync(path.join(h.root,'installation.id'));const again=await new h.FoundationAppInfo(h.ctx).getInfo({protocolVersion:1});assert.deepEqual(again,first);assert.equal(fs.statSync(path.join(h.root,'installation.id')).ino,before.ino);assert.equal(h.live.size,0);assert.equal(h.events.filter(e=>e==='rename').length,1);
});
test('actual protocol failure remains plain Error message and performs no metadata/filesystem work',async t=>{
 const h=harness(t);for(const input of [null,{}, {protocolVersion:2},{protocolVersion:true},{protocolVersion:'1'},{protocolVersion:1,extra:true}])await assert.rejects(h.info.getInfo(input),e=>e.message==='E_UNSUPPORTED'&&e.code===undefined);
 assert.equal(h.bundleCalls(),0);assert.deepEqual(fs.readdirSync(h.directory),[]);assert.equal(h.live.size,0);
});
test('actual short identity write and rename failure clean temporary bytes and release lock',async t=>{
 for(const fault of ['shortWrite','rename']){
  const h=harness(t);h.faults[fault]=fault==='shortWrite'?true:Error('Explicit rename failure');await assert.rejects(h.info.getInfo({protocolVersion:1}),e=>fault==='shortWrite'?e.message==='E_APP_INFO':e===h.faults.rename);
  assert.deepEqual(fs.readdirSync(h.root),['identity.lock']);assert.equal(h.events.filter(e=>e==='unlock').length,1);assert.equal(h.live.size,0);
 }
});
test('actual post-rename parent sync failure preserves already committed identity for the next caller',async t=>{
 const h=harness(t);h.faults.directorySync=Error('Explicit directory sync failure');await assert.rejects(h.info.getInfo({protocolVersion:1}),e=>e===h.faults.directorySync);const id=fs.readFileSync(path.join(h.root,'installation.id'),'utf8');assert.match(id,/^[a-f0-9]{32}$/);assert.equal(h.live.size,0);h.faults.directorySync=undefined;
 assert.equal((await h.info.getInfo({protocolVersion:1})).installationId,id);assert.equal(h.events.filter(e=>e==='rename').length,1);assert.deepEqual(fs.readdirSync(h.root).sort(),['identity.lock','installation.id']);
});
test('actual identity root and existing file symlinks fail without replacing their target bytes',async t=>{
 for(const mode of ['root','identity']){
  const h=harness(t),outside=path.join(h.directory,'outside');fs.mkdirSync(outside);const target=path.join(outside,'target');fs.writeFileSync(target,'a'.repeat(32));
  if(mode==='root')fs.symlinkSync(outside,h.root);else{fs.mkdirSync(h.root);fs.symlinkSync(target,path.join(h.root,'installation.id'))}
  await assert.rejects(h.info.getInfo({protocolVersion:1}),e=>e.message==='E_APP_INFO');assert.equal(fs.readFileSync(target,'utf8'),'a'.repeat(32));assert(!h.events.includes('write'));assert(!h.events.includes('rename'));assert.equal(h.live.size,0);
 }
});
test('actual provider waits a separate host-process identity lock before reading or returning persisted bytes',async t=>{
 const h=harness(t);fs.mkdirSync(h.root);const id='b'.repeat(32);fs.writeFileSync(path.join(h.root,'installation.id'),id);
 const child=spawn('python3',['-c','import fcntl,sys\nf=open(sys.argv[1],"a+");fcntl.flock(f,fcntl.LOCK_EX);print("held",flush=True);sys.stdin.read()',path.join(h.root,'identity.lock')],{stdio:['pipe','pipe','pipe']});t.after(()=>{if(child.exitCode===null)child.kill()});await once(child.stdout,'data');
 const pending=h.info.getInfo({protocolVersion:1});await new Promise(resolve=>setTimeout(resolve,50));assert(!h.events.includes('read'));assert(h.events.includes('lock'));child.stdin.end();const result=await pending;assert.equal(result.installationId,id);assert.equal(h.live.size,0);assert(!h.events.includes('write'));assert(!h.events.includes('rename'));
});
test('actual ETS factory and C++ descriptor expose only the canonical getInfo method',()=>{
 class Capture extends Base{}const {FoundationAppInfoPackage}=load('FoundationAppInfoPackage.ets',['FoundationAppInfoPackage'],{RNOHPackage:Base,FoundationAppInfo:Capture});const ctx={native:true};const map=new FoundationAppInfoPackage({}).getUITurboModuleFactoryByNameMap();assert.deepEqual([...map.keys()],['FoundationAppInfo']);assert.equal(map.get('FoundationAppInfo')(ctx).ctx,ctx);
 const header=fs.readFileSync(path.resolve(library,'../cpp/FoundationAppInfoPackage.h'),'utf8');assert.deepEqual([...header.matchAll(/ARK_ASYNC_METHOD_METADATA\((\w+),(\d+)\)/g)].map(x=>[x[1],Number(x[2])]),[['getInfo',1]]);
});
