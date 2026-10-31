package org.foundation.deeplink
import java.io.File
import java.util.Base64
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.json.JSONArray
private val enc=Base64.getEncoder();private val dec=Base64.getDecoder()
private fun b(v:JSONObject,k:String)=dec.decode(v.getString(k))
private fun hex(v:String):ByteArray {require(v.length%2==0);return ByteArray(v.length/2){v.substring(it*2,it*2+2).toInt(16).toByte()}}
private var touches=0
private class PoisonKey:SecretKey {override fun getAlgorithm():String{touches++;error("poison key touched")};override fun getFormat():String{touches++;error("poison key touched")};override fun getEncoded():ByteArray{touches++;error("poison key touched")}}
private fun ref(v:JSONObject)=FoundationDeepLinkInboxStorePreparedCodecV2.Reference(v.getInt("mode"),v.getLong("version"),hex(v.getString("digest")))
private fun reference(v:FoundationDeepLinkInboxStorePreparedCodecV2.Reference)=JSONObject().put("mode",v.mode).put("version",v.deepLinkRegistryVersion).put("digest",v.digestBytes().joinToString(""){"%02x".format(it.toInt() and 255)})
private fun run(x:JSONObject):JSONObject {
 val q=x.getJSONObject("scope");val s=FoundationDeepLinkInboxStoreCodecV2.Scope(q.getString("appId"),q.getString("inboxInstallation"),q.getString("platform"));val k:SecretKey=if(x.optBoolean("poisonKey"))PoisonKey()else SecretKeySpec(hex(x.getString("keyHex")),"AES")
 fun active(v:JSONObject)=FoundationDeepLinkInboxStoreCryptoV2.sealActive(v,s,k)
 val out=JSONObject()
 when(x.getString("op")){
  "sealActive"->out.put("frameBase64",enc.encodeToString(active(x.getJSONObject("ledger"))))
  "openActive"->{val raw=b(x,"frameBase64");val c=FoundationDeepLinkInboxStoreCryptoV2.openActive(raw,s,k);out.put("canonicalBase64",enc.encodeToString(c.canonicalBytes())).put("frameHash",c.frameHash());val saved=c.canonicalBytes();raw.fill(0);val returned=c.canonicalBytes();returned.fill(0);val ledger=c.ledger();ledger.put("purpose","changed");check(c.canonicalBytes().contentEquals(saved));out.put("defensiveCopy",true)}
  "decodeBody"->{val raw=b(x,"bodyBase64");val c=FoundationDeepLinkInboxStorePreparedCodecV2.decode(raw,s);out.put("beforeVersion",c.beforeVersion).put("afterVersion",c.afterVersion).put("reference",reference(c.reference())).put("beforeFrameBase64",enc.encodeToString(c.beforeFrame())).put("afterFrameBase64",enc.encodeToString(c.candidateFrame()));val saved=c.beforeFrame();raw.fill(0);c.beforeFrame().fill(0);c.reference().digestBytes().fill(0);check(c.beforeFrame().contentEquals(saved));out.put("defensiveCopy",true)}
  "encodeBody"->out.put("bodyBase64",enc.encodeToString(FoundationDeepLinkInboxStorePreparedCodecV2.encode(s,x.getString("transactionId"),x.getLong("beforeVersion"),x.getLong("afterVersion"),b(x,"beforeFrameBase64"),b(x,"afterFrameBase64"),ref(x.getJSONObject("reference")))))
  "sealPrepared"->out.put("frameBase64",enc.encodeToString(FoundationDeepLinkInboxStorePreparedCryptoV2.sealPrepared(b(x,"beforeFrameBase64"),b(x,"afterFrameBase64"),s,x.getString("transactionId"),k,ref(x.getJSONObject("reference")))))
  "openPrepared"->{val raw=b(x,"frameBase64");val c=FoundationDeepLinkInboxStorePreparedCryptoV2.openPrepared(raw,s,k);out.put("beforeCanonicalBase64",enc.encodeToString(c.beforeCanonicalBytes())).put("afterCanonicalBase64",enc.encodeToString(c.candidateCanonicalBytes())).put("reference",reference(c.reference())).put("frameHash",c.frameHash());val saved=c.candidateCanonicalBytes();raw.fill(0);c.candidateCanonicalBytes().fill(0);c.reference().digestBytes().fill(0);c.candidateLedger().put("purpose","changed");check(c.candidateCanonicalBytes().contentEquals(saved));out.put("defensiveCopy",true)}
  "roundtrip"->{val r=ref(x.getJSONObject("reference"));val old=if(r.mode==1) FoundationDeepLinkInboxCryptoV1.sealActive(x.getJSONObject("before"),FoundationDeepLinkInboxCodecV1.Scope(s.appId,s.inboxInstallation,s.platform),k)else active(x.getJSONObject("before"));val fresh=active(x.getJSONObject("after"));val p=FoundationDeepLinkInboxStorePreparedCryptoV2.sealPrepared(old,fresh,s,x.getString("transactionId"),k,r);val opened=FoundationDeepLinkInboxStorePreparedCryptoV2.openPrepared(p,s,k);out.put("frameBase64",enc.encodeToString(p)).put("beforeCanonicalBase64",enc.encodeToString(opened.beforeCanonicalBytes())).put("afterCanonicalBase64",enc.encodeToString(opened.candidateCanonicalBytes())).put("reference",reference(opened.reference()))}
  else->error("unknown runner action")
 };return out
}
fun main(args:Array<String>){val root=JSONObject(File(args[0]).readText());val results=JSONArray();val cases=root.getJSONArray("cases");for(i in 0 until cases.length()){val x=cases.getJSONObject(i);val out=JSONObject().put("id",x.getString("id"));touches=0;try{val v=run(x);for(k in v.keys())out.put(k,v.get(k));out.put("ok",true)}catch(e:Throwable){out.put("ok",false).put("error",e.message?:e.javaClass.name)};out.put("keyTouches",touches);results.put(out)};println(JSONObject().put("observations",results).put("target","JVM/JCE actual production primitives").put("androidKeystore",false).put("authorityGranted",false))}
