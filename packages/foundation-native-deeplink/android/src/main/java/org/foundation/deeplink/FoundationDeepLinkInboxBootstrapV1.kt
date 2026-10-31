package org.foundation.deeplink

import android.content.Context
import java.util.UUID
private typealias BL = FoundationDeepLinkInboxBootstrapFilesV1.Leaf

/** Native-private sole S2b initializer. No React export, URL/ingress/claim,
 * source/Session/Host/current-head authority, ordinary WAL or ready flag. */
internal class FoundationDeepLinkInboxBootstrapV1 private constructor(private val app: String,private val keys: FoundationDeepLinkInboxBootstrapKeysV1,private val files: FoundationDeepLinkInboxBootstrapFilesV1) {
  class Blocked : IllegalStateException("E_INBOX_BOOTSTRAP_BLOCKED")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")
  class BootstrapComplete private constructor(private val scope: FoundationDeepLinkInboxCodecV1.Scope,private val bindingDigest: String) {
    fun initialScope() = scope.copy()
    override fun toString() = "InboxBootstrapComplete(initial-disk-only-not-current)"
    companion object {
      internal fun verified(owner: FoundationDeepLinkInboxBootstrapV1,raw: ByteArray): BootstrapComplete {
        val binding = owner.keys.authenticate(raw)
        val state = owner.keys.observe()
        owner.need(state.complete == binding.rawHash() && state.bound == binding.rawHash())
        owner.files.durableInitial(raw,binding.scope().inboxInstallation,binding.activeFrame()).checkedBytes()
        return BootstrapComplete(binding.scope(),binding.rawHash())
      }
    }
  }
  init { FoundationDeepLinkInboxCodecV1.app(app) }
  private fun need(ok: Boolean) { if (!ok) throw Blocked() }
  private fun lengths(): Pair<Int,Int> { val a=app.toByteArray(Charsets.US_ASCII).size;return Pair(484+2*a,260+a) }
  fun initializeOrResume(): BootstrapComplete = try {
    keys.preflightBeforeBootstrapIO()
    files.locked {
      var state=keys.observe();var inv=files.inventory()
      val bootMaterial=inv.keys.any { it == FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BINDING || it == FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BINDING_TEMP }
      val size=lengths()
      if(state.installation==null){
        need(!bootMaterial&&!files.hasInbox()&&state.total<=FoundationDeepLinkInboxNamespaceV1.FRESH_UNRELATED_LIMIT)
        // All exact initial material fits BEFORE first protected INTENT is created.
        files.preflight(size.first,36+size.second)
        keys.intent(FoundationDeepLinkInboxCodecV1.Scope(app,UUID.randomUUID().toString(),"android"));state=keys.observe()
      }
      val scope=keys.scope(state)
      // No disk root is legal before the protected BOUND stage.
      if(state.bound==null) need(!files.hasInbox())
      val formal=files.read(BL.BINDING);val temporary=files.read(BL.BINDING_TEMP)
      need(formal==null||temporary==null)
      var raw:ByteArray
      if(formal!=null||temporary!=null){
        // Presence of either binding stops all key creation, even before BOUND.
        need(state.aes&&state.auth)
        raw=(formal?:temporary!!).copyOf();keys.authenticate(raw)
        if(temporary!=null){need(state.bound==null&&state.complete==null);files.publishExact(BL.BINDING_TEMP,BL.BINDING,raw)}
      }else{
        need(state.bound==null&&state.complete==null&&!files.hasInbox())
        files.preflight(size.first,36+size.second)
        keys.provisionInitialKeys();raw=keys.createBinding();need(raw.size==size.first)
        files.createExact(BL.BINDING_TEMP,raw);files.publishExact(BL.BINDING_TEMP,BL.BINDING,raw)
      }
      val binding=keys.authenticate(raw);need(binding.scope()==scope)
      // Already completed installs never create a missing root/lock/marker/active.
      state=keys.observe();val completed=state.complete!=null
      if(state.bound==null){files.preflight(0,36+binding.activeFrame().size);keys.appendBound(files.durableBinding(raw))}
      state=keys.observe();need(state.bound==binding.rawHash())
      files.withInbox(create=!completed){
        inv=files.inventory()
        val marker=files.read(BL.MARKER);val active=files.read(BL.ACTIVE);val part=files.read(BL.ACTIVE_TEMP)
        need(active==null||part==null)
        if(completed){need(marker!=null&&active!=null&&part==null)}
        if(marker==null){need(!completed&&active==null&&part==null);files.preflight(0,36+binding.activeFrame().size);files.createExact(BL.MARKER,scope.inboxInstallation.toByteArray(Charsets.US_ASCII))}
        else need(marker.contentEquals(scope.inboxInstallation.toByteArray(Charsets.US_ASCII)))
        val frame=binding.activeFrame()
        if(active!=null){need(active.contentEquals(frame))}
        else if(part!=null){need(!completed&&part.contentEquals(frame));files.publishExact(BL.ACTIVE_TEMP,BL.ACTIVE,frame)}
        else {need(!completed);files.createExact(BL.ACTIVE_TEMP,frame);files.publishExact(BL.ACTIVE_TEMP,BL.ACTIVE,frame)}
        keys.authenticate(raw)
        val proof=files.durableInitial(raw,scope.inboxInstallation,frame)
        if(!completed) keys.appendComplete(proof) else proof.checkedBytes()
        BootstrapComplete.verified(this,raw)
      }
    }
  } catch(e:Capacity){throw e} catch(e:FoundationDeepLinkInboxKeyProviderV1.DiscoveryLimit){throw e} catch(e:Blocked){throw e} catch(_:Exception){throw Blocked()}
  companion object {
    fun forNativeContext(context: Context): FoundationDeepLinkInboxBootstrapV1 = try {
      val actual=context.applicationContext;FoundationDeepLinkInboxCodecV1.app(actual.packageName)
      val discovery=FoundationDeepLinkInboxNamespaceV1.observe(actual.packageName,FoundationDeepLinkInboxNamespaceV1.AndroidBackend())
      check(!discovery.hasHeadEvidence())
      if(discovery.installation==null)check(discovery.total<=FoundationDeepLinkInboxNamespaceV1.FRESH_UNRELATED_LIMIT)
      val io=FoundationDeepLinkInboxBootstrapFilesV1.forNativeContext(actual)
      FoundationDeepLinkInboxBootstrapV1(actual.packageName,FoundationDeepLinkInboxBootstrapKeysV1.forNativeContext(actual,io),io)
    } catch(_:Exception){throw Blocked()}
    internal fun forNativeTesting(app:String,keys:FoundationDeepLinkInboxBootstrapKeysV1.Backend,files:FoundationDeepLinkInboxBootstrapFilesV1.Backend):FoundationDeepLinkInboxBootstrapV1 {
      FoundationDeepLinkInboxCodecV1.app(app);if(files.appId!=app)throw Blocked()
      val io=FoundationDeepLinkInboxBootstrapFilesV1.forNativeTesting(files)
      return FoundationDeepLinkInboxBootstrapV1(app,FoundationDeepLinkInboxBootstrapKeysV1.forNativeTesting(app,keys,io),io)
    }
  }
}
