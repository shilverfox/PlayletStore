package org.foundation.deeplink

import org.json.JSONObject

/** Pure candidate ingress decisions, not OS callback observation or auth.
 * No MAC, IO, key/floor, claim, execution grant, Session/Host or React wiring. */
internal object FoundationDeepLinkIngressReducerV1 {
  private val codec = FoundationDeepLinkInboxCodecV1
  /** Only native adapters may construct these variants. The type is a native
   * precondition, not proof that the adapter/authentication has been implemented.
   * Harnesses construct synthetic evidence explicitly; never from JS booleans. */
  sealed class NativeActivityEvidence private constructor() {
    class NewIntent(
      internal val link: String, internal val captureBootId: String,
      internal val taskId: Long, internal val episodeId: String,
      internal val source: JSONObject
    ) : NativeActivityEvidence()
    /** Adapter must prove actual new cold ingress, not merely null savedState.
     * Existing task/episode evidence still blocks this candidate below. */
    class NewColdIntent(
      internal val link: String, internal val captureBootId: String,
      internal val taskId: Long, internal val episodeId: String,
      internal val source: JSONObject
    ) : NativeActivityEvidence()
    class Recreated(internal val envelope: AdapterAuthenticatedEnvelope) : NativeActivityEvidence()
    class HistoryWithoutEnvelope : NativeActivityEvidence()
    class ExistingEpisodeWithoutEnvelope : NativeActivityEvidence()
    class UnauthenticatedEnvelope : NativeActivityEvidence()
  }
  /** Closed native transport for a FUTURE adapter's authenticated envelope.
   * This factory only validates structure. It does not verify a MAC or mint an
   * envelope; no current production caller or JS registration exists. */
  class AdapterAuthenticatedEnvelope private constructor(
    internal val appId: String, internal val inboxInstallation: String, internal val platform: String,
    internal val deliveryToken: String, internal val ingressSeq: Long,
    internal val episodeId: String, internal val taskId: Long,
    internal val receivedAt: Long, internal val expiresAt: Long
  ) {
    companion object {
      fun fromNativeAdapter(
        appId: String, inboxInstallation: String, platform: String, deliveryToken: String,
        ingressSeq: Long, episodeId: String, taskId: Long,
        receivedAt: Long, expiresAt: Long
      ): AdapterAuthenticatedEnvelope {
        // Codec validation also validates the stricter appId grammar.
        codec.app(appId); codec.uuid(inboxInstallation); codec.uuid(deliveryToken); codec.uuid(episodeId)
        codec.uint(ingressSeq, 1); codec.uint(taskId); codec.uint(receivedAt); codec.uint(expiresAt, 1)
        if (platform != "android" || taskId > Int.MAX_VALUE || expiresAt <= receivedAt || expiresAt - receivedAt > codec.MAX_TTL)
          throw FoundationDeepLinkInboxCodecV1.Rejected("E_INVALID_REQUEST")
        return AdapterAuthenticatedEnvelope(appId, inboxInstallation, platform, deliveryToken, ingressSeq, episodeId, taskId, receivedAt, expiresAt)
      }
    }
    override fun toString() = "AdapterAuthenticatedEnvelope(private)"
  }
  sealed class Decision private constructor() {
    /** A proposal for a future locked store commit, never a durable receipt.
     * Caller must mint native token, recheck CAS/capacity and commit before wake. */
    class CreateInstruction internal constructor(
      val expectedVersion: Long, val ingressSeq: Long,
      val receivedAt: Long, val expiresAt: Long,
      val captureBootId: String, val taskId: Long, val episodeId: String,
      private val link: String, private val capturedSource: JSONObject
    ) : Decision() {
      fun privateLink(): String = link
      fun source(): JSONObject = codec.copy(capturedSource)
      override fun toString() = "CreateInstruction(private;not-persisted)"
    }
    class RestoreReference internal constructor(
      val deliveryToken: String, val ingressSeq: Long, val episodeId: String
    ) : Decision() {
      override fun toString() = "RestoreReference(private;no-consumption-authority)"
    }
    class Blocked internal constructor(val code: Code) : Decision() {
      override fun toString() = "Blocked($code)"
    }
  }
  enum class Code { INVALID, CAPACITY, CLOCK_ROLLBACK, AMBIGUOUS_RECREATION, EXPIRED, TERMINAL, UNKNOWN_ENVELOPE, COUNTER_EXHAUSTED }

  fun decide(
    ledger: JSONObject, scope: FoundationDeepLinkInboxCodecV1.Scope,
    evidence: NativeActivityEvidence, now: Long
  ): Decision = try {
    codec.validate(ledger, scope)
    codec.uint(now)
    val time = codec.uint(ledger.get("timeFloor"))
    if (now < time) Decision.Blocked(Code.CLOCK_ROLLBACK)
    else when (evidence) {
      is NativeActivityEvidence.HistoryWithoutEnvelope,
      is NativeActivityEvidence.ExistingEpisodeWithoutEnvelope,
      is NativeActivityEvidence.UnauthenticatedEnvelope -> Decision.Blocked(Code.AMBIGUOUS_RECREATION)
      is NativeActivityEvidence.Recreated -> recreate(ledger, scope, evidence.envelope, now)
      is NativeActivityEvidence.NewIntent -> create(ledger, scope, evidence.link, evidence.captureBootId, evidence.taskId, evidence.episodeId, evidence.source, now, false)
      is NativeActivityEvidence.NewColdIntent -> create(ledger, scope, evidence.link, evidence.captureBootId, evidence.taskId, evidence.episodeId, evidence.source, now, true)
    }
  } catch (e: FoundationDeepLinkInboxCodecV1.Rejected) {
    Decision.Blocked(if (e.code == "E_CAPACITY") Code.CAPACITY else Code.INVALID)
  } catch (_: Exception) { Decision.Blocked(Code.INVALID) }

  private fun create(
    ledger: JSONObject, scope: FoundationDeepLinkInboxCodecV1.Scope,
    link: String, boot: String, task: Long, episode: String, source: JSONObject,
    now: Long, cold: Boolean
  ): Decision {
    codec.validatePrivateLink(link); codec.id(boot); codec.uint(task); codec.uuid(episode)
    if (task > Int.MAX_VALUE) return Decision.Blocked(Code.INVALID)
    codec.source(source, scope, boot)
    val episodes = ledger.getJSONArray("episodes")
    for (i in 0 until episodes.length()) {
      val old = episodes.getJSONObject(i)
      if (old.getString("episodeId") == episode) return Decision.Blocked(Code.INVALID)
      if (cold && old.getLong("taskId") == task) return Decision.Blocked(Code.AMBIGUOUS_RECREATION)
    }
    val size = codec.validate(ledger, scope)
    if (size.records >= codec.MAX_RECORDS || size.pending >= codec.MAX_PENDING) return Decision.Blocked(Code.CAPACITY)
    val version = codec.uint(ledger.get("version"), 1)
    val seq = codec.uint(ledger.get("nextIngressSeq"), 1)
    if (version == codec.MAX || seq == codec.MAX || now > codec.MAX - codec.MAX_TTL)
      return Decision.Blocked(Code.COUNTER_EXHAUSTED)
    // Final candidate-byte accounting cannot happen until the native token is
    // minted and exact snapshot is encoded. This instruction reserves nothing.
    return Decision.CreateInstruction(version, seq, now, now + codec.MAX_TTL, boot, task, episode, link, codec.copy(source))
  }
  private fun recreate(
    ledger: JSONObject, scope: FoundationDeepLinkInboxCodecV1.Scope,
    envelope: AdapterAuthenticatedEnvelope, now: Long
  ): Decision {
    if (envelope.appId != scope.appId || envelope.inboxInstallation != scope.inboxInstallation || envelope.platform != scope.platform)
      return Decision.Blocked(Code.UNKNOWN_ENVELOPE)
    if (envelope.expiresAt <= now) return Decision.Blocked(Code.EXPIRED)
    val records = ledger.getJSONArray("records")
    var found: JSONObject? = null
    for (i in 0 until records.length()) {
      val row = records.getJSONObject(i)
      if (row.getString("deliveryToken") == envelope.deliveryToken) found = row
    }
    val row = found ?: return Decision.Blocked(Code.UNKNOWN_ENVELOPE)
    if (row.getLong("ingressSeq") != envelope.ingressSeq || row.getString("episodeId") != envelope.episodeId ||
      row.getLong("receivedAt") != envelope.receivedAt || row.getLong("expiresAt") != envelope.expiresAt)
      return Decision.Blocked(Code.UNKNOWN_ENVELOPE)
    val episodes = ledger.getJSONArray("episodes")
    var taskMatches = false
    for (i in 0 until episodes.length()) {
      val episode = episodes.getJSONObject(i)
      if (episode.getString("episodeId") == envelope.episodeId && episode.getLong("taskId") == envelope.taskId) taskMatches = true
    }
    if (!taskMatches) return Decision.Blocked(Code.UNKNOWN_ENVELOPE)
    if (row.getJSONObject("state").getString("kind") != "pending") return Decision.Blocked(Code.TERMINAL)
    return Decision.RestoreReference(row.getString("deliveryToken"), row.getLong("ingressSeq"), row.getString("episodeId"))
  }
}
