package org.foundation.deeplink

import android.content.Context

/** Only genesis writer. Existing bootstrap+Inbox locks and exact durable empty
 * disk are mandatory. Never calls S2 init, creates paths, reseeds ready+no-head,
 * exposes key handles or authorizes ordinary Store/ingress/Host work. */
internal class FoundationDeepLinkInboxHeadBootstrapV1 private constructor(
  private val app:String,private val backend:FoundationDeepLinkInboxHeadWriterV1.Backend,
  private val files:FoundationDeepLinkInboxBootstrapFilesV1,
  private val provider:FoundationDeepLinkInboxHeadProviderV1,
  private val initial:FoundationDeepLinkInboxKeyProviderV1
){
  class SeedObservation private constructor(){override fun toString()="InboxHeadSeed(initial-only-not-authority)"
    internal companion object {
      fun verified(owner:FoundationDeepLinkInboxHeadBootstrapV1):SeedObservation=FoundationDeepLinkInboxHeadProviderV1.guard {
        val pre=owner.provider.observeExisting();FoundationDeepLinkInboxHeadProviderV1.need(pre.snapshot().complete!=null)
        // Existing-only mode cannot create even the coordinator's sibling/lock.
        owner.files.lockedExisting{
          owner.files.withInbox(false){
            var s=owner.provider.observeExisting()
            FoundationDeepLinkInboxHeadProviderV1.need(pre.same(s))
            val raw=owner.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BINDING)?:throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
            val scope=owner.provider.scope(s);val binding=FoundationDeepLinkInboxBootstrapCodecV1.decode(raw,scope)
            fun disk(){
              val n=owner.provider.observeExisting();FoundationDeepLinkInboxHeadProviderV1.need(n.snapshot().bound==binding.rawHash()&&n.snapshot().complete==binding.rawHash())
              owner.initial.openBoundInitial(raw)
              val active=owner.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)
              FoundationDeepLinkInboxHeadProviderV1.need(active!=null&&active.contentEquals(binding.activeFrame()))
              owner.files.durableInitial(raw,scope.inboxInstallation,binding.activeFrame()).checkedBytes()
            }
            disk();val digest=FoundationDeepLinkInboxBootstrapCodecV1.hash(binding.activeFrame())
            val genesis=FoundationDeepLinkInboxNamespaceV1.Head(1,digest,scope.inboxInstallation)
            fun exact(n:FoundationDeepLinkInboxHeadProviderV1.Observation){
              val x=n.snapshot();FoundationDeepLinkInboxHeadProviderV1.need((x.headIntent==null||x.headIntent==digest)&&(x.headReady==null||x.headReady==digest)&&x.heads().all{it==genesis})
            }
            fun append(alias:String){
              exact(s);if(s.snapshot().total>=4096)throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
              disk();FoundationDeepLinkInboxHeadProviderV1.need(s.same(owner.provider.observeExisting()))
              try{owner.backend.createHeadKey(alias)}catch(_:Exception){throw FoundationDeepLinkInboxHeadProviderV1.Unknown()}
              val after=owner.provider.observeExisting();FoundationDeepLinkInboxHeadProviderV1.need(s.transition(after,added=alias));s=after;exact(s)
            }
            exact(s)
            // Reserve the entire future two-head peak, not merely today's Add.
            if(s.snapshot().headReady==null){val needed=9-s.snapshot().stamp().size
              if(s.snapshot().total>4096-needed)throw FoundationDeepLinkInboxHeadProviderV1.Capacity()}
            val b=FoundationDeepLinkInboxNamespaceV1.base(owner.app)
            if(s.snapshot().headIntent==null)append("$b.head-intent.${scope.inboxInstallation}.$digest")
            if(s.snapshot().heads().isEmpty())append(FoundationDeepLinkInboxNamespaceV1.headAlias(owner.app,scope.inboxInstallation,genesis))
            if(s.snapshot().headReady==null)append("$b.head-ready.$digest")
            disk();s=owner.provider.observeExisting();exact(s)
            FoundationDeepLinkInboxHeadProviderV1.need(s.stage()==FoundationDeepLinkInboxNamespaceV1.Stage.READY_SINGLE&&s.snapshot().heads()==listOf(genesis))
            SeedObservation()
          }
        }
      }
    }
  }
  fun seedInitialOrResume()=SeedObservation.verified(this)
  companion object {
    fun forNativeContext(context:Context):FoundationDeepLinkInboxHeadBootstrapV1=FoundationDeepLinkInboxHeadProviderV1.guard {
      val actual=context.applicationContext;val app=actual.packageName;FoundationDeepLinkInboxCodecV1.app(app)
      val keys=FoundationDeepLinkInboxHeadWriterV1.AndroidBackend(actual);val p=FoundationDeepLinkInboxHeadProviderV1.forNativeContext(actual)
      FoundationDeepLinkInboxHeadProviderV1.need(p.observeExisting().snapshot().complete!=null)
      FoundationDeepLinkInboxHeadBootstrapV1(app,keys,FoundationDeepLinkInboxBootstrapFilesV1.forNativeContext(actual),p,FoundationDeepLinkInboxKeyProviderV1.forNativeContext(actual))
    }
    internal fun forNativeTesting(app:String,keys:FoundationDeepLinkInboxHeadWriterV1.Backend,files:FoundationDeepLinkInboxBootstrapFilesV1.Backend):FoundationDeepLinkInboxHeadBootstrapV1 {
      FoundationDeepLinkInboxHeadProviderV1.need(files.appId==app)
      return FoundationDeepLinkInboxHeadBootstrapV1(app,keys,FoundationDeepLinkInboxBootstrapFilesV1.forNativeTesting(files),FoundationDeepLinkInboxHeadProviderV1.forNativeTesting(app,keys),FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,keys))
    }
  }
}
