package org.foundation.deeplink

import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.math.BigDecimal
import java.util.Base64
import java.security.Provider
import java.security.Security
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

private typealias C = FoundationDeepLinkInboxCryptoV1
private typealias L = FoundationDeepLinkInboxCodecV1
private const val PRIVATE_SENTINEL = "PRIVATE_KEY_URL_PAYLOAD_SENTINEL"
private class TrapKey : SecretKey {
  var touched=0
  override fun getAlgorithm():String {touched++;throw IllegalStateException(PRIVATE_SENTINEL)}
  override fun getFormat():String {touched++;throw IllegalStateException(PRIVATE_SENTINEL)}
  override fun getEncoded():ByteArray {touched++;throw IllegalStateException(PRIVATE_SENTINEL)}
}
private class LookupProbe:Provider("C05LookupProbe",1.0,"test lookup counter only; delegates no crypto"){
  var lookups=0
  override fun getService(type:String,algorithm:String):Service? {if(type=="Cipher")lookups++;return null}
}
private fun b64(s:String)=Base64.getDecoder().decode(s)
private fun bytes(s:String)=ByteArray(s.length/2){s.substring(2*it,2*it+2).toInt(16).toByte()}
private fun scope(v:JSONObject)=FoundationDeepLinkInboxCodecV1.Scope(v.getString("appId"),v.getString("inboxInstallation"),v.getString("platform"))
private fun error(expected:String,work:()->Unit){var rejected=false;try{work()}catch(e:Exception){
 val code=when(e){is FoundationDeepLinkInboxCryptoV1.InvalidInput->"E_INVALID_REQUEST";is FoundationDeepLinkInboxCryptoV1.Authentication->"E_INBOX_AUTHENTICATION";is FoundationDeepLinkInboxCryptoV1.Capacity->"E_INBOX_CAPACITY";else->throw e}
 check(code==expected&&e.message==expected&&e.cause==null&&!e.toString().contains(PRIVATE_SENTINEL));rejected=true
};check(rejected)}
fun main(args:Array<String>){
 val fixture=JSONObject(File(args[0]).readText());val key=SecretKeySpec(bytes(fixture.getString("keyHex")),"AES")
 val rows=JSONArray();val probe=LookupProbe();Security.insertProviderAt(probe,1)
 fun test(name:String,work:()->Unit){try{work()}catch(e:Throwable){System.err.println("FAILED "+name+" ("+e.javaClass.simpleName+")");throw e};rows.put(name)}
 fun preflight(name:String,code:String="E_INVALID_REQUEST",work:(SecretKey)->Unit){test(name){val trap=TrapKey();val before=probe.lookups;error(code){work(trap)};check(trap.touched==0&&probe.lookups==before)}}
 val positives=fixture.getJSONArray("positives");val negatives=fixture.getJSONArray("negatives")
 val base=positives.getJSONObject(0);val S=scope(base.getJSONObject("scope"));val raw=b64(base.getString("frameBase64"));val clear=b64(base.getString("plainBase64"))
 try{
  for(i in 0 until positives.length()){
   val v=positives.getJSONObject(i);val s=scope(v.getJSONObject("scope"));val frame=b64(v.getString("frameBase64"));val plain=b64(v.getString("plainBase64"));val id=v.getString("id")
   if(s.platform!="android"){preflight("foreign-platform-positive-reference:"+id){C.openActive(frame,s,it)};continue}
   test("node-golden-open:"+id){val c=C.openActive(frame,s,key);check(c.canonicalBytes().contentEquals(plain)&&c.frameHash()==v.getString("frameSha256"));check(L.encode(c.ledger(),s).contentEquals(plain));check(frame.size==plain.size+38)}
   test("native-random-seal-open:"+id){val value=L.decode(plain,s);val sealed=C.sealActive(value,s,key);val again=C.sealActive(value,s,key);check(sealed.size==plain.size+38&&sealed[4]==1.toByte()&&sealed[5]==1.toByte());check(!sealed.copyOfRange(10,22).contentEquals(again.copyOfRange(10,22)));check(C.openActive(sealed,s,key).canonicalBytes().contentEquals(plain));check(C.openActive(again,s,key).canonicalBytes().contentEquals(plain))}
  }
  for(i in 0 until negatives.length()){
   val v=negatives.getJSONObject(i);val s=scope(v.getJSONObject("scope"));val frame=b64(v.getString("frameBase64"));val id=v.getString("id")
   if(s.platform!="android")preflight("foreign-platform-negative-reference:"+id){C.openActive(frame,s,it)}
   else if(v.getString("error")=="E_INBOX_CAPACITY")preflight("oversized-authenticated-frame:"+id,"E_INBOX_CAPACITY"){C.openActive(frame,s,it)}
   else test("authenticated-bad-ledger:"+id){error(v.getString("error")){C.openActive(frame,s,key)}}
  }
  for(n in 0 until 39)preflight("short-frame-$n"){C.openActive(raw.copyOf(n),S,it)}
  for(i in 0..5)preflight("invalid-magic-format-role-byte-$i"){val v=raw.copyOf();v[i]=(v[i].toInt()xor 255).toByte();C.openActive(v,S,it)}
  for(n in listOf(0L,1L,27L,28L,29L,4294967295L,raw.size.toLong()-11,raw.size.toLong()-9))preflight("invalid-u32-length-$n"){
   val v=raw.copyOf();for(i in 0..3)v[6+i]=(n ushr (24-8*i)).toByte();C.openActive(v,S,it)
  }
  for(n in listOf(1,2,16,31))preflight("truncated-frame-$n"){C.openActive(raw.copyOf(raw.size-n),S,it)}
  for(n in listOf(1,2,32))preflight("trailing-frame-$n"){C.openActive(raw+ByteArray(n),S,it)}
  preflight("max-frame-plus1-before-key","E_INBOX_CAPACITY"){C.openActive(ByteArray(C.MAX_FRAME_BYTES+1),S,it)}
  val invalidScopes=listOf(S.copy(appId=""),S.copy(appId="-bad"),S.copy(appId="a b"),S.copy(appId="中文"),S.copy(appId="a".repeat(257)),S.copy(inboxInstallation="bad"),S.copy(inboxInstallation="AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"),S.copy(platform="ios"),S.copy(platform="ANDROID"),S.copy(platform=""))
  for((i,s)in invalidScopes.withIndex()){
   preflight("invalid-scope-open-$i"){C.openActive(raw,s,it)}
   preflight("invalid-scope-seal-$i"){C.sealActive(L.decode(clear,S),s,it)}
  }
  for(s in listOf(S.copy(appId="com.other.synthetic"),S.copy(inboxInstallation="22222222-2222-4222-8222-222222222222")))test("valid-but-wrong-scope-auth:"+s.appId+":"+s.inboxInstallation.take(1)){error("E_INBOX_AUTHENTICATION"){C.openActive(raw,s,key)}}
  for(i in 10 until raw.size)test("every-sealed-byte-tamper-$i"){val v=raw.copyOf();v[i]=(v[i].toInt()xor 1).toByte();error("E_INBOX_AUTHENTICATION"){C.openActive(v,S,key)}}
  test("wrong-real-synthetic-key-auth"){error("E_INBOX_AUTHENTICATION"){C.openActive(raw,S,SecretKeySpec(ByteArray(32){99},"AES"))}}
  test("valid-frame-throwing-key-jca-error-opaque"){val trap=TrapKey();val before=probe.lookups;error("E_INBOX_AUTHENTICATION"){C.openActive(raw,S,trap)};check(trap.touched>0&&probe.lookups>before)}
  test("valid-ledger-throwing-key-jca-error-opaque"){val trap=TrapKey();val before=probe.lookups;error("E_INBOX_AUTHENTICATION"){C.sealActive(L.decode(clear,S),S,trap)};check(trap.touched>0&&probe.lookups>before)}
  preflight("seal-unknown-ledger-field"){val v=L.decode(clear,S).put("unknown",0);C.sealActive(v,S,it)}
  preflight("seal-precision-fraction-before-jca"){val v=L.decode(clear,S).put("version",BigDecimal("1.000000000000000000001"));C.sealActive(v,S,it)}
  preflight("seal-bool-before-jca"){val v=L.decode(clear,S).put("version",true);C.sealActive(v,S,it)}
  preflight("seal-capacity-before-jca","E_INBOX_CAPACITY"){
   val max=positives.getJSONObject(11);val v=L.decode(b64(max.getString("plainBase64")),S);val records=v.getJSONArray("records");val r=(0 until records.length()).map{records.getJSONObject(it)}.last{it.getString("link").length<16384};r.put("link",r.getString("link")+"a");C.sealActive(v,S,it)
  }
  test("maximum-uses-full-valid-canonical-ledger"){val v=positives.getJSONObject(11);check(v.getInt("plainBytes")==L.MAX_PLAIN_BYTES);val c=C.openActive(b64(v.getString("frameBase64")),S,key);check(c.canonicalBytes().size==524288&&c.ledger().getJSONArray("records").length()==32)}
  test("candidate-copy-input-isolation-and-private-string"){val frame=raw.copyOf();val c=C.openActive(frame,S,key);frame.fill(0);val a=c.canonicalBytes();a.fill(0);val j=c.ledger();j.put("version",999);check(c.canonicalBytes().contentEquals(clear)&&c.ledger().getLong("version")==1L);check(c.toString()=="CryptoCandidate(private)"&&!c.toString().contains("url")&&!c.toString().contains(S.inboxInstallation))}
  test("candidate-constructor-closed"){check(FoundationDeepLinkInboxCryptoV1.CryptoCandidate::class.java.declaredConstructors.filter{!it.isSynthetic}.all{java.lang.reflect.Modifier.isPrivate(it.modifiers)})}
  test("native-random-nonce-64-sample-no-duplicate"){val seen=HashSet<String>();repeat(64){val sealed=C.sealActive(L.decode(clear,S),S,key);check(seen.add(Base64.getEncoder().encodeToString(sealed.copyOfRange(10,22))))};check(seen.size==64)}
  print(JSONObject().put("passed",rows.length()).put("cases",rows).put("nodeReferencePositiveVectors",positives.length()).put("nodeReferenceNegativeVectors",negatives.length()).put("jcaCipherLookupsObserved",probe.lookups).put("actualNewProductionTu",true).put("nativeCrypto","JDK JCA AES/GCM; synthetic SecretKeySpec; host org.json").put("androidKeystoreExecuted",false).put("androidArtExecuted",false).put("authorityGranted",false))
 }finally{Security.removeProvider(probe.name)}
}
