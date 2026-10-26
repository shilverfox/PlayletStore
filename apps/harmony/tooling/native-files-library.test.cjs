// Actual ArkTS provider, real host filesystem and explicit OHOS/RNOH ports.
// Kernel flock tests below use real separate Python processes, not Harmony devices.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module'),{spawnSync}=require('node:child_process');
const library=path.resolve(__dirname,'../../../packages/foundation-native-files/harmony/src/main/ets');
function load(name,names,ports={}){const source=stripTypeScriptTypes(fs.readFileSync(path.join(library,name),'utf8')).replace(/^import .*;\s*$/gm,'').replace(/^export /gm,'');return new Function(...Object.keys(ports),source+';return {'+names.join(',')+'};')(...Object.values(ports));}
const {allowDebugCleanup}=load('FilesBuildPolicy.ets',['allowDebugCleanup']);
const {FoundationFileError:FoundationError}=load('FoundationFileError.ets',['FoundationFileError']);
class Base{constructor(ctx){this.ctx=ctx;}}
function kernelFlock(fd,unlock=false){const code='import fcntl,sys\ntry: fcntl.flock(3,fcntl.LOCK_UN if sys.argv[1]=="unlock" else fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(73)';const result=spawnSync('python3',['-c',code,unlock?'unlock':'lock'],{stdio:['ignore','pipe','pipe',fd],timeout:3000});if(result.status===73)throw Object.assign(Error('Host kernel contention'),{code:13900034});assert.equal(result.status,0,String(result.stderr));}
function harness(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'native-files-'));const faults={};const opened=new Set(),events=[];
 const nativeFs={OpenMode:{CREATE:fs.constants.O_CREAT,READ_ONLY:fs.constants.O_RDONLY,WRITE_ONLY:fs.constants.O_WRONLY,READ_WRITE:fs.constants.O_RDWR,NOFOLLOW:fs.constants.O_NOFOLLOW,DIR:fs.constants.O_DIRECTORY},
  lstatSync(p){try{return fs.lstatSync(p)}catch(e){if(e.code==='ENOENT')throw Object.assign(Error('OHOS missing-file port'),{code:13900002});throw e}},
  mkdirSync:p=>fs.mkdirSync(p),listFileSync:p=>fs.readdirSync(p),rmdirSync:p=>fs.rmdirSync(p),unlinkSync:p=>fs.unlinkSync(p),
  openSync(p,flags){const fd=fs.openSync(p,flags,0o600);opened.add(fd);return {fd,tryLock(){kernelFlock(fd)},unlock(){kernelFlock(fd,true)}}},
  closeSync(file){const fd=typeof file==='number'?file:file.fd;assert(opened.has(fd));fs.closeSync(fd);opened.delete(fd)},
  readSync(fd,bytes){return fs.readSync(fd,new Uint8Array(bytes),0,Math.min(bytes.byteLength,faults.readChunk??bytes.byteLength),null)},
  writeSync(fd,bytes){if(faults.zeroWrite)return 0;return fs.writeSync(fd,new Uint8Array(bytes).subarray(0,faults.writeChunk??bytes.byteLength))},
  fsyncSync(fd){events.push('fsync');return fs.fsyncSync(fd)},
  renameSync(from,to){if(faults.rename)throw Error('Injected rename failure');events.push('rename');return fs.renameSync(from,to)},
 };
 const nativeCrypto={createMd(){const hash=crypto.createHash('sha256');return {async update({data}){hash.update(data)},digestSync(){return {data:new Uint8Array(hash.digest())}}}}};
 const util={generateRandomUUID:()=>crypto.randomUUID(),Base64Helper:class{encodeToStringSync(b){return Buffer.from(b).toString('base64')}decodeSync(s){return new Uint8Array(Buffer.from(s,'base64'))}},TextEncoder:class{encodeInto(s){return new TextEncoder().encode(s)}},TextDecoder:class{constructor(encoding,options){this.decoder=new TextDecoder(encoding,options)}decodeWithStream(b){return this.decoder.decode(b)}}};
 const {FoundationFiles}=load('FoundationFiles.ets',['FoundationFiles'],{UITurboModule:Base,fs:nativeFs,util,crypto:nativeCrypto,statvfs:{getFreeSize:p=>{const s=fs.statfsSync(p);return s.bavail*s.bsize}},FoundationError,allowDebugCleanup});
 const ctx={uiAbilityContext:{filesDir:directory}};
 t.after(()=>{for(const fd of opened)fs.closeSync(fd);fs.rmSync(directory,{recursive:true,force:true})});
 return {FoundationFiles,ctx,files:new FoundationFiles(ctx),directory,faults,events,opened};
}
test('actual trusted Files policy and package snapshots reject production/default debug cleanup',async t=>{
 for(const production of [true,false])for(const debug of [true,false])for(const internal of [true,false])assert.equal(allowDebugCleanup({production,debug,internal}),!production&&debug&&internal);
 class Capture{constructor(ctx,policy){this.policy=policy}}
 const {FoundationFilesPackage}=load('FoundationFilesPackage.ets',['FoundationFilesPackage'],{RNOHPackage:Base,FoundationFiles:Capture});
 const policy={production:true,debug:true,internal:true};const pkg=new FoundationFilesPackage({},policy);policy.production=false;const map=pkg.getUITurboModuleFactoryByNameMap();assert.deepEqual([...map.keys()],['FoundationFiles']);assert.deepEqual(map.get('FoundationFiles')({}).policy,{production:true,debug:true,internal:true});
 assert.deepEqual(new FoundationFilesPackage({}).getUITurboModuleFactoryByNameMap().get('FoundationFiles')({}).policy,{production:true,debug:false,internal:false});
 const h=harness(t);for(const configured of [undefined,{production:true,debug:true,internal:true},{production:false,debug:false,internal:true}])await assert.rejects(new h.FoundationFiles(h.ctx,configured).clearDebugNamespace('debug/a/b'),{code:'E_NOT_INTERNAL'});assert.deepEqual(fs.readdirSync(h.directory),[]);
});
test('actual small-file, text, inspection, partial IO, list and file URL behavior',async t=>{
 const h=harness(t),f=h.files;h.faults.writeChunk=2;h.faults.readChunk=3;
 const bytes=Buffer.from('hello 中文');await f.writeBase64('staging/data.bin',bytes.toString('base64'));assert.equal(await f.readBase64('staging/data.bin'),bytes.toString('base64'));assert.equal(await f.readText('staging/data.bin'),bytes.toString());
 assert.deepEqual(await f.inspectFile('staging/data.bin'),{size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});assert.deepEqual(await f.listChildren('staging'),[{name:'data.bin',isDirectory:false}]);assert.deepEqual(await f.list('staging'),[{path:'staging/data.bin',size:bytes.length}]);assert.equal(await f.fileUrl('staging/data.bin'),'file://'+f.target('staging/data.bin').split('/').map(encodeURIComponent).join('/'));assert((await f.freeBytes())>0);
 assert.equal(await f.readText('staging/missing'),null);await assert.rejects(f.writeBase64('staging/data.bin','eA=='),{code:'E_FILE'});
 for(const b64 of ['not base64','YQ=','A'.repeat(1398108)])await assert.rejects(f.writeBase64('staging/bad.bin',b64),{code:'E_FILE'});
 h.faults.writeChunk=undefined;h.faults.readChunk=undefined;const boundary=Buffer.alloc(1048576,3);await f.writeBase64('staging/boundary.bin',boundary.toString('base64'));assert.equal(Buffer.from(await f.readBase64('staging/boundary.bin'),'base64').length,boundary.length);
 h.faults.zeroWrite=true;await assert.rejects(f.writeBase64('staging/failed.bin','YQ=='),{code:'E_FILE'});assert(!fs.existsSync(f.target('staging/failed.bin')));assert.equal(h.opened.size,0);
});
test('actual path, symlink root/ancestors and directory-operation restrictions remain',async t=>{
 const h=harness(t),f=h.files;
 for(const relative of ['../escape','/absolute','staging/../escape','staging//bad','staging/space bad'])assert.throws(()=>f.target(relative),{code:'E_FILE'});
 await f.mkdir('staging/one');await assert.rejects(f.mkdir('staging/one'),{code:'E_FILE'});await assert.rejects(f.mkdir('installed/no'),{code:'E_FILE'});
 const outside=path.join(h.directory,'outside');fs.mkdirSync(outside);fs.symlinkSync(outside,f.target('staging/link'));assert.throws(()=>f.target('staging/link/escape'),{code:'E_FILE'});await assert.rejects(f.removeTree('staging/one/../link'),{code:'E_FILE'});
 await f.writeBase64('staging/plain','eA==');assert.throws(()=>f.target('staging/plain/nested'),{code:'E_FILE'});await assert.rejects(f.remove('staging/one'),{code:'E_FILE'});
 const other=fs.mkdtempSync(path.join(os.tmpdir(),'native-files-root-link-'));t.after(()=>fs.rmSync(other,{recursive:true,force:true}));fs.symlinkSync(outside,path.join(other,'foundation'));const symlinked=new h.FoundationFiles({uiAbilityContext:{filesDir:other}});assert.throws(()=>symlinked.root(),{code:'E_FILE'});
});
test('actual metadata temp cleanup, installer moves and immutable destination checks',async t=>{
 const h=harness(t),f=h.files;await f.writeTextAtomic('pointers/release/a.json','old');h.faults.rename=true;
 await assert.rejects(f.writeTextAtomic('pointers/release/a.json','new'));assert.equal(await f.readText('pointers/release/a.json'),'old');assert.deepEqual(fs.readdirSync(path.dirname(f.target('pointers/release/a.json'))),['a.json']);h.faults.rename=false;
 await f.writeTextAtomic('pointers/release/a.json','new');assert.equal(await f.readText('pointers/release/a.json'),'new');await assert.rejects(f.writeTextAtomic('unrelated/no.json','bad'),{code:'E_FILE'});
 await f.mkdir('staging/install');await f.writeBase64('staging/install/value','eA==');await f.moveDirectory('staging/install','installed/release/version');assert.equal(await f.readText('installed/release/version/value'),'x');await f.moveDirectory('installed/release/version','quarantine/version');await f.moveDirectory('quarantine/version','installed/release/version');
 await f.mkdir('staging/other');await assert.rejects(f.moveDirectory('staging/other','installed/release/version'),{code:'E_FILE'});await assert.rejects(f.moveDirectory('installed/release/version','installed/release/another'),{code:'E_FILE'});
 await f.writeTextAtomic('journals/one.json','{}');await f.removeTree('journals/one.json');assert.equal(await f.readText('journals/one.json'),null);await f.removeTree('staging/other');assert(!fs.existsSync(f.target('staging/other')));await assert.rejects(f.removeTree('installed/release/version'),{code:'E_FILE'});assert(h.events.includes('fsync'));assert.equal(h.opened.size,0);
});
test('actual internal cleanup affects only the requested debug namespace with native policy',async t=>{
 const h=harness(t),f=new h.FoundationFiles(h.ctx,{production:false,debug:true,internal:true});
 for(const handle of ['installed/debug/a/b/value','pointers/debug/a/b/value','installed/debug/a/other/value','installed/release/retained/value'])await f.writeBase64(handle,'eA==');
 await f.clearDebugNamespace('debug/a/b');for(const prefix of ['installed','pointers'])assert(!fs.existsSync(f.target(prefix+'/debug/a/b')));assert.equal(await f.readText('installed/debug/a/other/value'),'x');assert.equal(await f.readText('installed/release/retained/value'),'x');await assert.rejects(f.clearDebugNamespace('release/a'),{code:'E_INVALID_REQUEST'});
});
test('actual provider locks contend with a separate host process and release on destroy',async t=>{
 const h=harness(t),a=h.files,b=new h.FoundationFiles(h.ctx);const token=await a.acquireModuleLock('cross-process',0);
 const probe=()=>spawnSync('python3',['-c','import fcntl,sys\nf=open(sys.argv[1],"a+")\ntry: fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(73)',path.join(h.directory,'foundation-locks/cross-process')],{encoding:'utf8',timeout:3000}).status;
 assert.equal(probe(),73);await assert.rejects(b.acquireModuleLock('cross-process',0),{code:'E_TIMEOUT'});await assert.rejects(b.releaseModuleLock(token),{code:'E_OWNER'});assert.equal(h.opened.size,1);
 await a.releaseModuleLock(token);assert.equal(probe(),0);const second=await b.acquireModuleLock('cross-process',0);assert.equal(probe(),73);b.__onDestroy__();assert.equal(probe(),0);await assert.rejects(b.releaseModuleLock(second),{code:'E_OWNER'});assert.equal(h.opened.size,0);
});
test('published RN descriptor has exactly the 17 legacy method arities, excluding native path helpers',()=>{
 const actual=[...fs.readFileSync(path.resolve(library,'../cpp/FoundationFilesPackage.h'),'utf8').matchAll(/ARK_ASYNC_METHOD_METADATA\((\w+),(\d+)\)/g)].map(x=>[x[1],Number(x[2])]);
 const expected={clearDebugNamespace:1,listChildren:1,acquireModuleLock:2,releaseModuleLock:1,writeBase64:2,readBase64:1,remove:1,commit:2,list:1,freeBytes:0,mkdir:1,removeTree:1,moveDirectory:2,readText:1,writeTextAtomic:2,fileUrl:1,inspectFile:1};
 assert.deepEqual(Object.fromEntries(actual),expected);assert.equal(actual.length,17);
});
test('actual HTTP host adapter uses canonical Files target rules and keeps staging/snapshot boundaries',t=>{
 const h=harness(t);const httpRoot=path.resolve(__dirname,'../../../packages/foundation-native-http/harmony/src/main/ets');
 const errorSource=stripTypeScriptTypes(fs.readFileSync(path.join(httpRoot,'FoundationHttpError.ets'),'utf8')).replace(/^export /gm,'');const HttpError=new Function(errorSource+';return FoundationHttpError;')();
 const hostSource=stripTypeScriptTypes(fs.readFileSync(path.resolve(__dirname,'../harmony/entry/src/main/ets/foundation/FoundationHttpHostAdapter.ets'),'utf8')).replace(/^import .*;\s*$/gm,'').replace(/^export /gm,'');
 const Adapter=new Function('FoundationFiles','FoundationHttpError',hostSource+';return FoundationHttpHostAdapter;')(h.FoundationFiles,HttpError);const adapter=new Adapter(h.ctx);
 assert.equal(adapter.uploadSnapshotRoot(),path.join(h.directory,'foundation-upload'));assert.equal(adapter.target('staging/download.bin',true),h.files.target('staging/download.bin'));
 for(const name of ['installed/release/artifact','../outside','staging/../outside'])assert.throws(()=>adapter.target(name),{code:'E_FILE'});
 const linked=path.join(h.directory,'outside');fs.mkdirSync(linked);fs.symlinkSync(linked,h.files.target('staging/link'));assert.throws(()=>adapter.target('staging/link/outside'),{code:'E_FILE'});
 const before=h.events.length;adapter.syncParent(h.files.target('staging/download.bin'));assert.equal(h.events.length,before+1);assert.equal(h.opened.size,0);
});
