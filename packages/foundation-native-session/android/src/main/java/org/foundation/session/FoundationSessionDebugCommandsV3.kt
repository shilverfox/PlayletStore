package org.foundation.session

import org.json.JSONArray
import org.json.JSONObject

/**
 * Deterministic Debug deltas. The enclosing reducer owns exact native scope, coverage and revision;
 * Session replays these against its authenticated source.
 */
internal object FoundationSessionDebugCommandsV3 {
  private fun need(ok: Boolean, code: String = "E_DEBUG_OWNER") {
    if (!ok) throw FoundationSessionLifecyclePolicyV3.Rejected(code)
  }

  private fun exact(v: JSONObject, names: Set<String>) =
      need(v.keys().asSequence().toSet() == names, "E_INVALID_REQUEST")

  private fun copy(v: JSONObject) = JSONObject(v.toString())

  private fun same(a: Any?, b: Any?) =
      FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

  private fun rows(h: JSONObject) =
      listOf("live", "legacy").flatMap { k ->
        val a = h.getJSONArray(k)
        (0 until a.length()).map { a.getJSONObject(it) }
      }

  private fun sessions(row: JSONObject): List<JSONObject> {
    val a = row.getJSONObject("payload").getJSONArray("sessions")
    return (0 until a.length()).map { a.getJSONObject(it) }
  }

  private fun string(v: JSONObject, k: String): String {
    val s = v.getString(k)
    need(
        s.isNotEmpty() && s.length <= 256 && s.none { it.code < 32 || it.code == 127 },
        "E_INVALID_REQUEST")
    return s
  }

  private fun owner(v: JSONObject): JSONObject {
    val o = v.getJSONObject("owner")
    exact(o, setOf("moduleId", "sessionId"))
    string(o, "moduleId")
    string(o, "sessionId")
    return o
  }

  /** Candidate may only bind escrow metadata; it never creates a producer row. */
  fun admit(head: JSONObject, context: JSONObject) {
    val refs = head.getJSONObject("references")
    val e = refs.optJSONObject("handoffEscrow") ?: return
    val id = context.getJSONObject("identity")
    val source = e.getJSONObject("sourceIdentity")
    val now = context.optLong("admittedAt", 0)
    val valid =
        now > 0 &&
            e.getLong("expiresAt") > now &&
            e.getString("restoreTicket") == context.getString("ticket") &&
            e.getLong("targetGeneration") == id.getLong("generation") &&
            listOf("installation", "appId", "environment", "accountId").all {
              same(source.get(it), id.get(it))
            }
    if (valid) e.put("eligibleIdentity", copy(id))
    else {
      refs.put("handoffEscrow", JSONObject.NULL)
      pruneSource(head, e)
    }
  }

  private fun matches(session: JSONObject, escrow: JSONObject) =
      listOf("debugSessionId", "moduleId", "namespace").all {
        same(session.get(it), escrow.get(it))
      }

  private fun metadataOnly(session: JSONObject) =
      session.getJSONArray("stages").length() == 0 &&
          session.getJSONArray("repairs").length() == 0 &&
          session.isNull("handoff")

  private fun pruneSource(head: JSONObject, escrow: JSONObject) {
    for (source in rows(head)) if (source.getString("status") == "completed" &&
        same(source.get("identity"), escrow.get("sourceIdentity"))) {
      val keep = JSONArray()
      for (session in sessions(source)) if (!matches(session, escrow)) keep.put(session)
      else need(metadataOnly(session), "E_CLEANUP_REQUIRED")
      source.getJSONObject("payload").put("sessions", keep)
    }
  }

  fun canFinish(head: JSONObject, row: JSONObject): Boolean {
    val sessions = sessions(row)
    if (sessions.isEmpty()) return true
    val escrow = head.getJSONObject("references").optJSONObject("handoffEscrow") ?: return false
    return sessions.size == 1 &&
        same(escrow.get("sourceIdentity"), row.get("identity")) &&
        matches(sessions.single(), escrow) &&
        metadataOnly(sessions.single())
  }

  fun apply(head: JSONObject, command: JSONObject, context: JSONObject, row: JSONObject) {
    need(head.getString("domain") == "debug", "E_INVALID_REQUEST")
    val scope = context.getString("kind")
    val operation = command.getString("kind")
    val realm = context.getJSONObject("fence").getString("realmId")
    need(context.has("admittedAt"), "E_NATIVE_DEBUG_CLOCK")
    val now = context.getLong("admittedAt")
    need(now > 0, "E_NATIVE_DEBUG_CLOCK")
    val identity = context.getJSONObject("identity")
    val records = rows(head)
    val keys = setOf("kind", "debugSessionId", "moduleId", "namespace")
    fun registered(): JSONObject {
      need(scope == "current" && row.getString("status") == "prepared", "E_RESOURCE_NOT_CURRENT")
      val session =
          sessions(row).singleOrNull {
            it.getString("debugSessionId") == command.getString("debugSessionId")
          } ?: throw FoundationSessionLifecyclePolicyV3.Rejected("E_DEBUG_OWNER")
      need(
          FoundationDebugIdentityRegistry.namespace(session) == command.getString("namespace") &&
              session.getString("moduleId") == command.getString("moduleId") &&
              session.getString("creatorRealmId") == realm)
      return session
    }
    fun register(input: JSONObject): JSONObject {
      need(scope == "current" && row.getString("status") == "prepared", "E_RESOURCE_NOT_CURRENT")
      val ns = FoundationDebugIdentityRegistry.namespace(input)
      val o = owner(input)
      val old =
          sessions(row).find { it.getString("debugSessionId") == input.getString("debugSessionId") }
      if (old != null) {
        need(
            FoundationDebugIdentityRegistry.namespace(old) == ns &&
                same(old.getJSONObject("owner"), o) &&
                old.getString("creatorRealmId") == realm)
        return old
      }
      need(
          records.none { r ->
            sessions(r).any { s ->
              FoundationDebugIdentityRegistry.namespace(s).lowercase(java.util.Locale.ROOT) ==
                  ns.lowercase(java.util.Locale.ROOT) ||
                  (r.getString("status") != "completed" &&
                      !same(r.getJSONObject("identity"), identity) &&
                      same(s.getJSONObject("owner"), o))
            }
          })
      val a = row.getJSONObject("payload").getJSONArray("sessions")
      need(a.length() < 64, "E_DEBUG_CAPACITY")
      val s =
          JSONObject()
              .put("debugSessionId", input.getString("debugSessionId"))
              .put("moduleId", input.getString("moduleId"))
              .put("namespace", ns)
              .put("owner", copy(o))
              .put("creatorRealmId", realm)
              .put("executionRealmId", JSONObject.NULL)
              .put("stages", JSONArray())
              .put("repairs", JSONArray())
              .put("handoff", JSONObject.NULL)
      a.put(s)
      return s
    }
    when (operation) {
      "debug-session" -> {
        exact(command, keys + "owner")
        register(command)
      }
      "debug-stage" -> {
        exact(command, keys + "stage")
        val s = registered()
        val path = command.getString("stage")
        need(
            path.length <= 256 &&
                path.matches(Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*")),
            "E_INVALID_REQUEST")
        val a = s.getJSONArray("stages")
        if ((0 until a.length()).none { a.getString(it) == path }) {
          need(
              records.none { r ->
                sessions(r).any { o ->
                  val x = o.getJSONArray("stages")
                  (0 until x.length()).any { x.getString(it) == path }
                }
              })
          need(a.length() < 256, "E_DEBUG_CAPACITY")
          a.put(path)
        }
      }
      "debug-repair" -> {
        exact(command, keys + setOf("journal", "stage", "target", "quarantine"))
        val s = registered()
        val item = JSONObject()
        for (k in listOf("journal", "stage", "target", "quarantine")) item.put(k, command.get(k))
        FoundationDebugIdentityRegistry.repair(item, s)
        val a = s.getJSONArray("repairs")
        val existing =
            (0 until a.length())
                .map { a.getJSONObject(it) }
                .find { it.getString("journal") == item.getString("journal") }
        if (existing != null) need(same(existing, item))
        else {
          need(
              records.none { r ->
                sessions(r).any { o ->
                  val x = o.getJSONArray("repairs")
                  (0 until x.length()).any {
                    x.getJSONObject(it).getString("journal") == item.getString("journal")
                  }
                }
              })
          need(a.length() < 256, "E_DEBUG_CAPACITY")
          a.put(item)
        }
      }
      "debug-executing" -> {
        exact(command, keys)
        val s = registered()
        need(
            records.none { r ->
              sessions(r).any {
                it !== s &&
                    !it.isNull("executionRealmId") &&
                    it.getString("executionRealmId") == realm
              }
            },
            "E_RESTART_REQUIRED")
        need(
            s.isNull("executionRealmId") || s.getString("executionRealmId") == realm,
            "E_RESTART_REQUIRED")
        s.put("executionRealmId", realm)
      }
      "debug-handoff" -> {
        exact(command, keys + setOf("owner", "link", "digest", "expiresAt"))
        val s = register(command)
        val h = JSONObject()
        for (k in listOf("link", "digest", "expiresAt")) h.put(k, command.get(k))
        val link = h.getString("link")
        need(
            link.length in 1..16384 &&
                link.startsWith("foundation-debug://session?url=") &&
                link.none { it.code < 32 || it.code == 127 },
            "E_INVALID_REQUEST")
        val digest =
            java.security.MessageDigest.getInstance("SHA-256")
                .digest(link.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it) }
        need(h.getString("digest") == digest && h.getLong("expiresAt") > now, "E_INVALID_REQUEST")
        need(records.none { r -> sessions(r).any { it !== s && !it.isNull("handoff") } })
        need(s.isNull("handoff") || same(s.getJSONObject("handoff"), h))
        s.put("handoff", h)
      }
      "debug-clear-handoff" -> {
        exact(command, keys + setOf("owner", "digest"))
        val s = registered()
        need(same(owner(command), s.getJSONObject("owner")))
        need(command.getString("digest").matches(Regex("[a-f0-9]{64}")), "E_INVALID_REQUEST")
        if (!s.isNull("handoff")) {
          need(s.getJSONObject("handoff").getString("digest") == command.getString("digest"))
          s.put("handoff", JSONObject.NULL)
        }
      }
      "debug-consume-handoff" -> {
        exact(command, setOf("kind", "owner"))
        need(scope == "current", "E_RESOURCE_NOT_CURRENT")
        owner(command)
        val refs = head.getJSONObject("references")
        val e = refs.optJSONObject("handoffEscrow")
        if (e != null) {
          if (e.isNull("eligibleIdentity") ||
              !same(e.getJSONObject("eligibleIdentity"), identity) ||
              e.getLong("expiresAt") <= now) {
            refs.put("handoffEscrow", JSONObject.NULL)
            pruneSource(head, e)
          } else {
            val source =
                records.singleOrNull { same(it.get("identity"), e.get("sourceIdentity")) }
                    ?: throw FoundationSessionLifecyclePolicyV3.Rejected("E_DEBUG_OWNER")
            need(
                source.getString("status") == "completed" && canFinish(head, source),
                "E_CLEANUP_REQUIRED")
            val input = copy(command)
            for (k in listOf("debugSessionId", "moduleId", "namespace")) input.put(k, e.get(k))
            // Remove the source stub in the same authenticated WAL delta before registration.
            pruneSource(head, e)
            register(input)
            refs.put("handoffEscrow", JSONObject.NULL)
          }
        }
      }
      "debug-clear-retired" -> {
        exact(command, setOf("kind", "expectedRevision"))
        need(scope == "cleanup" && row.getString("status") == "retiring", "E_CLEANUP_REQUIRED")
        val expected = command.get("expectedRevision")
        need(expected is Number, "E_INVALID_REQUEST")
        val exactRevision =
            try {
              java.math.BigDecimal(expected.toString()).longValueExact()
            } catch (_: Exception) {
              throw FoundationSessionLifecyclePolicyV3.Rejected("E_INVALID_REQUEST")
            }
        need(exactRevision == head.getLong("revision"), "E_CANDIDATE_MISMATCH")
        need(
            sessions(row).none {
              !it.isNull("executionRealmId") && it.getString("executionRealmId") == realm
            },
            "E_RESTART_REQUIRED")
        val escrow = head.getJSONObject("references").optJSONObject("handoffEscrow")
        val keep = JSONArray()
        if (escrow != null && same(escrow.getJSONObject("sourceIdentity"), identity)) {
          val stub =
              sessions(row).singleOrNull { matches(it, escrow) }
                  ?: throw FoundationSessionLifecyclePolicyV3.Rejected("E_DEBUG_OWNER")
          stub
              .put("stages", JSONArray())
              .put("repairs", JSONArray())
              .put("handoff", JSONObject.NULL)
          keep.put(stub)
        }
        row.getJSONObject("payload").put("sessions", keep)
      }
      else -> throw FoundationSessionLifecyclePolicyV3.Rejected("E_INVALID_REQUEST")
    }
  }
}
