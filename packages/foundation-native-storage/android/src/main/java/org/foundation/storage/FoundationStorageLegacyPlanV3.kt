package org.foundation.storage

import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Frozen negative-only inventory. Business bodies never become authorized V3 data. */
internal object FoundationStorageLegacyPlanV3 {
  private fun exact(value: JSONObject, vararg keys: String) =
      FoundationResourceJsonV3.exact(value, keys.toSet())

  private fun uint(value: Any, minimum: Long = 0) = FoundationResourceJsonV3.uint(value, minimum)

  private fun hash(value: Any) =
      FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.bytes(value))

  private fun text(value: Any): String {
    require(value is String && value.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}"))) {
      "E_STORAGE_LEGACY_TEXT"
    }
    return value
  }

  private fun digest(value: Any) {
    require(value is String && value.matches(Regex("[a-f0-9]{64}"))) { "E_STORAGE_LEGACY_DIGEST" }
  }

  private fun objects(array: JSONArray): List<JSONObject> =
      (0 until array.length()).map(array::getJSONObject)

  private fun equal(a: Any, b: Any) =
      FoundationResourceJsonV3.canonical(a) == FoundationResourceJsonV3.canonical(b)

  fun validate(manifest: JSONObject, appId: String, installation: String) {
    exact(manifest, "formatVersion", "appId", "installation", "revision", "enrollment", "entries")
    require(
        uint(manifest.get("formatVersion")) == 1L &&
            manifest.get("appId") == appId &&
            manifest.get("installation") == installation &&
            uint(manifest.get("revision")) > 0) {
          "E_STORAGE_LEGACY_MANIFEST"
        }
    val seed = manifest.getJSONObject("enrollment")
    exact(seed, "environment", "startGeneration", "coverageId")
    require(seed.get("environment") in RESOURCE_ENVIRONMENTS_V3) { "E_STORAGE_LEGACY_SEED" }
    resourceIdV3(seed.getString("coverageId"))
    uint(seed.get("startGeneration"))
    val entries = manifest.getJSONArray("entries")
    require(entries.length() <= 256) { "E_STORAGE_LEGACY_CAPACITY" }
    val identities = HashSet<ResourceIdentityV3>()
    val generations = HashSet<String>()
    val paths = HashSet<String>()
    for (entry in objects(entries)) {
      exact(entry, "identity", "oldEpoch", "account", "files", "mapping")
      val identity = FoundationResourceJsonV3.identity(entry.getJSONObject("identity"))
      require(
          identity.appId == appId &&
              identity.installation == installation &&
              identities.add(identity) &&
              generations.add(identity.environment + ":" + identity.generation)) {
            "E_STORAGE_LEGACY_IDENTITY"
          }
      require(entry.get("mapping") in setOf("retained", "empty-unpinned")) {
        "E_STORAGE_LEGACY_MAPPING"
      }
      resourceIdV3(entry.getString("oldEpoch"))
      if (!entry.isNull("account")) {
        val account = entry.getJSONObject("account")
        exact(account, "path", "digest")
        digest(account.get("digest"))
        require(account.get("path") == FoundationStorageDomainHeadV3.legacyAccountPath(identity)) {
          "E_STORAGE_LEGACY_ACCOUNT"
        }
      }
      val files = entry.getJSONArray("files")
      require(files.length() <= 4096) { "E_STORAGE_LEGACY_CAPACITY" }
      for (file in objects(files)) {
        exact(file, "moduleId", "path", "digest", "kind")
        digest(file.get("digest"))
        val module = text(file.get("moduleId"))
        val target = FoundationStorageDomainHeadV3.legacyScopePath(identity, module)
        val path = file.getString("path")
        require(
            paths.add(path) &&
                when (file.get("kind")) {
                  "scope",
                  "empty-tombstone" -> path == target
                  "temp" -> FoundationStorageDomainHeadV3.legacyTempId(path, target) != null
                  else -> false
                }) {
              "E_STORAGE_LEGACY_PATH"
            }
      }
    }
    FoundationResourceJsonV3.bytes(manifest, 1048576 - 28)
  }

  fun entry(manifest: JSONObject, identity: ResourceIdentityV3): JSONObject? =
      objects(manifest.getJSONArray("entries")).firstOrNull {
        FoundationResourceJsonV3.identity(it.getJSONObject("identity")) == identity
      }

  fun row(entry: JSONObject): JSONObject {
    val identity = FoundationResourceJsonV3.identity(entry.getJSONObject("identity"))
    val scopes = sortedMapOf<String, JSONObject>()
    val writes = JSONArray()
    for (file in objects(entry.getJSONArray("files"))) {
      val module = file.getString("moduleId")
      val target = FoundationStorageDomainHeadV3.legacyScopePath(identity, module)
      scopes[module] = JSONObject().put("moduleId", module).put("path", target)
      if (file.get("kind") == "temp")
          writes.put(
              JSONObject()
                  .put(
                      "id",
                      FoundationStorageDomainHeadV3.legacyTempId(file.getString("path"), target))
                  .put("moduleId", module)
                  .put("temp", file.get("path"))
                  .put("target", target)
                  .put("backup", JSONObject.NULL))
    }
    require(writes.length() <= 64) { "E_STORAGE_LEGACY_CAPACITY" }
    return JSONObject()
        .put("identity", FoundationResourceJsonV3.copy(entry.getJSONObject("identity")))
        .put("status", "prepared")
        .put("sourceVersion", 2)
        .put("sourceDigest", hash(entry))
        .put(
            "payload",
            JSONObject()
                .put("accountEpoch", entry.get("oldEpoch"))
                .put("scopes", JSONArray(scopes.values.toList()))
                .put("writes", writes))
  }

  fun head(manifest: JSONObject): JSONObject {
    val codec =
        FoundationStorageDomainHeadV3(
            manifest.getString("appId"), manifest.getString("installation"))
    val head = codec.fresh()
    val seed = manifest.getJSONObject("enrollment")
    head
        .getJSONObject("environments")
        .put(
            seed.getString("environment"),
            JSONObject()
                .put("coverageId", seed.get("coverageId"))
                .put("startGeneration", seed.get("startGeneration"))
                .put("retiredThrough", uint(seed.get("startGeneration")) - 1))
    for (entry in objects(manifest.getJSONArray("entries"))) if (entry.get("mapping") == "retained")
        head.getJSONArray("legacy").put(row(entry))
    codec.encode(head)
    FoundationResourceJsonV3.bytes(head, 1048576 - 28)
    return head
  }

  fun verifyHead(head: JSONObject, manifest: JSONObject?) {
    if (manifest == null) {
      require(head.getJSONArray("legacy").length() == 0) { "E_STORAGE_LEGACY_MANIFEST_MISSING" }
      return
    }
    val seed = manifest.getJSONObject("enrollment")
    val coverage = head.getJSONObject("environments").getJSONObject(seed.getString("environment"))
    require(
        coverage.get("coverageId") == seed.get("coverageId") &&
            uint(coverage.get("startGeneration")) == uint(seed.get("startGeneration"))) {
          "E_STORAGE_LEGACY_SEED"
        }
    for (row in objects(head.getJSONArray("legacy"))) {
      val entry =
          checkNotNull(
              entry(manifest, FoundationResourceJsonV3.identity(row.getJSONObject("identity")))) {
                "E_STORAGE_LEGACY_MANIFEST_MISSING"
              }
      require(
          entry.get("mapping") == "retained" &&
              row.get("sourceDigest") == hash(entry) &&
              row.getJSONObject("payload").get("accountEpoch") == entry.get("oldEpoch")) {
            "E_STORAGE_LEGACY_MANIFEST_MISMATCH"
          }
      if (row.get("status") != "completed")
          require(equal(row.get("payload"), row(entry).get("payload"))) {
            "E_STORAGE_LEGACY_MANIFEST_MISMATCH"
          }
    }
  }

  private fun record(record: JSONObject) {
    exact(record, "schemaVersion", "data", "digest")
    require(
        uint(record.get("schemaVersion")) >= 1 && record.getJSONObject("data").length() <= 4096) {
          "E_STORAGE_LEGACY_RECORD"
        }
    digest(record.get("digest"))
    // JS numeric encodings differ from the native codec. Raw SHA is the
    // negative cleanup proof; an ordinary business digest is never trusted.
  }

  fun envelope(bytes: ByteArray, scope: JSONObject): JSONObject {
    val value =
        FoundationResourceJsonV3.parse(bytes) as? JSONObject ?: error("E_STORAGE_LEGACY_ENVELOPE")
    exact(value, "formatVersion", "scope", "epoch", "revision", "current", "backup")
    require(uint(value.get("formatVersion")) == 1L && equal(value.get("scope"), scope)) {
      "E_STORAGE_LEGACY_ENVELOPE"
    }
    text(value.get("epoch"))
    uint(value.get("revision"))
    record(value.getJSONObject("current"))
    if (!value.isNull("backup")) record(value.getJSONObject("backup"))
    return value
  }

  fun empty(value: JSONObject): Boolean {
    val current = value.getJSONObject("current")
    return uint(value.get("revision")) == 0L &&
        uint(current.get("schemaVersion")) == 1L &&
        current.getJSONObject("data").length() == 0 &&
        value.isNull("backup") &&
        current.get("digest") ==
            hash(JSONObject().put("schemaVersion", 1).put("data", JSONObject()))
  }

  fun account(bytes: ByteArray, filename: String, appId: String): JSONObject {
    val value =
        FoundationResourceJsonV3.parse(bytes) as? JSONObject ?: error("E_STORAGE_LEGACY_ACCOUNT")
    exact(
        value,
        "formatVersion",
        "account",
        "epoch",
        "scopes",
        "pendingCleanup",
        "cleanupReceipts",
        "identityTargets")
    val account = value.getJSONObject("account")
    exact(account, "appId", "environment", "accountId")
    for (key in account.keys()) text(account.get(key))
    require(
        uint(value.get("formatVersion")) == 2L &&
            account.get("appId") == appId &&
            account.get("environment") in RESOURCE_ENVIRONMENTS_V3 &&
            filename == hash(account) + ".json") {
          "E_STORAGE_LEGACY_ACCOUNT"
        }
    text(value.get("epoch"))
    val scopes = value.getJSONObject("scopes")
    val receipts = value.getJSONObject("cleanupReceipts")
    val targets = value.getJSONObject("identityTargets")
    require(scopes.length() <= 4096 && receipts.length() <= 256 && targets.length() <= 256) {
      "E_STORAGE_LEGACY_CAPACITY"
    }
    for (key in scopes.keys()) {
      digest(key)
      val scope = scopes.getJSONObject(key)
      exact(scope, "appId", "environment", "accountId", "moduleId")
      for (field in scope.keys()) text(scope.get(field))
      require(
          hash(scope) == key &&
              listOf("appId", "environment", "accountId").all {
                scope.get(it) == account.get(it)
              }) {
            "E_STORAGE_LEGACY_SCOPE_HASH"
          }
    }
    val pending = value.optJSONObject("pendingCleanup")
    if (!value.isNull("pendingCleanup")) {
      require(pending != null) { "E_STORAGE_LEGACY_PENDING" }
      exact(pending, "oldEpoch", "nextEpoch")
      require(
          text(pending.get("oldEpoch")) != text(pending.get("nextEpoch")) &&
              pending.get("nextEpoch") == value.get("epoch")) {
            "E_STORAGE_LEGACY_PENDING"
          }
    }
    var active = 0
    for (key in receipts.keys()) {
      text(key)
      val receipt = receipts.getJSONObject(key)
      exact(receipt, "transactionId", "oldEpoch", "nextEpoch", "status")
      require(
          receipt.get("transactionId") == key &&
              text(receipt.get("oldEpoch")) != text(receipt.get("nextEpoch")) &&
              receipt.get("status") in setOf("pending", "completed")) {
            "E_STORAGE_LEGACY_RECEIPT"
          }
      if (receipt.get("status") == "pending") {
        active++
        require(
            pending != null &&
                receipt.get("oldEpoch") == pending.get("oldEpoch") &&
                receipt.get("nextEpoch") == pending.get("nextEpoch")) {
              "E_STORAGE_LEGACY_RECEIPT"
            }
      }
    }
    require(active <= 1) { "E_STORAGE_LEGACY_RECEIPT" }
    for (key in targets.keys()) {
      val target = targets.getJSONObject(key)
      exact(target, "identity", "transactionId", "expectedEpoch")
      val identity = target.getJSONObject("identity")
      exact(identity, "installation", "environment", "accountId", "generation")
      text(identity.get("installation"))
      text(target.get("expectedEpoch"))
      uint(identity.get("generation"))
      require(
          identity.get("environment") == account.get("environment") &&
              identity.get("accountId") == account.get("accountId") &&
              key == hash(identity) &&
              target.get("transactionId") == key) {
            "E_STORAGE_LEGACY_TARGET"
          }
    }
    return value
  }

  fun preflight(
      scope: ResourceSessionScopeV3,
      accounts: Map<String, ByteArray>,
      files: Map<String, ByteArray>
  ): JSONObject {
    scope.assertActive()
    require(scope.kind == ResourceAuthorizationKindV3.ENROLLMENT) { "E_STORAGE_LEGACY_AUTHORITY" }
    require(
        accounts.size <= 256 &&
            files.size <= 4096 &&
            (accounts.values + files.values).sumOf { it.size.toLong() } <= 16777216) {
          "E_STORAGE_LEGACY_CAPACITY"
        }
    val states = sortedMapOf<String, JSONObject>()
    val index = HashMap<String, JSONObject>()
    for ((name, raw) in accounts) {
      require(name.matches(Regex("[a-f0-9]{64}\\.json"))) { "E_STORAGE_LEGACY_UNKNOWN_FILE" }
      val state = account(raw, name, scope.identity.appId)
      states[name] = state
      for (hash in state.getJSONObject("scopes").keys()) {
        require(index.put(hash, state.getJSONObject("scopes").getJSONObject(hash)) == null) {
          "E_STORAGE_LEGACY_AMBIGUOUS"
        }
      }
    }
    data class Source(val record: JSONObject, val epoch: String, val empty: Boolean)
    val fileIndex = HashMap<String, MutableList<Source>>()
    for ((name, raw) in files.toSortedMap()) {
      require(name.matches(Regex("[a-f0-9]{64}\\.json(?:\\.[0-9a-fA-F-]{36}\\.tmp)?"))) {
        "E_STORAGE_LEGACY_UNKNOWN_FILE"
      }
      val hash = name.substring(0, 64)
      val indexed = checkNotNull(index[hash]) { "E_STORAGE_LEGACY_UNINDEXED" }
      val envelope = envelope(raw, indexed)
      val temporary = name.endsWith(".tmp")
      val path = "pointers/storage/$name"
      if (temporary)
          require(
              FoundationStorageDomainHeadV3.legacyTempId(path, "pointers/storage/$hash.json") !=
                  null) {
                "E_STORAGE_LEGACY_TEMP"
              }
      val isEmpty = empty(envelope)
      val record =
          JSONObject()
              .put("moduleId", indexed.get("moduleId"))
              .put("path", path)
              .put("digest", FoundationStorageDomainHeadV3.hash(raw))
              .put("kind", if (temporary) "temp" else if (isEmpty) "empty-tombstone" else "scope")
      fileIndex
          .getOrPut(hash) { ArrayList() }
          .add(Source(record, envelope.getString("epoch"), isEmpty))
    }
    require(index.keys.all { !fileIndex[it].isNullOrEmpty() }) {
      "E_STORAGE_LEGACY_INDEXED_FILE_MISSING"
    }
    val entries = sortedMapOf<String, JSONObject>()
    val emptyEntries = HashMap<String, Boolean>()
    fun make(identity: ResourceIdentityV3, epoch: String, account: Any): JSONObject {
      val key = FoundationStorageDomainHeadV3.identityKey(identity)
      val entry =
          entries.getOrPut(key) {
            JSONObject()
                .put("identity", FoundationResourceJsonV3.json(identity))
                .put("oldEpoch", epoch)
                .put("account", account)
                .put("files", JSONArray())
                .also { emptyEntries[key] = true }
          }
      require(entry.get("oldEpoch") == epoch && equal(entry.get("account"), account)) {
        "E_STORAGE_LEGACY_AMBIGUOUS"
      }
      return entry
    }
    for ((name, state) in states) {
      val source =
          JSONObject()
              .put("path", "pointers/storage-accounts/$name")
              .put("digest", FoundationStorageDomainHeadV3.hash(accounts.getValue(name)))
      val targets = state.getJSONObject("identityTargets")
      val byEpoch =
          targets.keys().asSequence().map(targets::getJSONObject).groupBy {
            it.getString("expectedEpoch")
          }
      for (hash in state.getJSONObject("scopes").keys()) {
        val owned = fileIndex.getValue(hash)
        require(owned.map { it.epoch }.distinct().size == 1) { "E_STORAGE_LEGACY_AMBIGUOUS" }
        for (file in owned) {
          val matching = byEpoch[file.epoch]
          require(matching?.size == 1) { "E_STORAGE_LEGACY_MAPPING_REQUIRED" }
          val target = matching.single()
          val identity =
              FoundationResourceJsonV3.identity(
                  FoundationResourceJsonV3.copy(target.getJSONObject("identity"))
                      .put("appId", scope.identity.appId))
          require(
              identity.installation == scope.identity.installation &&
                  identity.generation <= scope.fence.generation) {
                "E_STORAGE_LEGACY_IDENTITY"
              }
          val entry = make(identity, target.getString("expectedEpoch"), source)
          entry.getJSONArray("files").put(file.record)
          if (!file.empty) emptyEntries[FoundationStorageDomainHeadV3.identityKey(identity)] = false
        }
      }
      val account = state.getJSONObject("account")
      for (pin in scope.retainedPins) {
        val key = FoundationStorageDomainHeadV3.identityKey(pin)
        if (pin.accountId == null ||
            pin.environment != account.get("environment") ||
            pin.accountId != account.get("accountId") ||
            entries.containsKey(key) ||
            pin.generation >= scope.identity.generation)
            continue
        val matches =
            targets
                .keys()
                .asSequence()
                .map(targets::getJSONObject)
                .filter {
                  FoundationResourceJsonV3.identity(
                      FoundationResourceJsonV3.copy(it.getJSONObject("identity"))
                          .put("appId", scope.identity.appId)) == pin
                }
                .toList()
        require(matches.size <= 1) { "E_STORAGE_LEGACY_AMBIGUOUS" }
        if (matches.isEmpty())
            require(
                state.getJSONObject("scopes").keys().asSequence().all { hash ->
                  fileIndex.getValue(hash).all { it.empty }
                }) {
                  "E_STORAGE_LEGACY_MAPPING_REQUIRED"
                }
        make(pin, matches.firstOrNull()?.getString("expectedEpoch") ?: "legacy-empty-$key", source)
      }
    }
    for (pin in scope.retainedPins) {
      val key = FoundationStorageDomainHeadV3.identityKey(pin)
      if (pin.generation < scope.identity.generation && !entries.containsKey(key))
          make(pin, "legacy-empty-$key", JSONObject.NULL)
    }
    val pinned = scope.retainedPins.toSet()
    for ((key, entry) in entries) entry.put(
        "mapping",
        if (emptyEntries.getValue(key) &&
            FoundationResourceJsonV3.identity(entry.getJSONObject("identity")) !in pinned)
            "empty-unpinned"
        else "retained")
    val manifest =
        JSONObject()
            .put("formatVersion", 1)
            .put("appId", scope.identity.appId)
            .put("installation", scope.identity.installation)
            .put("revision", 1)
            .put(
                "enrollment",
                JSONObject()
                    .put("environment", scope.identity.environment)
                    .put("startGeneration", scope.identity.generation)
                    .put("coverageId", UUID.randomUUID().toString()))
            .put("entries", JSONArray(entries.values.toList()))
    validate(manifest, scope.identity.appId, scope.identity.installation)
    head(manifest)
    return manifest
  }
}
