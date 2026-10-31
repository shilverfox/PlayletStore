package org.foundation.deeplink

import android.content.Context
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import javax.crypto.Mac

/** Real load-only AndroidKeyStore head provider. No get/create/delete key API,
 * filesystem effect, saved-state MAC, raw key bytes or readiness. */
internal class FoundationDeepLinkInboxHeadProviderV1 private constructor(
  internal val app: String, private val backend: FoundationDeepLinkInboxKeyProviderV1.Backend
) {
  class Blocked : IllegalStateException("E_INBOX_HEAD_BLOCKED")
  class Unknown : IllegalStateException("E_INBOX_HEAD_UNKNOWN")
  class RecoveryRequired : IllegalStateException("E_INBOX_RECOVERY_REQUIRED")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")
  class Observation private constructor(private val state: FoundationDeepLinkInboxNamespaceV1.Snapshot, tags: List<ByteArray>) {
    private val proofs=tags.map{it.copyOf()}
    internal fun snapshot()=state
    internal fun same(other: Observation)=state.same(other.state)&&proofs.size==other.proofs.size&&proofs.indices.all{MessageDigest.isEqual(proofs[it],other.proofs[it])}
    /** Exact namespace delta plus continuous possession of retained head roles. */
    internal fun transition(other:Observation,added:String?=null,removed:String?=null):Boolean {
      val old=state.stamp();val fresh=other.state.stamp()
      if(added!=null&&old.contains(added)||removed!=null&&!old.contains(removed))return false
      val expected=(old+listOfNotNull(added)).filter{it!=removed}.sorted()
      if(fresh!=expected||other.state.total!=state.total+(if(added==null)0 else 1)-(if(removed==null)0 else 1))return false
      fun names(s:FoundationDeepLinkInboxNamespaceV1.Snapshot)=s.stamp().filter{it.substringAfterLast(".v1.").substringAfter('.').substringBefore('.').startsWith("head")}
      val prior=names(state);val next=names(other.state)
      return prior.indices.filter{prior[it]!=removed}.all{i->val j=next.indexOf(prior[i]);j>=0&&MessageDigest.isEqual(proofs[i],other.proofs[j])}
    }
    fun stage()=state.stage()
    override fun toString()="InboxHeadObservation(private-not-current)"
    internal companion object {
      fun verified(owner: FoundationDeepLinkInboxHeadProviderV1): Observation=guard {
        val a=FoundationDeepLinkInboxNamespaceV1.readOnce(owner.app,owner.backend);val x=owner.probe(a)
        try {
          val b=FoundationDeepLinkInboxNamespaceV1.readOnce(owner.app,owner.backend);need(a.same(b));val y=owner.probe(b)
          try {need(x.size==y.size&&x.indices.all{MessageDigest.isEqual(x[it],y[it])});need(b.same(FoundationDeepLinkInboxNamespaceV1.readOnce(owner.app,owner.backend)));Observation(b,y)}finally{y.forEach{it.fill(0)}}
        }finally{x.forEach{it.fill(0)}}
      }
    }
  }
  private fun probe(s:FoundationDeepLinkInboxNamespaceV1.Snapshot):List<ByteArray>{
    val names=s.stamp().filter{it.substring(FoundationDeepLinkInboxNamespaceV1.base(app).length+1).startsWith("head")}
    return names.map{alias->
      val role=alias.substring(FoundationDeepLinkInboxNamespaceV1.base(app).length+1).substringBefore('.')
      val out=ByteArrayOutputStream();out.write("foundation-deeplink-inbox-head-possession-v1".toByteArray(Charsets.US_ASCII));out.write(0)
      for(v in listOf(role,alias)){val b=v.toByteArray(Charsets.US_ASCII);for(shift in intArrayOf(24,16,8,0))out.write((b.size ushr shift)and 255);out.write(b)}
      val mac=Mac.getInstance("HmacSHA256");mac.init(FoundationDeepLinkInboxNamespaceV1.loaded(backend,alias,false));val tag=mac.doFinal(out.toByteArray());need(tag.size==32);tag
    }
  }
  fun observeExisting()=Observation.verified(this)
  internal fun scope(s:Observation):FoundationDeepLinkInboxCodecV1.Scope {
    val n=s.snapshot();need(n.complete!=null&&n.installation!=null)
    return FoundationDeepLinkInboxCodecV1.Scope(app,n.installation!!,"android")
  }
  internal fun openActive(raw:ByteArray,s:Observation)=guard {
    requireLegacyFrame(raw)
    val expected=scope(s);need(s.same(observeExisting()))
    val result=FoundationDeepLinkInboxCryptoV1.openActive(raw,expected,FoundationDeepLinkInboxNamespaceV1.loaded(backend,"${FoundationDeepLinkInboxNamespaceV1.base(app)}.aes.${expected.inboxInstallation}",true))
    need(s.same(observeExisting()));result
  }
  internal fun openPrepared(raw:ByteArray,s:Observation)=guard {
    requireLegacyFrame(raw)
    val expected=scope(s);need(s.same(observeExisting()))
    val result=FoundationDeepLinkInboxPreparedCryptoV1.openPrepared(raw,expected,FoundationDeepLinkInboxNamespaceV1.loaded(backend,"${FoundationDeepLinkInboxNamespaceV1.base(app)}.aes.${expected.inboxInstallation}",true))
    need(s.same(observeExisting()));result
  }
  internal fun storeScope(s:Observation):FoundationDeepLinkInboxStoreCodecV2.Scope {val old=scope(s);return FoundationDeepLinkInboxStoreCodecV2.Scope(old.appId,old.inboxInstallation,old.platform)}
  internal fun openStoreActive(raw:ByteArray,s:Observation):FoundationDeepLinkInboxStoreCryptoV2.CryptoCandidate=guard {
    val expected=storeScope(s);need(s.same(observeExisting()));val r=FoundationDeepLinkInboxStoreCryptoV2.openActive(raw,expected,FoundationDeepLinkInboxNamespaceV1.loaded(backend,"${FoundationDeepLinkInboxNamespaceV1.base(app)}.aes.${expected.inboxInstallation}",true));need(s.same(observeExisting()));r
  }
  internal fun openStorePrepared(raw:ByteArray,s:Observation):FoundationDeepLinkInboxStorePreparedCryptoV2.PreparedCandidate=guard {
    val expected=storeScope(s);need(s.same(observeExisting()));val r=FoundationDeepLinkInboxStorePreparedCryptoV2.openPrepared(raw,expected,FoundationDeepLinkInboxNamespaceV1.loaded(backend,"${FoundationDeepLinkInboxNamespaceV1.base(app)}.aes.${expected.inboxInstallation}",true));need(r.reference().mode!=2);need(s.same(observeExisting()));r
  }
  companion object {
    internal fun isNonLegacyFrame(raw:ByteArray)=raw.size>=5&&raw[0]==70.toByte()&&raw[1]==68.toByte()&&raw[2]==73.toByte()&&raw[3]in byteArrayOf(66,80)&&raw[4]!=1.toByte()
    internal fun requireLegacyFrame(raw:ByteArray){if(isNonLegacyFrame(raw))throw RecoveryRequired()}
    internal fun need(ok:Boolean){if(!ok)throw Blocked()}
    internal inline fun <T> guard(work:()->T):T=try{work()}
      catch(e:Blocked){throw e}catch(e:Unknown){throw e}catch(e:RecoveryRequired){throw e}catch(e:Capacity){throw e}
      catch(e:FoundationDeepLinkInboxKeyProviderV1.DiscoveryLimit){throw e}
      catch(_:FoundationDeepLinkInboxFilesV1.Capacity){throw Capacity()}
      catch(_:FoundationDeepLinkInboxPreparedCryptoV1.Capacity){throw Capacity()}
      catch(_:FoundationDeepLinkInboxStorePreparedCryptoV2.Capacity){throw Capacity()}
      catch(_:FoundationDeepLinkInboxStoreCryptoV2.Capacity){throw Capacity()}
      catch(_:Exception){throw Blocked()}
    fun forNativeContext(context:Context):FoundationDeepLinkInboxHeadProviderV1=guard {
      val app=context.applicationContext.packageName;FoundationDeepLinkInboxCodecV1.app(app)
      FoundationDeepLinkInboxHeadProviderV1(app,FoundationDeepLinkInboxNamespaceV1.AndroidBackend())
    }
    internal fun forNativeTesting(app:String,backend:FoundationDeepLinkInboxKeyProviderV1.Backend):FoundationDeepLinkInboxHeadProviderV1 {
      FoundationDeepLinkInboxCodecV1.app(app);return FoundationDeepLinkInboxHeadProviderV1(app,backend)
    }
  }
}
