package org.foundation.session

import java.math.BigDecimal
import java.math.BigInteger
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.ProviderException
import javax.crypto.Mac
import javax.crypto.SecretKey
import org.json.JSONObject

/** Native-private canonical-v1 crypto only. No React entry, key enrollment,
 * capabilities, credential expiry/current-state authorization or persistence.
 * The caller owns key lifecycle and the Session OS transaction. */
internal object FoundationSessionCandidateCommitmentV3 {
  const val MAX_MESSAGE_BYTES = 33882
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class CryptoUnavailable : IllegalStateException("E_CRYPTO_UNAVAILABLE")
  private val maxSafe = BigInteger.valueOf(9007199254740991L)
  private val prefix = "foundation-session-candidate-v3\u0000".toByteArray(Charsets.UTF_8)
  private fun invalid(): Nothing = throw InvalidInput()
  private fun requireInput(ok: Boolean) { if (!ok) invalid() }
  private fun objectValue(value: Any?): JSONObject = value as? JSONObject ?: invalid()
  private fun exact(value: JSONObject, required: Set<String>, optional: Set<String> = emptySet()) {
    val keys = value.keys().asSequence().toSet()
    requireInput(keys.containsAll(required) && keys.all { it in required || it in optional })
  }
  private fun identifier(value: Any?): ByteArray {
    val text = value as? String ?: invalid()
    fun alnum(c: Char) = c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9'
    requireInput(text.length in 1..256 && alnum(text[0]) && text.all { alnum(it) || it in ":._-" })
    // All accepted code units are ASCII, so invalid surrogate/lossy UTF-8 is
    // impossible. Do not widen this to a replacement-encoding Unicode path.
    return text.toByteArray(Charsets.UTF_8)
  }
  private fun token(value: Any?): ByteArray {
    val text = value as? String ?: invalid()
    requireInput(text.length in 1..16384 && text.all { it.code in 0x21..0x7e })
    return text.toByteArray(Charsets.UTF_8)
  }
  private fun uint(value: Any?): Long {
    val number = value as? Number ?: invalid()
    val exact = try { BigDecimal(number.toString()).toBigIntegerExact() }
      catch (_: NumberFormatException) { invalid() }
      catch (_: ArithmeticException) { invalid() }
    requireInput(exact.signum() >= 0 && exact <= maxSafe)
    return exact.toLong()
  }
  private fun u64(value: Any?): ByteArray {
    val number = uint(value)
    return ByteArray(8) { index -> ((number ushr ((7 - index) * 8)) and 255L).toByte() }
  }
  private fun text(value: ByteArray): List<ByteArray> {
    val n = value.size
    val length = byteArrayOf((n ushr 24).toByte(), (n ushr 16).toByte(), (n ushr 8).toByte(), n.toByte())
    return listOf(length, value)
  }
  fun canonicalBytes(target: JSONObject): ByteArray {
    try {
      exact(target, setOf("identity", "transitionTicket", "credentials"))
      val identity = objectValue(target.get("identity"))
      exact(identity, setOf("installation", "appId", "environment", "accountId", "generation"))
      val installation = identifier(identity.get("installation"))
      val appId = identifier(identity.get("appId"))
      val environment = identifier(identity.get("environment"))
      requireInput(identity.get("environment") in setOf("development", "staging", "production"))
      val generation = u64(identity.get("generation"))
      val ticket = identifier(target.get("transitionTicket"))
      val parts = mutableListOf(prefix)
      parts.addAll(text(installation)); parts.addAll(text(appId)); parts.addAll(text(environment))
      if (identity.get("accountId") === JSONObject.NULL) {
        requireInput(target.get("credentials") === JSONObject.NULL)
        parts.add(byteArrayOf(0)); parts.add(generation); parts.addAll(text(ticket)); parts.add(byteArrayOf(0))
      } else {
        val account = identifier(identity.get("accountId"))
        val credentials = objectValue(target.get("credentials"))
        exact(credentials, setOf("accessToken", "expiresAt"), setOf("refreshToken"))
        parts.add(byteArrayOf(1)); parts.addAll(text(account)); parts.add(generation); parts.addAll(text(ticket))
        parts.add(byteArrayOf(1)); parts.addAll(text(token(credentials.get("accessToken")))); parts.add(u64(credentials.get("expiresAt")))
        if (credentials.has("refreshToken")) {
          parts.add(byteArrayOf(1)); parts.addAll(text(token(credentials.get("refreshToken"))))
        } else parts.add(byteArrayOf(0))
      }
      val size = parts.sumOf { it.size }
      requireInput(size <= MAX_MESSAGE_BYTES)
      val message = ByteArray(size)
      var offset = 0
      for (part in parts) { part.copyInto(message, offset); offset += part.size }
      return message
    } catch (_: org.json.JSONException) { invalid() }
  }
  /** Uses the supplied native SecretKey directly with the provider. Never
   * exports it or reconstructs another key from its private material. */
  fun commitment(target: JSONObject, key: SecretKey): ByteArray {
    val message = canonicalBytes(target)
    try {
      val mac = Mac.getInstance("HmacSHA256")
      mac.init(key)
      val result = mac.doFinal(message)
      if (result.size != 32) throw CryptoUnavailable()
      return result
    } catch (_: GeneralSecurityException) { throw CryptoUnavailable() }
      catch (_: ProviderException) { throw CryptoUnavailable() }
      finally { message.fill(0) }
  }
  fun constantTimeEqual32(left: ByteArray, right: ByteArray): Boolean {
    if (left.size != 32 || right.size != 32) return false
    // With fixed equal lengths this JCA primitive has no data-dependent exit.
    return MessageDigest.isEqual(left, right)
  }
  fun matches(target: JSONObject, key: SecretKey, expected: ByteArray): Boolean {
    if (expected.size != 32) return false
    val actual = commitment(target, key)
    return try { constantTimeEqual32(actual, expected) } finally { actual.fill(0) }
  }
}
