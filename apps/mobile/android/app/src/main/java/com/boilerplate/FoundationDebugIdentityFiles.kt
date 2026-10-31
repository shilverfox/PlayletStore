package com.boilerplate

import org.foundation.session.DebugIdentityException

import org.foundation.storage.*

import android.content.Context
import android.system.Os
import android.system.OsConstants
import org.json.JSONObject
import java.io.RandomAccessFile
import java.nio.channels.OverlappingFileLockException

/** Exact same NativeModuleStorage OS lock; never acquired while Session is held. */
internal object FoundationDebugIdentityFiles {
  private fun policy(context: Context) =
      FoundationDebugIdentityFilePolicy(
          java.io.File(context.filesDir, "foundation"),
          java.io.File(context.noBackupFilesDir, "foundation-secure"),
          FoundationCommitAndroidFiles::isSymbolicLink) { directory ->
            val fd = Os.open(directory.path, OsConstants.O_RDONLY, 0)
            try {
              Os.fsync(fd)
            } finally {
              Os.close(fd)
            }
          }

  fun <T> locked(context: Context, work: () -> T): T =
      lockedChecked(context) { assertHeld ->
        assertHeld()
        val result = work()
        assertHeld()
        result
      }

  fun <T> lockedChecked(context: Context, work: (() -> Unit) -> T): T {
    val paths = policy(context)
    val file = paths.target("locks/foundation-modules.lock")
    file.parentFile?.mkdirs()
    paths.target("locks/foundation-modules.lock")
    return RandomAccessFile(file, "rw").use { f ->
      var lock: java.nio.channels.FileLock? = null
      val deadline = android.os.SystemClock.elapsedRealtime() + 3000
      while (lock == null) {
        lock =
            try {
              f.channel.tryLock()
            } catch (_: OverlappingFileLockException) {
              null
            }
        if (lock == null) {
          if (android.os.SystemClock.elapsedRealtime() >= deadline)
              throw DebugIdentityException("E_DEBUG_IDENTITY_UNAVAILABLE")
          Thread.sleep(10)
        }
      }
      lock.use { held ->
        val thread = Thread.currentThread()
        var active = true
        val checkpoint = {
          check(
              Thread.currentThread() === thread &&
                  active &&
                  held != null &&
                  held.isValid &&
                  f.channel.isOpen) {
                "E_MODULE_LOCK_REVOKED"
              }
          val fd = Os.fstat(f.fd)
          val path = Os.lstat(file.path)
          check(
              fd.st_dev == path.st_dev &&
                  fd.st_ino == path.st_ino &&
                  OsConstants.S_ISREG(path.st_mode) &&
                  path.st_nlink == 1L) {
                "E_MODULE_LOCK_REPLACED"
              }
          Unit
        }
        try {
          checkpoint()
          work(checkpoint)
        } finally {
          active = false
        }
      }
    }
  }

  fun legacyEmpty(context: Context) = policy(context).legacyEmpty()

  fun assertOwned(context: Context, registry: JSONObject) = policy(context).assertOwned(registry)

  fun cleanup(context: Context, record: JSONObject) = policy(context).cleanup(record)

  fun verifyAbsent(context: Context, record: JSONObject) = policy(context).verifyAbsent(record)
}
