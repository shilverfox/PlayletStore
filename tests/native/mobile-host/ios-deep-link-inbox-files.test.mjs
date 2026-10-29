import { deepLinkIosRoot, deepLinkIosRelativeSource } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Complete independent existing-only Darwin implementation. Opt-in macOS POSIX
 * execution and actual default-production SDK compilation; no AppUID/runtime proof. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,chmodSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'../../..');
const enabled=process.env.FOUNDATION_IOS_INBOX_FILES_TESTS==='1';
const support=deepLinkIosRelativeSource('FoundationDeepLinkInboxCodecV1.h');
const production=[deepLinkIosRelativeSource('FoundationDeepLinkInboxFilesV1.h'),deepLinkIosRelativeSource('FoundationDeepLinkInboxFilesV1.mm'),deepLinkIosRelativeSource('FoundationDeepLinkInboxProcessOwnerV1.h'),deepLinkIosRelativeSource('FoundationDeepLinkInboxProcessOwnerV1.mm')];
const callers=['tests/native/mobile-host/test-tools/DeepLinkInboxFilesIOSRunner.mm','tests/native/mobile-host/test-tools/DeepLinkInboxFilesCrossTU.mm'];
const sha=b=>createHash('sha256').update(b).digest('hex');
const frozen=[support,...production,...callers].map(relative=>({relative,sha256:sha(readFileSync(path.join(root,relative)))}));
const work=mkdtempSync(path.join(tmpdir(),'foundation-ios-inbox-files-'));
const include=deepLinkIosRoot;
after(()=>{try{for(const f of frozen)assert.equal(sha(readFileSync(path.join(root,f.relative))),f.sha256,f.relative);}finally{rmSync(work,{recursive:true,force:true});}});
function command(args){const r=spawnSync('/usr/bin/xcrun',args,{cwd:root,encoding:'utf8',timeout:180000,maxBuffer:8*1024*1024});assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));return r.stdout.trim();}
let binary;
function native(){if(binary)return binary;assert.equal(process.platform,'darwin');binary=path.join(work,'runner');command(['clang++','-std=c++17','-fobjc-arc','-fobjc-arc-exceptions','-fexceptions','-fblocks','-DFOUNDATION_INBOX_FILES_TEST_BACKEND','-framework','Foundation','-I',include,...[production[1],production[3],...callers].map(p=>path.join(root,p)),'-o',binary]);return binary;}
function run(args=[]){const r=spawnSync(native(),args,{encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));return r.stdout.trim();}
test('immutable reviewed pure codec support remains exact; no old pure component edited',()=>{
 assert.equal(sha(readFileSync(path.join(root,support))),'080eacfaa4227ed36e6f634539a4fdee0e83f0573cb8ed6780545ba6088bae2f');
});
test('complete Files .mm actual Foundation/POSIX caller matrix',{skip:!enabled},()=>{
 const report=JSON.parse(run());assert.deepEqual(report.failed,[]);assert.equal(report.passed,report.cases.length);assert.equal(new Set(report.cases).size,report.passed);assert.ok(report.passed>=110);assert.equal(report.syntheticContext,true);assert.equal(report.ioAuthenticationOrWAL,false);assert.equal(report.providerOrSessionReady,false);process.stdout.write(JSON.stringify(report)+'\n');
});
test('two independently execed processes contend via real flock, then release and reacquire',{skip:!enabled},async()=>{
 const home=path.join(work,'process-home'),rootPath=path.join(home,'Library/Application Support/foundation-deeplink-inbox-v1');
 for(const dir of [home,path.join(home,'Library'),path.join(home,'Library/Application Support'),rootPath])mkdirSync(dir,{mode:0o700});
 for(const [name,bytes] of [['inbox.lock',''],['installation.id','12345678-1234-1234-1234-123456789abc'],['inbox.enc','opaque-synthetic-active']]){const p=path.join(rootPath,name);writeFileSync(p,bytes,{mode:0o600});chmodSync(p,0o600);}
 const holder=spawn(native(),['--hold',home],{stdio:['pipe','pipe','pipe']});let errorText='';holder.stderr.on('data',x=>{errorText+=x;});
 const exited=new Promise((resolve,reject)=>{holder.once('error',reject);holder.once('exit',(code,signal)=>resolve({code,signal}));});
 let timer;
 try{
  await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('E_TEST_HOLDER_TIMEOUT')),10000);holder.once('error',reject);holder.once('exit',()=>reject(new Error('E_TEST_HOLDER_EARLY_EXIT')));holder.stdout.once('data',x=>{assert.equal(x.toString(),'locked\n');resolve();});});clearTimeout(timer);
  assert.equal(run(['--try',home]),'busy');holder.stdin.end('release\n');assert.deepEqual(await exited,{code:0,signal:null});assert.equal(errorText,'');assert.equal(run(['--try',home]),'acquired');
  process.stdout.write(JSON.stringify({independentProcesses:true,realFlockContention:true,afterReleaseReacquired:true,syntheticAppContext:true,iOSRuntime:false})+'\n');
 }finally{clearTimeout(timer);if(holder.exitCode===null&&holder.signalCode===null){holder.kill('SIGKILL');await exited;}}
});
test('full default production .mm and public private-native interface compile without test macro for three actual SDK targets',{skip:!enabled},()=>{
 assert.equal(process.platform,'darwin');const probe=path.join(work,'default-interface.mm');
 writeFileSync(probe,'#import "FoundationDeepLinkInboxFilesV1.h"\n#ifdef FOUNDATION_INBOX_FILES_TEST_BACKEND\n#error test backend must not exist\n#endif\nvoid C05DefaultInterface(const FDIC1::Scope &s) { auto f=FDIF1::Files::ForCurrentAppExisting(s); f->inspectExisting(); f->withExistingLease([](std::shared_ptr<FDIF1::Lease> l){l->checkpoint();l->inventory();l->observe(FDIF1::Slot::Active);}); }\n');
 const rows=[];
 for(const [sdk,target] of [['iphonesimulator','arm64-apple-ios15.1-simulator'],['iphonesimulator','x86_64-apple-ios15.1-simulator'],['iphoneos','arm64-apple-ios15.1']]){
  const sdkRoot=command(['--sdk',sdk,'--show-sdk-path']),sdkVersion=command(['--sdk',sdk,'--show-sdk-version']);const objects=[];
  for(const [name,source]of [['implementation',path.join(root,production[1])],['interface',probe]]){
   const object=path.join(work,target+'-'+name+'.o');command(['--sdk',sdk,'clang++','-std=c++17','-fobjc-arc','-fobjc-arc-exceptions','-fexceptions','-fblocks','-Werror=unguarded-availability','-isysroot',sdkRoot,'-target',target,'-I',include,'-c',source,'-o',object]);objects.push({name,sha256:sha(readFileSync(object))});
  }
  rows.push({sdk,sdkVersion,target,productionTestMacro:false,actualDarwinAPIs:true,objects,fullAppLinked:false,appOrDeviceExecuted:false});
 }
 process.stdout.write(JSON.stringify({productionSDKObjectCompilation:rows})+'\n');
});
