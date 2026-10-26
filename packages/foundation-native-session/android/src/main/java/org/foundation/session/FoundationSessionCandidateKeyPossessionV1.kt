package org.foundation.session

import java.math.BigDecimal
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.ProviderException
import javax.crypto.Mac
import javax.crypto.SecretKey
import org.json.JSONObject

/** Native-private possession-v1 encoding/crypto only. The native wrapper owns
 * protected key enrollment, exact source/plan/latch validation and publication.
 * Success here is never Session authorization or capability readiness. */
internal object FoundationSessionCandidateKeyPossessionV1 {
  const val MAX_MESSAGE_BYTES = 906
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class CryptoUnavailable : IllegalStateException("E_CRYPTO_UNAVAILABLE")
  private val fields = setOf(
    "formatVersion", "purpose", "algorithm", "candidateCanonicalVersion",
    "appId", "installation", "keyId", "enrollmentTransactionId",
    "planCipherHash", "sourceSessionCipherHash", "compositePrepareCipherHash",
    "sessionTransactionId", "sessionCandidateCipherHash", "challenge"
  )
  private val prefix = "foundation-session-candidate-key-possession-v1\u0000".toByteArray(Charsets.UTF_8)
  private fun invalid(): Nothing = throw InvalidInput()
  private fun requireInput(ok: Boolean) { if (!ok) invalid() }
  private fun lowerHex(c: Char) = c in '0'..'9' || c in 'a'..'f'
  private fun textValue(value: Any?): String = value as? String ?: invalid()
  private fun identifier(value: Any?): ByteArray {
    val text = textValue(value)
    fun alnum(c: Char) = c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9'
    requireInput(text.length in 1..256 && alnum(text[0]) && text.all { alnum(it) || it in ":._-" })
    return text.toByteArray(Charsets.UTF_8)
  }
  private fun uuid(value: Any?): ByteArray {
    val text = textValue(value)
    requireInput(text.length == 36 && text.indices.all { i ->
      if (i == 8 || i == 13 || i == 18 || i == 23) text[i] == '-' else lowerHex(text[i])
    })
    return text.toByteArray(Charsets.UTF_8)
  }
  private fun hex32(value: Any?): ByteArray {
    val text = textValue(value)
    requireInput(text.length == 64 && text.all(::lowerHex))
    fun nibble(c: Char): Int = if (c in '0'..'9') c.code - '0'.code else c.code - 'a'.code + 10
    return ByteArray(32) { i -> ((nibble(text[i * 2]) shl 4) or nibble(text[i * 2 + 1])).toByte() }
  }
  private fun versionOne(value: Any?) {
    val number = value as? Number ?: invalid()
    // Compare the native exact decimal before any narrowing or double rounding.
    // No toBigIntegerExact() expansion of an attacker-controlled exponent.
    val decimal = try { BigDecimal(number.toString()) } catch (_: NumberFormatException) { invalid() }
    requireInput(decimal.compareTo(BigDecimal.ONE) == 0)
  }
  private fun text(parts: MutableList<ByteArray>, bytes: ByteArray) {
    val n = bytes.size
    parts.add(byteArrayOf((n ushr 24).toByte(), (n ushr 16).toByte(), (n ushr 8).toByte(), n.toByte()))
    parts.add(bytes)
  }
  fun canonicalBytes(target: JSONObject): ByteArray {
    try {
      requireInput(target.keys().asSequence().toSet() == fields)
      versionOne(target.get("formatVersion")); versionOne(target.get("candidateCanonicalVersion"))
      requireInput(target.get("purpose") == "session-candidate-key-binding-v1" && target.get("algorithm") == "HMAC-SHA256")
      val parts = mutableListOf(prefix, byteArrayOf(0, 0, 0, 1), byteArrayOf(0, 0, 0, 1))
      text(parts, "session-candidate-key-binding-v1".toByteArray(Charsets.UTF_8))
      text(parts, "HMAC-SHA256".toByteArray(Charsets.UTF_8))
      text(parts, identifier(target.get("appId"))); text(parts, identifier(target.get("installation")))
      text(parts, uuid(target.get("keyId"))); text(parts, uuid(target.get("enrollmentTransactionId")))
      parts.add(hex32(target.get("planCipherHash"))); parts.add(hex32(target.get("sourceSessionCipherHash")))
      parts.add(hex32(target.get("compositePrepareCipherHash"))); text(parts, uuid(target.get("sessionTransactionId")))
      parts.add(hex32(target.get("sessionCandidateCipherHash"))); parts.add(hex32(target.get("challenge")))
      val size = parts.sumOf { it.size }; requireInput(size <= MAX_MESSAGE_BYTES)
      val result = ByteArray(size); var offset = 0
      for (part in parts) { part.copyInto(result, offset); offset += part.size }
      return result
    } catch (_: org.json.JSONException) { invalid() }
  }
  /** Direct native SecretKey provider invocation; never exports/rebuilds key. */
  fun possession(target: JSONObject, key: SecretKey): ByteArray {
    val message = canonicalBytes(target)
    try {
      val mac = Mac.getInstance("HmacSHA256"); mac.init(key)
      val result = mac.doFinal(message)
      if (result.size != 32) throw CryptoUnavailable()
      return result
    } catch (_: GeneralSecurityException) { throw CryptoUnavailable() }
      catch (_: ProviderException) { throw CryptoUnavailable() }
      finally { message.fill(0) }
  }
  fun constantTimeEqual32(left: ByteArray, right: ByteArray): Boolean {
    if (left.size != 32 || right.size != 32) return false
    return MessageDigest.isEqual(left, right)
  }
  fun matches(target: JSONObject, key: SecretKey, expected: ByteArray): Boolean {
    if (expected.size != 32) return false
    val actual = possession(target, key)
    return try { constantTimeEqual32(actual, expected) } finally { actual.fill(0) }
  }
}
