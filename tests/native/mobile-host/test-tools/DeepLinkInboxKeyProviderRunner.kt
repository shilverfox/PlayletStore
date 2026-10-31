package org.foundation.deeplink

import org.foundation.deeplink.FoundationDeepLinkInboxBootstrapCodecV1 as C
import org.foundation.deeplink.FoundationDeepLinkInboxKeyProviderV1 as P
import android.security.keystore.KeyProperties
import java.io.File
import java.util.Collections
import java.util.Enumeration
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
import org.json.JSONArray
import org.json.JSONObject



private val names = mutableListOf<String>()
private fun checkCase(name: String, run: () -> Unit) { check(name !in names){"duplicate-case:$name"}; try { run(); names.add(name) } catch (e: Throwable) { throw IllegalStateException("case:$name type:${e.javaClass.simpleName}") } }
private fun rejects(name: String, code: String? = null, run: () -> Unit) = checkCase(name) {
  var caught: Exception? = null
  try { run() } catch (e: Exception) { caught=e }
  check(caught != null)
  check(caught!!.cause == null)
  if (code != null) check(caught.message == code)
  check(caught.message in listOf("E_INVALID_REQUEST","E_INBOX_CAPACITY","E_INBOX_KEY_STATE_BLOCKED","E_INBOX_DISCOVERY_LIMIT"))
}
private fun bytes(s: String) = java.util.Base64.getDecoder().decode(s)
private fun hex(s: String) = s.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
private fun u32(b: ByteArray, at: Int, n: Int) { for (i in 0..3) b[at+i] = (n ushr (24-i*8)).toByte() }
private fun body(scope: FoundationDeepLinkInboxCodecV1.Scope, descriptor: ByteArray, frame: ByteArray): ByteArray {
 val out=java.io.ByteArrayOutputStream(); out.write(byteArrayOf(70,68,73,73,1)); val d=ByteArray(4);u32(d,0,descriptor.size);out.write(d);out.write(descriptor);val f=ByteArray(4);u32(f,0,frame.size);out.write(f);out.write(frame);return out.toByteArray()+ByteArray(32)
}
private class Model(val aes: SecretKey,val auth: SecretKey,val original: List<String>): P.Backend {
 var aliasNames=original.toList();var enumerations=0;var loads=0;var nextCalls=0;var throwAliases=false;var throwLoad=false
 var missing: String?=null;var transform:((P.Metadata)->P.Metadata)?=null
 var onEnumeration:((Int,Model)->Unit)?=null
 var handles:((String,Int)->SecretKey)?=null
 override fun aliases(): Enumeration<String> { enumerations++;onEnumeration?.invoke(enumerations,this);if(throwAliases)throw IllegalStateException("PRIVATE");val it=aliasNames.iterator();return object: Enumeration<String>{override fun hasMoreElements()=it.hasNext();override fun nextElement():String{nextCalls++;return it.next()}} }
 override fun load(alias:String):P.StoredKey? {
  loads++;if(throwLoad)throw IllegalStateException("PRIVATE");if(alias==missing)return null
  val isAES=alias.contains(".aes.");val k=handles?.invoke(alias,enumerations) ?: if(isAES)aes else auth
  val m=P.Metadata(alias,if(isAES)"AES" else "HmacSHA256",256,KeyProperties.ORIGIN_GENERATED,if(isAES)KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT else KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY,if(isAES)listOf(KeyProperties.BLOCK_MODE_GCM)else emptyList(),if(isAES)listOf(KeyProperties.ENCRYPTION_PADDING_NONE)else emptyList(),if(isAES)emptyList()else listOf(KeyProperties.DIGEST_SHA256),false)
  return P.StoredKey(k,transform?.invoke(m)?:m)
 }
 fun provider(app:String)=P.forNativeTesting(app,this)
}
private fun changed(m:P.Metadata,alias:String=m.alias,alg:String=m.algorithm,size:Int=m.sizeBits,origin:Int=m.origin,purpose:Int=m.purposes,modes:List<String> = m.blockModes,padding:List<String> =m.encryptionPaddings,digests:List<String> =m.digests,auth:Boolean=m.userAuthenticationRequired)=P.Metadata(alias,alg,size,origin,purpose,modes,padding,digests,auth)
private fun empty(scope:FoundationDeepLinkInboxCodecV1.Scope)=JSONObject().put("formatVersion",1).put("purpose",FoundationDeepLinkInboxCodecV1.PURPOSE).put("platform","android").put("appId",scope.appId).put("inboxInstallation",scope.inboxInstallation).put("version",1).put("nextIngressSeq",1).put("timeFloor",0).put("records",JSONArray()).put("episodes",JSONArray())
private fun binding(scope:FoundationDeepLinkInboxCodecV1.Scope,frame:ByteArray,auth:SecretKey):ByteArray {
 val unsigned=C.decode(C.encode(scope,frame,ByteArray(32)),scope)
 val mac=Mac.getInstance("HmacSHA256");mac.init(auth);return C.encode(scope,frame,mac.doFinal(unsigned.possessionInput()))
}
fun main(args:Array<String>) {
 val f=JSONObject(File(args[0]).readText());val aes=SecretKeySpec(hex(f.getString("aesKeyHex")),"AES");val auth=SecretKeySpec(hex(f.getString("authKeyHex")),"HmacSHA256")
 val positive=f.getJSONArray("positives")
 for(i in 0 until positive.length()) {
  val v=positive.getJSONObject(i);val s=v.getJSONObject("scope");val scope=FoundationDeepLinkInboxCodecV1.Scope(s.getString("appId"),s.getString("inboxInstallation"),"android");val raw=bytes(v.getString("bindingBase64"));val frame=bytes(v.getString("activeFrameBase64"));val aliases=v.getJSONArray("aliases").let { a->(0 until a.length()).map{a.getString(it)} }
  fun model()=Model(aes,auth,aliases)
  checkCase("golden-$i-descriptor") { check(String(C.descriptorBytes(scope),Charsets.US_ASCII)==v.getString("descriptorUtf8"));check(C.descriptorHash(scope)==v.getString("descriptorSha256")) }
  checkCase("golden-$i-frame-tag-input-roundtrip") { val b=C.decode(raw,scope);check(b.bytes().contentEquals(raw));check(b.activeFrame().contentEquals(frame));check(b.tag32().contentEquals(hex(v.getString("tagHex"))));check(b.possessionInput().contentEquals(bytes(v.getString("possessionInputBase64"))));check(b.rawHash()==v.getString("bindingSha256"));check(C.encode(scope,frame,b.tag32()).contentEquals(raw)) }
  checkCase("golden-$i-bound-open-complete") {val m=model();val p=m.provider(scope.appId);check(p.observeExisting().phase==P.Phase.COMPLETED);val c=p.openBoundInitial(raw);check(String(c.canonicalBytes())==v.getString("emptyUtf8"));check(c.ledger().getJSONArray("records").length()==0);check(m.enumerations==5)}
  checkCase("golden-$i-bound-not-complete-open") {val m=model();m.aliasNames=aliases.dropLast(1);check(m.provider(scope.appId).observeExisting().phase==P.Phase.BOUND);check(m.provider(scope.appId).openBoundInitial(raw).canonicalBytes().isNotEmpty())}
  checkCase("golden-$i-defensive-copy") {val b=C.decode(raw,scope);b.bytes().fill(0);b.activeFrame().fill(0);b.tag32().fill(0);b.possessionInput().fill(0);check(b.bytes().contentEquals(raw));val c=model().provider(scope.appId).openBoundInitial(raw);c.canonicalBytes().fill(0);c.ledger().put("version",500);check(String(c.canonicalBytes())==v.getString("emptyUtf8"));check(b.toString()=="InboxBootstrapBinding(unverified-private)");check(c.toString()=="InboxInitialCandidate(private-not-stable)")}
  checkCase("golden-$i-alias-order-independent") {val m=model();m.aliasNames=aliases.reversed();check(m.provider(scope.appId).openBoundInitial(raw).canonicalBytes().isNotEmpty())}
  if(i!=0)continue
  val m=model();val p=m.provider(scope.appId)
  val neg=f.getJSONArray("descriptorNegatives")
  for(j in 0 until neg.length()) {val n=neg.getJSONObject(j);rejects("descriptor-${n.getString("name")}","E_INVALID_REQUEST"){C.decode(body(scope,bytes(n.getString("descriptorBase64")),frame),scope)}}
  for(at in 0..4)rejects("FDII-header-$at","E_INVALID_REQUEST"){C.decode(raw.copyOf().also{it[at]=(it[at].toInt() xor 64).toByte()},scope)}
  for(size in listOf(0,1,4,5,8,44,raw.size-1))rejects("truncated-$size","E_INVALID_REQUEST"){C.decode(raw.copyOf(size),scope)}
  rejects("trailing-byte","E_INVALID_REQUEST"){C.decode(raw+byteArrayOf(0),scope)}
  for(at in listOf(5,6,7,8))rejects("descriptor-length-overflow-$at","E_INVALID_REQUEST"){C.decode(raw.copyOf().also{it[at]=255.toByte()},scope)}
  val de=9+C.descriptorBytes(scope).size
  for(n in listOf(0,1,38,-1,Int.MAX_VALUE,frame.size+1))rejects("frame-length-$n","E_INVALID_REQUEST"){C.decode(raw.copyOf().also{u32(it,de,n)},scope)}
  for(at in 0..9)rejects("inner-FDIB-header-$at","E_INVALID_REQUEST"){C.decode(body(scope,C.descriptorBytes(scope),frame.copyOf().also{it[at]=(it[at].toInt() xor 64).toByte()}),scope)}
  checkCase("structural-binding-exact-16k-not-authorized") {
    val maxFrame=ByteArray(16384-C.descriptorBytes(scope).size-45)
    byteArrayOf(70,68,73,66,1,1).copyInto(maxFrame);u32(maxFrame,6,maxFrame.size-10)
    val maxRaw=C.encode(scope,maxFrame,ByteArray(32));check(maxRaw.size==16384);check(C.decode(maxRaw,scope).bytes().size==16384)
  }
  rejects("structural-max-zero-tag-cannot-authorize","E_INBOX_KEY_STATE_BLOCKED") {
    val maxFrame=ByteArray(16384-C.descriptorBytes(scope).size-45)
    byteArrayOf(70,68,73,66,1,1).copyInto(maxFrame);u32(maxFrame,6,maxFrame.size-10)
    val maxRaw=C.encode(scope,maxFrame,ByteArray(32));val q=model();val base2=aliases[0].substringBefore(".intent.");q.aliasNames=aliases.take(3)+listOf(base2+".bound.${C.hash(maxRaw)}");q.provider(scope.appId).openBoundInitial(maxRaw)
  }
  rejects("capacity-plus1","E_INBOX_CAPACITY"){C.decode(ByteArray(16385),scope)}
  rejects("encode-capacity","E_INBOX_CAPACITY"){C.encode(scope,ByteArray(16384),ByteArray(32))}
  for(n in listOf(0,31,33))rejects("tag-length-$n","E_INVALID_REQUEST"){C.encode(scope,frame,ByteArray(n))}
  for((k,app) in listOf("","中文"," app","app ","a/b","a@b","a".repeat(257)).withIndex())rejects("invalid-app-$k","E_INVALID_REQUEST"){P.forNativeTesting(app,m)}
  rejects("codec-ios-scope","E_INVALID_REQUEST"){C.decode(raw,scope.copy(platform="ios"))}
  rejects("codec-wrong-scope","E_INVALID_REQUEST"){C.decode(raw,scope.copy(appId="other"))}
  for(id in listOf("UPPER000-0000-0000-0000-000000000000","0","../x"))rejects("codec-bad-install-$id","E_INVALID_REQUEST"){C.descriptorBytes(scope.copy(inboxInstallation=id))}
  checkCase("empty-OS-observation-not-init-authority") {val q=model();q.aliasNames=emptyList();val d=q.provider(scope.appId).observeExisting();check(d.phase==P.Phase.NO_INSTALLATION_EVIDENCE);check(d.inboxInstallation()==null);check(q.loads==0)}
  for(count in 1..3)checkCase("recognized-inprogress-$count") {val q=model();q.aliasNames=aliases.take(count);check(q.provider(scope.appId).observeExisting().phase==P.Phase.IN_PROGRESS)}
  for(count in 0..3)rejects("not-bound-cannot-open-$count","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases.take(count);q.provider(scope.appId).openBoundInitial(raw)}
  for(j in aliases.indices)rejects("duplicate-role-$j","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases+aliases[j];q.provider(scope.appId).observeExisting()}
  for(j in aliases.indices.toList().dropLast(1))rejects("missing-role-$j","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases.filterIndexed{k,_->k!=j};q.provider(scope.appId).observeExisting()}
  for(j in aliases.indices)rejects("missing-key-handle-$j","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.missing=aliases[j];q.provider(scope.appId).openBoundInitial(raw)}
  val base=aliases[0].substringBefore(".intent.")
  for(tail in listOf("", "x", ".unknown.x", ".aes.", ".aes.${scope.inboxInstallation}.extra", ".intent.${scope.inboxInstallation}.BAD", ".bound."+"A".repeat(64), ".complete."+"0".repeat(64)))rejects("bad-alias-${tail.take(30)}","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases+base+tail;q.provider(scope.appId).observeExisting()}
  rejects("wrong-descriptor-digest","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases.toMutableList().also{it[0]=it[0].dropLast(64)+"0".repeat(64)};q.provider(scope.appId).observeExisting()}
  rejects("wrong-complete-digest","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases.toMutableList().also{it[4]=base+".complete."+"0".repeat(64)};q.provider(scope.appId).observeExisting()}
  rejects("two-installations","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=aliases+base+".aes.00000000-0000-4000-8000-999999999999";q.provider(scope.appId).observeExisting()}
  checkCase("exact-4096-scan-complete") {val q=model();q.aliasNames=aliases+List(4096-aliases.size){"unrelated.$it"};check(q.provider(scope.appId).observeExisting().phase==P.Phase.COMPLETED);check(q.nextCalls==8192)}
  checkCase("exact-4096-empty-complete") {val q=model();q.aliasNames=List(4096){"unrelated.$it"};check(q.provider(scope.appId).observeExisting().phase==P.Phase.NO_INSTALLATION_EVIDENCE)}
  rejects("4097-limit","E_INBOX_DISCOVERY_LIMIT"){val q=model();q.aliasNames=List(4097){"unrelated.$it"};try{q.provider(scope.appId).observeExisting()}finally{check(q.nextCalls==4096)}}
  rejects("second-malformed-stops-stream","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=listOf(base+".unknown.x")+List(5000){"unrelated.$it"};try{q.provider(scope.appId).observeExisting()}finally{check(q.nextCalls==1)}}
  rejects("enumeration-error-opaque","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.throwAliases=true;q.provider(scope.appId).observeExisting()}
  rejects("load-error-opaque","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.throwLoad=true;q.provider(scope.appId).observeExisting()}
  val edits=listOf<Pair<String,(P.Metadata)->P.Metadata>>(
   "alias" to {x->changed(x,alias="other")},"algorithm" to {x->changed(x,alg="other")},"size128" to {x->changed(x,size=128)},"size257" to {x->changed(x,size=257)},"imported" to {x->changed(x,origin=KeyProperties.ORIGIN_IMPORTED)},"authrequired" to {x->changed(x,auth=true)},"wrongpurpose" to {x->changed(x,purpose=0)},"extrapurpose" to {x->changed(x,purpose=x.purposes or 128)},"wrongmode" to {x->changed(x,modes=listOf("CBC"))},"wrongpadding" to {x->changed(x,padding=listOf("PKCS7Padding"))},"wrongdigest" to {x->changed(x,digests=listOf("SHA-1"))})
  for((name,edit) in edits) for(role in listOf("aes","auth","intent","bound","complete"))rejects("metadata-$role-$name","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.transform={x->if(x.alias.contains(".$role."))edit(x)else x};q.provider(scope.appId).openBoundInitial(raw)}
  rejects("handle-algorithm","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.handles={_,_->SecretKeySpec(ByteArray(32),"other")};q.provider(scope.appId).openBoundInitial(raw)}
  for(j in 0 until 32)rejects("tag-tamper-$j","E_INBOX_KEY_STATE_BLOCKED"){val bad=raw.copyOf().also{it[it.size-32+j]=(it[it.size-32+j].toInt() xor 1).toByte()};val q=model();val h=C.hash(bad);q.aliasNames=aliases.take(3)+listOf(base+".bound.$h",base+".complete.$h");q.provider(scope.appId).openBoundInitial(bad)}
  rejects("rawhash-does-not-match-OS","E_INBOX_KEY_STATE_BLOCKED"){p.openBoundInitial(raw.copyOf().also{it[it.size-1]=(it.last().toInt() xor 1).toByte()})}
  rejects("AES-key-replaced-samealias","E_INBOX_KEY_STATE_BLOCKED"){val q=Model(SecretKeySpec(ByteArray(32){7},"AES"),auth,aliases);q.provider(scope.appId).openBoundInitial(raw)}
  rejects("auth-key-replaced-samealias","E_INBOX_KEY_STATE_BLOCKED"){val q=Model(aes,SecretKeySpec(ByteArray(32){9},"HmacSHA256"),aliases);q.provider(scope.appId).openBoundInitial(raw)}
  rejects("samealias-auth-replaced-during-open","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.handles={a,n->if(a.contains(".auth.")&&n>=2)SecretKeySpec(ByteArray(32){9},"HmacSHA256") else if(a.contains(".aes."))aes else auth};q.provider(scope.appId).openBoundInitial(raw)}
  rejects("namespace-change-during-open","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.onEnumeration={n,x->if(n==2)x.aliasNames=aliases.dropLast(1)};q.provider(scope.appId).openBoundInitial(raw)}
  rejects("namespace-change-during-observe","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.onEnumeration={n,x->if(n==2)x.aliasNames=emptyList()};q.provider(scope.appId).observeExisting()}
  rejects("direct-candidate-factory-still-requires-BOUND","E_INBOX_KEY_STATE_BLOCKED"){val q=model();q.aliasNames=emptyList();P.InitialCandidate.authenticated(q.provider(scope.appId),raw)}
  for(field in listOf("version","nextIngressSeq","timeFloor"))rejects("valid-noninitial-ledger-$field","E_INBOX_KEY_STATE_BLOCKED"){val ledger=empty(scope).put(field,2);val f2=FoundationDeepLinkInboxCryptoV1.sealActive(ledger,scope,aes);val b2=binding(scope,f2,auth);val q=model();val h=C.hash(b2);q.aliasNames=aliases.take(3)+listOf(base+".bound.$h");q.provider(scope.appId).openBoundInitial(b2)}
  rejects("bad-initial-cipher-with-valid-HMAC","E_INBOX_KEY_STATE_BLOCKED"){val f2=frame.copyOf().also{it[24]=(it[24].toInt() xor 1).toByte()};val b2=binding(scope,f2,auth);val q=model();q.aliasNames=aliases.take(3)+listOf(base+".bound.${C.hash(b2)}");q.provider(scope.appId).openBoundInitial(b2)}
  rejects("authenticated-nonempty-ledger", "E_INBOX_KEY_STATE_BLOCKED") {
    val episode="00000000-0000-4000-8000-000000000002"
    val ledger=empty(scope).put("nextIngressSeq",2).put("timeFloor",1)
    ledger.getJSONArray("records").put(JSONObject().put("deliveryToken",episode).put("ingressSeq",1).put("receivedAt",1).put("expiresAt",1000).put("captureBootId","boot-1").put("source",JSONObject().put("kind","fresh-unbound")).put("episodeId",episode).put("link","foundation-debug://session?url=https%3A%2F%2Fexample.com").put("state",JSONObject().put("kind","pending")))
    ledger.getJSONArray("episodes").put(JSONObject().put("episodeId",episode).put("taskId",1).put("deliveryToken",episode).put("ingressSeq",1).put("expiresAt",1000))
    val b2=binding(scope,FoundationDeepLinkInboxCryptoV1.sealActive(ledger,scope,aes),auth);val q=model();q.aliasNames=aliases.take(3)+listOf(base+".bound.${C.hash(b2)}");q.provider(scope.appId).openBoundInitial(b2)
  }
  checkCase("caller-raw-mutation-during-observation-isolated") {
    val input=raw.copyOf();val q=model();q.onEnumeration={n,_->if(n==1)input.fill(0)}
    check(String(q.provider(scope.appId).openBoundInitial(input).canonicalBytes())==v.getString("emptyUtf8"))
  }
  checkCase("invalid-preflight-before-any-OS-read") {val q=model();try{q.provider(scope.appId).openBoundInitial(byteArrayOf(1))}catch(_:P.InvalidInput){};check(q.enumerations==0&&q.loads==0)}
 }
 val out=JSONObject().put("passed",names.size).put("cases",JSONArray(names)).put("referencePositives",positive.length()).put("descriptorNegatives",f.getJSONArray("descriptorNegatives").length()).put("hostJSONObject","org.json:json:20180813").put("actualJCA",true).put("androidKeyStoreExecuted",false).put("androidARTExecuted",false).put("authorityGranted",false).put("productionEffectsImplemented",false)
 println(out.toString())
}
