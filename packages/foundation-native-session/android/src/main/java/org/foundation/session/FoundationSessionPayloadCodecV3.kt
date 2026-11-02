package org.foundation.session

import org.json.JSONObject
import org.json.JSONArray
import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.UUID

/**
 * Complete native-private retained payload codec. No authority grant, IO, credentials mint,
 * capability, clock, migration execution or default fields.
 */
internal object FoundationSessionPayloadCodecV3 {
  private val stagingPattern = Regex("staging/modules-debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*")
  private val journalPattern = Regex("journals/debug-v2-[A-Za-z0-9][A-Za-z0-9._-]*\\.json")
  private val unicodeEscapePattern = Regex("[a-fA-F0-9]{4}")
  private val numberPattern = Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")

  class Rejected(val code: String) : IllegalArgumentException(code)

  data class Sizes(
      val base: Int,
      val lifecycle: Int,
      val debug: Int,
      val network: Int,
      val receipts: Int,
      val whole: Int
  )

  private const val MAX = 9007199254740991L

  private fun fail(): Nothing = throw Rejected("E_INVALID_REQUEST")

  private fun check(v: Boolean) {
    if (!v) fail()
  }

  private fun cap(v: Boolean) {
    if (!v) throw Rejected("E_IDENTITY_METADATA_CAPACITY")
  }

  private fun obj(v: Any?): JSONObject = v as? JSONObject ?: fail()

  private fun arr(v: Any?): JSONArray = v as? JSONArray ?: fail()

  private fun text(v: Any?): String = v as? String ?: fail()

  private fun exact(v: JSONObject, vararg keys: String) {
    check(v.keys().asSequence().toSet() == keys.toSet())
  }

  private fun nul(v: Any?) = v === JSONObject.NULL

  // These exact ASCII languages are hot in retained payload validation. Keep
  // validation at the original call sites (and preserve their failure order),
  // while avoiding Android ICU MatcherNative allocation for every digest/id.
  private fun asciiAlphanumeric(c: Char): Boolean = c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9'

  private fun asciiIdentifier(value: String, colon: Boolean): Boolean {
    if (value.length !in 1..256 || !asciiAlphanumeric(value[0])) return false
    for (i in 1 until value.length) {
      val c = value[i]
      if (!asciiAlphanumeric(c) && c != '.' && c != '_' && c != '-' && !(colon && c == ':'))
          return false
    }
    return true
  }

  private fun asciiDigest(value: String): Boolean {
    if (value.length != 64) return false
    for (c in value) if (c !in 'a'..'f' && c !in '0'..'9') return false
    return true
  }

  private fun id(v: Any?): String =
      text(v).also {
        check(asciiIdentifier(it, true))
      }

  private fun segment(v: Any?): String =
      text(v).also {
        check(asciiIdentifier(it, false) && it != "." && it != "..")
      }

  private fun digest(v: Any?): String =
      text(v).also {
        check(asciiDigest(it))
      }

  private fun bool(v: Any?): Boolean = v as? Boolean ?: fail()

  private fun integer(v: Any?, min: Long = 0): Long {
    check(v is Number)
    val n =
        try {
          BigDecimal(v.toString())
        } catch (_: Exception) {
          fail()
        }
    check(
        n >= BigDecimal.valueOf(min) &&
            n <= BigDecimal.valueOf(MAX) &&
            n.stripTrailingZeros().scale() <= 0)
    return n.toLong()
  }

  private val envs = setOf("development", "staging", "production")
  private val domains = setOf("debug", "image", "storage", "network")

  private fun env(v: Any?): String =
      text(v).also {
        check(it in envs)
      }

  private fun version(v: Any?, n: Long) {
    check(integer(v) == n)
  }

  private fun json(v: Any): ByteArray =
      when (v) {
        is JSONObject -> v.toString()
        is JSONArray -> v.toString()
        else -> fail()
      }.toByteArray(Charsets.UTF_8)

  private fun same(a: Any?, b: Any?): Boolean =
      when {
        a is Number && b is Number -> integer(a, -1) == integer(b, -1)
        a is JSONObject && b is JSONObject ->
            a.keys().asSequence().toSet() == b.keys().asSequence().toSet() &&
                a.keys().asSequence().all {
                  same(a.get(it), b.get(it))
                }
        a is JSONArray && b is JSONArray ->
            a.length() == b.length() &&
                (0 until a.length()).all {
                  same(a.get(it), b.get(it))
                }
        else -> a == b
      }

  private fun tree(v: Any?, depth: Int = 0) {
    check(depth <= 64)
    when (v) {
      is JSONObject ->
          v.keys().asSequence().forEach {
            tree(it, depth + 1)
            tree(v.get(it), depth + 1)
          }
      is JSONArray ->
          (0 until v.length()).forEach {
            tree(v.get(it), depth + 1)
          }
      is String -> {
        var i = 0
        while (i < v.length) {
          val c = v[i++]
          if (c.isHighSurrogate()) {
            check(i < v.length && v[i].isLowSurrogate())
            i++
          } else check(!c.isLowSurrogate())
        }
      }
      is Number -> integer(v, -1)
      is Boolean -> Unit
      else -> check(nul(v))
    }
  }

  private class Validator(val app: String, val installation: String) {
    init {
      id(app)
      id(installation)
    }

    fun fence(f: JSONObject) {
      exact(f, "installation", "bootId", "realmId", "environment", "generation", "revision")
      check(id(f.get("installation")) == installation)
      id(f.get("bootId"))
      id(f.get("realmId"))
      env(f.get("environment"))
      integer(f.get("generation"))
      integer(f.get("revision"))
    }

    fun identity(i: JSONObject) {
      exact(i, "installation", "appId", "environment", "accountId", "generation")
      check(id(i.get("installation")) == installation && id(i.get("appId")) == app)
      env(i.get("environment"))
      if (!nul(i.get("accountId"))) id(i.get("accountId"))
      integer(i.get("generation"))
    }

    fun publicState(s: JSONObject) {
      exact(s, "fence", "phase", "accountId", "expiresAt", "cleanupPending")
      fence(obj(s.get("fence")))
      val p = text(s.get("phase"))
      check(p in setOf("anonymous", "authenticated", "transitioning", "blocked"))
      val pending = bool(s.get("cleanupPending"))
      if (p == "authenticated") {
        id(s.get("accountId"))
        integer(s.get("expiresAt"))
        check(!pending)
      } else {
        check(nul(s.get("accountId")) && nul(s.get("expiresAt")))
        if (p == "anonymous") check(!pending)
      }
    }

    fun credentials(c: JSONObject) {
      val keys = c.keys().asSequence().toSet()
      check(
          keys == setOf("accessToken", "expiresAt") ||
              keys == setOf("accessToken", "expiresAt", "refreshToken"))
      for (k in listOf("accessToken", "refreshToken")) if (c.has(k)) {
        val t = text(c.get(k))
        check(
            t.length in 1..16384 &&
                t.all {
                  it.code in 0x21..0x7e
                })
      }

      integer(c.get("expiresAt"))
    }

    private fun coverage(c: JSONObject) {
      exact(c, "coverageId", "startGeneration", "retiredThrough")
      id(c.get("coverageId"))
      val start = integer(c.get("startGeneration"))
      check(integer(c.get("retiredThrough"), -1) >= start - 1)
    }

    fun enrollment(e: JSONObject) {
      exact(e, "coverageId", "environment", "startGeneration")
      id(e.get("coverageId"))
      env(e.get("environment"))
      integer(e.get("startGeneration"))
    }

    fun confirmations(m: JSONObject, complete: Boolean) {
      val ks = m.keys().asSequence().toSet()
      check(
          if (complete) ks == domains
          else
              ks.all {
                it in domains
              })
      val ids = mutableSetOf<String>()
      ks.forEach {
        val c = obj(m.get(it))
        exact(c, "coverageId", "headRevision", "basis")
        check(ids.add(id(c.get("coverageId"))))
        integer(c.get("headRevision"))
        check(text(c.get("basis")) in setOf("physical", "covered-empty", "retired-range"))
      }
    }

    private fun floor(v: Any?) {
      if (nul(v)) return
      val f = obj(v)
      exact(f, "version", "digest")
      check(integer(f.get("version")) > 0)
      digest(f.get("digest"))
    }

    fun asset(a: JSONObject) {
      exact(
          a,
          "sourceVersion",
          "sourceSessionCipherHash",
          "sourceSetDigest",
          "sourceCount",
          "sourceFloors",
          "formatVersion",
          "purpose",
          "installation",
          "appId",
          "domain",
          "assetId",
          "cipherHash")
      version(a.get("sourceVersion"), 2)
      version(a.get("formatVersion"), 1)
      check(
          a.get("purpose") == "network-legacy-negative-v3" &&
              a.get("domain") == "network" &&
              id(a.get("installation")) == installation &&
              id(a.get("appId")) == app)
      id(a.get("assetId"))
      listOf("sourceSessionCipherHash", "sourceSetDigest", "cipherHash").forEach {
        digest(a.get(it))
      }

      check(integer(a.get("sourceCount")) <= 12000)
      val f = obj(a.get("sourceFloors"))
      check(f.get("platform") == "android")
      exact(f, "platform", "network", "debug", "commit")
      listOf("network", "debug", "commit").forEach {
        floor(f.get(it))
      }
      if (!nul(f.get("network")))
          check(obj(f.get("network")).get("digest") == a.get("sourceSetDigest"))
      if (!nul(f.get("commit")))
          check(obj(f.get("commit")).get("digest") == a.get("sourceSessionCipherHash"))
    }

    private fun path(v: Any?, limit: Int = 256): String =
        text(v).also { p ->
          check(
              p.length in 1..limit &&
                  !p.contains('\\') &&
                  !p.contains('%') &&
                  !p.startsWith('/') &&
                  p.none {
                    it.code < 32 || it.code == 127
                  } &&
                  p.split('/').all {
                    it.isNotEmpty() && it != "." && it != ".."
                  })
        }

    private fun namespace(s: JSONObject): String {
      val expected = "debug/${segment(s.get("debugSessionId"))}/${segment(s.get("moduleId"))}"
      check(path(s.get("namespace")) == expected)
      return expected
    }

    private fun hash(s: String) =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)).joinToString(
            "") {
              "%02x".format(it)
            }

    private fun handoff(h: JSONObject) {
      exact(h, "link", "digest", "expiresAt")
      val l = text(h.get("link"))
      check(
          l.length in 1..16384 &&
              l.startsWith("foundation-debug://session?url=") &&
              l.codePoints().allMatch {
                Character.getType(it) != Character.CONTROL.toInt() &&
                    Character.getType(it) != Character.FORMAT.toInt()
              })
      check(digest(h.get("digest")) == hash(l))
      check(integer(h.get("expiresAt")) > 0)
    }

    fun resourceHead(h: JSONObject, domain: String, life: JSONObject, state: JSONObject) {
      tree(h)
      head(h, domain, life, state)
    }

    fun head(h: JSONObject, domain: String, life: JSONObject, state: JSONObject) {
      check(domain in domains)
      cap(json(h).size <= 1048576)
      exact(
          h,
          "formatVersion",
          "domain",
          "installation",
          "appId",
          "revision",
          "environments",
          "live",
          "legacy",
          "references")
      version(h.get("formatVersion"), 3)
      check(
          h.get("domain") == domain &&
              id(h.get("installation")) == installation &&
              id(h.get("appId")) == app)
      integer(h.get("revision"))
      val environments = obj(h.get("environments"))
      val currentEnv = obj(state.get("fence")).getString("environment")
      val generation = integer(obj(state.get("fence")).get("generation"))
      val ids = mutableSetOf<String>()
      environments.keys().forEach { e ->
        check(e in envs)
        val c = obj(environments.get(e))
        coverage(c)
        check(ids.add(c.getString("coverageId")))
        check(
            integer(c.get("startGeneration")) <= generation &&
                integer(c.get("retiredThrough"), -1) < generation &&
                integer(c.get("retiredThrough"), -1) <=
                    integer(life.get("producerClosedThrough"), -1))
      }
      val enrollment = obj(life.get("enrollment"))
      if (enrollment.has(domain)) {
        val e = obj(enrollment.get(domain))
        val c = obj(environments.get(currentEnv))
        check(
            e.get("coverageId") == c.get("coverageId") &&
                same(e.get("startGeneration"), c.get("startGeneration")) &&
                e.get("environment") == currentEnv)
      }
      val identityKeys = mutableSetOf<String>()
      val rowGenerations = mutableSetOf<String>()
      val namespaces = mutableSetOf<String>()
      val stages = mutableSetOf<String>()
      val journals = mutableSetOf<String>()
      val owners = mutableMapOf<String, String>()
      val debugSources = mutableListOf<Pair<JSONObject, JSONObject>>()
      for (kind in listOf("live", "legacy")) {
        val rows = arr(h.get(kind))
        cap(rows.length() <= 256)
        for (n in 0 until rows.length()) {
          val r = obj(rows.get(n))
          if (kind == "live") exact(r, "identity", "status", "payload")
          else {
            exact(r, "identity", "status", "payload", "sourceVersion", "sourceDigest")
            version(r.get("sourceVersion"), 2)
            digest(r.get("sourceDigest"))
          }

          val identity = obj(r.get("identity"))
          identity(identity)
          val e = identity.getString("environment")
          val g = integer(identity.get("generation"))
          check(g <= generation)
          val key =
              listOf("installation", "appId", "environment", "accountId", "generation")
                  .map {
                    identity.get(it).toString()
                  }
                  .joinToString("\u0000")
          check(identityKeys.add(key) && rowGenerations.add("$e:$g"))
          val status = text(r.get("status"))
          check(status in setOf("prepared", "retiring", "completed"))
          if (kind == "live") {
            val c = obj(environments.get(e))
            check(
                g >= integer(c.get("startGeneration")) && g > integer(c.get("retiredThrough"), -1))
          }
          val payload = obj(r.get("payload"))
          if (domain == "network") exact(payload)
          else if (domain == "image") {
            exact(payload, "namespace", "temporaryFiles")
            val ns = path(payload.get("namespace"), 4096)
            if (status != "completed") check(namespaces.add(ns))
            val temporary = arr(payload.get("temporaryFiles"))
            cap(temporary.length() <= 256)
            val own = mutableSetOf<String>()
            for (k in 0 until temporary.length()) {
              val file = path(temporary.get(k), 4096)
              check(file.startsWith(ns + "/") && own.add(file) && stages.add(file))
            }
            if (status == "completed") check(temporary.length() == 0)
          } else if (domain == "storage") {
            exact(payload, "accountEpoch", "scopes", "writes")
            val epoch = id(payload.get("accountEpoch"))
            if (status != "completed") check(namespaces.add(epoch))
            val scopes = arr(payload.get("scopes"))
            cap(scopes.length() <= 4096)
            val modules = mutableSetOf<String>()
            val paths = mutableSetOf<String>()
            for (k in 0 until scopes.length()) {
              val scope = obj(scopes.get(k))
              exact(scope, "moduleId", "path")
              check(
                  modules.add(segment(scope.get("moduleId"))) &&
                      paths.add(path(scope.get("path"), 4096)))
            }
            val writes = arr(payload.get("writes"))
            cap(writes.length() <= 64)
            val transactions = mutableSetOf<String>()
            val writePaths = mutableSetOf<String>()
            for (k in 0 until writes.length()) {
              val write = obj(writes.get(k))
              exact(write, "id", "moduleId", "temp", "target", "backup")
              check(
                  transactions.add(id(write.get("id"))) &&
                      segment(write.get("moduleId")) in modules)
              val temp = path(write.get("temp"), 4096)
              val target = path(write.get("target"), 4096)
              check(
                  temp != target &&
                      target in paths &&
                      writePaths.add(temp) &&
                      writePaths.add(target))
              if (!nul(write.get("backup"))) {
                val backup = path(write.get("backup"), 4096)
                check(backup != temp && backup != target && writePaths.add(backup))
              }
            }
            if (status == "completed") check(scopes.length() == 0 && writes.length() == 0)
          } else {
            exact(payload, "sessions")
            val sessions = arr(payload.get("sessions"))
            cap(sessions.length() <= 64)
            val sessionIds = mutableSetOf<String>()
            for (j in 0 until sessions.length()) {
              val s = obj(sessions.get(j))
              exact(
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
              val ns = namespace(s)
              debugSources.add(identity to s)
              check(sessionIds.add(s.getString("debugSessionId")))
              val owner = obj(s.get("owner"))
              exact(owner, "moduleId", "sessionId")
              id(owner.get("moduleId"))
              id(owner.get("sessionId"))
              if (status != "completed") {
                check(namespaces.add(ns))
                val ownerKey = owner.getString("moduleId") + "\u0000" + owner.getString("sessionId")
                check(owners[ownerKey] == null || owners[ownerKey] == key)
                owners[ownerKey] = key
              }

              id(s.get("creatorRealmId"))
              if (!nul(s.get("executionRealmId"))) id(s.get("executionRealmId"))
              val ss = arr(s.get("stages"))
              cap(ss.length() <= 256)
              val ownStages = mutableSetOf<String>()
              for (k in 0 until ss.length()) {
                val st = path(ss.get(k))
                check(st.matches(stagingPattern) && ownStages.add(st) && stages.add(st))
              }

              val repairs = arr(s.get("repairs"))
              cap(repairs.length() <= 256)
              for (k in 0 until repairs.length()) {
                val rp = obj(repairs.get(k))
                exact(rp, "journal", "stage", "target", "quarantine")
                val journal = path(rp.get("journal"))
                check(journal.matches(journalPattern) && journals.add(journal))
                check(
                    ownStages.contains(path(rp.get("stage"))) &&
                        path(rp.get("quarantine")) ==
                            "quarantine/" +
                                journal.removePrefix("journals/").removeSuffix(".json") &&
                        path(rp.get("target"), 331)
                            .matches(Regex(Regex.escape("installed/$ns/") + "[a-f0-9]{64}")))
              }

              if (!nul(s.get("handoff"))) handoff(obj(s.get("handoff")))
            }
          }
        }
      }
      val ref = obj(h.get("references"))
      if (domain == "network") {
        exact(ref, "legacyNegative")
        if (!nul(ref.get("legacyNegative"))) asset(obj(ref.get("legacyNegative")))
      } else if (domain == "storage") exact(ref)
      else if (domain == "image") {
        exact(ref, "selection")
        if (!nul(ref.get("selection"))) {
          val selected = obj(ref.get("selection"))
          identity(selected)
          check(
              listOf("live", "legacy").any { kind ->
                val rows = arr(h.get(kind))
                (0 until rows.length()).any { i ->
                  val row = obj(rows.get(i))
                  same(row.get("identity"), selected) && row.get("status") != "completed"
                }
              })
        }
      } else {
        exact(ref, "handoffEscrow")
        if (!nul(ref.get("handoffEscrow"))) {
          val es = obj(ref.get("handoffEscrow"))
          exact(
              es,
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
          identity(obj(es.get("sourceIdentity")))
          namespace(es)
          id(es.get("restoreTicket"))
          val source = obj(es.get("sourceIdentity"))
          check(
              debugSources.any { (identity, session) ->
                same(source, identity) &&
                    listOf("debugSessionId", "moduleId", "namespace").all {
                      same(session.get(it), es.get(it))
                    }
              })
          val target = integer(es.get("targetGeneration"))
          check(
              target > integer(source.get("generation")) &&
                  source.get("environment") == currentEnv &&
                  target <= generation)
          if (!nul(es.get("eligibleIdentity"))) {
            val eligible = obj(es.get("eligibleIdentity"))
            identity(eligible)
            check(integer(eligible.get("generation")) == target)
            listOf("installation", "appId", "environment", "accountId").forEach {
              check(same(source.get(it), eligible.get(it)))
            }
          }

          handoff(
              JSONObject()
                  .put("link", es.get("link"))
                  .put("digest", es.get("digest"))
                  .put("expiresAt", es.get("expiresAt")))
        }
      }
    }

    fun result(r: JSONObject): String {
      version(r.get("protocolVersion"), 3)
      val operation = id(r.get("operationId"))
      when (text(r.get("status"))) {
        "ready",
        "blocked" -> {
          if (r.get("status") == "ready") {
            exact(r, "protocolVersion", "operationId", "fence", "state", "status", "enrollment")
            val m = obj(r.get("enrollment"))
            check(m.keys().asSequence().toSet() == domains)
            val ids = mutableSetOf<String>()
            m.keys().forEach {
              val e = obj(m.get(it))
              enrollment(e)
              check(
                  ids.add(e.getString("coverageId")) &&
                      e.get("environment") ==
                          obj(obj(r.get("state")).get("fence")).get("environment") &&
                      integer(e.get("startGeneration")) <=
                          integer(obj(obj(r.get("state")).get("fence")).get("generation")))
            }
          } else {
            exact(
                r,
                "protocolVersion",
                "operationId",
                "fence",
                "state",
                "status",
                "reason",
                "domains")
            check(r.get("reason") in setOf("migration-required", "recovery-required", "capacity"))
            val ds = arr(r.get("domains"))
            check(ds.length() in 1..4)
            val seen = mutableSetOf<String>()
            for (i in 0 until ds.length()) {
              val d = text(ds.get(i))
              check(d in domains && seen.add(d))
            }
          }

          fence(obj(r.get("fence")))
          publicState(obj(r.get("state")))
          val request = obj(r.get("fence"))
          val response = obj(obj(r.get("state")).get("fence"))
          check(
              listOf("installation", "bootId", "realmId", "environment", "generation").all {
                same(request.get(it), response.get(it))
              } && integer(response.get("revision")) >= integer(request.get("revision")))
        }
        "prepared" -> {
          exact(
              r,
              "protocolVersion",
              "operationId",
              "identity",
              "currentFence",
              "transitionTicket",
              "status")
          identity(obj(r.get("identity")))
          fence(obj(r.get("currentFence")))
          id(r.get("transitionTicket"))
          check(
              obj(r.get("identity")).get("environment") ==
                  obj(r.get("currentFence")).get("environment") &&
                  same(
                      obj(r.get("identity")).get("generation"),
                      obj(r.get("currentFence")).get("generation")))
        }
        "acknowledged" -> {
          exact(
              r,
              "protocolVersion",
              "operationId",
              "previousIdentity",
              "currentFence",
              "cleanupTicket",
              "status",
              "state",
              "confirmations")
          identity(obj(r.get("previousIdentity")))
          fence(obj(r.get("currentFence")))
          id(r.get("cleanupTicket"))
          publicState(obj(r.get("state")))
          confirmations(obj(r.get("confirmations")), true)
          val previous = obj(r.get("previousIdentity"))
          val f = obj(r.get("currentFence"))
          val s = obj(r.get("state"))
          val sf = obj(s.get("fence"))
          check(
              previous.get("environment") == f.get("environment") &&
                  integer(previous.get("generation")) < integer(f.get("generation")) &&
                  s.get("phase") == "transitioning" &&
                  !bool(s.get("cleanupPending")) &&
                  listOf("installation", "bootId", "realmId", "environment", "generation").all {
                    same(f.get(it), sf.get(it))
                  } &&
                  integer(sf.get("revision")) > integer(f.get("revision")))
        }
        else -> fail()
      }

      return operation
    }

    fun migration(m: JSONObject, network: JSONObject) {
      exact(
          m,
          "id",
          "phase",
          "sourceDigests",
          "targetDigests",
          "completedDomains",
          "legacyNetworkAsset")
      id(m.get("id"))
      check(m.get("phase") in setOf("preparing", "publishing"))
      val src = obj(m.get("sourceDigests"))
      val dst = obj(m.get("targetDigests"))
      for (v in listOf(src, dst)) v.keys().forEach {
        check(it in domains)
        digest(v.get(it))
      }

      val complete = arr(m.get("completedDomains"))
      check(complete.length() <= 4)
      val seen = mutableSetOf<String>()
      for (i in 0 until complete.length()) {
        val d = text(complete.get(i))
        check(d in domains && seen.add(d) && src.has(d) && dst.has(d))
      }

      if (!nul(m.get("legacyNetworkAsset"))) {
        asset(obj(m.get("legacyNetworkAsset")))
        check(
            same(m.get("legacyNetworkAsset"), obj(network.get("references")).get("legacyNegative")))
      }
    }

    fun validate(v: JSONObject): Sizes {
      tree(v)
      exact(
          v,
          "schema",
          "state",
          "credentials",
          "pending",
          "receipts",
          "lifecycle",
          "debugHead",
          "networkHead",
          "lifecycleReceipts")
      val base = JSONObject()
      v.keys().forEach {
        if (it !in setOf("lifecycle", "debugHead", "networkHead", "receipts", "lifecycleReceipts"))
            base.put(it, v.get(it))
      }

      val rs =
          JSONObject()
              .put("receipts", v.get("receipts"))
              .put("lifecycleReceipts", v.get("lifecycleReceipts"))
      val sizes =
          Sizes(
              json(base).size,
              json(obj(v.get("lifecycle"))).size,
              json(obj(v.get("debugHead"))).size,
              json(obj(v.get("networkHead"))).size,
              json(rs).size,
              json(v).size)
      cap(
          sizes.base <= 98304 &&
              sizes.lifecycle <= 65536 &&
              sizes.debug <= 393216 &&
              sizes.network <= 131072 &&
              sizes.receipts <= 196608 &&
              sizes.whole <= 901120)
      version(v.get("schema"), 3)
      val state = obj(v.get("state"))
      publicState(state)
      if (state.get("phase") == "authenticated") {
        val c = obj(v.get("credentials"))
        credentials(c)
        check(same(c.get("expiresAt"), state.get("expiresAt")))
      } else check(nul(v.get("credentials")))
      val life = obj(v.get("lifecycle"))
      val network = obj(v.get("networkHead"))
      if (!nul(life.get("migration"))) migration(obj(life.get("migration")), network)
      // Reuse only retained association after this codec validated migration;
      // budget below measures ORIGINAL life bytes, never this projection.
      val projected = JSONObject(life.toString()).put("migration", JSONObject.NULL)
      val policy =
          FoundationSessionLifecyclePolicyV3(
              app, installation, JSONObject().put("lifecycleBytes", 65536))
      try {
        policy.validateRetainedSnapshot(
            projected, state, if (nul(v.get("pending"))) null else obj(v.get("pending")))
      } catch (e: FoundationSessionLifecyclePolicyV3.Rejected) {
        if (e.code == "E_IDENTITY_METADATA_CAPACITY") throw Rejected(e.code)
        fail()
      }
      head(obj(v.get("debugHead")), "debug", life, state)
      head(network, "network", life, state)
      if (!nul(life.get("cleanupConfirmation"))) {
        val proofs = obj(obj(life.get("cleanupConfirmation")).get("domains"))
        val enroll = obj(life.get("enrollment"))
        proofs.keys().forEach { d ->
          val proof = obj(proofs.get(d))
          check(enroll.has(d) && proof.get("coverageId") == obj(enroll.get(d)).get("coverageId"))
          if (d == "debug" || d == "network")
              check(
                  integer(proof.get("headRevision")) <=
                      integer(
                          obj(v.get(if (d == "debug") "debugHead" else "networkHead"))
                              .get("revision")))
        }
      }
      val seen = mutableSetOf<String>()
      val legacy = arr(v.get("receipts"))
      for (i in 0 until legacy.length()) {
        val e = obj(legacy.get(i))
        if (e.has("cleanupPrevious")) {
          exact(e, "requestHash", "receipt", "cleanupPrevious")
          publicState(obj(e.get("cleanupPrevious")))
        } else exact(e, "requestHash", "receipt")
        digest(e.get("requestHash"))
        val r = obj(e.get("receipt"))
        exact(r, "operationId", "status", "code", "state", "ticket")
        check(seen.add(id(r.get("operationId"))))
        check(
            r.get("status") in setOf("committed", "rejected") &&
                r.get("code") in
                    setOf(
                        "OK",
                        "STALE_FENCE",
                        "STORAGE_UNAVAILABLE",
                        "CLEANUP_REQUIRED",
                        "EXPIRED",
                        "CANCELLED") &&
                ((r.get("status") == "committed") == (r.get("code") == "OK")))
        publicState(obj(r.get("state")))
        if (!nul(r.get("ticket"))) id(r.get("ticket"))
      }
      val receipts = arr(v.get("lifecycleReceipts"))
      for (i in 0 until receipts.length()) {
        val e = obj(receipts.get(i))
        exact(e, "operationId", "requestCommitment", "result")
        val operation = id(e.get("operationId"))
        digest(e.get("requestCommitment"))
        check(operation == result(obj(e.get("result"))) && seen.add(operation))
      }

      cap(seen.size <= 256)
      return sizes
    }
  }

  fun validateDomainHead(
      head: JSONObject,
      domain: String,
      appId: String,
      installation: String,
      lifecycle: JSONObject,
      state: JSONObject
  ) {
    Validator(appId, installation).resourceHead(head, domain, lifecycle, state)
  }

  fun validate(value: JSONObject, appId: String, installation: String): Sizes =
      try {
        Validator(appId, installation).validate(value)
      } catch (e: Rejected) {
        throw e
      } catch (_: Exception) {
        fail()
      }

  fun encode(value: JSONObject, appId: String, installation: String): ByteArray {
    validate(value, appId, installation)
    return json(value)
  }

  fun decode(bytes: ByteArray, appId: String, installation: String): JSONObject {
    cap(bytes.size <= 901120)
    val s =
        try {
          Charsets.UTF_8.newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(bytes))
              .toString()
        } catch (_: Exception) {
          fail()
        }

    val v = obj(Strict(s).parse())
    validate(v, appId, installation)
    return v
  }

  /**
   * Exact lexer/parser retains numeric meaning BEFORE any platform parser can round it, and rejects
   * duplicate decoded keys (including escaped aliases).
   */
  private class Strict(val s: String) {
    var p = 0

    fun ws() {
      while (p < s.length && s[p] in " \n\r\t") p++
    }

    fun take(c: Char) {
      ws()
      check(p < s.length && s[p++] == c)
    }

    fun parse(): Any {
      val v = value(0)
      ws()
      check(p == s.length)
      return v
    }

    fun string(): String {
      take('"')
      val out = StringBuilder()
      while (p < s.length) {
        val c = s[p++]
        if (c == '"') {
          val r = out.toString()
          tree(r)
          return r
        }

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
            val hex = s.substring(p, p + 4)
            check(hex.matches(unicodeEscapePattern))
            out.append(hex.toInt(16).toChar())
            p += 4
          }

          else -> fail()
        }
      }

      fail()
    }

    fun value(depth: Int): Any {
      check(depth <= 64)
      ws()
      check(p < s.length)
      return when (s[p]) {
        '{' -> {
          p++
          val o = JSONObject()
          val seen = mutableSetOf<String>()
          ws()
          if (p < s.length && s[p] == '}') {
            p++
            o
          } else {
            while (true) {
              val k = string()
              check(seen.add(k))
              take(':')
              o.put(k, value(depth + 1))
              ws()
              check(p < s.length)
              if (s[p] == '}') {
                p++
                break
              }

              take(',')
            }

            o
          }
        }
        '[' -> {
          p++
          val a = JSONArray()
          ws()
          if (p < s.length && s[p] == ']') {
            p++
            a
          } else {
            while (true) {
              a.put(value(depth + 1))
              ws()
              check(p < s.length)
              if (s[p] == ']') {
                p++
                break
              }

              take(',')
            }

            a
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
          while (p < s.length && s[p] in "-+0123456789.eE") p++
          val raw = s.substring(start, p)
          check(raw.matches(numberPattern))
          check(raw.length <= 1024)
          val n =
              try {
                BigDecimal(raw)
              } catch (_: Exception) {
                fail()
              }

          integer(n, -1)
        }
      }
    }
  }
}
