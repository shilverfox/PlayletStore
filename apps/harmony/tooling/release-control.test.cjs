// API23 OH util ignoreBOM:true removes the marker; Node uses the opposite option.
// ACTUAL ArkTS classes with explicit host OS/HUKS/RNOH ports. No SDK/device or HTTP listener.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const {spawnSync}=require('node:child_process');
function flock(fd,unlock=false){const code='import fcntl,sys\ntry: fcntl.flock(3, fcntl.LOCK_UN if sys.argv[1]=="unlock" else fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(73)';const r=spawnSync('python3',['-c',code,unlock?'unlock':'lock'],{stdio:['ignore','pipe','pipe',fd],timeout:3000});if(r.status===73)throw {code:13900034};if(r.status!==0)throw Error('host fcntl failed: '+r.stderr);}
const app=path.resolve(__dirname,'..'),native=path.join(app,'harmony/entry/src/main/ets/foundation');
function load(file,names,bindings={}){const source=fs.readFileSync(file,'utf8').replace(/^import[^;]+;\s*/gm,'').replace(/^export\s+\{[^;]+;\s*/gm,'').replace(/\bexport\s+default\s+/g,'').replace(/\bexport\s+/g,'');return Function(...Object.keys(bindings),stripTypeScriptTypes(source,{mode:'transform'})+'\nreturn {'+names.join(',')+'};')(...Object.values(bindings));}
function ets(name,names,bindings){
 if(['FoundationSecurity','HuksCredentialStore','HuksStateSeal'].includes(name)){
  const file=path.resolve(app,'../../packages/foundation-native-security/harmony/src/main/ets',name+'.ets');
  return load(file,names,{...bindings,defaultSecurityErrorFactory:(code,message)=>new bindings.FoundationError(code,message)});
 }
 if(name==='FoundationFiles'){
  const library=path.resolve(app,'../../packages/foundation-native-files/harmony/src/main/ets');
  const policy=load(path.join(library,'FilesBuildPolicy.ets'),['allowDebugCleanup']);
  return load(path.join(library,name+'.ets'),names,{...bindings,...policy});
 }
 return load(path.join(native,name+'.ets'),names,bindings);
}
const plan=ets('HarmonyReleasePlan',['releaseCanonical','releasePath','validateReleaseLayout','HARMONY_RELEASE_EXECUTION_READY','selectReleaseCombo','validateReleaseTicket']);
const util={generateRandomUUID:()=>crypto.randomUUID(),TextEncoder:class{encodeInto(s){return new TextEncoder().encode(s);}},TextDecoder:class{constructor(e,o){this.decoder=new TextDecoder(e,{...o,ignoreBOM:!o?.ignoreBOM});}decodeWithStream(b){return this.decoder.decode(b);}decodeToString(b){return this.decoder.decode(b);}},Base64Helper:class{encodeToStringSync(b){return Buffer.from(b).toString('base64');}decodeSync(s){return new Uint8Array(Buffer.from(s,'base64'));}}};
class UITurboModule{constructor(ctx){this.ctx=ctx;}}
class FoundationError extends Error{constructor(code,message){super(message);this.code=code;}}
const window={WindowStageEventType:{SHOWN:1,ACTIVE:2,INACTIVE:3,HIDDEN:4}};
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function lifecycle(){return load(path.resolve(app,'../../packages/foundation-native-lifecycle/harmony/src/main/ets/FoundationLifecycle.ets'),['HostLifecycle'],{util,window,UITurboModule}).HostLifecycle;}
function ownerContext(name='EntryAbility'){return {abilityInfo:{name,bundleName:'com.playlet.foundation.harmony'},resourceManager:{}};}
function foreground(L,context,page={}){const stage={};L.registerStage(context,stage);L.ability(context,true);L.attachPage(context,page);L.stageEvent(context,stage,window.WindowStageEventType.ACTIVE);return {stage,page,lease:L.capture(context,page)};}
function realms(L){return ets('HarmonyReleaseRealm',['HarmonyReleaseRealm','HarmonyReleasePageOwner'],{util,HostLifecycle:L,systemDateTime:{TimeType:{STARTUP:1},getUptime:()=>1000},ResourceJSBundleProvider:class{constructor(manager,url){this.url=url;}}});}
function instance(id,events,boot={bootId:'boot',recoveryRequired:false}){return {id,getTurboModule:()=>({getState:async()=>boot}),runJSBundle:async()=>events.push('run:'+id),getSurfaceHandleByAppKey:()=>undefined};}
function platform(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'h19a-native-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const keys=new Map(),sessions=new Map(),calls=[],faults={},fdPaths=new Map();let session=0;
 const event=(name,...args)=>{calls.push({name,args});if(faults[name])throw (faults[name] instanceof Error?faults[name]:Object.assign(Error('controlled native failure'),{code:faults[name]}));};
 const tags={HUKS_TAG_ALGORITHM:1,HUKS_TAG_KEY_SIZE:2,HUKS_TAG_PURPOSE:3,HUKS_TAG_DIGEST:4,HUKS_TAG_KEY_STORAGE_FLAG:5,HUKS_TAG_BLOCK_MODE:6,HUKS_TAG_PADDING:7,HUKS_TAG_NONCE:8,HUKS_TAG_ASSOCIATED_DATA:9,HUKS_TAG_AE_TAG:10};
 const huks={HuksTag:tags,HuksKeyAlg:{HUKS_ALG_HMAC:1,HUKS_ALG_AES:2},HuksKeySize:{HUKS_AES_KEY_SIZE_256:256},HuksKeyPurpose:{HUKS_KEY_PURPOSE_MAC:4,HUKS_KEY_PURPOSE_ENCRYPT:1,HUKS_KEY_PURPOSE_DECRYPT:2},HuksKeyDigest:{HUKS_DIGEST_SHA256:1},HuksKeyStorageType:{HUKS_STORAGE_PERSISTENT:1},HuksCipherMode:{HUKS_MODE_GCM:1},HuksKeyPadding:{HUKS_PADDING_NONE:0},
  async hasKeyItem(alias){event('hasKeyItem',alias);return keys.has(alias);},async generateKeyItem(alias){event('generateKeyItem',alias);keys.set(alias,crypto.randomBytes(32));},async deleteKeyItem(alias){event('deleteKeyItem',alias);keys.delete(alias);},
  async initSession(alias,options){event('initSession',alias);if(!keys.has(alias))throw Error('missing key');const handle=++session;sessions.set(handle,{alias,properties:options.properties,parts:[]});return {handle};},
  async updateSession(handle,options){event('updateSession');sessions.get(handle).parts.push(Buffer.from(options.inData));},
  async finishSession(handle,options){event('finishSession');const s=sessions.get(handle);sessions.delete(handle);const bytes=Buffer.concat([...s.parts,Buffer.from(options.inData??[])]),get=k=>s.properties.find(x=>x.tag===tags[k])?.value;let output;
   if(get('HUKS_TAG_ALGORITHM')===1)output=crypto.createHmac('sha256',keys.get(s.alias)).update(bytes).digest();
   else {const decrypt=get('HUKS_TAG_PURPOSE')===2,op=decrypt?crypto.createDecipheriv('aes-256-gcm',keys.get(s.alias),get('HUKS_TAG_NONCE')):crypto.createCipheriv('aes-256-gcm',keys.get(s.alias),get('HUKS_TAG_NONCE'));op.setAAD(Buffer.from(get('HUKS_TAG_ASSOCIATED_DATA')));if(decrypt)op.setAuthTag(Buffer.from(get('HUKS_TAG_AE_TAG')));output=Buffer.concat([op.update(bytes),op.final(),...(decrypt?[]:[op.getAuthTag()])]);}
   return {outData:new Uint8Array(output)};
  },async abortSession(handle){event('abortSession');sessions.delete(handle);}
 };
 const nativeFs={OpenMode:{READ_ONLY:fs.constants.O_RDONLY,WRITE_ONLY:fs.constants.O_WRONLY,READ_WRITE:fs.constants.O_RDWR,CREATE:fs.constants.O_CREAT,NOFOLLOW:fs.constants.O_NOFOLLOW,DIR:fs.constants.O_DIRECTORY},
 lstatSync(p){try{return fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')throw {code:13900002};throw e;}},mkdirSync(p){event('mkdir',p);return fs.mkdirSync(p);},
 openSync(p,flags){event('open',p);const fd=fs.openSync(p,flags,0o600);fdPaths.set(fd,p);return {fd,tryLock(){event('lock',p);flock(fd);},unlock(){event('unlock',p);flock(fd,true);}};},
 closeSync(file){const fd=typeof file==='number'?file:file.fd;fdPaths.delete(fd);fs.closeSync(fd);},readSync(fd,b){event('read',fdPaths.get(fd));return fs.readSync(fd,Buffer.from(b),0,Math.min(b.byteLength,faults.maxRead??b.byteLength),null);},
 writeSync(fd,b){const p=fdPaths.get(fd);event('write',p);if(faults.writePath&&p.includes(faults.writePath))throw Error('controlled write failure');if(faults.zeroWrite)return 0;return fs.writeSync(fd,Buffer.from(b).subarray(0,faults.maxWrite??b.byteLength));},fsyncSync(fd){event('fsync',fdPaths.get(fd));fs.fsyncSync(fd);},
 renameSync(a,b){event('rename',b);if(faults.renamePath&&b.includes(faults.renamePath))throw Error('controlled rename failure');fs.renameSync(a,b);},unlinkSync(p){event('unlink',p);fs.unlinkSync(p);},readTextSync:p=>fs.readFileSync(p,'utf8'),listFileSync:p=>fs.readdirSync(p)};
 const nativeCrypto={createMd(){const hash=crypto.createHash('sha256');return {updateSync:({data})=>hash.update(data),digestSync:()=>({data:new Uint8Array(hash.digest())})};},createRandom(){return {generateRandom:async size=>({data:new Uint8Array(crypto.randomBytes(size))})};}};
 const bindings={fs:nativeFs,huks,crypto:nativeCrypto,util,systemDateTime:{TimeType:{STARTUP:1},getUptime:()=>Math.floor(performance.now())},releaseCanonical:plan.releaseCanonical,FoundationError,UITurboModule};
 const Store=ets('HarmonyReleaseAuthorityStore',['HarmonyReleaseAuthorityStore'],bindings).HarmonyReleaseAuthorityStore;
 const scope='a'.repeat(64),installation='b'.repeat(32),bundle='com.playlet.foundation.harmony';
 return {directory,keys,calls,faults,bindings,Store,store:new Store(directory,bundle,scope,installation),scope,installation,bundle,records:()=>fs.existsSync(directory+'/foundation-h19-authority')?fs.readdirSync(directory+'/foundation-h19-authority').filter(n=>n.endsWith('.json')).map(n=>directory+'/foundation-h19-authority/'+n):[]};
}
function value(revision=1){return {revision,payloadDigest:String(revision).repeat(64),lastWall:10000+revision,signed:{example:'signed-'+revision}};}
function policyFixture(t){const p=platform(t),pair=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}),pub=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');const config=JSON.parse(fs.readFileSync(path.join(app,'release/release-control-config.json')));config.enabled=true;config.publicKeys={key:pub};config.scope={...config.scope,environment:'development'};
 const runtime='harmony:sha256:'+'c'.repeat(64),clock={wallValue:10000,elapsedValue:1000,wall(){return this.wallValue;},elapsed(){return this.elapsedValue;}};
 const nativeCrypto={sha256:async s=>crypto.createHash('sha256').update(s).digest('hex'),verify:async x=>crypto.verify('sha256',Buffer.from(x.payload),{key:Buffer.from(x.publicKey,'base64'),format:'der',type:'spki'},Buffer.from(x.signature,'base64'))};
 const Admission=ets('HarmonyReleaseAdmission',['HarmonyReleaseAdmission'],{HarmonyReleaseAuthorityStore:p.Store,releaseCanonical:plan.releaseCanonical}).HarmonyReleaseAdmission;
 const admission=new Admission(config,runtime,p.store,nativeCrypto,clock);
 function signed(revision=1,disabled=[],mutate){const payload={schemaVersion:1,...config.scope,runtimeId:runtime,declarationSha256:crypto.createHash('sha256').update(plan.releaseCanonical(config.declaration)).digest('hex'),revision,issuedAt:9000,expiresAt:20000,config:{features:{},disabledModules:disabled,disableMode:'new-entry-and-next-restart'}};mutate?.(payload);return {payload,signature:{algorithm:'ecdsa-p256-sha256',keyId:'key',value:crypto.sign('sha256',Buffer.from(plan.releaseCanonical(payload)),pair.privateKey).toString('base64')}};}
 return {...p,Admission,admission,config,runtime,clock,nativeCrypto,signed};}
test('native owner admission binds exact context, stage and page; SHOWN alone is not ACTIVE',()=>{
 const L=lifecycle(),a=ownerContext(),b=ownerContext(),pa={},pb={},sa={},sb={};L.registerStage(a,sa);L.ability(a,true);L.attachPage(a,pa);L.stageEvent(a,sa,1);assert.throws(()=>L.capture(a,pa),/BACKGROUND/);L.stageEvent(a,sa,2);const lease=L.capture(a,pa);L.assert(lease);
 L.registerStage(b,sb);L.ability(b,true);L.attachPage(b,pb);L.stageEvent(b,sb,2);L.ability(a,false);assert.throws(()=>L.assert(lease),/BACKGROUND/);L.assert(L.capture(b,pb));assert.throws(()=>L.capture({...b},pb),/BACKGROUND/);
 const later={};L.registerStage(b,later);L.stageEvent(b,sb,2);L.unregisterStage(b,sb);assert.throws(()=>L.capture(b,pb),/BACKGROUND/);L.stageEvent(b,later,2);L.assert(L.capture(b,pb));
});
test('actual Ability native callbacks revoke before super background; old stage unsubscribe cannot authorize new stage',()=>{
 const L=lifecycle(),ctx=ownerContext(),events=[],page={};class RNAbility{constructor(){this.context=ctx;}onWindowStageCreate(){}onWindowStageWillDestroy(){}onForeground(){}onBackground(){events.push('super');assert.throws(()=>L.capture(ctx,page),/BACKGROUND/);}}
 const Ability=load(path.join(native,'../entryability/FoundationBaseAbility.ets'),['FoundationBaseAbility'],{RNAbility,HostLifecycle:L,ScanSession:{finish:()=>events.push('scan')}}).FoundationBaseAbility;
 const stage=()=>({listeners:new Set(),on(n,fn){this.listeners.add(fn);},off(n,fn){this.listeners.delete(fn);},emit(event){for(const fn of this.listeners)fn(event);}}),a=stage(),b=stage(),ability=new Ability();
 ability.onWindowStageCreate(a);ability.onForeground();L.attachPage(ctx,page);a.emit(2);L.assert(L.capture(ctx,page));ability.onBackground();assert.deepEqual(events,['scan','super']);
 ability.onWindowStageCreate(b);assert.equal(a.listeners.size,0);a.emit(2);ability.onForeground();assert.throws(()=>L.capture(ctx,page),/BACKGROUND/);b.emit(2);L.assert(L.capture(ctx,page));ability.onWindowStageWillDestroy();assert.equal(b.listeners.size,0);assert.throws(()=>L.capture(ctx,page),/BACKGROUND/);
});
test('page owner waits old late create and exact destroy before a fresh foreground Realm',async()=>{
 const L=lifecycle(),{HarmonyReleasePageOwner}=realms(L),ctx=ownerContext(),stage={};L.registerStage(ctx,stage);L.ability(ctx,true);L.stageEvent(ctx,stage,2);
 const events=[],first=deferred(),drained=deferred(),old=instance(7,events),next=instance(7,events);let creates=0;const destroyed=[],published=[];
 const context={uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async i=>{destroyed.push(i);events.push('destroy-enter');if(i===old)await drained.promise;events.push('destroy-exit');}};
 const owner=new HarmonyReleasePageOwner(context,()=>++creates===1?first.promise:Promise.resolve(next),(i,epoch)=>published.push({i,epoch}),e=>{throw e;});owner.attach();await Promise.resolve();await Promise.resolve();assert.equal(creates,1);
 L.ability(ctx,false);L.ability(ctx,true);L.stageEvent(ctx,stage,2);first.resolve(old);await new Promise(resolve=>setImmediate(resolve));assert.equal(creates,1);assert.deepEqual(destroyed,[old]);assert(!events.includes('run:7'));
 drained.resolve();await owner.settle();assert.equal(creates,2);assert.equal(published.filter(x=>x.i===next).length,1);assert.equal(published.filter(x=>x.i===old).length,0);assert.equal(events.filter(x=>x==='run:7').length,1);await owner.detach();assert.deepEqual(destroyed,[old,next]);
});
test('page disappear/appear cannot revive an old pending Boot await or overwrite new presentation',async()=>{
 const L=lifecycle(),{HarmonyReleasePageOwner}=realms(L),ctx=ownerContext();foreground(L,ctx);const gate=deferred(),events=[],old=instance(1,events),next=instance(2,events);old.getTurboModule=()=>({getState:()=>gate.promise});let count=0;const destroyed=[],published=[];
 const owner=new HarmonyReleasePageOwner({uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async i=>destroyed.push(i)},async()=>++count===1?old:next,(i,e)=>published.push({i,e}),e=>{throw e;});
 owner.attach();await new Promise(resolve=>setImmediate(resolve));const close=owner.detach();owner.attach();gate.resolve({bootId:'boot',recoveryRequired:false});await close;await owner.settle();assert.equal(count,2);assert(!events.includes('run:1'));assert(events.includes('run:2'));assert.deepEqual(destroyed,[old]);assert.equal(published.filter(x=>x.i===old).length,0);await owner.detach();
});
test('actual Realm revokes immediately while registered physical drain remains pending; foreground cannot create before drain',async()=>{
 const L=lifecycle(),R=realms(L),ctx=ownerContext(),f=foreground(L,ctx),events=[],physical=deferred(),old=instance(1,events),next=instance(2,events);let count=0;const destroyed=[];
 const owner=new R.HarmonyReleasePageOwner({uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async i=>destroyed.push(i)},async()=>++count===1?old:next,()=>{},e=>{throw e;});owner.attach();await owner.settle();R.HarmonyReleaseRealm.drainOnRetire(old,()=>physical.promise);
 L.stageEvent(ctx,f.stage,3);assert.throws(()=>R.HarmonyReleaseRealm.record(old),/STALE|BACKGROUND/);L.stageEvent(ctx,f.stage,2);await new Promise(resolve=>setImmediate(resolve));assert.equal(count,1);assert.equal(destroyed.length,0);physical.resolve();await owner.settle();assert.equal(count,2);assert.deepEqual(destroyed,[old]);await owner.detach();
});
test('destroy failure leaves native singleton closed and never creates a new owner',async()=>{
 const L=lifecycle(),R=realms(L),ctx=ownerContext(),f=foreground(L,ctx),events=[],errors=[];let count=0;
 const owner=new R.HarmonyReleasePageOwner({uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async()=>{throw Error('destroy-failed');}},async()=>{count++;return instance(count,events);},()=>{},e=>errors.push(e));owner.attach();await owner.settle();L.stageEvent(ctx,f.stage,3);L.stageEvent(ctx,f.stage,2);await owner.settle();assert.equal(count,1);assert.equal(errors.length,1);assert.match(errors[0].message,/destroy/);await owner.detach();
});
test('native private store actual MAC/FS roundtrip, monotonic revision, equivocation, missing used records and missing key fail closed',async t=>{
 const p=platform(t);assert.equal(await p.store.load(),null);await p.store.publish(value());const loaded=await p.store.load();assert.deepEqual(loaded,value());await p.store.publish(value(2));await assert.rejects(p.store.publish(value(1)),/REGRESSION/);await assert.rejects(p.store.publish({...value(2),payloadDigest:'f'.repeat(64)}),/REGRESSION/);
 const files=p.records(),cache=files.find(f=>f.endsWith('cache.json')),saved=fs.readFileSync(cache);fs.unlinkSync(cache);await assert.rejects(p.store.load(),/INCOMPLETE/);fs.writeFileSync(cache,saved);p.keys.clear();const before=p.calls.filter(x=>x.name==='generateKeyItem').length;await assert.rejects(p.store.publish(value(3)),/INCOMPLETE/);assert.equal(p.calls.filter(x=>x.name==='generateKeyItem').length,before);
});
for(const code of [401,801,12000011,12000012,Error('arbitrary')])test('native floor query rejection never creates a replacement key or root: '+String(code),async t=>{
 const p=platform(t);p.faults.hasKeyItem=code;await assert.rejects(p.store.publish(value()));assert.equal(p.keys.size,0);assert.deepEqual(fs.readdirSync(p.directory),[]);assert(p.calls.every(c=>c.name==='hasKeyItem'));
});
for(const phase of ['writePath','renamePath'])test('floor-first '+phase+' cache fault preserves a blocking high-water discrepancy',async t=>{
 const p=platform(t);await p.store.publish(value());p.faults[phase]='cache.json';await assert.rejects(p.store.publish(value(2)));delete p.faults[phase];await assert.rejects(p.store.load(),/FLOOR/);await assert.rejects(p.store.publish(value(1)),/FLOOR/);
});
for(const phase of ['zeroWrite','fsync','rename'])test('native atomic floor fault '+phase+' never produces an accepted partial record',async t=>{
 const p=platform(t);p.faults[phase]=true;await assert.rejects(p.store.publish(value()));delete p.faults[phase];const result=await p.store.load().catch(e=>e);assert(result===null||result instanceof Error);assert(p.records().every(f=>!f.endsWith('.tmp')));
});
test('native private root symlink and tampered authenticated record are rejected',async t=>{
 const p=platform(t),outside=fs.mkdtempSync(path.join(os.tmpdir(),'h19a-outside-'));t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));fs.symlinkSync(outside,p.directory+'/foundation-h19-authority');await assert.rejects(p.store.publish(value()),/SYMLINK/);fs.unlinkSync(p.directory+'/foundation-h19-authority');await p.store.publish(value());const cache=p.records().find(f=>f.endsWith('cache.json'));const rec=JSON.parse(fs.readFileSync(cache));rec.body=rec.body.replace('signed-1','signed-X');fs.writeFileSync(cache,JSON.stringify(rec));await assert.rejects(p.store.load(),/MAC/);
});
test('characterization: valid older private file replay with the same HUKS key is NOT cryptographically detected',async t=>{
 const p=platform(t);await p.store.publish(value());const old=p.records().map(f=>({f,bytes:fs.readFileSync(f)}));await p.store.publish(value(2));assert.equal((await p.store.load()).revision,2);for(const row of old)fs.writeFileSync(row.f,row.bytes);assert.equal((await p.store.load()).revision,1);assert.equal(p.keys.size,1);
});
test('real generic Security read/write/delete/seal and Files cannot address native-private floor',async t=>{
 const p=platform(t);await p.store.publish(value());const before=p.records().map(f=>({f,bytes:fs.readFileSync(f)}));const Credential=ets('HuksCredentialStore',['HuksCredentialStore'],p.bindings).HuksCredentialStore,Seal=ets('HuksStateSeal',['HuksStateSeal'],p.bindings).HuksStateSeal,Files=ets('FoundationFiles',['FoundationFiles'],p.bindings).FoundationFiles;
 const Security=ets('FoundationSecurity',['FoundationSecurity'],{...p.bindings,HuksCredentialStore:Credential,HuksStateSeal:Seal,FoundationFiles:Files}).FoundationSecurity,ctx={uiAbilityContext:{filesDir:p.directory,abilityInfo:{bundleName:p.bundle}}},api=new Security(ctx),files=new Files(ctx);
 await api.write('foundation.h19.authority.v1',p.scope,'generic-write');assert.equal(await api.read('foundation.h19.authority.v1',p.scope),'generic-write');await api.delete('foundation.h19.authority.v1',p.scope);const forged=await api.seal(p.scope,'forged-native-floor');assert.equal(await api.verifySeal(p.scope,'forged-native-floor',forged),true);
 assert.throws(()=>files.target('../foundation-h19-authority'),/Invalid relative/);for(const row of before)assert.deepEqual(fs.readFileSync(row.f),row.bytes);assert.equal((await p.store.load()).revision,1);
 const cache=before.find(x=>x.f.endsWith('cache.json')),record=JSON.parse(cache.bytes);record.tag=forged;fs.writeFileSync(cache.f,JSON.stringify(record));await assert.rejects(p.store.load(),/MAC/);
});
test('actual native config uses real P256, preserves still-valid last signed cache after invalid candidates and enforces restart semantics',async t=>{
 const p=policyFixture(t);await p.admission.accept(p.signed());assert.equal(await p.admission.admit(['module-a']),'admitted');const bad=p.signed(2,['module-a']);bad.payload.config.disabledModules=[];await assert.rejects(p.admission.accept(bad),/SIGNATURE/);assert.equal(p.admission.snapshot().status,'valid');assert.equal(p.admission.snapshot().candidateRejected,true);assert.equal(await p.admission.admit(['module-a']),'admitted');
 await p.admission.accept(p.signed(2,['module-a']));await assert.rejects(p.admission.admit(['module-a']),/DISABLED/);assert.equal(await p.admission.admit(['module-a'],true),'restart-required');await assert.rejects(p.admission.accept(p.signed(1)),/REGRESSION/);assert.equal(p.admission.snapshot().revision,2);
 const fresh=new p.Admission(p.config,p.runtime,p.store,p.nativeCrypto,p.clock);await fresh.restore();assert.equal(fresh.snapshot().revision,2);p.clock.elapsedValue+=20000;await assert.rejects(fresh.admit(['module-b']),/AUTHORITY/);
});
for(const [name,mutate] of Object.entries({app:p=>p.appId='other',env:p=>p.environment='staging',channel:p=>p.channel='other',platform:p=>p.platform='ios',runtime:p=>p.runtimeId='harmony:sha256:'+'d'.repeat(64),audience:p=>p.audienceId='other',declaration:p=>p.declarationSha256='d'.repeat(64),expired:p=>p.expiresAt=9500,future:p=>p.issuedAt=11000,ttl:p=>p.expiresAt=90000000,protected:p=>p.config.disabledModules=['foundation-host'],unknown:p=>p.config.disabledModules=['unknown'],duplicate:p=>p.config.disabledModules=['module-a','module-a'],mode:p=>p.config.disableMode='hot-kill',features:p=>p.config.features={unknown:true}}))test('real correctly signed candidate rejects native schema/scope '+name+' without replacing valid cache',async t=>{
 const p=policyFixture(t);await p.admission.accept(p.signed());const before=p.records().map(f=>fs.readFileSync(f));await assert.rejects(p.admission.accept(p.signed(2,[],mutate)));assert.equal(p.admission.snapshot().revision,1);assert.equal(p.admission.snapshot().status,'valid');assert.deepEqual(p.records().map(f=>fs.readFileSync(f)),before);
});
test('policy same-revision equivocation, wall rollback, deleted floor and failed cache publication close authority',async t=>{
 const p=policyFixture(t);await p.admission.accept(p.signed());await assert.rejects(p.admission.accept(p.signed(1,['module-a'])),/REGRESSION/);p.clock.wallValue=9000;assert.equal(p.admission.snapshot().status,'authority-error');
 const q=policyFixture(t);await q.admission.accept(q.signed());q.faults.writePath='cache.json';await assert.rejects(q.admission.accept(q.signed(2)));assert.equal(q.admission.snapshot().status,'authority-error');
 const k=policyFixture(t);await k.admission.accept(k.signed());fs.unlinkSync(k.records().find(f=>f.endsWith('floor.json')));await assert.rejects(k.admission.accept(k.signed(2)),/INCOMPLETE/);assert.equal(k.admission.snapshot().status,'authority-error');
});
test('caller mutation during asynchronous signature verification cannot alter the accepted signed payload',async t=>{
 const p=policyFixture(t),gate=deferred(),verify=p.nativeCrypto.verify;p.nativeCrypto.verify=async v=>{await gate.promise;return verify(v);};const candidate=p.signed(),work=p.admission.accept(candidate);candidate.payload.config.disabledModules=['module-a'];gate.resolve();await work;assert.equal(await p.admission.admit(['module-a']),'admitted');
});
// A configured ready Runtime uses the REAL owner + signature verifier. The
// filesystem/HUKS and Boot observations remain explicit host-native ports.
async function sealedReadyRuntime(t) {
  const p = platform(t),
    f = require("./release-content-fixture.cjs")(plan),
    L = lifecycle(),
    R = realms(L),
    context = ownerContext();
  const active = foreground(L, context),
    events = [],
    boot = { bootId: "boot", recoveryRequired: false, blockedReleaseIds: [] };
  const counts = {
    rawReads: 0,
    envelopeReads: 0,
    sealChecks: 0,
    signatureChecks: 0,
    lockAcquires: 0,
    lockReleases: 0,
    remoteRuns: 0,
    begins: 0,
    writes: 0,
  };
  const Seal = ets(
      "HuksStateSeal",
      ["HuksStateSeal"],
      p.bindings,
    ).HuksStateSeal,
    seal = new Seal(p.bundle),
    Credential = ets(
      "HuksCredentialStore",
      ["HuksCredentialStore"],
      p.bindings,
    ).HuksCredentialStore,
    credential = new Credential(p.directory);
  const scope = f.input().scopeKey,
    integrity = await f.nativeCrypto.sha256(
      plan.releaseCanonical({
        domain: "harmony-release-combo-v1",
        scope: f.config.scope,
      }),
    );
  await credential.write(
    "harmony-release-enroll-v1",
    scope,
    plan.releaseCanonical({
      schemaVersion: 1,
      scopeKey: scope,
      installationId: p.installation,
    }),
  );
  let envelope;
  const security = {
    ...f.nativeCrypto,
    verify: async (input) => {
      counts.signatureChecks++;
      return f.nativeCrypto.verify(input);
    },
    verifySeal: async (s, payload, tag) => {
      counts.sealChecks++;
      return seal.verifySeal(s, payload, tag);
    },
    read: (namespace, key) => credential.read(namespace, key),
    write: async () => {
      counts.writes++;
      throw Error("must not publish a start fact");
    },
  };
  const files = {
    acquireModuleLock: async () => {
      counts.lockAcquires++;
      return "explicit-native-lock-port";
    },
    releaseModuleLock: async () => {
      counts.lockReleases++;
    },
    readText: async (name) => {
      counts.envelopeReads++;
      assert.equal(name, "pointers/release-combos/" + scope + ".json");
      return plan.releaseCanonical(envelope);
    },
    target: () => {
      throw Error("must not read/evaluate an unadmitted artifact");
    },
  };
  const native = instance(42, events, boot),
    get = {
      FoundationBoot: {
        getState: async () => ({ ...boot }),
        beginReleaseScoped: async () => {
          counts.begins++;
          throw Error("must not begin unadmitted release");
        },
      },
      FoundationFiles: files,
      FoundationSecurity: security,
      FoundationAppInfo: {
        getInfo: async () => ({ installationId: p.installation }),
      },
    };
  native.getTurboModule = (name) => {
    assert(name in get, "Unexpected native capability " + name);
    return get[name];
  };
  native.runJSBundle = async (provider) => {
    if (provider?.url === "release/base.bundle.js") events.push("base");
    else {
      counts.remoteRuns++;
      throw Error("must not run remote code");
    }
  };
  const owner = new R.HarmonyReleaseRealm(
    {
      uiAbilityContext: context,
      destroyAndUnregisterRNInstance: async () => {},
    },
    () => {},
  );
  await owner.start(async () => native);
  t.after(() => owner.close());
  const verify = ets(
    "HarmonyReleaseSignedContent",
    ["verifySignedReleaseContent"],
    plan,
  ).verifySignedReleaseContent;
  const Runtime = ets(
    "FoundationReleaseRuntime",
    ["FoundationReleaseRuntime"],
    {
      ...plan,
      UITurboModule,
      util,
      HarmonyReleaseRealm: R.HarmonyReleaseRealm,
      verifySignedReleaseContent: verify,
      deviceInfo: { sdkApiVersion: 23 },
    },
  ).FoundationReleaseRuntime;
  const runtime = new Runtime({
    uiAbilityContext: {
      resourceManager: {
        getRawFileContentSync(name) {
          counts.rawReads++;
          return new TextEncoder().encode(
            JSON.stringify(
              name === "harmony-release-config.json" ? f.config : f.layout,
            ),
          );
        },
      },
    },
    rnInstance: native,
  });
  const claim = await runtime.claimRealm(),
    input = f.input(claim.realmId);
  async function reseal() {
    envelope = f.envelope(input);
    envelope.seal = await seal.seal(
      integrity,
      plan.releaseCanonical(envelope.state),
    );
    assert.equal(
      await seal.verifySeal(
        integrity,
        plan.releaseCanonical(envelope.state),
        envelope.seal,
      ),
      true,
    );
  }
  await reseal();
  return {
    ...f,
    runtime,
    input,
    counts,
    boot,
    events,
    reseal,
    getEnvelope: () => envelope,
  };
}
test("ready production Runtime rejects generic-sealed release/artifact tampering and stale Boot through real independent authority", async (t) => {
  for (const kind of [
    "release-signature",
    "artifact-signature",
    "blocked-boot",
  ])
    await t.test(kind, async (t) => {
      const f = await sealedReadyRuntime(t);
      // A legal, genuinely signed control proves the fixture reaches actual native
      // content verification. Read-only authority is not an execution/health grant.
      assert.deepEqual(await f.runtime.authority(f.input), f.combo);
      const verified = f.counts.signatureChecks;
      assert(verified >= 3);
      if (kind === "release-signature")
        f.combo.releaseSignature.value = Buffer.alloc(64, 1).toString("base64");
      else if (kind === "artifact-signature")
        f.combo.artifacts[0].signature.value = Buffer.alloc(64, 2).toString(
          "base64",
        );
      else f.boot.blockedReleaseIds = [f.combo.releaseId];
      // The generic API can mint a valid local MAC over the tampered state. It
      // cannot mint either independent P256 signature or clear native Boot state.
      await f.reseal();
      const reads = f.counts.envelopeReads,
        seals = f.counts.sealChecks;
      await assert.rejects(
        f.runtime.bindAndExecute(f.input),
        kind === "blocked-boot"
          ? /E_STALE_BOOT/
          : kind === "release-signature"
            ? /E_SIGNED_CONTENT_RELEASE_SIGNATURE/
            : /E_SIGNED_CONTENT_ARTIFACT_SIGNATURE/,
      );
      if (kind !== "blocked-boot") {
        assert(f.counts.envelopeReads > reads);
        assert(f.counts.sealChecks > seals);
        assert(f.counts.signatureChecks > verified);
      }
      assert.deepEqual(
        {
          remote: f.counts.remoteRuns,
          begin: f.counts.begins,
          startFacts: f.counts.writes,
        },
        { remote: 0, begin: 0, startFacts: 0 },
      );
      assert.equal(f.counts.lockAcquires, f.counts.lockReleases);
      assert.deepEqual(f.events, ["base"]);
    });
});
test("enabled malformed native Runtime config rejects explicitly before owner/native side effects", async () => {
  const Runtime = ets(
    "FoundationReleaseRuntime",
    ["FoundationReleaseRuntime"],
    {
      ...plan,
      UITurboModule,
      util,
      HarmonyReleaseRealm: {
        record() {
          throw Error("must not enter owner");
        },
      },
    },
  ).FoundationReleaseRuntime;
  for (const config of [
    null,
    { enabled: true },
    { enabled: true, host: null },
    {
      enabled: true,
      host: {
        runtimeId: "harmony:sha256:" + "a".repeat(64),
        basePackageFingerprint: "b".repeat(64),
      },
    },
  ]) {
    let native = 0;
    const runtime = new Runtime({
      uiAbilityContext: {
        resourceManager: {
          getRawFileContentSync: () =>
            new TextEncoder().encode(JSON.stringify(config)),
        },
      },
      rnInstance: {
        getTurboModule() {
          native++;
          throw Error("must not access native capability");
        },
        runJSBundle() {
          native++;
        },
      },
    });
    await assert.rejects(runtime.claimRealm(), /^Error: E_RELEASE_DISABLED$/);
    assert.equal(native, 0);
  }
});
test('a new page-controller object waits global old physical close, rather than reviving or racing the singleton',async()=>{
 const L=lifecycle(),R=realms(L),ctx=ownerContext();foreground(L,ctx);const events=[],old=instance(1,events),next=instance(2,events),drain=deferred(),destroyed=[],errors=[];let freshCreates=0;
 const context={uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async i=>{destroyed.push(i);if(i===old)await drain.promise;}};
 const a=new R.HarmonyReleasePageOwner(context,async()=>old,()=>{},e=>errors.push(e));a.attach();await a.settle();const closing=a.detach();
 const b=new R.HarmonyReleasePageOwner(context,async()=>{freshCreates++;return next;},()=>{},e=>errors.push(e));b.attach();await new Promise(resolve=>setImmediate(resolve));assert.equal(freshCreates,0);assert.deepEqual(destroyed,[old]);drain.resolve();await closing;await b.settle();assert.equal(freshCreates,1);assert.deepEqual(errors,[]);await b.detach();
});
test('real bootstrap runJSBundle flight must settle before background replacement, with no second old JS start',async()=>{
 const L=lifecycle(),R=realms(L),ctx=ownerContext(),f=foreground(L,ctx),gate=deferred(),events=[],old=instance(1,events),next=instance(2,events),destroyed=[];let creates=0;
 old.runJSBundle=async()=>{events.push('run-enter:1');await gate.promise;events.push('run-exit:1');};
 const owner=new R.HarmonyReleasePageOwner({uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async i=>destroyed.push(i)},async()=>++creates===1?old:next,()=>{},e=>{throw e;});owner.attach();await new Promise(resolve=>setImmediate(resolve));L.stageEvent(ctx,f.stage,3);L.stageEvent(ctx,f.stage,2);await new Promise(resolve=>setImmediate(resolve));assert.equal(creates,1);assert.equal(destroyed.length,0);assert.throws(()=>R.HarmonyReleaseRealm.record(old),/STALE|BACKGROUND/);gate.resolve();await owner.settle();assert.equal(creates,2);assert.deepEqual(events,['run-enter:1','run-exit:1','run:2']);assert.deepEqual(destroyed,[old]);await owner.detach();
});
test('destroyed lifecycle records cannot be recreated into an old lease even if context, stage and page objects are reused',()=>{
 const L=lifecycle(),context=ownerContext(),f=foreground(L,context);L.detachPage(context,f.page);L.unregisterStage(context,f.stage);L.registerStage(context,f.stage);L.attachPage(context,f.page);L.ability(context,true);L.stageEvent(context,f.stage,2);L.assert(L.capture(context,f.page));assert.throws(()=>L.assert(f.lease),/BACKGROUND/);
});
test('native private file protocol handles actual partial reads/writes and releases actual inherited-fd Python fcntl locks',async t=>{
 const p=platform(t);p.faults.maxRead=7;p.faults.maxWrite=11;await p.store.publish(value());assert.deepEqual(await p.store.load(),value());delete p.faults.maxRead;delete p.faults.maxWrite;
 const lock=p.records().find(f=>f.endsWith('floor.json')).replace('floor.json','lock'),fd=fs.openSync(lock,fs.constants.O_RDWR);flock(fd);let finished=false;const loading=p.store.load().then(v=>{finished=true;return v;});await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);fs.closeSync(fd);assert.deepEqual(await loading,value());
 const fd2=fs.openSync(lock,fs.constants.O_RDWR);flock(fd2);flock(fd2,true);fs.closeSync(fd2);assert(p.calls.some(x=>x.name==='unlock'));
});
test('native OS lock denial releases its fd without generating authority or accepting a floor',async t=>{
 const p=platform(t);p.faults.lock=801;await assert.rejects(p.store.publish(value()),/LOCK/);assert.equal(p.keys.size,0);assert.deepEqual(p.records(),[]);delete p.faults.lock;await p.store.publish(value());assert.equal((await p.store.load()).revision,1);
});
for(const code of [401,801,12000011,12000012,Error('query-error')])test('used authority existence-query '+String(code)+' error preserves bytes and makes no replacement key',async t=>{
 const p=platform(t);await p.store.publish(value());const old=p.records().map(f=>({f,bytes:fs.readFileSync(f)})),generated=p.calls.filter(c=>c.name==='generateKeyItem').length;p.faults.hasKeyItem=code;await assert.rejects(p.store.publish(value(2)));for(const row of old)assert.deepEqual(fs.readFileSync(row.f),row.bytes);assert.equal(p.calls.filter(c=>c.name==='generateKeyItem').length,generated);
});
test('actual JS execution consumer cannot bypass the real native A closed gate using enabled options',async t=>{
 const p=platform(t),config=JSON.parse(fs.readFileSync(path.join(app,'release/release-control-config.json'))),host=JSON.parse(fs.readFileSync(path.join(app,'release/release-host-config.json'))),Admission=ets('HarmonyReleaseAdmission',['HarmonyReleaseAdmission'],{HarmonyReleaseAuthorityStore:p.Store,releaseCanonical:plan.releaseCanonical,systemDateTime:{TimeType:{STARTUP:1},getUptime:()=>1000}}).HarmonyReleaseAdmission;
 const Runtime=ets('FoundationReleaseRuntime',['FoundationReleaseRuntime'],{...plan,UITurboModule,util,HarmonyReleaseAdmission:Admission,HarmonyReleaseRealm:{record(){throw Error('closed gate must be earlier');}}}).FoundationReleaseRuntime;
 let requests=0,downloads=0,reads=0,claims=0;
 const security={sha256:async s=>crypto.createHash('sha256').update(s).digest('hex'),read:async()=>null,write:async()=>{},delete:async()=>{},verify:async()=>false,inspectFile:async()=>({}),seal:async()=>'',verifySeal:async()=>false};
 const actual=new Runtime({uiAbilityContext:{filesDir:p.directory,resourceManager:{getRawFileContentSync:name=>new TextEncoder().encode(JSON.stringify(name==='harmony-release-control-config.json'?config:host))}},rnInstance:{getTurboModule:name=>name==='FoundationAppInfo'?{getInfo:async()=>({appId:config.scope.appId,installationId:p.installation})}:security}});
 const source={status:actual.status.bind(actual),claimRealm:async()=>{claims++;return actual.claimRealm();}};for(const name of ['prepareHealth','readHealth','ackHealth','prepareFailure','readFailure','ackFailure','finishAttempt','readCancellation','ackCancellation','bindAndExecute','resolveResource','revoke','retire'])source[name]=actual[name].bind(actual);
 const policy=structuredClone(host);policy.enabled=true;policy.host={...policy.host,engineId:'hermes-test',runtimeId:'harmony:sha256:'+'c'.repeat(64),basePackageFingerprint:'d'.repeat(64)};policy.releaseOrigin='https://release.example';policy.trustedArtifactOrigins=['https://artifact.example'];const pub=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'der',type:'spki'}).toString('base64');policy.releasePublicKeys={key:pub};policy.artifactPublicKeys={key:pub};
 const files={};for(const name of ['listChildren','acquireModuleLock','releaseModuleLock','mkdir','removeTree','moveDirectory','writeTextAtomic','inspectFile'])files[name]=async()=>name==='acquireModuleLock'?'token':undefined;files.readText=async()=>{reads++;return null;};
 const network={request:async()=>{requests++;throw Error('must not request');},download:async()=>{downloads++;throw Error('must not download');},cancel:async()=>{},cancelScope:async()=>{}};
 const {createHarmonyReleaseExecution}=await import('../harmony/entry/src/main/js/HarmonyReleaseExecution.ts');let n=0;const service=await createHarmonyReleaseExecution({policy,installationId:p.installation,createId:()=>`request-${++n}`,files,security,network,native:source});await assert.rejects(service.launch(new AbortController().signal),/admission-blocked/);assert.deepEqual({requests,downloads,reads,claims},{requests:0,downloads:0,reads:0,claims:0});await service.dispose();assert.equal(fs.existsSync(p.directory+'/foundation-h19-authority'),false);
});
test('each native admission rechecks actual private floor and key; cached memory cannot conceal authority loss',async t=>{
 const p=policyFixture(t);await p.admission.accept(p.signed());assert.equal(await p.admission.admit(['module-a']),'admitted');p.keys.clear();await assert.rejects(p.admission.admit(['module-a']),/INCOMPLETE/);assert.equal(p.admission.snapshot().status,'authority-error');
 const q=policyFixture(t);await q.admission.accept(q.signed());const other=new q.Admission(q.config,q.runtime,q.store,q.nativeCrypto,q.clock);await other.restore();await other.accept(q.signed(2,['module-a']));await assert.rejects(q.admission.admit(['module-a']),/FLOOR/);assert.equal(q.admission.snapshot().status,'authority-error');
});
test('actual Index controller methods serialize repeated Retry behind physical detach and one Boot retry',async()=>{
 // Execute actual non-UI methods; the ArkUI build DSL is intentionally excluded,
 // so this does not claim ArkUI rendering or dependency tracking validation.
 let source=fs.readFileSync(path.resolve(native,'../../../internal/ets/pages/Index.ets'),'utf8').replace(/^import[^;]+;\s*/gm,'').replace(/^export\s+\{[^;]+;\s*/gm,'').replace(/@(Entry|Component)\s*/g,'').replace(/@StorageLink\([^\n]*?\)\s*/g,'').replace(/@State\s*/g,'').replace('struct Index','class Index');
 const begin=source.indexOf('  build()'),open=source.indexOf('{',begin);let depth=1,end=open+1;while(depth){if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++;}source=source.slice(0,begin)+source.slice(end);
 let savedCreate;const gate=deferred(),calls=[],previous={detach:()=>{calls.push('detach');return gate.promise;},settle:async()=>calls.push('settle')};
 const Index=Function('AppStorage','BuildProfile','FOUNDATION_INTERNAL_HOST','FOUNDATION_PRE_JS_BOOT_FAULT','BootCoordinator','HarmonyReleasePageOwner','getRNOHPackages','getDiagnosticFontResources',stripTypeScriptTypes(source,{mode:'transform'})+';return Index;')({get:()=>true},{DEBUG:false},false,false,{retry:async()=>{calls.push('boot-retry');return {recoveryRequired:false};}},class{constructor(context,create){savedCreate=create;}attach(){calls.push('attach');}},()=>[],()=>({}));
 const index=new Index();index.pageVisible=true;index.ctx={createAndRegisterRNInstance:async options=>{calls.push('create-original');return options;}};index.owner=previous;const a=index.retry(),b=index.retry();assert.strictEqual(a,b);assert.deepEqual(calls,['detach']);gate.resolve();await a;assert.deepEqual(calls,['detach','settle','boot-retry','attach']);assert.equal(index.bootAllowed,true);index.ctx={createAndRegisterRNInstance:()=>{throw Error('foreign context must not create');}};assert.equal((await savedCreate()).enablePromiseRejectErrorObject,true);assert.equal(calls.at(-1),'create-original');
 const pending=deferred(),later=new Index();later.pageVisible=true;later.ctx={};later.owner={detach:()=>pending.promise,settle:async()=>{}};
 const result=later.retry();later.aboutToDisappear();pending.resolve();await result;assert.equal(calls.filter(x=>x==='boot-retry').length,1);assert.equal(calls.filter(x=>x==='attach').length,1);
});
test('actual Ability seeds from the real main-window port after subscribing, while absent/unknown focus stays closed',()=>{
 for(const focused of [true,false]){const L=lifecycle(),ctx=ownerContext(),page={},trace=[];class RNAbility{constructor(){this.context=ctx;}onWindowStageCreate(){trace.push('super');}onForeground(){}onWindowStageWillDestroy(){}}
  const Ability=load(path.join(native,'../entryability/FoundationBaseAbility.ets'),['FoundationBaseAbility'],{RNAbility,HostLifecycle:L,window}).FoundationBaseAbility;
  const stage={on(){trace.push('subscribe');},off(){},getMainWindowSync(){trace.push('snapshot');return {isWindowShowing:()=>true,isFocused:()=>focused};}};const ability=new Ability();ability.onWindowStageCreate(stage);ability.onForeground();L.attachPage(ctx,page);assert.deepEqual(trace,['subscribe','snapshot','super']);if(focused)L.assert(L.capture(ctx,page));else assert.throws(()=>L.capture(ctx,page),/BACKGROUND/);ability.onWindowStageWillDestroy();
 }
});

// R2: independent peer regressions, exercised against this actual native Store.
function lockFaultOnce(p,code){const open=p.bindings.fs.openSync;let hit=false;p.bindings.fs.openSync=(name,flags)=>{const file=open(name,flags);if(name.endsWith('.lock')){const actual=file.tryLock;file.tryLock=()=>{if(!hit){hit=true;throw {code};}actual();};}return file;};}
test('control: actual Store retries transient 13900034 and completes real FS publication',async t=>{const p=platform(t);lockFaultOnce(p,13900034);await p.store.publish(value());assert.equal((await p.store.load()).revision,1);});
test('REGRESSION: actual Store must also retry transient API23 13900010 and complete',async t=>{const p=platform(t);lockFaultOnce(p,13900010);await p.store.publish(value());assert.equal((await p.store.load()).revision,1);});
function trackLockClose(p){const open=p.bindings.fs.openSync,close=p.bindings.fs.closeSync;let lock,closed=false;p.bindings.fs.openSync=(name,flags)=>{const f=open(name,flags);if(name.endsWith('.lock'))lock=f;return f;};p.bindings.fs.closeSync=file=>{if(file===lock)closed=true;return close(file);};return {wasClosed:()=>closed,dispose:()=>{if(lock&&!closed){close(lock);closed=true;}}};}
test('REGRESSION: actual Store must close lock fd even when unlock throws',async t=>{const p=platform(t),tracked=trackLockClose(p);t.after(tracked.dispose);p.faults.unlock=Error('controlled unlock failure');await assert.rejects(p.store.publish(value()),/controlled unlock failure/);assert.equal(tracked.wasClosed(),true,'unlock rejection skipped physical fd close');});
test('REGRESSION: actual Store must preserve primary write failure when unlock also fails, and close',async t=>{const p=platform(t),tracked=trackLockClose(p);t.after(tracked.dispose);p.faults.writePath='floor.json';p.faults.unlock=Error('controlled cleanup unlock failure');await assert.rejects(p.store.publish(value()),/controlled write failure/);assert.equal(tracked.wasClosed(),true);});

// A close exception records an attempt only. Teardown uses the original host fd
// function explicitly; it must not make the candidate's failed close look successful.
function cleanupProbe(p,{workError=false,unlockError=false,closeError=false}={}){
 const open=p.bindings.fs.openSync,close=p.bindings.fs.closeSync;
 let lock,closeAttempts=0,physicalClosed=false,teardownClosed=false;
 const unlockFailure=Error('R2 cleanup unlock failure'),closeFailure=Error('R2 cleanup close failure');
 p.bindings.fs.openSync=(name,flags)=>{const f=open(name,flags);if(name.endsWith('.lock'))lock=f;return f;};
 p.bindings.fs.closeSync=file=>{if(file===lock){closeAttempts++;if(closeError)throw closeFailure;close(file);physicalClosed=true;return;}return close(file);};
 if(workError)p.faults.writePath='floor.json';if(unlockError)p.faults.unlock=unlockFailure;
 return {unlockFailure,closeFailure,get attempts(){return closeAttempts;},get closed(){return physicalClosed;},get teardownClosed(){return teardownClosed;},dispose(){if(lock&&!physicalClosed&&!teardownClosed){close(lock);teardownClosed=true;}}};
}
for(const workError of [false,true])for(const unlockError of [false,true])test(`R2 close-error matrix: work=${workError} unlock=${unlockError}; preserve first error, one close attempt and unknown physical state`,async t=>{
 const p=platform(t),probe=cleanupProbe(p,{workError,unlockError,closeError:true});t.after(()=>probe.dispose());
 await assert.rejects(p.store.publish(value()),error=>workError?/controlled write failure/.test(error.message):error===(unlockError?probe.unlockFailure:probe.closeFailure));
 assert.equal(probe.attempts,1);assert.equal(probe.closed,false);assert.equal(probe.teardownClosed,false);
 assert.equal(p.calls.filter(x=>x.name==='unlock').length,1);
 // The work may already have committed before cleanup fails. No reset or claim
 // of an unchanged destination follows a cleanup exception.
 assert.equal(p.records().length,workError?0:2);
 probe.dispose();assert.equal(probe.teardownClosed,true);assert.equal(probe.closed,false);assert.equal(probe.attempts,1);
});
for(const code of [13900010,13900034])test(`R2 permanent contention ${code} has bounded monotonic retries and one fd close`,async t=>{
 const p=platform(t),probe=cleanupProbe(p),open=p.bindings.fs.openSync;let tries=0,elapsed=0;t.after(()=>probe.dispose());
 p.bindings.systemDateTime.getUptime=()=>{elapsed+=1000;return elapsed;};
 p.bindings.fs.openSync=(name,flags)=>{const file=open(name,flags);if(name.endsWith('.lock'))file.tryLock=()=>{tries++;throw {code};};return file;};
 await assert.rejects(p.store.publish(value()),/E_AUTHORITY_LOCK/);assert.equal(tries,3);assert.equal(probe.attempts,1);assert.equal(probe.closed,true);assert.equal(p.calls.filter(x=>x.name==='unlock').length,0);assert.equal(p.calls.filter(x=>x.name==='generateKeyItem').length,0);assert.deepEqual(p.records(),[]);
});
test('R2 non-contention native lock error fails immediately without losing fd cleanup',async t=>{
 const p=platform(t),probe=cleanupProbe(p),open=p.bindings.fs.openSync;let tries=0;t.after(()=>probe.dispose());
 p.bindings.fs.openSync=(name,flags)=>{const file=open(name,flags);if(name.endsWith('.lock'))file.tryLock=()=>{tries++;throw {code:13900099};};return file;};
 await assert.rejects(p.store.publish(value()),/E_AUTHORITY_LOCK/);assert.equal(tries,1);assert.equal(probe.attempts,1);assert.equal(probe.closed,true);assert.equal(p.calls.filter(x=>x.name==='unlock').length,0);
});
test('R2 native monotonic-clock rejection after open keeps primary error and closes fd once',async t=>{
 const p=platform(t),probe=cleanupProbe(p),clockError=Error('R2 native clock failed');t.after(()=>probe.dispose());p.bindings.systemDateTime.getUptime=()=>{throw clockError;};
 await assert.rejects(p.store.publish(value()),error=>error===clockError);assert.equal(probe.attempts,1);assert.equal(probe.closed,true);assert.equal(p.calls.filter(x=>x.name==='unlock').length,0);
});

// B1 actual ArkTS producer/Realm with explicit native RNOH-message ports. This
// models the documented numeric-id lookup and per-object native return channel;
// no SDK/device/draw/Boot-ready claim is made by these callback fixtures.
function nativeChannel(id,backendMap,options={}){
 const listeners=new Map(),sent=[],node=instance(id,[]),state={instance:node,nonce:crypto.randomBytes(32).toString('hex'),sequence:0,claim:null,reserves:0,revokes:0,commits:0,active:false};
 node.cppEventEmitter={subscribe(name,listener){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(listener);return ()=>listeners.get(name).delete(listener);}};
 state.emit=(kind,extra={})=>queueMicrotask(()=>{const value={protocolVersion:1,kind,challenge:state.nonce,elapsedMillis:1000,...(state.claim?{claimId:state.claim}:{}),...extra};for(const listener of listeners.get('FOUNDATION_RELEASE_RENDER_NATIVE_REPLY_V1')??[])listener(value);});
 node.getSurfaceHandleByAppKey=()=>({isDestroyed:()=>false,isRunning:()=>true,getTag:()=>11,stop:async()=>{},destroy:()=>{}});
 node.postMessageToCpp=(name,body)=>{
  assert.equal(name,'FOUNDATION_RELEASE_RENDER_NATIVE_V1');sent.push(JSON.parse(JSON.stringify(body)));const current=backendMap.get(id);if(!current)return;
  if(body.command==='challenge'){current.emit('challenge');return;}
  if(body.challenge!==current.nonce)return; // old object's numeric-id route never gets new native capability
  assert.equal(body.sequence,++current.sequence);
  if(body.command==='reserve'){current.claim=body.claimId;current.reserves++;current.active=true;current.emit('reserved');}
  else if(body.command==='arm')current.emit('armed');
  else if(body.command==='commit'){current.commits++;current.emit('drawn');}
  else if(body.command==='revoke'||body.command==='drain'){
   current.revokes++;current.active=false;
   Promise.resolve(options.drain?.promise).then(()=>current.emit(options.unknown?'drain-unknown':'drained'));
  }
 };
 backendMap.set(id,state);return {node,state,sent,listeners};
}
const nativeLease=()=>({scopeKey:'a'.repeat(64),policyEpoch:1,validUntilMillis:31000,sampledAtMillis:1000,clockDomain:'ohos-startup-boottime-ms-v1',mode:'fixture'});
async function renderOwner(options={}){
 const L=lifecycle(),R=realms(L),ctx=ownerContext(),f=foreground(L,ctx),map=options.map??new Map(),channel=nativeChannel(options.id??7,map,options),destroyed=[];
 const owner=new R.HarmonyReleaseRealm({uiAbilityContext:ctx,destroyAndUnregisterRNInstance:async i=>destroyed.push(i)},()=>{},f.lease);
 await owner.start(async()=>channel.node);
 return {L,R,ctx,f,map,channel,owner,destroyed};
}
test('B1 actual native producer awaits policy then echoes privately with concrete owner generation, never exports ready authority',async()=>{
 const f=await renderOwner(),policy=deferred();let reads=0;const pending=f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>{reads++;if(reads===1)await policy.promise;return nativeLease();});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(f.channel.state.reserves,0);policy.resolve();await pending;
 assert.equal(f.channel.state.reserves,1);const input=f.channel.sent.find(x=>x.command==='reserve');assert.equal(input.ownerEpoch,f.f.lease.generation);assert.equal(input.challenge,f.channel.state.nonce);assert.equal(input.mode,'fixture');assert.equal(input.clockDomain,'ohos-startup-boottime-ms-v1');assert.equal(Object.hasOwn(input,'ready'),false);assert.equal(Object.hasOwn(input,'healthy'),false);
 await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);assert.equal(f.R.HarmonyReleaseRealm.nativeRenderPhase(f.channel.node),'render-armed');await f.owner.close();assert.equal(f.destroyed.length,1);assert.equal(f.channel.state.active,false);
});
test('B1 foreground loss during policy verification cannot send a late grant and physical policy flight must settle before destroy',async()=>{
 const f=await renderOwner(),policy=deferred();const pending=f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>{await policy.promise;return nativeLease();});const rejected=assert.rejects(pending,/RENDER/);
 await new Promise(resolve=>setImmediate(resolve));f.L.stageEvent(f.ctx,f.f.stage,3);let done=false;const close=f.owner.close().then(()=>{done=true;});await new Promise(resolve=>setImmediate(resolve));assert.equal(f.channel.state.reserves,0);assert.equal(done,false);assert.equal(f.destroyed.length,0);policy.resolve();await rejected;await close;assert.equal(f.channel.state.reserves,0);assert.equal(f.destroyed.length,1);
});
test('B1 same numeric id old sender cannot reuse old native challenge against a new actual return channel',async()=>{
 const f=await renderOwner();await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>nativeLease());const old=f.channel.sent.find(x=>x.command==='reserve');await f.owner.close();const fresh=nativeChannel(7,f.map);f.channel.node.postMessageToCpp('FOUNDATION_RELEASE_RENDER_NATIVE_V1',{...old,sequence:old.sequence+1});await new Promise(resolve=>setImmediate(resolve));assert.notEqual(fresh.state.nonce,old.challenge);assert.equal(fresh.state.reserves,0);assert.equal(fresh.state.active,false);assert.equal(fresh.listeners.size,0); // old request returns only to the new actual object's emitter
});
test('B1 close cannot claim physical drain until native MAIN timer/inflight ACK; repeated close shares exact flight',async()=>{
 const drain=deferred(),f=await renderOwner({drain});await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>nativeLease());let completed=false;const first=f.owner.close();const second=f.owner.close();assert.equal(first,second);const observed=first.then(()=>{completed=true;});await new Promise(resolve=>setImmediate(resolve));assert.equal(f.channel.state.active,false);assert.equal(completed,false);assert.equal(f.destroyed.length,0);drain.resolve();await observed;assert.equal(f.destroyed.length,1);assert.equal(f.channel.state.revokes,1);
});
test('B1 native drain-unknown is not successful cleanup or permission to create a fresh Realm',async()=>{
 const f=await renderOwner({unknown:true});await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>nativeLease());await assert.rejects(f.owner.close(),/PHYSICAL_UNKNOWN/);assert.equal(f.destroyed.length,0);assert.throws(()=>new f.R.HarmonyReleaseRealm({uiAbilityContext:f.ctx},()=>{},f.f.lease),/REALM_OWNER/);
});
test('B1 policy epoch change before native draw reply cannot become observed and triggers native revoke',async()=>{
 const f=await renderOwner();let epoch=1;await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>({...nativeLease(),policyEpoch:epoch}));await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);epoch=2;f.channel.state.emit('drawn');await new Promise(resolve=>setImmediate(resolve));assert.notEqual(f.R.HarmonyReleaseRealm.nativeRenderPhase(f.channel.node),'render-drawn');assert.equal(f.channel.state.active,false);await f.owner.close();
});
test('B1 expired lease or wrong clock unit refuses echo before native reservation',async()=>{
 for(const mutate of [x=>x.validUntilMillis=x.sampledAtMillis,x=>x.clockDomain='monotonic-seconds',x=>x.policyEpoch=0,x=>x.sampledAtMillis=1]){
  const f=await renderOwner();const lease=nativeLease();mutate(lease);await assert.rejects(f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>lease),/RENDER/);assert.equal(f.channel.state.reserves,0);await f.owner.close();
 }
});
test('B1 native policy lease derives BOOTTIME ms conservatively from actual P256/floor admission and denies disabled or expired policy',async t=>{
 const p=policyFixture(t);await p.admission.accept(p.signed());const lease=await p.admission.nativeRenderLease(['module-a','module-b']);assert.equal(lease.clockDomain,'ohos-startup-boottime-ms-v1');assert.equal(lease.sampledAtMillis,p.clock.elapsedValue);assert.equal(lease.policyEpoch,1);assert(lease.validUntilMillis>lease.sampledAtMillis);p.clock.elapsedValue+=20000;await assert.rejects(p.admission.nativeRenderLease(['module-a']),/AUTHORITY/);
 const q=policyFixture(t);await q.admission.accept(q.signed(2,['module-a']));await assert.rejects(q.admission.nativeRenderLease(['module-a']),/DISABLED/);
});

// B2c: actual NativeRenderBinding+Realm; native Plan/message edges are explicit
// ports. C++ actual-handler tests separately validate nonce and tree consumption.
function formalLease(){return {...nativeLease(),mode:'formal',planBinding:{schemaVersion:1,planId:'native-plan',planEpoch:1,contentDigest:'d'.repeat(64),scopeKey:'a'.repeat(64),bootId:'native-boot',realmId:'native-realm',ticketId:'launch',releaseId:'r-'+'b'.repeat(64),selectionGeneration:1,selectionRevision:2,moduleA:'module-a',moduleB:'module-b'}};}
test('B2c actual producer sends current native Plan binding over private challenge; drawn requires fresh echo',async()=>{
 const f=await renderOwner();let reads=0;await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>{reads++;return formalLease();});await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);assert.deepEqual(f.channel.sent.find(x=>x.command==='reserve').planBinding,formalLease().planBinding);assert.equal(f.channel.sent.filter(x=>x.command==='commit').length,0);f.channel.state.emit('precommit',{commitNonce:'f'.repeat(64)});await new Promise(r=>setImmediate(r));const c=f.channel.sent.find(x=>x.command==='commit');assert(c);assert.equal(c.commitNonce,'f'.repeat(64));assert.equal(c.ownerEpoch,f.f.lease.generation);assert.deepEqual(c.planBinding,formalLease().planBinding);assert(reads>=5);assert.equal(f.R.HarmonyReleaseRealm.nativeRenderPhase(f.channel.node),'render-drawn');await f.owner.close();
});
for(const [name,change]of Object.entries({digest:l=>l.planBinding.contentDigest='e'.repeat(64),generation:l=>l.planBinding.selectionGeneration=2,epoch:l=>l.planBinding.planEpoch=2,boot:l=>l.planBinding.bootId='new-boot',realm:l=>l.planBinding.realmId='new-realm',ticket:l=>l.planBinding.ticketId='new-ticket',policy:l=>l.policyEpoch=2,expired:l=>l.sampledAtMillis=l.validUntilMillis}))test('B2c pending precommit refuses changed '+name+' and cannot send commit',async()=>{
 const f=await renderOwner();let drift=false;await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>{const l=formalLease();if(drift)change(l);return l;});await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);drift=true;f.channel.state.emit('precommit',{commitNonce:'f'.repeat(64)});await new Promise(r=>setImmediate(r));assert.equal(f.channel.sent.filter(x=>x.command==='commit').length,0);assert.equal(f.channel.state.active,false);await f.owner.close();
});
test('B2c formal drawn without pending fresh native precommit is never ready',async()=>{
 const f=await renderOwner();await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>formalLease());await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);f.channel.state.emit('drawn');await new Promise(r=>setImmediate(r));assert.notEqual(f.R.HarmonyReleaseRealm.nativeRenderPhase(f.channel.node),'render-drawn');assert.equal(f.channel.state.active,false);await f.owner.close();
});
test('B2c duplicate/replayed precommit cannot issue a second echo',async()=>{
 const f=await renderOwner();await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>formalLease());await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);f.channel.state.emit('precommit',{commitNonce:'f'.repeat(64)});await new Promise(r=>setImmediate(r));assert.equal(f.channel.state.commits,1);f.channel.state.emit('precommit',{commitNonce:'f'.repeat(64)});await new Promise(r=>setImmediate(r));assert.equal(f.channel.state.commits,1);assert.equal(f.channel.state.active,false);await f.owner.close();
});
test('B2c close while native precommit floor-read is physically pending invalidates before late result and waits drain',async()=>{
 const f=await renderOwner(),gate=deferred();let pending=false;await f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>{if(pending)await gate.promise;return formalLease();});await f.R.HarmonyReleaseRealm.armNativeRender(f.channel.node);pending=true;f.channel.state.emit('precommit',{commitNonce:'f'.repeat(64)});await new Promise(r=>setImmediate(r));let closed=false;const done=f.owner.close().then(()=>{closed=true;});await new Promise(r=>setImmediate(r));assert.equal(closed,false);assert.equal(f.channel.state.active,false);gate.resolve();await done;assert.equal(f.channel.state.commits,0);assert.equal(f.destroyed.length,1);
});
test('B2c malformed/unknown Plan fields are denied before reserve, mode alone carries no authority',async()=>{
 for(const mutate of [l=>delete l.planBinding,l=>l.planBinding.unknown=1,l=>l.planBinding.planEpoch=0,l=>l.planBinding.contentDigest='no',l=>l.planBinding.moduleB=l.planBinding.moduleA]){const f=await renderOwner(),l=formalLease();mutate(l);await assert.rejects(f.R.HarmonyReleaseRealm.reserveNativeRender(f.channel.node,async()=>l),/RENDER/);assert.equal(f.channel.state.reserves,0);await f.owner.close();}
});

test('native policy final checkpoint holds the real policy OS lock through Boot publication and expires its callback',async t=>{
 const p=platform(t);await p.store.publish(value());let release,enter;const entered=new Promise(r=>enter=r),wait=new Promise(r=>release=r);let finalAssert,writerDone=false;
 const critical=p.store.withReadCheckpoint(value().revision,value().payloadDigest,async check=>{finalAssert=check;check();enter();await wait;check();return 'published';});await entered;
 const writer=p.store.publish(value(2)).then(()=>{writerDone=true;});await new Promise(r=>setImmediate(r));assert.equal(writerDone,false);release();assert.equal(await critical,'published');await writer;
 assert.equal(writerDone,true);assert.throws(()=>finalAssert(),/CHECKPOINT_REVOKED/);
});
test('native final policy checkpoint rejects changed authenticated snapshot bytes during the final seal interval',async t=>{
 const p=platform(t);await p.store.publish(value());const floor=p.records().find(f=>f.endsWith('floor.json'));
 await assert.rejects(p.store.withReadCheckpoint(value().revision,value().payloadDigest,async check=>{fs.writeFileSync(floor,fs.readFileSync(floor,'utf8')+' ');check();}),/CHECKPOINT_REVOKED/);
});
