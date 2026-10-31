/** Executes production pure business reducers. Synthetic native facts exercise
 * state/receipt rules only; this is not an OS key, resource IO or bridge test. */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir,homedir} from 'node:os';
import path from 'node:path';
import {spawnSync} from './native-port-process.mjs';
const root=path.resolve(import.meta.dirname,'../../..');
const enabled=process.env.FOUNDATION_NATIVE_BUSINESS_V3_TESTS==='1';
const work=mkdtempSync(path.join(tmpdir(),'session-business-v3-'));
after(()=>rmSync(work,{recursive:true,force:true}));
function run(cmd,args){const r=spawnSync(cmd,args,{cwd:root,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));return r.stdout.trim();}
function jar(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isFile()&&p.endsWith('.jar'))return p;if(entry.isDirectory()){const r=jar(p);if(r)return r;}}}
const input=path.join(root,'tests/native/mobile-host/test-cases/session-payload-v3.json');
const kt=String.raw`package org.foundation.session
import org.json.JSONObject
import java.io.File
fun main(args:Array<String>) {
 val f=JSONObject(File(args[0]).readText());val app=f.getString("appId");val installation=f.getString("installation")
 val reducer=FoundationSessionBusinessReducerV3(app,installation){"native-ticket"}
 var value=JSONObject(f.getJSONArray("cases").getJSONObject(0).getJSONObject("android").toString())
 val fence=value.getJSONObject("state").getJSONObject("fence")
 var latest:JSONObject?=null
 for(n in 0 until 600) {
  val request=JSONObject().put("protocolVersion",3).put("operationId","ensure-"+n).put("fence",JSONObject(fence.toString()))
  val result=reducer.ensureLifecycle(value,request);check(result.reply.getString("status")=="ready");value=result.payload;latest=request
 }
 check(value.getJSONArray("lifecycleReceipts").length()<=224)
 check(reducer.retainedReply(value,JSONObject().put("protocolVersion",3).put("operationId","ensure-0").put("fence",fence))==null)
 val replay=reducer.ensureLifecycle(value,latest!!);check(!replay.changed)
 val changed=JSONObject(latest.toString()).put("fence",JSONObject(fence.toString()).put("revision",999))
 var mismatch=false;try{reducer.ensureLifecycle(value,changed)}catch(e:FoundationSessionLifecyclePolicyV3.Rejected){mismatch=e.code=="E_CANDIDATE_MISMATCH"};check(mismatch)
 val begin=JSONObject().put("protocolVersion",2).put("kind","begin").put("operationId","begin-1").put("fence",JSONObject(fence.toString())).put("intent","switch").put("nextEnvironment",fence.getString("environment"))
 val transition=reducer.negativeTransition(value,begin);value=transition.payload
 check(value.isNull("credentials") && value.getJSONObject("state").getBoolean("cleanupPending"))
 check(!reducer.negativeTransition(value,begin).changed)
 check(!reducer.ensureLifecycle(value,latest).changed)
 val after=value.getJSONObject("state").getJSONObject("fence")
 val previous=JSONObject().put("installation",installation).put("appId",app).put("environment",fence.getString("environment")).put("accountId",JSONObject.NULL).put("generation",fence.getLong("generation"))
 val ack=JSONObject().put("protocolVersion",3).put("operationId","ack-incomplete").put("previousIdentity",previous).put("currentFence",after).put("cleanupTicket","native-ticket")
  .put("query",JSONObject().put("realmId",after.getString("realmId")).put("cleanupTicket","native-ticket").put("previousIdentity",previous).put("status","settled").put("mode","old-realm-settled"))
 var blocked=false;try{reducer.acknowledgeCleanup(value,ack)}catch(e:FoundationSessionLifecyclePolicyV3.Rejected){blocked=e.code=="E_CLEANUP_REQUIRED"};check(blocked)

 fun head(domain:String):JSONObject {
  if(domain in setOf("debug","network"))return JSONObject(value.getJSONObject(domain+"Head").toString())
  return JSONObject(value.getJSONObject("debugHead").toString()).put("domain",domain)
   .put("environments",JSONObject().put("development",JSONObject().put("coverageId","coverage-"+domain).put("startGeneration",0).put("retiredThrough",-1)))
   .put("references",if(domain=="image")JSONObject().put("selection",JSONObject.NULL) else JSONObject())
 }
 for(domain in listOf("debug","image","storage","network")) {
  val fact=reducer.domainFact(value,"native-cleanup-confirmation",domain,head(domain),previous,after,"native-ticket","covered-empty")
  value=reducer.applyDomainFact(value,fact).payload
 }
 value=reducer.acknowledgeCleanup(value,ack).payload
 val readyFence=JSONObject(value.getJSONObject("state").getJSONObject("fence").toString())
 val target=JSONObject(previous.toString()).put("generation",readyFence.getLong("generation")).put("accountId","account-b")
 val credentials=JSONObject().put("accessToken","opaque/token").put("expiresAt",4102444800000L)
 val prepare=JSONObject().put("protocolVersion",3).put("operationId","prepare-1").put("identity",target).put("currentFence",readyFence).put("transitionTicket","native-ticket").put("credentials",credentials)
 val commitment="a".repeat(64)
 value=reducer.prepareCandidate(value,JSONObject().put("kind","native-prepare-candidate").put("request",prepare).put("credentialCommitment",commitment).put("verifiedAt",100)).payload
 for(domain in listOf("debug","image","storage","network")) value=reducer.applyDomainFact(value,reducer.domainFact(value,"native-admission",domain,head(domain),target,readyFence,"native-ticket")).payload
 val commit=JSONObject().put("protocolVersion",2).put("kind","commit").put("operationId","commit-1").put("fence",readyFence).put("ticket","native-ticket").put("accountId","account-b").put("credentials",credentials)
 val commitFact=JSONObject().put("kind","native-commit-candidate").put("request",commit).put("credentialCommitment",commitment).put("verifiedAt",100)
 val committed=reducer.commitCandidate(value,commitFact);value=committed.payload
 check(value.getJSONObject("state").getString("phase")=="authenticated" && value.isNull("pending") && value.getJSONObject("lifecycle").getJSONArray("candidates").length()==0)
 check(!committed.reply.toString().contains("opaque/token") && !reducer.commitCandidate(value,commitFact).changed)
 val refreshBegin=JSONObject().put("protocolVersion",2).put("kind","beginRefresh").put("operationId","refresh-begin").put("fence",JSONObject(value.getJSONObject("state").getJSONObject("fence").toString()))
 value=reducer.refresh(value,JSONObject().put("kind","native-refresh").put("request",refreshBegin).put("ticket","refresh-ticket").put("verifiedAt",100).put("monotonicAt",500)).payload
 val refreshCommit=JSONObject().put("protocolVersion",2).put("kind","commitRefresh").put("operationId","refresh-commit").put("fence",JSONObject(value.getJSONObject("state").getJSONObject("fence").toString())).put("ticket","refresh-ticket").put("credentials",JSONObject(credentials.toString()).put("accessToken","refreshed/token"))
 val refreshFact=JSONObject().put("kind","native-refresh").put("request",refreshCommit).put("ticket","refresh-ticket").put("verifiedAt",200).put("monotonicAt",501)
 val refreshed=reducer.refresh(value,refreshFact);value=refreshed.payload
 check(value.isNull("pending") && value.getJSONObject("credentials").getString("accessToken")=="refreshed/token" && !refreshed.reply.toString().contains("refreshed/token") && !reducer.refresh(value,refreshFact).changed)
 var providerCalls=0
 val candidate=SessionUnverifiedAuthenticationCandidate("account-a","opaque-token",9007199254740000L,null)
 val request=SessionAuthenticationRequest(app,installation,"development","boot-a","realm-a",1,1,"auth-op","auth-ticket","switch","account-a",candidate)
 val auth=FoundationSessionAuthentication.request(SessionAuthenticationProvider {_,completion->providerCalls++;completion.authenticated(SessionVerifiedAuthentication("account-a","opaque-token",9007199254740000L));completion.rejected()},request).join()
 check(candidate.matches(auth)&&providerCalls==1&&!auth.toString().contains("opaque-token"))
 var missing=false;try{FoundationSessionAuthentication.request(null,request).join()}catch(e:Exception){missing=e.cause?.message=="E_AUTHENTICATION_UNAVAILABLE"};check(missing)
 print(JSONObject().put("iterations",600).put("retained",value.getJSONArray("lifecycleReceipts").length()).put("unknownAfterGC",true).put("historicalReplay",true).put("crossRequestRejected",true).put("incompleteACKRejected",true).put("providerOneShot",true).put("fullBusinessCycle",true).put("refreshCycle",true).toString())
}`;
const objc=String.raw`#import "FoundationSessionBusinessReducerV3.h"
int main(int argc,char **argv){@autoreleasepool{
 NSDictionary *f=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:NSJSONReadingMutableContainers error:nil];NSString *app=f[@"appId"],*installation=f[@"installation"];
 NSMutableDictionary *value=FSLV3Copy(f[@"cases"][0][@"ios"]);NSDictionary *fence=FSLV3Copy(value[@"fence"]);NSDictionary *latest=nil;
 for(int n=0;n<600;n++){@autoreleasepool{NSDictionary *request=@{@"protocolVersion":@3,@"operationId":[NSString stringWithFormat:@"ensure-%d",n],@"fence":fence};NSDictionary *result=FSBV3Ensure(value,request,app,installation);FSLV3Require([result[@"reply"][@"status"] isEqual:@"ready"],@"TEST");value=FSLV3Copy(result[@"payload"]);latest=request;}}
 FSLV3Require([value[@"lifecycleReceipts"] count]<=224 && FSBV3RetainedReply(value,@{@"protocolVersion":@3,@"operationId":@"ensure-0",@"fence":fence})==nil,@"TEST");
 FSLV3Require(![FSBV3Ensure(value,latest,app,installation)[@"changed"] boolValue],@"TEST");
 NSMutableDictionary *changed=FSLV3Copy(latest);changed[@"fence"][@"revision"]=@999;BOOL mismatch=NO;
 @try{FSBV3Ensure(value,changed,app,installation);}@catch(NSException *e){mismatch=[e.reason isEqual:@"E_CANDIDATE_MISMATCH"];}FSLV3Require(mismatch,@"TEST");
 NSDictionary *begin=@{@"protocolVersion":@2,@"kind":@"begin",@"operationId":@"begin-1",@"fence":fence,@"intent":@"switch",@"nextEnvironment":fence[@"environment"]};
 NSDictionary *transition=FSBV3NegativeTransition(value,begin,app,installation,^NSString *(NSDictionary *r){return FSBV3LegacyRequestHash(r);},^NSString *{return @"native-ticket";});value=FSLV3Copy(transition[@"payload"]);
 FSLV3Require(value[@"credentials"]==NSNull.null && [FSBV3Public(value)[@"cleanupPending"] boolValue],@"TEST");
 FSLV3Require(![FSBV3NegativeTransition(value,begin,app,installation,^NSString *(NSDictionary *r){return FSBV3LegacyRequestHash(r);},^NSString *{return @"different-ticket";})[@"changed"] boolValue],@"TEST");
 FSLV3Require(![FSBV3Ensure(value,latest,app,installation)[@"changed"] boolValue],@"TEST");
 NSDictionary *previous=@{@"installation":installation,@"appId":app,@"environment":fence[@"environment"],@"accountId":NSNull.null,@"generation":fence[@"generation"]};NSDictionary *after=value[@"fence"];
 NSDictionary *ack=@{@"protocolVersion":@3,@"operationId":@"ack-incomplete",@"previousIdentity":previous,@"currentFence":after,@"cleanupTicket":@"native-ticket",@"query":@{@"realmId":after[@"realmId"],@"cleanupTicket":@"native-ticket",@"previousIdentity":previous,@"status":@"settled",@"mode":@"old-realm-settled"}};
 BOOL blocked=NO;@try{FSBV3Acknowledge(value,ack,app,installation);}@catch(NSException *e){blocked=[e.reason isEqual:@"E_CLEANUP_REQUIRED"];}FSLV3Require(blocked,@"TEST");

 NSDictionary *(^head)(NSString *)=^NSDictionary *(NSString *domain) {
  if([@[@"debug",@"network"] containsObject:domain])return FSLV3Copy(value[[domain stringByAppendingString:@"Head"]]);
  NSMutableDictionary *head=FSLV3Copy(value[@"debugHead"]);head[@"domain"]=domain;
  head[@"environments"]=@{@"development":@{@"coverageId":[@"coverage-" stringByAppendingString:domain],@"startGeneration":@0,@"retiredThrough":@(-1)}};
  head[@"references"]=[domain isEqual:@"image"] ? @{@"selection":NSNull.null} : @{};return head;
 };
 for(NSString *domain in FSLV3Domains())value=FSLV3Copy(FSBV3ApplyDomainFact(value,FSBV3DomainFact(value,@"native-cleanup-confirmation",domain,head(domain),previous,after,@"native-ticket",@"covered-empty",app,installation),app,installation)[@"payload"]);
 value=FSLV3Copy(FSBV3Acknowledge(value,ack,app,installation)[@"payload"]);
 NSDictionary *readyFence=FSLV3Copy(value[@"fence"]);NSMutableDictionary *target=FSLV3Copy(previous);target[@"generation"]=readyFence[@"generation"];target[@"accountId"]=@"account-b";
 NSDictionary *credentials=@{@"accessToken":@"opaque/token",@"expiresAt":@4102444800000};
 NSDictionary *prepare=@{@"protocolVersion":@3,@"operationId":@"prepare-1",@"identity":target,@"currentFence":readyFence,@"transitionTicket":@"native-ticket",@"credentials":credentials};
 NSString *commitment=[@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
 value=FSLV3Copy(FSBV3Prepare(value,@{@"kind":@"native-prepare-candidate",@"request":prepare,@"credentialCommitment":commitment,@"verifiedAt":@100},app,installation)[@"payload"]);
 for(NSString *domain in FSLV3Domains())value=FSLV3Copy(FSBV3ApplyDomainFact(value,FSBV3DomainFact(value,@"native-admission",domain,head(domain),target,readyFence,@"native-ticket",nil,app,installation),app,installation)[@"payload"]);
 NSDictionary *commit=@{@"protocolVersion":@2,@"kind":@"commit",@"operationId":@"commit-1",@"fence":readyFence,@"ticket":@"native-ticket",@"accountId":@"account-b",@"credentials":credentials};
 NSDictionary *commitFact=@{@"kind":@"native-commit-candidate",@"request":commit,@"credentialCommitment":commitment,@"verifiedAt":@100};
 NSDictionary *committed=FSBV3CommitCandidate(value,commitFact,app,installation);value=FSLV3Copy(committed[@"payload"]);
 FSLV3Require([value[@"phase"] isEqual:@"authenticated"] && value[@"pending"]==NSNull.null && [value[@"lifecycle"][@"candidates"] count]==0 &&
   ![[[NSString alloc] initWithData:FSC3JSON(committed[@"reply"]) encoding:NSUTF8StringEncoding] containsString:@"opaque/token"] && ![FSBV3CommitCandidate(value,commitFact,app,installation)[@"changed"] boolValue],@"TEST");
 NSDictionary *refreshBegin=@{@"protocolVersion":@2,@"kind":@"beginRefresh",@"operationId":@"refresh-begin",@"fence":FSLV3Copy(value[@"fence"])};
 value=FSLV3Copy(FSBV3Refresh(value,@{@"kind":@"native-refresh",@"request":refreshBegin,@"ticket":@"refresh-ticket",@"verifiedAt":@100,@"monotonicAt":@500},app,installation)[@"payload"]);
 NSMutableDictionary *newCredentials=FSLV3Copy(credentials);newCredentials[@"accessToken"]=@"refreshed/token";
 NSDictionary *refreshCommit=@{@"protocolVersion":@2,@"kind":@"commitRefresh",@"operationId":@"refresh-commit",@"fence":FSLV3Copy(value[@"fence"]),@"ticket":@"refresh-ticket",@"credentials":newCredentials};
 NSDictionary *refreshFact=@{@"kind":@"native-refresh",@"request":refreshCommit,@"ticket":@"refresh-ticket",@"verifiedAt":@200,@"monotonicAt":@501};
 NSDictionary *refreshed=FSBV3Refresh(value,refreshFact,app,installation);value=FSLV3Copy(refreshed[@"payload"]);
 FSLV3Require(value[@"refresh"]==NSNull.null && [value[@"credentials"][@"accessToken"] isEqual:@"refreshed/token"] &&
   ![[[NSString alloc] initWithData:FSC3JSON(refreshed[@"reply"]) encoding:NSUTF8StringEncoding] containsString:@"refreshed/token"] && ![FSBV3Refresh(value,refreshFact,app,installation)[@"changed"] boolValue],@"TEST");
 NSData *out=FSC3JSON(@{@"iterations":@600,@"retained":@([value[@"lifecycleReceipts"] count]),@"unknownAfterGC":@YES,@"historicalReplay":@YES,@"crossRequestRejected":@YES,@"incompleteACKRejected":@YES,@"fullBusinessCycle":@YES,@"refreshCycle":@YES});fwrite(out.bytes,1,out.length,stdout);return 0;}}
`;
test('production A/I business reducers retain bounded history, preserve replay and refuse invented cleanup ACK',{skip:!enabled},()=>{
 const cache=path.join(homedir(),'.gradle/caches/modules-2/files-2.1');
 const jars=['org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20','org.jetbrains.kotlin/kotlin-stdlib/2.1.20','org.jetbrains.kotlin/kotlin-script-runtime/2.1.20','org.jetbrains.kotlin/kotlin-reflect/1.6.10','org.jetbrains.intellij.deps/trove4j/1.0.20181211','org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0','org.jetbrains/annotations/13.0'].map(p=>jar(path.join(cache,p)));
 const json=jar(path.join(cache,'org.json/json/20180813'));assert.ok(jars.every(Boolean)&&json);
 const session=path.join(root,'packages/foundation-native-session/android/src/main/java/org/foundation/session');
 const storage=path.join(root,'packages/foundation-native-storage/android/src/main/java/org/foundation/storage');
 const files=['FoundationSessionBusinessReducerV3.kt','FoundationSessionEmbeddedDomainReducerV3.kt','FoundationSessionPayloadCodecV3.kt','FoundationSessionLifecyclePolicyV3.kt','FoundationSessionCandidateCommitmentV3.kt','FoundationSessionPersistenceV3.kt','FoundationDebugIdentityRegistry.kt','FoundationSessionReferenceGraphV3.kt','SessionAuthentication.kt'].map(p=>path.join(session,p));
 files.push(...['CommitContracts.kt','ResourceSessionAuthorityV3.kt','FoundationResourceJsonV3.kt'].map(p=>path.join(storage,p)),path.join(root,'packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkFenceGuard.kt'));
 const runner=path.join(work,'BusinessRunner.kt');writeFileSync(runner,kt);const classes=path.join(work,'classes');const cp=[jars[1],jars.at(-1),json].join(':');const java='/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java';
 run(java,['-cp',jars.join(':'),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-classpath',cp,'-d',classes,...files,runner]);
 const android=JSON.parse(run(java,['-cp',classes+':'+cp,'org.foundation.session.BusinessRunnerKt',input]));
 assert.equal(android.providerOneShot,true);delete android.providerOneShot;
 if(process.platform==='darwin'){
  const source=path.join(work,'business.mm');const binary=path.join(work,'business');writeFileSync(source,objc);
  run('xcrun',['clang++','-std=c++20','-fobjc-arc','-framework','Foundation','-I',path.join(root,'packages/foundation-native-session/ios'),source,'-o',binary]);
  const ios=JSON.parse(run(binary,[input]));assert.deepEqual(ios,android);
 }
 assert.equal(android.iterations,600);assert.ok(android.retained<=224);
});
