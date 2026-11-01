package org.foundation.deeplink

import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/**
 * S4 floor/vector structure only. No OS discovery, material creation, Session owner, path, writes,
 * lease, native clock or authority.
 */
internal object FoundationSessionDeepLinkFloorV1 {
  const val MAX = 9007199254740991L

  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")

  class Capacity : IllegalStateException("E_CAPACITY")

  data class Scope(
      val appId: String,
      val sessionInstallation: String,
      val inboxInstallation: String
  )

  internal fun invalid(): Nothing = throw InvalidInput()

  internal inline fun <T> guard(work: () -> T): T =
      try {
        work()
      } catch (e: InvalidInput) {
        throw e
      } catch (e: Capacity) {
        throw e
      } catch (_: Exception) {
        invalid()
      }

  internal fun check(v: Boolean) {
    if (!v) invalid()
  }

  internal fun cap(v: Boolean) {
    if (!v) throw Capacity()
  }

  internal fun obj(v: Any?): JSONObject = v as? JSONObject ?: invalid()

  internal fun arr(v: Any?): JSONArray = v as? JSONArray ?: invalid()

  internal fun text(v: Any?): String = v as? String ?: invalid()

  internal fun exact(v: JSONObject, vararg keys: String) {
    check(v.keys().asSequence().toSet() == keys.toSet())
  }

  internal fun uint(v: Any?, min: Long = 0): Long {
    check(v is Number)
    val t = v.toString()
    check(t.length <= 1024)
    val n =
        try {
          BigDecimal(t)
        } catch (_: Exception) {
          invalid()
        }
    check(
        n >= BigDecimal.valueOf(min) &&
            n <= BigDecimal.valueOf(MAX) &&
            n.stripTrailingZeros().scale() <= 0)
    return try {
      n.longValueExact()
    } catch (_: Exception) {
      invalid()
    }
  }

  internal fun id(v: Any?): String =
      text(v).also { check(it.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}"))) }

  internal fun uuid(v: Any?): String =
      text(v).also {
        check(it.matches(Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")))
      }

  internal fun hex(v: Any?): String = text(v).also { check(it.matches(Regex("[a-f0-9]{64}"))) }

  internal fun scope(s: Scope) {
    check(s.appId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,255}")))
    id(s.sessionInstallation)
    uuid(s.inboxInstallation)
  }

  internal fun stringBytes(s: String): ByteArray =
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

  internal fun canonical(v: Any?, depth: Int = 0): String {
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

  internal fun bytes(v: Any?, limit: Int): ByteArray {
    val b = stringBytes(canonical(v))
    cap(b.size <= limit)
    return b
  }

  internal fun parse(raw: ByteArray, limit: Int): JSONObject {
    cap(raw.size <= limit)
    check(raw.isNotEmpty())
    val v = obj(Strict(strictUtf8(raw)).parse())
    check(raw.contentEquals(bytes(v, limit)))
    return v
  }

  internal fun same(a: Any?, b: Any?): Boolean = canonical(a) == canonical(b)

  internal fun hash(b: ByteArray): String =
      MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

  internal fun binding(v: Any?): JSONObject? {
    if (v === JSONObject.NULL) return null
    val b = obj(v)
    exact(b, "version", "digest")
    uint(b.get("version"), 1)
    hex(b.get("digest"))
    return b
  }

  internal fun vector(
      rows: JSONArray,
      beforeHash: String,
      candidateHash: String,
      enrollment: JSONObject,
      projection: JSONObject
  ) {
    val names = listOf("network", "debug", "deep-link", "commit")
    check(rows.length() == names.size)
    for (i in names.indices) {
      val r = obj(rows.get(i))
      exact(r, "name", "before", "after")
      check(r.get("name") == names[i])
      val b = binding(r.get("before"))
      val a = binding(r.get("after"))
      if (i == 3) {
        check(
            b != null &&
                a != null &&
                b.getString("digest") == beforeHash &&
                a.getString("digest") == candidateHash &&
                uint(b.get("version"), 1) < MAX &&
                uint(a.get("version"), 1) == uint(b.get("version"), 1) + 1)
      } else if (i == 2) {
        check((b == null) == (enrollment.get("beforePresent") == false))
        check(a != null)
        if (b == null)
            check(enrollment.get("beforePresent") == false && uint(a!!.get("version"), 1) == 1L)
        else
            check(
                same(a, b) ||
                    (uint(b.get("version"), 1) < MAX &&
                        uint(a!!.get("version"), 1) == uint(b.get("version"), 1) + 1))
        check(
            uint(a!!.get("version"), 1) == uint(projection.get("deepLinkRegistryVersion"), 1) &&
                a.get("digest") == projection.get("deepLinkRegistryDigest"))
      } else
          check(
              same(a ?: JSONObject.NULL, b ?: JSONObject.NULL) ||
                  (a != null &&
                      (b == null || uint(b.get("version"), 1) < MAX) &&
                      uint(a.get("version"), 1) ==
                          (b?.let { uint(it.get("version"), 1) } ?: 0) + 1))
    }
  }

  fun enrollmentPayload(s: Scope, enrollmentId: String, initialDLRDigest: String): ByteArray {
    scope(s)
    uuid(enrollmentId)
    hex(initialDLRDigest)
    return bytes(
        JSONObject()
            .put("formatVersion", 1)
            .put("purpose", "session-deep-link-enrollment-v1")
            .put("appId", s.appId)
            .put("sessionInstallation", s.sessionInstallation)
            .put("inboxInstallation", s.inboxInstallation)
            .put("enrollmentId", enrollmentId)
            .put("initialDLRDigest", initialDLRDigest),
        4096)
  }

  fun namespace(s: Scope): String {
    scope(s)
    return "foundation.session.dl1." +
        hash(stringBytes(s.appId)) +
        "." +
        hash(stringBytes(s.sessionInstallation))
  }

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
}
