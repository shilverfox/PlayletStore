package org.foundation.session

import org.foundation.http.*

import org.json.JSONObject
import org.json.JSONArray
import java.security.MessageDigest

class DebugIdentityException(val code: String) : IllegalStateException(code)

/**
 * Durable metadata policy only. The caller holds the existing Boot→Session OS gate and seals the
 * complete registry before acknowledging a producer.
 */
internal object FoundationDebugIdentityRegistry {
  const val MAX_RECORDS = 256

  private fun currentFields(method: String): Set<String> =
      setOf("protocolVersion", "identity") +
          when (method) {
            "prepare" -> setOf("fence")
            "register" -> setOf("fence", "debugSessionId", "moduleId", "namespace", "owner")
            "stage" -> setOf("fence", "debugSessionId", "moduleId", "namespace", "stage")
            "repair" ->
                setOf(
                    "fence",
                    "debugSessionId",
                    "moduleId",
                    "namespace",
                    "journal",
                    "stage",
                    "target",
                    "quarantine")
            "executing" -> setOf("fence", "debugSessionId", "moduleId", "namespace")
            "handoff" ->
                setOf(
                    "fence",
                    "debugSessionId",
                    "moduleId",
                    "namespace",
                    "owner",
                    "link",
                    "digest",
                    "expiresAt")
            "consume" -> setOf("fence", "owner")
            "clear" -> setOf("fence", "debugSessionId", "moduleId", "namespace", "owner", "digest")
            "begin",
            "complete" -> emptySet()
            else -> throw DebugIdentityException("E_INVALID_REQUEST")
          }

  fun request(method: String, raw: JSONObject): JSONObject {
    check(raw.keys().asSequence().toSet() == currentFields(method))
    check(raw.get("protocolVersion") is Number && raw.getDouble("protocolVersion") == 2.0)
    identity(raw.getJSONObject("identity"))
    if (raw.has("fence")) FoundationNetworkFenceGuard.fence(map(raw.getJSONObject("fence")))
    return raw
  }

  private fun check(value: Boolean, code: String = "E_INVALID_REQUEST") {
    if (!value) throw DebugIdentityException(code)
  }

  private fun keys(v: JSONObject, vararg names: String) {
    check(v.keys().asSequence().toSet() == names.toSet())
  }

  private fun id(v: Any?): String {
    check(
        v is String &&
            v.isNotEmpty() &&
            v.length <= 256 &&
            v.none { it.code < 32 || it.code == 127 })
    return v as String
  }

  private fun integer(v: Any?): Long {
    check(
        v is Number &&
            v.toDouble().isFinite() &&
            v.toDouble() % 1.0 == 0.0 &&
            v.toDouble() in 0.0..9007199254740991.0)
    return (v as Number).toLong()
  }

  fun map(v: JSONObject): Map<String, Any?> =
      v.keys().asSequence().associateWith { k ->
        when (val x = v.get(k)) {
          JSONObject.NULL -> null
          is JSONObject -> map(x)
          else -> x
        }
      }

  fun identity(v: JSONObject): JSONObject {
    FoundationNetworkFenceGuard.identity(map(v))
    return JSONObject(v.toString())
  }

  fun key(v: JSONObject) = FoundationNetworkFenceGuard.key(map(identity(v)))

  fun same(a: JSONObject, b: JSONObject) = key(a) == key(b)

  fun matchesPublic(target: JSONObject, state: JSONObject, binary: String) =
      FoundationNetworkFenceGuard.matchesPublic(
          FoundationNetworkFenceGuard.identity(map(target)), map(state), binary)

  fun canonical(v: Any?): String =
      when (v) {
        null,
        JSONObject.NULL -> "null"
        is JSONObject ->
            v.keys().asSequence().sorted().joinToString(",", "{", "}") {
              JSONObject.quote(it) + ":" + canonical(v.get(it))
            }
        is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { canonical(v.get(it)) }
        else -> JSONArray().put(v).toString().let { it.substring(1, it.length - 1) }
      }

  fun digest(v: Any?) =
      MessageDigest.getInstance("SHA-256")
          .digest(canonical(v).toByteArray(Charsets.UTF_8))
          .joinToString("") { "%02x".format(it) }

  fun newRegistry() =
      JSONObject()
          .put("schemaVersion", 2)
          .put("records", JSONArray())
          .put("handoffEscrow", JSONObject.NULL)

  private fun array(v: JSONObject, k: String, max: Int): JSONArray {
    val a = v.getJSONArray(k)
    check(a.length() <= max, "E_DEBUG_CAPACITY")
    return a
  }

  private fun objects(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it) }

  fun records(r: JSONObject) = objects(r.getJSONArray("records"))

  fun sessions(record: JSONObject) = objects(record.getJSONArray("sessions"))

  fun namespace(session: JSONObject): String {
    val sid = id(session.get("debugSessionId"))
    val mid = id(session.get("moduleId"))
    check(listOf(sid, mid).all { it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*")) })
    val expected = "debug/$sid/$mid"
    check(expected.length <= 256 && session.getString("namespace") == expected)
    return expected
  }

  private fun stage(v: String) {
    check(
        v.matches(Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*")) && v.length <= 256)
  }

  fun repair(v: JSONObject, session: JSONObject) {
    keys(v, "journal", "stage", "target", "quarantine")
    val journal = v.getString("journal")
    check(journal.matches(Regex("journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json")))
    check(
        v.getString("quarantine") ==
            "quarantine/" + journal.removePrefix("journals/").removeSuffix(".json"))
    stage(v.getString("stage"))
    check(
        (0 until session.getJSONArray("stages").length()).any {
          session.getJSONArray("stages").getString(it) == v.getString("stage")
        },
        "E_DEBUG_OWNER")
    check(
        v.getString("target")
            .matches(Regex(Regex.escape("installed/" + namespace(session) + "/") + "[a-f0-9]{64}")))
    check(journal.length <= 256 && v.getString("quarantine").length <= 256)
  }

  private fun handoff(v: JSONObject, now: Long = 0) {
    keys(v, "link", "digest", "expiresAt")
    val link = v.getString("link")
    check(
        link.length in 1..16384 &&
            link.startsWith("foundation-debug://session?url=") &&
            !link.any { it.code < 32 || it.code == 127 })
    check(
        v.getString("digest") ==
            MessageDigest.getInstance("SHA-256")
                .digest(link.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it) })
    check(integer(v.get("expiresAt")) > now)
  }

  fun validate(raw: Any?) {
    if (raw == null || raw == JSONObject.NULL) return
    check(raw is JSONObject, "E_DEBUG_IDENTITY_UNAVAILABLE")
    val r = raw as JSONObject
    keys(r, "schemaVersion", "records", "handoffEscrow")
    check(integer(r.get("schemaVersion")) == 2L)
    val rows = objects(array(r, "records", MAX_RECORDS))
    val ids = mutableSetOf<String>()
    val activeNamespaces = mutableSetOf<String>()
    val activeOwners = mutableMapOf<String, String>()
    val stageOwners = mutableSetOf<String>()
    val repairOwners = mutableSetOf<String>()
    for (row in rows) {
      keys(row, "identity", "status", "sessions")
      check(ids.add(key(row.getJSONObject("identity"))))
      check(row.getString("status") in setOf("prepared", "retiring", "completed"))
      val sids = mutableSetOf<String>()
      for (s in objects(array(row, "sessions", 64))) {
        keys(
            s,
            "debugSessionId",
            "moduleId",
            "namespace",
            "owner",
            "creatorRealmId",
            "executionRealmId",
            "stages",
            "repairs",
            "handoff")
        check(sids.add(id(s.get("debugSessionId"))))
        val ns = namespace(s)
        if (row.getString("status") != "completed") check(activeNamespaces.add(ns), "E_DEBUG_OWNER")
        val owner = s.getJSONObject("owner")
        keys(owner, "moduleId", "sessionId")
        id(owner.get("moduleId"))
        id(owner.get("sessionId"))
        if (row.getString("status") != "completed") {
          val ownerKey = canonical(owner)
          val identityKey = key(row.getJSONObject("identity"))
          check(
              activeOwners[ownerKey] == null || activeOwners[ownerKey] == identityKey,
              "E_DEBUG_OWNER")
          activeOwners[ownerKey] = identityKey
        }
        id(s.get("creatorRealmId"))
        if (!s.isNull("executionRealmId")) id(s.get("executionRealmId"))
        val stages = array(s, "stages", 256)
        for (i in 0 until stages.length()) {
          val p = stages.getString(i)
          stage(p)
          check(stageOwners.add(p), "E_DEBUG_OWNER")
        }
        for (p in objects(array(s, "repairs", 256))) {
          repair(p, s)
          check(repairOwners.add(p.getString("journal")), "E_DEBUG_OWNER")
        }
        if (!s.isNull("handoff")) handoff(s.getJSONObject("handoff"))
      }
    }
    if (!r.isNull("handoffEscrow")) {
      val e = r.getJSONObject("handoffEscrow")
      keys(
          e,
          "sourceIdentity",
          "targetGeneration",
          "restoreTicket",
          "eligibleIdentity",
          "debugSessionId",
          "moduleId",
          "namespace",
          "link",
          "digest",
          "expiresAt")
      identity(e.getJSONObject("sourceIdentity"))
      integer(e.get("targetGeneration"))
      id(e.get("restoreTicket"))
      namespace(e)
      if (!e.isNull("eligibleIdentity")) identity(e.getJSONObject("eligibleIdentity"))
      handoff(
          JSONObject()
              .put("link", e.get("link"))
              .put("digest", e.get("digest"))
              .put("expiresAt", e.get("expiresAt")))
    }
  }

  private fun row(r: JSONObject, target: JSONObject) =
      records(r).find { same(it.getJSONObject("identity"), target) }
          ?: throw DebugIdentityException("E_DEBUG_MIGRATION_REQUIRED")

  private fun freshRow(r: JSONObject, target: JSONObject): JSONObject {
    check(r.getJSONArray("records").length() < MAX_RECORDS, "E_DEBUG_CAPACITY")
    return JSONObject()
        .put("identity", identity(target))
        .put("status", "prepared")
        .put("sessions", JSONArray())
        .also { r.getJSONArray("records").put(it) }
  }

  private fun scope(target: JSONObject, state: JSONObject, binary: String) {
    val f = state.getJSONObject("fence")
    check(
        target.getString("appId") == binary &&
            target.getString("installation") == f.getString("installation") &&
            target.getString("environment") == f.getString("environment"),
        "E_STALE_FENCE")
  }

  private fun current(
      target: JSONObject,
      fence: JSONObject,
      state: JSONObject,
      binary: String,
      now: Long
  ) {
    scope(target, state, binary)
    FoundationNetworkFenceGuard.authorize(
        map(target), map(fence), "none", map(state), null, emptySet(), binary, now)
  }

  fun prepare(
      r: JSONObject,
      target: JSONObject,
      fence: JSONObject,
      state: JSONObject,
      pending: JSONObject?,
      binary: String,
      now: Long
  ) {
    identity(target)
    scope(target, state, binary)
    check(
        FoundationNetworkFenceGuard.fence(map(fence)) ==
            FoundationNetworkFenceGuard.fence(map(state.getJSONObject("fence"))),
        "E_STALE_FENCE")
    check(target.getLong("generation") == fence.getLong("generation"), "E_STALE_FENCE")
    if (state.getString("phase") == "transitioning")
        check(!state.getBoolean("cleanupPending") && pending != null, "E_STALE_FENCE")
    else current(target, fence, state, binary, now)
    val record =
        records(r).find { same(it.getJSONObject("identity"), target) } ?: freshRow(r, target)
    check(record.getString("status") == "prepared", "E_DEBUG_IDENTITY_RETIRED")
    if (state.getString("phase") == "transitioning" && !r.isNull("handoffEscrow")) {
      val e = r.getJSONObject("handoffEscrow")
      val source = e.getJSONObject("sourceIdentity")
      val accepted =
          pending?.optString("intent") == "restore" &&
              pending.optString("ticket") == e.getString("restoreTicket") &&
              target.getLong("generation") == e.getLong("targetGeneration") &&
              listOf("installation", "appId", "environment", "accountId").all {
                target.get(it) == source.get(it)
              } &&
              e.getLong("expiresAt") > now
      if (accepted) e.put("eligibleIdentity", identity(target))
      else r.put("handoffEscrow", JSONObject.NULL)
    }
  }

  private fun owned(
      r: JSONObject,
      input: JSONObject,
      state: JSONObject,
      binary: String,
      now: Long
  ): Pair<JSONObject, JSONObject> {
    val target = input.getJSONObject("identity")
    current(target, input.getJSONObject("fence"), state, binary, now)
    val record = row(r, target)
    check(record.getString("status") == "prepared", "E_DEBUG_IDENTITY_RETIRED")
    val s =
        sessions(record).find {
          it.getString("debugSessionId") == input.getString("debugSessionId")
        } ?: throw DebugIdentityException("E_DEBUG_OWNER")
    check(
        namespace(s) == input.getString("namespace") &&
            s.getString("moduleId") == input.getString("moduleId") &&
            s.getString("creatorRealmId") == state.getJSONObject("fence").getString("realmId"),
        "E_DEBUG_OWNER")
    return record to s
  }

  fun register(r: JSONObject, input: JSONObject, state: JSONObject, binary: String, now: Long) {
    val target = input.getJSONObject("identity")
    current(target, input.getJSONObject("fence"), state, binary, now)
    val record = row(r, target)
    check(record.getString("status") == "prepared", "E_DEBUG_IDENTITY_RETIRED")
    namespace(input)
    val owner = input.getJSONObject("owner")
    keys(owner, "moduleId", "sessionId")
    id(owner.get("moduleId"))
    id(owner.get("sessionId"))
    val realm = state.getJSONObject("fence").getString("realmId")
    val old =
        sessions(record).find {
          it.getString("debugSessionId") == input.getString("debugSessionId")
        }
    if (old != null) {
      check(
          namespace(old) == input.getString("namespace") &&
              canonical(old.getJSONObject("owner")) == canonical(owner) &&
              old.getString("creatorRealmId") == realm,
          "E_DEBUG_OWNER")
      return
    }
    check(
        records(r).none {
          it !== record &&
              it.getString("status") != "completed" &&
              sessions(it).any { s ->
                namespace(s) == input.getString("namespace") ||
                    canonical(s.getJSONObject("owner")) == canonical(owner)
              }
        },
        "E_DEBUG_OWNER")
    check(record.getJSONArray("sessions").length() < 64, "E_DEBUG_CAPACITY")
    record
        .getJSONArray("sessions")
        .put(
            JSONObject()
                .put("debugSessionId", input.getString("debugSessionId"))
                .put("moduleId", input.getString("moduleId"))
                .put("namespace", input.getString("namespace"))
                .put("owner", JSONObject(owner.toString()))
                .put("creatorRealmId", realm)
                .put("executionRealmId", JSONObject.NULL)
                .put("stages", JSONArray())
                .put("repairs", JSONArray())
                .put("handoff", JSONObject.NULL))
  }

  fun registerStage(
      r: JSONObject,
      input: JSONObject,
      state: JSONObject,
      binary: String,
      now: Long
  ) {
    val (_, s) = owned(r, input, state, binary, now)
    val path = input.getString("stage")
    stage(path)
    val a = s.getJSONArray("stages")
    if ((0 until a.length()).any { a.getString(it) == path }) return
    check(
        records(r).none { rec ->
          sessions(rec).any { other ->
            (0 until other.getJSONArray("stages").length()).any {
              other.getJSONArray("stages").getString(it) == path
            }
          }
        },
        "E_DEBUG_OWNER")
    check(a.length() < 256, "E_DEBUG_CAPACITY")
    a.put(path)
  }

  fun registerRepair(
      r: JSONObject,
      input: JSONObject,
      state: JSONObject,
      binary: String,
      now: Long
  ) {
    val (_, s) = owned(r, input, state, binary, now)
    val item = JSONObject()
    for (k in listOf("journal", "stage", "target", "quarantine")) item.put(k, input.get(k))
    repair(item, s)
    val a = s.getJSONArray("repairs")
    val existing = objects(a).find { it.getString("journal") == item.getString("journal") }
    if (existing != null) {
      check(canonical(existing) == canonical(item), "E_DEBUG_OWNER")
      return
    }
    check(
        records(r).none { rec ->
          sessions(rec).any { other ->
            objects(other.getJSONArray("repairs")).any {
              it.getString("journal") == item.getString("journal")
            }
          }
        },
        "E_DEBUG_OWNER")
    check(a.length() < 256, "E_DEBUG_CAPACITY")
    a.put(item)
  }

  fun executing(r: JSONObject, input: JSONObject, state: JSONObject, binary: String, now: Long) {
    val (_, s) = owned(r, input, state, binary, now)
    val realm = state.getJSONObject("fence").getString("realmId")
    check(
        records(r).none { rec ->
          sessions(rec).any {
            it !== s && !it.isNull("executionRealmId") && it.getString("executionRealmId") == realm
          }
        },
        "E_RESTART_REQUIRED")
    if (!s.isNull("executionRealmId"))
        check(s.getString("executionRealmId") == realm, "E_RESTART_REQUIRED")
    s.put("executionRealmId", realm)
  }

  fun begin(
      r: JSONObject,
      target: JSONObject,
      state: JSONObject,
      previous: JSONObject?,
      binary: String
  ) {
    scope(target, state, binary)
    var record = records(r).find { same(it.getJSONObject("identity"), target) }
    if (record == null) {
      check(
          records(r).isEmpty() && target.isNull("accountId") && target.getLong("generation") == 0L,
          "E_DEBUG_MIGRATION_REQUIRED")
      check(previous != null && matchesPublic(target, previous, binary), "E_STALE_FENCE")
      record = freshRow(r, target)
    }
    if (record.getString("status") != "prepared") return
    check(previous != null && matchesPublic(target, previous, binary), "E_STALE_FENCE")
    record.put("status", "retiring")
  }

  fun plan(r: JSONObject, target: JSONObject): JSONObject {
    val record = row(r, target)
    check(record.getString("status") != "prepared", "E_DEBUG_OWNER")
    return JSONObject(record.toString())
  }

  fun complete(r: JSONObject, target: JSONObject, realm: String): String {
    val record = row(r, target)
    if (record.getString("status") == "completed") return "completed"
    check(record.getString("status") == "retiring", "E_DEBUG_OWNER")
    if (sessions(record).any {
      !it.isNull("executionRealmId") && it.getString("executionRealmId") == realm
    })
        return "restart-required"
    record.put("status", "completed")
    return "completed"
  }

  fun registerHandoff(
      r: JSONObject,
      input: JSONObject,
      state: JSONObject,
      binary: String,
      now: Long
  ) {
    register(r, input, state, binary, now)
    val (_, s) = owned(r, input, state, binary, now)
    val h =
        JSONObject()
            .put("link", input.get("link"))
            .put("digest", input.get("digest"))
            .put("expiresAt", input.get("expiresAt"))
    handoff(h, now)
    check(
        records(r).none { rec -> sessions(rec).any { it !== s && !it.isNull("handoff") } },
        "E_DEBUG_OWNER")
    if (!s.isNull("handoff"))
        check(canonical(s.getJSONObject("handoff")) == canonical(h), "E_DEBUG_OWNER")
    s.put("handoff", h)
  }

  fun clearHandoff(r: JSONObject, input: JSONObject, state: JSONObject, binary: String, now: Long) {
    val target = input.getJSONObject("identity")
    scope(target, state, binary)
    check(
        FoundationNetworkFenceGuard.fence(map(input.getJSONObject("fence"))) ==
            FoundationNetworkFenceGuard.fence(map(state.getJSONObject("fence"))),
        "E_STALE_FENCE")
    val record = row(r, target)
    namespace(input)
    val owner = input.getJSONObject("owner")
    keys(owner, "moduleId", "sessionId")
    id(owner.get("moduleId"))
    id(owner.get("sessionId"))
    val digest = input.getString("digest")
    check(digest.matches(Regex("[a-f0-9]{64}")))
    val session =
        sessions(record).find {
          it.getString("debugSessionId") == input.getString("debugSessionId")
        } ?: throw DebugIdentityException("E_DEBUG_OWNER")
    check(
        namespace(session) == input.getString("namespace") &&
            session.getString("moduleId") == input.getString("moduleId") &&
            canonical(session.getJSONObject("owner")) == canonical(owner),
        "E_DEBUG_OWNER")
    if (record.getString("status") == "completed") return
    val (_, active) = owned(r, input, state, binary, now)
    if (!active.isNull("handoff")) {
      check(active.getJSONObject("handoff").getString("digest") == digest, "E_DEBUG_OWNER")
      active.put("handoff", JSONObject.NULL)
    }
  }

  fun transition(r: JSONObject, state: JSONObject, pending: JSONObject?, kind: String, now: Long) {
    if (kind == "fail") {
      r.put("handoffEscrow", JSONObject.NULL)
      for (rec in records(r)) for (s in sessions(rec)) s.put("handoff", JSONObject.NULL)
      return
    }
    if (kind != "begin") return
    r.put("handoffEscrow", JSONObject.NULL)
    val intent = pending?.optString("intent")
    val previous = pending?.optJSONObject("cleanupPrevious")
    for (rec in records(r)) for (s in sessions(rec)) {
      if (!s.isNull("handoff")) {
        val h = s.getJSONObject("handoff")
        if (intent == "restore" &&
            previous != null &&
            matchesPublic(
                rec.getJSONObject("identity"),
                previous,
                rec.getJSONObject("identity").getString("appId")) &&
            h.getLong("expiresAt") > now) {
          check(r.isNull("handoffEscrow"), "E_DEBUG_OWNER")
          r.put(
              "handoffEscrow",
              JSONObject()
                  .put("sourceIdentity", JSONObject(rec.getJSONObject("identity").toString()))
                  .put("targetGeneration", state.getJSONObject("fence").get("generation"))
                  .put("restoreTicket", pending!!.get("ticket"))
                  .put("eligibleIdentity", JSONObject.NULL)
                  .put("debugSessionId", s.get("debugSessionId"))
                  .put("moduleId", s.get("moduleId"))
                  .put("namespace", s.get("namespace"))
                  .put("link", h.get("link"))
                  .put("digest", h.get("digest"))
                  .put("expiresAt", h.get("expiresAt")))
        }
        s.put("handoff", JSONObject.NULL)
      }
    }
  }

  fun committed(r: JSONObject, state: JSONObject, binary: String) {
    if (r.isNull("handoffEscrow")) return
    val e = r.getJSONObject("handoffEscrow")
    val eligible = e.optJSONObject("eligibleIdentity")
    if (eligible == null || !matchesPublic(eligible, state, binary))
        r.put("handoffEscrow", JSONObject.NULL)
  }

  fun consume(
      r: JSONObject,
      input: JSONObject,
      state: JSONObject,
      binary: String,
      now: Long
  ): JSONObject? {
    current(input.getJSONObject("identity"), input.getJSONObject("fence"), state, binary, now)
    if (r.isNull("handoffEscrow")) return null
    val e = r.getJSONObject("handoffEscrow")
    if (e.isNull("eligibleIdentity") ||
        !same(e.getJSONObject("eligibleIdentity"), input.getJSONObject("identity")) ||
        e.getLong("expiresAt") <= now) {
      r.put("handoffEscrow", JSONObject.NULL)
      return null
    }
    val owned = JSONObject(input.toString())
    for (k in listOf("debugSessionId", "moduleId", "namespace")) owned.put(k, e.get(k))
    register(r, owned, state, binary, now)
    val result = JSONObject()
    for (k in
        listOf("debugSessionId", "moduleId", "namespace", "link", "digest", "expiresAt")) result
        .put(k, e.get(k))
    r.put("handoffEscrow", JSONObject.NULL)
    return result
  }
}
