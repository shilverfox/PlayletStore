package org.foundation.observability

import com.google.protobuf.CodedInputStream
import org.json.JSONArray
import org.json.JSONObject

/**
 * Whitelist view of AOSP debuggerd/proto/tombstone.proto (not a signal handler). Uses protobuf's
 * maintained decoder. Never retains registers, memory, names or messages.
 */
internal object AndroidTombstone {
  const val MAX_TRACE = 1048576

  private class Reader(data: ByteArray) {
    val input =
        CodedInputStream.newInstance(data).apply {
          setSizeLimit(MAX_TRACE)
          setRecursionLimit(8)
        }
    private var fields = 0

    fun tag(): Int {
      require(++fields <= 100000)
      val tag = input.readTag()
      require(tag == 0 || (tag and 7) !in setOf(3, 4)) // groups are not in this schema
      return tag
    }

    fun blob(max: Int): ByteArray {
      val size = input.readRawVarint32()
      require(size in 0..max)
      return input.readRawBytes(size)
    }

    fun text(max: Int): String =
        Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(blob(max))).toString()

    fun skip(tag: Int) {
      require(input.skipField(tag))
    }
  }

  fun frames(
      data: ByteArray,
      expectedPid: Int,
      expectedUid: Int,
      expectedArch: String,
      images: List<NativeDiagnosticImage> = emptyList()
  ): JSONArray {
    require(
        images.size <= 64 &&
            images.map { it.nativeBuildId.lowercase() }.toSet().size == images.size)
    require(data.size in 1..MAX_TRACE)
    val r = Reader(data)
    var pid = -1
    var tid = -1
    var uid = -1
    var arch = 0 // ARM32 is the official proto3 default
    val threads = ArrayList<ByteArray>()
    while (true) {
      when (val tag = r.tag()) {
        0 -> break
        8 -> arch = r.input.readEnum()
        40 -> pid = r.input.readUInt32()
        48 -> tid = r.input.readUInt32()
        56 -> uid = r.input.readUInt32()
        130 -> {
          require(threads.size < 256)
          threads.add(r.blob(MAX_TRACE))
        }
        else -> r.skip(tag)
      }
    }
    val actualArch =
        when (arch) {
          0 -> "arm"
          1 -> "arm64"
          2 -> "x86"
          3 -> "x86_64"
          else -> "unsupported"
        }
    require(pid == expectedPid && uid == expectedUid && tid > 0 && actualArch == expectedArch)
    var result: JSONArray? = null
    for (entry in threads) {
      val map = Reader(entry)
      var key = 0
      var value: ByteArray? = null
      while (true) {
        when (val tag = map.tag()) {
          0 -> break
          8 -> key = map.input.readUInt32()
          18 -> {
            require(value == null)
            value = map.blob(MAX_TRACE)
          }
          else -> map.skip(tag)
        }
      }
      if (key == tid && value != null) {
        require(result == null) // ambiguous duplicate crashing thread is rejected
        result = thread(value, tid, expectedArch, images)
      }
    }
    return result ?: JSONArray()
  }

  private fun thread(
      data: ByteArray,
      expectedTid: Int,
      arch: String,
      images: List<NativeDiagnosticImage>
  ): JSONArray {
    val r = Reader(data)
    var id = 0
    var count = 0
    val out = JSONArray()
    while (true) {
      when (val tag = r.tag()) {
        0 -> break
        8 -> id = r.input.readInt32()
        34 -> {
          require(++count <= 4096)
          val raw = r.blob(MAX_TRACE)
          if (out.length() < 32) frame(raw, arch, images)?.let { out.put(it) }
        }
        else -> r.skip(tag)
      }
    }
    require(id == expectedTid)
    return out
  }

  private fun frame(
      data: ByteArray,
      arch: String,
      images: List<NativeDiagnosticImage>
  ): JSONObject? {
    val r = Reader(data)
    var pc = 0L
    var path = ""
    var buildId = ""
    while (true) {
      when (val tag = r.tag()) {
        0 -> break
        8 -> pc = r.input.readUInt64()
        50 -> path = r.text(4096)
        66 -> buildId = r.text(128).lowercase()
        else -> r.skip(tag)
      }
    }
    val basename = path.substringAfterLast('/').substringAfterLast('!')
    val mapped = images.singleOrNull { it.nativeBuildId.lowercase() == buildId }?.assetId
    // A container's filename is not the embedded binary's identity. Never guess its library.
    if (mapped == null && (basename.endsWith(".apk") || basename.endsWith(".apex"))) return null
    val asset = mapped ?: basename
    if (asset.length !in 1..200 ||
        !Regex("[A-Za-z0-9_][A-Za-z0-9_.+\\-]*").matches(asset) ||
        !Regex("(?:[a-f0-9]{2}){4,64}").matches(buildId))
        return null
    return JSONObject()
        .put("assetId", asset)
        .put("arch", arch)
        .put("nativeBuildId", buildId)
        .put("relativeAddress", java.lang.Long.toUnsignedString(pc, 16))
  }
}
