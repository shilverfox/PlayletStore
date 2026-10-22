import {ModuleScope} from '../../../packages/foundation-core/src/index.ts';
import {DebugSessionController} from '../../../packages/foundation-debug/src/debug-controller.ts';
import {canonicalJson} from '../../../packages/foundation-module-runtime/src/index.ts';
import {createPortableManifestValidator} from '../../../packages/foundation-module-runtime/src/portable-validator.ts';
import {createSecureStore,createNativeSignatureVerifier,createNativeDigest} from '../../../packages/foundation-security/src/index.ts';
import {createNativeNetworkTransport} from '../../../packages/foundation-native-network/src/index.ts';
import {createNativeDebug} from '../../../packages/foundation-native-debug/src/index.ts';
import {createHarmonyModuleResources} from '../harmony/entry/src/main/js/HarmonyModuleResources.ts';
import {createHarmonyInstaller,selectionToLocalPlan} from '../harmony/entry/src/main/js/HarmonyAdapters.ts';
// No URL parsing replacement: base.js must install the standard RN URL polyfill first.
export async function createControllerHost(config,{status,showModules,waitForReady,getNative}) {
 if(config.schemaVersion!==1||config.enabled!==true)return {disabled:true};
 const owner=new ModuleScope({moduleId:'harmony-debug-host',sessionId:`host-${Date.now()}`});
 const files=getNative('FoundationFiles');
 const security=getNative('FoundationSecurity');
 const network=getNative('FoundationNetwork');
 const runtime=getNative('FoundationBundleRuntime');
 const nativeDebug=getNative('FoundationDebug');
 const debug=createNativeDebug(nativeDebug,owner);
 const caps=await nativeDebug.getCapabilities();
 if(!caps.internalHost)throw Error('Native internal guard disabled');
 if(!config.host.runtimeId||!config.host.basePackageFingerprint||!Object.keys(config.publicKeys).length||!config.trustedSessionOrigins.length||!config.trustedArtifactOrigins.length||!config.expectedReadyIdentity)throw Error('Trusted host configuration incomplete');
 const store=createSecureStore(security,'harmony-debug');
 const {storage,installer}=createHarmonyInstaller({files,security,network,owner,host:config.host,publicKeys:config.publicKeys,createId:()=>`harmony-${Date.now()}-${++sequence}`});
 const validate=createPortableManifestValidator(createNativeDigest(security));
 const verifier=createNativeSignatureVerifier(security,config.publicKeys);
 const transport=createNativeNetworkTransport(network,{maxResponseBytes:1048576,owner:()=>owner.identity});
 let resources;
 let sequence=0,link='',handoff=null,resuming=false,leaving=false,transitioning=false;
 const snapshot=await runtime.getStatus();
 const raw=await store.read('handoff'); if(raw)handoff=JSON.parse(raw);
 const previousLink=await store.read('pending-link');
 const cleanup=async namespace=>{showModules(false);await storage.withExclusiveLock(()=>files.clearDebugNamespace(namespace));};
 const reload=async()=>{
  if(leaving)return;leaving=true;
  await store.delete('pending-link');await store.delete('handoff');
  const current=await runtime.getStatus();
  if(current.namespace)await runtime.exit(current.namespace);else await debug.reload();
 };
 const controller=new DebugSessionController({host:{appId:config.appId,platform:'harmony',runtimeId:config.host.runtimeId,sdkVersion:config.host.sdkVersion,enabled:true},owner,
  trustedSessionOrigins:config.trustedSessionOrigins,trustedArtifactOrigins:config.trustedArtifactOrigins,allowHttp:config.allowHttp,requestTimeoutMs:30000,
  fetchJson:async(url,signal)=>{const result=await transport({requestId:`json-${++sequence}`,url,method:'GET',headers:{}},signal);if(result.status<200||result.status>=300)throw Error('Session service unavailable');return {url,value:JSON.parse(result.bodyText)};},
  artifactBaseUrl:()=>config.artifactBaseUrl,
  install:async(artifact,base,options)=>{
   if(resuming){
    await validate(artifact.manifest,config.host);
    if(!await verifier.verify({payload:canonicalJson(artifact.manifest),signature:artifact.signature}))throw Error('Resume signature rejected');
    if(canonicalJson(artifact.manifest)!==canonicalJson(handoff.manifest)||options.debugSessionId!==handoff.session.sessionId)throw Error('Resume artifact changed');
    const pointer=await storage.readPointer(handoff.namespace);
    if(pointer?.generation!==handoff.launchGeneration||pointer?.launching!==handoff.artifactId)throw Error('Resume pointer generation changed');
    return handoff.namespace;
   }
   status('Installing verified Harmony artifact');return installer.install(artifact,base,options);
  },
  execute:async({session,namespace,manifest,signal})=>{
   if(resuming){
    if(namespace!==handoff.namespace||canonicalJson(session)!==canonicalJson(handoff.session)||snapshot.namespace!==namespace||snapshot.artifactId!==handoff.artifactId||snapshot.launchGeneration!==handoff.launchGeneration||!snapshot.loaded)throw Error('Native resume identity mismatch');
    const imageFile=handoff.manifest.files.find(file=>/\.(png|jpg|jpeg|webp|gif)$/.test(file.path));
    const fontFile=handoff.manifest.files.find(file=>/\.(ttf|otf)$/.test(file.path));
    if(imageFile||fontFile){
     if(!imageFile||!fontFile)throw Error('Resource sample requires both signed image and font');
     const plan=selectionToLocalPlan(namespace,manifest,config.orderedPaths,session.expiresAt,handoff.launchGeneration);
     resources=Object.freeze({service:createHarmonyModuleResources(runtime,plan,owner),imagePath:imageFile.path,fontPath:fontFile.path});
    }
    status('Waiting for mounted A/B ready identity');
    const ready=waitForReady(signal,config.expectedReadyIdentity);showModules(true);await ready;
    if(signal.aborted||session.expiresAt<=Date.now())throw Error('Session ended before ready');
    await installer.markHealthy(namespace,handoff.artifactId,handoff.launchGeneration);
    await runtime.confirmHealthy({namespace,artifactId:handoff.artifactId,launchGeneration:handoff.launchGeneration});
    handoff={...handoff,phase:'healthy'};await store.write('handoff',JSON.stringify(handoff));resuming=false;status('Active: real module ready confirmed');return;
   }
   const selected=await installer.beginLaunch(namespace);if(!selected)throw Error('No eligible local artifact');
   if(selected.artifactId!==manifest.artifactId)throw Error('Selected fallback differs from session artifact');
   handoff={namespace,artifactId:selected.artifactId,launchGeneration:selected.launchGeneration,manifest:selected.manifest,session,phase:'pending'};
   await store.write('pending-link',link);await store.write('handoff',JSON.stringify(handoff));
   if(signal.aborted)throw Error('Cancelled before reload');
   const plan=selectionToLocalPlan(namespace,selected.manifest,config.orderedPaths,session.expiresAt,selected.launchGeneration);
   status('Preparing a fresh RN instance');transitioning=true;try{await runtime.prepare(plan);}catch(error){transitioning=false;throw error;}
   // Deliberately never mark healthy in the old realm. Reload destroys this promise.
   await new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Error('Reload interrupted')),{once:true});});
  },cleanup,reload
 });
 const open=async value=>{link=value;return controller.open(value);};
 const close=async()=>{
  if(handoff?.namespace && !controller.snapshot().sessionId)await cleanup(handoff.namespace);
  await controller.close();await reload();
 };
 if(snapshot.loaded){
  if(!handoff||!previousLink){await runtime.exit(snapshot.namespace);throw Error('Missing secure resume record');}
  resuming=true;link=previousLink;
  void open(previousLink).catch(async()=>{status('Resume rejected; returning to embedded host');await reload();});
 }else if(handoff?.phase==='pending'){
  // A process died after native execution began, or preflight failed. Do not turn that into a healthy replay.
  const pointer=await storage.readPointer(handoff.namespace);
  if(pointer?.launching===handoff.artifactId&&pointer?.generation===handoff.launchGeneration)await installer.recordLaunchFailure(handoff.namespace,handoff.artifactId,handoff.launchGeneration);
  handoff={...handoff,phase:'failed'};await store.write('handoff',JSON.stringify(handoff));
  status('Previous launch interrupted. Scan again or exit; no automatic retry.');
 }else if(handoff?.phase==='healthy'&&previousLink){
  link=previousLink;void open(previousLink).catch(async()=>{status('Saved session expired or rejected');await close();});
 }else status('Internal Harmony host ready');
 return {scan:async()=>open(await debug.scan()),open,close,get resources(){return resources;},dispose:()=>{resources?.service.dispose();if(!transitioning)owner.dispose();}};
}
