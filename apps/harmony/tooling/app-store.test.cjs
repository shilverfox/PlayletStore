// Host execution of the actual ArkTS guard and lifecycle code. Injected OS
// completion is intentionally not Harmony device or link-handler evidence.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
function provider(targets=[]){
 const raw=fs.readFileSync(path.join(__dirname,'../harmony/entry/src/main/ets/foundation/FoundationAppStore.ets'),'utf8').replace(/^import .*;\n/gm,'').replace(/export class/g,'class');
 const js=stripTypeScriptTypes(raw);
 class UITurboModule{constructor(ctx){this.ctx=ctx;}}
 const lifecycle={state:'foreground',foreground:new Set(['EntryAbility'])};
 const scope={appId:'playletstore',binaryAppId:'com.example.foundation',environment:'development',platform:'harmony',channel:'internal'};
 const Module=new Function('UITurboModule','HostLifecycle','appStoreScope','appStoreTargets',js+'\nreturn FoundationAppStore;')(UITurboModule,lifecycle,scope,targets.map(target=>({...scope,...target})));
 const calls=[];
 const module=new Module({uiAbilityContext:{abilityInfo:{name:'EntryAbility',bundleName:scope.binaryAppId},openLink:async(uri,options)=>{calls.push({uri,options});}}});
 const input={protocolVersion:1,...scope,targetId:'internal-page',uri:'https://releases.example.test/foundation'};
 return {module,lifecycle,calls,input};
}
test('actual ArkTS AppStore empty compiled targets is explicitly unsupported',async()=>{
 const {module,input,calls}=provider();
 await assert.rejects(module.openAppStore(input),error=>error.code==='E_UNSUPPORTED');
 assert.equal(calls.length,0);
 await assert.rejects(module.openAppStore({...input,extra:true}),error=>error.code==='E_INVALID_ARGUMENT');
 module.__onDestroy__();
 await assert.rejects(module.openAppStore(input),error=>error.code==='E_DISPOSED');
});
test('actual ArkTS AppStore binds full trusted scope and actual foreground ability before dispatch',async()=>{
 const {module,input,lifecycle,calls}=provider([{targetId:'internal-page',distribution:'internal',uri:'https://releases.example.test/foundation'}]);
 await assert.rejects(module.openAppStore({...input,binaryAppId:'other.app'}),error=>error.code==='E_TARGET_REJECTED');
 await assert.rejects(module.openAppStore({...input,uri:'https://other.example.test/'}),error=>error.code==='E_TARGET_REJECTED');
 lifecycle.state='background';
 await assert.rejects(module.openAppStore(input),error=>error.code==='E_BACKGROUND');
 lifecycle.state='foreground';lifecycle.foreground.clear();
 await assert.rejects(module.openAppStore(input),error=>error.code==='E_BACKGROUND');
 assert.equal(calls.length,0);
 lifecycle.foreground.add('EntryAbility');
 assert.deepEqual(await module.openAppStore(input),{schemaVersion:1,opened:true,platform:'harmony',channel:'internal',targetId:'internal-page'});
 assert.deepEqual(calls,[{uri:input.uri,options:{appLinkingOnly:false}}]);
});
test('actual ArkTS AppStore retains physical busy until completion and fences late destroy result',async()=>{
 const {module,input}=provider([{targetId:'internal-page',distribution:'internal',uri:'https://releases.example.test/foundation'}]);
 let finish;
 module.ctx.uiAbilityContext.openLink=()=>new Promise(resolve=>{finish=resolve;});
 const first=module.openAppStore(input);
 await assert.rejects(module.openAppStore(input),error=>error.code==='E_BUSY');
 module.__onDestroy__();finish();
 await assert.rejects(first,error=>error.code==='E_DISPOSED');
});
test('actual ArkTS AppStore has both native registry and async method metadata',()=>{
 const ark=fs.readFileSync(path.join(__dirname,'../harmony/entry/src/main/ets/foundation/FoundationPackage.ets'),'utf8');
 const cpp=fs.readFileSync(path.join(__dirname,'../harmony/entry/src/main/cpp/FoundationPackage.h'),'utf8');
 assert.match(ark,/\.set\('FoundationAppStore', \(ctx: UITurboModuleContext\) => new FoundationAppStore\(ctx\)\)/);
 assert.match(cpp,/if \(name == "FoundationAppStore"\) methodMap_ = \{ARK_ASYNC_METHOD_METADATA\(openAppStore,1\)\}/);
 const expected = [
  'FoundationAppStore', 'FoundationPermissions', 'FoundationConnectivity',
  'FoundationAppInfo', 'FoundationLifecycle', 'FoundationBoot',
  'FoundationBundleRuntime', 'FoundationImage', 'FoundationDebug',
  'FoundationNetwork', 'FoundationFiles', 'FoundationSecurity',
  'FoundationReleaseRuntime',
 ];
 const delegate = cpp.match(/class FoundationDelegate\b[\s\S]*?class FoundationPackage\b/);
 assert.ok(delegate, 'actual native delegate must exist');
 const dispatch = delegate[0].match(/if\s*\(([^()]+)\)\s*return std::make_shared<FoundationModule>\(ctx,\s*name\);\s*return nullptr;/);
 assert.ok(dispatch, 'native delegate must create the named module only for its explicit allowlist and reject unknown names');
 const names = dispatch[1].split(/\s*\|\|\s*/).map(term => {
  const match = term.match(/^name\s*==\s*"(Foundation[A-Za-z]+)"$/);
  assert.ok(match, 'delegate admission must be an exact module-name comparison');
  return match[1];
 });
 assert.equal(new Set(names).size, names.length, 'duplicate registry members are rejected');
 assert.deepEqual([...names].sort(), expected.sort(), 'full existing delegate registry and ReleaseRuntime must remain available, regardless of order');
});
