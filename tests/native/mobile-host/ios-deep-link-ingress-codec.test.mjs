import { deepLinkIosRoot, deepLinkIosRelativeSource } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
/** Complete new native-private production headers. macOS Foundation execution
 * and real iOS SDK object compilation; no iOS runtime/MAC/IO/authority claims. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'../../..');
const enabled=process.env.FOUNDATION_IOS_DEEP_LINK_INGRESS_TESTS==='1';
const fixture='tests/native/mobile-host/test-tools/c05-ingress-golden-v1-r2.json';
const sources=[deepLinkIosRelativeSource('FoundationDeepLinkInboxCodecV1.h'),deepLinkIosRelativeSource('FoundationDeepLinkIngressReducerV1.h'),'tests/native/mobile-host/test-tools/DeepLinkIngressIOSRunner.mm',fixture];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const frozen=sources.map(relative=>({relative,sha256:sha(readFileSync(path.join(root,relative)))}));
const work=mkdtempSync(path.join(tmpdir(),'foundation-ios-ingress-'));
after(()=>{try{for(const f of frozen)assert.equal(sha(readFileSync(path.join(root,f.relative))),f.sha256,f.relative);}finally{rmSync(work,{recursive:true,force:true});}});
function command(args){const r=spawnSync('/usr/bin/xcrun',args,{cwd:root,encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));return r.stdout.trim();}
const include=deepLinkIosRoot,runner=path.join(root,sources[2]);
test('shared fixed golden keeps 14 complete canonical bytes/hashes and explicit platform branches',()=>{
 const raw=readFileSync(path.join(root,fixture));assert.equal(sha(raw),'13d07eaa82fec87c8db2fef0a3dde10dddfe6cdbeea3e8ec301d3f7edfa08228');
 const data=JSON.parse(raw);assert.equal(data.syntheticOnly,true);assert.equal(data.notAuthority,true);assert.equal(data.vectors.length,14);assert.equal(data.urls.length,59);assert.equal(data.numeric.length,17);
 for(const v of data.vectors){const b=Buffer.from(v.rawBase64,'base64');assert.equal(b.toString('utf8'),v.canonicalUtf8);assert.equal(sha(b),v.canonicalSha256);const snapshot=JSON.parse(v.canonicalUtf8);assert.equal(snapshot.platform,v.platform);for(const e of snapshot.episodes)assert.equal(Object.hasOwn(e,'taskId'),v.platform==='android');}
});
test('complete iOS ingress codec and reducer execute actual Foundation caller cases with fixed shared vectors',{skip:!enabled},()=>{
 assert.equal(process.platform,'darwin');const binary=path.join(work,'runner');
 command(['clang++','-std=c++17','-fobjc-arc','-fblocks','-framework','Foundation','-I',include,runner,'-o',binary]);
 const r=spawnSync(binary,[path.join(root,fixture)],{encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});assert.equal(r.status,0,r.stderr||String(r.error));
 const report=JSON.parse(r.stdout);assert.equal(report.passed,report.cases.length);assert.equal(new Set(report.cases).size,report.cases.length);assert.ok(report.passed>=250);assert.equal(report.runtime,'macOS-Foundation;not-iOS-runtime');assert.equal(report.syntheticScopeAndNativeEvidence,true);
 for(const flag of ['ioOrMacOrFloorVerified','providerRegistered','sessionOrBusinessReady'])assert.equal(report[flag],false);
 process.stdout.write(JSON.stringify(report)+'\n');
});
test('both complete production headers compile via actual Simulator arm64/x86_64 and device arm64 SDKs',{skip:!enabled},()=>{
 assert.equal(process.platform,'darwin');const rows=[];
 for(const [sdk,target] of [['iphonesimulator','arm64-apple-ios15.1-simulator'],['iphonesimulator','x86_64-apple-ios15.1-simulator'],['iphoneos','arm64-apple-ios15.1']]){
  const sdkRoot=command(['--sdk',sdk,'--show-sdk-path']),sdkVersion=command(['--sdk',sdk,'--show-sdk-version']);const object=path.join(work,target+'.o');
  command(['--sdk',sdk,'clang++','-std=c++17','-fobjc-arc','-fblocks','-isysroot',sdkRoot,'-target',target,'-I',include,'-c',runner,'-o',object]);
  rows.push({sdk,sdkVersion,target,objectSha256:sha(readFileSync(object)),actualCompleteHeaders:2,linkedFullApp:false,deviceExecuted:false});
 }
 process.stdout.write(JSON.stringify({sdkObjectCompilation:rows})+'\n');
});
