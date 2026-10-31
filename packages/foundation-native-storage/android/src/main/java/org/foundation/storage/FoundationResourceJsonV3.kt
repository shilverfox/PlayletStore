package org.foundation.storage

import java.math.BigDecimal
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction
import org.json.JSONArray
import org.json.JSONObject

/**
 * Bounded JSON reader before Android's JSONObject parser can discard duplicate keys or round an
 * invalid integer. No filesystem, key or authority operations.
 */
object FoundationResourceJsonV3 {
  fun parse(bytes: ByteArray, limit: Int = 1048576): Any {
    require(bytes.isNotEmpty() && bytes.size <= limit) { "E_RESOURCE_JSON_BUDGET" }
    val text =
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes))
            .toString()
    return Reader(text).read()
  }

  fun utf8(value: String): ByteArray {
    val buffer =
        Charsets.UTF_8.newEncoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .encode(CharBuffer.wrap(value))
    return ByteArray(buffer.remaining()).also { buffer.get(it) }
  }

  fun bytes(value: Any, limit: Int = 1048576): ByteArray {
    val encoded = utf8(canonical(value, limit))
    require(encoded.isNotEmpty() && encoded.size <= limit) { "E_RESOURCE_JSON_BUDGET" }
    return encoded
  }

  fun copy(value: JSONObject, limit: Int = 1048576): JSONObject =
      parse(bytes(value, limit), limit) as JSONObject

  fun exact(value: JSONObject, keys: Set<String>) {
    require(value.keys().asSequence().toSet() == keys) { "E_RESOURCE_SCHEMA" }
  }

  fun uint(value: Any, minimum: Long = 0): Long {
    require(value is Number) { "E_RESOURCE_NUMBER" }
    val number = BigDecimal(value.toString())
    val result =
        try {
          number.longValueExact()
        } catch (_: ArithmeticException) {
          error("E_RESOURCE_NUMBER")
        }
    require(result in minimum..RESOURCE_MAX_V3) { "E_RESOURCE_NUMBER" }
    return result
  }

  fun identity(value: JSONObject): ResourceIdentityV3 {
    exact(value, setOf("installation", "appId", "environment", "accountId", "generation"))
    val account = value.get("accountId")
    require(account === JSONObject.NULL || account is String) { "E_RESOURCE_IDENTITY" }
    return ResourceIdentityV3(
        string(value.get("installation")),
        string(value.get("appId")),
        string(value.get("environment")),
        if (account === JSONObject.NULL) null else account as String,
        uint(value.get("generation")))
  }

  fun json(identity: ResourceIdentityV3) =
      JSONObject()
          .put("installation", identity.installation)
          .put("appId", identity.appId)
          .put("environment", identity.environment)
          .put("accountId", identity.accountId ?: JSONObject.NULL)
          .put("generation", identity.generation)

  fun fence(value: JSONObject): ResourceFenceV3 {
    exact(
        value, setOf("installation", "bootId", "realmId", "environment", "generation", "revision"))
    return ResourceFenceV3(
        string(value.get("installation")),
        string(value.get("bootId")),
        string(value.get("realmId")),
        string(value.get("environment")),
        uint(value.get("generation")),
        uint(value.get("revision")))
  }

  fun string(value: Any): String {
    require(value is String) { "E_RESOURCE_STRING" }
    return value
  }

  fun canonical(value: Any?): String = canonical(value, 1048576)

  fun canonical(value: Any?, limit: Int): String = Writer(limit).write(value)

  /** Fixed cross-platform quoting with the same output budget as the writer. */
  fun quote(value: String): String = Writer(1048576).quoted(value)

  private class Writer(private val limit: Int) {
    private val output = StringBuilder(minOf(limit.coerceAtLeast(0), 4096))
    private val active = java.util.IdentityHashMap<Any, Boolean>()
    private var byteCount = 0
    private var nodes = 0

    init {
      require(limit in 1..4194304) { "E_RESOURCE_JSON_BUDGET" }
    }

    private fun append(char: Char, bytes: Int = 1) {
      require(byteCount.toLong() + bytes <= limit.toLong()) { "E_RESOURCE_JSON_BUDGET" }
      byteCount += bytes
      output.append(char)
    }

    private fun ascii(text: String) {
      require(byteCount.toLong() + text.length <= limit.toLong()) { "E_RESOURCE_JSON_BUDGET" }
      byteCount += text.length
      output.append(text)
    }

    private fun string(text: String) {
      append('"')
      var index = 0
      while (index < text.length) {
        val char = text[index++]
        when (char.code) {
          34 -> {
            append('\\')
            append('"')
          }
          92 -> {
            append('\\')
            append('\\')
          }
          8 -> {
            append('\\')
            append('b')
          }
          12 -> {
            append('\\')
            append('f')
          }
          10 -> {
            append('\\')
            append('n')
          }
          13 -> {
            append('\\')
            append('r')
          }
          9 -> {
            append('\\')
            append('t')
          }
          else ->
              when {
                char.code < 32 -> {
                  append('\\')
                  append('u')
                  ascii(char.code.toString(16).padStart(4, '0'))
                }
                char.isHighSurrogate() -> {
                  require(index < text.length && text[index].isLowSurrogate()) {
                    "E_RESOURCE_JSON_UNICODE"
                  }
                  // Account for the complete code point before appending either half.
                  require(byteCount.toLong() + 4 <= limit.toLong()) { "E_RESOURCE_JSON_BUDGET" }
                  output.append(char).append(text[index++])
                  byteCount += 4
                }
                char.isLowSurrogate() -> error("E_RESOURCE_JSON_UNICODE")
                else -> append(char, if (char.code < 128) 1 else if (char.code < 2048) 2 else 3)
              }
        }
      }
      append('"')
    }

    private fun number(value: Number) {
      val decimal = BigDecimal(value.toString())
      require(decimal.toDouble().isFinite()) { "E_RESOURCE_NUMBER" }
      if (decimal.signum() == 0) {
        append('0')
        return
      }
      val normalized = decimal.stripTrailingZeros()
      val precision = normalized.precision().toLong()
      val scale = normalized.scale().toLong()
      val digits =
          when {
            scale <= 0 -> precision - scale
            precision > scale -> precision + 1
            else -> scale + 2
          } + if (normalized.signum() < 0) 1 else 0
      // Never expand an exponent (including native-created BigDecimal) before
      // proving that its actual plain form fits. All arithmetic is wide.
      require(digits <= limit.toLong() - byteCount) { "E_RESOURCE_JSON_BUDGET" }
      ascii(normalized.toPlainString())
    }

    private fun value(value: Any?, depth: Int) {
      require(depth <= 64 && ++nodes <= 131072) { "E_RESOURCE_JSON_COMPLEXITY" }
      when (value) {
        null,
        JSONObject.NULL -> ascii("null")
        is String -> string(value)
        is Boolean -> ascii(value.toString())
        is Number -> number(value)
        is JSONObject -> {
          require(value.length() <= 131072 && active.put(value, true) == null) {
            "E_RESOURCE_JSON_COMPLEXITY"
          }
          try {
            append('{')
            val keys = value.keys().asSequence().toList().sorted()
            for ((index, key) in keys.withIndex()) {
              if (index != 0) append(',')
              string(key)
              append(':')
              value(value.get(key), depth + 1)
            }
            append('}')
          } finally {
            active.remove(value)
          }
        }
        is JSONArray -> {
          require(value.length() <= 131072 && active.put(value, true) == null) {
            "E_RESOURCE_JSON_COMPLEXITY"
          }
          try {
            append('[')
            for (index in 0 until value.length()) {
              if (index != 0) append(',')
              value(value.get(index), depth + 1)
            }
            append(']')
          } finally {
            active.remove(value)
          }
        }
        else -> error("E_RESOURCE_JSON_TYPE")
      }
    }

    fun write(value: Any?): String {
      value(value, 0)
      return output.toString()
    }

    fun quoted(value: String): String {
      string(value)
      return output.toString()
    }
  }

  private class Reader(private val text: String) {
    private var position = 0
    private var items = 0

    fun read(): Any {
      val value = value(0)
      space()
      require(position == text.length) { "E_RESOURCE_JSON_TRAILING" }
      return value
    }

    private fun space() {
      while (position < text.length && text[position] in " \t\r\n") position++
    }

    private fun take(char: Char) {
      space()
      require(position < text.length && text[position++] == char) { "E_RESOURCE_JSON_SYNTAX" }
    }

    private fun value(depth: Int): Any {
      require(depth <= 64 && ++items <= 131072) { "E_RESOURCE_JSON_COMPLEXITY" }
      space()
      require(position < text.length) { "E_RESOURCE_JSON_SYNTAX" }
      return when (text[position]) {
        '{' -> {
          position++
          val objectValue = JSONObject()
          val names = HashSet<String>()
          space()
          if (position < text.length && text[position] == '}') {
            position++
            objectValue
          } else {
            while (true) {
              space()
              val name = string()
              require(names.add(name)) { "E_RESOURCE_JSON_DUPLICATE" }
              take(':')
              objectValue.put(name, value(depth + 1))
              space()
              if (position < text.length && text[position] == '}') {
                position++
                break
              }
              take(',')
            }
            objectValue
          }
        }
        '[' -> {
          position++
          val array = JSONArray()
          space()
          if (position < text.length && text[position] == ']') {
            position++
            array
          } else {
            while (true) {
              array.put(value(depth + 1))
              space()
              if (position < text.length && text[position] == ']') {
                position++
                break
              }
              take(',')
            }
            array
          }
        }
        '"' -> string()
        't' -> literal("true", true)
        'f' -> literal("false", false)
        'n' -> literal("null", JSONObject.NULL)
        else -> number()
      }
    }

    private fun literal(token: String, value: Any): Any {
      require(text.startsWith(token, position)) { "E_RESOURCE_JSON_SYNTAX" }
      position += token.length
      return value
    }

    private fun string(): String {
      require(position < text.length && text[position++] == '"') { "E_RESOURCE_JSON_STRING" }
      val output = StringBuilder()
      while (position < text.length) {
        val char = text[position++]
        if (char == '"') {
          var i = 0
          while (i < output.length) {
            val c = output[i++]
            if (c.isHighSurrogate())
                require(i < output.length && output[i++].isLowSurrogate()) {
                  "E_RESOURCE_JSON_SURROGATE"
                }
            else require(!c.isLowSurrogate()) { "E_RESOURCE_JSON_SURROGATE" }
          }
          return output.toString()
        }
        require(char.code >= 0x20) { "E_RESOURCE_JSON_CONTROL" }
        if (char != '\\') {
          output.append(char)
          continue
        }
        require(position < text.length) { "E_RESOURCE_JSON_ESCAPE" }
        when (val escaped = text[position++]) {
          '"',
          '\\',
          '/' -> output.append(escaped)
          'b' -> output.append('\b')
          'f' -> output.append('\u000c')
          'n' -> output.append('\n')
          'r' -> output.append('\r')
          't' -> output.append('\t')
          'u' -> {
            require(position + 4 <= text.length) { "E_RESOURCE_JSON_ESCAPE" }
            val hex = text.substring(position, position + 4)
            require(hex.all { it in "0123456789abcdefABCDEF" }) { "E_RESOURCE_JSON_ESCAPE" }
            output.append(hex.toInt(16).toChar())
            position += 4
          }
          else -> error("E_RESOURCE_JSON_ESCAPE")
        }
      }
      error("E_RESOURCE_JSON_STRING")
    }

    private fun number(): Number {
      val start = position
      while (position < text.length && text[position] in "0123456789eE+.-") position++
      val token = text.substring(start, position)
      require(
          token.length in 1..128 &&
              token.matches(Regex("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?"))) {
            "E_RESOURCE_JSON_NUMBER"
          }
      val value = BigDecimal(token)
      require(value.scale() in -308..1024 && value.toDouble().isFinite()) {
        "E_RESOURCE_JSON_NUMBER"
      }
      return value
    }
  }
}
