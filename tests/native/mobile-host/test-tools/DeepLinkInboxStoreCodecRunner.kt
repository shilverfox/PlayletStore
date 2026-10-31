package org.foundation.deeplink
import org.json.JSONObject
import java.util.Base64
import java.io.File
private typealias V2 = FoundationDeepLinkInboxStoreCodecV2
fun main(args:Array<String>){
 require(args.size==1)
 val fixture=JSONObject(File(args[0]).readText(Charsets.UTF_8));require(fixture.getBoolean("syntheticOnly")&&!fixture.getBoolean("nativeAuthority"));val cases=fixture.getJSONArray("cases");val passed=mutableListOf<String>()
 for(index in 0 until cases.length()){
  val c=cases.getJSONObject(index);val id=c.getString("id");val sc=c.getJSONObject("scope");if(sc.getString("platform")!="android")continue;val scope=FoundationDeepLinkInboxStoreCodecV2.Scope(sc.getString("appId"),sc.getString("inboxInstallation"),sc.getString("platform"));val action=c.getString("action")
  when(action){
   "plan"->{val inputSnapshot=V2.canonicalCandidate(c);val actual=V2.plan(c.getJSONObject("before"),c.getJSONObject("operation"),c.getJSONObject("syntheticFacts"),scope).value();val expected=c.getJSONObject("expected");check(V2.canonicalCandidate(actual).contentEquals(V2.canonicalCandidate(expected))){"$id plan expected ${expected.optString("kind")}/${expected.opt("reason")} actual ${actual.optString("kind")}/${actual.opt("reason")}"};check(V2.canonicalCandidate(c).contentEquals(inputSnapshot)){"$id mutates input"}}
   "typed-internal"->{val snapshot=V2.canonicalCandidate(c);val op=c.getJSONObject("operation");val before=c.getJSONObject("before");val facts=c.getJSONObject("syntheticFacts");val actual=when(op.getString("kind")){"CaptureTicketBoundIngress"->V2.captureTicketBoundIngress(before,op.getJSONObject("entry"),facts,scope);"AdoptDurableTicketBoundIngress"->V2.adoptDurableTicketBoundIngress(before,op.getString("restoreTicket"),op.getJSONArray("tuples"),facts,scope);else->error("unexpected internal operation")};check(V2.canonicalCandidate(actual.value()).contentEquals(V2.canonicalCandidate(c.getJSONObject("expected")))){"$id typed wrapper"};check(V2.canonicalCandidate(c).contentEquals(snapshot)){"$id mutates input"}}
   "decode-registry","decode-projection"->{var accepted=false;var encoded:ByteArray?=null;try{val raw=Base64.getDecoder().decode(c.getString("rawBase64"));val v=if(action=="decode-registry")V2.decodeRegistry(raw,scope)else V2.decodeProjection(raw,scope);encoded=if(action=="decode-registry")V2.encodeRegistry(v,scope)else V2.encodeProjection(v,scope);accepted=true}catch(_:Exception){};check(accepted==c.getBoolean("accept")){"$id decode acceptance"};if(accepted)check(encoded!!.contentEquals(c.getString("canonicalUtf8").toByteArray(Charsets.UTF_8))){"$id canonical"}}
   "validate-model"->{var accepted=false;try{V2.validateModel(c.getJSONObject("model"),scope);accepted=true}catch(_:Exception){};check(accepted==c.getBoolean("accept")){"$id model"}}
   "successor-registry","successor-projection"->{var accepted=false;try{if(action=="successor-registry")V2.validateRegistrySuccessor(c.getJSONObject("before"),c.getJSONObject("candidate"),c.getJSONObject("operation"),c.getJSONObject("syntheticFacts"),scope)else V2.validateProjectionSuccessor(c.getJSONObject("before"),c.getJSONObject("candidate"),c.getJSONObject("operation"),c.getJSONObject("syntheticFacts"),scope);accepted=true}catch(_:Exception){};check(accepted==c.getBoolean("accept")){"$id typed successor"}}
   else->error("unknown case action")
  }
  passed.add(id)
 }
 println(JSONObject().put("passed",passed.size).put("cases",org.json.JSONArray(passed)).put("runtime","JVM-host-org.json-not-ART").put("providerRegistered",false).put("syntheticFactsAreAuthority",false).put("SessionOrHostReady",false).put("device",false).toString())
}
