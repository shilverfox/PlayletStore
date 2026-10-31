package org.foundation.storage

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import org.json.JSONArray
import org.json.JSONObject

/** Caller holds the Storage OS lock before entering native Session authority. */
internal class FoundationStorageLegacyManifestV3(
    private val context: Context,
    private val base: File,
    private val installation: String
) {
  private val root = File(context.filesDir, "foundation")
  private val plan = FoundationStorageLegacyPlanV3
  private val codec = FoundationStorageDomainHeadV3(context.packageName, installation)

  private fun slot() =
      FoundationStorageProtectedSlotV3(
          context,
          base,
          installation,
          "legacy",
          "manifest.enc",
          { (FoundationResourceJsonV3.parse(it) as JSONObject).getLong("revision") },
          {
            plan.validate(
                FoundationResourceJsonV3.parse(it) as JSONObject, context.packageName, installation)
          })

  fun read(recover: Boolean): JSONObject? {
    val slot = slot()
    if (recover) slot.recover()
    return slot.readOnly()?.let { FoundationResourceJsonV3.parse(it) as JSONObject }
  }

  private fun safeParent(relative: String, missing: Boolean): File? {
    require(relative.matches(Regex("pointers/(storage|storage-accounts)/[A-Za-z0-9.-]+"))) {
      "E_STORAGE_LEGACY_PATH"
    }
    var directory = context.filesDir
    FoundationStorageProtectedSlotV3.checkDirectory(directory)
    for (segment in listOf("foundation", "pointers", relative.split('/')[1])) {
      directory = File(directory, segment)
      try {
        FoundationStorageProtectedSlotV3.checkDirectory(directory)
      } catch (error: ErrnoException) {
        if (missing && error.errno == OsConstants.ENOENT) return null
        throw error
      }
    }
    return directory
  }

  private fun names(kind: String): List<String> {
    val directory = safeParent("pointers/$kind/probe", true) ?: return emptyList()
    val names = checkNotNull(directory.list()) { "E_STORAGE_LEGACY_DIRECTORY" }.sorted()
    require(names.size <= 4096) { "E_STORAGE_LEGACY_CAPACITY" }
    return names
  }

  private data class Source(val bytes: ByteArray, val device: Long, val inode: Long)

  private fun source(path: String, missing: Boolean = false): Source? {
    if (safeParent(path, missing) == null) return null
    val file = File(root, path)
    val fd =
        try {
          Os.open(
              file.path,
              OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,
              0)
        } catch (error: ErrnoException) {
          if (missing && error.errno == OsConstants.ENOENT) return null
          throw error
        }
    try {
      val actual = Os.fstat(fd)
      val named = Os.lstat(file.path)
      require(
          OsConstants.S_ISREG(actual.st_mode) &&
              actual.st_uid == Os.getuid() &&
              actual.st_nlink == 1L &&
              actual.st_dev == named.st_dev &&
              actual.st_ino == named.st_ino &&
              actual.st_size in 1..1048576) {
            "E_STORAGE_LEGACY_FILE"
          }
      val bytes = ByteArray(actual.st_size.toInt())
      val stream = FileInputStream(fd)
      var offset = 0
      while (offset < bytes.size) {
        val count = stream.read(bytes, offset, bytes.size - offset)
        require(count > 0) { "E_STORAGE_LEGACY_FILE" }
        offset += count
      }
      val after = Os.fstat(fd)
      val nameAfter = Os.lstat(file.path)
      require(
          stream.read() == -1 &&
              after.st_size == actual.st_size &&
              after.st_dev == actual.st_dev &&
              after.st_ino == actual.st_ino &&
              nameAfter.st_dev == actual.st_dev &&
              nameAfter.st_ino == actual.st_ino) {
            "E_STORAGE_LEGACY_SOURCE_CHANGED"
          }
      return Source(bytes, actual.st_dev, actual.st_ino)
    } finally {
      Os.close(fd)
    }
  }

  private fun snapshot(kind: String, budget: LongArray): Map<String, ByteArray> {
    val names = names(kind)
    val files = linkedMapOf<String, ByteArray>()
    for (name in names) {
      val value = checkNotNull(source("pointers/$kind/$name"))
      budget[0] += value.bytes.size
      require(budget[0] <= 16777216) { "E_STORAGE_LEGACY_SOURCE_BUDGET" }
      files[name] = value.bytes
    }
    require(names(kind) == names) { "E_STORAGE_LEGACY_SOURCE_CHANGED" }
    return files
  }

  private fun verifySources(manifest: JSONObject) {
    val accounts = HashSet<String>()
    val files = HashSet<String>()
    var total = 0L
    fun verify(record: JSONObject) {
      val value = checkNotNull(source(record.getString("path")))
      total += value.bytes.size
      require(
          total <= 16777216 &&
              FoundationStorageDomainHeadV3.hash(value.bytes) == record.get("digest")) {
            "E_STORAGE_LEGACY_SOURCE_CHANGED"
          }
    }
    val entries = manifest.getJSONArray("entries")
    for (i in 0 until entries.length()) {
      val entry = entries.getJSONObject(i)
      if (!entry.isNull("account")) {
        val account = entry.getJSONObject("account")
        if (accounts.add(account.getString("path"))) verify(account)
      }
      val owned = entry.getJSONArray("files")
      for (n in 0 until owned.length()) {
        val file = owned.getJSONObject(n)
        require(files.add(file.getString("path"))) { "E_STORAGE_LEGACY_DUPLICATE" }
        verify(file)
      }
    }
    require(names("storage").all { "pointers/storage/$it" in files }) {
      "E_STORAGE_LEGACY_UNKNOWN_FILE"
    }
    for (name in names("storage-accounts")) if ("pointers/storage-accounts/$name" !in accounts) {
      val bytes = checkNotNull(source("pointers/storage-accounts/$name")).bytes
      total += bytes.size
      require(
          total <= 16777216 &&
              plan.account(bytes, name, context.packageName).getJSONObject("scopes").length() ==
                  0) {
            "E_STORAGE_LEGACY_UNKNOWN_FILE"
          }
    }
  }

  fun createHead(scope: ResourceSessionScopeV3, ensureKey: () -> Unit): JSONObject {
    var manifest = read(true)
    if (manifest == null) {
      val budget = longArrayOf(0)
      val accounts = snapshot("storage-accounts", budget)
      val files = snapshot("storage", budget)
      manifest = plan.preflight(scope, accounts, files)
      verifySources(manifest)
      // Both actual encoded budgets and every source have been checked before mint.
      ensureKey()
      slot().write(FoundationResourceJsonV3.bytes(manifest, 1048576 - 28))
      require(
          FoundationResourceJsonV3.canonical(read(false)) ==
              FoundationResourceJsonV3.canonical(manifest)) {
            "E_STORAGE_LEGACY_READBACK"
          }
    }
    val seed = manifest.getJSONObject("enrollment")
    require(
        seed.get("environment") == scope.identity.environment &&
            seed.getLong("startGeneration") <= scope.identity.generation) {
          "E_STORAGE_LEGACY_SEED"
        }
    verifySources(manifest)
    return plan.head(manifest)
  }

  private fun unlink(record: JSONObject, mayBeMissing: Boolean) {
    val path = record.getString("path")
    val value = source(path, mayBeMissing) ?: return
    require(FoundationStorageDomainHeadV3.hash(value.bytes) == record.get("digest")) {
      "E_STORAGE_LEGACY_SOURCE_CHANGED"
    }
    val file = File(root, path)
    val actual = Os.lstat(file.path)
    require(
        actual.st_dev == value.device &&
            actual.st_ino == value.inode &&
            actual.st_nlink == 1L &&
            actual.st_uid == Os.getuid()) {
          "E_STORAGE_LEGACY_SOURCE_CHANGED"
        }
    require(file.delete()) { "E_STORAGE_LEGACY_DELETE" }
    FoundationStorageProtectedSlotV3.sync(checkNotNull(file.parentFile))
  }

  fun erase(scope: ResourceSessionScopeV3, row: JSONObject) {
    scope.assertActive()
    require(
        scope.kind == ResourceAuthorizationKindV3.CLEANUP &&
            row.get("status") == "retiring" &&
            FoundationResourceJsonV3.identity(row.getJSONObject("identity")) == scope.identity) {
          "E_STORAGE_LEGACY_CLEANUP_AUTHORITY"
        }
    val manifest = checkNotNull(read(true)) { "E_STORAGE_LEGACY_MANIFEST_MISSING" }
    val entry =
        checkNotNull(plan.entry(manifest, scope.identity)) { "E_STORAGE_LEGACY_MANIFEST_MISSING" }
    require(
        row.get("sourceDigest") ==
            FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.bytes(entry))) {
          "E_STORAGE_LEGACY_MANIFEST_MISMATCH"
        }
    if (!entry.isNull("account")) {
      val account = entry.getJSONObject("account")
      require(
          FoundationStorageDomainHeadV3.hash(
              checkNotNull(source(account.getString("path"))).bytes) == account.get("digest")) {
            "E_STORAGE_LEGACY_SOURCE_CHANGED"
          }
    }
    val files = entry.getJSONArray("files")
    for (i in 0 until files.length()) unlink(files.getJSONObject(i), true)
  }

  fun collect(scope: ResourceSessionScopeV3, head: JSONObject) {
    val manifest = read(true) ?: return
    plan.verifyHead(head, manifest)
    val keep = JSONArray()
    val removed = ArrayList<JSONObject>()
    val pins = scope.retainedPins.toSet()
    val entries = manifest.getJSONArray("entries")
    for (i in 0 until entries.length()) {
      val entry = entries.getJSONObject(i)
      val identity = FoundationResourceJsonV3.identity(entry.getJSONObject("identity"))
      require(identity !in pins || entry.get("mapping") != "empty-unpinned") {
        "E_STORAGE_LEGACY_REFERENCE_CHANGED"
      }
      if (identity in pins || codec.row(head, identity) != null) keep.put(entry)
      else removed.add(entry)
    }
    if (removed.isEmpty()) return
    // Head removal is already durable. Negative-only GC may now resume exact unlinks.
    for (entry in removed) {
      val files = entry.getJSONArray("files")
      for (i in 0 until files.length()) unlink(files.getJSONObject(i), true)
    }
    val retainedAccounts =
        (0 until keep.length())
            .mapNotNull {
              keep.getJSONObject(it).optJSONObject("account")?.getString("path")
            }
            .toSet()
    val deleted = HashSet<String>()
    for (entry in removed) {
      val account = entry.optJSONObject("account") ?: continue
      val path = account.getString("path")
      if (path in retainedAccounts || !deleted.add(path)) continue
      val value = source(path, true) ?: continue
      require(FoundationStorageDomainHeadV3.hash(value.bytes) == account.get("digest")) {
        "E_STORAGE_LEGACY_SOURCE_CHANGED"
      }
      val state = plan.account(value.bytes, path.substringAfterLast('/'), context.packageName)
      require(names("storage").none { state.getJSONObject("scopes").has(it.take(64)) }) {
        "E_STORAGE_LEGACY_ACCOUNT_REFERENCED"
      }
      unlink(account, true)
    }
    val revision = FoundationResourceJsonV3.uint(manifest.get("revision"))
    require(revision < RESOURCE_MAX_V3) { "E_STORAGE_LEGACY_CAPACITY" }
    manifest.put("revision", revision + 1).put("entries", keep)
    plan.validate(manifest, context.packageName, installation)
    slot().write(FoundationResourceJsonV3.bytes(manifest, 1048576 - 28))
  }
}
