import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from '../../../packages/foundation-native-session/tests/native-port-process.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const ROOT=path.resolve(import.meta.dirname,'../../..');
const NATIVE=path.join(ROOT,'packages/foundation-native-session/ios');
const enabled=process.platform==='darwin'&&process.env.FOUNDATION_NATIVE_LIFECYCLE_TESTS==='1';
const native=(name,fn)=>test(name,{skip:!enabled},fn);
let work,binary,serial=0;
function command(program,args){const r=spawnSync(program,args,{cwd:ROOT,encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);return r.stdout.trim();}
function prepare(){if(work)return;work=mkdtempSync(path.join(tmpdir(),'b15-ios-lifecycle-'));binary=path.join(work,'policy');
const source=String.raw`
#import "FoundationSessionLifecyclePolicyV3.h"
// Shared fixtures encode Android's native pending field names. This mechanical
// adapter maps them to the exact current iOS wire; it contains no policy logic.
static id IOSPending(id p){if(!p||p==NSNull.null)return NSNull.null;if([p[@"kind"]isEqual:@"refresh"]){FSLV3Exact(p,@[@"kind",@"ticket",@"ownerBoot",@"ownerRealm",@"deadline"]);return NSNull.null;}FSLV3Exact(p,@[@"kind",@"ticket",@"ownerBoot",@"ownerRealm",@"cleanupPrevious",@"acknowledged",@"intent"]);FSLV3Require([p[@"kind"]isEqual:@"transition"],@"E_INVALID_REQUEST");return @{@"ticket":p[@"ticket"],@"bootId":p[@"ownerBoot"],@"realmId":p[@"ownerRealm"],@"cleanupPrevious":p[@"cleanupPrevious"],@"acked":p[@"acknowledged"],@"intent":p[@"intent"]};}
static id Run(NSDictionary *c){@try{NSDictionary *s=c[@"state"],*l=c[@"lifecycle"],*r=c[@"request"],*b=c[@"budget"];id pending=[c[@"action"]isEqual:@"ios-pending-codec"]?c[@"pending"]:IOSPending(c[@"pending"]);NSString *app=c[@"appId"],*install=c[@"installation"],*action=c[@"action"];FSLV3Lifecycle(l,b);if([c[@"pending"]isKindOfClass:NSDictionary.class]&&[c[@"pending"][@"kind"]isEqual:@"refresh"]){id refresh=c[@"pending"];FSLV3RefreshAuthority(s,@{@"ticket":refresh[@"ticket"],@"bootId":refresh[@"ownerBoot"],@"realmId":refresh[@"ownerRealm"],@"deadline":refresh[@"deadline"]},l,app,install,b);}id value;
 if([action isEqual:@"ios-pending-codec"]){FSLV3IOSPending(pending);value=@{};}
 else if([action isEqual:@"validate"]){value=@{};}
 else if([action isEqual:@"long-empty"]){NSMutableDictionary *life=FSLV3Copy(l),*state=FSLV3Copy(s);NSDictionary *coverage=@{@"coverageId":l[@"enrollment"][@"debug"][@"coverageId"],@"startGeneration":@0,@"retiredThrough":@(-1)};NSUInteger maxBytes=0;
  for(int n=0;n<10000;n++){@autoreleasepool{NSDictionary *current=@{@"protocolVersion":@3,@"identity":FSLV3StateIdentity(state,app),@"fence":state[@"fence"]};FSLV3Current(state,life,current,app,install,[c[@"now"]unsignedLongLongValue],b);
    NSMutableDictionary *next=FSLV3Copy(state);next[@"fence"][@"generation"]=@([state[@"fence"][@"generation"]longLongValue]+1);next[@"fence"][@"revision"]=@([state[@"fence"][@"revision"]longLongValue]+1);next[@"phase"]=@"transitioning";next[@"cleanupPending"]=@YES;
    life=FSLV3Copy(FSLV3CloseBefore(state,NSNull.null,next,life,app,install,b));next[@"phase"]=@"anonymous";next[@"cleanupPending"]=@NO;state=next;
    NSDictionary *compact=@{@"protocolVersion":@3,@"domain":@"debug",@"fence":state[@"fence"]},*inventory=@{@"coverage":coverage,@"records":@[],@"pins":@[]};NSDictionary *plan=FSLV3Compact(state,NSNull.null,life,compact,inventory,app,install,b);FSLV3Require([plan[@"retained"]count]==0&&[plan[@"removed"]count]==0,@"E_RECOVERY_REQUIRED");coverage=plan[@"coverage"];maxBytes=MAX(maxBytes,FSLV3JSON(life).length);
  }}value=@{@"iterations":@10000,@"candidateCount":@([life[@"candidates"]count]),@"closedThrough":life[@"producerClosedThrough"],@"retiredThrough":coverage[@"retiredThrough"],@"maxLifecycleBytes":@(maxBytes)};}

 else if([action isEqual:@"retained-snapshot"]){FSLV3RetainedSnapshot(s,pending,l,app,install,b);value=@{};}
 else if([action isEqual:@"current"]){FSLV3Current(s,l,r,app,install,[c[@"now"]unsignedLongLongValue],b,pending);value=@{@"identity":r[@"identity"]};}
 else if([action isEqual:@"candidate-context"]){FSLV3CandidateContext(s,pending,l,r,app,install,b);value=@{@"identity":r[@"identity"]};}
 else if([action isEqual:@"candidate"]){FSLV3Candidate(s,pending,l,r,app,install,b);value=@{@"identity":r[@"identity"]};}
 else if([action isEqual:@"pending-cleanup"]){FSLV3Pending(s,pending,l,r,app,install,b);value=@{@"identity":r[@"previousIdentity"]};}
 else if([action isEqual:@"ack"]){value=@{@"confirmations":FSLV3CheckACK(s,pending,l,r,app,install,b)};}
 else if([action isEqual:@"close-before"]){value=@{@"lifecycle":FSLV3CloseBefore(c[@"beforeState"],IOSPending(c[@"beforePending"]),s,l,app,install,b)};}
 else if([action isEqual:@"inspect-retired"]){value=@{@"observation":FSLV3InspectRetired(s,pending,l,r,c[@"inventory"][@"coverage"],app,install,b)};}
 else if([action isEqual:@"compact"]){value=FSLV3Compact(s,pending,l,r,c[@"inventory"],app,install,b);}
 else FSLV3Require(NO,@"E_INVALID_REQUEST");
 NSMutableDictionary *out=[value mutableCopy];out[@"ok"]=@YES;return out;
 }@catch(NSException *e){return @{@"error":[e.name isEqual:FSLV3ErrorDomain]?e.reason:@"UNEXPECTED_NATIVE_EXCEPTION"};}}
int main(int argc,char **argv){@autoreleasepool{NSData *raw=[NSData dataWithContentsOfFile:@(argv[1])];id input=[NSJSONSerialization JSONObjectWithData:raw options:NSJSONReadingMutableContainers error:nil];NSMutableArray *out=[NSMutableArray new];for(NSDictionary *c in input)[out addObject:Run(c)];NSData *result=FSLV3JSON(out);fwrite(result.bytes,1,result.length,stdout);return 0;}}
`;
const file=path.join(work,'policy.mm');writeFileSync(file,source);command('xcrun',['clang++','-std=c++20','-fobjc-arc','-framework','Foundation','-I',NATIVE,file,'-o',binary]);
const sdk=command('xcrun',['--sdk','iphonesimulator','--show-sdk-path']);command('xcrun',['clang++','-std=c++20','-fobjc-arc','-fmodules','-target','arm64-apple-ios15.1-simulator','-isysroot',sdk,'-I',NATIVE,'-c',file,'-o',path.join(work,'sdk-policy.o')]);}
function run(cases){prepare();const file=path.join(work,`case-${++serial}.json`);writeFileSync(file,JSON.stringify(cases));return JSON.parse(command(binary,[file]));}
const fixture=()=>JSON.parse(readFileSync(path.join(import.meta.dirname,'test-cases/session-lifecycle-v3-policy.json'),'utf8'));
after(()=>{if(work)rmSync(work,{recursive:true,force:true});});
native('production iOS lifecycle policy and iOS SDK compile match the shared cross-platform cases',()=>{const cases=fixture().cases;const got=run(cases);const failures=[];for(let n=0;n<cases.length;n++){try{assert.deepEqual(got[n],cases[n].expected);}catch{failures.push({name:cases[n].name,got:got[n],expected:cases[n].expected});}}assert.deepEqual(failures,[]);});
native('production lifecycle helper rejects missing/unknown budget, unknown schema fields, booleans and duplicate native references',()=>{const base=fixture().cases[0];const variants=[];for(const mutate of [c=>delete c.budget,c=>c.budget.extra=1,c=>c.budget.lifecycleBytes=false,c=>c.lifecycle.extra=true,c=>c.lifecycle.formatVersion=true,c=>c.lifecycle.producerClosedThrough=-2,c=>c.request.fence.revision=true,c=>c.request.identity.accountId='bad\n']){const c=structuredClone(base);mutate(c);variants.push(c);}for(const result of run(variants))assert.deepEqual(result,{error:'E_INVALID_REQUEST'});});

native('10000 empty generations call production authority/close/compaction without growing empty identity rows',()=>{const c=structuredClone(fixture().cases[0]);c.action='long-empty';const [result]=run([c]);assert.equal(result.ok,true);assert.equal(result.iterations,10000);assert.equal(result.candidateCount,0);assert.equal(result.closedThrough,c.state.fence.generation+9999);assert.equal(result.retiredThrough,result.closedThrough);assert.ok(result.maxLifecycleBytes<1024);});

native('actual iOS pending codec accepts its own field layout and rejects Android names or unknown fields',()=>{const base=structuredClone(fixture().cases.find(c=>c.action==='pending-cleanup'&&c.expected.ok));base.action='ios-pending-codec';const p=base.pending;base.pending={ticket:p.ticket,intent:p.intent,cleanupPrevious:p.cleanupPrevious,acked:p.acknowledged,bootId:p.ownerBoot,realmId:p.ownerRealm};const bad=structuredClone(base);bad.pending.ownerBoot=bad.pending.bootId;const bool=structuredClone(base);bool.pending.acked=1;assert.deepEqual(run([base,bad,bool]),[{ok:true},{error:'E_INVALID_REQUEST'},{error:'E_INVALID_REQUEST'}]);});
native('production lifecycle UTF-8 bytes preflight accepts exact explicit budget and rejects the next byte',()=>{const base=structuredClone(fixture().cases[0]);base.action='validate';const life=base.lifecycle;for(const [d,e]of Object.entries(life.enrollment))e.coverageId=d+'X'.repeat(240);const id={installation:'i'.repeat(256),appId:'a'.repeat(256),environment:'development',accountId:'u'.repeat(256),generation:3};life.candidates=[0,1,2,3].map(n=>({ticket:('t'+n).padEnd(256,'t'),identity:{...id,generation:n}}));const bytes=Buffer.byteLength(JSON.stringify(life));assert.ok(bytes<65536);base.budget={lifecycleBytes:bytes};const plus=structuredClone(base);plus.budget.lifecycleBytes=bytes-1;assert.deepEqual(run([base,plus]),[{ok:true},{error:'E_IDENTITY_METADATA_CAPACITY'}]);});
