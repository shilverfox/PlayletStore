// API23 OH util ignoreBOM:true removes the marker; Node uses the opposite option.
// Actual ArkTS ledger/policy with real host files; HUKS and OHOS flock ports mocked.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {transpileEts}=require('../../../../tooling/ets-test-loader.cjs');
const dir=path.resolve(__dirname,'../../../../../../packages/foundation-native-boot/harmony/src/main/ets');
// Explicit test-only native authority port. Product code still rejects a caller
// without a compiled native producer; the device qualification covers that owner.
function load(file,names,ports={}){
 const result=new Function(...Object.keys(ports),transpileEts(fs.readFileSync(path.join(dir,file),'utf8'),{fileName:file})+'\nreturn {'+names+'};')(...Object.values(ports));
 if(result.BootCoordinator)result.BootCoordinator.configureNativeReleaseHealth({prepare:async()=>({consumeAndCommit:publish=>publish()}),acknowledge:async()=>({consumeAndCommit:publish=>publish()})});
 return result;
}
const policy=load('BootPolicy.ets','validateLedger,rotate,publicState,assertBoot,startRelease,finishRelease,startScopedRelease,cancelRelease,prepareHealth,ackCancellation,ackHealth,ackFailure');
const util={generateRandomUUID:()=>crypto.randomUUID(),TextEncoder:class{encodeInto(s){return new TextEncoder().encode(s)}},TextDecoder:class{constructor(_,opts){this.d=new TextDecoder('utf-8',{...opts,ignoreBOM:!opts?.ignoreBOM})}decodeWithStream(b){return this.d.decode(b)}decodeToString(b){return this.d.decode(b)}}};
const keys=new Map();class HuksStateSeal{constructor(app,boot){assert.equal(boot,true);this.app=app}async hasKey(){return keys.has(this.app)}async seal(_,p){if(!keys.has(this.app))keys.set(this.app,crypto.randomBytes(32));return crypto.createHmac('sha256',keys.get(this.app)).update('foundation-native-boot-v1\0'+this.app+'\0'+p).digest('base64')}async verifySeal(_,p,t){return keys.has(this.app)&&await this.seal(_,p)===t}}
const nativeFs={OpenMode:{CREATE:fs.constants.O_CREAT,READ_WRITE:fs.constants.O_RDWR,READ_ONLY:fs.constants.O_RDONLY,WRITE_ONLY:fs.constants.O_WRONLY,NOFOLLOW:fs.constants.O_NOFOLLOW,DIR:fs.constants.O_DIRECTORY},accessSync:p=>fs.existsSync(p),mkdirSync:fs.mkdirSync,lstatSync:fs.lstatSync,openSync:(p,f)=>({fd:fs.openSync(p,f,0o600),tryLock(){},unlock(){}}),closeSync:f=>fs.closeSync(f.fd),readSync:(fd,b)=>fs.readSync(fd,new Uint8Array(b)),writeSync:(fd,b)=>fs.writeSync(fd,new Uint8Array(b)),fsyncSync:fs.fsyncSync,unlinkSync:fs.unlinkSync,renameSync:fs.renameSync};
let updateTime=1,elapsed=1000;const ports={...policy,defaultSecurityErrorFactory:(code,message)=>Object.assign(new Error(message),{code}),systemDateTime:{TimeType:{STARTUP:0},getUptime:()=>elapsed},fs:nativeFs,util,HuksStateSeal,UITurboModule:class{},bundleManager:{BundleFlag:{GET_BUNDLE_INFO_DEFAULT:0},getBundleInfoForSelf:async()=>({name:'test',versionCode:1,versionName:'1.0.0',installTime:1,updateTime})}};
const root=fs.mkdtempSync(path.join(os.tmpdir(),'harmony-boot-'));const context={filesDir:root,abilityInfo:{bundleName:'test'}};const read=()=>JSON.parse(JSON.parse(fs.readFileSync(path.join(root,'foundation-boot/ledger.json'))).payload);
(async()=>{
 let {BootCoordinator:C,FoundationBoot:N}=load('FoundationBoot.ets','BootCoordinator,FoundationBoot',ports);
 let state=await C.begin(context);assert.equal(state.hostPending,true);assert.equal(state.hostFailures,0);let first=new N();const firstState=await first.getState();assert.equal(firstState.bootId,state.bootId);assert.deepEqual(await first.getState(),firstState);
 for(let count=1;count<=3;count++){const next=new N();state=await next.getState();assert.equal(state.hostFailures,count);assert.equal(state.recoveryRequired,count>=3);}
 await assert.rejects(first.markHostReady(firstState.bootId));await assert.rejects(first.getState());assert.equal(read().hostPending,false);
 state=await C.retry();assert.equal(state.hostFailures,0);assert.equal(state.hostPending,true);first=new N();state=await first.getState();await first.markHostReady(state.bootId);assert.equal(read().hostPending,false);
 const releaseId='r-'+'a'.repeat(64);for(let count=1;count<=3;count++){
  state=await first.getState();await first.beginRelease(state.bootId,releaseId,'launch-'+count,count);await assert.rejects(first.markRelease(state.bootId,releaseId,'wrong',count,true));
  first=new N();state=await first.getState();assert.equal(read().releaseFailures[releaseId].count,count);await first.markHostReady(state.bootId);
 }
 assert(state.blockedReleaseIds.includes(releaseId));await assert.rejects(first.beginRelease(state.bootId,releaseId,'blocked',4));
 const other='r-'+'b'.repeat(64);await first.beginRelease(state.bootId,other,'good',1);await assert.rejects(first.markRelease(state.bootId,other,'good',1,true),/E_NATIVE_HEALTH_ATTEMPT/);assert.equal(read().releasePending.launchId,'good');await first.markRelease(state.bootId,other,'good',1,false);assert.equal(read().releasePending,null);
 // Actual new native coordinator journal. Only OHOS clock/HUKS/flock ports are mocked.
 const healthy='r-'+'c'.repeat(64),scopeKey='d'.repeat(64);
 const origin=state.bootId;
 await first.beginReleaseScoped(origin,healthy,'native-health-1',5,scopeKey);
 await first.prepareReleaseHealth(origin,healthy,'native-health-1',5,scopeKey);
 let journal=await first.getReleaseHealth(origin,scopeKey);assert.equal(journal.kind,'healthy');assert.equal(journal.status,'pending');assert.equal(read().releasePending,null);
 await assert.rejects(first.cancelRelease(origin,healthy,'native-health-1',5));
 ({BootCoordinator:C,FoundationBoot:N}=load('FoundationBoot.ets','BootCoordinator,FoundationBoot',ports));
 state=await C.begin(context);first=new N();state=await first.getState();await first.markHostReady(state.bootId);
 assert.equal(read().releaseFailures[healthy],undefined);assert.equal((await first.getReleaseHealth(state.bootId,scopeKey)).bootId,origin);
 await assert.rejects(first.ackReleaseHealth(state.bootId,'e'.repeat(64),healthy,'native-health-1',5,origin));
 await first.ackReleaseHealth(state.bootId,scopeKey,healthy,'native-health-1',5,origin);journal=await first.getReleaseHealth(state.bootId,scopeKey);assert.equal(journal.status,'acknowledged');
 // A native ACK survives another process restart; next scoped begin consumes it.
 ({BootCoordinator:C,FoundationBoot:N}=load('FoundationBoot.ets','BootCoordinator,FoundationBoot',ports));
 state=await C.begin(context);first=new N();state=await first.getState();await first.markHostReady(state.bootId);
 assert.equal((await first.getReleaseHealth(state.bootId,scopeKey)).status,'acknowledged');
 await first.beginReleaseScoped(state.bootId,healthy,'native-cancel-2',6,scopeKey);assert.equal(await first.getReleaseHealth(state.bootId,scopeKey),null);
 await first.cancelRelease(state.bootId,healthy,'native-cancel-2',6);const cancelled=await first.getPolicyCancellation(state.bootId,scopeKey);assert.equal(cancelled.status,'pending');
 const cancelledBoot=state.bootId;
 ({BootCoordinator:C,FoundationBoot:N}=load('FoundationBoot.ets','BootCoordinator,FoundationBoot',ports));
 state=await C.begin(context);first=new N();state=await first.getState();await first.markHostReady(state.bootId);assert.equal(read().releaseFailures[healthy],undefined);
 await first.ackPolicyCancellation(state.bootId,scopeKey,healthy,'native-cancel-2',6,cancelledBoot);
 await first.beginReleaseScoped(state.bootId,healthy,'native-expired-3',7,scopeKey);elapsed+=15001;
 await assert.rejects(first.prepareReleaseHealth(state.bootId,healthy,'native-expired-3',7,scopeKey));assert.equal(read().healthCommit,null);assert.equal(read().releasePending.launchId,'native-expired-3');
 // A deadline rejection is not converted to a healthy journal; cold boot records the attempt once.
 ({BootCoordinator:C,FoundationBoot:N}=load('FoundationBoot.ets','BootCoordinator,FoundationBoot',ports));
 state=await C.begin(context);first=new N();state=await first.getState();await first.markHostReady(state.bootId);assert.equal(read().releaseFailures[healthy].count,1);
 // Re-evaluate coordinator to simulate native process death. Same version + new updateTime changes binary identity.
 updateTime=2;({BootCoordinator:C,FoundationBoot:N}=load('FoundationBoot.ets','BootCoordinator,FoundationBoot',ports));state=await C.begin(context);assert.equal(state.hostFailures,0);assert(read().binaryId.endsWith(':2'));assert(state.blockedReleaseIds.includes(releaseId));
 const file=path.join(root,'foundation-boot/ledger.json'),good=fs.readFileSync(file);fs.writeFileSync(file,'{bad');state=await C.state();assert.equal(state.reason,'storage-unavailable');assert.equal((await C.retry()).recoveryRequired,true);assert.equal(fs.readFileSync(file,'utf8'),'{bad');
 fs.writeFileSync(file,good);keys.clear();({BootCoordinator:C}=load('FoundationBoot.ets','BootCoordinator',ports));state=await C.begin(context);assert.equal(state.reason,'storage-unavailable');assert.equal(keys.size,0);assert.deepEqual(fs.readFileSync(file),good);
 const bad=read();const binaryChange=JSON.parse(JSON.stringify(bad));binaryChange.hostFailures=2;binaryChange.hostPending=true;policy.rotate(binaryChange,'same-version-new-install','new-boot',Date.now());assert.equal(binaryChange.hostFailures,0);
for(const mutation of [{revision:-1},{hostFailures:101},{releaseFailures:{bad:{count:1,updatedAt:1}}},{extra:1}])assert.throws(()=>policy.validateLedger({...bad,...mutation}));
 keys.set('test',crypto.randomBytes(32));fs.unlinkSync(file);({BootCoordinator:C}=load('FoundationBoot.ets','BootCoordinator',ports));assert.equal((await C.begin(context)).reason,'storage-unavailable');assert.equal(fs.existsSync(file),false);
 console.log('PASS actual ArkTS boot policy+sealed filesystem coordinator: realm/cold rotation, threshold3, stale epochs, release blocking, explicit retry preserving data, same-version update identity, malformed/key-loss fail-closed. healthy/cancel journals, deadline and cold ACK; HUKS/flock/monotonic-clock ports mocked; no device claim.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
