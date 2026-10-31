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
 val guest=JSONObject().put("state",JSONObject().put("accountId",JSONObject.NULL)).put("credentials",JSONObject.NULL).put("pending",JSONObject.NULL).put("lifecycle",JSONObject().put("candidates",org.json.JSONArray()).put("candidateAuthorization",JSONObject.NULL))
 FoundationSessionAnonymousPolicyV3.requireSource(guest)
 val anonymousCandidate=JSONObject(guest.toString());anonymousCandidate.getJSONObject("lifecycle").put("candidateAuthorization",JSONObject().put("identity",JSONObject().put("accountId",JSONObject.NULL)));FoundationSessionAnonymousPolicyV3.requireSource(anonymousCandidate)
 for(kind in 0 until 5){val old=JSONObject(guest.toString());when(kind){0->old.getJSONObject("state").put("accountId","existing-account");1->old.put("credentials",JSONObject().put("accessToken","preserved"));2->old.put("pending",JSONObject().put("kind","transition").put("cleanupPrevious",JSONObject().put("accountId","existing-account")));3->old.put("pending",JSONObject().put("kind","refresh"));else->old.getJSONObject("lifecycle").put("candidateAuthorization",JSONObject().put("identity",JSONObject().put("accountId","existing-account")))};val before=old.toString();var rejected=false;try{FoundationSessionAnonymousPolicyV3.requireSource(old)}catch(e:IllegalStateException){rejected=e.message=="E_AUTHENTICATION_PROVIDER_REQUIRED"};check(rejected && old.toString()==before)}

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
 val retainedBytes=value.toString();val inspected=reducer.inspectSessionOperation(value,"begin-1")!!
 check(inspected.has("cleanupPrevious") && !inspected.has("restoreCandidate") && !inspected.toString().contains("credentials"))
 inspected.getJSONObject("cleanupPrevious").put("accountId","mutated-read-only-copy")
 check(value.toString()==retainedBytes && reducer.inspectSessionOperation(value,"not-retained")==null)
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
 // Fixed native facts exercise the actual full-codec handoff reducer cycle.
 val hr=FoundationSessionBusinessReducerV3(app,installation){"restore-ticket"}
 fun json(v:JSONObject)=JSONObject(v.toString())
 fun id(v:JSONObject):JSONObject {
   val st=v.getJSONObject("state");val ff=st.getJSONObject("fence")
   return JSONObject().put("installation",installation).put("appId",app)
     .put("environment",ff.get("environment")).put("accountId",st.get("accountId"))
     .put("generation",ff.get("generation"))
 }
 fun debug(v:JSONObject,c:JSONObject,k:String,i:JSONObject,ff:JSONObject,t:String?,at:Long):JSONObject =
   hr.embeddedDomainFact(v,JSONObject().put("kind","native-embedded-domain-command")
     .put("domain","debug").put("command",c).put("admittedAt",at)
     .put("context",JSONObject().put("kind",k).put("identity",i).put("fence",ff)
       .put("ticket",t ?: JSONObject.NULL))).payload
 val externalTemplate=json(value.getJSONObject("debugHead"))
 fun domainHead(v:JSONObject,d:String):JSONObject {
   if(d in setOf("debug","network"))return json(v.getJSONObject(d+"Head"))
   val en=v.getJSONObject("lifecycle").getJSONObject("enrollment").getJSONObject(d)
   return json(externalTemplate).put("domain",d)
     .put("live",org.json.JSONArray()).put("legacy",org.json.JSONArray())
     .put("environments",JSONObject().put(en.getString("environment"),JSONObject()
       .put("coverageId",en.get("coverageId")).put("startGeneration",en.get("startGeneration"))
       .put("retiredThrough",en.getLong("startGeneration")-1)))
     .put("references",if(d=="image")JSONObject().put("selection",JSONObject.NULL) else JSONObject())
 }
 val oldIdentity=id(value);val oldFence=json(value.getJSONObject("state").getJSONObject("fence"))
 val link="foundation-debug://session?url=https%3A%2F%2Fexample.invalid%2Fsession"
 val linkDigest=java.security.MessageDigest.getInstance("SHA-256").digest(link.toByteArray())
   .joinToString(""){"%02x".format(it)}
 val hand=JSONObject().put("kind","debug-handoff").put("debugSessionId","debug-session")
   .put("moduleId","demo_a").put("namespace","debug/debug-session/demo_a")
   .put("owner",JSONObject().put("moduleId","debug-host").put("sessionId","host-old"))
   .put("link",link).put("digest",linkDigest).put("expiresAt",3000)
 val seeded=debug(value,hand,"current",oldIdentity,oldFence,null,1000)
 fun beginHandoff(intent:String,at:Long):JSONObject {
   val request=JSONObject().put("protocolVersion",2).put("kind","begin")
     .put("operationId","handoff-begin").put("fence",oldFence)
     .put("intent",intent).put("nextEnvironment",oldFence.get("environment"))
   return hr.negativeTransitionFact(seeded,JSONObject().put("kind","native-negative-transition")
     .put("request",request).put("admittedAt",at)).payload
 }
 for((intent,at) in listOf("switch" to 1200L,"logout" to 1200L,"restore" to 0L,"restore" to 4000L))
   check(beginHandoff(intent,at).getJSONObject("debugHead").getJSONObject("references").isNull("handoffEscrow"))
 var hv=beginHandoff("restore",1200)
 check(!hv.getJSONObject("debugHead").getJSONObject("references").isNull("handoffEscrow"))
 val fail=JSONObject().put("protocolVersion",2).put("kind","fail").put("operationId","handoff-fail")
   .put("fence",hv.getJSONObject("state").getJSONObject("fence"))
   .put("ticket","restore-ticket").put("reason","authentication")
 check(hr.negativeTransitionFact(hv,JSONObject().put("kind","native-negative-transition")
   .put("request",fail).put("admittedAt",1250)).payload.getJSONObject("debugHead")
   .getJSONObject("references").isNull("handoffEscrow"))
 val cleanupFence=json(hv.getJSONObject("state").getJSONObject("fence"))
 hv=debug(hv,JSONObject().put("kind","retire"),"cleanup",oldIdentity,cleanupFence,"restore-ticket",1300)
 hv=debug(hv,JSONObject().put("kind","debug-clear-retired")
   .put("expectedRevision",hv.getJSONObject("debugHead").get("revision")),
   "cleanup",oldIdentity,cleanupFence,"restore-ticket",1301)
 hv=debug(hv,JSONObject().put("kind","finish"),"cleanup",oldIdentity,cleanupFence,"restore-ticket",1302)
 check(hv.getJSONObject("debugHead").getJSONArray("live").getJSONObject(0).getString("status")=="completed")
 check(hv.getJSONObject("debugHead").getJSONArray("live").getJSONObject(0)
   .getJSONObject("payload").getJSONArray("sessions").length()==1)
 for(d in listOf("debug","image","storage","network"))
   hv=hr.applyDomainFact(hv,hr.domainFact(hv,"native-cleanup-confirmation",d,domainHead(hv,d),
     oldIdentity,cleanupFence,"restore-ticket",if(d=="debug")"physical" else "covered-empty")).payload
 val ha=JSONObject().put("protocolVersion",3).put("operationId","handoff-ack")
   .put("previousIdentity",oldIdentity).put("currentFence",cleanupFence).put("cleanupTicket","restore-ticket")
   .put("query",JSONObject().put("realmId",cleanupFence.get("realmId"))
     .put("cleanupTicket","restore-ticket").put("previousIdentity",oldIdentity)
     .put("status","settled").put("mode","old-realm-settled"))
 hv=hr.acknowledgeCleanup(hv,ha).payload
 val ready=json(hv.getJSONObject("state").getJSONObject("fence"))
 fun preparedHandoff(account:String):Pair<JSONObject,JSONObject> {
   val target=json(oldIdentity).put("generation",ready.get("generation")).put("accountId",account)
   val p=JSONObject().put("protocolVersion",3).put("operationId","handoff-prepare")
     .put("identity",target).put("currentFence",ready).put("transitionTicket","restore-ticket")
     .put("credentials",credentials)
   val next=hr.prepareCandidate(hv,JSONObject().put("kind","native-prepare-candidate")
     .put("request",p).put("credentialCommitment","b".repeat(64)).put("verifiedAt",1400)).payload
   return next to target
 }
 val (wrongAccount,wrongTarget)=preparedHandoff("wrong-account")
 check(debug(wrongAccount,JSONObject().put("kind","admit"),"candidate",wrongTarget,ready,
   "restore-ticket",1500).getJSONObject("debugHead").getJSONObject("references").isNull("handoffEscrow"))
 val (prepared,restoreTarget)=preparedHandoff(oldIdentity.getString("accountId"))
 check(debug(prepared,JSONObject().put("kind","admit"),"candidate",restoreTarget,ready,
   "restore-ticket",4000).getJSONObject("debugHead").getJSONObject("references").isNull("handoffEscrow"))
 var wrongTicket=false
 try{debug(prepared,JSONObject().put("kind","admit"),"candidate",restoreTarget,ready,"wrong-ticket",1500)}
 catch(_:Exception){wrongTicket=true};check(wrongTicket)
 hv=debug(prepared,JSONObject().put("kind","admit"),"candidate",restoreTarget,ready,"restore-ticket",1500)
 check(hv.getJSONObject("debugHead").getJSONArray("live").length()==1)
 for(d in listOf("debug","image","storage","network"))
   hv=hr.applyDomainFact(hv,hr.domainFact(hv,"native-admission",d,domainHead(hv,d),restoreTarget,
     ready,"restore-ticket")).payload
 val hc=JSONObject().put("protocolVersion",2).put("kind","commit").put("operationId","handoff-commit")
   .put("fence",ready).put("ticket","restore-ticket").put("accountId",oldIdentity.get("accountId"))
   .put("credentials",credentials)
 hv=hr.commitCandidate(hv,JSONObject().put("kind","native-commit-candidate").put("request",hc)
   .put("credentialCommitment","b".repeat(64)).put("verifiedAt",1600)).payload
 check(!hv.getJSONObject("debugHead").getJSONObject("references").isNull("handoffEscrow"))
 // A completed escrow source still owns its exact namespace until consume.
 for((sid,mid) in listOf("debug-session" to "demo_a","DEBUG-SESSION" to "DEMO_A")) {
   val before=hv.toString();var aliasRejected=false
   try{debug(hv,JSONObject().put("kind","debug-session").put("debugSessionId",sid)
     .put("moduleId",mid).put("namespace","debug/$sid/$mid")
     .put("owner",JSONObject().put("moduleId","debug-host").put("sessionId","host-alias")),
     "current",restoreTarget,hv.getJSONObject("state").getJSONObject("fence"),null,1699)}
   catch(_:Exception){aliasRejected=true}
   check(aliasRejected && hv.toString()==before)
 }
 hv=debug(hv,JSONObject().put("kind","debug-consume-handoff")
   .put("owner",JSONObject().put("moduleId","debug-host").put("sessionId","host-new")),
   "current",restoreTarget,hv.getJSONObject("state").getJSONObject("fence"),null,1700)
 check(hv.getJSONObject("debugHead").getJSONObject("references").isNull("handoffEscrow"))
 val handoffRows=hv.getJSONObject("debugHead").getJSONArray("live")
 check(handoffRows.length()==2 && handoffRows.getJSONObject(0).getJSONObject("payload")
   .getJSONArray("sessions").length()==0 && handoffRows.getJSONObject(1).getJSONObject("payload")
   .getJSONArray("sessions").length()==1)

 var providerCalls=0
 val candidate=SessionUnverifiedAuthenticationCandidate("account-a","opaque-token",9007199254740000L,null)
 val request=SessionAuthenticationRequest(app,installation,"development","boot-a","realm-a",1,1,"auth-op","auth-ticket","switch","account-a",candidate)
 val auth=FoundationSessionAuthentication.request(SessionAuthenticationProvider {_,completion->providerCalls++;completion.authenticated(SessionVerifiedAuthentication("account-a","opaque-token",9007199254740000L));completion.rejected()},request).join()
 check(candidate.matches(auth)&&providerCalls==1&&!auth.toString().contains("opaque-token"))
 var missing=false;try{FoundationSessionAuthentication.request(null,request).join()}catch(e:Exception){missing=e.cause?.message=="E_AUTHENTICATION_UNAVAILABLE"};check(missing)
 print(JSONObject().put("iterations",600).put("retained",value.getJSONArray("lifecycleReceipts").length()).put("unknownAfterGC",true).put("historicalReplay",true).put("crossRequestRejected",true).put("incompleteACKRejected",true).put("providerOneShot",true).put("fullBusinessCycle",true).put("refreshCycle",true).toString())
}`;
const objc=String.raw`#import "FoundationSessionBusinessReducerV3.h"
#import "FoundationSessionAnonymousPolicyV3.h"
int main(int argc,char **argv){@autoreleasepool{
 NSDictionary *guest=@{@"accountId":NSNull.null,@"credentials":NSNull.null,@"pending":NSNull.null,@"lifecycle":@{@"candidates":@[],@"candidateAuthorization":NSNull.null}};FoundationSessionRequireAnonymousSourceV3(guest);
 NSMutableDictionary *anonymousCandidate=FSLV3Copy(guest);anonymousCandidate[@"lifecycle"][@"candidateAuthorization"]=@{@"identity":@{@"accountId":NSNull.null}};FoundationSessionRequireAnonymousSourceV3(anonymousCandidate);
 for(int kind=0;kind<5;kind++){NSMutableDictionary *old=FSLV3Copy(guest);switch(kind){case 0:old[@"accountId"]=@"existing-account";break;case 1:old[@"credentials"]=@{@"accessToken":@"preserved"};break;case 2:old[@"pending"]=@{@"kind":@"transition",@"cleanupPrevious":@{@"accountId":@"existing-account"}};break;case 3:old[@"pending"]=@{@"kind":@"refresh"};break;default:old[@"lifecycle"][@"candidateAuthorization"]=@{@"identity":@{@"accountId":@"existing-account"}};break;}NSData *before=FSC3JSON(old);BOOL rejected=NO;@try{FoundationSessionRequireAnonymousSourceV3(old);}@catch(NSException *e){rejected=[e.reason isEqual:@"E_AUTHENTICATION_PROVIDER_REQUIRED"];}FSLV3Require(rejected && [before isEqual:FSC3JSON(old)],@"TEST_GUEST_PRESERVES_OLD_AUTH");}

 NSDictionary *f=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:NSJSONReadingMutableContainers error:nil];NSString *app=f[@"appId"],*installation=f[@"installation"];
 NSMutableDictionary *value=FSLV3Copy(f[@"cases"][0][@"ios"]);NSDictionary *fence=FSLV3Copy(value[@"fence"]);NSDictionary *latest=nil;
 for(int n=0;n<600;n++){@autoreleasepool{NSDictionary *request=@{@"protocolVersion":@3,@"operationId":[NSString stringWithFormat:@"ensure-%d",n],@"fence":fence};NSDictionary *result=FSBV3Ensure(value,request,app,installation);FSLV3Require([result[@"reply"][@"status"] isEqual:@"ready"],@"TEST");value=FSLV3Copy(result[@"payload"]);latest=request;}}
 FSLV3Require([value[@"lifecycleReceipts"] count]<=224 && FSBV3RetainedReply(value,@{@"protocolVersion":@3,@"operationId":@"ensure-0",@"fence":fence})==nil,@"TEST");
 FSLV3Require(![FSBV3Ensure(value,latest,app,installation)[@"changed"] boolValue],@"TEST");
 NSMutableDictionary *changed=FSLV3Copy(latest);changed[@"fence"][@"revision"]=@999;BOOL mismatch=NO;
 @try{FSBV3Ensure(value,changed,app,installation);}@catch(NSException *e){mismatch=[e.reason isEqual:@"E_CANDIDATE_MISMATCH"];}FSLV3Require(mismatch,@"TEST");
 NSDictionary *begin=@{@"protocolVersion":@2,@"kind":@"begin",@"operationId":@"begin-1",@"fence":fence,@"intent":@"switch",@"nextEnvironment":fence[@"environment"]};
 NSDictionary *transition=FSBV3NegativeTransition(value,begin,app,installation,^NSString *(NSDictionary *r){return FSBV3LegacyRequestHash(r);},^NSString *{return @"native-ticket";});value=FSLV3Copy(transition[@"payload"]);
 NSData *retainedBytes=FSC3JSON(value);NSMutableDictionary *inspected=FSLV3Copy(FSBV3InspectSessionOperation(value,@"begin-1",app,installation));
 FSLV3Require(inspected[@"cleanupPrevious"]!=nil && inspected[@"restoreCandidate"]==nil && ![[[NSString alloc]initWithData:FSC3JSON(inspected)encoding:NSUTF8StringEncoding]containsString:@"credentials"],@"TEST_FULL_RETAINED_PUBLIC_REPLY");
 inspected[@"cleanupPrevious"][@"accountId"]=@"mutated-read-only-copy";
 FSLV3Require([FSC3JSON(value)isEqual:retainedBytes] && FSBV3InspectSessionOperation(value,@"not-retained",app,installation)==nil,@"TEST_READ_ONLY_UNKNOWN_INSPECTION");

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
 // Same full-codec metadata cycle as Android, with the flat iOS payload shape.
 NSDictionary *(^nativeDebug)(NSDictionary *,NSDictionary *,NSString *,NSDictionary *,NSDictionary *,NSString *,uint64_t)=
 ^NSDictionary *(NSDictionary *v,NSDictionary *command,NSString *kind,NSDictionary *identity,NSDictionary *fence,NSString *ticket,uint64_t at){
  return FSLV3Copy(FSBV3EmbeddedDomainFact(v,@{@"kind":@"native-embedded-domain-command",@"domain":@"debug",
   @"command":command,@"admittedAt":@(at),@"context":@{@"kind":kind,@"identity":identity,
   @"fence":fence,@"ticket":ticket ?: NSNull.null}},app,installation)[@"payload"]);
 };
 NSDictionary *externalTemplate=FSLV3Copy(value[@"debugHead"]);
 NSDictionary *(^handoffHead)(NSDictionary *,NSString *)=^NSDictionary *(NSDictionary *v,NSString *d){
  if([@[@"debug",@"network"] containsObject:d])return FSLV3Copy(v[[d stringByAppendingString:@"Head"]]);
  NSDictionary *en=v[@"lifecycle"][@"enrollment"][d];NSMutableDictionary *h=FSLV3Copy(externalTemplate);
  h[@"domain"]=d;h[@"live"]=@[];h[@"legacy"]=@[];
  h[@"environments"]=@{en[@"environment"]:@{@"coverageId":en[@"coverageId"],
    @"startGeneration":en[@"startGeneration"],@"retiredThrough":@([en[@"startGeneration"] longLongValue]-1)}};
  h[@"references"]=[d isEqual:@"image"]?@{@"selection":NSNull.null}:@{};return h;
 };
 NSDictionary *oldIdentity=FSLV3StateIdentity(FSBV3Public(value),app),*oldFence=FSLV3Copy(value[@"fence"]);
 NSString *link=@"foundation-debug://session?url=https%3A%2F%2Fexample.invalid%2Fsession";
 NSData *linkBytes=[link dataUsingEncoding:NSUTF8StringEncoding];uint8_t linkHash[32];
 CC_SHA256(linkBytes.bytes,(CC_LONG)linkBytes.length,linkHash);NSMutableString *linkDigest=[NSMutableString new];
 for(int i=0;i<32;i++)[linkDigest appendFormat:@"%02x",linkHash[i]];
 NSDictionary *hand=@{@"kind":@"debug-handoff",@"debugSessionId":@"debug-session",@"moduleId":@"demo_a",
   @"namespace":@"debug/debug-session/demo_a",@"owner":@{@"moduleId":@"debug-host",@"sessionId":@"host-old"},
   @"link":link,@"digest":linkDigest,@"expiresAt":@3000};
 NSDictionary *seeded=nativeDebug(value,hand,@"current",oldIdentity,oldFence,nil,1000);
 NSDictionary *(^beginHandoff)(NSString *,uint64_t)=^NSDictionary *(NSString *intent,uint64_t at){
  NSDictionary *request=@{@"protocolVersion":@2,@"kind":@"begin",@"operationId":@"handoff-begin",
   @"fence":oldFence,@"intent":intent,@"nextEnvironment":oldFence[@"environment"]};
  return FSLV3Copy(FSBV3ApplyBusiness(seeded,@{@"kind":@"native-negative-transition",@"request":request,
   @"admittedAt":@(at)},app,installation,^NSString *{return @"restore-ticket";})[@"payload"]);
 };
 for(NSDictionary *negative in @[@{@"intent":@"switch",@"at":@1200},@{@"intent":@"logout",@"at":@1200},
   @{@"intent":@"restore",@"at":@0},@{@"intent":@"restore",@"at":@4000}])
  FSLV3Require(beginHandoff(negative[@"intent"],[negative[@"at"] unsignedLongLongValue])
   [@"debugHead"][@"references"][@"handoffEscrow"]==NSNull.null,@"TEST_HANDOFF_NEGATIVE_BEGIN");
 NSMutableDictionary *hv=FSLV3Copy(beginHandoff(@"restore",1200));
 FSLV3Require(hv[@"debugHead"][@"references"][@"handoffEscrow"]!=NSNull.null,@"TEST_HANDOFF_ESCROW");
 NSDictionary *fail=@{@"protocolVersion":@2,@"kind":@"fail",@"operationId":@"handoff-fail",
   @"fence":hv[@"fence"],@"ticket":@"restore-ticket",@"reason":@"authentication"};
 FSLV3Require(FSBV3ApplyBusiness(hv,@{@"kind":@"native-negative-transition",@"request":fail,@"admittedAt":@1250},
   app,installation,^NSString *{return @"unused";})[@"payload"][@"debugHead"][@"references"][@"handoffEscrow"]
   ==NSNull.null,@"TEST_HANDOFF_FAIL");
 NSDictionary *cleanupFence=FSLV3Copy(hv[@"fence"]);
 hv=FSLV3Copy(nativeDebug(hv,@{@"kind":@"retire"},@"cleanup",oldIdentity,cleanupFence,@"restore-ticket",1300));
 hv=FSLV3Copy(nativeDebug(hv,@{@"kind":@"debug-clear-retired",@"expectedRevision":hv[@"debugHead"][@"revision"]},
   @"cleanup",oldIdentity,cleanupFence,@"restore-ticket",1301));
 hv=FSLV3Copy(nativeDebug(hv,@{@"kind":@"finish"},@"cleanup",oldIdentity,cleanupFence,@"restore-ticket",1302));
 FSLV3Require([hv[@"debugHead"][@"live"][0][@"status"] isEqual:@"completed"] &&
   [hv[@"debugHead"][@"live"][0][@"payload"][@"sessions"] count]==1,@"TEST_HANDOFF_STUB");
 for(NSString *d in FSLV3Domains())hv=FSLV3Copy(FSBV3ApplyDomainFact(hv,FSBV3DomainFact(hv,
   @"native-cleanup-confirmation",d,handoffHead(hv,d),oldIdentity,cleanupFence,@"restore-ticket",
   [d isEqual:@"debug"]?@"physical":@"covered-empty",app,installation),app,installation)[@"payload"]);
 NSDictionary *ha=@{@"protocolVersion":@3,@"operationId":@"handoff-ack",@"previousIdentity":oldIdentity,
   @"currentFence":cleanupFence,@"cleanupTicket":@"restore-ticket",@"query":@{@"realmId":cleanupFence[@"realmId"],
   @"cleanupTicket":@"restore-ticket",@"previousIdentity":oldIdentity,@"status":@"settled",@"mode":@"old-realm-settled"}};
 hv=FSLV3Copy(FSBV3Acknowledge(hv,ha,app,installation)[@"payload"]);
 NSDictionary *ready=FSLV3Copy(hv[@"fence"]),*acked=FSLV3Copy(hv);
 NSDictionary *(^preparedHandoff)(NSString *)=^NSDictionary *(NSString *account){
  NSMutableDictionary *target=FSLV3Copy(oldIdentity);target[@"generation"]=ready[@"generation"];target[@"accountId"]=account;
  NSDictionary *p=@{@"protocolVersion":@3,@"operationId":@"handoff-prepare",@"identity":target,
   @"currentFence":ready,@"transitionTicket":@"restore-ticket",@"credentials":credentials};
  NSDictionary *next=FSBV3Prepare(acked,@{@"kind":@"native-prepare-candidate",@"request":p,
   @"credentialCommitment":[@"" stringByPaddingToLength:64 withString:@"b" startingAtIndex:0],
   @"verifiedAt":@1400},app,installation)[@"payload"];return @{@"value":next,@"target":target};
 };
 NSDictionary *wrong=preparedHandoff(@"wrong-account");
 FSLV3Require(nativeDebug(wrong[@"value"],@{@"kind":@"admit"},@"candidate",wrong[@"target"],ready,
   @"restore-ticket",1500)[@"debugHead"][@"references"][@"handoffEscrow"]==NSNull.null,@"TEST_HANDOFF_ACCOUNT");
 NSDictionary *prepared=preparedHandoff(oldIdentity[@"accountId"]),*restoreTarget=prepared[@"target"];
 FSLV3Require(nativeDebug(prepared[@"value"],@{@"kind":@"admit"},@"candidate",restoreTarget,ready,
   @"restore-ticket",4000)[@"debugHead"][@"references"][@"handoffEscrow"]==NSNull.null,@"TEST_HANDOFF_EXPIRY");
 BOOL wrongTicket=NO;@try{nativeDebug(prepared[@"value"],@{@"kind":@"admit"},@"candidate",restoreTarget,
   ready,@"wrong-ticket",1500);}@catch(NSException *e){wrongTicket=YES;}FSLV3Require(wrongTicket,@"TEST_HANDOFF_TICKET");
 hv=FSLV3Copy(nativeDebug(prepared[@"value"],@{@"kind":@"admit"},@"candidate",restoreTarget,ready,@"restore-ticket",1500));
 FSLV3Require([hv[@"debugHead"][@"live"] count]==1,@"TEST_NO_CANDIDATE_PRODUCER");
 for(NSString *d in FSLV3Domains())hv=FSLV3Copy(FSBV3ApplyDomainFact(hv,FSBV3DomainFact(hv,@"native-admission",
   d,handoffHead(hv,d),restoreTarget,ready,@"restore-ticket",nil,app,installation),app,installation)[@"payload"]);
 NSDictionary *hc=@{@"protocolVersion":@2,@"kind":@"commit",@"operationId":@"handoff-commit",@"fence":ready,
   @"ticket":@"restore-ticket",@"accountId":oldIdentity[@"accountId"],@"credentials":credentials};
 hv=FSLV3Copy(FSBV3CommitCandidate(hv,@{@"kind":@"native-commit-candidate",@"request":hc,
   @"credentialCommitment":[@"" stringByPaddingToLength:64 withString:@"b" startingAtIndex:0],
   @"verifiedAt":@1600},app,installation)[@"payload"]);
 FSLV3Require(hv[@"debugHead"][@"references"][@"handoffEscrow"]!=NSNull.null,@"TEST_HANDOFF_COMMIT");
 for(NSArray *pair in @[@[@"debug-session",@"demo_a"],@[@"DEBUG-SESSION",@"DEMO_A"]]) {
  NSData *before=FSC3JSON(hv);BOOL refused=NO;
  @try{nativeDebug(hv,@{@"kind":@"debug-session",@"debugSessionId":pair[0],@"moduleId":pair[1],
   @"namespace":[NSString stringWithFormat:@"debug/%@/%@",pair[0],pair[1]],
   @"owner":@{@"moduleId":@"debug-host",@"sessionId":@"host-alias"}},@"current",restoreTarget,hv[@"fence"],nil,1699);}
  @catch(NSException *){refused=YES;}
  FSLV3Require(refused && [before isEqual:FSC3JSON(hv)],@"TEST_COMPLETED_STUB_NAMESPACE_ALIAS");
 }
 hv=FSLV3Copy(nativeDebug(hv,@{@"kind":@"debug-consume-handoff",@"owner":@{@"moduleId":@"debug-host",
   @"sessionId":@"host-new"}},@"current",restoreTarget,hv[@"fence"],nil,1700));
 FSLV3Require(hv[@"debugHead"][@"references"][@"handoffEscrow"]==NSNull.null &&
   [hv[@"debugHead"][@"live"] count]==2 && [hv[@"debugHead"][@"live"][0][@"payload"][@"sessions"] count]==0 &&
   [hv[@"debugHead"][@"live"][1][@"payload"][@"sessions"] count]==1,@"TEST_HANDOFF_CONSUMED");

 NSData *out=FSC3JSON(@{@"iterations":@600,@"retained":@([value[@"lifecycleReceipts"] count]),@"unknownAfterGC":@YES,@"historicalReplay":@YES,@"crossRequestRejected":@YES,@"incompleteACKRejected":@YES,@"fullBusinessCycle":@YES,@"refreshCycle":@YES});fwrite(out.bytes,1,out.length,stdout);return 0;}}
`;
test('production A/I business reducers retain bounded history, preserve replay and refuse invented cleanup ACK',{skip:!enabled},()=>{
 const cache=path.join(homedir(),'.gradle/caches/modules-2/files-2.1');
 const jars=['org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20','org.jetbrains.kotlin/kotlin-stdlib/2.1.20','org.jetbrains.kotlin/kotlin-script-runtime/2.1.20','org.jetbrains.kotlin/kotlin-reflect/1.6.10','org.jetbrains.intellij.deps/trove4j/1.0.20181211','org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0','org.jetbrains/annotations/13.0'].map(p=>jar(path.join(cache,p)));
 const json=jar(path.join(cache,'org.json/json/20180813'));assert.ok(jars.every(Boolean)&&json);
 const session=path.join(root,'packages/foundation-native-session/android/src/main/java/org/foundation/session');
 const storage=path.join(root,'packages/foundation-native-storage/android/src/main/java/org/foundation/storage');
 const files=['FoundationSessionBusinessReducerV3.kt','FoundationSessionEmbeddedDomainReducerV3.kt','FoundationSessionDebugCommandsV3.kt','FoundationSessionPayloadCodecV3.kt','FoundationSessionLifecyclePolicyV3.kt','FoundationSessionCandidateCommitmentV3.kt','FoundationSessionPersistenceV3.kt','FoundationDebugIdentityRegistry.kt','FoundationSessionReferenceGraphV3.kt','SessionAuthentication.kt','FoundationSessionAnonymousPolicyV3.kt','FoundationSessionDebugTransitionV3.kt'].map(p=>path.join(session,p));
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

const firstEnrollmentObjC = String.raw`#import "FoundationSessionBusinessReducerV3.h"
static NSMutableDictionary *Seed(NSDictionary *f, NSNumber *generation, NSUInteger mode) {
  NSMutableDictionary *v = FSLV3Copy(f[@"cases"][0][@"ios"]);
  v[@"fence"][@"generation"] = generation;
  v[@"lifecycle"][@"enrollment"] = [NSMutableDictionary new];
  v[@"lifecycle"][@"producerClosedThrough"] = @(-1);
  v[@"lifecycle"][@"migration"] = NSNull.null;
  v[@"lifecycleReceipts"] = [NSMutableArray new];
  v[@"receipts"] = [NSMutableDictionary new];
  v[@"order"] = [NSMutableArray new];
  for (NSString *d in @[ @"debug", @"network" ]) {
    NSMutableDictionary *h = v[[d stringByAppendingString:@"Head"]];
    h[@"environments"] = [NSMutableDictionary new];
    h[@"live"] = [NSMutableArray new];
    h[@"legacy"] = [NSMutableArray new];
    h[@"revision"] = @0;
    if (mode) {
      h[@"environments"][@"development"] = @{
        @"coverageId" : [@"old-" stringByAppendingString:d],
        @"startGeneration" : @0,
        @"retiredThrough" : @(-1)
      };
      if (mode == 2)
        v[@"lifecycle"][@"enrollment"][d] = @{
          @"coverageId" : [@"old-" stringByAppendingString:d],
          @"environment" : @"development",
          @"startGeneration" : @0
        };
    }
  }
  if (mode == 3) {
    NSMutableDictionary *previous = FSLV3Copy(FSBV3Public(v));
    previous[@"fence"][@"generation"] = @([generation longLongValue] - 1);
    v[@"phase"] = @"transitioning";
    v[@"pending"] = @{
      @"ticket" : @"preserved-native-ticket",
      @"intent" : @"restore",
      @"cleanupPrevious" : previous,
      @"acked" : @NO,
      @"bootId" : v[@"fence"][@"bootId"],
      @"realmId" : v[@"fence"][@"realmId"]
    };
  }
  FSC3Validate(v, f[@"appId"], f[@"installation"]);
  return v;
}
static NSDictionary *Command(NSDictionary *v, NSString *domain, NSString *coverage, NSString *app) {
  return @{
    @"kind" : @"native-embedded-domain-enrollment",
    @"domain" : domain,
    @"command" : @{@"kind" : @"enroll", @"coverageId" : coverage},
    @"admittedAt" : @1234,
    @"context" : @{
      @"kind" : @"enrollment",
      @"identity" : FSLV3StateIdentity(FSBV3Public(v), app),
      @"fence" : v[@"fence"],
      @"ticket" : NSNull.null
    }
  };
}
int main(int argc, char **argv) {
  @autoreleasepool {
    NSDictionary *f =
        [NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])]
                                        options:NSJSONReadingMutableContainers
                                          error:nil];
    NSString *app = f[@"appId"], *installation = f[@"installation"];
    NSUInteger positives = 0, negatives = 0;
    for (NSString *domain in @[ @"debug", @"network" ])
      for (NSNumber *generation in @[ @0, @1, @7 ])
        for (NSUInteger mode = 0; mode < 4; mode++) {
          if (mode == 3 && [generation isEqual:@0])
            continue;
          NSMutableDictionary *source = Seed(f, generation, mode);
          NSData *before = FSC3JSON(source);
          NSString *name = [domain stringByAppendingString:@"Head"],
                   *other = [[domain isEqual:@"debug"] ? @"network" : @"debug"
                       stringByAppendingString:@"Head"];
          NSString *coverage = mode ? [@"old-" stringByAppendingString:domain] : @"native-coverage";
          NSDictionary *request = Command(source, domain, coverage, app);
          NSDictionary *result = FSBV3EmbeddedDomainFact(source, request, app, installation),
                       *target = result[@"payload"];
          FSC3Validate(target, app, installation);
          FSLV3Require([before isEqual:FSC3JSON(source)] &&
                           [FSC3JSON(source[other]) isEqual:FSC3JSON(target[other])] &&
                           [source[@"pending"] isEqual:target[@"pending"]],
                       @"TEST_SOURCE_OTHER_DOMAIN_PENDING_PRESERVED");
          FSLV3Require(
              [target[@"lifecycle"][@"enrollment"][domain][@"coverageId"] isEqual:coverage] &&
                  [target[name][@"environments"][@"development"][@"startGeneration"]
                      isEqual:mode ? @0 : generation],
              @"TEST_EXACT_NATIVE_ENROLLMENT");
          FSLV3Require([target[@"lifecycle"][@"producerClosedThrough"] longLongValue] ==
                               (mode == 2 ? -1 : [generation longLongValue] - 1) &&
                           [target[@"lifecycle"][@"candidates"] count] == 0 &&
                           target[@"lifecycle"][@"candidateAuthorization"] == NSNull.null &&
                           target[@"lifecycle"][@"cleanupConfirmation"] == NSNull.null,
                       @"TEST_NO_INVENTED_AUTHORITY");
          FSLV3Require(![FSBV3EmbeddedDomainFact(target, request, app, installation)[@"changed"]
                           boolValue] &&
                           [FSC3JSON(target)
                               isEqual:FSC3JSON(FSBV3EmbeddedDomainFact(source, request, app,
                                                                        installation)[@"payload"])],
                       @"TEST_EXACT_REPLAY");
          NSDictionary *confirmation =
              FSBV3EnrollmentFactAt(target, domain, target[name], app, installation, @1234);
          FSLV3Require([confirmation[@"admittedAt"] isEqual:@1234] &&
                           ![FSBV3ApplyEnrollmentFact(target, confirmation, app,
                                                      installation)[@"changed"] boolValue],
                       @"TEST_NATIVE_READBACK_CONFIRMATION_IDEMPOTENT");
          positives++;
        }
    NSMutableDictionary *source = Seed(f, @1, 0);
    NSDictionary *request = Command(source, @"debug", @"native-coverage", app);
    NSDictionary *target = FSBV3EmbeddedDomainFact(source, request, app, installation)[@"payload"];
    for (NSUInteger mode = 0; mode < 9; mode++) {
      NSData *before = FSC3JSON(target);
      BOOL rejected = NO;
      @try {
        if (mode < 5) {
          NSMutableDictionary *bad = FSLV3Copy(request);
          switch (mode) {
          case 0:
            bad[@"command"][@"coverageId"] = @"wrong-coverage";
            break;
          case 1:
            bad[@"context"][@"fence"][@"revision"] = @999;
            break;
          case 2:
            bad[@"domain"] = @"storage";
            break;
          case 3:
            bad[@"context"][@"kind"] = @"current";
            break;
          default:
            bad[@"admittedAt"] = @0;
            break;
          }
          FSBV3EmbeddedDomainFact(target, bad, app, installation);
        } else {
          NSMutableDictionary *bad = FSLV3Copy(request);
          switch (mode) {
          case 5:
            bad[@"headRevision"] = @999;
            break;
          case 6:
            bad[@"headDigest"] = @"untrusted-head-proof";
            break;
          case 7:
            bad[@"command"][@"revision"] = @999;
            break;
          default:
            bad[@"context"][@"identity"][@"generation"] = @0;
            break;
          }
          FSBV3EmbeddedDomainFact(target, bad, app, installation);
        }
      } @catch (NSException *) {
        rejected = YES;
      }
      FSLV3Require(rejected && [before isEqual:FSC3JSON(target)],
                   @"TEST_REJECTED_INPUT_HAS_NO_MUTATION");
      negatives++;
    }
    // Generated with the actual pre-atomic reducer at f789b60, never rewritten from new behavior.
    NSDictionary *legacySource = Seed(f, @0, 0);
    NSMutableDictionary *legacyFact =
        FSLV3Copy(Command(legacySource, @"debug", @"native-coverage", app));
    legacyFact[@"kind"] = @"native-embedded-domain-command";
    NSDictionary *legacy =
        FSBV3ApplyBusiness(legacySource, legacyFact, app, installation, ^NSString * {
          FSLV3Require(NO, @"TEST_NO_TICKET_MINT");
          return nil;
        });
    FSLV3Require(
        [FSBV3Hash(legacySource)
            isEqual:@"ca86b6094f206d6bfe5bcfc87e2b1f19c8b0f610562d78005baa0e589bab659e"] &&
            [FSBV3Hash(legacy[@"payload"])
                isEqual:@"dac5ee59710a5c181f86468f97da162325c7053ca523fefee93a4e34a13de670"] &&
            [legacy[@"payload"][@"lifecycle"][@"enrollment"] count] == 0 &&
            [legacy[@"payload"][@"lifecycle"][@"producerClosedThrough"] longLongValue] == -1,
        @"TEST_OLD_WAL_TARGET_EXACT");
    FSLV3Require(![FSBV3ApplyBusiness(legacy[@"payload"], legacyFact, app, installation,
                                      ^NSString * {
                                        return @"unused";
                                      })[@"changed"] boolValue],
                 @"TEST_OLD_WAL_REPEAT_HEAD_ONLY");
    NSDictionary *newFact = Command(legacySource, @"debug", @"native-coverage", app);
    NSDictionary *atomic =
        FSBV3ApplyBusiness(legacySource, newFact, app, installation, ^NSString * {
          return @"unused";
        });
    FSLV3Require([atomic[@"payload"][@"lifecycle"][@"enrollment"] count] == 1 &&
                     ![FSBV3Hash(atomic[@"payload"]) isEqual:FSBV3Hash(legacy[@"payload"])],
                 @"TEST_NEW_KIND_SEPARATE_TARGET");
    BOOL oldPositiveRejected = NO, newNonEnrollRejected = NO;
    @try {
      NSMutableDictionary *old =
          FSLV3Copy(Command(Seed(f, @1, 0), @"debug", @"native-coverage", app));
      old[@"kind"] = @"native-embedded-domain-command";
      FSBV3EmbeddedDomainFact(Seed(f, @1, 0), old, app, installation);
    } @catch (NSException *) {
      oldPositiveRejected = YES;
    } @
    try {
      NSMutableDictionary *bad = FSLV3Copy(newFact);
      bad[@"command"] = @{@"kind" : @"register"};
      FSBV3EmbeddedDomainFact(legacySource, bad, app, installation);
    } @catch (NSException *) {
      newNonEnrollRejected = YES;
    }
    FSLV3Require(oldPositiveRejected && newNonEnrollRejected, @"TEST_NO_LEGACY_REINTERPRETATION");
    NSData *out = FSC3JSON(@{
      @"positiveCases" : @(positives),
      @"negativeCases" : @(negatives),
      @"generations" : @[ @0, @1, @7 ],
      @"domains" : @[ @"debug", @"network" ],
      @"pendingAndExistingCoverage" : @YES,
      @"sealedTimeReplay" : @YES,
      @"legacyGen0TargetStable" : @YES,
      @"legacyPositiveStillRejected" : @YES,
      @"newKindDiscriminatesTarget" : @YES
    });
    fwrite(out.bytes, 1, out.length, stdout);
    puts("");
    return 0;
  }
}
`;
test('iOS first embedded enrollment publishes head and native fact atomically at generation zero and above',{skip:!enabled||process.platform!=='darwin'},()=>{
 const source=path.join(work,'first-enrollment.mm'),binary=path.join(work,'first-enrollment');writeFileSync(source,firstEnrollmentObjC);
 run('xcrun',['clang++','-std=c++20','-fobjc-arc','-framework','Foundation','-I',path.join(root,'packages/foundation-native-session/ios'),source,'-o',binary]);
 const result=JSON.parse(run(binary,[input]));assert.equal(result.positiveCases,22);assert.equal(result.negativeCases,9);assert.equal(result.pendingAndExistingCoverage,true);assert.equal(result.sealedTimeReplay,true);assert.equal(result.legacyGen0TargetStable,true);assert.equal(result.legacyPositiveStillRejected,true);assert.equal(result.newKindDiscriminatesTarget,true);
});

const firstEnrollmentKotlin = String.raw`package org.foundation.session

import java.io.File
import org.json.JSONObject
import org.json.JSONArray

fun main(args: Array<String>) {
  val fixture = JSONObject(File(args[0]).readText())
  val app = fixture.getString("appId")
  val installation = fixture.getString("installation")
  val reducer = FoundationSessionBusinessReducerV3(app, installation) { "unused-native-ticket" }
  fun copy(v: JSONObject) = JSONObject(v.toString())
  fun canonical(v: JSONObject) = FoundationDebugIdentityRegistry.canonical(v)
  fun seed(generation: Long, mode: Int): JSONObject {
    val v = copy(fixture.getJSONArray("cases").getJSONObject(0).getJSONObject("android"))
    val state = v.getJSONObject("state")
    state.getJSONObject("fence").put("generation", generation)
    val life = v.getJSONObject("lifecycle")
    life
        .put("enrollment", JSONObject())
        .put("producerClosedThrough", -1)
        .put("migration", JSONObject.NULL)
    v.put("lifecycleReceipts", JSONArray()).put("receipts", JSONArray())
    for (domain in listOf("debug", "network")) {
      val head = v.getJSONObject(domain + "Head")
      head
          .put("environments", JSONObject())
          .put("live", JSONArray())
          .put("legacy", JSONArray())
          .put("revision", 0)
      if (mode != 0) {
        head
            .getJSONObject("environments")
            .put(
                "development",
                JSONObject()
                    .put("coverageId", "old-" + domain)
                    .put("startGeneration", 0)
                    .put("retiredThrough", -1))
        if (mode == 2)
            life
                .getJSONObject("enrollment")
                .put(
                    domain,
                    JSONObject()
                        .put("coverageId", "old-" + domain)
                        .put("environment", "development")
                        .put("startGeneration", 0))
      }
    }
    if (mode == 3) {
      val previous = copy(state)
      previous.getJSONObject("fence").put("generation", generation - 1)
      state.put("phase", "transitioning").put("cleanupPending", true)
      v.put(
          "pending",
          JSONObject()
              .put("kind", "transition")
              .put("ticket", "preserved-native-ticket")
              .put("intent", "restore")
              .put("cleanupPrevious", previous)
              .put("acknowledged", false)
              .put("ownerBoot", state.getJSONObject("fence").get("bootId"))
              .put("ownerRealm", state.getJSONObject("fence").get("realmId")))
    }
    FoundationSessionPayloadCodecV3.validate(v, app, installation)
    return v
  }
  fun command(v: JSONObject, domain: String, coverage: String): JSONObject {
    val state = v.getJSONObject("state")
    val fence = state.getJSONObject("fence")
    val identity =
        JSONObject()
            .put("installation", installation)
            .put("appId", app)
            .put("environment", fence.get("environment"))
            .put("accountId", state.get("accountId"))
            .put("generation", fence.get("generation"))
    return JSONObject()
        .put("kind", "native-embedded-domain-enrollment")
        .put("domain", domain)
        .put("command", JSONObject().put("kind", "enroll").put("coverageId", coverage))
        .put("admittedAt", 1234)
        .put(
            "context",
            JSONObject()
                .put("kind", "enrollment")
                .put("identity", identity)
                .put("fence", copy(fence))
                .put("ticket", JSONObject.NULL))
  }
  var positives = 0
  for (domain in listOf("debug", "network")) for (generation in listOf(0L, 1L, 7L)) for (mode in
      0..3) {
    if (mode == 3 && generation == 0L) continue
    val source = seed(generation, mode)
    val before = canonical(source)
    val name = domain + "Head"
    val other = if (domain == "debug") "networkHead" else "debugHead"
    val coverage = if (mode == 0) "native-coverage" else "old-" + domain
    val request = command(source, domain, coverage)
    val result = reducer.embeddedDomainFact(source, request)
    val target = result.payload
    FoundationSessionPayloadCodecV3.validate(target, app, installation)
    check(
        before == canonical(source) &&
            canonical(source.getJSONObject(other)) == canonical(target.getJSONObject(other)))
    check(source.get("pending").toString() == target.get("pending").toString())
    check(
        target
            .getJSONObject("lifecycle")
            .getJSONObject("enrollment")
            .getJSONObject(domain)
            .getString("coverageId") == coverage)
    check(
        target
            .getJSONObject(name)
            .getJSONObject("environments")
            .getJSONObject("development")
            .getLong("startGeneration") == if (mode == 0) generation else 0L)
    val life = target.getJSONObject("lifecycle")
    check(life.getLong("producerClosedThrough") == if (mode == 2) -1L else generation - 1)
    check(
        life.getJSONArray("candidates").length() == 0 &&
            life.isNull("candidateAuthorization") &&
            life.isNull("cleanupConfirmation"))
    check(
        !reducer.embeddedDomainFact(target, request).changed &&
            canonical(target) == canonical(reducer.embeddedDomainFact(source, request).payload))
    val confirmation = reducer.enrollmentFactAt(target, domain, target.getJSONObject(name), 1234)
    check(
        confirmation.getLong("admittedAt") == 1234L &&
            !reducer.applyEnrollmentFact(target, confirmation).changed)
    positives++
  }
  val source = seed(1, 0)
  val request = command(source, "debug", "native-coverage")
  val target = reducer.embeddedDomainFact(source, request).payload
  var negatives = 0
  for (mode in 0..8) {
    val before = canonical(target)
    var rejected = false
    try {
      if (mode < 5) {
        val bad = copy(request)
        when (mode) {
          0 -> bad.getJSONObject("command").put("coverageId", "wrong-coverage")
          1 -> bad.getJSONObject("context").getJSONObject("fence").put("revision", 999)
          2 -> bad.put("domain", "storage")
          3 -> bad.getJSONObject("context").put("kind", "current")
          else -> bad.put("admittedAt", 0)
        }
        reducer.embeddedDomainFact(target, bad)
      } else {
        val bad = copy(request)
        when (mode) {
          5 -> bad.put("headRevision", 999)
          6 -> bad.put("headDigest", "0".repeat(64))
          7 -> bad.getJSONObject("command").put("revision", 999)
          else -> bad.getJSONObject("context").getJSONObject("identity").put("generation", 999)
        }
        reducer.embeddedDomainFact(target, bad)
      }
    } catch (_: Exception) {
      rejected = true
    }
    check(rejected && before == canonical(target))
    negatives++
  }
  val legacyFixture = JSONObject(File(args[1]).readText())
  var legacyCases = 0
  for (index in 0 until legacyFixture.getJSONArray("cases").length()) {
    val old = legacyFixture.getJSONArray("cases").getJSONObject(index)
    val retained = old.getJSONObject("source")
    val retainedBytes = canonical(retained)
    val fact = old.getJSONObject("fact")
    val result = reducer.embeddedDomainFact(retained, fact)
    val bytes = canonical(result.payload).toByteArray()
    val digest =
        java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") {
          "%02x".format(it)
        }
    check(
        digest == old.getString("canonicalTargetSHA256") &&
            canonical(result.payload) == canonical(old.getJSONObject("target")))
    check(
        canonical(retained) == retainedBytes &&
            result.payload.getJSONObject("lifecycle").getJSONObject("enrollment").length() == 0)
    check(!reducer.embeddedDomainFact(result.payload, fact).changed)
    val atomic = copy(fact).put("kind", "native-embedded-domain-enrollment")
    check(
        reducer
            .embeddedDomainFact(retained, atomic)
            .payload
            .getJSONObject("lifecycle")
            .getJSONObject("enrollment")
            .has(fact.getString("domain")))
    for (generation in listOf(1L, 7L)) {
      val changed = seed(generation, 0)
      val legacy =
          command(changed, fact.getString("domain"), "native-coverage")
              .put("kind", "native-embedded-domain-command")
      val before = canonical(changed)
      var refused = false
      try {
        reducer.embeddedDomainFact(changed, legacy)
      } catch (_: Exception) {
        refused = true
      }
      check(refused && canonical(changed) == before)
    }
    legacyCases++
  }
  println(
      JSONObject()
          .put("positiveCases", positives)
          .put("negativeCases", negatives)
          .put("legacyCases", legacyCases)
          .put("legacyFixedTargetSHA", true)
          .put("legacyHeadOnlyReplay", true)
          .put("generations", JSONArray(listOf(0, 1, 7)))
          .put("domains", JSONArray(listOf("debug", "network")))
          .put("pendingAndExistingCoverage", true)
          .put("sealedTimeReplay", true))
}
`;
test(
  "Android first embedded enrollment publishes head and native fact atomically at generation zero and above",
  { skip: !enabled },
  () => {
    const cache = path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
    const jars = [
      "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
      "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
      "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
      "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
      "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
      "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
      "org.jetbrains/annotations/13.0",
    ].map((p) => jar(path.join(cache, p)));
    const json = jar(path.join(cache, "org.json/json/20180813"));
    assert.ok(jars.every(Boolean) && json);
    const session = path.join(
      root,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session",
    );
    const storage = path.join(
      root,
      "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
    );
    const files = [
      "FoundationSessionBusinessReducerV3.kt",
      "FoundationSessionEmbeddedDomainReducerV3.kt",
      "FoundationSessionDebugCommandsV3.kt",
      "FoundationSessionPayloadCodecV3.kt",
      "FoundationSessionLifecyclePolicyV3.kt",
      "FoundationSessionCandidateCommitmentV3.kt",
      "FoundationSessionPersistenceV3.kt",
      "FoundationDebugIdentityRegistry.kt",
      "FoundationSessionReferenceGraphV3.kt",
      "SessionAuthentication.kt",
      "FoundationSessionAnonymousPolicyV3.kt",
      "FoundationSessionDebugTransitionV3.kt",
    ].map((p) => path.join(session, p));
    files.push(
      ...[
        "CommitContracts.kt",
        "ResourceSessionAuthorityV3.kt",
        "FoundationResourceJsonV3.kt",
      ].map((p) => path.join(storage, p)),
      path.join(
        root,
        "packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkFenceGuard.kt",
      ),
    );
    const runner = path.join(work, "FirstEnrollmentRunner.kt");
    writeFileSync(runner, firstEnrollmentKotlin);
    const classes = path.join(work, "first-enrollment-classes");
    const cp = [jars[1], jars.at(-1), json].join(":");
    const java =
      "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
    run(java, [
      "-cp",
      jars.join(":"),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      "-no-stdlib",
      "-no-reflect",
      "-classpath",
      cp,
      "-d",
      classes,
      ...files,
      runner,
    ]);
    const result = JSON.parse(
      run(java, [
        "-cp",
        classes + ":" + cp,
        "org.foundation.session.FirstEnrollmentRunnerKt",
        input,
        path.join(
          root,
          "tests/fixtures/session-legacy-embedded-enrollment-v3.json",
        ),
      ]),
    );
    assert.equal(result.positiveCases, 22);
    assert.equal(result.negativeCases, 9);
    assert.equal(result.pendingAndExistingCoverage, true);
    assert.equal(result.sealedTimeReplay, true);
    assert.equal(result.legacyCases, 2);
    assert.equal(result.legacyFixedTargetSHA, true);
    assert.equal(result.legacyHeadOnlyReplay, true);
  },
);
