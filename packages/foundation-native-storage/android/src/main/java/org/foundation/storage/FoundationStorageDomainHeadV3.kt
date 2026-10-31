package org.foundation.storage

import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/**
 * Exact retained codec. Validation never enrolls, mints a key, mutates a floor, infers that an
 * unknown legacy identity is empty, or grants a producer.
 */
internal class FoundationStorageDomainHeadV3(val appId: String, val installation: String) {
  init {
    resourceIdV3(appId)
    resourceIdV3(installation)
  }

  fun decode(bytes: ByteArray): JSONObject {
    val value = FoundationResourceJsonV3.parse(bytes)
    require(value is JSONObject) { "E_STORAGE_HEAD" }
    validate(value)
    return value
  }

  fun encode(head: JSONObject): ByteArray {
    validate(head)
    return FoundationResourceJsonV3.bytes(head)
  }

  fun fresh(): JSONObject =
      JSONObject()
          .put("formatVersion", 3)
          .put("domain", "storage")
          .put("installation", installation)
          .put("appId", appId)
          .put("revision", 0)
          .put("environments", JSONObject())
          .put("live", JSONArray())
          .put("legacy", JSONArray())
          .put("references", JSONObject())

  fun validate(head: JSONObject) {
    exact(
        head,
        "formatVersion",
        "domain",
        "installation",
        "appId",
        "revision",
        "environments",
        "live",
        "legacy",
        "references")
    require(
        uint(head.get("formatVersion")) == 3L &&
            head.get("domain") == "storage" &&
            head.get("installation") == installation &&
            head.get("appId") == appId) {
          "E_STORAGE_HEAD_SCOPE"
        }
    uint(head.get("revision"))
    exact(head.getJSONObject("references"))
    val environments = head.getJSONObject("environments")
    require(environments.keys().asSequence().all { it in RESOURCE_ENVIRONMENTS_V3 }) {
      "E_STORAGE_ENVIRONMENT"
    }
    for (environment in environments.keys()) {
      val coverage = environments.getJSONObject(environment)
      exact(coverage, "coverageId", "startGeneration", "retiredThrough")
      resourceIdV3(FoundationResourceJsonV3.string(coverage.get("coverageId")))
      val start = uint(coverage.get("startGeneration"))
      val retired = uint(coverage.get("retiredThrough"), -1)
      require(retired >= start - 1) { "E_STORAGE_COVERAGE" }
    }
    val seen = HashSet<String>()
    val generations = HashSet<String>()
    val paths = HashSet<String>()
    val operations = HashSet<String>()
    val epochs = HashSet<String>()
    val writeTargets = HashSet<String>()
    for (kind in listOf("live", "legacy")) {
      val rows = head.getJSONArray(kind)
      require(rows.length() <= 256) { "E_STORAGE_CAPACITY" }
      for (index in 0 until rows.length()) {
        val row = rows.getJSONObject(index)
        if (kind == "legacy") {
          exact(row, "identity", "status", "payload", "sourceVersion", "sourceDigest")
          require(uint(row.get("sourceVersion")) == 2L) { "E_STORAGE_LEGACY" }
          digest(row.get("sourceDigest"))
        } else exact(row, "identity", "status", "payload")
        val identity = FoundationResourceJsonV3.identity(row.getJSONObject("identity"))
        require(identity.appId == appId && identity.installation == installation) {
          "E_STORAGE_IDENTITY"
        }
        require(
            seen.add(identityKey(identity)) &&
                generations.add(identity.environment + ":" + identity.generation)) {
              "E_STORAGE_DUPLICATE_IDENTITY"
            }
        require(row.get("status") in setOf("prepared", "retiring", "completed")) {
          "E_STORAGE_STATUS"
        }
        if (kind == "live") {
          val coverage =
              environments.optJSONObject(identity.environment) ?: error("E_STORAGE_COVERAGE")
          require(identity.generation >= uint(coverage.get("startGeneration"))) {
            "E_STORAGE_COVERAGE"
          }
        }
        val payload = row.getJSONObject("payload")
        exact(payload, "accountEpoch", "scopes", "writes")
        val epoch = FoundationResourceJsonV3.string(payload.get("accountEpoch"))
        resourceIdV3(epoch)
        if (row.get("status") != "completed")
            require(epochs.add(epoch)) {
              "E_STORAGE_DUPLICATE_EPOCH"
            }
        val scopes = payload.getJSONArray("scopes")
        val modules = HashSet<String>()
        require(scopes.length() <= 4096) { "E_STORAGE_CAPACITY" }
        for (n in 0 until scopes.length()) {
          val item = scopes.getJSONObject(n)
          exact(item, "moduleId", "path")
          val module = FoundationResourceJsonV3.string(item.get("moduleId"))
          resourceModuleV3(module)
          require(
              modules.add(module) &&
                  item.get("path") ==
                      (if (kind == "legacy") legacyScopePath(identity, module)
                      else scopePath(identity, epoch, module)) &&
                  paths.add(item.getString("path"))) {
                "E_STORAGE_SCOPE_PATH"
              }
        }
        val writes = payload.getJSONArray("writes")
        require(writes.length() <= 64) { "E_STORAGE_CAPACITY" }
        for (n in 0 until writes.length()) {
          val item = writes.getJSONObject(n)
          exact(item, "id", "moduleId", "temp", "target", "backup")
          val id = FoundationResourceJsonV3.string(item.get("id"))
          resourceIdV3(id)
          val module = FoundationResourceJsonV3.string(item.get("moduleId"))
          resourceModuleV3(module)
          val target =
              if (kind == "legacy") legacyScopePath(identity, module)
              else scopePath(identity, epoch, module)
          require(
              modules.contains(module) &&
                  operations.add(id) &&
                  writeTargets.add(target) &&
                  item.get("target") == target &&
                  (if (kind == "legacy") legacyTempId(item.getString("temp"), target) != null
                  else item.get("temp") == pendingPath(identity, epoch, module))) {
                "E_STORAGE_WRITE_PATH"
              }
          require(
              item.get("backup") === JSONObject.NULL ||
                  (kind != "legacy" && item.get("backup") == target + ".backup")) {
                "E_STORAGE_WRITE_PATH"
              }
        }
        if (row.get("status") == "completed")
            require(scopes.length() == 0 && writes.length() == 0) {
              "E_STORAGE_COMPLETED_REFERENCES"
            }
      }
    }
    FoundationResourceJsonV3.bytes(head)
  }

  fun row(head: JSONObject, identity: ResourceIdentityV3): JSONObject? {
    validate(head)
    for (kind in listOf("live", "legacy")) {
      val rows = head.getJSONArray(kind)
      for (i in 0 until rows.length()) if (FoundationResourceJsonV3.identity(
          rows.getJSONObject(i).getJSONObject("identity")) == identity)
          return rows.getJSONObject(i)
    }
    return null
  }

  fun next(head: JSONObject): JSONObject =
      FoundationResourceJsonV3.copy(head).also {
        val revision = uint(it.get("revision"))
        require(revision < RESOURCE_MAX_V3) { "E_STORAGE_CAPACITY" }
        it.put("revision", revision + 1)
      }

  companion object {
    fun hash(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    fun identityKey(identity: ResourceIdentityV3) =
        hash(FoundationResourceJsonV3.bytes(FoundationResourceJsonV3.json(identity)))

    fun scopePath(identity: ResourceIdentityV3, epoch: String, moduleId: String): String {
      resourceIdV3(epoch)
      resourceModuleV3(moduleId)
      return "scopes/" +
          identityKey(identity) +
          "/" +
          hash(FoundationResourceJsonV3.utf8(epoch)) +
          "/" +
          moduleId +
          "/scope.enc"
    }

    fun pendingPath(identity: ResourceIdentityV3, epoch: String, moduleId: String): String =
        scopePath(identity, epoch, moduleId).substringBeforeLast('/') + "/commit.prepare"

    fun legacyScopePath(identity: ResourceIdentityV3, moduleId: String): String {
      resourceModuleV3(moduleId)
      require(identity.accountId != null) { "E_STORAGE_LEGACY_SCOPE" }
      return "pointers/storage/" +
          hash(
              FoundationResourceJsonV3.bytes(
                  JSONObject()
                      .put("appId", identity.appId)
                      .put("environment", identity.environment)
                      .put("accountId", identity.accountId)
                      .put("moduleId", moduleId))) +
          ".json"
    }

    fun legacyAccountPath(identity: ResourceIdentityV3): String {
      require(identity.accountId != null) { "E_STORAGE_LEGACY_SCOPE" }
      return "pointers/storage-accounts/" +
          hash(
              FoundationResourceJsonV3.bytes(
                  JSONObject()
                      .put("appId", identity.appId)
                      .put("environment", identity.environment)
                      .put("accountId", identity.accountId))) +
          ".json"
    }

    fun legacyTempId(path: String, target: String): String? {
      if (!path.startsWith("$target.") || !path.endsWith(".tmp")) return null
      val token = path.substring(target.length + 1, path.length - 4)
      if (!token.matches(
          Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")))
          return null
      return token
    }

    private fun exact(value: JSONObject, vararg keys: String) =
        FoundationResourceJsonV3.exact(value, keys.toSet())

    private fun uint(value: Any, minimum: Long = 0) = FoundationResourceJsonV3.uint(value, minimum)

    private fun digest(value: Any) {
      require(value is String && value.matches(Regex("[a-f0-9]{64}"))) { "E_STORAGE_DIGEST" }
    }
  }
}
