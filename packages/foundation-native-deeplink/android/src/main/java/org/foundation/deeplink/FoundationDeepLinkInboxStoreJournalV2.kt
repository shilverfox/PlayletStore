package org.foundation.deeplink

import android.content.Context
import org.json.JSONObject

/**
 * Existing-material complete V2 ingress Journal. No Session/Current or parent authority. Mode2 is
 * forbidden until a concrete Session owner is integrated.
 */
internal class FoundationDeepLinkInboxStoreJournalV2
private constructor(private val writer: FoundationDeepLinkInboxHeadWriterV1) {
  class Observation
  private constructor(
      val status: String,
      val version: Long,
      val frameHash: String,
      private val scope: FoundationDeepLinkInboxStoreCodecV2.Scope,
      clear: ByteArray
  ) {
    private val captured = clear.copyOf()

    fun canonicalBytes() = captured.copyOf()

    fun ledger() = FoundationDeepLinkInboxStoreCodecV2.decodeProjection(captured.copyOf(), scope)

    override fun toString() =
        "StoreJournalObservation(at-physically-closed-operation-not-authority)"

    internal companion object {
      fun execute(
          owner: FoundationDeepLinkInboxStoreJournalV2,
          candidate: JSONObject?,
          migrate: Boolean
      ): Observation {
        val s =
            if (migrate) owner.writer.migrateStoreJournal()
            else if (candidate == null) owner.writer.recoverStoreJournal()
            else owner.writer.commitStoreJournal(candidate)
        val clear = s.canonicalBytes()
        return try {
          Observation(s.status, s.version, s.frameHash, s.scope.copy(), clear)
        } finally {
          clear.fill(0)
        }
      }
    }
  }

  fun migrateExisting() = Observation.execute(this, null, true)

  fun recoverExisting() = Observation.execute(this, null, false)

  fun commitSuccessor(candidate: JSONObject) = Observation.execute(this, candidate, false)

  companion object {
    fun forNativeContext(context: Context) =
        FoundationDeepLinkInboxStoreJournalV2(
            FoundationDeepLinkInboxHeadWriterV1.forJournalNativeContext(context))

    internal fun forNativeTesting(
        app: String,
        keys: FoundationDeepLinkInboxHeadWriterV1.Backend,
        files: FoundationDeepLinkInboxFilesV1.Backend,
        bootstrap: FoundationDeepLinkInboxBootstrapFilesV1.Backend
    ) =
        FoundationDeepLinkInboxStoreJournalV2(
            FoundationDeepLinkInboxHeadWriterV1.forStoreNativeTesting(app, keys, files, bootstrap))
  }
}
