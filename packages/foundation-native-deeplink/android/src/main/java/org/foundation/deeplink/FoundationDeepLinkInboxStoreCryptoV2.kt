package org.foundation.deeplink

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** Native-private active crypto primitive, not an installation/key/floor/WAL
 * provider. No caller, Files/Session/React integration or capability enabled.
 * Key size/provenance/authorization belongs to a future native key provider;
 * this helper never exports key material or accepts a caller-provided nonce. */
internal object FoundationDeepLinkInboxStoreCryptoV2 {
  const val PURPOSE = "native-deep-link-inbox-active-v2"
  const val HEADER_BYTES = 10
  const val MAX_FRAME_BYTES = 524326
  private const val NONCE_BYTES = 12
  private const val TAG_BYTES = 16
  private const val MIN_SEALED_BYTES = NONCE_BYTES + TAG_BYTES + 1
  private const val MAX_SEALED_BYTES = FoundationDeepLinkInboxStoreCodecV2.MAX_PLAIN_BYTES + NONCE_BYTES + TAG_BYTES
  private const val PREFIX = "foundation-deeplink-inbox-aead-v2"

  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class Authentication : IllegalStateException("E_INBOX_AUTHENTICATION")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")

  /** Private defensive snapshot only; crypto validity never means stable,
   * received, current identity, native delivery or execution authority. */
  class CryptoCandidate private constructor(
    plain: ByteArray,
    private val expected: FoundationDeepLinkInboxStoreCodecV2.Scope,
    private val digest: String
  ) {
    private val captured = plain.copyOf()
    fun ledger(): JSONObject = FoundationDeepLinkInboxStoreCodecV2.decodeProjection(captured.copyOf(), expected)
    fun canonicalBytes(): ByteArray = captured.copyOf()
    fun frameHash(): String = digest
    override fun toString() = "CryptoCandidate(private)"
    internal companion object {
      internal fun authenticate(rawFrame: ByteArray, scope: FoundationDeepLinkInboxStoreCodecV2.Scope, existingKey: SecretKey): CryptoCandidate {
        scope(scope)
        val frame = boundedFrame(rawFrame) // Complete frame preflight before touching JCA/key.
        val head = frame.copyOfRange(0, HEADER_BYTES)
        val plain = crypto {
          val cipher = Cipher.getInstance("AES/GCM/NoPadding")
          cipher.init(Cipher.DECRYPT_MODE, existingKey, GCMParameterSpec(128, frame.copyOfRange(HEADER_BYTES, HEADER_BYTES + NONCE_BYTES)))
          cipher.updateAAD(aad(scope, head))
          cipher.doFinal(frame.copyOfRange(HEADER_BYTES + NONCE_BYTES, frame.size))
        }
        try {
          val exact = canonical(plain, scope)
          try {
            val digest = crypto { MessageDigest.getInstance("SHA-256").digest(frame).joinToString("") { "%02x".format(it) } }
            return CryptoCandidate(exact, scope.copy(), digest)
          } finally { exact.fill(0) }
        } finally { plain.fill(0) }
      }
    }

  }

  private fun requireInput(ok: Boolean) { if (!ok) throw InvalidInput() }
  private fun scope(scope: FoundationDeepLinkInboxStoreCodecV2.Scope) {
    decodeErrors {
      FoundationDeepLinkInboxCodecV1.app(scope.appId)
      FoundationDeepLinkInboxCodecV1.uuid(scope.inboxInstallation)
      requireInput(scope.platform == "android")
    }
  }
  private inline fun <T> decodeErrors(work: () -> T): T = try { work() }
    catch (e: InvalidInput) { throw e }
    catch (e: Capacity) { throw e }
    catch (e: FoundationDeepLinkInboxStoreCodecV2.Rejected) {
      if (e.code == "E_CAPACITY") throw Capacity() else throw InvalidInput()
    } catch (e: FoundationDeepLinkInboxCodecV1.Rejected) { if(e.code=="E_CAPACITY") throw Capacity() else throw InvalidInput() } catch (_: Exception) { throw InvalidInput() }
  private inline fun <T> crypto(work: () -> T): T = try { work() }
    catch (_: Exception) { throw Authentication() }
  private fun u32(bytes: ByteArray, offset: Int): Long {
    var value = 0L
    for (i in 0..3) value = (value shl 8) or (bytes[offset + i].toLong() and 255L)
    return value
  }
  private fun putU32(out: ByteArrayOutputStream, value: Int) {
    requireInput(value >= 0)
    for (shift in intArrayOf(24, 16, 8, 0)) out.write((value ushr shift) and 255)
  }
  private fun header(plainBytes: Int): ByteArray {
    if (plainBytes > FoundationDeepLinkInboxStoreCodecV2.MAX_PLAIN_BYTES) throw Capacity()
    requireInput(plainBytes > 0)
    val out = ByteArrayOutputStream(HEADER_BYTES)
    out.write(byteArrayOf(70, 68, 73, 66, 2, 1))
    putU32(out, plainBytes + NONCE_BYTES + TAG_BYTES)
    return out.toByteArray()
  }
  private fun aad(scope: FoundationDeepLinkInboxStoreCodecV2.Scope, header: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    out.write(PREFIX.toByteArray(Charsets.US_ASCII)); out.write(0); out.write(header)
    // Scope validation guarantees ASCII, not lossy replacement of arbitrary text.
    for (text in listOf(scope.appId, scope.inboxInstallation, scope.platform, PURPOSE)) {
      val bytes = text.toByteArray(Charsets.US_ASCII)
      putU32(out, bytes.size); out.write(bytes)
    }
    return out.toByteArray()
  }
  private fun boundedFrame(raw: ByteArray): ByteArray {
    if (raw.size > MAX_FRAME_BYTES) throw Capacity()
    requireInput(raw.size >= HEADER_BYTES + MIN_SEALED_BYTES)
    val frame = raw.copyOf()
    requireInput(frame[0] == 70.toByte() && frame[1] == 68.toByte() && frame[2] == 73.toByte() && frame[3] == 66.toByte())
    requireInput(frame[4] == 2.toByte() && frame[5] == 1.toByte())
    val sealedBytes = u32(frame, 6)
    requireInput(sealedBytes in MIN_SEALED_BYTES.toLong()..MAX_SEALED_BYTES.toLong())
    requireInput(sealedBytes == frame.size.toLong() - HEADER_BYTES)
    return frame
  }
  private fun canonical(raw: ByteArray, expected: FoundationDeepLinkInboxStoreCodecV2.Scope): ByteArray = decodeErrors {
    val ledger = FoundationDeepLinkInboxStoreCodecV2.decodeProjection(raw, expected)
    val encoded = FoundationDeepLinkInboxStoreCodecV2.encodeProjection(ledger, expected)
    requireInput(encoded.contentEquals(raw))
    encoded
  }

  fun sealActive(ledger: JSONObject, scope: FoundationDeepLinkInboxStoreCodecV2.Scope, existingKey: SecretKey): ByteArray {
    scope(scope)
    // Re-decode the encoded snapshot, so concurrent changes to caller-owned JSON
    // cannot cause an unvalidated plaintext to reach JCA after the first pass.
    val plain = decodeErrors { canonical(FoundationDeepLinkInboxStoreCodecV2.encodeProjection(ledger, scope), scope) }
    val head = header(plain.size)
    try {
      return crypto {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, existingKey)
        val nonce = cipher.iv?.copyOf() ?: throw Authentication()
        if (nonce.size != NONCE_BYTES) throw Authentication()
        cipher.updateAAD(aad(scope, head))
        val sealed = cipher.doFinal(plain)
        if (sealed.size != plain.size + TAG_BYTES) throw Authentication()
        head + nonce + sealed
      }
    } finally { plain.fill(0) }
  }

  fun openActive(rawFrame: ByteArray, scope: FoundationDeepLinkInboxStoreCodecV2.Scope, existingKey: SecretKey): CryptoCandidate =
    CryptoCandidate.authenticate(rawFrame, scope, existingKey)
}
