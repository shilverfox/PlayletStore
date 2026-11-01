import java.lang.management.ManagementFactory
import java.util.Random
import org.foundation.storage.FoundationRecoverableCommit

val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

class Codec(val instance: Any) {
  private val encode =
      instance.javaClass.getDeclaredMethod("encode", ByteArray::class.java).apply {
        isAccessible = true
      }
  private val decode =
      instance.javaClass.getDeclaredMethod("decode", String::class.java).apply {
        isAccessible = true
      }

  fun encoded(bytes: ByteArray) = encode.invoke(instance, bytes) as String

  fun decoded(value: String): ByteArray? =
      try {
        decode.invoke(instance, value) as ByteArray
      } catch (e: java.lang.reflect.InvocationTargetException) {
        null
      }
}

fun main(args: Array<String>) {
  val old = Codec(LegacyBase64Codec)
  val next = Codec(FoundationRecoverableCommit.Companion)
  val random = Random(20261101)
  var cases = 0L
  fun same(value: String) {
    val a = old.decoded(value)
    val b = next.decoded(value)
    check((a == null && b == null) || (a != null && b != null && a.contentEquals(b))) {
      "Codec acceptance differs"
    }
    cases++
  }
  if (args.firstOrNull() != "benchmark") {
    for (size in 0..1024) {
      val bytes = ByteArray(size).also { random.nextBytes(it) }
      val expected = java.util.Base64.getEncoder().encodeToString(bytes)
      check(old.encoded(bytes) == expected && next.encoded(bytes) == expected)
      same(expected)
    }
    // Every one-/two-byte final group, including every noncanonical pad-bit alias.
    for (a in alphabet) for (b in alphabet) same("$a$b==")
    for (a in alphabet) for (b in alphabet) for (c in alphabet) same("$a$b$c=")
    // Every unpadded final quartet: all 2^24 possible three-byte groups.
    for (a in alphabet) for (b in alphabet) for (c in alphabet) for (d in alphabet) same("$a$b$c$d")
    for (seed in listOf("", "AA==", "AAA=", "AAAA", "AAAAAA==", "AAAAAAAA")) {
      same(seed)
      for (position in 0 until seed.length) for (code in 0..255) same(
          seed.substring(0, position) + code.toChar() + seed.substring(position + 1))
      for (extra in
          listOf("=", "==", "===", "\n", "\r", " ", "\t", "é", "\u0100", "\uD800", "\uFFFF")) {
        same(extra + seed)
        same(seed + extra)
        for (position in seed.indices) same(
            seed.substring(0, position) + extra + seed.substring(position))
      }
    }
    repeat(20000) {
      same(CharArray(random.nextInt(40)) { random.nextInt(512).toChar() }.concatToString())
    }
    println(
        "{\"strictDifferentialCases\":$cases,\"allOneTwoThreeByteFinalGroups\":true,\"dirtyInputsEquivalent\":true}")
    return
  }
  val bean = ManagementFactory.getThreadMXBean()
  fun measure(work: () -> Unit): Long {
    repeat(2) { work() }
    return List(5) {
          val start = bean.currentThreadCpuTime
          work()
          bean.currentThreadCpuTime - start
        }
        .sorted()[2]
  }
  for (size in listOf(64, 65536, 1048576)) {
    val bytes = ByteArray(size).also { random.nextBytes(it) }
    val value = old.encoded(bytes)
    val repetitions = if (size == 64) 100 else 1
    val legacyEncode =
        measure { repeat(repetitions) { check(old.encoded(bytes) == value) } } / repetitions
    val nextEncode =
        measure { repeat(repetitions) { check(next.encoded(bytes) == value) } } / repetitions
    val legacyDecode =
        measure { repeat(repetitions) { check(old.decoded(value)!!.contentEquals(bytes)) } } /
            repetitions
    val nextDecode =
        measure { repeat(repetitions) { check(next.decoded(value)!!.contentEquals(bytes)) } } /
            repetitions
    println(
        "{\"bytes\":$size,\"hostThreadCPUNanosMedian\":{\"oldEncode\":$legacyEncode,\"newEncode\":$nextEncode,\"oldDecode\":$legacyDecode,\"newDecode\":$nextDecode}}")
  }
}
