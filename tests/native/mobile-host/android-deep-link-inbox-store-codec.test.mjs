import { deepLinkAndroidRelativeSource, deepLinkKotlinClass } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Actual Kotlin classes on JVM; no Android SDK, device, provider or authority. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import * as reference from './test-tools/c05-inbox-store-v2-reference.mjs';
const root=path.resolve(import.meta.dirname,'../../..');
const fixture=path.join(import.meta.dirname,'test-tools/c05-inbox-store-v2.json');
const enabled=process.env.FOUNDATION_ANDROID_INBOX_STORE_CODEC_TESTS==='1';
function checkReference(c){
 const s=c.scope;
 if(c.action==='typed-internal'){const original=JSON.stringify(c);const op=c.operation;const actual=op.kind==='CaptureTicketBoundIngress'?reference.captureTicketBoundIngress(c.before,op.entry,c.syntheticFacts,s):reference.adoptDurableTicketBoundIngress(c.before,op.restoreTicket,op.tuples,c.syntheticFacts,s);assert.deepEqual(actual,c.expected,c.id);assert.equal(JSON.stringify(c),original,c.id+' input mutation');}
 else if(c.action==='plan'){const original=JSON.stringify(c);assert.deepEqual(reference.plan(c.before,c.operation,c.syntheticFacts,s),c.expected,c.id);assert.equal(JSON.stringify(c),original,c.id+' input mutation');}
 else {assert.ok(['validate-model','decode-registry','decode-projection','successor-registry','successor-projection'].includes(c.action),'unknown fixture action');let accepted=false;try{
  if(c.action==='validate-model')reference.validateModel(c.model,s);
  else if(c.action==='decode-registry')reference.decodeRegistry(Buffer.from(c.rawBase64,'base64'),s);
  else if(c.action==='decode-projection')reference.decodeProjection(Buffer.from(c.rawBase64,'base64'),s);
  else if(c.action==='successor-registry')reference.validateRegistrySuccessor(c.before,c.candidate,c.operation,c.syntheticFacts,s);
  else if(c.action==='successor-projection')reference.validateProjectionSuccessor(c.before,c.candidate,c.operation,c.syntheticFacts,s);
  else assert.fail('unknown action');accepted=true;
 }catch{}assert.equal(accepted,c.accept,c.id);}
}
test('independent Store V2 reference agrees with frozen synthetic golden',()=>{
 const data=JSON.parse(readFileSync(fixture,'utf8'));assert.equal(data.syntheticOnly,true);assert.equal(data.nativeAuthority,false);
 assert.equal(new Set(data.cases.map(c=>c.id)).size,data.cases.length);
 assert.deepEqual(reference.golden(),data);for(const c of data.cases)checkReference(c);
});
test('actual complete Kotlin Store V2 + frozen V1 execute candidate plans on host',{skip:!enabled},()=>{
 // All compiler lookup, temporary directories and child processes are lazy.
 const jars=process.env.FOUNDATION_INBOX_STORE_JARS;assert.ok(jars&&path.isAbsolute(jars),'explicit public flat JAR directory required');
 const names=['kotlin-compiler-embeddable-2.1.20.jar','kotlin-stdlib-2.1.20.jar','kotlin-script-runtime-2.1.20.jar','kotlin-reflect-1.6.10.jar','trove4j-1.0.20181211.jar','kotlinx-coroutines-core-jvm-1.8.0.jar','annotations-13.0.jar'];
 for(const name of [...names,'json-20180813.jar'])assert.ok(readFileSync(path.join(jars,name)).length>0,name);
 const explicit=process.env.FOUNDATION_INBOX_STORE_EVIDENCE;
 const work=explicit?path.resolve(explicit):mkdtempSync(path.join(tmpdir(),'inbox-store-kotlin-'));if(explicit)mkdirSync(work,{mode:0o700});
 const java=process.env.FOUNDATION_NATIVE_TEST_JAVA??'/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java';
 const classpath=[names[1],names[6],'json-20180813.jar'].map(n=>path.join(jars,n)).join(path.delimiter);
 function run(label,args){const r=spawnSync(java,args,{cwd:root,env:{HOME:work,PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'},encoding:'utf8',timeout:60000,maxBuffer:16*1024*1024});writeFileSync(path.join(work,label+'.stdout'),r.stdout??'');writeFileSync(path.join(work,label+'.stderr'),r.stderr??'');writeFileSync(path.join(work,label+'.json'),JSON.stringify({argv:[java,...args],exit:r.status,signal:r.signal,error:r.error?.code??null}));assert.equal(r.status,0,r.stderr||String(r.error));return r.stdout;}
 try {
  run('compile',['-cp',names.map(n=>path.join(jars,n)).join(path.delimiter),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-classpath',classpath,'-d',path.join(work,'classes'),...[deepLinkAndroidRelativeSource('FoundationDeepLinkInboxCodecV1.kt'),deepLinkAndroidRelativeSource('FoundationDeepLinkInboxStoreCodecV2.kt'),'tests/native/mobile-host/test-tools/DeepLinkInboxStoreCodecRunner.kt'].map(p=>path.join(root,p))]);
  const selected=process.env.FOUNDATION_INBOX_STORE_FIXTURE??fixture;const data=JSON.parse(readFileSync(selected,'utf8'));
  const r=JSON.parse(run('execute',['-cp',path.join(work,'classes')+path.delimiter+classpath,deepLinkKotlinClass('DeepLinkInboxStoreCodecRunnerKt'),selected]));assert.equal(r.passed,data.cases.filter(c=>c.scope.platform==='android').length);assert.equal(r.cases.length,new Set(r.cases).size);for(const key of ['providerRegistered','syntheticFactsAreAuthority','SessionOrHostReady','device'])assert.equal(r[key],false);process.stdout.write(JSON.stringify(r)+'\n');
 }finally{if(!explicit)rmSync(work,{recursive:true,force:true});}
});
