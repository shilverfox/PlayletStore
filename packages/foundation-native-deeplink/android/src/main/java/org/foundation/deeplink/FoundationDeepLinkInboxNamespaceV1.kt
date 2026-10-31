package org.foundation.deeplink

import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory

/** Single app-fixed grammar for bootstrap, head and existing loaders. Read-only;
 * no File/Context getter, creation, deletion, general MAC or exported key bytes.
 * Bounded application processing, not a claim of paginated SDK enumeration. */
internal object FoundationDeepLinkInboxNamespaceV1 {
  const val LIMIT = 4096
  const val FRESH_UNRELATED_LIMIT = 4087 // reserve 5 base +2 anchors +2 heads
  data class Head(val version: Long, val digest: String, val transaction: String) {
    override fun toString() = "InboxHead(private)"
  }
  enum class Stage { UNSEEDED, SEED_INTENT, SEED_HEAD, READY_SINGLE, READY_PAIR }
  class Snapshot internal constructor(
    val installation: String?, val intent: String?, val aes: Boolean, val auth: Boolean,
    val bound: String?, val complete: String?, val headIntent: String?, val headReady: String?,
    heads: List<Head>, val total: Int, private val stamp: List<String>
  ) {
    private val captured = heads.toList()
    fun heads(): List<Head> = captured.toList()
    fun same(other: Snapshot) = total == other.total && stamp == other.stamp
    fun stamp() = stamp.toList()
    fun hasHeadEvidence() = headIntent != null || headReady != null || captured.isNotEmpty()
    fun stage(): Stage = when {
      headReady != null -> if(captured.size==1) Stage.READY_SINGLE else Stage.READY_PAIR
      captured.isNotEmpty() -> Stage.SEED_HEAD
      headIntent != null -> Stage.SEED_INTENT
      else -> Stage.UNSEEDED
    }
    override fun toString() = "InboxNamespace(private)"
  }
  private fun need(ok: Boolean) { if(!ok) throw FoundationDeepLinkInboxKeyProviderV1.Blocked() }
  private fun uuid(v: String): Boolean = try { FoundationDeepLinkInboxCodecV1.uuid(v); true } catch(_:Exception){false}
  private fun hex(v: String) = v.length==64 && v.all{it in 'a'..'f'||it in '0'..'9'}
  fun base(app: String): String {
    try { FoundationDeepLinkInboxCodecV1.app(app) } catch(_:Exception){throw FoundationDeepLinkInboxKeyProviderV1.InvalidInput()}
    return "foundation.c05.inbox.v1."+FoundationDeepLinkInboxBootstrapCodecV1.hash(app.toByteArray(Charsets.US_ASCII))
  }
  fun headAlias(app: String, installation: String, h: Head): String {
    need(uuid(installation)&&h.version in 1..9007199254740991L&&hex(h.digest)&&uuid(h.transaction))
    return "${base(app)}.head.$installation.${h.version}.${h.digest}.${h.transaction}"
  }
  private fun version(v: String): Long {
    need(v.length in 1..16 && v[0] in '1'..'9')
    var n=0L;for(c in v){need(c in '0'..'9');val d=c-'0';need(n <= (9007199254740991L-d)/10);n=n*10+d};return n
  }
  internal fun loaded(backend: FoundationDeepLinkInboxKeyProviderV1.Backend, alias: String, aes: Boolean): SecretKey {
    val s=backend.load(alias)?:throw FoundationDeepLinkInboxKeyProviderV1.Blocked();val m=s.metadata
    val alg=if(aes)"AES" else "HmacSHA256"
    need(m.alias==alias&&m.algorithm==alg&&s.handle.algorithm==alg&&m.sizeBits==256&&m.origin==KeyProperties.ORIGIN_GENERATED&&!m.userAuthenticationRequired)
    if(aes)need(m.purposes==3&&m.blockModes==listOf(KeyProperties.BLOCK_MODE_GCM)&&m.encryptionPaddings==listOf(KeyProperties.ENCRYPTION_PADDING_NONE)&&m.digests.isEmpty())
    else need(m.purposes==12&&m.blockModes.isEmpty()&&m.encryptionPaddings.isEmpty()&&m.digests==listOf(KeyProperties.DIGEST_SHA256))
    return s.handle
  }
  /** One complete stream. Callers that authorize an action compare independent
   * complete reads. No observation is permission to initialize. */
  fun readOnce(app: String, backend: FoundationDeepLinkInboxKeyProviderV1.Backend): Snapshot {
    val b=base(app);var install:String?=null;var intent:String?=null;var aes=false;var auth=false
    var bound:String?=null;var complete:String?=null;var hi:String?=null;var hr:String?=null;var total=0
    val own=mutableListOf<String>();val heads=mutableListOf<Head>();val names=backend.aliases()
    fun scope(i:String){need(uuid(i)&&(install==null||install==i));install=i}
    while(names.hasMoreElements()){
      if(total==LIMIT)throw FoundationDeepLinkInboxKeyProviderV1.DiscoveryLimit()
      val name=names.nextElement();total++
      if(!name.startsWith(b))continue
      need(name.startsWith("$b.")&&name.length<=249&&own.size<9&&!own.contains(name));own.add(name)
      val p=name.substring(b.length+1).split('.')
      when(p[0]){
        "intent"->{need(p.size==3&&intent==null&&hex(p[2]));scope(p[1]);need(FoundationDeepLinkInboxBootstrapCodecV1.descriptorHash(FoundationDeepLinkInboxCodecV1.Scope(app,p[1],"android"))==p[2]);intent=p[2]}
        "aes"->{need(p.size==2&&!aes);scope(p[1]);aes=true}
        "auth"->{need(p.size==2&&!auth);scope(p[1]);auth=true}
        "bound"->{need(p.size==2&&bound==null&&hex(p[1]));bound=p[1]}
        "complete"->{need(p.size==2&&complete==null&&hex(p[1]));complete=p[1]}
        "head-intent"->{need(p.size==3&&hi==null&&hex(p[2]));scope(p[1]);hi=p[2]}
        "head-ready"->{need(p.size==2&&hr==null&&hex(p[1]));hr=p[1]}
        "head"->{need(p.size==5&&heads.size<2&&hex(p[3])&&uuid(p[4]));scope(p[1]);heads.add(Head(version(p[2]),p[3],p[4]))}
        else->need(false)
      }
      loaded(backend,name,p[0]=="aes")
    }
    if(install==null)need(intent==null&&!aes&&!auth&&bound==null&&complete==null&&hi==null&&hr==null&&heads.isEmpty())
    else {
      need(intent!=null)
      if(bound!=null||complete!=null)need(aes&&auth&&bound!=null)
      if(complete!=null)need(complete==bound)
    }
    val sorted=heads.sortedBy{it.version}
    if(hi!=null||hr!=null||heads.isNotEmpty()){
      need(complete!=null&&hi!=null)
      if(hr!=null)need(hr==hi&&heads.isNotEmpty())
      else need(heads.size<=1&&heads.all{it.version==1L&&it.digest==hi&&it.transaction==install})
      if(sorted.size==2)need(sorted[0].version<9007199254740991L&&sorted[1].version==sorted[0].version+1)
      for(h in sorted)if(h.version==1L)need(h.digest==hi&&h.transaction==install)
    }
    return Snapshot(install,intent,aes,auth,bound,complete,hi,hr,sorted,total,own.sorted())
  }
  fun observe(app: String, backend: FoundationDeepLinkInboxKeyProviderV1.Backend): Snapshot {
    val a=readOnce(app,backend);val b=readOnce(app,backend);need(a.same(b));return b
  }
  internal open class AndroidBackend : FoundationDeepLinkInboxKeyProviderV1.Backend {
    protected fun store(): KeyStore=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
    override fun aliases()=store().aliases()
    override fun load(alias:String):FoundationDeepLinkInboxKeyProviderV1.StoredKey?{
      val s=store();if(!s.containsAlias(alias))return null
      val key=s.getKey(alias,null) as? SecretKey?:throw FoundationDeepLinkInboxKeyProviderV1.Blocked()
      val info=SecretKeyFactory.getInstance(key.algorithm,"AndroidKeyStore").getKeySpec(key,KeyInfo::class.java) as KeyInfo
      return FoundationDeepLinkInboxKeyProviderV1.StoredKey(key,FoundationDeepLinkInboxKeyProviderV1.Metadata(info.keystoreAlias,key.algorithm,info.keySize,info.origin,info.purposes,info.blockModes.toList(),info.encryptionPaddings.toList(),info.digests.toList(),info.isUserAuthenticationRequired))
    }
  }
}
