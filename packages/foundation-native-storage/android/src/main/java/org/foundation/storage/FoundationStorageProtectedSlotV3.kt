package org.foundation.storage

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Private storage-only adapter for the existing recoverable metadata commit. Caller holds the
 * Storage resource OS lock and its native Session authority. Active data and WAL use different
 * authenticated purposes and fixed slot names. Protected floor aliases survive filesystem rollback;
 * missing keys never reset data.
 */
internal class FoundationStorageProtectedSlotV3(
    private val context: Context,
    private val base: File,
    private val installation: String,
    private val relative: String,
    private val activeName: String,
    private val revisionOf: (ByteArray) -> Long,
    private val validate: (ByteArray) -> Unit,
) {
  private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  private val installHash =
      FoundationStorageDomainHeadV3.hash(
          FoundationResourceJsonV3.utf8(context.packageName + "\n" + installation))
  private val slotHash =
      FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.utf8(relative + "/" + activeName))
  private val keyAlias = "foundation.storage.v3.key.$installHash"
  private val floorPrefix = "foundation.storage.v3.floor.$installHash.$slotHash."
  private val directory: File
    get() = File(base, relative)

  private val active: File
    get() = File(directory, activeName)

  private val limit = 1048576
  private val anchors =
      object : FoundationCommitAnchors {
        private fun aliases(name: String): List<Pair<String, FoundationCommitFloor>> {
          require(name in setOf("data", "commit"))
          val prefix = floorPrefix + name + "."
          val found = ArrayList<Pair<String, FoundationCommitFloor>>()
          for (alias in store.aliases().toList()) if (alias.startsWith(prefix)) {
            val parts = alias.removePrefix(prefix).split('.')
            require(
                parts.size == 2 &&
                    parts[0].matches(Regex("[1-9][0-9]{0,15}")) &&
                    parts[1].matches(Regex("[a-f0-9]{64}"))) {
                  "E_STORAGE_PROTECTED_FLOOR"
                }
            val version = parts[0].toLong()
            require(version in 1..RESOURCE_MAX_V3)
            val key = store.getKey(alias, null)
            require(
                key is SecretKey &&
                    key.encoded == null &&
                    key.algorithm.equals("HmacSHA256", true)) {
                  "E_STORAGE_PROTECTED_FLOOR"
                }
            found.add(alias to FoundationCommitFloor(version, parts[1]))
          }
          require(found.size <= 2) { "E_STORAGE_PROTECTED_FLOOR" }
          require(found.map { it.second.version }.distinct().size == found.size) {
            "E_STORAGE_PROTECTED_FLOOR"
          }
          return found.sortedBy { it.second.version }
        }

        override fun current(name: String): FoundationCommitFloor? =
            aliases(name).lastOrNull()?.second

        override fun advance(name: String, target: FoundationCommitFloor) {
          val prior = current(name)
          if (prior == target) return
          require(target.version == (prior?.version ?: 0) + 1) { "E_STORAGE_FLOOR_ORDER" }
          require(target.digest.matches(Regex("[a-f0-9]{64}"))) { "E_STORAGE_PROTECTED_FLOOR" }
          val alias = floorPrefix + name + "." + target.version + "." + target.digest
          KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
              .apply {
                init(
                    KeyGenParameterSpec.Builder(
                            alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                        .setDigests(KeyProperties.DIGEST_SHA256)
                        .setKeySize(256)
                        .build())
              }
              .generateKey()
          check(current(name) == target) { "E_STORAGE_FLOOR_PUBLICATION" }
        }

        override fun prune(name: String) {
          val values = aliases(name)
          for ((alias, _) in values.dropLast(1)) store.deleteEntry(alias)
        }

        fun destroy() {
          for (name in listOf("data", "commit")) for ((alias, _) in aliases(name)) store
              .deleteEntry(alias)
        }
      }

  private fun aad(purpose: String) =
      FoundationResourceJsonV3.utf8(
          "foundation-storage-v3\n${context.packageName}\n$installation\n$relative/$activeName\n$purpose")

  private fun key(): SecretKey {
    val key = store.getKey(keyAlias, null)
    require(key is SecretKey && key.encoded == null && key.algorithm == "AES") {
      "E_STORAGE_KEY_UNAVAILABLE"
    }
    return key
  }

  fun ensureEnrollmentKey() {
    if (store.containsAlias(keyAlias)) {
      key()
      return
    }
    require(relative == "head" && !active.exists() && !File(directory, "commit.prepare").exists()) {
      "E_STORAGE_KEY_UNAVAILABLE"
    }
    require(
        store.aliases().toList().none {
          it.startsWith("foundation.storage.v3.floor.$installHash.")
        }) {
          "E_STORAGE_KEY_UNAVAILABLE"
        }
    KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        .apply {
          init(
              KeyGenParameterSpec.Builder(
                      keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                  .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                  .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                  .setKeySize(256)
                  .setRandomizedEncryptionRequired(true)
                  .build())
        }
        .generateKey()
    key()
  }

  fun encrypt(data: ByteArray, purpose: String): ByteArray {
    require(data.size <= if (purpose == "wal") limit * 4 / 3 + 65536 else limit - 28) {
      "E_STORAGE_CIPHER_BUDGET"
    }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    cipher.updateAAD(aad(purpose))
    require(cipher.iv.size == 12)
    return cipher.iv + cipher.doFinal(data)
  }

  fun decrypt(data: ByteArray, purpose: String): ByteArray {
    require(data.size in 28..(if (purpose == "wal") limit * 4 / 3 + 65600 else limit)) {
      "E_STORAGE_CIPHER_BUDGET"
    }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
    cipher.updateAAD(aad(purpose))
    return cipher.doFinal(data.copyOfRange(12, data.size))
  }

  private fun commit() =
      FoundationRecoverableCommit(
          root = directory,
          activeName = activeName,
          domain = "storage",
          appId = context.packageName,
          installation = installation,
          maxCandidate = limit,
          names = listOf("data", "commit"),
          anchors = anchors,
          seal = { encrypt(it, "wal") },
          open = { decrypt(it, "wal") },
          syncDirectory = ::sync,
          validateCandidate = { candidate, floors ->
            val clear = decrypt(candidate, "active")
            validate(clear)
            val revision = revisionOf(clear)
            require(revision in 1..RESOURCE_MAX_V3)
            require(
                floors["data"] ==
                    FoundationCommitFloor(revision, FoundationRecoverableCommit.hash(candidate))) {
                  "E_STORAGE_CANDIDATE_FLOOR"
                }
          },
          isSymbolicLink = FoundationCommitAndroidFiles::isSymbolicLink,
          replace = FoundationCommitAndroidFiles::replace,
      )

  fun readOnly(): ByteArray? {
    if (!directory.exists()) {
      require(anchors.current("data") == null && anchors.current("commit") == null) {
        "E_STORAGE_ANCHOR_WITHOUT_DATA"
      }
      return null
    }
    checkDirectory(directory)
    require(!File(directory, "commit.prepare").exists()) { "E_STORAGE_RECOVERY_REQUIRED" }
    val data = read(active, limit)
    val floor = anchors.current("data")
    val committed = anchors.current("commit")
    if (data == null) {
      require(floor == null && committed == null) { "E_STORAGE_ANCHOR_WITHOUT_DATA" }
      return null
    }
    require(
        floor != null &&
            committed != null &&
            floor.digest == FoundationRecoverableCommit.hash(data) &&
            committed.digest == floor.digest) {
          "E_STORAGE_ANCHOR_MISMATCH"
        }
    val clear = decrypt(data, "active")
    validate(clear)
    require(floor.version == revisionOf(clear)) { "E_STORAGE_ANCHOR_MISMATCH" }
    return clear
  }

  fun recover() {
    if (!directory.exists()) {
      readOnly()
      return
    }
    checkDirectory(directory)
    commit().recover()
    readOnly()
  }

  fun write(clear: ByteArray) {
    validate(clear)
    require(clear.size <= limit - 28) { "E_STORAGE_CIPHER_BUDGET" }
    val candidate = encrypt(clear, "active")
    ensurePath(base, relative)
    val before = read(active, limit)
    require(candidate.size <= limit) { "E_STORAGE_CIPHER_BUDGET" }
    val revision = revisionOf(clear)
    require(revision == (before?.let { revisionOf(decrypt(it, "active")) } ?: 0) + 1) {
      "E_STORAGE_REVISION"
    }
    commit()
        .commit(
            candidate,
            before?.let(FoundationRecoverableCommit::hash),
            mapOf(
                "data" to
                    FoundationCommitFloor(revision, FoundationRecoverableCommit.hash(candidate))))
    require(readOnly()?.contentEquals(clear) == true) { "E_STORAGE_DURABLE_READBACK" }
  }

  fun eraseClosed(scope: ResourceSessionScopeV3) {
    scope.assertActive()
    require(
        scope.kind == ResourceAuthorizationKindV3.CLEANUP &&
            scope.identity.installation == installation &&
            scope.identity.appId == context.packageName) {
          "E_STORAGE_CLEANUP_AUTHORITY"
        }
    require(
        relative.startsWith(
            "scopes/" + FoundationStorageDomainHeadV3.identityKey(scope.identity) + "/")) {
          "E_STORAGE_CLEANUP_SCOPE"
        }
    // A durable retiring head authorizes finishing interrupted unlink/floor
    // pruning. Cleanup never regenerates already deleted active data.
    if (active.exists() || File(directory, "commit.prepare").exists()) recover()
    if (directory.exists()) {
      val names = directory.list()?.toSet() ?: error("E_STORAGE_DIRECTORY")
      require(names.all { it == activeName }) { "E_STORAGE_UNKNOWN_FILES" }
      if (active.exists()) {
        require(active.delete()) { "E_STORAGE_DELETE" }
        sync(directory)
      }
    }
    anchors.destroy()
    if (directory.exists()) {
      require(directory.delete()) { "E_STORAGE_DELETE" }
      sync(directory.parentFile!!)
    }
    var parent = directory.parentFile
    val stop = File(base, "scopes")
    while (parent != null && parent != stop && parent.path.startsWith(stop.path + File.separator)) {
      checkDirectory(parent)
      if (parent.list()?.isEmpty() != true) break
      require(parent.delete()) { "E_STORAGE_DELETE" }
      sync(parent.parentFile!!)
      parent = parent.parentFile
    }
  }

  companion object {
    fun checkDirectory(file: File) {
      val stat = Os.lstat(file.path)
      require(OsConstants.S_ISDIR(stat.st_mode) && stat.st_uid == Os.getuid()) {
        "E_STORAGE_DIRECTORY"
      }
    }

    fun ensurePath(base: File, relative: String): File {
      require(
          !relative.startsWith('/') &&
              relative.split('/').all {
                it.isNotEmpty() &&
                    it != "." &&
                    it != ".." &&
                    it.matches(Regex("[A-Za-z0-9_][A-Za-z0-9._-]{0,255}"))
              }) {
            "E_STORAGE_PATH"
          }
      checkDirectory(base)
      var current = base
      for (name in relative.split('/')) {
        val next = File(current, name)
        try {
          Os.mkdir(next.path, 448)
        } catch (error: ErrnoException) {
          if (error.errno != OsConstants.EEXIST) throw error
        }
        checkDirectory(next)
        current = next
      }
      return current
    }

    fun sync(directory: File) {
      val fd = Os.open(directory.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
      try {
        require(OsConstants.S_ISDIR(Os.fstat(fd).st_mode))
        Os.fsync(fd)
      } finally {
        Os.close(fd)
      }
    }

    private fun read(file: File, limit: Int): ByteArray? {
      val fd =
          try {
            Os.open(
                file.path,
                OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,
                0)
          } catch (error: ErrnoException) {
            if (error.errno == OsConstants.ENOENT) return null else throw error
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
                actual.st_size in 1..limit.toLong()) {
              "E_STORAGE_FILE"
            }
        val stream = FileInputStream(fd)
        val data = ByteArray(actual.st_size.toInt())
        var position = 0
        while (position < data.size) {
          val count = stream.read(data, position, data.size - position)
          require(count > 0)
          position += count
        }
        require(stream.read() == -1)
        return data
      } finally {
        Os.close(fd)
      }
    }
  }
}
