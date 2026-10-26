package org.example.nativebootconsumer

import android.content.Context
import android.os.Process
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.security.KeyStore

/** Test-consumer host policy, NOT the main host CandidateEnrollment authority.
 * This app has no Session capability. Any retained Session footprint rejects.
 * Called synchronously by NativeBoot at every original Boot OS-lock site.
 */
internal object FoundationFreshBootPolicy {
  private const val ENROLLMENT_ENABLED = false
  private const val APP_ID = "org.example.nativebootconsumer"
  private const val BOOT_ALIAS = "foundation.native.boot.hmac.v1"
  private val roots = setOf("foundation-session-v2", "foundation-session-candidate-key-v1")

  private fun requireFresh(condition: Boolean) = check(condition) { "E_FRESH_BOOT_POLICY" }

  internal fun checkAliasNames(aliases: Sequence<String>) {
    var bootCount = 0
    for (alias in aliases) {
      requireFresh(alias == BOOT_ALIAS && ++bootCount == 1)
    }
  }

  internal fun checkFilesystem(nativeBase: File) {
    // Android's Context supplies the trusted OS base; only that base may have
    // a system alias. No private child is resolved through a symlink.
    val base = nativeBase.canonicalFile
    val before = Os.lstat(base.path)
    requireFresh(OsConstants.S_ISDIR(before.st_mode) && before.st_uid == Process.myUid())
    val fd = Os.open(base.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    try {
      val held = Os.fstat(fd)
      requireFresh(OsConstants.S_ISDIR(held.st_mode) && held.st_uid == Process.myUid() && held.st_dev == before.st_dev && held.st_ino == before.st_ino)
      for (name in roots) {
        try {
          Os.lstat(File(base, name).path)
          error("E_FRESH_BOOT_POLICY")
        } catch (error: ErrnoException) {
          requireFresh(error.errno == OsConstants.ENOENT)
        }
      }
      val names = checkNotNull(base.list()) { "E_FRESH_BOOT_POLICY" }
      requireFresh(names.none { it.startsWith("foundation-session") || it.startsWith("foundation-candidate") || it == "network-legacy-v3" })
      val after = Os.lstat(base.path)
      requireFresh(after.st_dev == held.st_dev && after.st_ino == held.st_ino && after.st_uid == Process.myUid() && OsConstants.S_ISDIR(after.st_mode))
    } finally {
      Os.close(fd)
    }
  }

  fun check(context: Context) {
    requireFresh(!ENROLLMENT_ENABLED && context.applicationContext.packageName == APP_ID)
    checkFilesystem(context.applicationContext.noBackupFilesDir)
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    checkAliasNames(store.aliases().asSequence())
    if (store.containsAlias(BOOT_ALIAS)) {
      val key = checkNotNull(store.getKey(BOOT_ALIAS, null)) { "E_FRESH_BOOT_POLICY" }
      requireFresh(key is javax.crypto.SecretKey && key.algorithm.equals("HmacSHA256", true))
    }
  }
}
