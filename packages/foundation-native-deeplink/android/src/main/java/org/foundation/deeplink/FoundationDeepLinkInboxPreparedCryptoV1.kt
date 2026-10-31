package org.foundation.deeplink

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** Prepared AEAD/dual-active/successor primitive only. Explicit native key is
 * not OS authorization; no Context, key getter/create, Files, head, WAL, Store,
 * Session, React or readiness. Bootstrap AUTH is never used by this primitive. */
internal object FoundationDeepLinkInboxPreparedCryptoV1 {
  const val PURPOSE = FoundationDeepLinkInboxPreparedCodecV1.PURPOSE
  const val HEADER_BYTES = 10
  const val MAX_FRAME_BYTES = FoundationDeepLinkInboxPreparedCodecV1.MAX_PLAIN_BYTES + 38
  const val MIN_FRAME_BYTES = FoundationDeepLinkInboxPreparedCodecV1.MIN_PLAIN_BYTES + 38
  private const val PREFIX = "foundation-deeplink-inbox-prepare-aead-v1"
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class Authentication : IllegalStateException("E_INBOX_AUTHENTICATION")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")

  class PreparedCandidate private constructor(
    private val expected: FoundationDeepLinkInboxCodecV1.Scope,
    val transactionId: String, val beforeVersion: Long, val afterVersion: Long,
    before: ByteArray, after: ByteArray, beforeClear: ByteArray, afterClear: ByteArray,
    private val preparedDigest: String
  ) {
    private val oldFrame = before.copyOf(); private val newFrame = after.copyOf()
    private val oldClear = beforeClear.copyOf(); private val newClear = afterClear.copyOf()
    fun beforeFrame() = oldFrame.copyOf()
    fun candidateFrame() = newFrame.copyOf()
    fun beforeCanonicalBytes() = oldClear.copyOf()
    fun candidateCanonicalBytes() = newClear.copyOf()
    fun beforeLedger(): JSONObject = FoundationDeepLinkInboxCodecV1.decode(oldClear.copyOf(), expected)
    fun candidateLedger(): JSONObject = FoundationDeepLinkInboxCodecV1.decode(newClear.copyOf(), expected)
    fun frameHash() = preparedDigest
    override fun toString() = "PreparedCandidate(private-not-current)"
    internal companion object {
      internal fun authenticate(raw: ByteArray, scope: FoundationDeepLinkInboxCodecV1.Scope, key: SecretKey): PreparedCandidate = guard {
        FoundationDeepLinkInboxPreparedCodecV1.validateScope(scope)
        val frame = boundedFrame(raw)
        val head = frame.copyOfRange(0, HEADER_BYTES)
        val plain = crypto {
          val cipher = Cipher.getInstance("AES/GCM/NoPadding")
          cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, frame.copyOfRange(10,22)))
          cipher.updateAAD(aad(scope, head))
          cipher.doFinal(frame.copyOfRange(22,frame.size))
        }
        try {
          val body = FoundationDeepLinkInboxPreparedCodecV1.decode(plain,scope)
          val before = body.beforeFrame(); val after = body.candidateFrame()
          val a = FoundationDeepLinkInboxCryptoV1.openActive(before,scope,key)
          val b = FoundationDeepLinkInboxCryptoV1.openActive(after,scope,key)
          val old = a.ledger(); val fresh = b.ledger()
          FoundationDeepLinkInboxCodecV1.validateSuccessor(old,fresh,scope)
          need(old.getLong("version") == body.beforeVersion && fresh.getLong("version") == body.afterVersion)
          val oldBytes = a.canonicalBytes(); val newBytes = b.canonicalBytes()
          try { PreparedCandidate(scope.copy(),body.transactionId,body.beforeVersion,body.afterVersion,before,after,oldBytes,newBytes,hash(frame)) }
          finally { oldBytes.fill(0); newBytes.fill(0) }
        } finally { plain.fill(0) }
      }
    }
  }
  private fun need(ok: Boolean) { if (!ok) throw InvalidInput() }
  private inline fun <T> guard(work: () -> T): T = try { work() }
    catch (e: InvalidInput) { throw e } catch (e: Authentication) { throw e } catch (e: Capacity) { throw e }
    catch (_: FoundationDeepLinkInboxPreparedCodecV1.InvalidInput) { throw InvalidInput() }
    catch (_: FoundationDeepLinkInboxPreparedCodecV1.Capacity) { throw Capacity() }
    catch (_: FoundationDeepLinkInboxCryptoV1.InvalidInput) { throw InvalidInput() }
    catch (_: FoundationDeepLinkInboxCryptoV1.Capacity) { throw Capacity() }
    catch (_: FoundationDeepLinkInboxCryptoV1.Authentication) { throw Authentication() }
    catch (e: FoundationDeepLinkInboxCodecV1.Rejected) { if (e.code == "E_CAPACITY") throw Capacity() else throw InvalidInput() }
    catch (_: Exception) { throw InvalidInput() }
  private inline fun <T> crypto(work: () -> T): T = try { work() } catch (_: Exception) { throw Authentication() }
  private fun hash(raw: ByteArray) = MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { "%02x".format(it.toInt() and 255) }
  private fun u32(out: ByteArrayOutputStream, n: Int) { need(n >= 0); for (shift in intArrayOf(24,16,8,0)) out.write((n ushr shift) and 255) }
  private fun header(plainSize: Int): ByteArray {
    if (plainSize > FoundationDeepLinkInboxPreparedCodecV1.MAX_PLAIN_BYTES) throw Capacity()
    need(plainSize >= FoundationDeepLinkInboxPreparedCodecV1.MIN_PLAIN_BYTES)
    val out = ByteArrayOutputStream(10); out.write(byteArrayOf(70,68,73,80,1,1)); u32(out,plainSize+28); return out.toByteArray()
  }
  private fun aad(scope: FoundationDeepLinkInboxCodecV1.Scope, head: ByteArray): ByteArray {
    val out = ByteArrayOutputStream(); out.write(PREFIX.toByteArray(Charsets.US_ASCII)); out.write(0); out.write(head)
    for (value in listOf(scope.appId,scope.inboxInstallation,scope.platform,PURPOSE)) {
      val bytes = value.toByteArray(Charsets.US_ASCII); u32(out,bytes.size); out.write(bytes)
    }
    return out.toByteArray()
  }
  private fun boundedFrame(raw: ByteArray): ByteArray {
    if (raw.size > MAX_FRAME_BYTES) throw Capacity()
    need(raw.size >= MIN_FRAME_BYTES)
    val frame = raw.copyOf()
    need(frame[0] == 70.toByte() && frame[1] == 68.toByte() && frame[2] == 73.toByte() && frame[3] == 80.toByte())
    need(frame[4] == 1.toByte() && frame[5] == 1.toByte())
    var n = 0L; for (i in 6..9) n = (n shl 8) or (frame[i].toLong() and 255L)
    need(n == frame.size.toLong()-10 && n >= FoundationDeepLinkInboxPreparedCodecV1.MIN_PLAIN_BYTES+28)
    return frame
  }
  fun sealPrepared(beforeFrame: ByteArray, candidateFrame: ByteArray,
    expectedScope: FoundationDeepLinkInboxCodecV1.Scope, transactionId: String, existingNativeKey: SecretKey): ByteArray = guard {
    FoundationDeepLinkInboxPreparedCodecV1.validateScope(expectedScope)
    FoundationDeepLinkInboxPreparedCodecV1.validateTransaction(transactionId)
    // Preflight/freeze BOTH buffers before any Cipher lookup or native key use.
    val before = FoundationDeepLinkInboxPreparedCodecV1.boundedActive(beforeFrame)
    val after = FoundationDeepLinkInboxPreparedCodecV1.boundedActive(candidateFrame)
    val a = FoundationDeepLinkInboxCryptoV1.openActive(before,expectedScope,existingNativeKey)
    val b = FoundationDeepLinkInboxCryptoV1.openActive(after,expectedScope,existingNativeKey)
    val old = a.ledger(); val fresh = b.ledger()
    FoundationDeepLinkInboxCodecV1.validateSuccessor(old,fresh,expectedScope)
    val plain = FoundationDeepLinkInboxPreparedCodecV1.encode(expectedScope,transactionId,old.getLong("version"),fresh.getLong("version"),before,after)
    val head = header(plain.size)
    try {
      crypto {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,existingNativeKey)
        val nonce = cipher.iv?.copyOf() ?: throw Authentication()
        if (nonce.size != 12) throw Authentication()
        cipher.updateAAD(aad(expectedScope,head))
        val sealed = cipher.doFinal(plain)
        if (sealed.size != plain.size+16) throw Authentication()
        head + nonce + sealed
      }
    } finally { plain.fill(0) }
  }
  fun openPrepared(rawPrepared: ByteArray, expectedScope: FoundationDeepLinkInboxCodecV1.Scope, existingNativeKey: SecretKey): PreparedCandidate =
    PreparedCandidate.authenticate(rawPrepared,expectedScope,existingNativeKey)
}
