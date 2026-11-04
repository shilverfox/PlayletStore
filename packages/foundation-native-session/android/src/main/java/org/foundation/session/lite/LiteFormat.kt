package org.foundation.session.lite

import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.UUID
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class LiteCorrupt : Exception("lite-corrupt")

class LiteUnavailable(cause: Throwable? = null) : Exception("lite-unavailable", cause)

class LiteStale : Exception("lite-stale")

fun interface LiteKeySource {
  fun key(): SecretKey
}

data class LiteCredentials(val accessToken: String, val refreshToken: String) {
  override fun toString() = "LiteCredentials(REDACTED)"
}

data class LiteIdentity(val installation: String, val environment: String, val generation: Long)

internal data class LiteState(
  val identity: LiteIdentity,
  val accountId: String? = null,
  val credentials: LiteCredentials? = null,
  val expiresAt: Long? = null,
  val pendingCleanup: Long? = null,
)

/** Bounded, strict JSON for the two fixed object schemas. No platform JSON parser. */
internal object LiteJson {
  fun encode(value: Any?): String =
    when (value) {
      null -> "null"
      is String ->
        buildString {
          var i = 0
          while (i < value.length) {
            val ch = value[i++]
            if (Character.isHighSurrogate(ch)) {
              if (i >= value.length || !Character.isLowSurrogate(value[i++])) throw LiteCorrupt()
            } else if (Character.isLowSurrogate(ch)) throw LiteCorrupt()
          }
          append('"')
          for (c in value) when {
            c == '"' || c == '\\' -> {
              append('\\')
              append(c)
            }
            c.code < 32 -> append("\\u%04x".format(c.code))
            else -> append(c)
          }
          append('"')
        }
      is Long,
      is Int -> value.toString()
      is Map<*, *> ->
        value.entries.joinToString(",", "{", "}") { encode(it.key) + ":" + encode(it.value) }
      else -> throw LiteCorrupt()
    }

  fun parse(bytes: ByteArray): Map<String, Any?> {
    if (bytes.size > 262144) throw LiteCorrupt()
    val text =
      try {
        Charsets.UTF_8.newDecoder()
          .onMalformedInput(CodingErrorAction.REPORT)
          .onUnmappableCharacter(CodingErrorAction.REPORT)
          .decode(ByteBuffer.wrap(bytes))
          .toString()
      } catch (_: Exception) {
        throw LiteCorrupt()
      }
    return Parser(text).root()
  }

  private class Parser(val s: String) {
    var p = 0

    fun ws() {
      while (p < s.length && s[p] in " \r\n\t") p++
    }

    fun take(c: Char) {
      ws()
      if (p >= s.length || s[p++] != c) throw LiteCorrupt()
    }

    fun string(): String {
      take('"')
      val out = StringBuilder()
      while (p < s.length) {
        var c = s[p++]
        if (c == '"') {
          val v = out.toString()
          var i = 0
          while (i < v.length) {
            val ch = v[i++]
            if (Character.isHighSurrogate(ch)) {
              if (i >= v.length || !Character.isLowSurrogate(v[i++])) throw LiteCorrupt()
            } else if (Character.isLowSurrogate(ch)) throw LiteCorrupt()
          }
          return v
        }
        if (c < ' ') throw LiteCorrupt()
        if (c == '\\') {
          if (p >= s.length) throw LiteCorrupt()
          c = s[p++]
          when (c) {
            '"',
            '\\',
            '/' -> out.append(c)
            'b' -> out.append('\b')
            'f' -> out.append('\u000c')
            'n' -> out.append('\n')
            'r' -> out.append('\r')
            't' -> out.append('\t')
            'u' -> {
              if (p + 4 > s.length) throw LiteCorrupt()
              val hex = s.substring(p, p + 4)
              if (!hex.matches(Regex("[a-fA-F0-9]{4}"))) throw LiteCorrupt()
              out.append(hex.toInt(16).toChar())
              p += 4
            }
            else -> throw LiteCorrupt()
          }
        } else out.append(c)
      }
      throw LiteCorrupt()
    }

    fun value(depth: Int): Any? {
      ws()
      if (p >= s.length || depth > 4) throw LiteCorrupt()
      if (s[p] == '"') return string()
      if (s[p] == '{') {
        take('{')
        ws()
        val map = linkedMapOf<String, Any?>()
        if (p < s.length && s[p] == '}') {
          p++
          return map
        }
        while (true) {
          val key = string()
          if (map.containsKey(key)) throw LiteCorrupt()
          take(':')
          map[key] = value(depth + 1)
          ws()
          if (p < s.length && s[p] == '}') {
            p++
            return map
          }
          take(',')
        }
      }
      if (s.startsWith("null", p)) {
        p += 4
        return null
      }
      val start = p
      while (p < s.length && s[p] !in ",} \r\n\t") p++
      val n = s.substring(start, p)
      if (!n.matches(Regex("0|[1-9][0-9]*"))) throw LiteCorrupt()
      return n.toLongOrNull()?.takeIf { it <= 9007199254740991L } ?: throw LiteCorrupt()
    }

    @Suppress("UNCHECKED_CAST")
    fun root(): Map<String, Any?> {
      val v = value(0)
      ws()
      if (p != s.length || v !is Map<*, *>) throw LiteCorrupt()
      return v as Map<String, Any?>
    }
  }
}

internal object LiteFormat {
  const val MAX_FILE = 262144
  const val MAX_PLAIN = 131072

  private fun exact(v: Map<String, Any?>, vararg keys: String) {
    if (v.keys != keys.toSet()) throw LiteCorrupt()
  }

  fun text(v: Any?, max: Int): String {
    val s = v as? String ?: throw LiteCorrupt()
    if (s.isEmpty() || s.length > max || s.any { it.code < 32 }) throw LiteCorrupt()
    // Round-trip through the strict parser also rejects unpaired UTF-16.
    LiteJson.parse(("{\"v\":" + LiteJson.encode(s) + "}").toByteArray())
    return s
  }

  fun environment(s: String): String {
    if (s !in setOf("development", "staging", "production")) throw LiteCorrupt()
    return s
  }

  fun fresh(env: String) =
    LiteState(LiteIdentity(UUID.randomUUID().toString(), environment(env), 0), pendingCleanup = 0)

  fun plain(s: LiteState): ByteArray {
    val bytes =
      LiteJson.encode(
          linkedMapOf(
            "schema" to 4,
            "installation" to s.identity.installation,
            "environment" to s.identity.environment,
            "generation" to s.identity.generation,
            "accountId" to s.accountId,
            "credentials" to
              s.credentials?.let {
                linkedMapOf("accessToken" to it.accessToken, "refreshToken" to it.refreshToken)
              },
            "expiresAt" to s.expiresAt,
            "pendingCleanup" to s.pendingCleanup,
          )
        )
        .toByteArray()
    decodePlain(bytes)
    return bytes
  }

  fun decodePlain(bytes: ByteArray): LiteState {
    if (bytes.size > MAX_PLAIN) throw LiteCorrupt()
    val o = LiteJson.parse(bytes)
    exact(
      o,
      "schema",
      "installation",
      "environment",
      "generation",
      "accountId",
      "credentials",
      "expiresAt",
      "pendingCleanup",
    )
    if (o["schema"] != 4L) throw LiteCorrupt()
    val installation = text(o["installation"], 36)
    if (!installation.matches(Regex("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")))
      throw LiteCorrupt()
    val id =
      LiteIdentity(
        installation,
        environment(text(o["environment"], 16)),
        o["generation"] as? Long ?: throw LiteCorrupt(),
      )
    val account = o["accountId"]?.let { text(it, 512) }
    val raw = o["credentials"]
    val credentials =
      if (raw == null) null
      else {
        @Suppress("UNCHECKED_CAST") val c = raw as? Map<String, Any?> ?: throw LiteCorrupt()
        exact(c, "accessToken", "refreshToken")
        LiteCredentials(text(c["accessToken"], 16384), text(c["refreshToken"], 16384))
      }
    val expiry = o["expiresAt"]?.let { (it as? Long)?.takeIf { n -> n > 0 } ?: throw LiteCorrupt() }
    if (
      (account == null && (credentials != null || expiry != null)) ||
        (account != null && (credentials == null || expiry == null))
    )
      throw LiteCorrupt()
    val pending = o["pendingCleanup"]?.let { it as? Long ?: throw LiteCorrupt() }
    if (pending != null && pending != id.generation) throw LiteCorrupt()
    return LiteState(id, account, credentials, expiry, pending)
  }

  private fun aad(app: String, installation: String): ByteArray {
    val out = ByteArrayOutputStream()
    DataOutputStream(out).use { d ->
      for (part in listOf("foundation.session.lite", "1", app, installation)) {
        val b = part.toByteArray()
        d.writeInt(b.size)
        d.write(b)
      }
    }
    return out.toByteArray()
  }

  fun seal(s: LiteState, app: String, key: SecretKey): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    // Provider-generated random IV supports non-exportable Android Keystore keys.
    cipher.init(Cipher.ENCRYPT_MODE, key)
    val nonce = cipher.iv
    if (nonce.size != 12) throw LiteUnavailable()
    cipher.updateAAD(aad(app, s.identity.installation))
    val encrypted = cipher.doFinal(plain(s))
    val b64 = LiteBase64
    return LiteJson.encode(
        linkedMapOf(
          "format" to 1,
          "algorithm" to "AES-256-GCM",
          "installation" to s.identity.installation,
          "nonce" to b64.encodeToString(nonce),
          "ciphertext" to b64.encodeToString(encrypted.copyOfRange(0, encrypted.size - 16)),
          "tag" to b64.encodeToString(encrypted.copyOfRange(encrypted.size - 16, encrypted.size)),
        )
      )
      .toByteArray()
  }

  fun open(bytes: ByteArray, app: String, key: SecretKey): LiteState {
    val o = LiteJson.parse(bytes)
    exact(o, "format", "algorithm", "installation", "nonce", "ciphertext", "tag")
    if (o["format"] != 1L || o["algorithm"] != "AES-256-GCM") throw LiteCorrupt()
    fun b64(k: String): ByteArray {
      val s = o[k] as? String ?: throw LiteCorrupt()
      val b =
        try {
          LiteBase64.decode(s)
        } catch (_: IllegalArgumentException) {
          throw LiteCorrupt()
        }
      if (LiteBase64.encodeToString(b) != s) throw LiteCorrupt()
      return b
    }
    val installation = text(o["installation"], 36)
    val nonce = b64("nonce")
    val tag = b64("tag")
    if (nonce.size != 12 || tag.size != 16) throw LiteCorrupt()
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, nonce))
    cipher.updateAAD(aad(app, installation))
    val plain =
      try {
        cipher.doFinal(b64("ciphertext") + tag)
      } catch (_: AEADBadTagException) {
        throw LiteCorrupt()
      }
    val state = decodePlain(plain)
    if (state.identity.installation != installation) throw LiteCorrupt()
    return state
  }
}

// java.util.Base64 starts at Android API26; this fixed canonical codec also works on API24.
internal object LiteBase64 {
  private const val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  fun encodeToString(bytes: ByteArray): String = buildString {
    var i = 0
    while (i < bytes.size) {
      val left = bytes.size - i
      val a = bytes[i++].toInt() and 255
      val b = if (left > 1) bytes[i++].toInt() and 255 else 0
      val c = if (left > 2) bytes[i++].toInt() and 255 else 0
      append(alphabet[a ushr 2])
      append(alphabet[((a and 3) shl 4) or (b ushr 4)])
      append(if (left > 1) alphabet[((b and 15) shl 2) or (c ushr 6)] else '=')
      append(if (left > 2) alphabet[c and 63] else '=')
    }
  }

  fun decode(s: String): ByteArray {
    if (s.length % 4 != 0) throw IllegalArgumentException()
    val out = ByteArrayOutputStream()
    for (i in s.indices step 4) {
      val v =
        IntArray(4) { k ->
          if (s[i + k] == '=') 0
          else alphabet.indexOf(s[i + k]).also { if (it < 0) throw IllegalArgumentException() }
        }
      out.write((v[0] shl 2) or (v[1] ushr 4))
      if (s[i + 2] != '=') out.write((v[1] shl 4) or (v[2] ushr 2))
      if (s[i + 3] != '=') out.write((v[2] shl 6) or v[3])
    }
    return out.toByteArray()
  }
}
