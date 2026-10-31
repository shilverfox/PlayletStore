package org.foundation.deeplink

import android.content.Context
import org.json.JSONObject

/** Native-private existing journal persistence, never ingress/claim/Session or
 * Host authority. Caller ledger is an untrusted request, not a protected tuple.
 * This factory never initializes keys/files; each operation owns exactly one
 * real private writer lease through final physical close. */
internal class FoundationDeepLinkInboxJournalV1 private constructor(private val writer:FoundationDeepLinkInboxHeadWriterV1){
  class Observation private constructor(val status:String,val version:Long,val frameHash:String,private val scope:FoundationDeepLinkInboxCodecV1.Scope,clear:ByteArray){
    private val captured=clear.copyOf()
    fun canonicalBytes()=captured.copyOf()
    fun ledger()=FoundationDeepLinkInboxCodecV1.decode(captured.copyOf(),scope)
    override fun toString()="InboxJournalObservation(at-operation-not-authority)"
    internal companion object{
      fun execute(owner:FoundationDeepLinkInboxJournalV1,candidate:JSONObject?):Observation {
        // No factory accepts a caller-provided tuple/result to mint a receipt.
        val s=if(candidate==null)owner.writer.recoverJournal()else owner.writer.commitJournal(candidate)
        val clear=s.canonicalBytes()
        return try{Observation(s.status,s.version,s.frameHash,s.scope.copy(),clear)}finally{clear.fill(0)}
      }
    }
  }
  fun commitSuccessor(candidateLedger:JSONObject)=Observation.execute(this,candidateLedger)
  fun recoverExisting()=Observation.execute(this,null)
  companion object{
    fun forNativeContext(context:Context)=FoundationDeepLinkInboxHeadProviderV1.guard {FoundationDeepLinkInboxJournalV1(FoundationDeepLinkInboxHeadWriterV1.forJournalNativeContext(context))}
    internal fun forNativeTesting(app:String,keys:FoundationDeepLinkInboxHeadWriterV1.Backend,files:FoundationDeepLinkInboxFilesV1.Backend)=FoundationDeepLinkInboxJournalV1(FoundationDeepLinkInboxHeadWriterV1.forJournalNativeTesting(app,keys,files))
  }
}
