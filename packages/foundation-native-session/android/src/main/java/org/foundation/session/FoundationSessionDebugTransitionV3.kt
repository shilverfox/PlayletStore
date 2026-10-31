package org.foundation.session

import org.json.JSONArray
import org.json.JSONObject

/** Replay-only metadata delta; physical cleanup remains the native Debug owner’s responsibility. */
internal object FoundationSessionDebugTransitionV3 {
  private fun same(a: Any?, b: Any?) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  private fun rows(head: JSONObject) =
      listOf("live", "legacy").flatMap { key ->
        val a = head.getJSONArray(key)
        (0 until a.length()).map { a.getJSONObject(it) }
      }

  private fun identity(state: JSONObject, head: JSONObject): JSONObject {
    val f = state.getJSONObject("fence")
    return JSONObject()
        .put("installation", head.get("installation"))
        .put("appId", head.get("appId"))
        .put("environment", f.get("environment"))
        .put("accountId", state.get("accountId"))
        .put("generation", f.get("generation"))
  }

  fun apply(value: JSONObject, phase: String, admittedAt: Long) {
    check(phase in setOf("begin", "fail", "commit")) { "E_INVALID_REQUEST" }
    check(admittedAt >= 0) { "E_NATIVE_DEBUG_CLOCK" }
    val head = value.getJSONObject("debugHead")
    val before = FoundationDebugIdentityRegistry.canonical(head)
    val refs = head.getJSONObject("references")
    val records = rows(head)
    fun pruneStub(e: JSONObject?) {
      if (e == null) return
      for (row in records) if (row.getString("status") == "completed" &&
          same(row.get("identity"), e.get("sourceIdentity"))) {
        val sessions = row.getJSONObject("payload").getJSONArray("sessions")
        val keep = JSONArray()
        for (i in 0 until sessions.length()) {
          val s = sessions.getJSONObject(i)
          val matches =
              listOf("debugSessionId", "moduleId", "namespace").all { same(s.get(it), e.get(it)) }
          if (!matches) keep.put(s)
          else
              check(
                  s.getJSONArray("stages").length() == 0 &&
                      s.getJSONArray("repairs").length() == 0 &&
                      s.isNull("handoff")) {
                    "E_CLEANUP_REQUIRED"
                  }
        }
        row.getJSONObject("payload").put("sessions", keep)
      }
    }
    val old = refs.optJSONObject("handoffEscrow")
    if (phase == "commit") {
      val current = identity(value.getJSONObject("state"), head)
      if (old != null &&
          (admittedAt == 0L ||
              old.isNull("eligibleIdentity") ||
              !same(old.get("eligibleIdentity"), current) ||
              old.getLong("expiresAt") <= admittedAt)) {
        refs.put("handoffEscrow", JSONObject.NULL)
        pruneStub(old)
      }
    } else {
      refs.put("handoffEscrow", JSONObject.NULL)
      pruneStub(old)
      val pending = value.getJSONObject("pending")
      val previous = identity(pending.getJSONObject("cleanupPrevious"), head)
      val eligible = phase == "begin" && admittedAt > 0 && pending.getString("intent") == "restore"
      for (row in records) {
        val sessions = row.getJSONObject("payload").getJSONArray("sessions")
        for (i in 0 until sessions.length()) {
          val s = sessions.getJSONObject(i)
          val handoff = s.optJSONObject("handoff") ?: continue
          if (eligible &&
              same(row.get("identity"), previous) &&
              handoff.getLong("expiresAt") > admittedAt) {
            check(refs.isNull("handoffEscrow")) { "E_DEBUG_OWNER" }
            val escrow =
                JSONObject()
                    .put("sourceIdentity", JSONObject(previous.toString()))
                    .put(
                        "targetGeneration",
                        value.getJSONObject("state").getJSONObject("fence").get("generation"))
                    .put("restoreTicket", pending.get("ticket"))
                    .put("eligibleIdentity", JSONObject.NULL)
            for (key in listOf("debugSessionId", "moduleId", "namespace")) escrow.put(
                key, s.get(key))
            for (key in listOf("link", "digest", "expiresAt")) escrow.put(key, handoff.get(key))
            refs.put("handoffEscrow", escrow)
          }
          s.put("handoff", JSONObject.NULL)
        }
      }
    }
    if (before != FoundationDebugIdentityRegistry.canonical(head)) {
      val revision = head.getLong("revision")
      check(revision < 9007199254740991L) { "E_IDENTITY_METADATA_CAPACITY" }
      head.put("revision", revision + 1)
    }
  }
}
