package org.foundation.deeplink

import org.json.JSONObject
import org.json.JSONArray
import java.math.BigDecimal
import java.nio.charset.StandardCharsets

private typealias C = FoundationDeepLinkInboxCodecV1
private typealias R = FoundationDeepLinkIngressReducerV1
private val S = FoundationDeepLinkInboxCodecV1.Scope("com.foundation.synthetic", "11111111-1111-4111-8111-111111111111", "android")
private val link = "foundation-debug://session?url=https%3A%2F%2Fexample.com%2Fs%3Fx%3D"
private fun uuid(i: Int) = "00000000-0000-4000-8000-" + i.toString(16).padStart(12, '0')
private fun identity() = JSONObject().put("installation", "session-install").put("appId", S.appId).put("environment", "development").put("accountId", "account-A").put("generation", 7)
private fun fresh() = JSONObject().put("kind", "fresh-unbound")
private fun source() = JSONObject().put("kind", "identity").put("identity", identity())
private fun pendingSource() = JSONObject().put("kind", "restore-pending").put("sourceIdentity", identity()).put("ticket", "ticket-1").put("targetGeneration", 8).put("ownerBootId", "boot-1").put("ownerRealmId", "realm-1")
private fun ledger(count: Int = 1, state: String = "pending"): JSONObject {
  val records = JSONArray(); val episodes = JSONArray()
  for (i in 1..count) {
    val st = JSONObject().put("kind", state)
    if (state != "pending") st.put("at", if (state == "expired") 200000 else 2000)
    records.put(JSONObject().put("deliveryToken", uuid(i)).put("ingressSeq", i).put("receivedAt", 1000+i).put("expiresAt", 101000+i).put("captureBootId", "boot-1").put("source", fresh()).put("episodeId", uuid(1000+i)).put("link", link).put("state", st))
    episodes.put(JSONObject().put("episodeId", uuid(1000+i)).put("taskId", i).put("deliveryToken", uuid(i)).put("ingressSeq", i).put("expiresAt", 101000+i))
  }
  return JSONObject().put("formatVersion", 1).put("purpose", C.PURPOSE).put("platform", "android").put("appId", S.appId).put("inboxInstallation", S.inboxInstallation).put("version", 1).put("nextIngressSeq", count+1).put("timeFloor", if(state=="expired")200000 else 2000).put("records", records).put("episodes", episodes)
}
private fun row(v: JSONObject, i: Int = 0) = v.getJSONArray("records").getJSONObject(i)
private fun episode(v: JSONObject, i: Int = 0) = v.getJSONArray("episodes").getJSONObject(i)
private fun clone(v: JSONObject) = C.decode(C.encode(v, S), S)
private fun valid(v: JSONObject) {
  val before = v.toString(); val raw = C.encode(v, S); val decoded = C.decode(raw, S)
  check(raw.contentEquals(C.encode(decoded, S))); check(v.toString() == before)
}
private fun reject(code: String = "E_INVALID_REQUEST", body: () -> Unit) {
  var rejected = false
  try { body() } catch (e: FoundationDeepLinkInboxCodecV1.Rejected) { check(e.code == code && e.message == code && e.cause == null); rejected = true }
  check(rejected)
}
private fun rawReject(s: String, code: String = "E_INVALID_REQUEST") = reject(code) { C.decode(s.toByteArray(StandardCharsets.UTF_8), S) }
private fun successor(v: JSONObject) = clone(v).put("version", v.getLong("version")+1)
private fun blocked(d: FoundationDeepLinkIngressReducerV1.Decision, code: FoundationDeepLinkIngressReducerV1.Code) { check(d is FoundationDeepLinkIngressReducerV1.Decision.Blocked && d.code == code) }
private fun envelope(v: JSONObject, token: String = row(v).getString("deliveryToken"), app: String = S.appId, installation: String = S.inboxInstallation, seq: Long = row(v).getLong("ingressSeq"), eid: String = row(v).getString("episodeId"), task: Long = episode(v).getLong("taskId"), received: Long = row(v).getLong("receivedAt"), expiry: Long = row(v).getLong("expiresAt")) =
  FoundationDeepLinkIngressReducerV1.AdapterAuthenticatedEnvelope.fromNativeAdapter(app, installation, "android", token, seq, eid, task, received, expiry)

fun main(args: Array<String>) {
  val results = JSONArray()
  fun test(name: String, body: () -> Unit) { try { body() } catch(e: Throwable) { System.err.println("FAILED: $name (${e.javaClass.simpleName})"); throw e }; results.put(name) }
  test("empty ingress ledger valid roundtrip") { valid(ledger(0)) }
  test("fresh-unbound pending valid without any claim or ready field") { valid(ledger()) }
  test("identity capture valid and app-bound") { val v=ledger();row(v).put("source",source());valid(v) }
  test("anonymous captured identity generation zero is retained structurally") { val v=ledger();val s=source();s.getJSONObject("identity").put("generation",0).put("accountId",JSONObject.NULL);row(v).put("source",s);valid(v) }
  test("restore pending exact source plus target generation and native owner") { val v=ledger();row(v).put("source",pendingSource());valid(v) }
  for (kind in listOf("retired","rejected","expired")) test("retained terminal $kind valid") { valid(ledger(1,kind)) }
  test("32 pending records valid") { valid(ledger(32)) }
  test("33 pending records capacity reject") { reject("E_CAPACITY"){C.validate(ledger(33),S)} }
  test("128 terminal records valid") { valid(ledger(128,"retired")) }
  test("129 terminal records capacity reject") { reject("E_CAPACITY"){C.validate(ledger(129,"retired"),S)} }
  val objects = listOf<Pair<String,(JSONObject)->JSONObject>>(
    "ledger" to {it}, "record" to {row(it)}, "source" to {row(it).getJSONObject("source")}, "state" to {row(it).getJSONObject("state")}, "episode" to {episode(it)})
  for ((name,get) in objects) {
    test("$name unknown field rejected") { val v=ledger();get(v).put("unknown","private-sentinel");reject{C.validate(v,S)} }
    val keys = get(ledger()).keys().asSequence().toList().sorted()
    for (key in keys) test("$name missing $key rejected") { val v=ledger();get(v).remove(key);reject{C.validate(v,S)} }
  }
  for (path in listOf("identity","restore-pending")) test("$path extra fields rejected") { val v=ledger();val s=if(path=="identity")source() else pendingSource();s.put("authority",true);row(v).put("source",s);reject{C.validate(v,S)} }
  for((name,make) in listOf<Pair<String,()->JSONObject>>("identity" to {source()},"restore-pending" to {pendingSource()})) {
    for(key in make().keys().asSequence().toList().sorted())test("$name union missing $key rejects") { val v=ledger();val s=make();s.remove(key);row(v).put("source",s);reject{C.validate(v,S)} }
  }
  for(key in identity().keys().asSequence().toList().sorted())test("captured identity missing $key rejects") { val v=ledger();val s=source();s.getJSONObject("identity").remove(key);row(v).put("source",s);reject{C.validate(v,S)} }
  test("nested captured identity extra native authority rejects") { val v=ledger();val s=source();s.getJSONObject("identity").put("authorized",true);row(v).put("source",s);reject{C.validate(v,S)} }
  test("terminal missing at rejects") { val v=ledger(1,"retired");row(v).getJSONObject("state").remove("at");reject{C.validate(v,S)} }
  test("terminal unknown field rejects") { val v=ledger(1,"retired");row(v).getJSONObject("state").put("unknown",true);reject{C.validate(v,S)} }
  test("identity scope foreign app rejects") { val v=ledger();val s=source();s.getJSONObject("identity").put("appId","com.foreign");row(v).put("source",s);reject{C.validate(v,S)} }
  test("restore wrong owner boot rejects") { val v=ledger();row(v).put("source",pendingSource().put("ownerBootId","other-boot"));reject{C.validate(v,S)} }
  test("restore skipped target generation rejects") { val v=ledger();row(v).put("source",pendingSource().put("targetGeneration",9));reject{C.validate(v,S)} }
  test("restore maximum source generation cannot overflow plus one") { val v=ledger();val s=pendingSource();s.getJSONObject("sourceIdentity").put("generation",C.MAX);s.put("targetGeneration",C.MAX);row(v).put("source",s);reject{C.validate(v,S)} }
  for (bad in listOf("user@example.com","中文ID"," leading","trailing ","x\u0000y")) test("current ASCII account contract rejects unsupported $bad") { val v=ledger();val s=source();s.getJSONObject("identity").put("accountId",bad);row(v).put("source",s);reject{C.validate(v,S)} }
  test("foreign ledger scope rejects") { reject{C.validate(ledger(),FoundationDeepLinkInboxCodecV1.Scope("com.foreign",S.inboxInstallation,"android"))} }
  test("foreign inbox installation rejects") { reject{C.validate(ledger(),FoundationDeepLinkInboxCodecV1.Scope(S.appId,uuid(99),"android"))} }
  test("foreign platform rejects even matching source scope") { val v=ledger().put("platform","ios");reject{C.validate(v,FoundationDeepLinkInboxCodecV1.Scope(S.appId,S.inboxInstallation,"ios"))} }
  test("platform mismatch rejects") { reject{C.validate(ledger().put("platform","ios"),S)} }
  test("unknown platform rejects") { reject{C.validate(ledger().put("platform","harmony"),S)} }
  test("scope platform mismatch rejects") { reject{C.validate(ledger(),FoundationDeepLinkInboxCodecV1.Scope(S.appId,S.inboxInstallation,"ios"))} }
  test("uppercase installation UUID rejects") { val v=ledger().put("inboxInstallation","AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA");reject{C.validate(v,FoundationDeepLinkInboxCodecV1.Scope(S.appId,v.getString("inboxInstallation"),"android"))} }
  test("token duplicate rejects") { val v=ledger(2);row(v,1).put("deliveryToken",row(v).get("deliveryToken"));episode(v,1).put("deliveryToken",row(v).get("deliveryToken"));reject{C.validate(v,S)} }
  test("sequence duplicate rejects") { val v=ledger(2);row(v,1).put("ingressSeq",1);episode(v,1).put("ingressSeq",1);reject{C.validate(v,S)} }
  test("sequence unordered rejects") { val v=ledger(2);row(v).put("ingressSeq",2);row(v,1).put("ingressSeq",1);episode(v).put("ingressSeq",2);episode(v,1).put("ingressSeq",1);reject{C.validate(v,S)} }
  test("record sequence equals next rejects") { val v=ledger().put("nextIngressSeq",1);reject{C.validate(v,S)} }
  test("duplicate episode rejects") { val v=ledger(2);row(v,1).put("episodeId",row(v).get("episodeId"));episode(v,1).put("episodeId",row(v).get("episodeId"));reject{C.validate(v,S)} }
  test("missing episode rejects") { val v=ledger();v.getJSONArray("episodes").remove(0);reject{C.validate(v,S)} }
  for (key in listOf("deliveryToken","ingressSeq","expiresAt","episodeId")) test("episode mismatching $key rejects") { val v=ledger();episode(v).put(key,when(key){"deliveryToken","episodeId"->uuid(999);else->999L});reject{C.validate(v,S)} }
  test("task id beyond native Int rejects") { val v=ledger();episode(v).put("taskId",Int.MAX_VALUE.toLong()+1);reject{C.validate(v,S)} }
  test("future receipt time above floor rejects") { val v=ledger();row(v).put("receivedAt",2001);reject{C.validate(v,S)} }
  test("zero duration rejects") { val v=ledger();row(v).put("expiresAt",row(v).get("receivedAt"));episode(v).put("expiresAt",row(v).get("receivedAt"));reject{C.validate(v,S)} }
  test("TTL exactly 15 minutes valid") { val v=ledger();val e=row(v).getLong("receivedAt")+C.MAX_TTL;row(v).put("expiresAt",e);episode(v).put("expiresAt",e);valid(v) }
  test("TTL plus one rejects") { val v=ledger();val e=row(v).getLong("receivedAt")+C.MAX_TTL+1;row(v).put("expiresAt",e);episode(v).put("expiresAt",e);reject{C.validate(v,S)} }
  test("terminal at before receipt rejects") { val v=ledger(1,"retired");row(v).getJSONObject("state").put("at",1000);reject{C.validate(v,S)} }
  test("terminal at after timefloor rejects") { val v=ledger(1,"retired");row(v).getJSONObject("state").put("at",2001);reject{C.validate(v,S)} }
  test("expired at before expiry rejects") { val v=ledger(1,"expired");row(v).getJSONObject("state").put("at",2000);reject{C.validate(v,S)} }
  test("pending does not accept terminal at") { val v=ledger();row(v).getJSONObject("state").put("at",2000);reject{C.validate(v,S)} }
  test("claim execution and ready states are not in ingress union") { for(k in listOf("claimed","dispatched","execution-boundary","module-ready")){val v=ledger();row(v).getJSONObject("state").put("kind",k);reject{C.validate(v,S)}} }
  for (key in listOf("version","nextIngressSeq","timeFloor")) for (bad in listOf<Any>(true,-1L,9007199254740992L,BigDecimal("1.000000000000000000001"))) test("$key strict native number ${bad.javaClass.simpleName}:$bad") { val v=ledger().put(key,bad);reject{C.validate(v,S)} }
  test("direct native NaN and infinity reject") { for(v in listOf(Double.NaN,Double.POSITIVE_INFINITY,Double.NEGATIVE_INFINITY))reject{C.uint(v)} }
  test("exact native BigDecimal integer accepted without mutating object") { val v=ledger();val exact=BigDecimal("1.000000000000000000000");v.put("version",exact);valid(v);check(v.get("version")===exact) }
  test("MAX version next and time accepted structurally") { val v=ledger(0).put("version",C.MAX).put("nextIngressSeq",C.MAX).put("timeFloor",C.MAX);valid(v) }
  val raw = String(C.encode(ledger(),S),Charsets.UTF_8)
  test("duplicate decoded top key rejects") { rawReject(raw.replace("\"version\":1","\"version\":1,\"version\":1")) }
  test("escaped duplicate decoded top key rejects") { rawReject(raw.replace("\"version\":1","\"version\":1,\"ver\\u0073ion\":1")) }
  test("duplicate nested state key rejects") { rawReject(raw.replace("\"kind\":\"pending\"","\"kind\":\"pending\",\"kind\":\"pending\"")) }
  for ((name,s) in listOf("trailing" to raw+"{}","comment" to "/*x*/"+raw,"single quotes" to "{'x':1}","leading zero" to raw.replace("\"version\":1","\"version\":01"),"trailing comma" to raw.dropLast(1)+",}","fraction precision" to raw.replace("\"version\":1","\"version\":1.000000000000000000001"),"huge exponent" to raw.replace("\"version\":1","\"version\":1e999999999"))) test("strict raw $name rejects") { rawReject(s) }
  for(token in listOf("0e2147483647","0e-2147483647")) test("zero extreme legal BigDecimal exponent $token remains zero") { val empty=String(C.encode(ledger(0),S),Charsets.UTF_8).replace("\"timeFloor\":2000","\"timeFloor\":$token");check(C.decode(empty.toByteArray(),S).get("timeFloor") is BigDecimal) }
  for(token in listOf("0e2147483648","0e-2147483648")) test("zero out of native BigDecimal exponent domain $token rejects") { rawReject(raw.replace("\"version\":1","\"version\":$token")) }
  test("raw decimal exact integral semantics accepted then canonicalized") { val v=C.decode(raw.replace("\"version\":1","\"version\":1.000000000000000000000").toByteArray(),S);check(C.encode(v,S).contentEquals(C.encode(ledger(),S))) }
  test("invalid UTF8 rejects rather than replacement") { reject{C.decode(byteArrayOf(0xc0.toByte(),0xaf.toByte()),S)} }
  test("raw lone escaped surrogate rejects") { rawReject(raw.replace("boot-1","\\ud800")) }
  test("direct native lone surrogate rejects") { val v=ledger();row(v).put("link",link+"\ud800");reject{C.validate(v,S)} }
  test("leading and trailing JSON whitespace remains valid within raw byte cap") { C.decode((" \n\t"+raw+"\r\n").toByteArray(),S) }
  test("UTF8 BOM is not JSON whitespace") { reject{C.decode(byteArrayOf(0xef.toByte(),0xbb.toByte(),0xbf.toByte())+raw.toByteArray(),S)} }
  test("deep nested input rejects before schema traversal") { rawReject("[".repeat(26)+"0"+"]".repeat(26)) }
  test("raw plaintext budget plus one rejects before parse") { reject("E_CAPACITY"){C.decode(ByteArray(C.MAX_PLAIN_BYTES+1){32},S)} }
  test("valid normal nonASCII URL remains accepted") { C.validatePrivateLink("foundation-debug://session?url=https%3A%2F%2Fexample.com%2F%E4%B8%AD%E6%96%87%3Fx%3D%E2%9C%93") }
  test("valid raw nonASCII URL remains accepted") { C.validatePrivateLink("foundation-debug://session?url=https%3A%2F%2Fexample.com%2F中文") }
  test("valid scheme case with literal lowercase host and one slash remains accepted") { C.validatePrivateLink("FOUNDATION-DEBUG://session/?url=HTTPS%3A%2F%2Fexample.com") }
  test("outer uppercase host rejects like existing JS validator") { reject{C.validatePrivateLink("FOUNDATION-DEBUG://SESSION/?url=HTTPS%3A%2F%2Fexample.com")} }
  test("valid single encoded query key remains accepted") { C.validatePrivateLink(link.replace("?url=","?%75rl=")) }
  for(target in listOf("https%3A%2F%2Fexample.com%2F","https%3A%2F%2F127.0.0.1%3A9200%2F","https%3A%2F%2F%5B%3A%3A1%5D%3A9200%2F","https%3A%2F%2Fexample.com%3A%2F")) test("strict native target DNS IPv4 IPv6 or empty port $target valid") { C.validatePrivateLink("foundation-debug://session?url="+target) }
  for(target in listOf("https%3A%2F%2F127.1%2F","https%3A%2F%2F999.1.1.1%2F","https%3A%2F%2F%E4%B8%AD%E6%96%87.com%2F")) test("strict native host repair form $target rejects") { reject{C.validatePrivateLink("foundation-debug://session?url="+target)} }
  for(host in listOf("localhost","example.com","example.com.","127.0.0.1","255.255.255.255","[::1]","[2001:db8::1234]","[::ffff:192.0.2.128]","123abc","host.a123bc")) test("explicit target host profile valid $host") { C.validatePrivateLink("foundation-debug://session?url="+java.net.URLEncoder.encode("http://$host/s","UTF-8")) }
  for(host in listOf("host.123abc","xn--a","a.xn--a","XN--caf-dma.com","xn--caf-dma.com","[::ffff:192.168.001.1]","[::ffff:192.168.01.1]","[::ffff:256.1.1.1]","127.0.0.1.","[fe80::1%en0]","[fe80::1%25en0]","09","0x7f000001","0X7f000001","example.09","example.123","example.0xabc","example.0Xabc","example.0xword","example.123.","example.0xabc.","01.2.3.4","1.02.3.4","000.0.0.0","1.2.3","1.2.3.256","1.2.3.4.5")) test("explicit target host profile rejects $host") { reject{C.validatePrivateLink("foundation-debug://session?url="+java.net.URLEncoder.encode("http://$host/s","UTF-8"))} }
  test("valid explicit port remains within old validator authority") { C.validatePrivateLink(link.replace("session?","session:123?")) }
  for ((name,s) in listOf(
    "other scheme" to link.replace("foundation-debug:","https:"),"other host" to link.replace("//session","//other"),"path" to link.replace("session?","session/x?"),"outer userinfo" to link.replace("//session","//a@session"),"fragment" to link+"#x","empty fragment" to link+"#","unknown query" to link+"&x=1","duplicate query" to link+"&url=https%3A%2F%2Fexample.com","escaped duplicate" to link+"&%75rl=x","missing value" to "foundation-debug://session?url=","target javascript" to "foundation-debug://session?url=javascript%3Ax","target userinfo" to "foundation-debug://session?url=https%3A%2F%2Fa%3Ab%40example.com","target fragment" to "foundation-debug://session?url=https%3A%2F%2Fexample.com%23x","bad percent" to link+"%GG","malformed percent UTF8" to link+"%C0%AF","double encoding scheme" to "foundation-debug://session?url=https%253A%252F%252Fexample.com","target repair shorthand" to "foundation-debug://session?url=https%3Aexample.com","extra empty query part" to link+"&","empty outer userinfo" to link.replace("//session","//@session"),"C1 raw" to link+"\u0085","Cf raw" to link+"\u200b","C1 encoded target" to link+"%C2%85","Cf encoded target" to link+"%E2%80%8B")) test("URL $name rejects without private message") { reject{C.validatePrivateLink(s)} }
  test("URL exact 16KiB valid and plus1 capacity rejects") { val exact=link+"a".repeat(C.MAX_LINK_BYTES-link.toByteArray().size);C.validatePrivateLink(exact);reject("E_CAPACITY"){C.validatePrivateLink(exact+"a")} }
  test("URL UTF8 bytes not UTF16 length enforce cap") { reject("E_CAPACITY"){C.validatePrivateLink(link+"中".repeat(5462))} }
  test("plaintext exact 512KiB valid and plus1 capacity rejects with valid perlink limits") {
    val v=ledger(32);var remaining=C.MAX_PLAIN_BYTES-C.encode(v,S).size
    for(i in 0 until 32){val old=row(v,i).getString("link");val add=minOf(remaining,C.MAX_LINK_BYTES-old.toByteArray().size);row(v,i).put("link",old+"a".repeat(add));remaining-=add};check(remaining==0)
    check(C.validate(v,S).bytes==C.MAX_PLAIN_BYTES && C.encode(v,S).size==C.MAX_PLAIN_BYTES);valid(v)
    val r=(0 until 32).map{row(v,it)}.first{it.getString("link").toByteArray().size<C.MAX_LINK_BYTES};r.put("link",r.getString("link")+"a");reject("E_CAPACITY"){C.validate(v,S)}
  }
  test("successor time-only version bump valid") { val a=ledger();val b=successor(a).put("timeFloor",2001);C.validateSuccessor(a,b,S) }
  test("successor append exactly next seq valid") { val a=ledger();val b=ledger(2).put("version",2);row(b,1).put("receivedAt",2000);C.validateSuccessor(a,b,S) }
  test("successor version unchanged rejects") { val a=ledger();reject{C.validateSuccessor(a,clone(a),S)} }
  test("successor skipped version rejects") { val a=ledger();reject{C.validateSuccessor(a,successor(a).put("version",3),S)} }
  test("successor MAX version cannot advance") { val a=ledger().put("version",C.MAX);reject{C.validateSuccessor(a,clone(a),S)} }
  test("successor next sequence rollback rejects even after expired GC") { val a=ledger(1,"expired");val b=ledger(0).put("version",2).put("timeFloor",200000);reject{C.validateSuccessor(a,b,S)} }
  test("successor timefloor rollback rejects") { val a=ledger();reject{C.validateSuccessor(a,successor(a).put("timeFloor",1999),S)} }
  test("successor skipped sequence rejects") { val a=ledger();reject{C.validateSuccessor(a,successor(a).put("nextIngressSeq",3),S)} }
  test("successor fresh record before previous time floor rejects") { val a=ledger();reject{C.validateSuccessor(a,ledger(2).put("version",2),S)} }
  for (key in listOf("link","expiresAt","source","captureBootId","receivedAt","ingressSeq","episodeId")) test("successor immutable $key cannot be rewritten") {
    val a=ledger();val b=successor(a)
    when(key){"link"->row(b).put(key,link+"changed");"expiresAt"->{row(b).put(key,101002);episode(b).put(key,101002)};"source"->row(b).put(key,source());"captureBootId"->row(b).put(key,"boot-2");"receivedAt"->row(b).put(key,1002);"ingressSeq"->{row(b).put(key,2);episode(b).put(key,2);b.put("nextIngressSeq",3)};"episodeId"->{row(b).put(key,uuid(333));episode(b).put(key,uuid(333))}}
    reject{C.validateSuccessor(a,b,S)}
  }
  test("successor task/episode mapping cannot change") { val a=ledger();val b=successor(a);episode(b).put("taskId",99);reject{C.validateSuccessor(a,b,S)} }
  for(kind in listOf("retired","rejected","expired"))test("pending can terminalize as $kind") { val a=ledger();val b=successor(a);row(b).put("state",JSONObject().put("kind",kind).put("at",if(kind=="expired")200000 else 2000));if(kind=="expired")b.put("timeFloor",200000);C.validateSuccessor(a,b,S) }
  test("terminal cannot revive pending") { val a=ledger(1,"retired");val b=successor(a);row(b).put("state",JSONObject().put("kind","pending"));reject{C.validateSuccessor(a,b,S)} }
  test("terminal outcome or timestamp cannot change") { val a=ledger(1,"retired");for(kind in listOf("rejected","retired")){val b=successor(a);row(b).put("state",JSONObject().put("kind",kind).put("at",1999));reject{C.validateSuccessor(a,b,S)}} }
  test("pending cannot GC even after expiry without terminal commit") { val a=ledger();val b=ledger(0).put("version",2).put("nextIngressSeq",2).put("timeFloor",200000);reject{C.validateSuccessor(a,b,S)} }
  test("unexpired terminal cannot GC") { val a=ledger(1,"retired");val b=ledger(0).put("version",2).put("nextIngressSeq",2);reject{C.validateSuccessor(a,b,S)} }
  test("expired terminal GC removes exact episode and preserves sequence/version/floor") { val a=ledger(1,"expired");val b=ledger(0).put("version",2).put("nextIngressSeq",2).put("timeFloor",200000);C.validateSuccessor(a,b,S) }
  test("GC record without episode rejects") { val a=ledger(1,"expired");val b=successor(a);b.getJSONArray("records").remove(0);reject{C.validateSuccessor(a,b,S)} }
  test("GC episode without record rejects") { val a=ledger(1,"expired");val b=successor(a);b.getJSONArray("episodes").remove(0);reject{C.validateSuccessor(a,b,S)} }
  test("new token cannot reuse retained episode") { val a=ledger(1,"expired");val b=successor(a);row(b).put("deliveryToken",uuid(99));episode(b).put("deliveryToken",uuid(99));row(b).put("ingressSeq",2);episode(b).put("ingressSeq",2);row(b).put("receivedAt",200000).put("expiresAt",200100).put("state",JSONObject().put("kind","pending"));episode(b).put("expiresAt",200100);b.put("nextIngressSeq",3);reject{C.validateSuccessor(a,b,S)} }
  fun newEvent(url:String=link,task:Long=1,eid:String=uuid(9000),src:JSONObject=fresh())=FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.NewIntent(url,"boot-2",task,eid,src)
  test("new OS callback creates instruction even same URI and same task") { val v=ledger();val d=R.decide(v,S,newEvent(),2000);check(d is FoundationDeepLinkIngressReducerV1.Decision.CreateInstruction&&d.ingressSeq==2L&&d.expectedVersion==1L&&d.privateLink()==link) }
  test("sequential sameURI callbacks remain distinct ingress sequences") { val a=ledger();val first=R.decide(a,S,newEvent(),2000);check(first is FoundationDeepLinkIngressReducerV1.Decision.CreateInstruction);val b=ledger(2).put("version",2);val second=R.decide(b,S,newEvent(eid=uuid(9001)),2000);check(second is FoundationDeepLinkIngressReducerV1.Decision.CreateInstruction&&second.ingressSeq==3L) }
  test("new cold actual proof and empty existing task can propose") { val d=R.decide(ledger(),S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.NewColdIntent(link,"boot-2",99,uuid(9000),fresh()),2000);check(d is FoundationDeepLinkIngressReducerV1.Decision.CreateInstruction) }
  test("new cold declaration cannot override existing task episode") { blocked(R.decide(ledger(),S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.NewColdIntent(link,"boot-2",1,uuid(9000),fresh()),2000),FoundationDeepLinkIngressReducerV1.Code.AMBIGUOUS_RECREATION) }
  for(e in listOf(FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.HistoryWithoutEnvelope(),FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.ExistingEpisodeWithoutEnvelope(),FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.UnauthenticatedEnvelope()))test("ambiguous native variant ${e.javaClass.simpleName} never guesses URL identity") { blocked(R.decide(ledger(),S,e,2000),FoundationDeepLinkIngressReducerV1.Code.AMBIGUOUS_RECREATION) }
  test("synthetic authenticated envelope restores exact reference without nextseq change") { val v=ledger();val before=C.encode(v,S);val d=R.decide(v,S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.Recreated(envelope(v)),2000);check(d is FoundationDeepLinkIngressReducerV1.Decision.RestoreReference&&d.deliveryToken==row(v).getString("deliveryToken"));check(before.contentEquals(C.encode(v,S))) }
  for(field in listOf("app","installation","token","seq","episode","task","received","expiry"))test("synthetic envelope mismatch $field is not restored") {
    val v=ledger();val e=when(field){"app"->envelope(v,app="com.foreign");"installation"->envelope(v,installation=uuid(123));"token"->envelope(v,token=uuid(123));"seq"->envelope(v,seq=2);"episode"->envelope(v,eid=uuid(123));"task"->envelope(v,task=2);"received"->envelope(v,received=1002);else->envelope(v,expiry=101002)}
    blocked(R.decide(v,S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.Recreated(e),2000),FoundationDeepLinkIngressReducerV1.Code.UNKNOWN_ENVELOPE)
  }
  test("native envelope factory enforces app id grammar before construction") { reject{FoundationDeepLinkIngressReducerV1.AdapterAuthenticatedEnvelope.fromNativeAdapter("app:invalid",S.inboxInstallation,"android",uuid(1),1,uuid(1001),0,1001,101001)} }
  test("native envelope factory rejects wrong platform rather than fake Android task") { reject{FoundationDeepLinkIngressReducerV1.AdapterAuthenticatedEnvelope.fromNativeAdapter(S.appId,S.inboxInstallation,"ios",uuid(1),1,uuid(1001),0,1001,101001)} }
  test("expired envelope never becomes unknown newly minted delivery") { val v=ledger();blocked(R.decide(v,S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.Recreated(envelope(v)),101001),FoundationDeepLinkIngressReducerV1.Code.EXPIRED) }
  test("terminal envelope cannot restore") { val v=ledger(1,"retired");blocked(R.decide(v,S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.Recreated(envelope(v)),2000),FoundationDeepLinkIngressReducerV1.Code.TERMINAL) }
  test("GC unknown token cannot recreate") { val v=ledger(1,"expired");val e=envelope(v);val empty=ledger(0).put("nextIngressSeq",2);blocked(R.decide(empty,S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.Recreated(e),2000),FoundationDeepLinkIngressReducerV1.Code.UNKNOWN_ENVELOPE) }
  test("reducer clock rollback blocks even new actual callback") { blocked(R.decide(ledger(),S,newEvent(),1999),FoundationDeepLinkIngressReducerV1.Code.CLOCK_ROLLBACK) }
  test("reducer pending quota full blocks") { blocked(R.decide(ledger(32),S,newEvent(),2000),FoundationDeepLinkIngressReducerV1.Code.CAPACITY) }
  test("reducer total quota full blocks") { blocked(R.decide(ledger(128,"retired"),S,newEvent(),2000),FoundationDeepLinkIngressReducerV1.Code.CAPACITY) }
  test("reducer version exhaustion blocks") { blocked(R.decide(ledger().put("version",C.MAX),S,newEvent(),2000),FoundationDeepLinkIngressReducerV1.Code.COUNTER_EXHAUSTED) }
  test("reducer sequence exhaustion blocks") { blocked(R.decide(ledger().put("nextIngressSeq",C.MAX),S,newEvent(),2000),FoundationDeepLinkIngressReducerV1.Code.COUNTER_EXHAUSTED) }
  test("reducer expiry addition checked before Long calculation") { blocked(R.decide(ledger().put("timeFloor",C.MAX),S,newEvent(),C.MAX),FoundationDeepLinkIngressReducerV1.Code.COUNTER_EXHAUSTED) }
  test("reducer input invalid URL is stable public error only") { blocked(R.decide(ledger(),S,newEvent("private-sentinel"),2000),FoundationDeepLinkIngressReducerV1.Code.INVALID) }
  test("reducer duplicate episode is rejected even new callback") { blocked(R.decide(ledger(),S,newEvent(eid=uuid(1001)),2000),FoundationDeepLinkIngressReducerV1.Code.INVALID) }
  test("reducer restore capture wrong boot rejects") { blocked(R.decide(ledger(),S,newEvent(src=pendingSource()),2000),FoundationDeepLinkIngressReducerV1.Code.INVALID) }
  test("instruction isolates caller source and returned source copy") { val s=source();val d=R.decide(ledger(),S,newEvent(src=s),2000);check(d is FoundationDeepLinkIngressReducerV1.Decision.CreateInstruction);s.getJSONObject("identity").put("accountId","changed");val copy=d.source();copy.getJSONObject("identity").put("accountId","changed2");check(d.source().getJSONObject("identity").getString("accountId")=="account-A") }
  test("private evidence and instruction toString never reveal link or token") { val v=ledger();val e=envelope(v);val d=R.decide(v,S,newEvent(),2000);check(!e.toString().contains(row(v).getString("deliveryToken"))&&!d.toString().contains(link));val ref=R.decide(v,S,FoundationDeepLinkIngressReducerV1.NativeActivityEvidence.Recreated(e),2000);check(!ref.toString().contains(row(v).getString("deliveryToken"))) }
  var commonAndroid = 0; var foreignPlatforms = 0; var commonURLs = 0; var commonNumbers = 0
  if (args.isNotEmpty()) {
    val f=JSONObject(java.io.File(args[0]).readText(Charsets.UTF_8));check(f.getBoolean("syntheticOnly") && f.getBoolean("notAuthority"))
    val vectors=f.getJSONArray("vectors")
    var empty: String? = null
    for(i in 0 until vectors.length()) {
      val v=vectors.getJSONObject(i);val sc=v.getJSONObject("scope");val scope=FoundationDeepLinkInboxCodecV1.Scope(sc.getString("appId"),sc.getString("inboxInstallation"),sc.getString("platform"))
      val rawBytes=java.util.Base64.getDecoder().decode(v.getString("rawBase64"))
      if(v.getString("platform")=="android") {
        test("shared canonical bytes and SHA ${v.getString("id")}") {
          val encoded=C.encode(C.decode(rawBytes,scope),scope)
          check(encoded.contentEquals(v.getString("canonicalUtf8").toByteArray(Charsets.UTF_8)))
          check(java.security.MessageDigest.getInstance("SHA-256").digest(encoded).joinToString(""){"%02x".format(it)}==v.getString("canonicalSha256"))
        }
        if(v.getString("id")=="android-empty") empty=v.getString("canonicalUtf8")
        commonAndroid++
      } else {
        test("shared foreign platform explicitly unsupported ${v.getString("id")}") { reject{C.decode(rawBytes,scope)} }
        foreignPlatforms++
      }
    }
    val urls=f.getJSONArray("urls")
    for(i in 0 until urls.length()) {
      val v=urls.getJSONObject(i)
      test("shared URL profile ${v.getString("id")}") {
        if(v.getBoolean("accept"))C.validatePrivateLink(v.getString("link"))
        else reject(v.getString("error")){C.validatePrivateLink(v.getString("link"))}
      };commonURLs++
    }
    val numbers=f.getJSONArray("numeric");val template=empty?:error("common android-empty missing")
    check(template.contains("\"timeFloor\":2000"))
    for(i in 0 until numbers.length()) {
      val v=numbers.getJSONObject(i);val rawBytes=template.replace("\"timeFloor\":2000","\"timeFloor\":"+v.getString("lexeme")).toByteArray(Charsets.UTF_8)
      test("shared exact numeric lexeme ${v.getString("id")}") {
        if(v.getBoolean("accept")) {
          val encoded=String(C.encode(C.decode(rawBytes,S),S),Charsets.UTF_8)
          check(encoded==template.replace("\"timeFloor\":2000","\"timeFloor\":"+v.getString("canonicalDecimal")))
        } else reject(v.getString("error")){C.decode(rawBytes,S)}
      };commonNumbers++
    }
  }
  print(JSONObject().put("passed",results.length()).put("cases",results).put("sharedAndroidCanonical",commonAndroid).put("sharedForeignPlatformRejects",foreignPlatforms).put("sharedURLs",commonURLs).put("sharedNumeric",commonNumbers).put("runtime","JVM-host-org.json;not-ART").put("syntheticScopeAndNativeEvidence",true).put("ioOrMacOrFloorVerified",false).put("providerRegistered",false).put("sessionOrBusinessReady",false))
}
