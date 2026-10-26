// Actual library ArkTS/ETS exports executed with explicit RNOH, UUID and window
// OS ports. Host execution does not claim Harmony device or window evidence.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
const root=path.resolve(__dirname,'../../..'),library=path.join(root,'packages/foundation-native-lifecycle/harmony');
const native=path.join(root,'apps/harmony/harmony/entry/src/main');
const window={WindowStageEventType:{SHOWN:1,ACTIVE:2,INACTIVE:3,HIDDEN:4}};
const read=relative=>fs.readFileSync(path.join(library,relative),'utf8');
const code=source=>stripTypeScriptTypes(source.replace(/^import[^;]+;\s*/gm,''),{mode:'transform'});
function actual(){let id=0;class UITurboModule{constructor(ctx){this.ctx=ctx;}}
 return Function('UITurboModule','util','window',code(read('src/main/ets/FoundationLifecycle.ets')).replace(/\bexport\s+/g,'')+';return {HostLifecycle,FoundationLifecycle};')(UITurboModule,{generateRandomUUID:()=>`uuid-${++id}`},window);
}
function foreground(L,context,page={}){const stage={};L.registerStage(context,stage);L.ability(context,true);L.attachPage(context,page);L.stageEvent(context,stage,2);return {page,stage,lease:L.capture(context,page)};}
const context=(name='EntryAbility')=>({abilityInfo:{name}});
test('actual module, library public Index and old HostServices forward exactly the same native singleton',async()=>{
 const url=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
 const ports=url(`let id=0; export class UITurboModule {constructor(ctx){this.ctx=ctx;}} export class RNOHPackage {constructor(ctx){this.ctx=ctx;}} export const util={generateRandomUUID:()=> 'export-test-'+(++id)}; export const window=${JSON.stringify(window)};`);
 const core=url(`import {UITurboModule,util,window} from '${ports}';\n`+code(read('src/main/ets/FoundationLifecycle.ets')));
 const packageUrl=url(`import {RNOHPackage} from '${ports}'; import {FoundationLifecycle} from '${core}';\n`+code(read('src/main/ets/FoundationLifecyclePackage.ets')));
 const index=url(read('Index.ets').replace('./src/main/ets/FoundationLifecyclePackage',packageUrl).replace('./src/main/ets/FoundationLifecycle',core).replace(/HostLease, /,'').replace(/, Protocol as LifecycleProtocol, LifecycleInformation/,''));
 const appInfo=url('export class FoundationAppInfo {}');
 const forward=fs.readFileSync(path.join(native,'ets/foundation/FoundationHostServices.ets'),'utf8');
 assert.equal(forward,"export { HostLease, HostLifecycle, FoundationLifecycle } from '@foundation/native-lifecycle';\nexport { FoundationAppInfo } from '@foundation/native-app-info';\n");
 const old=url(forward.replace('@foundation/native-lifecycle',index).replace('@foundation/native-app-info',appInfo).replace('HostLease, ',''));
 const [direct,publicIndex,compat]=await Promise.all([import(core),import(index),import(old)]);
 assert.strictEqual(compat.HostLifecycle,publicIndex.HostLifecycle);assert.strictEqual(direct.HostLifecycle,compat.HostLifecycle);
 assert.strictEqual(compat.FoundationLifecycle,direct.FoundationLifecycle);
 const L=compat.HostLifecycle,c=context(),f=foreground(L,c),events=[];
 const provider=new publicIndex.FoundationLifecyclePackage({});const map=provider.getUITurboModuleFactoryByNameMap();assert.deepEqual([...map.keys()],['FoundationLifecycle']);
 const instance=map.get('FoundationLifecycle')({rnInstance:{emitDeviceEvent:(name,event)=>events.push({name,event})}});instance.addListener('FoundationLifecycle');
 assert.equal((await instance.getSnapshot({protocolVersion:1})).processId,direct.HostLifecycle.processId);
 direct.HostLifecycle.stageEvent(c,f.stage,3);assert.throws(()=>publicIndex.HostLifecycle.assert(f.lease),/E_BACKGROUND/);
 assert.equal(events.length,1);assert.equal(events[0].event.appState,'inactive');instance.__onDestroy__();assert.equal(L.listeners.size,0);
});
test('actual owner generation revokes synchronously before observer/event delivery and isolates equal-name abilities',()=>{
 const {HostLifecycle:L}=actual(),a=context(),b=context(),fa=foreground(L,a),fb=foreground(L,b),calls=[];
 const unsubscribe=L.observe(a,()=>{calls.push('observer');assert.throws(()=>L.assert(fa.lease),/E_BACKGROUND/);L.assert(fb.lease);});
 L.listeners.add(()=>{calls.push('event');assert.throws(()=>L.assert(fa.lease),/E_BACKGROUND/)});
 L.stageEvent(a,fa.stage,3);assert.deepEqual(calls,['observer']);L.ability(a,false);assert.equal(L.foreground.has('EntryAbility'),true);L.assert(fb.lease);
 unsubscribe();L.ability(b,false);assert.equal(L.foreground.size,0);assert.equal(L.state,'background');assert.equal(calls.at(-1),'event');
});
test('actual changed() isolates throwing observers and listeners without rescuing stale stage/page leases',()=>{
 const {HostLifecycle:L}=actual(),c=context(),f=foreground(L,c),seen=[];
 L.observe(c,()=>{throw Error('observer')});L.observe(c,()=>seen.push('after-throw'));
 L.listeners.add(()=>{throw Error('event')});L.listeners.add(()=>seen.push('event-after-throw'));
 L.detachPage(c,f.page);assert.throws(()=>L.assert(f.lease),/E_BACKGROUND/);assert.throws(()=>L.capture(c,f.page),/E_BACKGROUND/);assert.deepEqual(seen,['after-throw']);
 L.unregisterStage(c,f.stage);assert.equal(L.state,'background');assert.deepEqual(seen,['after-throw','after-throw','event-after-throw']);
 const replacement={};L.registerStage(c,replacement);L.ability(c,true);L.attachPage(c,f.page);L.stageEvent(c,f.stage,2);L.unregisterStage(c,f.stage);assert.throws(()=>L.capture(c,f.page),/E_BACKGROUND/);
 L.stageEvent(c,replacement,2);L.assert(L.capture(c,f.page));assert.throws(()=>L.assert(f.lease),/E_BACKGROUND/);
});
test('actual native event sequence is per realm, processId is shared, bad subscription counts and destruction preserve behavior',async()=>{
 const {HostLifecycle:L,FoundationLifecycle:M}=actual(),one=[],two=[];
 const a=new M({rnInstance:{emitDeviceEvent:(name,event)=>one.push(event)}}),b=new M({rnInstance:{emitDeviceEvent:(name,event)=>two.push(event)}});
 const sa=await a.getSnapshot({protocolVersion:1}),sb=await b.getSnapshot({protocolVersion:1});assert.equal(sa.processId,sb.processId);assert.notEqual(sa.realmId,sb.realmId);assert.equal(sa.appState,'inactive');assert.equal(sa.sequence,0);
 a.addListener('wrong');L.emit('lowMemory');assert.equal(one.length,0);a.addListener('FoundationLifecycle');a.addListener('FoundationLifecycle');b.addListener('FoundationLifecycle');
 for(const count of [-1,NaN,Infinity,0.5])a.removeListeners(count);
 L.emit('lowMemory');assert.equal(one.length,1);assert.equal(one[0].sequence,2);assert.equal(two[0].sequence,2);assert.equal(typeof one[0].timestamp,'number');
 a.removeListeners(1);L.emit('lowMemory');assert.equal(one.length,2);a.removeListeners(50);L.emit('lowMemory');assert.equal(one.length,2);assert.equal((await a.getSnapshot({protocolVersion:1})).sequence,4);
 a.__onDestroy__();a.__onDestroy__();a.addListener('FoundationLifecycle');L.emit('lowMemory');assert.equal(one.length,2);await assert.rejects(a.getSnapshot({protocolVersion:1}),/E_DISPOSED/);b.__onDestroy__();assert.equal(L.listeners.size,0);
});
test('actual protocol is exact and rejected before closed-state lookup',async()=>{
 const {FoundationLifecycle:M}=actual(),m=new M({rnInstance:{emitDeviceEvent(){}}});
 for(const input of [null,{}, {protocolVersion:2},{protocolVersion:'1'},{protocolVersion:true},{protocolVersion:1,extra:true}])await assert.rejects(m.getSnapshot(input),e=>e.message==='E_UNSUPPORTED'&&e.code===undefined);
 m.__onDestroy__();await assert.rejects(m.getSnapshot({protocolVersion:2}),/E_UNSUPPORTED/);await assert.rejects(m.getSnapshot({protocolVersion:1}),/E_DISPOSED/);
});
test('actual composed ETS/C++ registration owns exactly three methods and no legacy duplicate',()=>{
 const header=read('src/main/cpp/FoundationLifecyclePackage.h');
 assert.deepEqual([...header.matchAll(/ARK_(ASYNC_)?METHOD_METADATA\((\w+),(\d+)\)/g)].map(m=>[!!m[1],m[2],Number(m[3])]),[[true,'getSnapshot',1],[false,'addListener',1],[false,'removeListeners',1]]);
 assert.deepEqual([...header.matchAll(/name\s*==\s*"(\w+)"/g)].map(m=>m[1]),['FoundationLifecycle']);assert(header.includes('return nullptr;'));
 const cpp=fs.readFileSync(path.join(native,'cpp/PackageProvider.cpp'),'utf8'),ets=fs.readFileSync(path.join(native,'ets/PackageProvider.ets'),'utf8');
 assert.equal(cpp.split('std::make_shared<foundation::lifecycle::LifecyclePackage>').length-1,1);assert.equal(ets.split('new FoundationLifecyclePackage(').length-1,1);
 assert(!fs.readFileSync(path.join(native,'cpp/FoundationPackage.h'),'utf8').includes('FoundationLifecycle'));
 assert(!fs.readFileSync(path.join(native,'ets/foundation/FoundationPackage.ets'),'utf8').includes('FoundationLifecycle'));
 for(const file of ['ets/entryability/FoundationBaseAbility.ets','ets/foundation/HarmonyReleaseRealm.ets'])assert.match(fs.readFileSync(path.join(native,file),'utf8'),/import \{ HostLifecycle(?:, HostLease)? \} from '[^']*FoundationHostServices';/);
 const appStore=fs.readFileSync(path.join(root,'packages/foundation-native-app-store/harmony/src/main/ets/FoundationAppStore.ets'),'utf8');
 assert.match(appStore,/import \{ HostLifecycle \} from ["']@foundation\/native-lifecycle["']/);
 const appStoreForward=fs.readFileSync(path.join(native,'ets/foundation/FoundationAppStore.ets'),'utf8');
 assert.match(appStoreForward,/export \{ FoundationAppStore \} from ["']@foundation\/native-app-store["']/);
 assert(!appStoreForward.includes('class FoundationAppStore'));
});
function permissions(L,ctx){
 class Base{constructor(ctx){this.ctx=ctx;}}
 let status=1,finish,calls=0;
 const manager={getSelfPermissionStatus:()=>status,requestPermissionsFromUser:()=>{calls++;return new Promise(resolve=>{finish=()=>{status=0;resolve({authResults:[0]})}})}};
 const access={PermissionStatus:{GRANTED:0,NOT_DETERMINED:1,DENIED:2,RESTRICTED:3},createAtManager:()=>manager};
 const permissionRoot=path.join(root,'packages/foundation-native-permissions/harmony/src/main/ets');
 const configuration=code(fs.readFileSync(path.join(permissionRoot,'FoundationPermissionsConfiguration.ets'),'utf8')).replace(/\bexport\s+/g,'');
 const source=fs.readFileSync(path.join(permissionRoot,'FoundationPermissions.ets'),'utf8');
 const classes=Function('UITurboModule','HostLifecycle','access','camera',configuration+'\n'+code(source).replace(/\bexport\s+/g,'')+';FoundationPermissionsConfiguration.configure(PermissionCameraAvailability.SYSTEM_CAMERA);return {FoundationPermissions,FoundationPermissionBroker};')(Base,L,access,{getCameraManager:()=>({getSupportedCameras:()=>[{}]})});
 return {...classes,module:new classes.FoundationPermissions({uiAbilityContext:ctx}),calls:()=>calls,finish:()=>finish()};
}
const request=(requestId='one')=>({protocolVersion:1,permission:'camera',scene:'qr-scan',requestId,moduleId:'m',sessionId:'s'});
test('actual permission entry still requires current library foreground and actual native broker retains busy through cancellation',async()=>{
 const {HostLifecycle:L}=actual(),c=context(),f=foreground(L,c),p=permissions(L,c),m=p.module;
 L.stageEvent(c,f.stage,3);await assert.rejects(m.request(request()),/E_BACKGROUND/);assert.equal(p.calls(),0);
 L.stageEvent(c,f.stage,2);const pending=m.request(request());const rejected=assert.rejects(pending,/E_CANCELLED/);await new Promise(resolve=>setImmediate(resolve));assert.equal(p.FoundationPermissionBroker.busy,true);assert.equal(p.calls(),1);
 await assert.rejects(m.cancel({requestId:'one',moduleId:'other',sessionId:'s'}),/E_OWNER/);assert.equal(await m.cancel({requestId:'one',moduleId:'m',sessionId:'s'}),true);await rejected;
 await assert.rejects(m.request(request('two')),/E_BUSY/);assert.equal(p.FoundationPermissionBroker.busy,true);p.finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(p.FoundationPermissionBroker.busy,false);assert.equal((await m.getStatus({protocolVersion:1,permission:'camera'})).status,'granted');m.__onDestroy__();
});
test('actual permission context membership is still checked when another ability remains foreground; destroyed pending callback cannot revive bridge',async()=>{
 const {HostLifecycle:L}=actual(),c=context('EntryAbility'),other=context('OtherAbility'),f=foreground(L,c);foreground(L,other);
 const p=permissions(L,c);L.ability(c,false);assert.equal(L.state,'foreground');await assert.rejects(p.module.request(request()),/E_BACKGROUND/);assert.equal(p.calls(),0);
 L.ability(c,true);L.stageEvent(c,f.stage,2);const pending=p.module.request(request());const rejected=assert.rejects(pending,/E_DISPOSED/);await new Promise(resolve=>setImmediate(resolve));p.module.__onDestroy__();await rejected;assert.equal(p.FoundationPermissionBroker.busy,true);
 p.finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(p.FoundationPermissionBroker.busy,false);await assert.rejects(p.module.getStatus({protocolVersion:1,permission:'camera'}),/E_DISPOSED/);
});
