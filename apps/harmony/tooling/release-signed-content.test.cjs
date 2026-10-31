// ACTUAL authored ArkTS functions/classes. Native OS/RNOH/ledger ports are
// explicit host doubles; real Node P256/hash and shared schema are host evidence.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{stripTypeScriptTypes}=require('node:module');
const native=path.resolve(__dirname,'../harmony/entry/src/main/ets/foundation');
function load(name,names,bindings={}){const source=fs.readFileSync(path.join(native,name+'.ets'),'utf8').replace(/^import[^;]+;\s*/gm,'').replace(/\bexport\s+/g,'');return Function(...Object.keys(bindings),stripTypeScriptTypes(source,{mode:'transform'})+'\nreturn {'+names.join(',')+'};')(...Object.values(bindings));}
const plan=load('HarmonyReleasePlan',['releaseCanonical','releasePath','selectReleaseCombo','validateReleaseLayout','validateReleaseTicket','HARMONY_RELEASE_EXECUTION_READY']);
const {verifySignedReleaseContent:verify}=load('HarmonyReleaseSignedContent',['verifySignedReleaseContent'],plan);
const canonical=plan.releaseCanonical,hash=s=>crypto.createHash('sha256').update(s).digest('hex'),copy=v=>JSON.parse(JSON.stringify(v));
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
function fixture(){
 const release=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}),artifact=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}),pub=p=>p.publicKey.export({type:'spki',format:'der'}).toString('base64');
 const config={enabled:true,scope:{appId:'foundation-b2a-test',environment:'development',channel:'internal'},host:{platform:'harmony',engineId:'hermes-rnoh-0.84.4',bundleFormat:'metro-js',runtimeId:'harmony:sha256:'+'a'.repeat(64),runtimeScope:'build-inputs',basePackageFingerprint:'b'.repeat(64),sdkVersion:'1.0.0',sdkCapabilities:['network'],osApi:24},releasePublicKeys:{release:pub(release)},artifactPublicKeys:{artifact:pub(artifact)}};
 const layout={schemaVersion:1,base:'release/base.bundle.js',modules:['a','b'].map((moduleId,i)=>({moduleId,entry:'entry.js',dependsOn:i?['a']:[],imagePath:'image.png',fontPath:'font.ttf'}))};
 const sign=(p,pair,keyId)=>({algorithm:'ecdsa-p256-sha256',keyId,value:crypto.sign('sha256',Buffer.from(canonical(p)),pair.privateKey).toString('base64')});
 const artifacts=['a','b'].map((moduleId,i)=>{const m={schemaVersion:1,moduleId,moduleVersion:'1.0.0',buildId:'b2a-host',platform:'harmony',engineId:config.host.engineId,bundleFormat:'metro-js',runtimeId:config.host.runtimeId,runtimeScope:'build-inputs',basePackageFingerprint:config.host.basePackageFingerprint,sdkVersionRange:'^1.0.0',sdkCapabilities:['network'],routes:['/module-'+moduleId],entry:'entry.js',dependencies:i?{a:'1.0.0'}:{},osApiRange:{min:23,max:30},files:['entry.js','image.png','font.ttf'].map(p=>({path:p,size:4,sha256:hash(moduleId+'/'+p)}))};m.artifactId='sha256:'+hash(canonical(m));return {manifest:m,signature:sign(m,artifact,'artifact')};});
 const spec={schemaVersion:1,buildSource:'b2a-ci',variants:{harmony:{runtimeId:config.host.runtimeId,host:copy(config.host),artifacts:Object.fromEntries(artifacts.map(a=>[a.manifest.moduleId,a.manifest.artifactId]))}}};
 const combo={schemaVersion:1,...config.scope,generation:3,releaseId:'r-'+hash(canonical(spec)),platform:'harmony',runtimeId:config.host.runtimeId,spec,releaseSignature:null,artifacts};
 function resign(){for(const a of combo.artifacts){const {artifactId,...unsigned}=a.manifest;a.manifest.artifactId='sha256:'+hash(canonical(unsigned));a.signature=sign(a.manifest,artifact,'artifact');}combo.spec.variants.harmony.artifacts=Object.fromEntries(combo.artifacts.map(a=>[a.manifest.moduleId,a.manifest.artifactId]));combo.releaseId='r-'+hash(canonical(combo.spec));combo.releaseSignature=sign({schemaVersion:1,appId:combo.appId,environment:combo.environment,releaseId:combo.releaseId,spec:combo.spec},release,'release');}
 resign();let alive=true,checks=0,cryptoCalls=0;const guard=()=>{checks++;if(!alive)throw Error('E_STALE_REALM');};const nativeCrypto={sha256:async text=>{cryptoCalls++;return hash(text);},verify:async i=>{cryptoCalls++;return crypto.verify('sha256',Buffer.from(i.payload),{key:Buffer.from(i.publicKey,'base64'),type:'spki',format:'der'},Buffer.from(i.signature,'base64'));}};
 function input(realmId='native-epoch'){return {scopeKey:hash(canonical(config.scope)),ticket:{id:'native-launch',realmId,releaseId:combo.releaseId,generation:combo.generation,revision:2,moduleIds:['a','b']}};}
 function envelope(i=input()){return {seal:'explicit-host-local-ledger-port',state:{revision:2,launching:i.ticket,current:null,previous:null,records:{[combo.releaseId]:combo}}};}
 return {config,combo,layout,nativeCrypto,guard,input,envelope,resign,checks:()=>checks,cryptoCalls:()=>cryptoCalls,revoke:()=>{alive=false;}};
}
test('B2a actual native verifier validates the exact shared P256 frames and manifest identities',async()=>{
 const f=fixture(),shared=await import('../../../packages/module-contracts/artifact-manifest.mjs'),{createReleaseValidator}=await import('../../../packages/foundation-release-runtime/src/validator.ts');
 for(const a of f.combo.artifacts)shared.validateArtifactManifest(a.manifest);
 const verifier=keys=>({verify:async({payload,signature})=>f.nativeCrypto.verify({payload,signature:signature.value,algorithm:signature.algorithm,publicKey:keys[signature.keyId]})});
 const v=createReleaseValidator({scope:f.config.scope,host:{...f.config.host,osApi:23},releaseVerifier:verifier(f.config.releasePublicKeys),artifactVerifier:verifier(f.config.artifactPublicKeys),validateManifest:(m,h)=>{shared.assertHostCompatibility(m,h);return m;},digest:async s=>hash(s),trustedOrigins:['https://unused.example.invalid']});
 await v.verifyCached(f.combo);const result=await verify(f.combo,f.config,f.layout,23,f.nativeCrypto,f.guard);assert.deepEqual(result,f.combo);assert.notEqual(result,f.combo);assert.equal(f.cryptoCalls(),9);assert(f.checks()>=8);
});
const negatives={
 'unsigned or bad release signature':f=>f.combo.releaseSignature.value=Buffer.alloc(64,1).toString('base64'),
 'bad artifact signature':f=>f.combo.artifacts[0].signature.value=Buffer.alloc(64,2).toString('base64'),
 'release-id spec substitution':f=>f.combo.spec.buildSource='other',
 'immutable artifact-id substitution':f=>f.combo.artifacts[0].manifest.files[0].sha256='c'.repeat(64),
 'unknown release key':f=>f.combo.releaseSignature.keyId='other',
 'cross-environment':f=>f.combo.environment='production',
 'untrusted platform regex is rejected before construction':f=>f.combo.artifacts[0].manifest.platform='(a+)+',
 'wrong native host engine':f=>f.config.host.engineId='other',
 'manifest SDK incompatible':f=>{f.combo.artifacts[0].manifest.sdkVersionRange='>=2.0.0';f.resign();},
 'manifest actual OS API incompatible':f=>{f.combo.artifacts[0].manifest.osApiRange.min=24;f.resign();},
 'missing host capability':f=>{f.combo.artifacts[0].manifest.sdkCapabilities.push('camera');f.resign();},
 'dependency version mismatch':f=>{f.combo.artifacts[1].manifest.dependencies.a='2.0.0';f.resign();},
 'layout omits a signed dependency':f=>f.layout.modules[1].dependsOn=[],
 'layout entry differs from signed entry':f=>f.layout.modules[0].entry='other.js',
 'extra signed JS outside code-owned entry':f=>{f.combo.artifacts[0].manifest.files.push({path:'other.js',size:4,sha256:'a'.repeat(64)});f.resign();},
 'duplicate artifact module':f=>f.combo.artifacts[1]=copy(f.combo.artifacts[0]),
 'file-directory prefix collision':f=>{f.combo.artifacts[0].manifest.files.push({path:'entry.js/other',size:0,sha256:'a'.repeat(64)});f.resign();},
 'unexpected manifest field':f=>{f.combo.artifacts[0].manifest.untrusted=true;f.resign();},
 'non JSON Infinity never canonicalized to null':f=>f.combo.generation=Infinity,
 'unknown spec variant':f=>f.combo.spec.variants.unknown=copy(f.combo.spec.variants.harmony),
};
for(const[name,mutate]of Object.entries(negatives))test('actual B2a rejects '+name,async()=>{const f=fixture();mutate(f);await assert.rejects(verify(f.combo,f.config,f.layout,23,f.nativeCrypto,f.guard));});
test('actual old selectReleaseCombo accepts bad release/artifact signatures; new native crypto rejects both',async()=>{
 for(const field of ['release','artifact']){const f=fixture();if(field==='release')negatives['unsigned or bad release signature'](f);else negatives['bad artifact signature'](f);const input=f.input();assert.equal(plan.selectReleaseCombo(f.envelope(input),input,f.config,f.layout),f.combo);await assert.rejects(verify(f.combo,f.config,f.layout,23,f.nativeCrypto,f.guard),/SIGNATURE/);}
});
for(let boundary=1;boundary<=6;boundary++)test('native guard rejects retired owner after real crypto completion '+boundary,async()=>{
 const f=fixture();let n=0;const wrapped={sha256:async p=>{const v=await f.nativeCrypto.sha256(p);if(++n===boundary)f.revoke();return v;},verify:async p=>{const v=await f.nativeCrypto.verify(p);if(++n===boundary)f.revoke();return v;}};
 await assert.rejects(verify(f.combo,f.config,f.layout,23,wrapped,f.guard),/STALE_REALM/);assert.equal(n,boundary);
});
test('producer mutations during first awaited hash cannot replace captured combo/config/layout',async()=>{
 const f=fixture(),before=copy(f.combo),gate=deferred(),entered=deferred();let first=true;const wrapped={...f.nativeCrypto,sha256:async p=>{if(first){first=false;entered.resolve();await gate.promise;}return f.nativeCrypto.sha256(p);}};
 const promise=verify(f.combo,f.config,f.layout,23,wrapped,f.guard);await entered.promise;f.combo.generation=999;f.combo.artifacts[0].manifest.files[0].sha256='f'.repeat(64);f.config.releasePublicKeys={};f.layout.modules.reverse();gate.resolve();assert.deepEqual(await promise,before);
});
test('crypto failures and truthy non-boolean verdicts cannot return content',async()=>{
 const f=fixture();await assert.rejects(verify(f.combo,f.config,f.layout,23,{...f.nativeCrypto,verify:async()=>({valid:true})},f.guard),/SIGNATURE/);await assert.rejects(verify(f.combo,f.config,f.layout,23,{...f.nativeCrypto,sha256:async()=>{throw Error('host crypto rejection');}},f.guard),/crypto rejection/);
});
async function runtimeFixture(t){
 const f=fixture(),trace=[],lease={},util={generateRandomUUID:()=>crypto.randomUUID(),TextEncoder:class{encodeInto(s){return new TextEncoder().encode(s);}},TextDecoder:class{constructor(e,o){this.d=new TextDecoder(e,o);}decodeWithStream(b){return this.d.decode(b);}}};let live=true;
 const L={capture:()=>lease,assert:()=>{if(!live)throw Error('E_BACKGROUND');}};
 const {HarmonyReleaseRealm:R}=load('HarmonyReleaseRealm',['HarmonyReleaseRealm'],{util,HostLifecycle:L,ResourceJSBundleProvider:class{}});
 const state={bootId:'native-boot',recoveryRequired:false,blockedReleaseIds:[]};const boot={getState:async()=>({...state}),beginReleaseScoped:async()=>trace.push('forbidden-boot-begin'),markRelease:async()=>trace.push('forbidden-boot-health')};let envelope;
 const security={...f.nativeCrypto,verifySeal:async()=>true,read:async()=>canonical({schemaVersion:1,scopeKey:hash(canonical(f.config.scope)),installationId:'host-installation'})};
 const files={readText:async()=>canonical(envelope)};
 const instance={getTurboModule:n=>({FoundationBoot:boot,FoundationSecurity:security,FoundationFiles:files,FoundationAppInfo:{getInfo:async()=>({installationId:'host-installation'})}})[n],runJSBundle:async()=>trace.push('base-native-port'),getSurfaceHandleByAppKey:()=>undefined};
 const owner=new R({uiAbilityContext:{},destroyAndUnregisterRNInstance:async()=>{}},()=>{});await owner.start(async()=>instance);t.after(()=>owner.close());
 class UITurboModule{constructor(ctx){this.ctx=ctx;}}
 const {FoundationReleaseRuntime:N}=load('FoundationReleaseRuntime',['FoundationReleaseRuntime'],{...plan,HARMONY_RELEASE_EXECUTION_READY:true,HarmonyReleaseRealm:R,UITurboModule,util,verifySignedReleaseContent:verify,deviceInfo:{sdkApiVersion:23}});
 const n=new N({rnInstance:instance,uiAbilityContext:{resourceManager:{getRawFileContentSync:name=>new TextEncoder().encode(JSON.stringify(name==='harmony-release-config.json'?f.config:f.layout))}}});
 const claim=await n.claimRealm(),input=f.input(claim.realmId);envelope=f.envelope(input);
 return {...f,n,input,trace,security,state,refreshEnvelope:()=>{input.ticket.releaseId=f.combo.releaseId;envelope=f.envelope(input);},revokeNative:()=>{live=false;},rotateBoot:()=>{state.bootId='rotated-boot';}};
}
test('actual Runtime authority invokes native P256 and actual OS23, without draw or Boot health effects',async t=>{
 const f=await runtimeFixture(t);assert.deepEqual(await f.n.authority(f.input),f.combo);assert.equal(f.cryptoCalls(),9);assert.deepEqual(f.trace,['base-native-port']);
});
test('actual Runtime authority refuses locally sealed but release-signature-tampered content',async t=>{
 const f=await runtimeFixture(t);negatives['unsigned or bad release signature'](f);await assert.rejects(f.n.authority(f.input),/RELEASE_SIGNATURE/);assert.deepEqual(f.trace,['base-native-port']);
});
test('actual Runtime uses OS23 instead of compile-host24 compatibility metadata',async t=>{
 const f=await runtimeFixture(t);negatives['manifest actual OS API incompatible'](f);f.refreshEnvelope();await assert.rejects(f.n.authority(f.input),/OS_API/);assert.deepEqual(f.trace,['base-native-port']);
});
test('actual Runtime rejects background after awaited signature and never enters remote/Boot',async t=>{
 const f=await runtimeFixture(t),original=f.security.verify;f.security.verify=async input=>{const result=await original(input);f.revokeNative();return result;};await assert.rejects(f.n.authority(f.input),/BACKGROUND/);assert.deepEqual(f.trace,['base-native-port']);
});
test('actual Runtime rejects Boot rotation after completed content verification',async t=>{
 const f=await runtimeFixture(t),original=f.security.verify;let count=0;f.security.verify=async input=>{const result=await original(input);if(++count===3)f.rotateBoot();return result;};await assert.rejects(f.n.authority(f.input),/STALE_BOOT/);assert.deepEqual(f.trace,['base-native-port']);
});
test('actual Runtime rejects current Boot block introduced during final real artifact signature await',async t=>{
 const f=await runtimeFixture(t),verify=f.security.verify;let count=0;f.security.verify=async input=>{const result=await verify(input);if(++count===3)f.state.blockedReleaseIds=[f.combo.releaseId];return result;};await assert.rejects(f.n.authority(f.input),/E_STALE_BOOT/);assert.equal(count,3);assert.deepEqual(f.state.blockedReleaseIds,[f.combo.releaseId]);assert.deepEqual(f.trace,['base-native-port']);
});
test('existing cached signature frame does not become generation/channel/expiry Plan authorization',async()=>{
 const f=fixture(),signature=copy(f.combo.releaseSignature);f.combo.generation=900;f.combo.channel='other';f.config.scope.channel='other';const result=await verify(f.combo,f.config,f.layout,23,f.nativeCrypto,f.guard);assert.deepEqual(result.releaseSignature,signature);assert.equal(result.generation,900);assert.equal(result.channel,'other');assert.equal(Object.hasOwn(result,'nativePlanAuthority'),false);assert.equal(Object.hasOwn(result,'expiresAt'),false);
});
test('qualified native implementation is enabled while default trusted business policy and observation fixture remain disabled',()=>{
 assert.equal(plan.HARMONY_RELEASE_EXECUTION_READY,true);assert.equal(JSON.parse(fs.readFileSync(path.resolve(native,"../../../../../production/release-config.json"),"utf8")).enabled,false);const cpp=fs.readFileSync(path.resolve(native,'../../cpp/FoundationReleaseRender.cpp'),'utf8');assert.match(cpp,/constexpr bool kFormalRenderAuthorityReady\s*=\s*true/);assert.match(cpp,/constexpr bool kNativeObservationFixture\s*=\s*false/);
});
