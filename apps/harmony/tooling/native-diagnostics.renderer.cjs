// Actual RN components with controlled native calls. No screenshot/device claims.
const React=require('react');
const {create,act}=require('react-test-renderer');
const mockNative=new Map(),mockRegistrations=new Map();
jest.mock('react-native',()=>({View:'View',SafeAreaView:'SafeAreaView',Text:'Text',Image:'Image',Button:'Button',TextInput:'TextInput',ScrollView:'ScrollView',TurboModuleRegistry:{getEnforcing:name=>{if(!mockNative.has(name))throw Error('missing mocked native');return mockNative.get(name);}},AppRegistry:{registerComponent:(name,get)=>mockRegistrations.set(name,get())}}));
jest.mock('react-native-url-polyfill/auto',()=>({}));
jest.mock('../BootHost',()=>({markHarmonyHostReady:jest.fn(async()=>{})}));
jest.mock('../modules/ResourceSample',()=>({ResourceSample:()=>React.createElement('Text',null,'Synthetic resource sample')}));
jest.mock('../modules/LocalModuleResourceSample',()=>({LocalModuleResourceSample:()=>null}));
jest.mock('../harmony/entry/src/main/js/HarmonyReleasePreparation.ts',()=>({createHarmonyReleaseHost:jest.fn(async()=>({snapshot:()=>({status:'disabled'}),dispose:async()=>{}}))}));
jest.mock('../harmony/entry/src/main/js/HarmonyReleaseExecution.ts',()=>({createHarmonyReleaseExecution:jest.fn()}));
jest.mock('../release/release-host-config.json',()=>({enabled:true}));
const {NativeDiagnostics}=require('../NativeDiagnostics');
const {markHarmonyHostReady}=require('../BootHost');
const {createHarmonyReleaseExecution}=require('../harmony/entry/src/main/js/HarmonyReleaseExecution.ts');
const policy=require('../release/release-host-config.json');
global.IS_REACT_ACT_ENVIRONMENT=true;
const trees=[];
let mockHost;
beforeEach(()=>{
 mockNative.clear();mockHost={launch:jest.fn(async()=>null),retire:jest.fn(async()=>{}),dispose:jest.fn(async()=>{}),resource:jest.fn(async()=>({uri:'file:///safe'}))};
 createHarmonyReleaseExecution.mockResolvedValue(mockHost);policy.enabled=true;
 mockNative.set('FoundationAppInfo',{getInfo:async()=>({installationId:'synthetic-installation'})});
 mockNative.set('FoundationLifecycle',{getSnapshot:async()=>({realmId:'synthetic-realm'})});
 for(const name of ['FoundationFiles','FoundationSecurity','FoundationNetwork','FoundationReleaseRuntime'])mockNative.set(name,{});
});
afterEach(async()=>{for(const tree of trees.splice(0))await act(async()=>tree.unmount());jest.clearAllMocks();});
async function render(Component){let tree;await act(async()=>{tree=create(React.createElement(Component));});trees.push(tree);return tree;}
const find=(tree,id)=>tree.root.findByProps({testID:id});
const result=tree=>find(tree,'native-diagnostics-result').props.children;
const button=(tree,title)=>tree.root.findAllByType('Button').find(n=>n.props.title===title);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('actual diagnostics owns bounded actions and independent selectable persistent result; all 13 actions are reachable in the list',async()=>{
 const tree=await render(NativeDiagnostics),root=find(tree,'native-diagnostics'),actions=find(tree,'native-diagnostics-actions'),output=find(tree,'native-diagnostics-result-scroll');
 expect(root.props.style.flex).toBe(1);expect(actions.type).toBe('ScrollView');expect(actions.props.style.flex).toBe(1);expect(actions.findAllByType('Button')).toHaveLength(13);expect(output.parent).toBe(actions.parent);expect(output.props.style.maxHeight).toBe(120);expect(find(tree,'native-diagnostics-result').props.selectable).toBe(true);expect(result(tree)).toContain('not executed');
});
test('actual diagnostics same-tick double click and different actions share a physical pending lock',async()=>{
 const task=deferred(),request=jest.fn(()=>task.promise);mockNative.set('FoundationNetwork',{request});
 const debug=jest.fn(async()=>({supported:true}));mockNative.set('FoundationDebug',{getCapabilities:debug});
 const tree=await render(NativeDiagnostics),start=button(tree,'Network request').props.onPress,other=button(tree,'Debug capabilities').props.onPress;
 let pending;await act(async()=>{pending=start();start();other();});expect(request).toHaveBeenCalledTimes(1);expect(debug).not.toHaveBeenCalled();for(const b of tree.root.findAllByType('Button'))expect(b.props.disabled).toBe(true);expect(find(tree,'native-diagnostics-url').props.editable).toBe(false);expect(result(tree)).toBe('Running…');
 await act(async()=>{task.resolve({status:200,bodyText:'hello'});await pending;});expect(result(tree)).toBe('Native HTTP 200, 5 text characters');for(const b of tree.root.findAllByType('Button'))expect(b.props.disabled).toBe(false);
});
test('actual diagnostics errors expose only bounded code and no native private message; a later operation can run',async()=>{
 const request=jest.fn().mockRejectedValueOnce(Object.assign(Error('private credential /data/secret?token=xyz'),{code:'E_NETWORK'})).mockResolvedValueOnce({status:204,bodyText:''});mockNative.set('FoundationNetwork',{request});const tree=await render(NativeDiagnostics);
 await act(async()=>button(tree,'Network request').props.onPress());expect(result(tree)).toBe('FAIL E_NETWORK');expect(JSON.stringify(tree.toJSON())).not.toContain('credential');await act(async()=>button(tree,'Network request').props.onPress());expect(result(tree)).toBe('Native HTTP 204, 0 text characters');
});
test('actual diagnostics long native capabilities text is bounded visibly',async()=>{
 mockNative.set('FoundationDebug',{getCapabilities:async()=>({long:'x'.repeat(4000)})});const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'Debug capabilities').props.onPress());expect(result(tree).length).toBeLessThanOrEqual(2048);expect(result(tree)).toContain('[result truncated]');
});
test('actual diagnostics malformed error code cannot leak through the fallback',async()=>{
 mockNative.set('FoundationDebug',{getCapabilities:async()=>{throw {code:'token=private',message:'sensitive'};}});const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'Debug capabilities').props.onPress());expect(result(tree)).toBe('FAIL E_DIAGNOSTIC');
});
test('actual diagnostics native image completion after unmount does not update image or result',async()=>{
 const setCalls=[],original=React.useState,spy=jest.spyOn(React,'useState').mockImplementation(initial=>{const [value,set]=original(initial);return [value,next=>{setCalls.push(next);set(next);}];});
 try{const task=deferred();mockNative.set('FoundationImage',{resolve:()=>task.promise});const tree=await render(NativeDiagnostics);let pending;await act(async()=>{pending=button(tree,'Private image resolve').props.onPress();});await act(async()=>tree.unmount());trees.splice(trees.indexOf(tree),1);const before=setCalls.length;await act(async()=>{task.resolve({uri:'file:///late'});await pending;});expect(tree.toJSON()).toBe(null);expect(setCalls.length).toBe(before);}finally{spy.mockRestore();}
});
test('actual HUKS button performs synthetic 0/1024/65536, oversize, overwrite/delete and idempotent cleanup from actual responses',async()=>{
 const values=new Map(),calls=[];mockNative.set('FoundationSecurity',{write:async(ns,key,value)=>{calls.push(['write',ns,key,value.length]);if(value.length>65536)throw {code:'E_STORAGE'};values.set(key,value);},read:async(ns,key)=>{calls.push(['read',ns,key]);return values.get(key)??null;},delete:async(ns,key)=>{calls.push(['delete',ns,key]);values.delete(key);}});const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(calls.filter(c=>c[0]==='write').map(c=>c[3])).toEqual([0,1024,65536,65537,16]);expect(calls.filter(c=>c[0]==='delete')).toHaveLength(2);expect(values.size).toBe(0);expect(result(tree)).toBe('HUKS 0/1024/65536 byte read/write/delete and limit passed');
});
test('actual HUKS failure remains primary when cleanup also fails; no successful text is fabricated',async()=>{
 mockNative.set('FoundationSecurity',{write:async()=>{throw {code:'E_STORAGE'};},delete:async()=>{throw {code:'E_CLEANUP'};}});const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS WRITE_0 E_STORAGE');
});
test('actual HUKS successful operations followed by cleanup failure report cleanup failure',async()=>{
 let value,deleted=0;mockNative.set('FoundationSecurity',{write:async(ns,key,next)=>{if(next.length>65536)throw {code:'E_STORAGE'};value=next;},read:async()=>value??null,delete:async()=>{deleted++;if(deleted===2)throw {code:'E_CLEANUP'};value=undefined;}});const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS CLEANUP E_CLEANUP');
});
test('actual index entry separates scrollable main resources from bounded diagnostics and preserves bootstrap',async()=>{
 require('../index');const Component=mockRegistrations.get('FoundationHarmony'),tree=await render(Component);const root=find(tree,'foundation-harmony-root'),content=find(tree,'foundation-main-content'),diagnostics=find(tree,'native-diagnostics');expect(root.props.style.flex).toBe(1);expect(root.props.style.justifyContent).toBeUndefined();expect(content.type).toBe('ScrollView');expect(content.props.style.flex).toBe(1);expect(content.parent===diagnostics.parent.parent).toBe(true);expect(content.findAllByProps({testID:'native-diagnostics'})).toHaveLength(0);expect(markHarmonyHostReady).toHaveBeenCalled();
});
const release=require('../release/base');
const ReleaseComponent=mockRegistrations.get('FoundationHarmony');
for(const id of ['module-a','module-b'])release.registerReleaseModule(id,'v1',()=>React.createElement('Text',{testID:id},'business module '+id));
test('actual release entry keeps loaded business modules and exit in main content separate from diagnostics, preserving launch/resource/retire/cleanup',async()=>{
 mockHost.launch.mockResolvedValue({version:'synthetic'});const tree=await render(ReleaseComponent);const content=find(tree,'foundation-main-content'),diagnostics=find(tree,'native-diagnostics');expect(content.type).toBe('ScrollView');expect(content.parent===diagnostics.parent.parent).toBe(true);for(const id of ['module-a','module-b'])expect(content.findByProps({testID:id})).toBeDefined();expect(content.findAllByProps({testID:'native-diagnostics-actions'})).toHaveLength(0);expect(mockHost.launch).toHaveBeenCalledWith(expect.any(AbortSignal));expect(createHarmonyReleaseExecution.mock.calls[0][0].installationId).toBe('synthetic-installation');await act(async()=>button(tree,'Exit release and replace realm').props.onPress());expect(mockHost.retire).toHaveBeenCalledWith('exit');await act(async()=>tree.unmount());trees.splice(trees.indexOf(tree),1);expect(mockHost.dispose).toHaveBeenCalledTimes(1);
});
test('actual release entry disabled config shows diagnostics and resources without launching business modules',async()=>{
 policy.enabled=false;const tree=await render(ReleaseComponent);expect(button(tree,'Exit release and replace realm')).toBeUndefined();expect(find(tree,'native-diagnostics')).toBeDefined();expect(createHarmonyReleaseExecution).not.toHaveBeenCalled();
});

test('actual HUKS oversize refusal with unrelated error code cannot count as a proven limit',async()=>{
 const values=new Map();mockNative.set('FoundationSecurity',{write:async(ns,key,value)=>{if(value.length>65536)throw {code:'E_TIMEOUT'};values.set(key,value);},read:async(ns,key)=>values.get(key)??null,delete:async(ns,key)=>values.delete(key)});const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS OVERSIZE E_TIMEOUT');expect(values.size).toBe(0);
});

function storageProvider(failureStage,error,cleanupError){
 const values=new Map();let reads=0,deletes=0,failed=false;
 const hit=stage=>{if(stage===failureStage){failed=true;throw error;}};
 return {
  async write(ns,key,value){const stage=value.length===0?'WRITE_0':value.length===1024?'WRITE_1024':value.length===65536?'WRITE_65536':value.length===65537?'OVERSIZE':'WRITE_PROBE';hit(stage);if(value.length>65536)throw {code:'E_STORAGE'};values.set(key,value);},
  async read(ns,key){hit(['READ_0','READ_1024','READ_65536','READ_PROBE','READ_DELETED'][reads++]);return values.get(key)??null;},
  async delete(ns,key){deletes++;if(failed&&cleanupError)throw cleanupError;hit(deletes===1?'DELETE':'CLEANUP');values.delete(key);}
 };
}
for(const stage of ['WRITE_0','READ_0','WRITE_1024','READ_1024','WRITE_65536','READ_65536','OVERSIZE','WRITE_PROBE','READ_PROBE','DELETE','READ_DELETED','CLEANUP']){
 test(`actual HUKS diagnostics identifies failed ${stage} without error message or credential data`,async()=>{
  const error={code:'E_SYNTHETIC',get message(){throw Error('private message must not be read');},get value(){throw Error('private value must not be read');},get key(){throw Error('private key must not be read');}};
  mockNative.set('FoundationSecurity',storageProvider(stage,error));const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe(`FAIL HUKS ${stage} E_SYNTHETIC`);
 });
}
test('actual HUKS missing native binding is identified as BIND with an opaque missing code',async()=>{
 mockNative.delete('FoundationSecurity');const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS BIND UNKNOWN');
});
for(const code of [401,'401',17620002,'17620002',0,99999999])test(`actual HUKS safely displays native numeric code ${String(code)} at the failed stage`,async()=>{
 mockNative.set('FoundationSecurity',storageProvider('WRITE_0',{code}));const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe(`FAIL HUKS WRITE_0 ${String(code)}`);
});
for(const code of [-1,1.5,Infinity,NaN,'token=private','000401','E_bad',undefined])test(`actual HUKS invalid or missing native code is opaque (${String(code)})`,async()=>{
 mockNative.set('FoundationSecurity',storageProvider('READ_0',{code}));const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS READ_0 UNKNOWN');
});
test('actual HUKS legacy string rejection exposes no string content or invented code',async()=>{
 mockNative.set('FoundationSecurity',storageProvider('WRITE_0','private credential/path?token=secret'));const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS WRITE_0 UNKNOWN');expect(JSON.stringify(tree.toJSON())).not.toContain('token=secret');
});
test('actual HUKS primary stage and code survive a different cleanup failure',async()=>{
 mockNative.set('FoundationSecurity',storageProvider('READ_1024',{code:17620002},{code:13900004}));const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS READ_1024 17620002');
});
test('actual HUKS native wrong read reports fixed mismatch code at the exact READ stage',async()=>{
 const provider=storageProvider();provider.read=async()=>null;mockNative.set('FoundationSecurity',provider);const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS READ_0 E_VALUE_MISMATCH');
});
test('actual HUKS accepted oversize reports an explicit OVERSIZE failure instead of a successful limit check',async()=>{
 const provider=storageProvider(),original=provider.write;provider.write=async(ns,key,value)=>{if(value.length===65537)return;return original(ns,key,value);};mockNative.set('FoundationSecurity',provider);const tree=await render(NativeDiagnostics);await act(async()=>button(tree,'HUKS 64 KiB check').props.onPress());expect(result(tree)).toBe('FAIL HUKS OVERSIZE E_LIMIT_ACCEPTED');
});
test('actual HUKS pending step shows bounded stage, keeps every action locked, and completes only after physical Promise settles',async()=>{
 const task=deferred(),provider=storageProvider(),write=provider.write;provider.write=async(ns,key,value)=>{if(value.length===65536)await task.promise;return write(ns,key,value);};mockNative.set('FoundationSecurity',provider);const tree=await render(NativeDiagnostics);let pending;await act(async()=>{pending=button(tree,'HUKS 64 KiB check').props.onPress();});expect(result(tree)).toBe('Running HUKS WRITE_65536');for(const b of tree.root.findAllByType('Button'))expect(b.props.disabled).toBe(true);await act(async()=>{task.resolve();await pending;});expect(result(tree)).toContain('limit passed');
});
test('actual HUKS pending completion after unmount publishes no Running stages, final result or busy state',async()=>{
 const setCalls=[],original=React.useState,spy=jest.spyOn(React,'useState').mockImplementation(initial=>{const [value,set]=original(initial);return [value,next=>{setCalls.push(next);set(next);}];});
 try{const task=deferred(),provider=storageProvider(),write=provider.write;provider.write=async(ns,key,value)=>{if(value.length===65536)await task.promise;return write(ns,key,value);};mockNative.set('FoundationSecurity',provider);const tree=await render(NativeDiagnostics);let pending;await act(async()=>{pending=button(tree,'HUKS 64 KiB check').props.onPress();});await act(async()=>tree.unmount());trees.splice(trees.indexOf(tree),1);const before=setCalls.length;await act(async()=>{task.resolve();await pending;});expect(setCalls.length).toBe(before);}finally{spy.mockRestore();}
});

// New lock caller cases exercise the actual button/async cleanup, not the OS implementation.
const clickLock=async tree=>{await act(async()=>button(tree,'OS file lock check').props.onPress());};
const lockError=code=>({code,get message(){throw Error('private message must not be read');},get path(){throw Error('private path must not be read');}});
test('actual OS lock only second E_TIMEOUT and successful physical release can pass',async()=>{
 const calls=[];mockNative.set('FoundationFiles',{acquireModuleLock:async(name,timeout)=>{calls.push(['acquire',name,timeout]);if(timeout===50)throw lockError('E_TIMEOUT');return 'opaque-first';},releaseModuleLock:async token=>calls.push(['release',token])});
 const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('OS lock contention passed');expect(calls[0][1]).toBe(calls[1][1]);expect(calls.map(c=>[c[0],c[2]])).toEqual([['acquire',100],['acquire',50],['release',undefined]]);expect(calls[2]).toEqual(['release','opaque-first']);
});
test('actual OS lock second accepted token is explicit failure and both returned tokens are released',async()=>{
 const release=jest.fn(async()=>{});let n=0;mockNative.set('FoundationFiles',{acquireModuleLock:async()=>['opaque-first','opaque-second'][n++],releaseModuleLock:release});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK SECOND E_LOCK_CONTENTION_ACCEPTED');expect(release.mock.calls).toEqual([['opaque-first'],['opaque-second']]);expect(result(tree)).not.toContain('opaque-');
});
test('actual OS lock first native refusal preserves FIRST code without attempting second or releasing nonexistent token',async()=>{
 const acquire=jest.fn(async()=>{throw lockError('E_FILE');}),release=jest.fn();mockNative.set('FoundationFiles',{acquireModuleLock:acquire,releaseModuleLock:release});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK FIRST E_FILE');expect(acquire).toHaveBeenCalledTimes(1);expect(release).not.toHaveBeenCalled();
});
test('actual OS lock missing binding is bounded BIND failure',async()=>{
 mockNative.delete('FoundationFiles');const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK BIND UNKNOWN');
});
for(const [code,expected] of [['E_FILE','E_FILE'],[13900034,'13900034'],['13900034','13900034'],['token=private','UNKNOWN']])test(`actual OS lock second non-timeout ${String(code)} is never contention pass`,async()=>{
 let n=0;const release=jest.fn(async()=>{});mockNative.set('FoundationFiles',{acquireModuleLock:async()=>{if(n++===0)return 'first';throw lockError(code);},releaseModuleLock:release});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe(`FAIL LOCK SECOND ${expected}`);expect(release).toHaveBeenCalledWith('first');expect(JSON.stringify(tree.toJSON())).not.toContain('token=private');
});
test('actual OS lock thrown string timeout is opaque and cannot prove native E_TIMEOUT',async()=>{
 let n=0;mockNative.set('FoundationFiles',{acquireModuleLock:async()=>{if(n++===0)return 'first';throw 'E_TIMEOUT private';},releaseModuleLock:async()=>{}});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK SECOND UNKNOWN');
});
test('actual OS lock throwing error code getter is opaque and still releases first',async()=>{
 let n=0;const release=jest.fn(async()=>{});mockNative.set('FoundationFiles',{acquireModuleLock:async()=>{if(n++===0)return 'first';throw {get code(){throw Error('secret');}};},releaseModuleLock:release});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK SECOND UNKNOWN');expect(release).toHaveBeenCalledTimes(1);
});
test('actual OS lock primary contention accepted survives first release failure and second cleanup still physically runs',async()=>{
 let n=0;const order=[];mockNative.set('FoundationFiles',{acquireModuleLock:async()=>['first','second'][n++],releaseModuleLock:async token=>{order.push(token);if(token==='first')throw lockError('E_OWNER');}});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(order).toEqual(['first','second']);expect(result(tree)).toBe('FAIL LOCK SECOND E_LOCK_CONTENTION_ACCEPTED; CLEANUP RELEASE_FIRST E_OWNER');
});
test('actual OS lock both cleanup failures remain bounded secondary facts without overwriting the primary',async()=>{
 let n=0;mockNative.set('FoundationFiles',{acquireModuleLock:async()=>['first','second'][n++],releaseModuleLock:async token=>{throw lockError(token==='first'?'E_OWNER':13900004);}});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK SECOND E_LOCK_CONTENTION_ACCEPTED; CLEANUP RELEASE_FIRST E_OWNER, RELEASE_SECOND 13900004');
});
test('actual OS lock expected contention followed by release failure is failure, never passed',async()=>{
 let n=0;mockNative.set('FoundationFiles',{acquireModuleLock:async()=>{if(n++===0)return 'first';throw lockError('E_TIMEOUT');},releaseModuleLock:async()=>{throw lockError('E_OWNER');}});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK RELEASE_FIRST E_OWNER');
});
test('actual OS lock malformed first token is reported and returned value is still offered for cleanup',async()=>{
 const release=jest.fn(async()=>{}),acquire=jest.fn(async()=>null);mockNative.set('FoundationFiles',{acquireModuleLock:acquire,releaseModuleLock:release});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK FIRST E_LOCK_TOKEN_INVALID');expect(acquire).toHaveBeenCalledTimes(1);expect(release).toHaveBeenCalledWith(null);
});
test('actual OS lock malformed second result does not suppress cleanup of either returned value',async()=>{
 let n=0;const release=jest.fn(async()=>{});mockNative.set('FoundationFiles',{acquireModuleLock:async()=>['first',''][n++],releaseModuleLock:release});const tree=await render(NativeDiagnostics);await clickLock(tree);expect(result(tree)).toBe('FAIL LOCK SECOND E_LOCK_TOKEN_INVALID');expect(release.mock.calls).toEqual([['first'],['']]);
});
test('actual OS lock accepted second result waits for both releases, even after first release failure',async()=>{
 let n=0;const second=deferred(),released=[];mockNative.set('FoundationFiles',{acquireModuleLock:async()=>['first','second'][n++],releaseModuleLock:async token=>{released.push(token);if(token==='first')throw lockError('E_OWNER');await second.promise;}});const tree=await render(NativeDiagnostics);let pending;await act(async()=>{pending=button(tree,'OS file lock check').props.onPress();});expect(released).toEqual(['first','second']);expect(result(tree)).toBe('Running LOCK RELEASE_SECOND');for(const b of tree.root.findAllByType('Button'))expect(b.props.disabled).toBe(true);await act(async()=>{second.resolve();await pending;});expect(result(tree)).toBe('FAIL LOCK SECOND E_LOCK_CONTENTION_ACCEPTED; CLEANUP RELEASE_FIRST E_OWNER');
});
test('actual OS lock expected refusal cannot finish until first release physically settles',async()=>{
 let n=0;const release=deferred();mockNative.set('FoundationFiles',{acquireModuleLock:async()=>{if(n++===0)return 'first';throw lockError('E_TIMEOUT');},releaseModuleLock:()=>release.promise});const tree=await render(NativeDiagnostics);let pending;await act(async()=>{pending=button(tree,'OS file lock check').props.onPress();});expect(result(tree)).toBe('Running LOCK RELEASE_FIRST');expect(button(tree,'OS file lock check').props.disabled).toBe(true);await act(async()=>{release.resolve();await pending;});expect(result(tree)).toBe('OS lock contention passed');
});
test('actual OS lock late second acquisition after unmount still releases both without state publication',async()=>{
 const sets=[],original=React.useState,spy=jest.spyOn(React,'useState').mockImplementation(initial=>{const [v,set]=original(initial);return [v,next=>{sets.push(next);set(next);}];});
 try{let n=0;const second=deferred(),release=jest.fn(async()=>{});mockNative.set('FoundationFiles',{acquireModuleLock:()=>n++===0?Promise.resolve('first'):second.promise,releaseModuleLock:release});const tree=await render(NativeDiagnostics);let pending;await act(async()=>{pending=button(tree,'OS file lock check').props.onPress();});await act(async()=>tree.unmount());trees.splice(trees.indexOf(tree),1);const before=sets.length;await act(async()=>{second.resolve('second');await pending;});expect(release.mock.calls).toEqual([['first'],['second']]);expect(sets.length).toBe(before);}finally{spy.mockRestore();}
});
test('actual OS lock repeats use a fresh owned name and do not reuse the old fixed leaked namespace',async()=>{
 const names=[];let n=0;mockNative.set('FoundationFiles',{acquireModuleLock:async(name)=>{names.push(name);if(n++%2===0)return 'first';throw lockError('E_TIMEOUT');},releaseModuleLock:async()=>{}});const tree=await render(NativeDiagnostics);await clickLock(tree);await clickLock(tree);expect(names[0]).toBe(names[1]);expect(names[2]).toBe(names[3]);expect(names[0]).not.toBe(names[2]);for(const name of names){expect(name).toMatch(/^diagnostic-lock-[0-9]+-[0-9]+$/);expect(name).not.toBe('diagnostic-lock');}expect(result(tree)).toBe('OS lock contention passed');
});

test('B1 actual base commits two empty native slots before deferred launch then mounts one noncollapsible module root in each exact slot',async()=>{
 const task=deferred();mockHost.launch.mockReturnValue(task.promise);const tree=await render(ReleaseComponent);
 for(const id of ['module-a','module-b']){const slot=tree.root.findByProps({nativeID:'foundation-release-slot-'+id});expect(slot.props.collapsable).toBe(false);expect(slot.children).toHaveLength(0);expect(tree.root.findAllByProps({nativeID:'foundation-release-root-'+id})).toHaveLength(0);}
 await act(async()=>{task.resolve({version:'synthetic'});await task.promise;});
 for(const id of ['module-a','module-b']){const slot=tree.root.findByProps({nativeID:'foundation-release-slot-'+id});const root=tree.root.findByProps({nativeID:'foundation-release-root-'+id});expect(root.props.collapsable).toBe(false);expect(root.parent).toBe(slot);expect(root.findByProps({testID:id})).toBeDefined();}
 expect(mockHost.launch).toHaveBeenCalledTimes(1);expect(find(tree,'native-diagnostics')).toBeDefined();
});
test('B1 disabled release keeps real empty native slots and does not invent module/draw/health readiness',async()=>{
 policy.enabled=false;const tree=await render(ReleaseComponent);for(const id of ['module-a','module-b'])expect(tree.root.findByProps({nativeID:'foundation-release-slot-'+id}).children).toHaveLength(0);expect(mockHost.launch).not.toHaveBeenCalled();expect(createHarmonyReleaseExecution).not.toHaveBeenCalled();expect(button(tree,'Exit release and replace realm')).toBeUndefined();
});
