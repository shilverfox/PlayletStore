package org.foundation.deeplink

import java.io.ByteArrayOutputStream
import java.security.MessageDigest

/** Candidate native-private S2a bytes ONLY. No key/IO/bootstrap effects,
 * delivery authority, Stable result, Session, bridge or capabilities. */
internal object FoundationDeepLinkInboxBootstrapCodecV1 {
  const val MAX_BINDING_BYTES = 16384
  const val PURPOSE = "native-deep-link-inbox-bootstrap-v1"
  const val POSSESSION_PURPOSE = "foundation-deeplink-inbox-bootstrap-possession-v1"
  private const val TAG_BYTES = 32
  private const val FIXED_BYTES = 4 + 1 + 4 + 4 + TAG_BYTES
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")

  /** This is a strictly decoded byte snapshot, NOT authenticated or durable. */
  class Binding private constructor(
    private val captured: ByteArray,
    private val frame: ByteArray,
    private val tag: ByteArray,
    private val body: ByteArray,
    private val expected: FoundationDeepLinkInboxCodecV1.Scope
  ) {
    fun bytes(): ByteArray = captured.copyOf()
    fun activeFrame(): ByteArray = frame.copyOf()
    fun tag32(): ByteArray = tag.copyOf()
    fun possessionInput(): ByteArray = POSSESSION_PURPOSE.toByteArray(Charsets.US_ASCII) + byteArrayOf(0) + body.copyOf()
    fun scope(): FoundationDeepLinkInboxCodecV1.Scope = expected.copy()
    fun rawHash(): String = hash(captured)
    override fun toString(): String = "InboxBootstrapBinding(unverified-private)"
    companion object {
      internal fun parse(raw: ByteArray, scope: FoundationDeepLinkInboxCodecV1.Scope): Binding {
        val copied = preflight(raw)
        val descriptorLength = u32(copied, 5).toInt()
        val descriptorEnd = 9 + descriptorLength
        val wanted = descriptorBytes(scope)
        need(copied.copyOfRange(9, descriptorEnd).contentEquals(wanted))
        val frameLength = u32(copied, descriptorEnd).toInt()
        val frameStart = descriptorEnd + 4
        val frameEnd = frameStart + frameLength
        val frame = copied.copyOfRange(frameStart, frameEnd)
        activeFrame(frame)
        return Binding(copied, frame, copied.copyOfRange(frameEnd, copied.size), copied.copyOfRange(0, frameEnd), scope.copy())
      }
    }
  }
  private fun need(ok: Boolean) { if (!ok) throw InvalidInput() }
  internal fun scope(scope: FoundationDeepLinkInboxCodecV1.Scope) {
    try {
      FoundationDeepLinkInboxCodecV1.app(scope.appId)
      FoundationDeepLinkInboxCodecV1.uuid(scope.inboxInstallation)
      need(scope.platform == "android")
    } catch (_: Exception) { throw InvalidInput() }
  }
  /** Fixed canonical ASCII descriptor grammar. Comparing the ENTIRE raw input
   * to these validated bytes rejects duplicate/unknown/missing keys, invalid
   * UTF8, noncanonical numeric tokens, whitespace/trailing/escape aliases
   * without first parsing through a precision-losing platform JSON decoder. */
  fun descriptorBytes(scope: FoundationDeepLinkInboxCodecV1.Scope): ByteArray {
    scope(scope)
    return ("{\"appId\":\"${scope.appId}\",\"formatVersion\":1,\"inboxInstallation\":\"${scope.inboxInstallation}\",\"keyPolicyVersion\":1,\"platform\":\"android\",\"purpose\":\"$PURPOSE\"}").toByteArray(Charsets.US_ASCII)
  }
  fun descriptorHash(scope: FoundationDeepLinkInboxCodecV1.Scope): String = hash(descriptorBytes(scope))
  internal fun hash(raw: ByteArray): String {
    val digits = "0123456789abcdef"
    return MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") { val b = it.toInt() and 255; "${digits[b ushr 4]}${digits[b and 15]}" }
  }
  private fun u32(raw: ByteArray, at: Int): Long {
    var v = 0L
    for (n in 0..3) v = (v shl 8) or (raw[at + n].toLong() and 255L)
    return v
  }
  private fun put32(out: ByteArrayOutputStream, v: Int) {
    need(v >= 0)
    for (n in intArrayOf(24, 16, 8, 0)) out.write((v ushr n) and 255)
  }
  /** Shape-only bounded preflight before any provider OS/JCA read. */
  internal fun preflight(raw: ByteArray): ByteArray {
    if (raw.size > MAX_BINDING_BYTES) throw Capacity()
    need(raw.size >= FIXED_BYTES + 1 + 39)
    val b = raw.copyOf()
    need(b[0] == 70.toByte() && b[1] == 68.toByte() && b[2] == 73.toByte() && b[3] == 73.toByte() && b[4] == 1.toByte())
    val d = u32(b, 5)
    need(d in 1L..(MAX_BINDING_BYTES - FIXED_BYTES - 39).toLong())
    val end = 9L + d
    need(end + 4 + TAG_BYTES <= b.size.toLong())
    val f = u32(b, end.toInt())
    need(f in 39L..FoundationDeepLinkInboxCryptoV1.MAX_FRAME_BYTES.toLong())
    need(end + 4 + f + TAG_BYTES == b.size.toLong())
    activeFrame(b.copyOfRange((end + 4).toInt(), (end + 4 + f).toInt()))
    return b
  }
  private fun activeFrame(frame: ByteArray) {
    need(frame.size >= 39)
    need(frame[0] == 70.toByte() && frame[1] == 68.toByte() && frame[2] == 73.toByte() && frame[3] == 66.toByte())
    need(frame[4] == 1.toByte() && frame[5] == 1.toByte())
    need(u32(frame, 6) == frame.size.toLong() - 10)
    need(frame.size <= FoundationDeepLinkInboxCryptoV1.MAX_FRAME_BYTES)
  }
  fun decode(raw: ByteArray, scope: FoundationDeepLinkInboxCodecV1.Scope): Binding {
    scope(scope)
    return Binding.parse(raw, scope)
  }
  /** Byte framing only. Tag is caller native input; no MAC/key/grant created. */
  fun encode(scope: FoundationDeepLinkInboxCodecV1.Scope, frame: ByteArray, tag32: ByteArray): ByteArray {
    val descriptor = descriptorBytes(scope)
    if (frame.size > MAX_BINDING_BYTES || descriptor.size.toLong() + frame.size + FIXED_BYTES > MAX_BINDING_BYTES) throw Capacity()
    need(tag32.size == TAG_BYTES)
    val copied = frame.copyOf(); activeFrame(copied)
    val out = ByteArrayOutputStream()
    out.write(byteArrayOf(70,68,73,73,1)); put32(out, descriptor.size); out.write(descriptor)
    put32(out, copied.size); out.write(copied); out.write(tag32.copyOf())
    return decode(out.toByteArray(), scope).bytes()
  }
}
