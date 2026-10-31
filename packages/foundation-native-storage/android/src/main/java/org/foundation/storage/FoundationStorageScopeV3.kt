package org.foundation.storage

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * One registered, native-derived scope; caller holds Storage -> Boot -> Session throughout. The
 * protected commit WAL is the sole scope publication boundary. UUIDs have bounded receipts; a
 * missing receipt never proves non-execution.
 */
internal class FoundationStorageScopeV3(
    context: Context,
    base: File,
    private val scope: ResourceSessionScopeV3,
    private val moduleId: String,
    private val epoch: String,
) {
  private val identity = scope.identity
  private val slot: FoundationStorageProtectedSlotV3

  init {
    resourceIdV3(epoch)
    resourceModuleV3(moduleId)
    scope.assertActive()
    val path = FoundationStorageDomainHeadV3.scopePath(identity, epoch, moduleId)
    slot =
        FoundationStorageProtectedSlotV3(
            context,
            base,
            identity.installation,
            path.substringBeforeLast('/'),
            "scope.enc",
            { decode(it).getLong("revision") },
            { decode(it) })
  }

  private fun decode(bytes: ByteArray): JSONObject {
    val value = FoundationResourceJsonV3.parse(bytes) as? JSONObject ?: error("E_STORAGE_SCOPE")
    FoundationResourceJsonV3.exact(
        value,
        setOf(
            "formatVersion",
            "identity",
            "accountEpoch",
            "moduleId",
            "revision",
            "data",
            "operations"))
    require(
        FoundationResourceJsonV3.uint(value.get("formatVersion")) == 3L &&
            FoundationResourceJsonV3.identity(value.getJSONObject("identity")) == identity &&
            value.get("accountEpoch") == epoch &&
            value.get("moduleId") == moduleId) {
          "E_STORAGE_SCOPE"
        }
    val revision = FoundationResourceJsonV3.uint(value.get("revision"))
    require(revision > 0) { "E_STORAGE_REVISION" }
    val data = FoundationResourceJsonV3.string(value.get("data"))
    require(canonicalData(data) == data) { "E_STORAGE_DATA" }
    val operations = value.getJSONArray("operations")
    require(operations.length() in 1..128) { "E_STORAGE_CAPACITY" }
    val ids = HashSet<String>()
    var last = 0L
    for (i in 0 until operations.length()) {
      val operation = operations.getJSONObject(i)
      FoundationResourceJsonV3.exact(operation, setOf("id", "commitment", "revision"))
      resourceIdV3(operation.getString("id"))
      require(ids.add(operation.getString("id"))) { "E_STORAGE_OPERATION_CONFLICT" }
      require(operation.getString("commitment").matches(Regex("[a-f0-9]{64}"))) {
        "E_STORAGE_OPERATION"
      }
      val number = FoundationResourceJsonV3.uint(operation.get("revision"))
      require(number in 1..revision && (i == 0 || number == last + 1)) { "E_STORAGE_OPERATION" }
      last = number
    }
    require(last == revision) { "E_STORAGE_OPERATION" }
    return value
  }

  private fun canonicalData(data: String) =
      FoundationResourceJsonV3.canonical(
          FoundationResourceJsonV3.parse(FoundationResourceJsonV3.utf8(data)))

  private fun current(): JSONObject? {
    scope.requireCurrentProducer("storage", moduleId)
    slot.recover()
    return slot.readOnly()?.let(::decode)
  }

  fun read(): JSONObject {
    val state = current()
    return JSONObject()
        .put("revision", state?.getLong("revision") ?: 0)
        .put("data", state?.getString("data") ?: JSONObject.NULL)
  }

  fun inspect(operationId: String): JSONObject {
    resourceIdV3(operationId)
    val operations = current()?.getJSONArray("operations") ?: JSONArray()
    val result =
        (0 until operations.length())
            .map { operations.getJSONObject(it) }
            .singleOrNull { it.getString("id") == operationId }
    return JSONObject()
        .put("status", if (result == null) "unknown" else "committed")
        .put("revision", result?.getLong("revision") ?: JSONObject.NULL)
  }

  fun write(
      operationId: String,
      expectedRevision: Long,
      data: String,
      beforePublish: () -> Unit,
      afterPublish: () -> Unit
  ): JSONObject {
    resourceIdV3(operationId)
    resourceUIntV3(expectedRevision)
    val normalized = canonicalData(data)
    val commitment =
        FoundationStorageDomainHeadV3.hash(
            FoundationResourceJsonV3.bytes(
                JSONObject().put("expectedRevision", expectedRevision).put("data", normalized)))
    val state = current()
    val operations = state?.getJSONArray("operations") ?: JSONArray()
    for (i in 0 until operations.length()) {
      val operation = operations.getJSONObject(i)
      if (operation.getString("id") == operationId) {
        require(operation.getString("commitment") == commitment) { "E_STORAGE_OPERATION_CONFLICT" }
        // Recovery may already have published the scope but not removed
        // its exact head pin. Retrying finalizes that pin before reply.
        afterPublish()
        return JSONObject()
            .put("status", "committed")
            .put("revision", operation.getLong("revision"))
      }
    }
    val revision = state?.getLong("revision") ?: 0
    require(revision == expectedRevision) { "E_STORAGE_CAS_CONFLICT" }
    require(revision < RESOURCE_MAX_V3) { "E_STORAGE_CAPACITY" }
    val retained = JSONArray()
    for (i in maxOf(0, operations.length() - 127) until operations.length()) retained.put(
        operations.getJSONObject(i))
    retained.put(
        JSONObject()
            .put("id", operationId)
            .put("commitment", commitment)
            .put("revision", revision + 1))
    val next =
        JSONObject()
            .put("formatVersion", 3)
            .put("identity", FoundationResourceJsonV3.json(identity))
            .put("moduleId", moduleId)
            .put("accountEpoch", epoch)
            .put("revision", revision + 1)
            .put("data", normalized)
            .put("operations", retained)
    val bytes = FoundationResourceJsonV3.bytes(next, 1048576 - 28)
    decode(bytes)
    beforePublish()
    scope.requireCurrentProducer("storage", moduleId)
    slot.write(bytes)
    afterPublish()
    return JSONObject().put("status", "committed").put("revision", revision + 1)
  }

  fun erase() {
    scope.assertActive()
    require(scope.kind == ResourceAuthorizationKindV3.CLEANUP) { "E_STORAGE_CLEANUP_AUTHORITY" }
    slot.eraseClosed(scope)
  }
}
