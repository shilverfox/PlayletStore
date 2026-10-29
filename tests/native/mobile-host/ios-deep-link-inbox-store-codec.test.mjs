import { deepLinkIosRelativeSource, deepLinkIosSource } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** macOS Foundation host only. No iOS SDK, Keychain, provider or device. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'../../..');
const enabled=process.env.FOUNDATION_IOS_INBOX_STORE_CODEC_TESTS==='1';
test('actual complete ObjC++ Store V2 + frozen V1 execute candidate plans on macOS',{skip:!enabled},()=>{
 assert.equal(process.platform,'darwin');
 const explicit=process.env.FOUNDATION_INBOX_STORE_EVIDENCE;const work=explicit?path.resolve(explicit):mkdtempSync(path.join(tmpdir(),'inbox-store-objc-'));if(explicit)mkdirSync(work,{mode:0o700});
 function command(label,exe,args){const r=spawnSync(exe,args,{cwd:root,env:{HOME:work,PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'},encoding:'utf8',timeout:60000,maxBuffer:16*1024*1024});writeFileSync(path.join(work,label+'.stdout'),r.stdout??'');writeFileSync(path.join(work,label+'.stderr'),r.stderr??'');writeFileSync(path.join(work,label+'.json'),JSON.stringify({argv:[exe,...args],exit:r.status,signal:r.signal,error:r.error?.code??null}));assert.equal(r.status,0,r.stderr||String(r.error));return r.stdout;}
 try {
  const binary=path.join(work,'runner');const implementation=path.join(root,deepLinkIosRelativeSource('FoundationDeepLinkInboxStoreCodecV2.mm'));
  const runnerSource=path.join(work,'DeepLinkInboxStoreCodecIOSRunner.mm');
  writeFileSync(runnerSource,readFileSync(path.join(import.meta.dirname,'test-tools/DeepLinkInboxStoreCodecIOSRunner.mm'),'utf8').replace('#import "FoundationDeepLinkInboxStoreCodecV2.h"','#import '+JSON.stringify(deepLinkIosSource('FoundationDeepLinkInboxStoreCodecV2.h'))));
  command('compile','/usr/bin/clang++',['-std=c++17','-fobjc-arc','-Wno-deprecated-declarations','-framework','Foundation',implementation,runnerSource,'-o',binary]);
  const fixture=process.env.FOUNDATION_INBOX_STORE_FIXTURE??path.join(import.meta.dirname,'test-tools/c05-inbox-store-v2.json');const data=JSON.parse(readFileSync(fixture,'utf8'));if(data.cases.some(c=>c.action==='typed-internal'))assert.deepEqual(new Set(data.cases.filter(c=>c.action==='typed-internal'&&c.scope.platform==='ios').map(c=>c.operation.kind)),new Set(['CaptureTicketBoundIngress','AdoptDurableTicketBoundIngress']),'both exact internal native wrappers are exercised');
  const r=JSON.parse(command('execute',binary,[fixture]));assert.equal(r.passed,data.cases.filter(c=>c.scope.platform==='ios').length);assert.equal(r.cases.length,new Set(r.cases).size);for(const key of ['providerRegistered','syntheticFactsAreAuthority','SessionOrHostReady','device'])assert.equal(r[key],false);process.stdout.write(JSON.stringify(r)+'\n');
  const library=path.join(work,'production-only.dylib');command('no-runner-link','/usr/bin/clang++',['-std=c++17','-fobjc-arc','-Wno-deprecated-declarations','-framework','Foundation','-dynamiclib',implementation,'-o',library]);const symbols=command('undefined-symbols','/usr/bin/nm',['-u',library]);assert.doesNotMatch(symbols,/SecItem|SecRandom|CCCrypt|CCKeyDerivation|RCT|React|open\$|_fopen|_socket/u);
 }finally{if(!explicit)rmSync(work,{recursive:true,force:true});}
});
