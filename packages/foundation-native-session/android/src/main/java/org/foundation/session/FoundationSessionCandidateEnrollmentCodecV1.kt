package org.foundation.session

import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/**
 * Strict native-private P/R and Android FINAL metadata codec. No key, IO, clock, source proof,
 * publication, OS latch or business authorization.
 */
internal object FoundationSessionCandidateEnrollmentCodecV1 {
  private val idPattern = Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}")
  private val uuidPattern = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
  private val digestPattern = Regex("[a-f0-9]{64}")
  private val unicodeEscapePattern = Regex("[a-fA-F0-9]{4}")
  private val numberPattern = Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")

  class Rejected(val code: String) : IllegalArgumentException(code)

  enum class Kind(val purpose: String, val limit: Int) {
    INTENT("session-candidate-key-enrollment-v1", 65536),
    BINDING("session-candidate-key-binding-v1", 8192)
  }

  class Envelope internal constructor(val enrollmentTransactionId: String, cipher: ByteArray) {
    private val bytes = cipher.copyOf()

    fun cipherBytes(): ByteArray = bytes.copyOf()
  }

  private const val MAX = 9007199254740991L
  private val intentFields =
      setOf(
          "formatVersion",
          "purpose",
          "algorithm",
          "candidateCanonicalVersion",
          "appId",
          "installation",
          "keyId",
          "enrollmentTransactionId",
          "challenge",
          "source",
          "compositePrepareCipherHash",
          "sessionTransactionId",
          "sessionCandidateCipherHash")
  private val possessionFields =
      setOf(
          "formatVersion",
          "purpose",
          "algorithm",
          "candidateCanonicalVersion",
          "appId",
          "installation",
          "keyId",
          "enrollmentTransactionId",
          "planCipherHash",
          "sourceSessionCipherHash",
          "compositePrepareCipherHash",
          "sessionTransactionId",
          "sessionCandidateCipherHash",
          "challenge")
  private const val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  private fun invalid(): Nothing = throw Rejected("E_INVALID_REQUEST")

  private fun need(ok: Boolean) {
    if (!ok) invalid()
  }

  private fun capacity(ok: Boolean) {
    if (!ok) throw Rejected("E_IDENTITY_METADATA_CAPACITY")
  }

  private fun obj(value: Any?): JSONObject = value as? JSONObject ?: invalid()

  private fun string(value: Any?): String = value as? String ?: invalid()

  private fun exact(value: JSONObject, fields: Set<String>) {
    need(value.keys().asSequence().toSet() == fields)
  }

  private fun id(value: Any?): String = string(value).also { need(it.matches(idPattern)) }

  private fun uuid(value: Any?): String =
      string(value).also {
        need(it.matches(uuidPattern))
      }

  private fun hex(value: Any?): String = string(value).also { need(it.matches(digestPattern)) }

  private fun uint(value: Any?): Long {
    need(value is Number)
    val n =
        try {
          BigDecimal(value.toString())
        } catch (_: Exception) {
          invalid()
        }
    need(
        n >= BigDecimal.ZERO && n <= BigDecimal.valueOf(MAX) && n.stripTrailingZeros().scale() <= 0)
    return n.longValueExact()
  }

  private fun version(value: Any?, expected: Long = 1) {
    need(uint(value) == expected)
  }

  private fun floor(value: Any?): JSONObject? {
    if (value === JSONObject.NULL) return null
    val f = obj(value)
    exact(f, setOf("version", "digest"))
    need(uint(f.get("version")) > 0)
    hex(f.get("digest"))
    return f
  }

  private fun source(value: Any?): JSONObject {
    val s = obj(value)
    exact(
        s,
        setOf("sessionSchema", "sessionCipherHash", "fullFloors") +
            if (s.has("authentication")) setOf("authentication") else emptySet())
    version(s.get("sessionSchema"), 2)
    hex(s.get("sessionCipherHash"))
    if (s.has("authentication")) {
      val a = obj(s.get("authentication"))
      exact(
          a,
          setOf(
              "formatVersion",
              "purpose",
              "mode",
              "originalCipherHash",
              "normalizedCipherHash",
              "authenticationDigest",
              "fullFenceDigest"))
      version(a.get("formatVersion"))
      need(
          a.get("purpose") == "session-source2-authentication-v1" &&
              a.get("mode") in setOf("anonymous", "authenticated"))
      for (k in
          listOf(
              "originalCipherHash",
              "normalizedCipherHash",
              "authenticationDigest",
              "fullFenceDigest")) hex(a.get(k))
      need(a.getString("normalizedCipherHash") == s.getString("sessionCipherHash"))
    }
    val f = obj(s.get("fullFloors"))
    exact(f, setOf("platform", "network", "debug", "commit"))
    need(f.get("platform") == "android")
    for (n in listOf("network", "debug", "commit")) floor(f.get(n))
    floor(f.get("commit"))?.let { need(it.getString("digest") == s.getString("sessionCipherHash")) }
    return s
  }

  private fun validate(kind: Kind, value: JSONObject, appId: String, installation: String) {
    id(appId)
    id(installation)
    exact(value, if (kind == Kind.INTENT) intentFields else possessionFields + "possessionTag")
    version(value.get("formatVersion"))
    version(value.get("candidateCanonicalVersion"))
    need(value.get("purpose") == kind.purpose && value.get("algorithm") == "HMAC-SHA256")
    need(id(value.get("appId")) == appId && id(value.get("installation")) == installation)
    uuid(value.get("keyId"))
    uuid(value.get("enrollmentTransactionId"))
    uuid(value.get("sessionTransactionId"))
    hex(value.get("challenge"))
    hex(value.get("compositePrepareCipherHash"))
    hex(value.get("sessionCandidateCipherHash"))
    if (kind == Kind.INTENT) source(value.get("source"))
    else {
      hex(value.get("planCipherHash"))
      hex(value.get("sourceSessionCipherHash"))
      hex(value.get("possessionTag"))
      val target = JSONObject()
      for (k in possessionFields) target.put(k, value.get(k))
      FoundationSessionCandidateKeyPossessionV1.canonicalBytes(target)
    }
  }

  private fun quote(value: String): String = buildString {
    append('"')
    for (c in value) when (c) {
      '"' -> append("\\\"")
      '\\' -> append("\\\\")
      else -> {
        need(c.code in 0x20..0x7e)
        append(c)
      }
    }
    append('"')
  }

  // Accepted P/R/FINAL metadata and envelope strings are ASCII. In particular
  // base64 '/' is never platform-dependently encoded as '\/'.
  private fun canonical(value: Any?): String =
      when (value) {
        is JSONObject ->
            value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") { k ->
              quote(k) + ":" + canonical(value.get(k))
            }
        is JSONArray ->
            (0 until value.length()).joinToString(",", "[", "]") { canonical(value.get(it)) }
        is String -> quote(value)
        is Number -> uint(value).toString()
        JSONObject.NULL -> "null"
        else -> invalid()
      }

  private fun <T> guarded(work: () -> T): T =
      try {
        work()
      } catch (e: Rejected) {
        throw e
      } catch (_: Exception) {
        invalid()
      }

  fun encodeBody(kind: Kind, value: JSONObject, appId: String, installation: String): ByteArray =
      guarded {
        validate(kind, value, appId, installation)
        canonical(value).toByteArray(Charsets.UTF_8).also { capacity(it.size <= kind.limit) }
      }

  fun decodeBody(kind: Kind, bytes: ByteArray, appId: String, installation: String): JSONObject =
      guarded {
        capacity(bytes.size in 1..kind.limit)
        val value = parse(bytes)
        need(encodeBody(kind, value, appId, installation).contentEquals(bytes))
        value
      }

  private fun base64(bytes: ByteArray): String = buildString {
    var i = 0
    while (i < bytes.size) {
      val a = bytes[i++].toInt() and 255
      val b = if (i < bytes.size) bytes[i++].toInt() and 255 else -1
      val c = if (i < bytes.size) bytes[i++].toInt() and 255 else -1
      append(alphabet[a ushr 2])
      append(alphabet[((a and 3) shl 4) or (if (b < 0) 0 else b ushr 4)])
      append(if (b < 0) '=' else alphabet[((b and 15) shl 2) or (if (c < 0) 0 else c ushr 6)])
      append(if (c < 0) '=' else alphabet[c and 63])
    }
  }

  private fun unbase64(value: Any?, limit: Int): ByteArray {
    val s = string(value)
    need(s.length % 4 == 0 && s.length <= ((limit + 2) / 3) * 4)
    val out = java.io.ByteArrayOutputStream()
    var i = 0
    while (i < s.length) {
      val a = alphabet.indexOf(s[i++])
      val b = alphabet.indexOf(s[i++])
      val c = alphabet.indexOf(s[i++])
      val d = alphabet.indexOf(s[i++])
      need(a >= 0 && b >= 0)
      out.write((a shl 2) or (b ushr 4))
      if (c >= 0) out.write((b shl 4) or (c ushr 2))
      if (d >= 0) {
        need(c >= 0)
        out.write((c shl 6) or d)
      }
    }
    return out.toByteArray().also {
      need(it.size in 29..limit && it[0].toInt() == 2 && base64(it) == s)
    }
  }

  fun encodeEnvelope(kind: Kind, enrollmentTx: String, cipher: ByteArray): ByteArray = guarded {
    uuid(enrollmentTx)
    need(cipher.size >= 29 && cipher[0].toInt() == 2)
    capacity(cipher.size <= kind.limit)
    canonical(
            JSONObject()
                .put("formatVersion", 1)
                .put("enrollmentTransactionId", enrollmentTx)
                .put("cipher", base64(cipher)))
        .toByteArray(Charsets.UTF_8)
        .also { capacity(it.size <= kind.limit) }
  }

  fun decodeEnvelope(kind: Kind, bytes: ByteArray): Envelope = guarded {
    capacity(bytes.size in 1..kind.limit)
    val value = parse(bytes)
    exact(value, setOf("formatVersion", "enrollmentTransactionId", "cipher"))
    version(value.get("formatVersion"))
    val tx = uuid(value.get("enrollmentTransactionId"))
    val cipher = unbase64(value.get("cipher"), kind.limit)
    need(encodeEnvelope(kind, tx, cipher).contentEquals(bytes))
    Envelope(tx, cipher)
  }

  fun aad(kind: Kind, appId: String, installation: String, enrollmentTx: String): ByteArray {
    id(appId)
    id(installation)
    uuid(enrollmentTx)
    return (kind.purpose + "\n" + appId + "\n" + installation + "\nsession\n" + enrollmentTx)
        .toByteArray(Charsets.US_ASCII)
  }

  fun possessionTarget(
      intent: JSONObject,
      planRawHash: String,
      appId: String,
      installation: String
  ): JSONObject = guarded {
    validate(Kind.INTENT, intent, appId, installation)
    hex(planRawHash)
    val result =
        JSONObject()
            .put("purpose", Kind.BINDING.purpose)
            .put("planCipherHash", planRawHash)
            .put("sourceSessionCipherHash", intent.getJSONObject("source").get("sessionCipherHash"))
    for (k in
        possessionFields - setOf("purpose", "planCipherHash", "sourceSessionCipherHash")) result
        .put(k, intent.get(k))
    FoundationSessionCandidateKeyPossessionV1.canonicalBytes(result)
    parse(canonical(result).toByteArray(Charsets.UTF_8))
  }

  fun verifyBinding(
      intent: JSONObject,
      planRawHash: String,
      binding: JSONObject,
      appId: String,
      installation: String
  ) = guarded {
    val expected = possessionTarget(intent, planRawHash, appId, installation)
    validate(Kind.BINDING, binding, appId, installation)
    val actual = JSONObject()
    for (k in possessionFields) actual.put(k, binding.get(k))
    need(
        FoundationSessionCandidateKeyPossessionV1.canonicalBytes(actual)
            .contentEquals(FoundationSessionCandidateKeyPossessionV1.canonicalBytes(expected)))
  }

  fun finalBindingHash(
      intent: JSONObject,
      planRawHash: String,
      binding: JSONObject,
      bindingRawHash: String,
      appId: String,
      installation: String
  ): String = guarded {
    verifyBinding(intent, planRawHash, binding, appId, installation)
    hex(bindingRawHash)
    val current = floor(intent.getJSONObject("source").getJSONObject("fullFloors").get("commit"))
    val before = current?.let { uint(it.get("version")) } ?: 0L
    need(before < MAX)
    val record =
        JSONObject()
            .put("formatVersion", 1)
            .put("purpose", "session-candidate-key-final-v1")
            .put("appId", appId)
            .put("installation", installation)
            .put("enrollmentTransactionId", binding.get("enrollmentTransactionId"))
            .put("planCipherHash", planRawHash)
            .put("bindingCipherHash", bindingRawHash)
            .put("sessionTransactionId", binding.get("sessionTransactionId"))
            .put("sessionCandidateCipherHash", binding.get("sessionCandidateCipherHash"))
            .put(
                "targetCommitFloor",
                JSONObject()
                    .put("version", before + 1)
                    .put("digest", binding.get("sessionCandidateCipherHash")))
    val message =
        "foundation-session-candidate-key-final-v1\u0000".toByteArray(Charsets.US_ASCII) +
            canonical(record).toByteArray(Charsets.US_ASCII)
    MessageDigest.getInstance("SHA-256").digest(message).joinToString("") { "%02x".format(it) }
  }

  private fun parse(bytes: ByteArray): JSONObject {
    val s =
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes))
            .toString()
    need(s.isNotEmpty() && s[0] != '\ufeff')
    return obj(Strict(s).parse())
  }

  private class Strict(private val s: String) {
    private var p = 0

    private fun ws() {
      while (p < s.length && s[p] in " \n\r\t") p++
    }

    private fun take(c: Char) {
      ws()
      need(p < s.length && s[p++] == c)
    }

    fun parse(): Any {
      val result = value(0)
      ws()
      need(p == s.length)
      return result
    }

    private fun text(): String {
      take('"')
      val b = StringBuilder()
      while (p < s.length) {
        val c = s[p++]
        if (c == '"') {
          val result = b.toString()
          var i = 0
          while (i < result.length) {
            val x = result[i++]
            if (x.isHighSurrogate()) {
              need(i < result.length && result[i++].isLowSurrogate())
            } else need(!x.isLowSurrogate())
          }
          return result
        }
        need(c.code >= 32)
        if (c != '\\') {
          b.append(c)
          continue
        }
        need(p < s.length)
        when (val e = s[p++]) {
          '"',
          '\\',
          '/' -> b.append(e)
          'b' -> b.append('\b')
          'f' -> b.append('\u000c')
          'n' -> b.append('\n')
          'r' -> b.append('\r')
          't' -> b.append('\t')
          'u' -> {
            need(p + 4 <= s.length)
            val h = s.substring(p, p + 4)
            need(h.matches(unicodeEscapePattern))
            b.append(h.toInt(16).toChar())
            p += 4
          }
          else -> invalid()
        }
      }
      invalid()
    }

    private fun value(depth: Int): Any {
      need(depth <= 16)
      ws()
      need(p < s.length)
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
              val key = text()
              need(seen.add(key))
              take(':')
              o.put(key, value(depth + 1))
              ws()
              need(p < s.length)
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
              need(p < s.length)
              if (s[p] == ']') {
                p++
                break
              }
              take(',')
            }
            a
          }
        }
        '"' -> text()
        't' -> {
          need(s.startsWith("true", p))
          p += 4
          true
        }
        'f' -> {
          need(s.startsWith("false", p))
          p += 5
          false
        }
        'n' -> {
          need(s.startsWith("null", p))
          p += 4
          JSONObject.NULL
        }
        else -> {
          val start = p
          while (p < s.length && s[p] in "-+0123456789.eE") p++
          val raw = s.substring(start, p)
          need(raw.length <= 1024 && raw.matches(numberPattern))
          uint(
              try {
                BigDecimal(raw)
              } catch (_: Exception) {
                invalid()
              })
        }
      }
    }
  }
}
