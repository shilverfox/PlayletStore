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
    val encoded = utf8(canonical(value))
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

  fun canonical(value: Any?): String =
      when (value) {
        null,
        JSONObject.NULL -> "null"
        is JSONObject ->
            value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") {
              quote(it) + ":" + canonical(value.get(it))
            }
        is JSONArray ->
            (0 until value.length()).joinToString(",", "[", "]") { canonical(value.get(it)) }
        is String -> quote(value)
        is Boolean -> value.toString()
        is Number -> {
          val decimal = BigDecimal(value.toString())
          require(decimal.toDouble().isFinite()) { "E_RESOURCE_NUMBER" }
          if (decimal.signum() == 0) "0" else decimal.stripTrailingZeros().toPlainString()
        }
        else -> error("E_RESOURCE_JSON_TYPE")
      }

  /** Fixed cross-platform quoting, independent of Android/json.org releases. */
  fun quote(value: String): String {
    val output = StringBuilder().append('"')
    var index = 0
    while (index < value.length) {
      val char = value[index++]
      when (char.code) {
        34 -> output.append('\\').append('"')
        92 -> output.append('\\').append('\\')
        8 -> output.append('\\').append('b')
        12 -> output.append('\\').append('f')
        10 -> output.append('\\').append('n')
        13 -> output.append('\\').append('r')
        9 -> output.append('\\').append('t')
        else ->
            when {
              char.code < 32 ->
                  output.append('\\').append('u').append(char.code.toString(16).padStart(4, '0'))
              char.isHighSurrogate() -> {
                require(index < value.length && value[index].isLowSurrogate()) {
                  "E_RESOURCE_JSON_UNICODE"
                }
                output.append(char).append(value[index++])
              }
              char.isLowSurrogate() -> error("E_RESOURCE_JSON_UNICODE")
              else -> output.append(char)
            }
      }
    }
    return output.append('"').toString()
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
