// Node contract test: real shared controller/installer/signature/digest code,
// injected native ports. This intentionally does NOT prove RNOH/device execution.
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createControllerHost} from '../../../../modules/DebugControllerHost.js';
import {createArtifactManifest,canonicalJson} from '../../../../../../packages/module-contracts/artifact-manifest.mjs';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'harmony-contract-'));
const raw=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../main/resources/rawfile/modules');
for(const name of ['base.bundle.js','a.bundle.js','b.bundle.js'])fs.copyFileSync(path.join(raw,name),path.join(temp,name));
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const host={platform:'harmony',engineId:'hermes-contract-test',bundleFormat:'metro-js',runtimeId:'harmony:sha256:'+'1'.repeat(64),runtimeScope:'build-inputs',basePackageFingerprint:'2'.repeat(64),sdkVersion:'1.0.0',sdkCapabilities:[],osApi:24};
const {sdkVersion,osApi,...metadataHost}=host;
const manifest=createArtifactManifest(temp,{moduleId:'demo_harmony',moduleVersion:'1.0.0',buildId:'contract',...metadataHost,sdkVersionRange:'^1.0.0',routes:['/debug'],entry:'base.bundle.js',dependencies:{},osApiRange:{min:23}});
const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const publicBase64=publicKey.export({format:'der',type:'spki'}).toString('base64');
const envelope={manifest,signature:{algorithm:'ecdsa-p256-sha256',keyId:'test',value:crypto.sign('sha256',Buffer.from(canonicalJson(manifest)),privateKey).toString('base64')}};
const session={schemaVersion:1,sessionId:'contract_session',mode:'bundle',appId:'com.playlet.foundation.harmony',moduleId:manifest.moduleId,platform:'harmony',runtimeId:host.runtimeId,sdkVersionRange:'^1.0.0',expiresAt:Date.now()+120000,entryRoute:'/debug',artifactManifestUrl:'https://test.invalid/manifest.json'};
const link='foundation-debug://session?url='+encodeURIComponent('https://test.invalid/session.json');
const data=new Map(),dirs=new Set(),secure=new Map();
const put=(key,value)=>{data.set(key,Buffer.from(value));const parts=key.split('/');parts.pop();while(parts.length){dirs.add(parts.join('/'));parts.pop();}};
put('pointers/release/keep/active.json','sentinel');
let lock=0;
const files={
 acquireModuleLock:async()=>String(++lock),releaseModuleLock:async()=>{},
 mkdir:async p=>{if(dirs.has(p))throw Error('exists');dirs.add(p);},
 readText:async p=>data.has(p)?data.get(p).toString():null,
 writeTextAtomic:async(p,text)=>put(p,text),
 inspectFile:async p=>{const value=data.get(p);if(!value)throw Error('missing');return {size:value.length,sha256:hash(value)};},
 listChildren:async p=>{const out=new Map();for(const key of [...dirs,...data.keys()])if(key.startsWith(p+'/')){const name=key.slice(p.length+1).split('/')[0];out.set(name,{name,isDirectory:dirs.has(p+'/'+name)});}return [...out.values()];},
 removeTree:async p=>{for(const key of [...data.keys()])if(key===p||key.startsWith(p+'/'))data.delete(key);for(const key of [...dirs])if(key===p||key.startsWith(p+'/'))dirs.delete(key);},
 moveDirectory:async(a,b)=>{if(dirs.has(b))throw Error('destination exists');for(const key of [...dirs])if(key===a||key.startsWith(a+'/')){dirs.delete(key);dirs.add(b+key.slice(a.length));}for(const [key,value] of [...data])if(key.startsWith(a+'/')){data.delete(key);put(b+key.slice(a.length),value);}},
 clearDebugNamespace:async ns=>{assert.match(ns,/^debug\/[^/]+\/[^/]+$/);await files.removeTree('installed/'+ns);await files.removeTree('pointers/'+ns);}
};
const security={read:async(ns,k)=>secure.get(ns+'/'+k)??null,write:async(ns,k,v)=>{secure.set(ns+'/'+k,v);},delete:async(ns,k)=>{secure.delete(ns+'/'+k);},sha256:async text=>hash(text),inspectFile:files.inspectFile,
 verify:async input=>crypto.verify('sha256',Buffer.from(input.payload),crypto.createPublicKey({key:Buffer.from(input.publicKey,'base64'),format:'der',type:'spki'}),Buffer.from(input.signature,'base64'))};
const network={request:async input=>({requestId:input.requestId,status:200,headers:{},bodyText:JSON.stringify(input.url.endsWith('session.json')?session:envelope)}),cancel:async()=>true,cancelScope:async()=>0,
 download:async input=>{const bytes=fs.readFileSync(path.join(temp,new URL(input.url).pathname.split('/').at(-1)));assert.equal(bytes.length,input.expectedSize);put(input.destinationHandle,bytes);return {requestId:input.requestId,handle:input.destinationHandle,size:bytes.length,sha256:hash(bytes)};}};
let prepared,preparedResolve;const preparedSignal=new Promise(r=>preparedResolve=r);
let state={namespace:null,artifactId:null,launchGeneration:null,loaded:false},confirmed=0,exited=0;
const runtime={getStatus:async()=>state,prepare:async plan=>{prepared=plan;state={namespace:plan.namespace,artifactId:plan.artifactId,launchGeneration:plan.launchGeneration,loaded:false};preparedResolve();return {accepted:true};},confirmHealthy:async input=>{assert.equal(input.launchGeneration,prepared.launchGeneration);confirmed++;return {accepted:true};},exit:async ns=>{assert.equal(ns,state.namespace);exited++;state={namespace:null,artifactId:null,launchGeneration:null,loaded:false};return {accepted:true};}};
const debug={getCapabilities:async()=>({internalHost:true,scan:true,reload:true,cameraPermission:'granted'}),scan:async()=>link,reload:async()=>({accepted:true}),cancel:async()=>true,cancelScope:async()=>0};
const native={FoundationFiles:files,FoundationSecurity:security,FoundationNetwork:network,FoundationBundleRuntime:runtime,FoundationDebug:debug};
const config={schemaVersion:1,enabled:true,appId:session.appId,host,publicKeys:{test:publicBase64},trustedSessionOrigins:['https://test.invalid'],trustedArtifactOrigins:['https://test.invalid'],artifactBaseUrl:'https://test.invalid/artifact/',orderedPaths:['base.bundle.js','a.bundle.js','b.bundle.js'],expectedReadyIdentity:'A:v1|B:v1',allowHttp:false};
const statuses=[];const ports={getNative:name=>native[name],status:value=>statuses.push(value),showModules:()=>{},waitForReady:()=>{throw Error('Old realm must not report ready');}};
assert.deepEqual(await createControllerHost({...config,enabled:false},ports),{disabled:true});
const first=await createControllerHost(config,ports);void first.scan().catch(()=>{});await preparedSignal;first.dispose();
const pointerPath='pointers/'+prepared.namespace+'/active.json';
assert.equal(JSON.parse(data.get(pointerPath)).launching,manifest.artifactId);assert.equal(confirmed,0);
state={...state,loaded:true};let releaseReady,readyWaitResolve;
const readyWait=new Promise(r=>readyWaitResolve=r);
const second=await createControllerHost(config,{...ports,waitForReady:async(signal,identity)=>{assert.equal(identity,config.expectedReadyIdentity);assert.equal(signal.aborted,false);readyWaitResolve();await new Promise(r=>releaseReady=r);}});
await readyWait;assert.equal(confirmed,0);assert.equal(JSON.parse(data.get(pointerPath)).launching,manifest.artifactId);
releaseReady();
for(let i=0;i<100&&confirmed===0;i++)await new Promise(r=>setTimeout(r,5));
assert.equal(confirmed,1);const pointer=JSON.parse(data.get(pointerPath));assert.equal(pointer.current,manifest.artifactId);assert.equal(pointer.launching,null);assert.equal(pointer.generation,prepared.launchGeneration+1);
const savedHandoff=JSON.parse(secure.get('harmony-debug/handoff'));
await second.close();assert.equal(exited,1);assert.equal(data.has(pointerPath),false);assert.equal(data.get('pointers/release/keep/active.json').toString(),'sentinel');
assert.equal(secure.has('harmony-debug/pending-link'),false);
// A process interruption must not auto-retry or synthesize a ready ACK.
put(pointerPath,JSON.stringify({generation:prepared.launchGeneration,current:null,previous:null,candidate:null,launching:manifest.artifactId}));
secure.set('harmony-debug/handoff',JSON.stringify({...savedHandoff,phase:'pending'}));secure.set('harmony-debug/pending-link',link);
const third=await createControllerHost(config,ports);
const failed=JSON.parse(data.get(pointerPath));assert.equal(failed.launching,null);assert.equal(failed.failures[manifest.artifactId],1);assert.equal(confirmed,1);
assert(statuses.some(value=>value.includes('Previous launch interrupted')));
await third.close();
fs.rmSync(temp,{recursive:true,force:true});
console.log('PASS shared-controller contract: real signed artifact -> scan -> install -> persisted generation -> prepare -> simulated new realm -> withheld ready blocks health -> ready -> healthy -> scoped exit; release pointer preserved; interrupted cold launch records failure without auto-retry. Native ports/realm transition mocked, no device pass.');
// The first realm's unresolved execute deadline is intentionally abandoned here,
// modelling VM destruction without letting its old cleanup run against the new realm.
process.exit(0);
