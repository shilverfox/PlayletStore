package org.foundation.deeplink

import android.content.Context
import org.json.JSONObject

/** Ordinary existing-only read. Returned snapshot was current while locked;
 * it is not an ingress/claim/Session/Host/Store authority or readiness flag. */
internal class FoundationDeepLinkInboxExistingLoaderV1 private constructor(
  private val provider:FoundationDeepLinkInboxHeadProviderV1,
  private val filesFactory:(FoundationDeepLinkInboxCodecV1.Scope)->FoundationDeepLinkInboxFilesV1
){
  class ExistingCurrentObservation private constructor(clear:ByteArray,private val scope:FoundationDeepLinkInboxCodecV1.Scope,val version:Long,val frameHash:String){
    private val captured=clear.copyOf()
    fun canonicalBytes()=captured.copyOf()
    fun ledger():JSONObject=FoundationDeepLinkInboxCodecV1.decode(captured.copyOf(),scope)
    override fun toString()="InboxExistingCurrentObservation(at-read-only-not-authority)"
    internal companion object{
      fun verified(owner:FoundationDeepLinkInboxExistingLoaderV1):ExistingCurrentObservation=FoundationDeepLinkInboxHeadProviderV1.guard {
        val initial=owner.provider.observeExisting();owner.single(initial)
        val scope=owner.provider.scope(initial)
        var outcome:Result<ExistingCurrentObservation>?=null
        owner.filesFactory(scope).withExistingLease{lease->
          try {
          val state=owner.provider.observeExisting();FoundationDeepLinkInboxHeadProviderV1.need(initial.same(state));val head=owner.single(state)
          lease.checkpoint();lease.inventory()
          for(slot in listOf(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE,FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP,FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP))if(lease.read(slot)!=null)throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
          val raw=lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)?.bytes()?:throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
          val first=owner.provider.openActive(raw,state);val second=owner.provider.openActive(raw,state)
          FoundationDeepLinkInboxHeadProviderV1.need(first.frameHash()==head.digest&&first.ledger().getLong("version")==head.version&&first.canonicalBytes().contentEquals(second.canonicalBytes()))
          FoundationDeepLinkInboxHeadProviderV1.need(state.same(owner.provider.observeExisting()))
          val end=lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)?.bytes()
          FoundationDeepLinkInboxHeadProviderV1.need(end!=null&&end.contentEquals(raw));lease.checkpoint()
          val clear=first.canonicalBytes();try{outcome=Result.success(ExistingCurrentObservation(clear,scope.copy(),head.version,head.digest))}finally{clear.fill(0)}
          }catch(e:Exception){outcome=Result.failure(e)}
        }
        val result=outcome?:throw FoundationDeepLinkInboxHeadProviderV1.Blocked();result.getOrThrow()
      }
    }
  }
  private fun single(s:FoundationDeepLinkInboxHeadProviderV1.Observation):FoundationDeepLinkInboxNamespaceV1.Head{
    if(s.stage()!=FoundationDeepLinkInboxNamespaceV1.Stage.READY_SINGLE)throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
    return s.snapshot().heads().single()
  }
  fun loadExisting()=ExistingCurrentObservation.verified(this)
  companion object {
    fun forNativeContext(context:Context):FoundationDeepLinkInboxExistingLoaderV1=FoundationDeepLinkInboxHeadProviderV1.guard {
      val actual=context.applicationContext;val p=FoundationDeepLinkInboxHeadProviderV1.forNativeContext(actual)
      FoundationDeepLinkInboxExistingLoaderV1(p){s->FoundationDeepLinkInboxFilesV1.forExistingNativeContext(actual,s)}
    }
    internal fun forNativeTesting(app:String,keys:FoundationDeepLinkInboxKeyProviderV1.Backend,files:FoundationDeepLinkInboxFilesV1.Backend):FoundationDeepLinkInboxExistingLoaderV1 {
      FoundationDeepLinkInboxHeadProviderV1.need(files.appId==app)
      return FoundationDeepLinkInboxExistingLoaderV1(FoundationDeepLinkInboxHeadProviderV1.forNativeTesting(app,keys)){s->FoundationDeepLinkInboxFilesV1.forNativeTesting(s,files)}
    }
  }
}
