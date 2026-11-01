// Retained pre-optimization codec, captured verbatim for dirty-input compatibility.
// Original full source SHA256: 3bd822b4f75e947d3b79c964a2baf9273c100c285abc8f74d99c0e913972af1e
object LegacyBase64Codec {
  private const val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

  // java.util.Base64 requires Android API26; the host supports API24.
  private fun encode(bytes: ByteArray): String = buildString {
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

  private fun decode(value: String): ByteArray {
    check(value.length % 4 == 0)
    val out = java.io.ByteArrayOutputStream()
    var i = 0
    while (i < value.length) {
      val a = alphabet.indexOf(value[i++])
      val b = alphabet.indexOf(value[i++])
      val c = alphabet.indexOf(value[i++])
      val d = alphabet.indexOf(value[i++])
      check(a >= 0 && b >= 0)
      out.write((a shl 2) or (b ushr 4))
      if (c >= 0) out.write((b shl 4) or (c ushr 2))
      if (d >= 0) {
        check(c >= 0)
        out.write((c shl 6) or d)
      }
    }
    return out.toByteArray().also { check(encode(it) == value) }
  }
}
