package com.boilerplate

import java.security.MessageDigest

/** Pure policy shared by the actual dispatch/publication gate and host-JVM adversarial tests. */
internal class NetworkFenceException(val code: String) : IllegalStateException(code)
internal object FoundationNetworkFenceGuard {
  private fun check(value:Boolean,code:String="E_INVALID_REQUEST") { if(!value)throw NetworkFenceException(code) }
  private fun identifier(value:Any?):String {check(value is String && value.isNotEmpty() && value.length<=256 && value.none{it.code<32 || it.code==127});return value as String}
  private fun integer(value:Any?):Long {check(value is Number && value.toDouble().isFinite() && value.toDouble()%1.0==0.0 && value.toDouble() in 0.0..9007199254740991.0);return (value as Number).toLong()}
  fun headers(raw:Map<String,Any?>) {check(raw.size<=100 && raw.all{(key,value)->!key.equals("authorization",true) && value is String})}
  fun identity(raw:Map<String,Any?>):Map<String,Any?> {
    check(raw.keys==setOf("installation","appId","environment","accountId","generation"))
    val environment=identifier(raw["environment"]);check(environment in setOf("development","staging","production"))
    return mapOf("installation" to identifier(raw["installation"]),"appId" to identifier(raw["appId"]),"environment" to environment,"accountId" to raw["accountId"]?.let{identifier(it)},"generation" to integer(raw["generation"]))
  }
  fun fence(raw:Map<String,Any?>):Map<String,Any?> {
    check(raw.keys==setOf("installation","bootId","realmId","environment","generation","revision"))
    val environment=identifier(raw["environment"]);check(environment in setOf("development","staging","production"))
    return mapOf("installation" to identifier(raw["installation"]),"bootId" to identifier(raw["bootId"]),"realmId" to identifier(raw["realmId"]),"environment" to environment,"generation" to integer(raw["generation"]),"revision" to integer(raw["revision"]))
  }
  private fun quote(value:String)="\""+value.replace("\\","\\\\").replace("\"","\\\"")+"\""
  fun key(raw:Map<String,Any?>):String {
    val normalized=identity(raw)
    val canonical=normalized.keys.sorted().joinToString(",","{","}"){ key->quote(key)+":"+when(val value=normalized[key]){null->"null";is String->quote(value);else->value.toString()} }
    return MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it)}
  }
  fun matchesPublic(identity:Map<String,Any?>,state:Map<String,Any?>,binaryAppId:String):Boolean {
    val f=fence(state["fence"] as? Map<String,Any?> ?: throw NetworkFenceException("E_SESSION_UNAVAILABLE"))
    return identity["appId"]==binaryAppId && identity["installation"]==f["installation"] && identity["environment"]==f["environment"] && identity["generation"]==f["generation"] && identity["accountId"]==state["accountId"]
  }
  fun retirementDigest(rows:List<String>):String {
    check(rows.size<=12000 && rows.toSet().size==rows.size && rows.all{it.matches(Regex("[a-f0-9]{64}"))},"E_SESSION_UNAVAILABLE")
    val canonical=rows.joinToString(",","[","]"){quote(it)}
    return MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it)}
  }
  fun verifyRetirementFloor(rows:List<String>,digest:String?) {
    val actual=retirementDigest(rows)
    check(if(digest==null)rows.isEmpty() else digest.matches(Regex("[a-f0-9]{64}")) && actual==digest,"E_SESSION_UNAVAILABLE")
  }
  fun retirementIsNew(raw:Map<String,Any?>,state:Map<String,Any?>,previous:Map<String,Any?>?,retired:Set<String>,binaryAppId:String):Boolean {
    val identity=identity(raw);val current=fence(state["fence"] as? Map<String,Any?> ?: throw NetworkFenceException("E_SESSION_UNAVAILABLE"))
    check(identity["appId"]==binaryAppId && identity["installation"]==current["installation"] && identity["environment"]==current["environment"],"E_STALE_FENCE")
    if(retired.contains(key(identity)))return false
    check(previous!=null && matchesPublic(identity,previous,binaryAppId),"E_STALE_FENCE")
    return true
  }
  fun authorize(rawIdentity:Map<String,Any?>,rawFence:Map<String,Any?>,authentication:String,state:Map<String,Any?>,credentials:Map<String,Any?>?,retired:Set<String>,binaryAppId:String,now:Long):String? {
    val identity=identity(rawIdentity);val incoming=fence(rawFence)
    check(authentication in setOf("native-session","none"))
    check(identity["appId"]==binaryAppId,"E_STALE_FENCE")
    check(!retired.contains(key(identity)),"E_IDENTITY_RETIRED")
    val current=fence(state["fence"] as? Map<String,Any?> ?: throw NetworkFenceException("E_SESSION_UNAVAILABLE"))
    check(incoming==current && matchesPublic(identity,state,binaryAppId),"E_STALE_FENCE")
    check(state["phase"] in setOf("anonymous","authenticated") && state["cleanupPending"]==false,"E_STALE_FENCE")
    if(state["phase"]=="authenticated") check(integer(state["expiresAt"])>now,"E_SESSION_EXPIRED")
    if(authentication=="none")return null
    check(state["phase"]=="authenticated" && identity["accountId"]!=null && credentials!=null,"E_AUTH_REQUIRED")
    check(integer(credentials!!["expiresAt"])>now,"E_SESSION_EXPIRED")
    val token=credentials["accessToken"]
    check(token is String && token.length in 1..16384 && token.all{it.code in 33..126},"E_AUTH_REQUIRED")
    return "Bearer "+token
  }
}
