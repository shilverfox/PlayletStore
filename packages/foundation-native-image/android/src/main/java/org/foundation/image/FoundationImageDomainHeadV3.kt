package org.foundation.image

import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONArray
import org.json.JSONObject

/**
 * Exact private wire3 image head. It does not mint Session authority or perform I/O: the producer
 * must hold its own OS lock and persist every mutation through the native authenticated WAL before
 * dispatching image work.
 */
internal object FoundationImageDomainHeadV3 {
  const val MAX_HEAD_BYTES = 1048576
  private val environments = setOf("development", "staging", "production")
  private val identityKeys =
      setOf("installation", "appId", "environment", "accountId", "generation")

  private fun exact(value: JSONObject, keys: Set<String>) {
    require(value.keys().asSequence().toSet() == keys) { "E_IMAGE_V3_HEAD" }
  }

  fun uint(value: Any, minimum: Long = 0): Long {
    require(value is Number) { "E_IMAGE_V3_HEAD" }
    val decimal = java.math.BigDecimal(value.toString())
    require(
        decimal.stripTrailingZeros().scale() <= 0 &&
            decimal >= java.math.BigDecimal.valueOf(minimum) &&
            decimal <= java.math.BigDecimal.valueOf(9007199254740991L)) {
          "E_IMAGE_V3_HEAD"
        }
    return decimal.longValueExact()
  }

  private fun id(value: Any): String {
    require(value is String && value.matches(Regex("[A-Za-z0-9][A-Za-z0-9:._-]{0,255}"))) {
      "E_IMAGE_V3_HEAD"
    }
    return value
  }

  fun identity(value: JSONObject, installation: String, appId: String): JSONObject {
    exact(value, identityKeys)
    require(id(value.get("installation")) == installation && id(value.get("appId")) == appId) {
      "E_IMAGE_V3_IDENTITY"
    }
    require(value.get("environment") in environments) { "E_IMAGE_V3_IDENTITY" }
    if (!value.isNull("accountId")) id(value.get("accountId"))
    uint(value.get("generation"))
    return value
  }

  private fun identityKey(value: JSONObject) =
      JSONArray(
              listOf(
                  value.get("installation"),
                  value.get("appId"),
                  value.get("environment"),
                  value.get("accountId"),
                  uint(value.get("generation"))))
          .toString()

  private fun path(value: Any): String {
    require(
        value is String &&
            value.length <= 4096 &&
            !value.startsWith('/') &&
            value.split('/').all {
              it.matches(Regex("[A-Za-z0-9.][A-Za-z0-9._-]{0,255}")) && it != "." && it != ".."
            }) {
          "E_IMAGE_V3_PATH"
        }
    return value
  }

  fun validate(head: JSONObject, installation: String, appId: String): JSONObject {
    exact(
        head,
        setOf(
            "formatVersion",
            "domain",
            "installation",
            "appId",
            "revision",
            "environments",
            "live",
            "legacy",
            "references"))
    require(
        uint(head.get("formatVersion")) == 3L &&
            head.get("domain") == "image" &&
            head.get("installation") == installation &&
            head.get("appId") == appId) {
          "E_IMAGE_V3_HEAD"
        }
    uint(head.get("revision"))
    val slots = head.getJSONObject("environments")
    require(slots.keys().asSequence().all { it in environments } && slots.length() <= 3) {
      "E_IMAGE_V3_HEAD"
    }
    for (environment in slots.keys()) {
      val slot = slots.getJSONObject(environment)
      exact(slot, setOf("coverageId", "startGeneration", "retiredThrough"))
      id(slot.get("coverageId"))
      val start = uint(slot.get("startGeneration"))
      require(uint(slot.get("retiredThrough"), -1) >= start - 1) { "E_IMAGE_V3_HEAD" }
    }
    val seen = mutableSetOf<String>()
    val namespaces = mutableSetOf<String>()
    for (kind in listOf("live", "legacy")) {
      val rows = head.getJSONArray(kind)
      require(rows.length() <= 256) { "E_IMAGE_V3_CAPACITY" }
      for (index in 0 until rows.length()) {
        val row = rows.getJSONObject(index)
        exact(
            row,
            if (kind == "legacy")
                setOf("identity", "status", "payload", "sourceVersion", "sourceDigest")
            else setOf("identity", "status", "payload"))
        val current = identity(row.getJSONObject("identity"), installation, appId)
        require(
            seen.add(identityKey(current)) &&
                row.get("status") in setOf("prepared", "retiring", "completed")) {
              "E_IMAGE_V3_HEAD"
            }
        require(kind == "legacy" || slots.has(current.getString("environment"))) {
          "E_IMAGE_V3_HEAD"
        }
        if (kind == "legacy") {
          require(
              uint(row.get("sourceVersion")) == 2L &&
                  row.getString("sourceDigest").matches(Regex("[a-f0-9]{64}"))) {
                "E_IMAGE_V3_HEAD"
              }
        }
        val payload = row.getJSONObject("payload")
        exact(payload, setOf("namespace", "temporaryFiles"))
        val namespace = path(payload.get("namespace"))
        fun hash(value: String) =
            MessageDigest.getInstance("SHA-256")
                .digest(value.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it) }
        val normalized = FoundationResourceJsonV3.json(FoundationResourceJsonV3.identity(current))
        val legacyNamespace = "image-v2/" + hash(identityKey(current))
        val currentNamespace =
            "image-v3/" +
                current.getString("environment") +
                "/" +
                hash(FoundationResourceJsonV3.canonical(normalized))
        require(namespace == legacyNamespace || kind == "live" && namespace == currentNamespace) {
          "E_IMAGE_V3_PATH"
        }
        require(namespaces.add(namespace)) { "E_IMAGE_V3_PATH" }
        val temporary = payload.getJSONArray("temporaryFiles")
        require(temporary.length() <= 256) { "E_IMAGE_V3_CAPACITY" }
        val paths = mutableSetOf<String>()
        for (i in 0 until temporary.length()) {
          val temporaryPath = path(temporary.get(i))
          require(
              temporaryPath.startsWith(namespace + "/") &&
                  temporaryPath
                      .removePrefix(namespace + "/")
                      .matches(Regex("\\.incoming-[a-fA-F0-9-]{36}")) &&
                  paths.add(temporaryPath)) {
                "E_IMAGE_V3_PATH"
              }
        }
        if (row.get("status") == "completed") require(temporary.length() == 0) { "E_IMAGE_V3_HEAD" }
      }
    }
    val references = head.getJSONObject("references")
    exact(references, setOf("selection"))
    if (!references.isNull("selection")) {
      val selected = identity(references.getJSONObject("selection"), installation, appId)
      require(
          listOf("live", "legacy").any { kind ->
            (0 until head.getJSONArray(kind).length()).any {
              val row = head.getJSONArray(kind).getJSONObject(it)
              identityKey(row.getJSONObject("identity")) == identityKey(selected)
            }
          }) {
            "E_IMAGE_V3_HEAD"
          }
    }
    require(head.toString().toByteArray(StandardCharsets.UTF_8).size <= MAX_HEAD_BYTES) {
      "E_IMAGE_V3_CAPACITY"
    }
    return head
  }
}
