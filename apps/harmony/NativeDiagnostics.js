import React, {useEffect, useRef, useState} from 'react';
import {View, Text, Image, Button, TextInput, ScrollView, TurboModuleRegistry} from 'react-native';
const STORAGE_DIAGNOSTIC_STAGES=new Set(['BIND','WRITE_0','READ_0','WRITE_1024','READ_1024','WRITE_65536','READ_65536','OVERSIZE','WRITE_PROBE','READ_PROBE','DELETE','READ_DELETED','CLEANUP']);
function storageDiagnosticCode(error){
 let code;try{code=error?.code;}catch{return 'UNKNOWN';}
 if(typeof code==='string'&&/^E_[A-Z0-9_]{1,64}$/.test(code))return code;
 if(typeof code==='number'&&Number.isSafeInteger(code)&&code>=0&&code<=99999999)return String(code);
 if(typeof code==='string'&&/^(?:0|[1-9][0-9]{0,7})$/.test(code))return code;
 return 'UNKNOWN';
}
class StorageDiagnosticFailure extends Error{
 constructor(stage,error){super('Storage diagnostic failed');this.stage=STORAGE_DIAGNOSTIC_STAGES.has(stage)?stage:'BIND';this.code=storageDiagnosticCode(error);}
}
const LOCK_DIAGNOSTIC_STAGES=new Set(['BIND','FIRST','SECOND','RELEASE_FIRST','RELEASE_SECOND']);
let lockDiagnosticSequence=0;
class LockDiagnosticFailure extends Error{
 constructor(stage,error,cleanup=[]){super('Lock diagnostic failed');this.stage=LOCK_DIAGNOSTIC_STAGES.has(stage)?stage:'BIND';this.code=storageDiagnosticCode(error);this.cleanup=cleanup;}
}
function lockDiagnosticText(error){
 const cleanup=error.cleanup.map(item=>`${item.stage} ${item.code}`).join(', ');
 return `FAIL LOCK ${error.stage} ${error.code}${cleanup?`; CLEANUP ${cleanup}`:''}`;
}
export function NativeDiagnostics(){
 const [imageUri,setImageUri]=useState(null);
 const [result,setResult]=useState('Native diagnostics: not executed');
 const [url,setUrl]=useState('https://example.com');
 const [busy,setBusy]=useState(false);
 const busyRef=useRef(false), lifetime=useRef({mounted:true,epoch:0});
 useEffect(()=>{lifetime.current.mounted=true;lifetime.current.epoch++;return()=>{lifetime.current.mounted=false;lifetime.current.epoch++;};},[]);
 const bounded=value=>{const text=String(value);return text.length<=2048?text:text.slice(0,2028)+'… [result truncated]';};
 const run=async(fn)=>{
  if(busyRef.current||!lifetime.current.mounted)return;
  busyRef.current=true;setBusy(true);setResult('Running…');
  const epoch=lifetime.current.epoch,isCurrent=()=>lifetime.current.mounted&&lifetime.current.epoch===epoch;
  try{const value=await fn(isCurrent);if(isCurrent())setResult(bounded(value));}
  catch(e){if(isCurrent())setResult(e instanceof StorageDiagnosticFailure?`FAIL HUKS ${e.stage} ${e.code}`:e instanceof LockDiagnosticFailure?lockDiagnosticText(e):`FAIL ${typeof e?.code==='string'&&/^E_[A-Z0-9_]{1,64}$/.test(e.code)?e.code:'E_DIAGNOSTIC'}`);}
  finally{busyRef.current=false;if(lifetime.current.mounted)setBusy(false);}
 };
 const files=async()=>{
  const m=TurboModuleRegistry.getEnforcing('FoundationFiles');
  const key=`diagnostics/probe-${Date.now()}`;
  try{
   await m.writeBase64(key+'.tmp','aGVsbG8=');
   await m.commit(key+'.tmp',key+'.txt');
   if(await m.readBase64(key+'.txt')!=='aGVsbG8=')throw Error('Read mismatch');
   let refused=false;try{await m.readBase64('../escape');}catch{refused=true;}
   if(!refused)throw Error('Traversal accepted');
   const info=await TurboModuleRegistry.getEnforcing('FoundationSecurity').inspectFile(key+'.txt');
   if(info.size!==5||info.sha256!=='2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')throw Error('Digest mismatch');
   return 'Files: read/commit/hash/traversal passed';
  }finally{await m.remove(key+'.tmp');await m.remove(key+'.txt');}
 };
 const storage=async(isCurrent)=>{
  const key=`probe-${Date.now()}`;let m,stage='BIND',primaryError;
  const step=next=>{if(!STORAGE_DIAGNOSTIC_STAGES.has(next))throw Error('Storage diagnostic stage invalid');stage=next;if(isCurrent())setResult(`Running HUKS ${stage}`);};
  const mismatch=()=>{throw {code:'E_VALUE_MISMATCH'};};
  try{
   step('BIND');m=TurboModuleRegistry.getEnforcing('FoundationSecurity');
   for(const size of [0,1024,65536]){
    const value='x'.repeat(size);step(`WRITE_${size}`);await m.write('diagnostics',key,value);
    step(`READ_${size}`);if(await m.read('diagnostics',key)!==value)mismatch();
   }
   step('OVERSIZE');let refused=false;
   try{await m.write('diagnostics',key,'x'.repeat(65537));}catch(error){if(error?.code!=='E_STORAGE')throw error;refused=true;}
   if(!refused)throw {code:'E_LIMIT_ACCEPTED'};
   step('WRITE_PROBE');await m.write('diagnostics',key,'non-secret-probe');
   step('READ_PROBE');if(await m.read('diagnostics',key)!=='non-secret-probe')mismatch();
   step('DELETE');await m.delete('diagnostics',key);
   step('READ_DELETED');if(await m.read('diagnostics',key)!==null)mismatch();
   return 'HUKS 0/1024/65536 byte read/write/delete and limit passed';
  }catch(error){primaryError=new StorageDiagnosticFailure(stage,error);throw primaryError;}
  finally{if(m){try{step('CLEANUP');await m.delete('diagnostics',key);}catch(error){if(!primaryError)throw new StorageDiagnosticFailure('CLEANUP',error);}}}
 };
 const metadata=async()=>{
  const m=TurboModuleRegistry.getEnforcing('FoundationFiles');const stage=`staging/probe-${Date.now()}`;
  try{await m.mkdir(stage);await m.writeTextAtomic(stage+'/manifest.json','{"probe":true}');if(await m.readText(stage+'/manifest.json')!=='{"probe":true}')throw Error('Metadata mismatch');const uri=await m.fileUrl(stage+'/manifest.json');if(!uri.startsWith('file:///'))throw Error('Invalid file URL');return 'Metadata atomic text and file URL passed';}
  finally{await m.removeTree(stage);}
 };
 const download=async()=>{
  const f=TurboModuleRegistry.getEnforcing('FoundationFiles');const n=TurboModuleRegistry.getEnforcing('FoundationNetwork');const id=`probe-${Date.now()}`,stage=`staging/${id}`;
  await f.mkdir(stage);
  try{const r=await n.download({protocolVersion:1,requestId:id,taskId:id,moduleId:'diagnostics',sessionId:'h06',url,destinationHandle:stage+'/download.bin',expectedSize:5,maxBytes:5,headers:{}});const d=await f.inspectFile(r.handle);if(d.size!==5||d.sha256!==r.sha256)throw Error('Downloaded integrity mismatch');return 'Stream download passed (test endpoint must return 5 bytes)';}
  finally{await f.removeTree(stage);}
 };
 const debug=async(action)=>{
  const m=TurboModuleRegistry.getEnforcing('FoundationDebug');
  if(action==='caps')return JSON.stringify(await m.getCapabilities());
  const payload={requestId:`debug-${Date.now()}`,moduleId:'diagnostics',sessionId:'h06'};
  if(action==='scan')return `QR: ${await m.scan(payload)}`;
  return JSON.stringify(await m.reload(payload));
 };
 const picture=async(isCurrent)=>{const m=TurboModuleRegistry.getEnforcing('FoundationImage');const r=await m.resolve({requestId:`image-${Date.now()}`,moduleId:'diagnostics',sessionId:'h06',url,policy:'private',accountScope:'diagnostics'});if(isCurrent())setImageUri(r.uri);return JSON.stringify(r);};
 const lock=async(isCurrent)=>{
  const name=`diagnostic-lock-${Date.now()}-${++lockDiagnosticSequence}`;
  const acquired=[],cleanup=[];let f,stage='BIND',primary;
  const step=next=>{stage=next;if(isCurrent())setResult(`Running LOCK ${next}`);};
  const validToken=token=>typeof token==='string'&&token.length>0&&token.length<=256;
  try{
   step('BIND');f=TurboModuleRegistry.getEnforcing('FoundationFiles');
   step('FIRST');const first=await f.acquireModuleLock(name,100);acquired.push({stage:'RELEASE_FIRST',token:first});
   if(!validToken(first))throw {code:'E_LOCK_TOKEN_INVALID'};
   step('SECOND');
   try{
    const second=await f.acquireModuleLock(name,50);acquired.push({stage:'RELEASE_SECOND',token:second});
    if(!validToken(second))throw {code:'E_LOCK_TOKEN_INVALID'};
    throw {code:'E_LOCK_CONTENTION_ACCEPTED'};
   }catch(error){if(storageDiagnosticCode(error)!=='E_TIMEOUT')throw error;}
  }catch(error){primary=new LockDiagnosticFailure(stage,error);}
  finally{
   // Both returned tokens must physically settle cleanup, even if the first release fails.
   for(const held of acquired){
    step(held.stage);
    try{await f.releaseModuleLock(held.token);}catch(error){cleanup.push({stage:held.stage,code:storageDiagnosticCode(error)});}
   }
  }
  if(primary){primary.cleanup=cleanup;throw primary;}
  if(cleanup.length)throw new LockDiagnosticFailure(cleanup[0].stage,{code:cleanup[0].code},cleanup.slice(1));
  return 'OS lock contention passed';
 };
 const request=async(cancel)=>{
  const m=TurboModuleRegistry.getEnforcing('FoundationNetwork');const id=`probe-${Date.now()}`;
  const owner={moduleId:'diagnostics',sessionId:'h06'};
  const promise=m.request({protocolVersion:1,requestId:id,taskId:id,...owner,url,method:'GET',headers:{},maxResponseBytes:65536});
  // Attach rejection handler before cancellation dispatch to avoid unhandled rejection.
  const terminal=promise.then(value=>({value}),error=>({error}));
  if(cancel)await m.cancel({requestId:id,...owner});
  const final=await terminal;
  if(cancel){if(final.error?.code!=='E_CANCELLED')throw Error(`Cancel race or failure: ${final.error?.code ?? final.value?.status}`);return 'Native cancel terminal passed';}
  if(final.error)throw final.error;
  return `Native HTTP ${final.value.status}, ${final.value.bodyText.length} text characters`;
 };
 return <View testID="native-diagnostics" accessibilityLabel="Native diagnostics panel" style={{flex:1,minHeight:0,gap:8,paddingTop:8}}>
  <ScrollView testID="native-diagnostics-actions" accessibilityLabel="Native diagnostic actions" style={{flex:1,minHeight:0}} contentContainerStyle={{gap:8,paddingBottom:8}} keyboardShouldPersistTaps="handled">
   <TextInput testID="native-diagnostics-url" accessibilityLabel="Diagnostic endpoint" value={url} onChangeText={setUrl} editable={!busy} autoCapitalize="none" style={{borderWidth:1,color:'#112233',padding:8}}/>
   <Button title="Network request" disabled={busy} onPress={()=>run(()=>request(false))}/>
   <Button title="Network cancel" disabled={busy} onPress={()=>run(()=>request(true))}/>
   <Button title="File and SHA256 check" disabled={busy} onPress={()=>run(files)}/>
   <Button title="Metadata check" disabled={busy} onPress={()=>run(metadata)}/>
   <Button title="Download exactly 5 bytes" disabled={busy} onPress={()=>run(download)}/>
   <Button title="Debug capabilities" disabled={busy} onPress={()=>run(()=>debug('caps'))}/>
   <Button title="Open module session host" disabled={busy} onPress={()=>run(async()=>{await TurboModuleRegistry.getEnforcing('FoundationBundleRuntime').openModules();return 'Module host opened';})}/>
   <Button title="Raw camera diagnostic" disabled={busy} onPress={()=>run(()=>debug('scan'))}/>
   <Button title="Reload internal RN" disabled={busy} onPress={()=>run(()=>debug('reload'))}/>
   <Button title="Private image resolve" disabled={busy} onPress={()=>run(picture)}/>
   <Button title="Clear private image" disabled={busy} onPress={()=>run(async()=>{setImageUri(null);await TurboModuleRegistry.getEnforcing('FoundationImage').clearPrivate('diagnostics');return 'Private cache cleared';})}/>
   {imageUri?<Image source={{uri:imageUri}} style={{width:200,height:160}} resizeMode="contain"/>:null}
   <Button title="OS file lock check" disabled={busy} onPress={()=>run(lock)}/>
   <Button title="HUKS 64 KiB check" disabled={busy} onPress={()=>run(storage)}/>
  </ScrollView>
  <ScrollView testID="native-diagnostics-result-scroll" accessibilityLabel="Native diagnostic result" style={{maxHeight:120,flexGrow:0,flexShrink:1}} contentContainerStyle={{padding:8}}>
   <Text testID="native-diagnostics-result" selectable accessibilityLiveRegion="polite" style={{color:'#112233'}}>{result}</Text>
  </ScrollView>
 </View>;
}
