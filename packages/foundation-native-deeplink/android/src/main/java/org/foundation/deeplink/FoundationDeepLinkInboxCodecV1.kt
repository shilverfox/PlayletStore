package org.foundation.deeplink

import java.math.BigDecimal
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import org.json.JSONArray
import org.json.JSONObject

/** Pure ingress-only candidate codec. No IO, MAC/floor verification, Session
 * authority, claim, execution grant, React registration or capability enablement. */
internal object FoundationDeepLinkInboxCodecV1 {
  const val PURPOSE = "native-deep-link-ingress-v1"
  const val MAX = 9007199254740991L
  const val MAX_LINK_BYTES = 16384
  const val MAX_RECORDS = 128
  const val MAX_PENDING = 32
  const val MAX_PLAIN_BYTES = 524288
  const val MAX_TTL = 900000L

  class Rejected(val code: String) : IllegalArgumentException(code)
  data class Scope(val appId: String, val inboxInstallation: String, val platform: String)
  data class Sizes(val bytes: Int, val records: Int, val pending: Int)
  private fun invalid(): Nothing = throw Rejected("E_INVALID_REQUEST")
  private fun check(ok: Boolean) { if (!ok) invalid() }
  private fun capacity(ok: Boolean) { if (!ok) throw Rejected("E_CAPACITY") }
  private fun objectValue(v: Any?): JSONObject = v as? JSONObject ?: invalid()
  private fun array(v: Any?): JSONArray = v as? JSONArray ?: invalid()
  private fun text(v: Any?): String = v as? String ?: invalid()
  private fun exact(v: JSONObject, vararg keys: String) { check(v.keys().asSequence().toSet() == keys.toSet()) }
  internal fun uint(v: Any?, minimum: Long = 0): Long {
    check(v is Number)
    val s = v.toString()
    check(s.length <= 1024)
    val n = try { BigDecimal(s) } catch (_: Exception) { invalid() }
    check(n >= BigDecimal.valueOf(minimum) && n <= BigDecimal.valueOf(MAX))
    check(n.stripTrailingZeros().scale() <= 0)
    return try { n.longValueExact() } catch (_: Exception) { invalid() }
  }
  internal fun id(v: Any?): String = text(v).also { check(it.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}"))) }
  internal fun uuid(v: Any?): String = text(v).also { check(it.matches(Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))) }
  internal fun app(v: Any?): String = text(v).also { check(it.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}"))) }
  private fun validScope(scope: Scope) { app(scope.appId); uuid(scope.inboxInstallation); check(scope.platform == "android") }
  private fun stringBytes(s: String): ByteArray = try {
    val buffer = Charsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(java.nio.CharBuffer.wrap(s))
    ByteArray(buffer.remaining()).also { buffer.get(it) }
  } catch (_: Exception) { invalid() }
  private fun noControls(s: String) {
    stringBytes(s)
    var i = 0
    while (i < s.length) {
      val cp = Character.codePointAt(s, i)
      val t = Character.getType(cp)
      check(t != Character.CONTROL.toInt() && t != Character.FORMAT.toInt())
      i += Character.charCount(cp)
    }
  }
  private fun strictUtf8(bytes: ByteArray): String = try {
    Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
  } catch (_: Exception) { invalid() }
  private fun percent(s: String): String {
    val out = java.io.ByteArrayOutputStream()
    var i = 0
    while (i < s.length) {
      val c = s[i]
      when {
        c == '%' -> {
          check(i + 2 < s.length)
          val h = s.substring(i + 1, i + 3)
          check(h.matches(Regex("[0-9A-Fa-f]{2}")))
          out.write(h.toInt(16)); i += 3
        }
        c == '+' -> { out.write(32); i++ }
        else -> {
          val end = if (Character.isHighSurrogate(c)) i + 2 else i + 1
          check(end <= s.length)
          out.write(stringBytes(s.substring(i, end))); i = end
        }
      }
    }
    return strictUtf8(out.toByteArray())
  }
  /** Conservative subset of existing parseDebugLink, never endpoint authority.
   * Strict percent/UTF8/URI syntax deliberately rejects JS URL's repair forms. */
  fun validatePrivateLink(link: String) {
    capacity(link.length <= MAX_LINK_BYTES)
    capacity(stringBytes(link).size <= MAX_LINK_BYTES)
    noControls(link)
    val u = try { URI(link) } catch (_: Exception) { invalid() }
    check(u.scheme?.equals("foundation-debug", true) == true && u.host == "session")
    check(u.rawUserInfo == null && u.rawFragment == null && (u.rawPath.isNullOrEmpty() || u.rawPath == "/"))
    check(u.port == -1 || u.port in 0..65535)
    val query = u.rawQuery ?: invalid()
    val parts = query.split('&')
    check(parts.size == 1)
    val at = parts[0].indexOf('=')
    check(at >= 0 && percent(parts[0].substring(0, at)) == "url")
    val target = percent(parts[0].substring(at + 1))
    noControls(target)
    val remote = try { URI(target) } catch (_: Exception) { invalid() }
    check(remote.scheme?.lowercase() in setOf("https", "http") && !remote.isOpaque && !remote.host.isNullOrEmpty())
    targetHost(remote.host)
    check(remote.rawUserInfo == null && remote.rawFragment == null)
    check(remote.port == -1 || remote.port in 0..65535)
  }
  /** Purpose-specific ASCII host profile. URI host != WHATWG acceptance;
   * scoped IPv6 and numeric DNS repair forms must never expand old JS URLs. */
  private fun targetHost(host: String) {
    check(!host.contains('%'))
    if (host.startsWith("[")) {
      check(host.endsWith("]") && host.contains(':'))
      // URI validates IPv6 groups but permits noncanonical embedded IPv4.
      val literal = host.substring(1, host.length - 1)
      if (literal.contains('.')) ipv4(literal.substringAfterLast(':'))
      return
    }
    val core = if (host.endsWith('.')) host.dropLast(1) else host
    check(core.isNotEmpty() && !core.endsWith('.'))
    if (core.matches(Regex("[0-9.]+"))) {
      ipv4(core)
    } else {
      check(core.split('.').none { it.startsWith("xn--", ignoreCase = true) })
      val last = core.substringAfterLast('.')
      check(!last.matches(Regex("[0-9]+")) && !last.startsWith("0x", ignoreCase = true))
    }
  }
  private fun ipv4(value: String) {
    val parts = value.split('.')
    check(parts.size == 4)
    for (part in parts) check(part.matches(Regex("0|[1-9][0-9]{0,2}")) && part.toInt() <= 255)
  }
  private fun identity(v: JSONObject, scope: Scope): Long {
    exact(v, "installation", "appId", "environment", "accountId", "generation")
    id(v.get("installation")); check(app(v.get("appId")) == scope.appId)
    check(v.get("environment") in setOf("development", "staging", "production"))
    if (v.get("accountId") !== JSONObject.NULL) id(v.get("accountId"))
    return uint(v.get("generation"))
  }
  internal fun source(v: JSONObject, scope: Scope, captureBootId: String) {
    validScope(scope); id(captureBootId)
    when (v.get("kind")) {
      "fresh-unbound" -> exact(v, "kind")
      "identity" -> { exact(v, "kind", "identity"); identity(objectValue(v.get("identity")), scope) }
      "restore-pending" -> {
        exact(v, "kind", "sourceIdentity", "ticket", "targetGeneration", "ownerBootId", "ownerRealmId")
        val generation = identity(objectValue(v.get("sourceIdentity")), scope)
        check(generation < MAX && uint(v.get("targetGeneration"), 1) == generation + 1)
        id(v.get("ticket")); check(id(v.get("ownerBootId")) == captureBootId); id(v.get("ownerRealmId"))
      }
      else -> invalid()
    }
  }
  private fun record(v: JSONObject, scope: Scope, timeFloor: Long): Long {
    exact(v, "deliveryToken", "ingressSeq", "receivedAt", "expiresAt", "captureBootId", "source", "episodeId", "link", "state")
    uuid(v.get("deliveryToken")); uuid(v.get("episodeId"))
    val seq = uint(v.get("ingressSeq"), 1)
    val received = uint(v.get("receivedAt"))
    val expiry = uint(v.get("expiresAt"), 1)
    check(received <= timeFloor && expiry > received && expiry - received <= MAX_TTL)
    source(objectValue(v.get("source")), scope, id(v.get("captureBootId")))
    validatePrivateLink(text(v.get("link")))
    val state = objectValue(v.get("state"))
    when (state.get("kind")) {
      "pending" -> exact(state, "kind")
      "expired", "retired", "rejected" -> {
        exact(state, "kind", "at")
        val at = uint(state.get("at"))
        check(at >= received && at <= timeFloor)
        if (state.get("kind") == "expired") check(at >= expiry)
      }
      else -> invalid()
    }
    return seq
  }
  private fun rows(a: JSONArray): List<JSONObject> = (0 until a.length()).map { objectValue(a.get(it)) }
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
      is JSONObject -> v.keys().asSequence().toList().sorted().joinToString(",", "{", "}") { quote(it) + ":" + canonical(v.get(it), depth + 1) }
      is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { canonical(v.get(it), depth + 1) }
      is String -> quote(v)
      is Boolean -> v.toString()
      is Number -> uint(v).toString()
      JSONObject.NULL -> "null"
      else -> invalid()
    }
  }
  internal fun copy(v: JSONObject): JSONObject = objectValue(Strict(canonical(v)).parse())
  fun validate(value: JSONObject, scope: Scope): Sizes = protect {
    validScope(scope)
    exact(value, "formatVersion", "purpose", "platform", "appId", "inboxInstallation", "version", "nextIngressSeq", "timeFloor", "records", "episodes")
    check(uint(value.get("formatVersion")) == 1L && value.get("purpose") == PURPOSE && value.get("platform") == scope.platform)
    check(app(value.get("appId")) == scope.appId && uuid(value.get("inboxInstallation")) == scope.inboxInstallation)
    uint(value.get("version"), 1)
    val next = uint(value.get("nextIngressSeq"), 1)
    val time = uint(value.get("timeFloor"))
    val records = array(value.get("records")); val episodes = array(value.get("episodes"))
    capacity(records.length() <= MAX_RECORDS && episodes.length() <= MAX_RECORDS)
    check(records.length() == episodes.length())
    val tokens = mutableSetOf<String>(); val ids = mutableSetOf<String>(); val byEpisode = mutableMapOf<String, JSONObject>()
    var previousSeq = 0L; var pending = 0
    for (r in rows(records)) {
      val seq = record(r, scope, time)
      check(seq > previousSeq && seq < next); previousSeq = seq
      check(tokens.add(r.getString("deliveryToken")) && ids.add(r.getString("episodeId")))
      byEpisode[r.getString("episodeId")] = r
      if (r.getJSONObject("state").getString("kind") == "pending") pending++
    }
    capacity(pending <= MAX_PENDING)
    val seenEpisodes = mutableSetOf<String>()
    for (e in rows(episodes)) {
      exact(e, "episodeId", "taskId", "deliveryToken", "ingressSeq", "expiresAt")
      val eid = uuid(e.get("episodeId")); check(seenEpisodes.add(eid))
      check(uint(e.get("taskId")) <= Int.MAX_VALUE)
      val r = byEpisode[eid] ?: invalid()
      check(uuid(e.get("deliveryToken")) == r.getString("deliveryToken") && uint(e.get("ingressSeq"), 1) == r.getLong("ingressSeq") && uint(e.get("expiresAt"), 1) == r.getLong("expiresAt"))
    }
    val bytes = stringBytes(canonical(value)).size
    capacity(bytes <= MAX_PLAIN_BYTES)
    Sizes(bytes, records.length(), pending)
  }
  fun encode(value: JSONObject, scope: Scope): ByteArray = protect {
    validate(value, scope)
    stringBytes(canonical(value)).also { decode(it, scope) }
  }
  fun decode(raw: ByteArray, scope: Scope): JSONObject = protect {
    capacity(raw.size <= MAX_PLAIN_BYTES)
    val v = objectValue(Strict(strictUtf8(raw)).parse())
    validate(v, scope); v
  }
  /** Checks candidate relation only; no disk/floor/MAC/Session verification. */
  fun validateSuccessor(before: JSONObject, after: JSONObject, scope: Scope): Sizes = protect {
    validate(before, scope); val size = validate(after, scope)
    val oldVersion = uint(before.get("version"), 1)
    check(oldVersion < MAX && uint(after.get("version"), 1) == oldVersion + 1)
    val oldNext = uint(before.get("nextIngressSeq"), 1); val newNext = uint(after.get("nextIngressSeq"), 1)
    val oldTime = uint(before.get("timeFloor")); val newTime = uint(after.get("timeFloor"))
    check(newNext >= oldNext && newTime >= oldTime && newNext - oldNext <= MAX_RECORDS)
    val oldRows = rows(before.getJSONArray("records")).associateBy { it.getString("deliveryToken") }
    val newRows = rows(after.getJSONArray("records")).associateBy { it.getString("deliveryToken") }
    val oldEpisodes = rows(before.getJSONArray("episodes")).associateBy { it.getString("episodeId") }
    val newEpisodes = rows(after.getJSONArray("episodes")).associateBy { it.getString("episodeId") }
    for ((token, old) in oldRows) {
      val current = newRows[token]
      val previousState = old.getJSONObject("state")
      if (current == null) {
        check(previousState.getString("kind") != "pending" && old.getLong("expiresAt") <= newTime)
      } else {
        val a = copy(old); val b = copy(current); a.remove("state"); b.remove("state")
        check(canonical(a) == canonical(b))
        check(canonical(oldEpisodes[old.getString("episodeId")]) == canonical(newEpisodes[current.getString("episodeId")]))
        if (previousState.getString("kind") != "pending") check(canonical(previousState) == canonical(current.getJSONObject("state")))
      }
    }
    val fresh = newRows.values.filter { it.getString("deliveryToken") !in oldRows }.sortedBy { it.getLong("ingressSeq") }
    check(fresh.size.toLong() == newNext - oldNext)
    for ((i, r) in fresh.withIndex()) {
      check(r.getLong("ingressSeq") == oldNext + i && r.getLong("receivedAt") >= oldTime && r.getJSONObject("state").getString("kind") == "pending")
      check(!oldEpisodes.containsKey(r.getString("episodeId")))
    }
    size
  }
  private inline fun <T> protect(work: () -> T): T = try { work() } catch (e: Rejected) { throw e } catch (_: Exception) { invalid() }
  /** Standalone strict parser; old frozen parsers are not changed/factored. */
  private class Strict(private val s: String) {
    private var p = 0
    private fun whitespace() { while (p < s.length && s[p] in " \n\r\t") p++ }
    private fun take(c: Char) { whitespace(); check(p < s.length && s[p++] == c) }
    fun parse(): Any { val v = value(0); whitespace(); check(p == s.length); return v }
    private fun string(): String {
      take('"'); val out = StringBuilder()
      while (p < s.length) {
        val c = s[p++]
        if (c == '"') return out.toString().also { stringBytes(it) }
        check(c.code >= 32)
        if (c != '\\') { out.append(c); continue }
        check(p < s.length)
        when (val e = s[p++]) {
          '"', '\\', '/' -> out.append(e)
          'b' -> out.append('\b')
          'f' -> out.append('\u000c')
          'n' -> out.append('\n')
          'r' -> out.append('\r')
          't' -> out.append('\t')
          'u' -> { check(p + 4 <= s.length); val h = s.substring(p, p + 4); check(h.matches(Regex("[a-fA-F0-9]{4}"))); out.append(h.toInt(16).toChar()); p += 4 }
          else -> invalid()
        }
      }
      invalid()
    }
    private fun value(depth: Int): Any {
      check(depth <= 24); whitespace(); check(p < s.length)
      return when (s[p]) {
        '{' -> {
          p++; val out = JSONObject(); val keys = mutableSetOf<String>(); whitespace()
          if (p < s.length && s[p] == '}') { p++; out } else {
            while (true) { val key = string(); check(keys.add(key)); take(':'); out.put(key, value(depth + 1)); whitespace(); check(p < s.length); if (s[p] == '}') { p++; break }; take(',') }; out
          }
        }
        '[' -> {
          p++; val out = JSONArray(); whitespace()
          if (p < s.length && s[p] == ']') { p++; out } else {
            while (true) { out.put(value(depth + 1)); whitespace(); check(p < s.length); if (s[p] == ']') { p++; break }; take(',') }; out
          }
        }
        '"' -> string()
        't' -> { check(s.startsWith("true", p)); p += 4; true }
        'f' -> { check(s.startsWith("false", p)); p += 5; false }
        'n' -> { check(s.startsWith("null", p)); p += 4; JSONObject.NULL }
        else -> {
          val start = p
          while (p < s.length && s[p] !in ",]} \n\r\t") p++
          val token = s.substring(start, p)
          check(token.length in 1..1024 && token.matches(Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")))
          val n = try { BigDecimal(token) } catch (_: Exception) { invalid() }
          uint(n); n
        }
      }
    }
  }
}
