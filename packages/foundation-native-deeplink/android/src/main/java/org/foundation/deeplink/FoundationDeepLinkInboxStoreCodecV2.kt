package org.foundation.deeplink

import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure structural candidate model, never Current/Received/Grant. No IO, keyed crypto, native
 * Session, bridge, key, clock or authority factory. Synthetic data only.
 */
internal object FoundationDeepLinkInboxStoreCodecV2 {
  const val PURPOSE = "native-deep-link-inbox-projection-v2"
  const val MAX = 9007199254740991L
  const val MAX_PLAIN_BYTES = 524288
  const val MAX_TTL = 900000L

  data class Scope(val appId: String, val inboxInstallation: String, val platform: String)

  class Rejected(val code: String) : IllegalArgumentException(code)

  private fun invalid(): Nothing = throw Rejected("E_INVALID_REQUEST")

  private fun check(ok: Boolean) {
    if (!ok) invalid()
  }

  private fun cap(ok: Boolean) {
    if (!ok) throw Rejected("E_CAPACITY")
  }

  private fun obj(v: Any?): JSONObject = v as? JSONObject ?: invalid()

  private fun arr(v: Any?): JSONArray = v as? JSONArray ?: invalid()

  private fun text(v: Any?): String = v as? String ?: invalid()

  private fun exact(v: JSONObject, vararg keys: String) {
    check(v.keys().asSequence().toSet() == keys.toSet())
  }

  private fun uint(v: Any?, minimum: Long = 0): Long {
    check(v is Number)
    val raw = v.toString()
    check(raw.length <= 1024)
    val n =
        try {
          BigDecimal(raw)
        } catch (_: Exception) {
          invalid()
        }
    check(
        n >= BigDecimal.valueOf(minimum) &&
            n <= BigDecimal.valueOf(MAX) &&
            n.stripTrailingZeros().scale() <= 0)
    return try {
      n.longValueExact()
    } catch (_: Exception) {
      invalid()
    }
  }

  private fun id(v: Any?): String =
      text(v).also { check(it.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}"))) }

  private fun uuid(v: Any?): String =
      text(v).also {
        check(it.matches(Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")))
      }

  private fun app(v: Any?): String =
      text(v).also { check(it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}"))) }

  private fun scope(s: Scope) {
    app(s.appId)
    uuid(s.inboxInstallation)
    check(s.platform == "android")
  }

  private fun stringBytes(s: String): ByteArray =
      try {
        val b =
            Charsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .encode(java.nio.CharBuffer.wrap(s))
        ByteArray(b.remaining()).also { b.get(it) }
      } catch (_: Exception) {
        invalid()
      }

  private fun strictUtf8(b: ByteArray): String =
      try {
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(b))
            .toString()
      } catch (_: Exception) {
        invalid()
      }

  private fun quote(s: String): String {
    stringBytes(s)
    return buildString {
      append('"')
      for (c in s) when (c) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        else -> if (c.code < 32) append("\\u" + c.code.toString(16).padStart(4, '0')) else append(c)
      }
      append('"')
    }
  }

  private fun canonical(v: Any?, depth: Int = 0): String {
    check(depth <= 24)
    return when (v) {
      is JSONObject ->
          v.keys().asSequence().toList().sorted().joinToString(",", "{", "}") {
            quote(it) + ":" + canonical(v.get(it), depth + 1)
          }
      is JSONArray ->
          (0 until v.length()).joinToString(",", "[", "]") { canonical(v.get(it), depth + 1) }
      is String -> quote(v)
      is Boolean -> v.toString()
      is Number -> uint(v).toString()
      JSONObject.NULL -> "null"
      else -> invalid()
    }
  }

  private fun copy(v: JSONObject): JSONObject = obj(Strict(canonical(v)).parse())

  private fun same(a: Any?, b: Any?): Boolean = canonical(a) == canonical(b)

  private fun nullValue(v: Any?): Boolean = v === JSONObject.NULL

  private fun identity(v: JSONObject, s: Scope) {
    exact(v, "installation", "appId", "environment", "accountId", "generation")
    id(v.get("installation"))
    check(app(v.get("appId")) == s.appId)
    check(v.get("environment") in setOf("development", "staging", "production"))
    if (!nullValue(v.get("accountId"))) id(v.get("accountId"))
    uint(v.get("generation"))
  }

  private fun current(v: JSONObject, s: Scope, claim: Boolean = false) {
    if (claim) exact(v, "protocolVersion", "identity", "fence", "owner", "claimId")
    else exact(v, "protocolVersion", "identity", "fence", "owner")
    check(uint(v.get("protocolVersion")) == 1L)
    val i = obj(v.get("identity"))
    identity(i, s)
    val f = obj(v.get("fence"))
    exact(f, "installation", "bootId", "realmId", "environment", "generation", "revision")
    for (k in listOf("installation", "bootId", "realmId")) id(f.get(k))
    check(f.get("environment") in setOf("development", "staging", "production"))
    uint(f.get("generation"))
    uint(f.get("revision"))
    for (k in listOf("installation", "environment", "generation")) check(same(i.get(k), f.get(k)))
    val o = obj(v.get("owner"))
    exact(o, "moduleId", "sessionId")
    id(o.get("moduleId"))
    id(o.get("sessionId"))
    if (claim) uuid(v.get("claimId"))
  }

  fun parseCandidate(raw: ByteArray): JSONObject {
    cap(raw.size <= MAX_PLAIN_BYTES)
    return obj(Strict(strictUtf8(raw)).parse())
  }

  fun canonicalCandidate(v: JSONObject): ByteArray {
    val raw = stringBytes(canonical(v))
    cap(raw.size <= MAX_PLAIN_BYTES)
    return raw
  }

  private val NULL = JSONObject.NULL
  private val identityKeys =
      arrayOf("installation", "appId", "environment", "accountId", "generation")
  private val currentKeys = arrayOf("protocolVersion", "identity", "fence", "owner")
  private val recordKeys =
      arrayOf(
          "deliveryToken",
          "logicalAttemptId",
          "inboxInstallation",
          "ingressSeq",
          "envelopeDigest",
          "captureBootId",
          "sourceIdentity",
          "eligibleIdentity",
          "state",
          "sourceClaim",
          "activeClaim",
          "registeredScope",
          "dispatchReceipt",
          "executionBoundary",
          "handoffBinding",
          "outcome",
          "expiresAt")
  private val bindingKeys =
      arrayOf(
          "deliveryToken",
          "logicalAttemptId",
          "claimId",
          "sourceIdentity",
          "debugSessionId",
          "moduleId",
          "namespace",
          "digest",
          "expiresAt",
          "restoreTicket",
          "targetGeneration",
          "eligibleIdentity",
          "status")
  private val journalKeys =
      arrayOf(
          "bootId",
          "realmId",
          "restoreTicket",
          "sourceIdentity",
          "targetGeneration",
          "beginIngressSeq",
          "sealedThroughSeq",
          "adoptable",
          "eligibleIdentity",
          "status")
  private val states =
      setOf(
          "pending",
          "claimed",
          "dispatched",
          "handoff-persisted",
          "handoff-consumed",
          "execution-boundary",
          "acknowledged",
          "expired",
          "retired",
          "rejected")
  private val terminal = setOf("acknowledged", "expired", "retired", "rejected")
  private val outcomes = setOf("module-ready", "rejected", "cancelled", "outcome-unknown")

  private fun rows(a: JSONArray): List<JSONObject> = (0 until a.length()).map { obj(a.get(it)) }

  private fun j(vararg kv: Pair<String, Any?>): JSONObject =
      JSONObject().also { v -> for ((k, x) in kv) v.put(k, x ?: NULL) }

  private fun array(v: List<JSONObject>): JSONArray =
      JSONArray().also { a -> v.forEach { a.put(it) } }

  private fun n(v: JSONObject, k: String, min: Long = 0) = uint(v.get(k), min)

  private fun t(v: JSONObject, k: String) = text(v.get(k))

  private fun o(v: JSONObject, k: String) = obj(v.get(k))

  private fun a(v: JSONObject, k: String) = arr(v.get(k))

  private fun z(v: JSONObject, k: String) = nullValue(v.get(k))

  private fun hashBytes(raw: ByteArray): String =
      java.security.MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") {
        "%02x".format(it.toInt() and 255)
      }

  private fun hashString(v: String) = hashBytes(stringBytes(v))

  private fun h(v: Any?) = hashString(canonical(v))

  private fun hex(v: Any?): String = text(v).also { check(it.matches(Regex("[a-f0-9]{64}"))) }

  private fun stable(x: JSONObject, y: JSONObject) =
      listOf("installation", "appId", "environment", "accountId").all { same(x.get(it), y.get(it)) }

  private fun continuity(x: JSONObject, y: JSONObject) =
      stable(x, y) && n(x, "generation") < MAX && n(y, "generation") == n(x, "generation") + 1

  private fun scopeValue(v: JSONObject) {
    exact(v, "debugSessionId", "moduleId", "namespace")
    id(v.get("debugSessionId"))
    id(v.get("moduleId"))
    check(t(v, "namespace") == "debug/" + t(v, "debugSessionId") + "/" + t(v, "moduleId"))
  }

  private fun select(v: JSONObject, vararg names: String) =
      JSONObject().also { r -> for (k in names) r.put(k, v.get(k)) }

  private fun privateClaim(v: JSONObject, s: Scope) {
    exact(v, "claimId", "owner", "identity", "fence")
    uuid(v.get("claimId"))
    current(
        j(
            "protocolVersion" to 1,
            "owner" to v.get("owner"),
            "identity" to v.get("identity"),
            "fence" to v.get("fence")),
        s)
  }

  private fun claimCurrent(claim: JSONObject, c: JSONObject) =
      same(claim.get("identity"), c.get("identity")) &&
          same(claim.get("owner"), c.get("owner")) &&
          listOf("installation", "bootId", "realmId", "environment", "generation").all {
            same(o(claim, "fence").get(it), o(c, "fence").get(it))
          } &&
          n(o(c, "fence"), "revision") >= n(o(claim, "fence"), "revision")

  private fun boundary(v: JSONObject, s: Scope) {
    exact(
        v,
        *(currentKeys +
            arrayOf(
                "deliveryToken",
                "claimId",
                "logicalAttemptId",
                "debugSessionId",
                "moduleId",
                "namespace",
                "boundaryId")))
    current(select(v, *currentKeys), s)
    for (k in listOf("deliveryToken", "claimId", "boundaryId")) uuid(v.get(k))
    check(v.get("logicalAttemptId") == v.get("deliveryToken"))
    scopeValue(select(v, "debugSessionId", "moduleId", "namespace"))
  }

  private fun tuple(v: JSONObject) {
    exact(v, "deliveryToken", "ingressSeq", "envelopeDigest", "sourceState")
    uuid(v.get("deliveryToken"))
    n(v, "ingressSeq", 1)
    hex(v.get("envelopeDigest"))
    check(v.get("sourceState") in setOf("pending", "claimed"))
  }

  private fun lineage(v: JSONObject, s: Scope) {
    exact(v, "bootId", "realmId", "attachedIdentity", "firstRestoreTicket", "ingressCutoffSeq")
    id(v.get("bootId"))
    id(v.get("realmId"))
    identity(o(v, "attachedIdentity"), s)
    if (!z(v, "firstRestoreTicket")) id(v.get("firstRestoreTicket"))
    n(v, "ingressCutoffSeq")
  }

  private fun journal(v: JSONObject, s: Scope) {
    exact(v, *journalKeys)
    id(v.get("bootId"))
    id(v.get("realmId"))
    id(v.get("restoreTicket"))
    identity(o(v, "sourceIdentity"), s)
    check(
        n(o(v, "sourceIdentity"), "generation") < MAX &&
            n(v, "targetGeneration", 1) == n(o(v, "sourceIdentity"), "generation") + 1)
    n(v, "beginIngressSeq")
    val ts = rows(a(v, "adoptable"))
    cap(ts.size <= 128)
    var seq = 0L
    val tokens = mutableSetOf<String>()
    for (x in ts) {
      tuple(x)
      check(n(x, "ingressSeq") > seq && tokens.add(t(x, "deliveryToken")))
      seq = n(x, "ingressSeq")
    }
    check(v.get("status") in setOf("pending", "committed", "retired"))
    if (t(v, "status") == "pending") check(z(v, "sealedThroughSeq") && z(v, "eligibleIdentity"))
    else {
      check(n(v, "sealedThroughSeq") >= n(v, "beginIngressSeq") && seq <= n(v, "sealedThroughSeq"))
      if (t(v, "status") == "committed") {
        identity(o(v, "eligibleIdentity"), s)
        check(continuity(o(v, "sourceIdentity"), o(v, "eligibleIdentity")))
      } else check(z(v, "eligibleIdentity"))
    }
  }

  private fun binding(v: JSONObject, r: JSONObject, s: Scope) {
    exact(v, *bindingKeys)
    check(
        v.get("deliveryToken") == r.get("deliveryToken") &&
            v.get("logicalAttemptId") == r.get("deliveryToken"))
    uuid(v.get("claimId"))
    identity(o(v, "sourceIdentity"), s)
    scopeValue(select(v, "debugSessionId", "moduleId", "namespace"))
    hex(v.get("digest"))
    check(n(v, "expiresAt", 1) <= n(r, "expiresAt"))
    check(
        v.get("status") in
            setOf("registered", "eligible", "handoff-consumed", "cancelled", "retired"))
    if (z(v, "restoreTicket"))
        check(
            z(v, "targetGeneration") &&
                z(v, "eligibleIdentity") &&
                v.get("status") !in setOf("eligible", "handoff-consumed"))
    else {
      id(v.get("restoreTicket"))
      check(
          n(o(v, "sourceIdentity"), "generation") < MAX &&
              n(v, "targetGeneration", 1) == n(o(v, "sourceIdentity"), "generation") + 1)
      if (!z(v, "eligibleIdentity")) {
        identity(o(v, "eligibleIdentity"), s)
        check(continuity(o(v, "sourceIdentity"), o(v, "eligibleIdentity")))
      }
      if (v.get("status") in setOf("eligible", "handoff-consumed")) check(!z(v, "eligibleIdentity"))
    }
  }

  private fun record(v: JSONObject, s: Scope) {
    exact(v, *recordKeys)
    uuid(v.get("deliveryToken"))
    check(v.get("inboxInstallation") == s.inboxInstallation)
    n(v, "ingressSeq", 1)
    hex(v.get("envelopeDigest"))
    id(v.get("captureBootId"))
    identity(o(v, "sourceIdentity"), s)
    if (!z(v, "eligibleIdentity")) {
      identity(o(v, "eligibleIdentity"), s)
      check(
          stable(o(v, "sourceIdentity"), o(v, "eligibleIdentity")) &&
              n(o(v, "eligibleIdentity"), "generation") >= n(o(v, "sourceIdentity"), "generation"))
    }
    check(v.get("state") in states)
    n(v, "expiresAt", 1)
    for (k in listOf("sourceClaim", "activeClaim")) if (!z(v, k)) {
      privateClaim(o(v, k), s)
      check(
          stable(o(v, "sourceIdentity"), o(o(v, k), "identity")) &&
              n(o(o(v, k), "identity"), "generation") >= n(o(v, "sourceIdentity"), "generation"))
    }
    check(z(v, "sourceClaim") == z(v, "activeClaim"))
    if (z(v, "logicalAttemptId"))
        check(
            listOf("dispatchReceipt", "executionBoundary", "handoffBinding", "registeredScope")
                .all { z(v, it) })
    else {
      check(
          v.get("logicalAttemptId") == v.get("deliveryToken") &&
              !z(v, "sourceClaim") &&
              !z(v, "dispatchReceipt"))
      val d = o(v, "dispatchReceipt")
      exact(d, "logicalAttemptId", "claimId", "at")
      check(d.get("logicalAttemptId") == v.get("deliveryToken"))
      uuid(d.get("claimId"))
      n(d, "at")
    }
    if (!z(v, "registeredScope")) {
      scopeValue(o(v, "registeredScope"))
      check(!z(v, "activeClaim"))
    }
    if (!z(v, "handoffBinding")) {
      binding(o(v, "handoffBinding"), v, s)
      check(
          z(v, "executionBoundary") ||
              o(v, "handoffBinding").get("status") in
                  setOf("cancelled", "retired", "handoff-consumed"))
    }
    if (!z(v, "dispatchReceipt"))
        check(
            o(v, "dispatchReceipt").get("claimId") ==
                if (z(v, "handoffBinding")) o(v, "activeClaim").get("claimId")
                else o(v, "handoffBinding").get("claimId"))
    if (!z(v, "handoffBinding")) {
      val b = o(v, "handoffBinding")
      if (b.get("status") in setOf("registered", "eligible"))
          check(
              b.get("claimId") == o(v, "activeClaim").get("claimId") &&
                  same(b.get("sourceIdentity"), o(v, "activeClaim").get("identity")))
      if (b.get("claimId") != o(v, "activeClaim").get("claimId"))
          check(
              !z(b, "eligibleIdentity") &&
                  same(b.get("eligibleIdentity"), o(v, "activeClaim").get("identity")))
      if (b.get("status") == "handoff-consumed")
          check(b.get("claimId") != o(v, "activeClaim").get("claimId"))
      if (b.get("status") in setOf("registered", "eligible") ||
          b.get("claimId") == o(v, "activeClaim").get("claimId"))
          check(
              !z(v, "registeredScope") &&
                  listOf("debugSessionId", "moduleId", "namespace").all {
                    same(o(v, "registeredScope").get(it), b.get(it))
                  })
    }
    if (!z(v, "executionBoundary")) {
      val b = o(v, "executionBoundary")
      boundary(b, s)
      check(
          !z(v, "activeClaim") &&
              b.get("deliveryToken") == v.get("deliveryToken") &&
              b.get("claimId") == o(v, "activeClaim").get("claimId") &&
              claimCurrent(o(v, "activeClaim"), b))
      check(
          !z(v, "registeredScope") &&
              listOf("debugSessionId", "moduleId", "namespace").all {
                same(o(v, "registeredScope").get(it), b.get(it))
              })
    }
    if (!z(v, "outcome")) {
      val q = o(v, "outcome")
      exact(q, "kind", "claimId", "at")
      check(
          q.get("kind") in outcomes &&
              v.get("state") in terminal &&
              !z(v, "activeClaim") &&
              q.get("claimId") == o(v, "activeClaim").get("claimId"))
      n(q, "at")
      if (q.get("kind") == "module-ready") check(!z(v, "executionBoundary"))
    }
    when (t(v, "state")) {
      "pending" -> check(z(v, "sourceClaim") && z(v, "logicalAttemptId") && z(v, "outcome"))
      "claimed" -> check(!z(v, "sourceClaim") && z(v, "logicalAttemptId") && z(v, "outcome"))
      else -> if (v.get("state") !in terminal) check(!z(v, "dispatchReceipt") && z(v, "outcome"))
    }
    when (t(v, "state")) {
      "dispatched" -> check(z(v, "executionBoundary") && z(v, "handoffBinding"))
      "handoff-persisted" ->
          check(
              !z(v, "handoffBinding") &&
                  o(v, "handoffBinding").get("status") in setOf("registered", "eligible") &&
                  z(v, "executionBoundary"))
      "handoff-consumed" ->
          check(
              !z(v, "handoffBinding") &&
                  o(v, "handoffBinding").get("status") == "handoff-consumed" &&
                  z(v, "executionBoundary"))
      "execution-boundary" -> check(!z(v, "executionBoundary"))
      "acknowledged" -> check(!z(v, "outcome"))
    }
  }

  fun validateRegistry(v: JSONObject, s: Scope) {
    scope(s)
    exact(
        v,
        "schemaVersion",
        "version",
        "inboxInstallation",
        "adoptedThrough",
        "records",
        "restoreJournal",
        "attachLineage")
    check(n(v, "schemaVersion") == 1L && v.get("inboxInstallation") == s.inboxInstallation)
    n(v, "version", 1)
    n(v, "adoptedThrough")
    val rs = rows(a(v, "records"))
    cap(rs.size <= 128)
    var seq = 0L
    var active = 0
    val tokens = mutableSetOf<String>()
    for (x in rs) {
      record(x, s)
      check(
          n(x, "ingressSeq") > seq &&
              n(x, "ingressSeq") <= n(v, "adoptedThrough") &&
              tokens.add(t(x, "deliveryToken")))
      seq = n(x, "ingressSeq")
      if (x.get("state") !in terminal) active++
    }
    cap(active <= 32)
    if (!z(v, "attachLineage")) lineage(o(v, "attachLineage"), s)
    if (!z(v, "restoreJournal")) {
      journal(o(v, "restoreJournal"), s)
      check(!z(v, "attachLineage"))
      val q = o(v, "restoreJournal")
      val l = o(v, "attachLineage")
      check(
          q.get("bootId") == l.get("bootId") &&
              q.get("realmId") == l.get("realmId") &&
              q.get("restoreTicket") == l.get("firstRestoreTicket") &&
              same(q.get("sourceIdentity"), l.get("attachedIdentity")))
    }
    cap(stringBytes(canonical(v)).size <= MAX_PLAIN_BYTES)
  }

  fun validateProjection(v: JSONObject, s: Scope, legacy: Boolean = false) {
    scope(s)
    val projection = copy(v)
    if (!legacy) {
      exact(
          v,
          "formatVersion",
          "purpose",
          "platform",
          "appId",
          "inboxInstallation",
          "version",
          "nextIngressSeq",
          "timeFloor",
          "records",
          "episodes",
          "projection")
      check(n(v, "formatVersion") == 2L && v.get("purpose") == PURPOSE)
      projection.put("formatVersion", 1)
      projection.put("purpose", FoundationDeepLinkInboxCodecV1.PURPOSE)
      projection.remove("projection")
      for (e in rows(a(v, "records"))) {
        exact(
            e,
            "deliveryToken",
            "ingressSeq",
            "receivedAt",
            "expiresAt",
            "captureBootId",
            "source",
            "episodeId",
            "link",
            "state",
            "envelope")
        if (!z(e, "envelope")) {
          val x = o(e, "envelope")
          exact(
              x,
              "schemaVersion",
              "deliveryToken",
              "inboxInstallation",
              "ingressSeq",
              "captureBootId",
              "receivedAt",
              "expiresAt",
              "source",
              "episodeId",
              "linkDigest")
          check(
              n(x, "schemaVersion") == 1L &&
                  x.get("inboxInstallation") == s.inboxInstallation &&
                  x.get("linkDigest") == hashString(t(e, "link")))
          for (k in
              listOf(
                  "deliveryToken",
                  "ingressSeq",
                  "captureBootId",
                  "receivedAt",
                  "expiresAt",
                  "source",
                  "episodeId")) check(same(x.get(k), e.get(k)))
        }
      }
      for (e in rows(a(projection, "records"))) e.remove("envelope")
      if (!z(v, "projection")) {
        val p = o(v, "projection")
        exact(p, "deepLinkRegistryVersion", "deepLinkRegistryDigest", "records")
        n(p, "deepLinkRegistryVersion", 1)
        hex(p.get("deepLinkRegistryDigest"))
        val rs = rows(a(p, "records"))
        cap(rs.size <= 128)
        var seq = 0L
        val tokens = mutableSetOf<String>()
        for (q in rs) {
          exact(q, "deliveryToken", "ingressSeq", "envelopeDigest", "state")
          uuid(q.get("deliveryToken"))
          hex(q.get("envelopeDigest"))
          check(
              q.get("state") in states &&
                  n(q, "ingressSeq", 1) > seq &&
                  tokens.add(t(q, "deliveryToken")))
          seq = n(q, "ingressSeq")
          val e =
              rows(a(v, "records")).find { it.get("deliveryToken") == q.get("deliveryToken") }
                  ?: invalid()
          check(
              !z(e, "envelope") &&
                  same(e.get("ingressSeq"), q.get("ingressSeq")) &&
                  h(e.get("envelope")) == q.get("envelopeDigest"))
        }
      }
    }
    try {
      FoundationDeepLinkInboxCodecV1.validate(
          projection,
          FoundationDeepLinkInboxCodecV1.Scope(s.appId, s.inboxInstallation, s.platform))
    } catch (e: FoundationDeepLinkInboxCodecV1.Rejected) {
      throw Rejected(e.code)
    }
    cap(stringBytes(canonical(v)).size <= MAX_PLAIN_BYTES)
  }

  fun decodeRegistry(raw: ByteArray, s: Scope): JSONObject {
    val v = parseCandidate(raw)
    validateRegistry(v, s)
    check(raw.contentEquals(stringBytes(canonical(v))))
    return v
  }

  fun decodeProjection(raw: ByteArray, s: Scope): JSONObject {
    val v = parseCandidate(raw)
    validateProjection(v, s)
    check(raw.contentEquals(stringBytes(canonical(v))))
    return v
  }

  fun encodeRegistry(v: JSONObject, s: Scope): ByteArray {
    validateRegistry(v, s)
    return canonicalCandidate(v)
  }

  fun encodeProjection(v: JSONObject, s: Scope): ByteArray {
    validateProjection(v, s)
    return canonicalCandidate(v)
  }

  private fun projection(v: JSONObject) =
      j(
          "deepLinkRegistryVersion" to v.get("version"),
          "deepLinkRegistryDigest" to h(v),
          "records" to
              array(
                  rows(a(v, "records")).map {
                    select(it, "deliveryToken", "ingressSeq", "envelopeDigest", "state")
                  }))

  fun validateModel(v: JSONObject, s: Scope, legacy: Boolean = false) {
    exact(v, "registry", "inbox")
    val inbox = o(v, "inbox")
    validateProjection(inbox, s, legacy)
    if (z(v, "registry")) return
    val r = o(v, "registry")
    validateRegistry(r, s)
    val entries = rows(a(inbox, "records"))
    val records = rows(a(r, "records"))
    for (x in records) {
      val e = entries.find { it.get("deliveryToken") == x.get("deliveryToken") }
      check(
          e != null &&
              !z(e, "envelope") &&
              same(e.get("ingressSeq"), x.get("ingressSeq")) &&
              e.get("captureBootId") == x.get("captureBootId") &&
              same(e.get("expiresAt"), x.get("expiresAt")) &&
              h(e.get("envelope")) == x.get("envelopeDigest"))
      val source = o(e!!, "source")
      if (source.get("kind") == "fresh-unbound")
          check(
              z(o(x, "sourceIdentity"), "accountId") &&
                  n(o(x, "sourceIdentity"), "generation") == 0L)
      else
          check(
              same(
                  x.get("sourceIdentity"),
                  source.get(
                      if (source.get("kind") == "identity") "identity" else "sourceIdentity")))
      if (!z(x, "handoffBinding"))
          check(o(x, "handoffBinding").get("digest") == hashString(t(e, "link")))
      for (k in listOf("dispatchReceipt", "outcome")) if (!z(x, k))
          check(n(o(x, k), "at") >= n(e, "receivedAt") && n(o(x, k), "at") <= n(inbox, "timeFloor"))
    }
    if (!z(r, "attachLineage"))
        check(n(o(r, "attachLineage"), "ingressCutoffSeq") < n(inbox, "nextIngressSeq"))
    if (!z(r, "restoreJournal")) {
      val q = o(r, "restoreJournal")
      check(
          n(q, "beginIngressSeq") < n(inbox, "nextIngressSeq") &&
              (z(q, "sealedThroughSeq") || n(q, "sealedThroughSeq") < n(inbox, "nextIngressSeq")))
      for (tu in rows(a(q, "adoptable"))) {
        val e = entries.find { it.get("deliveryToken") == tu.get("deliveryToken") }
        val x = records.find { it.get("deliveryToken") == tu.get("deliveryToken") }
        check(
            e != null &&
                !z(e, "envelope") &&
                same(e.get("ingressSeq"), tu.get("ingressSeq")) &&
                h(e.get("envelope")) == tu.get("envelopeDigest"))
        if (q.get("status") == "pending") {
          if (x == null) check(tu.get("sourceState") == "pending")
          else
              check(
                  x.get("state") == tu.get("sourceState") &&
                      same(x.get("eligibleIdentity"), q.get("sourceIdentity")))
        } else check(x != null)
      }
    }
  }

  private fun legacyId(v: Any?): String =
      text(v).also {
        check(it.isNotEmpty() && it.length <= 256 && it.none { c -> c.code < 32 || c.code == 127 })
        stringBytes(it)
      }

  private fun legacyIdentity(v: JSONObject, s: Scope) {
    exact(v, *identityKeys)
    for (k in listOf("installation", "appId", "environment")) legacyId(v.get(k))
    check(
        v.get("appId") == s.appId &&
            v.get("environment") in setOf("development", "staging", "production"))
    if (!z(v, "accountId")) legacyId(v.get("accountId"))
    n(v, "generation")
  }

  private fun legacyScope(v: JSONObject) {
    for (k in listOf("debugSessionId", "moduleId")) check(
        t(v, k).matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]*")))
    check(
        t(v, "namespace") == "debug/" + t(v, "debugSessionId") + "/" + t(v, "moduleId") &&
            t(v, "namespace").length <= 256)
  }

  private fun legacyHandoff(v: JSONObject) {
    exact(v, "link", "digest", "expiresAt")
    val link = t(v, "link")
    check(
        link.isNotEmpty() &&
            link.length <= 16384 &&
            link.startsWith("foundation-debug://session?url=") &&
            link.none { it.code < 32 || it.code == 127 })
    stringBytes(link)
    check(v.get("digest") == hashString(link))
    n(v, "expiresAt", 1)
  }

  private fun debugBindings(v: JSONObject) {
    var prev = ""
    val bs = rows(a(v, "resourceBindings"))
    cap(bs.size <= 16384)
    for (b in bs) {
      scopeValue(b)
      val key = t(b, "moduleId") + "\u0000" + t(b, "debugSessionId") + "\u0000" + t(b, "namespace")
      check(key > prev)
      prev = key
    }
  }

  private fun debug(v: JSONObject, s: Scope) {
    exact(v, "registry", "resourceBindings")
    debugBindings(v)
    if (z(v, "registry")) return
    val r = o(v, "registry")
    exact(r, "schemaVersion", "records", "handoffEscrow")
    check(n(r, "schemaVersion") == 2L)
    val rs = rows(a(r, "records"))
    cap(rs.size <= 256)
    val identities = mutableSetOf<String>()
    val spaces = mutableSetOf<String>()
    val owners = mutableMapOf<String, String>()
    val stages = mutableSetOf<String>()
    val repairs = mutableSetOf<String>()
    for (row in rs) {
      exact(row, "identity", "status", "sessions")
      legacyIdentity(o(row, "identity"), s)
      val ik = canonical(row.get("identity"))
      check(identities.add(ik) && row.get("status") in setOf("prepared", "retiring", "completed"))
      val qs = rows(a(row, "sessions"))
      cap(qs.size <= 64)
      val sessions = mutableSetOf<String>()
      for (q in qs) {
        exact(
            q,
            "debugSessionId",
            "moduleId",
            "namespace",
            "owner",
            "creatorRealmId",
            "executionRealmId",
            "stages",
            "repairs",
            "handoff")
        legacyScope(q)
        check(sessions.add(t(q, "debugSessionId")))
        val owner = o(q, "owner")
        exact(owner, "moduleId", "sessionId")
        legacyId(owner.get("moduleId"))
        legacyId(owner.get("sessionId"))
        if (row.get("status") != "completed") {
          check(spaces.add(t(q, "namespace")))
          val own = canonical(owner)
          check(owners[own] == null || owners[own] == ik)
          owners[own] = ik
        }
        legacyId(q.get("creatorRealmId"))
        if (!z(q, "executionRealmId")) legacyId(q.get("executionRealmId"))
        val st = a(q, "stages")
        val rp = rows(a(q, "repairs"))
        cap(st.length() <= 256 && rp.size <= 256)
        for (index in 0 until st.length()) {
          val x = text(st.get(index))
          check(
              x.length <= 256 &&
                  x.matches(Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*")) &&
                  stages.add(x))
        }
        for (x in rp) {
          exact(x, "journal", "stage", "target", "quarantine")
          val journal = t(x, "journal")
          check(
              journal.length <= 256 &&
                  journal.matches(Regex("journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json")) &&
                  repairs.add(journal))
          check((0 until st.length()).any { same(st.get(it), x.get("stage")) })
          check(
              t(x, "quarantine") ==
                  "quarantine/" + journal.removePrefix("journals/").removeSuffix(".json") &&
                  t(x, "quarantine").length <= 256)
          val prefix = "installed/" + t(q, "namespace") + "/"
          check(
              t(x, "target").startsWith(prefix) &&
                  t(x, "target").removePrefix(prefix).matches(Regex("[a-f0-9]{64}")))
        }
        if (!z(q, "handoff")) legacyHandoff(o(q, "handoff"))
      }
    }
    if (!z(r, "handoffEscrow")) {
      val e = o(r, "handoffEscrow")
      exact(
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
      legacyIdentity(o(e, "sourceIdentity"), s)
      n(e, "targetGeneration")
      legacyId(e.get("restoreTicket"))
      if (!z(e, "eligibleIdentity")) legacyIdentity(o(e, "eligibleIdentity"), s)
      legacyScope(e)
      legacyHandoff(select(e, "link", "digest", "expiresAt"))
    }
  }

  private fun facts(v: JSONObject, s: Scope) {
    exact(
        v,
        "tag",
        "current",
        "effectiveNow",
        "claimantFenceEvidence",
        "nativeAdmissionEvidence",
        "debugContext",
        "floorEvidence")
    check(v.get("tag") == "SYNTHETIC_MODEL_ONLY")
    n(v, "effectiveNow")
    if (!z(v, "current")) current(o(v, "current"), s)
    if (!z(v, "claimantFenceEvidence")) {
      val e = o(v, "claimantFenceEvidence")
      exact(e, "previousFence", "currentFence")
      for (f in listOf(o(e, "previousFence"), o(e, "currentFence"))) {
        exact(f, "installation", "bootId", "realmId", "environment", "generation", "revision")
        for (k in listOf("installation", "bootId", "realmId")) id(f.get(k))
        check(f.get("environment") in setOf("development", "staging", "production"))
        n(f, "generation")
        n(f, "revision")
      }
    }
    if (!z(v, "nativeAdmissionEvidence")) {
      val e = o(v, "nativeAdmissionEvidence")
      exact(e, "lineage", "restoreJournal", "envelopeDigests")
      lineage(o(e, "lineage"), s)
      journal(o(e, "restoreJournal"), s)
      val ts = rows(a(e, "envelopeDigests"))
      cap(ts.size <= 128)
      for (t in ts) tuple(t)
    }
    if (!z(v, "debugContext")) debug(o(v, "debugContext"), s)
    val f = o(v, "floorEvidence")
    when (t(f, "kind")) {
      "present" -> {
        exact(f, "kind", "version", "digest")
        n(f, "version", 1)
        hex(f.get("digest"))
      }
      "never-created",
      "unknown" -> exact(f, "kind")
      else -> invalid()
    }
  }

  enum class OperationKind {
    MigrateLegacySlot,
    MigrateInboxProjectionV1,
    CaptureNative,
    RecordAttach,
    BeginFirstRestore,
    AppendTicketBoundIngress,
    CommitFirstRestore,
    RetireTransition,
    ClaimNext,
    ReclaimUndispatchedAfterFirstRestore,
    Consume,
    RegisterDelivery,
    MarkExecuting,
    RegisterHandoff,
    ConsumeHandoff,
    ClearHandoff,
    Ack,
    Expire,
    CollectTerminal,
    CaptureTicketBoundIngress,
    AdoptDurableTicketBoundIngress
  }

  private fun operation(v: JSONObject): OperationKind {
    val kind =
        try {
          OperationKind.valueOf(t(v, "kind"))
        } catch (_: Exception) {
          invalid()
        }
    val keys =
        when (kind) {
          OperationKind.MigrateLegacySlot -> arrayOf("inboxInstallation")
          OperationKind.MigrateInboxProjectionV1 -> emptyArray()
          OperationKind.CaptureNative,
          OperationKind.AppendTicketBoundIngress,
          OperationKind.CaptureTicketBoundIngress -> arrayOf("entry")
          OperationKind.AdoptDurableTicketBoundIngress -> arrayOf("restoreTicket", "tuples")
          OperationKind.RecordAttach -> arrayOf("lineage")
          OperationKind.BeginFirstRestore -> arrayOf("journal")
          OperationKind.CommitFirstRestore ->
              arrayOf("restoreTicket", "eligibleIdentity", "sealedThroughSeq")
          OperationKind.RetireTransition -> arrayOf("restoreTicket")
          OperationKind.ClaimNext,
          OperationKind.ConsumeHandoff -> arrayOf("newClaimId")
          OperationKind.ReclaimUndispatchedAfterFirstRestore ->
              arrayOf("deliveryToken", "newClaimId")
          OperationKind.Consume -> arrayOf("deliveryToken", "claimId")
          OperationKind.RegisterDelivery ->
              arrayOf("deliveryToken", "claimId", "logicalAttemptId", "scope")
          OperationKind.MarkExecuting ->
              arrayOf("deliveryToken", "claimId", "logicalAttemptId", "scope", "boundaryId")
          OperationKind.RegisterHandoff ->
              arrayOf("deliveryToken", "claimId", "logicalAttemptId", "handoff")
          OperationKind.ClearHandoff ->
              arrayOf("deliveryToken", "claimId", "logicalAttemptId", "digest")
          OperationKind.Ack -> arrayOf("deliveryToken", "claimId", "logicalAttemptId", "outcome")
          OperationKind.Expire,
          OperationKind.CollectTerminal -> arrayOf("deliveryToken")
        }
    exact(v, *(arrayOf("kind") + keys))
    return kind
  }

  data class CandidatePlan(
      val kind: String,
      val changed: Boolean,
      val after: JSONObject?,
      val requiredCoupling: String,
      val reason: String?
  ) {
    fun value(): JSONObject =
        JSONObject()
            .put("kind", kind)
            .put("changed", changed)
            .put("after", after ?: JSONObject.NULL)
            .put("requiredCoupling", requiredCoupling)
            .put("reason", reason ?: JSONObject.NULL)
  }

  private class Deny(val reason: String) : IllegalArgumentException()

  private fun why(ok: Boolean, reason: String = "INVALID") {
    if (!ok) throw Deny(reason)
  }

  private fun sourceOf(e: JSONObject, journal: JSONObject, existing: JSONObject?): JSONObject {
    val src = o(journal, "sourceIdentity")
    if (existing != null) {
      why(
          existing.get("state") in setOf("pending", "claimed") &&
              same(existing.get("eligibleIdentity"), src),
          "INELIGIBLE")
      why(stable(o(existing, "sourceIdentity"), src), "INELIGIBLE")
      if (!z(existing, "activeClaim"))
          why(
              stable(o(o(existing, "activeClaim"), "identity"), src) &&
                  n(o(o(existing, "activeClaim"), "identity"), "generation") <=
                      n(src, "generation"),
              "INELIGIBLE")
      return o(existing, "sourceIdentity")
    }
    val source = o(e, "source")
    when (t(source, "kind")) {
      "fresh-unbound" -> {
        why(z(src, "accountId") && n(src, "generation") == 0L, "INELIGIBLE")
        return src
      }
      "identity" -> {
        why(same(source.get("identity"), src), "INELIGIBLE")
        return o(source, "identity")
      }
      else -> {
        why(
            source.get("kind") == "restore-pending" &&
                same(source.get("sourceIdentity"), src) &&
                source.get("ticket") == journal.get("restoreTicket") &&
                same(source.get("targetGeneration"), journal.get("targetGeneration")) &&
                source.get("ownerBootId") == journal.get("bootId") &&
                source.get("ownerRealmId") == journal.get("realmId"),
            "RESTORE_PROOF_REQUIRED")
        return o(source, "sourceIdentity")
      }
    }
  }

  private fun adoption(e: JSONObject, r: JSONObject?, journal: JSONObject, now: Long): JSONObject? {
    if (z(e, "envelope") || o(e, "state").get("kind") != "pending" || n(e, "expiresAt") <= now)
        return null
    return try {
      sourceOf(e, journal, r)
      j(
          "deliveryToken" to e.get("deliveryToken"),
          "ingressSeq" to e.get("ingressSeq"),
          "envelopeDigest" to h(e.get("envelope")),
          "sourceState" to (r?.get("state") ?: "pending"))
    } catch (_: Exception) {
      null
    }
  }

  private fun privateFrom(c: JSONObject, claimId: String) =
      j(
          "claimId" to claimId,
          "owner" to copy(o(c, "owner")),
          "identity" to copy(o(c, "identity")),
          "fence" to copy(o(c, "fence")))

  private fun newRecord(e: JSONObject, journal: JSONObject) =
      j(
          "deliveryToken" to e.get("deliveryToken"),
          "logicalAttemptId" to NULL,
          "inboxInstallation" to o(e, "envelope").get("inboxInstallation"),
          "ingressSeq" to e.get("ingressSeq"),
          "envelopeDigest" to h(e.get("envelope")),
          "captureBootId" to e.get("captureBootId"),
          "sourceIdentity" to copy(sourceOf(e, journal, null)),
          "eligibleIdentity" to NULL,
          "state" to "pending",
          "sourceClaim" to NULL,
          "activeClaim" to NULL,
          "registeredScope" to NULL,
          "dispatchReceipt" to NULL,
          "executionBoundary" to NULL,
          "handoffBinding" to NULL,
          "outcome" to NULL,
          "expiresAt" to e.get("expiresAt"))

  private fun terminalize(r: JSONObject, kind: String, now: Long) {
    if (r.get("state") in terminal) return
    r.put("state", kind)
    if (!z(r, "activeClaim"))
        r.put(
            "outcome",
            j(
                "kind" to if (z(r, "dispatchReceipt")) "cancelled" else "outcome-unknown",
                "claimId" to o(r, "activeClaim").get("claimId"),
                "at" to now))
    if (!z(r, "handoffBinding") &&
        o(r, "handoffBinding").get("status") in setOf("registered", "eligible"))
        o(r, "handoffBinding").put("status", "retired")
  }

  private fun debugSession(
      context: JSONObject?,
      c: JSONObject,
      sc: JSONObject,
      required: Boolean
  ): JSONObject? {
    legacyScope(sc)
    why(context != null && !z(context, "registry"), "COUPLING_REQUIRED")
    val rs = rows(a(o(context!!, "registry"), "records"))
    val row = rs.find { same(it.get("identity"), c.get("identity")) }
    why(row != null && row.get("status") == "prepared", "COUPLING_REQUIRED")
    val hit =
        rows(a(row!!, "sessions")).find { it.get("debugSessionId") == sc.get("debugSessionId") }
    if (hit != null)
        why(
            hit.get("namespace") == sc.get("namespace") &&
                hit.get("moduleId") == sc.get("moduleId") &&
                same(hit.get("owner"), c.get("owner")) &&
                hit.get("creatorRealmId") == o(c, "fence").get("realmId"),
            "CONFLICT")
    else {
      why(!required, "COUPLING_REQUIRED")
      why(a(row, "sessions").length() < 64, "CAPACITY")
    }
    for (other in rs) if (other.get("status") != "completed")
        for (q in rows(a(other, "sessions"))) if (q !== hit)
            why(
                q.get("namespace") != sc.get("namespace") &&
                    (!same(q.get("owner"), c.get("owner")) ||
                        same(other.get("identity"), c.get("identity"))),
                "CONFLICT")
    return hit
  }

  private fun clearMapping(context: JSONObject?, c: JSONObject, x: JSONObject, e: JSONObject) {
    val b = o(x, "handoffBinding")
    val sc = select(b, "debugSessionId", "moduleId", "namespace")
    val q = debugSession(context, c, sc, true)!!
    val dr = o(context!!, "registry")
    val h =
        j("link" to e.get("link"), "digest" to b.get("digest"), "expiresAt" to b.get("expiresAt"))
    val qMatch = !z(q, "handoff") && same(q.get("handoff"), h)
    if (!z(q, "handoff")) why(qMatch, "CONFLICT")
    val esc = if (z(dr, "handoffEscrow")) null else o(dr, "handoffEscrow")
    val escMatch =
        esc != null &&
            !z(b, "restoreTicket") &&
            same(esc.get("sourceIdentity"), b.get("sourceIdentity")) &&
            esc.get("restoreTicket") == b.get("restoreTicket") &&
            same(esc.get("targetGeneration"), b.get("targetGeneration")) &&
            same(esc.get("eligibleIdentity"), b.get("eligibleIdentity")) &&
            listOf("debugSessionId", "moduleId", "namespace", "digest", "expiresAt").all {
              same(esc.get(it), b.get(it))
            } &&
            esc.get("link") == e.get("link")
    if (esc != null) why(escMatch, "CONFLICT")
    if (b.get("claimId") == o(x, "activeClaim").get("claimId"))
        why(qMatch || escMatch, "COUPLING_REQUIRED")
    else why(z(q, "handoff") && esc == null, "CONFLICT")
    if (!z(x, "registeredScope") && !same(x.get("registeredScope"), sc)) {
      val current = debugSession(context, c, o(x, "registeredScope"), true)!!
      why(z(current, "handoff"), "CONFLICT")
    }
  }

  private fun parts(v: JSONObject, s: Scope, now: Long, next: Long): Pair<JSONObject, JSONObject> {
    exact(v, "record", "episode")
    why(next < MAX, "CAPACITY")
    val e = o(v, "record")
    val ep = o(v, "episode")
    val synthetic =
        j(
            "formatVersion" to 2,
            "purpose" to PURPOSE,
            "platform" to s.platform,
            "appId" to s.appId,
            "inboxInstallation" to s.inboxInstallation,
            "version" to 1,
            "nextIngressSeq" to if (next < MAX) next + 1 else MAX,
            "timeFloor" to now,
            "records" to array(listOf(e)),
            "episodes" to array(listOf(ep)),
            "projection" to NULL)
    validateProjection(synthetic, s)
    why(
        o(e, "state").get("kind") == "pending" &&
            !z(e, "envelope") &&
            n(e, "ingressSeq") == next &&
            n(e, "receivedAt") == now)
    return e to ep
  }

  fun plan(before: JSONObject, op: JSONObject, f: JSONObject, s: Scope): CandidatePlan =
      try {
        scope(s)
        val kind = operation(op)
        facts(f, s)
        validateModel(before, s, kind == OperationKind.MigrateInboxProjectionV1)
        val floor = o(f, "floorEvidence")
        if (z(before, "registry")) {
          why(floor.get("kind") != "unknown", "FLOOR_PROOF_REQUIRED")
          why(floor.get("kind") == "never-created", "FLOOR_MISMATCH")
        } else {
          why(floor.get("kind") != "unknown", "FLOOR_PROOF_REQUIRED")
          why(
              floor.get("kind") == "present" &&
                  same(floor.get("version"), o(before, "registry").get("version")) &&
                  floor.get("digest") == h(before.get("registry")),
              "FLOOR_MISMATCH")
        }
        val after = copy(before)
        val inbox = o(after, "inbox")
        var registry = if (z(after, "registry")) null else o(after, "registry")
        val now = maxOf(n(inbox, "timeFloor"), n(f, "effectiveNow"))
        var coupling = "none"
        fun cur(): JSONObject {
          why(!z(f, "current"), "STALE_CURRENT")
          return o(f, "current")
        }
        fun rg(): JSONObject {
          why(registry != null, "INELIGIBLE")
          return registry!!
        }
        fun records() = rows(a(rg(), "records"))
        fun entries() = rows(a(inbox, "records"))
        fun find(token: String): JSONObject {
          uuid(token)
          val x = records().find { it.get("deliveryToken") == token }
          why(x != null, "INELIGIBLE")
          return x!!
        }
        fun ingressFor(x: JSONObject): JSONObject {
          val e = entries().find { it.get("deliveryToken") == x.get("deliveryToken") }
          why(
              e != null &&
                  !z(e, "envelope") &&
                  same(e.get("ingressSeq"), x.get("ingressSeq")) &&
                  h(e.get("envelope")) == x.get("envelopeDigest"),
              "INELIGIBLE")
          return e!!
        }
        fun own(x: JSONObject, claimId: String, attempt: Boolean = false): JSONObject {
          uuid(claimId)
          val c = cur()
          why(
              !z(x, "activeClaim") &&
                  o(x, "activeClaim").get("claimId") == claimId &&
                  claimCurrent(o(x, "activeClaim"), c),
              "STALE_CURRENT")
          if (attempt)
              why(
                  op.get("logicalAttemptId") == x.get("deliveryToken") &&
                      x.get("logicalAttemptId") == x.get("deliveryToken"),
                  "REPLAY")
          return c
        }
        fun alive(x: JSONObject) {
          why(now < n(x, "expiresAt"), "EXPIRED")
        }
        fun proof() {
          val r = rg()
          why(
              !z(f, "nativeAdmissionEvidence") && !z(r, "attachLineage") && !z(r, "restoreJournal"),
              "RESTORE_PROOF_REQUIRED")
          val e = o(f, "nativeAdmissionEvidence")
          why(
              same(e.get("lineage"), r.get("attachLineage")) &&
                  same(e.get("restoreJournal"), r.get("restoreJournal")) &&
                  same(e.get("envelopeDigests"), o(r, "restoreJournal").get("adoptable")),
              "RESTORE_PROOF_REQUIRED")
        }
        fun dbg() = if (z(f, "debugContext")) null else o(f, "debugContext")
        when (kind) {
          OperationKind.MigrateLegacySlot -> {
            why(
                registry == null && op.get("inboxInstallation") == s.inboxInstallation,
                "FLOOR_MISMATCH")
            registry =
                j(
                    "schemaVersion" to 1,
                    "version" to 1,
                    "inboxInstallation" to s.inboxInstallation,
                    "adoptedThrough" to 0,
                    "records" to JSONArray(),
                    "restoreJournal" to NULL,
                    "attachLineage" to NULL)
            after.put("registry", registry)
          }
          OperationKind.MigrateInboxProjectionV1 -> {
            inbox.put("formatVersion", 2)
            inbox.put("purpose", PURPOSE)
            inbox.put("projection", NULL)
            for (e in entries()) e.put("envelope", NULL)
          }
          OperationKind.CaptureNative -> {
            val (e, ep) = parts(o(op, "entry"), s, now, n(inbox, "nextIngressSeq"))
            why(n(inbox, "nextIngressSeq") < MAX, "CAPACITY")
            why(
                entries().none {
                  it.get("deliveryToken") == e.get("deliveryToken") ||
                      it.get("episodeId") == e.get("episodeId")
                },
                "REPLAY")
            why(
                o(e, "source").get("kind") != "restore-pending" &&
                    (registry == null ||
                        z(registry!!, "restoreJournal") ||
                        o(registry!!, "restoreJournal").get("status") != "pending"),
                "RESTORE_PROOF_REQUIRED")
            if (o(e, "source").get("kind") == "identity")
                why(same(o(e, "source").get("identity"), cur().get("identity")), "STALE_CURRENT")
            else
                why(
                    z(f, "current") ||
                        (z(o(cur(), "identity"), "accountId") &&
                            n(o(cur(), "identity"), "generation") == 0L),
                    "INELIGIBLE")
            a(inbox, "records").put(copy(e))
            a(inbox, "episodes").put(copy(ep))
            inbox.put("nextIngressSeq", n(inbox, "nextIngressSeq") + 1)
          }
          OperationKind.RecordAttach -> {
            val r = rg()
            val l = o(op, "lineage")
            lineage(l, s)
            val c = cur()
            val old = if (z(r, "attachLineage")) null else o(r, "attachLineage")
            if (old != null &&
                old.get("bootId") == l.get("bootId") &&
                old.get("realmId") == l.get("realmId")) {
              why(same(old, l), "CONFLICT")
            } else {
              why(
                  z(l, "firstRestoreTicket") &&
                      n(l, "ingressCutoffSeq") == n(inbox, "nextIngressSeq") - 1 &&
                      l.get("bootId") == o(c, "fence").get("bootId") &&
                      l.get("realmId") == o(c, "fence").get("realmId") &&
                      same(l.get("attachedIdentity"), c.get("identity")),
                  "STALE_CURRENT")
              if (old != null) {
                why(
                    !z(inbox, "projection") && same(inbox.get("projection"), projection(r)),
                    "RESTORE_PROOF_REQUIRED")
                if (!z(r, "restoreJournal")) {
                  val q = o(r, "restoreJournal")
                  why(q.get("status") != "pending", "RESTORE_PROOF_REQUIRED")
                  for (tu in rows(a(q, "adoptable"))) {
                    val x = records().find { it.get("deliveryToken") == tu.get("deliveryToken") }
                    why(
                        x != null &&
                            same(x.get("ingressSeq"), tu.get("ingressSeq")) &&
                            x.get("envelopeDigest") == tu.get("envelopeDigest") &&
                            if (q.get("status") == "committed")
                                same(x.get("eligibleIdentity"), q.get("eligibleIdentity"))
                            else x.get("state") in terminal,
                        "RESTORE_PROOF_REQUIRED")
                  }
                  why(
                      records().none {
                        !z(it, "handoffBinding") &&
                            o(it, "handoffBinding").get("restoreTicket") ==
                                q.get("restoreTicket") &&
                            o(it, "handoffBinding").get("status") in setOf("registered", "eligible")
                      },
                      "COUPLING_REQUIRED")
                }
              }
              r.put("attachLineage", copy(l))
              r.put("restoreJournal", NULL)
            }
          }
          OperationKind.BeginFirstRestore -> {
            val r = rg()
            val q = o(op, "journal")
            journal(q, s)
            val c = cur()
            why(
                !z(r, "attachLineage") &&
                    z(o(r, "attachLineage"), "firstRestoreTicket") &&
                    z(r, "restoreJournal"),
                "REPLAY")
            val l = o(r, "attachLineage")
            why(
                q.get("status") == "pending" &&
                    q.get("bootId") == l.get("bootId") &&
                    q.get("realmId") == l.get("realmId") &&
                    q.get("bootId") == o(c, "fence").get("bootId") &&
                    q.get("realmId") == o(c, "fence").get("realmId") &&
                    same(q.get("sourceIdentity"), l.get("attachedIdentity")) &&
                    same(q.get("sourceIdentity"), c.get("identity")) &&
                    n(q, "beginIngressSeq") == n(inbox, "nextIngressSeq") - 1,
                "RESTORE_PROOF_REQUIRED")
            val eligible =
                entries().mapNotNull { e ->
                  adoption(
                      e,
                      records().find { it.get("deliveryToken") == e.get("deliveryToken") },
                      q,
                      now)
                }
            why(same(array(eligible), q.get("adoptable")), "RESTORE_PROOF_REQUIRED")
            for (x in records()) if (!z(x, "handoffBinding")) {
              val b = o(x, "handoffBinding")
              if (b.get("status") == "registered" &&
                  same(b.get("sourceIdentity"), q.get("sourceIdentity"))) {
                why(
                    z(x, "executionBoundary") &&
                        z(x, "outcome") &&
                        z(b, "restoreTicket") &&
                        now < n(b, "expiresAt"),
                    "CONFLICT")
                b.put("restoreTicket", q.get("restoreTicket"))
                b.put("targetGeneration", q.get("targetGeneration"))
              }
            }
            l.put("firstRestoreTicket", q.get("restoreTicket"))
            r.put("restoreJournal", copy(q))
            coupling = "transition"
          }
          OperationKind.AppendTicketBoundIngress -> {
            val r = rg()
            proof()
            val q = o(r, "restoreJournal")
            why(q.get("status") == "pending", "REPLAY")
            val c = cur()
            why(
                o(c, "fence").get("bootId") == q.get("bootId") &&
                    o(c, "fence").get("realmId") == q.get("realmId") &&
                    same(c.get("identity"), q.get("sourceIdentity")),
                "STALE_CURRENT")
            val (e, ep) = parts(o(op, "entry"), s, now, n(inbox, "nextIngressSeq"))
            why(n(inbox, "nextIngressSeq") < MAX, "CAPACITY")
            why(o(e, "source").get("kind") == "restore-pending", "RESTORE_PROOF_REQUIRED")
            sourceOf(e, q, null)
            why(
                entries().none {
                  it.get("deliveryToken") == e.get("deliveryToken") ||
                      it.get("episodeId") == e.get("episodeId")
                },
                "REPLAY")
            a(inbox, "records").put(copy(e))
            a(inbox, "episodes").put(copy(ep))
            inbox.put("nextIngressSeq", n(inbox, "nextIngressSeq") + 1)
            a(q, "adoptable")
                .put(
                    j(
                        "deliveryToken" to e.get("deliveryToken"),
                        "ingressSeq" to e.get("ingressSeq"),
                        "envelopeDigest" to h(e.get("envelope")),
                        "sourceState" to "pending"))
            coupling = "transition"
          }
          // Internal pure S0+I1 split capture/adoption; none of these facts is native authority.
          OperationKind.CaptureTicketBoundIngress -> {
            val r = rg()
            proof()
            val q = o(r, "restoreJournal")
            why(q.get("status") == "pending", "REPLAY")
            val c = cur()
            why(
                o(c, "fence").get("bootId") == q.get("bootId") &&
                    o(c, "fence").get("realmId") == q.get("realmId") &&
                    same(c.get("identity"), q.get("sourceIdentity")),
                "STALE_CURRENT")
            val (e, ep) = parts(o(op, "entry"), s, now, n(inbox, "nextIngressSeq"))
            why(o(e, "source").get("kind") == "restore-pending", "RESTORE_PROOF_REQUIRED")
            sourceOf(e, q, null)
            why(
                entries().none {
                  it.get("deliveryToken") == e.get("deliveryToken") ||
                      it.get("episodeId") == e.get("episodeId")
                },
                "REPLAY")
            a(inbox, "records").put(copy(e))
            a(inbox, "episodes").put(copy(ep))
            inbox.put("nextIngressSeq", n(inbox, "nextIngressSeq") + 1)
            coupling = "transition"
          }
          OperationKind.AdoptDurableTicketBoundIngress -> {
            val r = rg()
            proof()
            val q = o(r, "restoreJournal")
            why(q.get("status") == "pending", "REPLAY")
            id(op.get("restoreTicket"))
            why(op.get("restoreTicket") == q.get("restoreTicket"), "RESTORE_PROOF_REQUIRED")
            val c = cur()
            why(
                o(c, "fence").get("bootId") == q.get("bootId") &&
                    o(c, "fence").get("realmId") == q.get("realmId") &&
                    same(c.get("identity"), q.get("sourceIdentity")),
                "STALE_CURRENT")
            val requested = rows(a(op, "tuples"))
            check(requested.isNotEmpty())
            cap(requested.size <= 128)
            val tokens = mutableSetOf<String>()
            var previous = 0L
            val additions = mutableListOf<JSONObject>()
            val existing = rows(a(q, "adoptable"))
            for (t in requested) {
              exact(t, "deliveryToken", "ingressSeq", "envelopeDigest")
              uuid(t.get("deliveryToken"))
              hex(t.get("envelopeDigest"))
              val seq = n(t, "ingressSeq", 1)
              check(seq > previous && tokens.add(t.getString("deliveryToken")))
              previous = seq
              val e = entries().find { it.get("deliveryToken") == t.get("deliveryToken") }
              why(e != null, "RESTORE_PROOF_REQUIRED")
              e!!
              why(
                  !z(e, "envelope") &&
                      same(e.get("ingressSeq"), t.get("ingressSeq")) &&
                      h(e.get("envelope")) == t.get("envelopeDigest") &&
                      seq > n(q, "beginIngressSeq") &&
                      seq < n(inbox, "nextIngressSeq"),
                  "RESTORE_PROOF_REQUIRED")
              why(o(e, "state").get("kind") == "pending" && n(e, "expiresAt") > now, "EXPIRED")
              why(records().none { it.get("deliveryToken") == t.get("deliveryToken") }, "REPLAY")
              why(o(e, "source").get("kind") == "restore-pending", "RESTORE_PROOF_REQUIRED")
              sourceOf(e, q, null)
              val full =
                  j(
                      "deliveryToken" to t.get("deliveryToken"),
                      "ingressSeq" to t.get("ingressSeq"),
                      "envelopeDigest" to t.get("envelopeDigest"),
                      "sourceState" to "pending")
              val old = existing.find { it.get("deliveryToken") == t.get("deliveryToken") }
              if (old == null) additions.add(full) else why(same(old, full), "CONFLICT")
            }
            val source =
                j(
                    "kind" to "restore-pending",
                    "sourceIdentity" to q.get("sourceIdentity"),
                    "ticket" to q.get("restoreTicket"),
                    "targetGeneration" to q.get("targetGeneration"),
                    "ownerBootId" to q.get("bootId"),
                    "ownerRealmId" to q.get("realmId"))
            for (e in entries()) if (!z(e, "envelope") &&
                n(e, "ingressSeq") > n(q, "beginIngressSeq") &&
                o(e, "state").get("kind") == "pending" &&
                n(e, "expiresAt") > now &&
                same(e.get("source"), source) &&
                records().none { it.get("deliveryToken") == e.get("deliveryToken") } &&
                existing.none { it.get("deliveryToken") == e.get("deliveryToken") })
                why(tokens.contains(e.getString("deliveryToken")), "RESTORE_PROOF_REQUIRED")
            if (additions.isNotEmpty()) {
              cap(existing.size + additions.size <= 128)
              q.put("adoptable", array((existing + additions).sortedBy { n(it, "ingressSeq") }))
            }
            coupling = "transition"
          }
          OperationKind.CommitFirstRestore -> {
            val r = rg()
            proof()
            val q = o(r, "restoreJournal")
            val l = o(r, "attachLineage")
            val c = cur()
            val eligible = o(op, "eligibleIdentity")
            identity(eligible, s)
            why(
                q.get("status") == "pending" &&
                    q.get("restoreTicket") == op.get("restoreTicket") &&
                    l.get("firstRestoreTicket") == q.get("restoreTicket") &&
                    l.get("bootId") == q.get("bootId") &&
                    l.get("realmId") == q.get("realmId"),
                "RESTORE_PROOF_REQUIRED")
            why(
                continuity(o(q, "sourceIdentity"), eligible) &&
                    same(c.get("identity"), eligible) &&
                    o(c, "fence").get("bootId") == q.get("bootId") &&
                    o(c, "fence").get("realmId") == q.get("realmId") &&
                    same(o(c, "fence").get("generation"), q.get("targetGeneration")),
                "INELIGIBLE")
            why(
                n(op, "sealedThroughSeq") == n(inbox, "nextIngressSeq") - 1,
                "RESTORE_PROOF_REQUIRED")
            val all =
                entries().mapNotNull { e ->
                  adoption(
                      e,
                      records().find { it.get("deliveryToken") == e.get("deliveryToken") },
                      q,
                      now)
                }
            why(same(array(all), q.get("adoptable")), "RESTORE_PROOF_REQUIRED")
            for (tu in rows(a(q, "adoptable"))) {
              val e = entries().first { it.get("deliveryToken") == tu.get("deliveryToken") }
              var x = records().find { it.get("deliveryToken") == tu.get("deliveryToken") }
              sourceOf(e, q, x)
              if (x == null) {
                x = newRecord(e, q)
                a(r, "records").put(x)
              }
              x.put("eligibleIdentity", copy(eligible))
            }
            r.put("records", array(records().sortedBy { n(it, "ingressSeq") }))
            q.put("status", "committed")
            q.put("sealedThroughSeq", op.get("sealedThroughSeq"))
            q.put("eligibleIdentity", copy(eligible))
            r.put("adoptedThrough", maxOf(n(r, "adoptedThrough"), n(op, "sealedThroughSeq")))
            for (x in records()) if (!z(x, "handoffBinding")) {
              val b = o(x, "handoffBinding")
              if (b.get("restoreTicket") == q.get("restoreTicket") &&
                  b.get("status") == "registered") {
                why(
                    continuity(o(b, "sourceIdentity"), eligible) &&
                        z(x, "executionBoundary") &&
                        z(x, "outcome"),
                    "CONFLICT")
                b.put("eligibleIdentity", copy(eligible))
                b.put("status", "eligible")
              }
            }
            coupling = "transition"
          }
          OperationKind.RetireTransition -> {
            val r = rg()
            proof()
            val q = o(r, "restoreJournal")
            why(
                q.get("status") == "pending" &&
                    q.get("restoreTicket") == op.get("restoreTicket") &&
                    o(r, "attachLineage").get("firstRestoreTicket") == op.get("restoreTicket"),
                "RESTORE_PROOF_REQUIRED")
            q.put("status", "retired")
            q.put("sealedThroughSeq", n(inbox, "nextIngressSeq") - 1)
            q.put("eligibleIdentity", NULL)
            for (tu in rows(a(q, "adoptable"))) {
              val e = entries().find { it.get("deliveryToken") == tu.get("deliveryToken") }
              why(
                  e != null &&
                      !z(e, "envelope") &&
                      h(e.get("envelope")) == tu.get("envelopeDigest") &&
                      same(e.get("ingressSeq"), tu.get("ingressSeq")),
                  "RESTORE_PROOF_REQUIRED")
              var x = records().find { it.get("deliveryToken") == tu.get("deliveryToken") }
              if (x == null) {
                x = newRecord(e!!, q)
                a(r, "records").put(x)
              }
              terminalize(x, "retired", now)
              if (o(e!!, "state").get("kind") == "pending")
                  e.put("state", j("kind" to "retired", "at" to now))
            }
            r.put("records", array(records().sortedBy { n(it, "ingressSeq") }))
            r.put("adoptedThrough", maxOf(n(r, "adoptedThrough"), n(q, "sealedThroughSeq")))
            for (x in records()) if (!z(x, "handoffBinding") &&
                o(x, "handoffBinding").get("restoreTicket") == q.get("restoreTicket") &&
                o(x, "handoffBinding").get("status") in setOf("registered", "eligible"))
                terminalize(x, "retired", now)
            coupling = "transition"
          }
          OperationKind.ClaimNext -> {
            val r = rg()
            val c = cur()
            val claimId = uuid(op.get("newClaimId"))
            val old =
                records().find {
                  it.get("state") == "claimed" &&
                      !z(it, "activeClaim") &&
                      o(it, "activeClaim").get("claimId") == claimId &&
                      claimCurrent(o(it, "activeClaim"), c)
                }
            if (old == null) {
              val x =
                  records().find {
                    it.get("state") == "pending" &&
                        same(it.get("eligibleIdentity"), c.get("identity")) &&
                        n(it, "expiresAt") > now
                  }
              why(x != null, "INELIGIBLE")
              ingressFor(x!!)
              why(
                  records().none {
                    (!z(it, "activeClaim") && o(it, "activeClaim").get("claimId") == claimId) ||
                        (!z(it, "sourceClaim") && o(it, "sourceClaim").get("claimId") == claimId)
                  },
                  "REPLAY")
              x.put("sourceClaim", privateFrom(c, claimId))
              x.put("activeClaim", copy(o(x, "sourceClaim")))
              x.put("state", "claimed")
            }
          }
          OperationKind.ReclaimUndispatchedAfterFirstRestore -> {
            val x = find(t(op, "deliveryToken"))
            val e = ingressFor(x)
            val c = cur()
            val newId = uuid(op.get("newClaimId"))
            alive(x)
            why(
                x.get("state") == "claimed" &&
                    !z(x, "activeClaim") &&
                    !z(x, "sourceClaim") &&
                    z(x, "logicalAttemptId") &&
                    z(x, "dispatchReceipt") &&
                    z(x, "executionBoundary") &&
                    z(x, "handoffBinding"),
                "REPLAY")
            if (!(o(x, "activeClaim").get("claimId") == newId &&
                claimCurrent(o(x, "activeClaim"), c))) {
              proof()
              val r = rg()
              val q = o(r, "restoreJournal")
              val l = o(r, "attachLineage")
              why(
                  q.get("status") == "committed" &&
                      !z(q, "sealedThroughSeq") &&
                      n(q, "sealedThroughSeq") >= n(e, "ingressSeq") &&
                      q.get("restoreTicket") == l.get("firstRestoreTicket") &&
                      q.get("bootId") == l.get("bootId") &&
                      q.get("realmId") == l.get("realmId") &&
                      q.get("bootId") == o(c, "fence").get("bootId") &&
                      q.get("realmId") == o(c, "fence").get("realmId") &&
                      same(q.get("targetGeneration"), o(c, "identity").get("generation")) &&
                      same(q.get("targetGeneration"), o(c, "fence").get("generation")) &&
                      same(q.get("eligibleIdentity"), c.get("identity")) &&
                      same(x.get("eligibleIdentity"), c.get("identity")) &&
                      continuity(o(q, "sourceIdentity"), o(q, "eligibleIdentity")) &&
                      stable(o(x, "sourceIdentity"), o(q, "sourceIdentity")),
                  "RESTORE_PROOF_REQUIRED")
              why(
                  rows(a(q, "adoptable")).any {
                    it.get("deliveryToken") == x.get("deliveryToken") &&
                        same(it.get("ingressSeq"), x.get("ingressSeq")) &&
                        it.get("envelopeDigest") == x.get("envelopeDigest") &&
                        it.get("sourceState") == "claimed"
                  },
                  "RESTORE_PROOF_REQUIRED")
              why(!z(f, "claimantFenceEvidence"), "RESTORE_PROOF_REQUIRED")
              val ev = o(f, "claimantFenceEvidence")
              why(
                  same(ev.get("previousFence"), o(x, "activeClaim").get("fence")) &&
                      same(ev.get("currentFence"), c.get("fence")),
                  "RESTORE_PROOF_REQUIRED")
              val old = o(ev, "previousFence")
              val nf = o(ev, "currentFence")
              why(
                  old.get("installation") == nf.get("installation") &&
                      old.get("environment") == nf.get("environment") &&
                      listOf("bootId", "realmId", "generation").any {
                        !same(old.get(it), nf.get(it))
                      },
                  "CLAIMANT_ALIVE")
              why(
                  stable(o(o(x, "activeClaim"), "identity"), o(q, "sourceIdentity")) &&
                      n(o(o(x, "activeClaim"), "identity"), "generation") <=
                          n(o(q, "sourceIdentity"), "generation"),
                  "INELIGIBLE")
              why(
                  records().none {
                    (!z(it, "sourceClaim") && o(it, "sourceClaim").get("claimId") == newId) ||
                        (!z(it, "activeClaim") && o(it, "activeClaim").get("claimId") == newId)
                  },
                  "REPLAY")
              x.put("activeClaim", privateFrom(c, newId))
            }
          }
          OperationKind.Consume -> {
            val x = find(t(op, "deliveryToken"))
            own(x, t(op, "claimId"))
            alive(x)
            if (z(x, "dispatchReceipt")) {
              why(x.get("state") == "claimed" && z(x, "logicalAttemptId"), "REPLAY")
              x.put("logicalAttemptId", x.get("deliveryToken"))
              x.put(
                  "dispatchReceipt",
                  j(
                      "logicalAttemptId" to x.get("deliveryToken"),
                      "claimId" to o(x, "activeClaim").get("claimId"),
                      "at" to now))
              x.put("state", "dispatched")
            }
          }
          OperationKind.RegisterDelivery -> {
            val x = find(t(op, "deliveryToken"))
            val c = own(x, t(op, "claimId"), true)
            alive(x)
            val sc = o(op, "scope")
            scopeValue(sc)
            why(
                x.get("state") in setOf("dispatched", "handoff-consumed") &&
                    z(x, "outcome") &&
                    z(x, "executionBoundary"),
                "REPLAY")
            debugSession(dbg(), c, sc, false)
            if (!z(x, "registeredScope")) why(same(x.get("registeredScope"), sc), "CONFLICT")
            else {
              x.put("registeredScope", copy(sc))
              coupling = "register"
            }
          }
          OperationKind.MarkExecuting -> {
            val x = find(t(op, "deliveryToken"))
            val c = own(x, t(op, "claimId"), true)
            alive(x)
            val sc = o(op, "scope")
            scopeValue(sc)
            uuid(op.get("boundaryId"))
            why(
                !z(x, "registeredScope") && same(sc, x.get("registeredScope")) && z(x, "outcome"),
                "COUPLING_REQUIRED")
            val ds = debugSession(dbg(), c, sc, true)!!
            if (z(x, "executionBoundary")) {
              why(
                  z(x, "handoffBinding") ||
                      o(x, "handoffBinding").get("status") == "handoff-consumed",
                  "REPLAY")
              why(
                  records().none {
                    it !== x &&
                        !z(it, "executionBoundary") &&
                        o(o(it, "executionBoundary"), "fence").get("realmId") ==
                            o(c, "fence").get("realmId")
                  },
                  "CONFLICT")
              for (row in rows(a(o(dbg()!!, "registry"), "records"))) for (q in
                  rows(a(row, "sessions"))) why(
                  q === ds || q.get("executionRealmId") != o(c, "fence").get("realmId"), "CONFLICT")
              why(z(ds, "executionRealmId"), "CONFLICT")
              val b = copy(c)
              for (k in listOf("debugSessionId", "moduleId", "namespace")) b.put(k, sc.get(k))
              b.put("deliveryToken", x.get("deliveryToken"))
              b.put("claimId", o(x, "activeClaim").get("claimId"))
              b.put("logicalAttemptId", x.get("deliveryToken"))
              b.put("boundaryId", op.get("boundaryId"))
              x.put("executionBoundary", b)
              x.put("state", "execution-boundary")
              coupling = "mark"
            }
          }
          OperationKind.RegisterHandoff -> {
            val x = find(t(op, "deliveryToken"))
            val c = own(x, t(op, "claimId"), true)
            alive(x)
            val v = o(op, "handoff")
            exact(v, "debugSessionId", "moduleId", "namespace", "link", "digest", "expiresAt")
            scopeValue(select(v, "debugSessionId", "moduleId", "namespace"))
            why(
                x.get("state") in setOf("dispatched", "handoff-persisted") &&
                    !z(x, "registeredScope") &&
                    listOf("debugSessionId", "moduleId", "namespace").all {
                      v.get(it) == o(x, "registeredScope").get(it)
                    } &&
                    z(x, "outcome") &&
                    z(x, "executionBoundary"),
                "REPLAY")
            val e = ingressFor(x)
            why(
                v.get("link") == e.get("link") &&
                    v.get("digest") == hashString(t(e, "link")) &&
                    n(v, "expiresAt", 1) <= n(x, "expiresAt") &&
                    n(v, "expiresAt") > now &&
                    n(v, "expiresAt") - now <= MAX_TTL)
            debugSession(dbg(), c, o(x, "registeredScope"), true)
            if (!z(x, "handoffBinding")) {
              val b = o(x, "handoffBinding")
              why(
                  b.get("status") == "registered" &&
                      z(b, "restoreTicket") &&
                      b.get("digest") == v.get("digest") &&
                      same(b.get("expiresAt"), v.get("expiresAt")),
                  "REPLAY")
            } else {
              why(
                  records().none {
                    it !== x &&
                        !z(it, "handoffBinding") &&
                        o(it, "handoffBinding").get("status") in setOf("registered", "eligible")
                  },
                  "CONFLICT")
              val b = select(o(x, "registeredScope"), "debugSessionId", "moduleId", "namespace")
              for (k in listOf("deliveryToken", "logicalAttemptId")) b.put(
                  k, x.get("deliveryToken"))
              b.put("claimId", o(x, "activeClaim").get("claimId"))
              b.put("sourceIdentity", copy(o(c, "identity")))
              b.put("digest", v.get("digest"))
              b.put("expiresAt", v.get("expiresAt"))
              for (k in listOf("restoreTicket", "targetGeneration", "eligibleIdentity")) b.put(
                  k, NULL)
              b.put("status", "registered")
              x.put("handoffBinding", b)
              x.put("state", "handoff-persisted")
              coupling = "register-handoff"
            }
          }
          OperationKind.ConsumeHandoff -> {
            rg()
            val c = cur()
            val newId = uuid(op.get("newClaimId"))
            val eligible =
                records().filter {
                  !z(it, "handoffBinding") &&
                      o(it, "handoffBinding").get("status") == "eligible" &&
                      same(o(it, "handoffBinding").get("eligibleIdentity"), c.get("identity"))
                }
            if (eligible.isEmpty()) {
              why(
                  records().any {
                    !z(it, "handoffBinding") &&
                        o(it, "handoffBinding").get("status") == "handoff-consumed" &&
                        stable(o(o(it, "handoffBinding"), "eligibleIdentity"), o(c, "identity")) &&
                        n(o(o(it, "handoffBinding"), "eligibleIdentity"), "generation") <=
                            n(o(c, "identity"), "generation")
                  },
                  "INELIGIBLE")
            } else {
              why(eligible.size == 1, "CONFLICT")
              val x = eligible[0]
              val b = o(x, "handoffBinding")
              alive(x)
              why(
                  n(b, "expiresAt") > now &&
                      z(x, "outcome") &&
                      z(x, "executionBoundary") &&
                      !z(x, "dispatchReceipt"),
                  "EXPIRED")
              proof()
              val r = rg()
              val q = o(r, "restoreJournal")
              val l = o(r, "attachLineage")
              why(
                  q.get("status") == "committed" &&
                      q.get("restoreTicket") == b.get("restoreTicket") &&
                      l.get("firstRestoreTicket") == b.get("restoreTicket") &&
                      same(q.get("targetGeneration"), b.get("targetGeneration")) &&
                      q.get("bootId") == o(c, "fence").get("bootId") &&
                      q.get("realmId") == o(c, "fence").get("realmId") &&
                      same(q.get("eligibleIdentity"), c.get("identity")) &&
                      continuity(o(b, "sourceIdentity"), o(c, "identity")),
                  "RESTORE_PROOF_REQUIRED")
              debugSession(dbg(), c, select(b, "debugSessionId", "moduleId", "namespace"), false)
              val dr = o(dbg()!!, "registry")
              why(!z(dr, "handoffEscrow"), "COUPLING_REQUIRED")
              val esc = o(dr, "handoffEscrow")
              val e = ingressFor(x)
              why(
                  esc.get("restoreTicket") == b.get("restoreTicket") &&
                      same(esc.get("sourceIdentity"), b.get("sourceIdentity")) &&
                      same(esc.get("eligibleIdentity"), c.get("identity")) &&
                      same(esc.get("targetGeneration"), b.get("targetGeneration")) &&
                      listOf("debugSessionId", "moduleId", "namespace", "digest", "expiresAt").all {
                        same(esc.get(it), b.get(it))
                      } &&
                      esc.get("link") == e.get("link") &&
                      esc.get("digest") == hashString(t(e, "link")),
                  "COUPLING_REQUIRED")
              why(
                  records().none {
                    (!z(it, "sourceClaim") && o(it, "sourceClaim").get("claimId") == newId) ||
                        (!z(it, "activeClaim") && o(it, "activeClaim").get("claimId") == newId)
                  },
                  "REPLAY")
              x.put("activeClaim", privateFrom(c, newId))
              x.put("eligibleIdentity", copy(o(c, "identity")))
              x.put("registeredScope", NULL)
              x.put("state", "handoff-consumed")
              b.put("status", "handoff-consumed")
              coupling = "consume-handoff"
            }
          }
          OperationKind.ClearHandoff -> {
            val x = find(t(op, "deliveryToken"))
            val c = own(x, t(op, "claimId"), true)
            hex(op.get("digest"))
            why(
                !z(x, "handoffBinding") && o(x, "handoffBinding").get("digest") == op.get("digest"),
                "CONFLICT")
            val b = o(x, "handoffBinding")
            if (!z(x, "outcome"))
                why(
                    o(x, "outcome").get("kind") == "cancelled" && b.get("status") == "cancelled",
                    "CONFLICT")
            else {
              why(
                  b.get("status") in setOf("registered", "eligible", "handoff-consumed"),
                  "COUPLING_REQUIRED")
              clearMapping(dbg(), c, x, ingressFor(x))
              b.put("status", "cancelled")
              x.put(
                  "outcome",
                  j(
                      "kind" to "cancelled",
                      "claimId" to o(x, "activeClaim").get("claimId"),
                      "at" to now))
              x.put("state", "acknowledged")
              coupling = "clear"
            }
          }
          OperationKind.Ack -> {
            val x = find(t(op, "deliveryToken"))
            own(x, t(op, "claimId"), true)
            why(op.get("outcome") in outcomes)
            if (!z(x, "outcome"))
                why(
                    o(x, "outcome").get("kind") == op.get("outcome") &&
                        o(x, "outcome").get("claimId") == op.get("claimId"),
                    "CONFLICT")
            else {
              if (op.get("outcome") == "module-ready")
                  why(
                      !z(x, "executionBoundary") &&
                          o(x, "executionBoundary").get("claimId") == op.get("claimId"),
                      "CONFLICT")
              why(
                  z(x, "handoffBinding") ||
                      o(x, "handoffBinding").get("status") !in setOf("registered", "eligible"),
                  "COUPLING_REQUIRED")
              x.put(
                  "outcome",
                  j("kind" to op.get("outcome"), "claimId" to op.get("claimId"), "at" to now))
              x.put("state", "acknowledged")
            }
          }
          OperationKind.Expire -> {
            rg()
            val token = uuid(op.get("deliveryToken"))
            val e = entries().find { it.get("deliveryToken") == token }
            why(e != null, "INELIGIBLE")
            why(now >= n(e!!, "expiresAt"), "EXPIRED")
            val x = records().find { it.get("deliveryToken") == token }
            if (x != null) terminalize(x, "expired", now)
            if (o(e, "state").get("kind") == "pending")
                e.put("state", j("kind" to "expired", "at" to now))
          }
          OperationKind.CollectTerminal -> {
            val r = registry
            val token = uuid(op.get("deliveryToken"))
            val e = entries().find { it.get("deliveryToken") == token }
            why(e != null && now >= n(e, "expiresAt"), "EXPIRED")
            val x =
                if (r == null) null
                else rows(a(r, "records")).find { it.get("deliveryToken") == token }
            why(
                o(e!!, "state").get("kind") != "pending" &&
                    (x == null || x.get("state") in terminal),
                "INELIGIBLE")
            if (r == null) {
              why(z(e, "envelope"), "INELIGIBLE")
              why(z(inbox, "projection"), "COUPLING_REQUIRED")
            }
            if (r != null && !z(r, "restoreJournal")) {
              val q = o(r, "restoreJournal")
              if (rows(a(q, "adoptable")).any { it.get("deliveryToken") == token }) {
                why(q.get("status") != "pending", "COUPLING_REQUIRED")
                q.put(
                    "adoptable",
                    array(rows(a(q, "adoptable")).filter { it.get("deliveryToken") != token }))
              }
            }
            if (x == null)
                why(
                    z(inbox, "projection") ||
                        rows(a(o(inbox, "projection"), "records")).none {
                          it.get("deliveryToken") == token
                        },
                    "COUPLING_REQUIRED")
            val d = dbg()
            why(d != null, "COUPLING_REQUIRED")
            val dr = if (z(d!!, "registry")) null else o(d, "registry")
            if (r == null)
                why(
                    a(d, "resourceBindings").length() == 0 &&
                        (dr == null ||
                            z(dr, "handoffEscrow") &&
                                rows(a(dr, "records")).all { a(it, "sessions").length() == 0 }),
                    "COUPLING_REQUIRED")
            if (x != null) {
              val scopes =
                  listOf("registeredScope", "handoffBinding").filter { !z(x, it) }.map { o(x, it) }
              if (scopes.isNotEmpty()) why(dr != null, "COUPLING_REQUIRED")
              for (sc in scopes) {
                why(
                    rows(a(d, "resourceBindings")).none {
                      it.get("namespace") == sc.get("namespace")
                    },
                    "COUPLING_REQUIRED")
                why(
                    rows(a(dr!!, "records")).none { row ->
                      rows(a(row, "sessions")).any { it.get("namespace") == sc.get("namespace") }
                    },
                    "COUPLING_REQUIRED")
              }
              why(
                  dr == null ||
                      z(dr, "handoffEscrow") ||
                      scopes.none {
                        it.get("namespace") == o(dr, "handoffEscrow").get("namespace")
                      },
                  "COUPLING_REQUIRED")
              r!!.put("records", array(rows(a(r, "records")).filter { it !== x }))
            }
            inbox.put("records", array(entries().filter { it !== e }))
            inbox.put(
                "episodes",
                array(
                    rows(a(inbox, "episodes")).filter {
                      it.get("episodeId") != e.get("episodeId")
                    }))
          }
        }
        val regChanged = !same(before.get("registry"), after.get("registry"))
        if (regChanged) {
          val r = rg()
          if (!z(before, "registry")) {
            why(n(o(before, "registry"), "version") < MAX, "CAPACITY")
            r.put("version", n(o(before, "registry"), "version") + 1)
          }
          inbox.put("projection", projection(r))
        }
        val inboxChanged = !same(before.get("inbox"), inbox)
        if (inboxChanged) {
          why(n(o(before, "inbox"), "version") < MAX, "CAPACITY")
          inbox.put("version", n(o(before, "inbox"), "version") + 1)
          inbox.put("timeFloor", now)
        }
        validateModel(after, s)
        val changed = !same(before, after)
        CandidatePlan("candidate-plan", changed, after, if (changed) coupling else "none", null)
      } catch (e: Deny) {
        CandidatePlan("denied", false, null, "none", e.reason)
      } catch (e: Rejected) {
        CandidatePlan(
            "denied", false, null, "none", if (e.code == "E_CAPACITY") "CAPACITY" else "INVALID")
      } catch (_: Exception) {
        CandidatePlan("denied", false, null, "none", "INVALID")
      }

  fun validateRegistrySuccessor(
      before: JSONObject,
      after: JSONObject,
      operation: JSONObject,
      facts: JSONObject,
      s: Scope
  ): CandidatePlan {
    val p = plan(before, operation, facts, s)
    check(p.kind == "candidate-plan" && same(p.after!!.get("registry"), after))
    return p
  }

  fun validateProjectionSuccessor(
      before: JSONObject,
      after: JSONObject,
      operation: JSONObject,
      facts: JSONObject,
      s: Scope
  ): CandidatePlan {
    val p = plan(before, operation, facts, s)
    check(p.kind == "candidate-plan" && same(p.after!!.get("inbox"), after))
    return p
  }

  /**
   * Strict parse helper copied into this new purpose; old private parser bytes and callers remain
   * unchanged. No JSONObject(raw) duplicate-key erasure.
   */
  private class Strict(private val s: String) {
    private var p = 0

    private fun whitespace() {
      while (p < s.length && s[p] in " \n\r\t") p++
    }

    private fun take(c: Char) {
      whitespace()
      check(p < s.length && s[p++] == c)
    }

    fun parse(): Any {
      val v = value(0)
      whitespace()
      check(p == s.length)
      return v
    }

    private fun string(): String {
      take('"')
      val out = StringBuilder()
      while (p < s.length) {
        val c = s[p++]
        if (c == '"') return out.toString().also { stringBytes(it) }
        check(c.code >= 32)
        if (c != '\\') {
          out.append(c)
          continue
        }
        check(p < s.length)
        when (val e = s[p++]) {
          '"',
          '\\',
          '/' -> out.append(e)
          'b' -> out.append('\b')
          'f' -> out.append('\u000c')
          'n' -> out.append('\n')
          'r' -> out.append('\r')
          't' -> out.append('\t')
          'u' -> {
            check(p + 4 <= s.length)
            val h = s.substring(p, p + 4)
            check(h.matches(Regex("[a-fA-F0-9]{4}")))
            out.append(h.toInt(16).toChar())
            p += 4
          }
          else -> invalid()
        }
      }
      invalid()
    }

    private fun value(depth: Int): Any {
      check(depth <= 24)
      whitespace()
      check(p < s.length)
      return when (s[p]) {
        '{' -> {
          p++
          val out = JSONObject()
          val keys = mutableSetOf<String>()
          whitespace()
          if (p < s.length && s[p] == '}') {
            p++
            out
          } else {
            while (true) {
              val key = string()
              check(keys.add(key))
              take(':')
              out.put(key, value(depth + 1))
              whitespace()
              check(p < s.length)
              if (s[p] == '}') {
                p++
                break
              }
              take(',')
            }
            out
          }
        }
        '[' -> {
          p++
          val out = JSONArray()
          whitespace()
          if (p < s.length && s[p] == ']') {
            p++
            out
          } else {
            while (true) {
              out.put(value(depth + 1))
              whitespace()
              check(p < s.length)
              if (s[p] == ']') {
                p++
                break
              }
              take(',')
            }
            out
          }
        }
        '"' -> string()
        't' -> {
          check(s.startsWith("true", p))
          p += 4
          true
        }
        'f' -> {
          check(s.startsWith("false", p))
          p += 5
          false
        }
        'n' -> {
          check(s.startsWith("null", p))
          p += 4
          JSONObject.NULL
        }
        else -> {
          val start = p
          while (p < s.length && s[p] !in ",]} \n\r\t") p++
          val token = s.substring(start, p)
          check(
              token.length in 1..1024 &&
                  token.matches(Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")))
          val n =
              try {
                BigDecimal(token)
              } catch (_: Exception) {
                invalid()
              }
          uint(n)
          n
        }
      }
    }
  }

  /** Synthetic model helpers only; these typed entry points do not mint a native capture lease. */
  fun captureTicketBoundIngress(
      before: JSONObject,
      entry: JSONObject,
      facts: JSONObject,
      s: Scope
  ): CandidatePlan =
      plan(before, j("kind" to "CaptureTicketBoundIngress", "entry" to entry), facts, s)

  fun adoptDurableTicketBoundIngress(
      before: JSONObject,
      restoreTicket: String,
      tuples: JSONArray,
      facts: JSONObject,
      s: Scope
  ): CandidatePlan =
      plan(
          before,
          j(
              "kind" to "AdoptDurableTicketBoundIngress",
              "restoreTicket" to restoreTicket,
              "tuples" to tuples),
          facts,
          s)
}
