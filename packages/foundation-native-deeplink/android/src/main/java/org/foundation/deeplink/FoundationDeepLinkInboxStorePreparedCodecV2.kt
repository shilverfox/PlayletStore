package org.foundation.deeplink

import java.io.ByteArrayOutputStream
import java.security.MessageDigest

/** Native-private prepared BODY structure only. No AEAD/OS/Files/head/Store
 * authority. A Structure is not authenticated and never means current/stable.
 * Existing active/ledger parsers remain unchanged. */
internal object FoundationDeepLinkInboxStorePreparedCodecV2 {
  const val PURPOSE = "native-deep-link-inbox-prepare-v2"
  const val FIXED_BYTES = 209
  const val MIN_ACTIVE_BYTES = 39
  const val MAX_ACTIVE_BYTES = FoundationDeepLinkInboxStoreCryptoV2.MAX_FRAME_BYTES
  const val MIN_PLAIN_BYTES = FIXED_BYTES + 1 + 2 * MIN_ACTIVE_BYTES
  const val MAX_PLAIN_BYTES = FIXED_BYTES + 256 + 2 * MAX_ACTIVE_BYTES
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")

  /** Defensive, structural snapshot only; cannot mint an authenticated result. */
  class Reference(mode: Int, deepLinkRegistryVersion: Long, deepLinkRegistryDigest: ByteArray) {
    val mode=mode; val deepLinkRegistryVersion=deepLinkRegistryVersion
    private val digest=deepLinkRegistryDigest.let{need(it.size==32);it.copyOf()}
    fun digestBytes()=digest.copyOf()
    fun copy()=Reference(mode,deepLinkRegistryVersion,digest)
  }
  internal fun validateReference(r:Reference) {
    val d=r.digestBytes();need(d.size==32)
    when(r.mode){0,1->need(r.deepLinkRegistryVersion==0L&&d.all{it==0.toByte()});2->need(r.deepLinkRegistryVersion in 1..FoundationDeepLinkInboxCodecV1.MAX&&d.any{it!=0.toByte()});else->need(false)}
  }
  class Structure private constructor(
    private val expected: FoundationDeepLinkInboxStoreCodecV2.Scope,
    val transactionId: String, val beforeVersion: Long, val afterVersion: Long,
    before: ByteArray, candidate: ByteArray, beforeHash: ByteArray, afterHash: ByteArray, reference: Reference
  ) {
    private val ref=reference.copy()
    fun reference()=ref.copy()
    private val oldFrame = before.copyOf()
    private val newFrame = candidate.copyOf()
    private val oldHash = beforeHash.copyOf()
    private val newHash = afterHash.copyOf()
    fun scope() = expected.copy()
    fun beforeFrame() = oldFrame.copyOf()
    fun candidateFrame() = newFrame.copyOf()
    fun beforeHash() = oldHash.copyOf()
    fun candidateHash() = newHash.copyOf()
    override fun toString() = "PreparedStructure(private-not-authenticated)"
    internal companion object {
      internal fun parse(raw: ByteArray, scope: FoundationDeepLinkInboxStoreCodecV2.Scope): Structure = protect {
        validateScope(scope)
        if (raw.size > MAX_PLAIN_BYTES) throw Capacity()
        need(raw.size >= MIN_PLAIN_BYTES)
        val r = Reader(raw.copyOf())
        need(r.ascii(4) == "FDPT" && r.u8() == 2)
        val appLength = r.u16(); need(appLength in 1..256)
        val app = r.ascii(appLength); FoundationDeepLinkInboxCodecV1.app(app)
        val install = r.ascii(36); FoundationDeepLinkInboxCodecV1.uuid(install)
        need(r.u8() == 1 && app == scope.appId && install == scope.inboxInstallation)
        val tx = r.ascii(36); validateTransaction(tx)
        val bv = r.safeU64(); val bh = r.bytes(32)
        val av = r.safeU64(); versions(bv, av); val ah = r.bytes(32)
        val before = r.active(); val after = r.active()
        val ref=Reference(r.u8(),r.safeU64(true),r.bytes(32));validateReference(ref)
        boundedActive(before,if(ref.mode==1)1 else 2);boundedActive(after,2)
        need(r.remaining() == 0)
        need(MessageDigest.isEqual(bh, digest(before)) && MessageDigest.isEqual(ah, digest(after)))
        Structure(scope.copy(), tx, bv, av, before, after, bh, ah, ref)
      }
    }
  }

  private fun need(ok: Boolean) { if (!ok) throw InvalidInput() }
  private inline fun <T> protect(work: () -> T): T = try { work() }
    catch (e: InvalidInput) { throw e } catch (e: Capacity) { throw e }
    catch (e: FoundationDeepLinkInboxCodecV1.Rejected) {
      if (e.code == "E_CAPACITY") throw Capacity() else throw InvalidInput()
    } catch (_: Exception) { throw InvalidInput() }
  internal fun validateScope(scope: FoundationDeepLinkInboxStoreCodecV2.Scope) = protect {
    FoundationDeepLinkInboxCodecV1.app(scope.appId)
    FoundationDeepLinkInboxCodecV1.uuid(scope.inboxInstallation)
    need(scope.platform == "android")
  }
  internal fun validateTransaction(transactionId: String) = protect {
    FoundationDeepLinkInboxCodecV1.uuid(transactionId); Unit
  }
  private fun versions(before: Long, after: Long) {
    need(before >= 1 && before < FoundationDeepLinkInboxCodecV1.MAX && after == before + 1)
  }
  /** Complete fixed active-frame shape check, not AES/ledger authentication. */
  internal fun boundedActive(raw: ByteArray, version: Int): ByteArray = protect {
    if (raw.size > MAX_ACTIVE_BYTES) throw Capacity()
    need(raw.size >= MIN_ACTIVE_BYTES)
    val copy = raw.copyOf()
    need(copy[0] == 70.toByte() && copy[1] == 68.toByte() && copy[2] == 73.toByte() && copy[3] == 66.toByte())
    need(copy[4] == version.toByte() && copy[5] == 1.toByte())
    var length = 0L
    for (i in 6..9) length = (length shl 8) or (copy[i].toLong() and 255L)
    need(length >= 29 && length == copy.size.toLong() - 10)
    copy
  }
  private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
  private fun u16(out: ByteArrayOutputStream, value: Int) {
    need(value in 0..65535); out.write(value ushr 8); out.write(value and 255)
  }
  private fun u32(out: ByteArrayOutputStream, value: Int) {
    need(value >= 0); for (shift in intArrayOf(24,16,8,0)) out.write((value ushr shift) and 255)
  }
  private fun u64(out: ByteArrayOutputStream, value: Long) {
    need(value in 0..FoundationDeepLinkInboxCodecV1.MAX)
    for (shift in intArrayOf(56,48,40,32,24,16,8,0)) out.write(((value ushr shift) and 255L).toInt())
  }
  fun encode(scope: FoundationDeepLinkInboxStoreCodecV2.Scope, transactionId: String,
    beforeVersion: Long, afterVersion: Long, beforeFrame: ByteArray, candidateFrame: ByteArray, reference: Reference): ByteArray = protect {
    validateScope(scope); validateTransaction(transactionId); versions(beforeVersion, afterVersion)
    // Freeze BOTH caller buffers and preflight all bounds before hashing.
    val ref=reference.copy();validateReference(ref)
    val before = boundedActive(beforeFrame,if(ref.mode==1)1 else 2); val after = boundedActive(candidateFrame,2)
    val size = FIXED_BYTES.toLong() + scope.appId.length + before.size + after.size
    if (size > MAX_PLAIN_BYTES) throw Capacity()
    val out = ByteArrayOutputStream(size.toInt())
    out.write("FDPT".toByteArray(Charsets.US_ASCII)); out.write(2)
    u16(out, scope.appId.length); out.write(scope.appId.toByteArray(Charsets.US_ASCII))
    out.write(scope.inboxInstallation.toByteArray(Charsets.US_ASCII)); out.write(1)
    out.write(transactionId.toByteArray(Charsets.US_ASCII)); u64(out, beforeVersion); out.write(digest(before))
    u64(out, afterVersion); out.write(digest(after))
    u32(out, before.size); out.write(before); u32(out, after.size); out.write(after)
    out.write(ref.mode);u64(out,ref.deepLinkRegistryVersion);out.write(ref.digestBytes())
    val encoded = out.toByteArray(); need(encoded.size == size.toInt()); encoded
  }
  fun decode(raw: ByteArray, expectedScope: FoundationDeepLinkInboxStoreCodecV2.Scope): Structure = Structure.parse(raw, expectedScope)
  private class Reader(private val raw: ByteArray) {
    private var cursor = 0
    fun remaining() = raw.size - cursor
    fun bytes(count: Int): ByteArray {
      need(count >= 0 && count <= remaining())
      val result = raw.copyOfRange(cursor, cursor + count); cursor += count; return result
    }
    fun u8(): Int { need(remaining() >= 1); return raw[cursor++].toInt() and 255 }
    fun u16() = (u8() shl 8) or u8()
    private fun u32(): Long { var v = 0L; repeat(4) { v = (v shl 8) or u8().toLong() }; return v }
    fun safeU64(allowZero: Boolean=false): Long {
      var v = 0L
      repeat(8) {
        val next = u8().toLong()
        // No signed wrap/Double conversion, including hostile high-bit values.
        need(v <= (FoundationDeepLinkInboxCodecV1.MAX - next) / 256)
        v = v * 256 + next
      }
      need(v >= if(allowZero)0 else 1); return v
    }
    fun ascii(count: Int): String {
      val value = bytes(count); need(value.all { (it.toInt() and 255) <= 127 })
      return String(value, Charsets.US_ASCII)
    }
    fun active(): ByteArray {
      val length = u32()
      if (length > MAX_ACTIVE_BYTES) throw Capacity()
      need(length >= MIN_ACTIVE_BYTES && length <= remaining().toLong())
      return bytes(length.toInt())
    }
  }
}
