package org.foundation.storage

import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock

/**
 * One fixed resource lock also surrounds legacy generic Storage IO. Native Session is acquired only
 * inside this lock; callers never wrap it in the old ScopedStorage generic account flock. The
 * directory is outside NativeFiles.
 */
internal object FoundationStorageManagedLockV3 {
  private val local = ReentrantLock(true)

  fun <T> locked(context: Context, work: (File) -> T): T {
    check(Looper.myLooper() != Looper.getMainLooper()) { "E_STORAGE_IO_THREAD" }
    check(!local.isHeldByCurrentThread) { "E_STORAGE_LOCK_REENTRY" }
    check(local.tryLock(30, TimeUnit.SECONDS)) { "E_STORAGE_BUSY" }
    try {
      val files = context.applicationContext.filesDir.canonicalFile
      FoundationStorageProtectedSlotV3.checkDirectory(files)
      val base = File(files, "foundation-storage-v3")
      try {
        Os.mkdir(base.path, 448)
      } catch (error: ErrnoException) {
        if (error.errno != OsConstants.EEXIST) throw error
      }
      FoundationStorageProtectedSlotV3.checkDirectory(base)
      val locks = FoundationStorageProtectedSlotV3.ensurePath(base, "locks")
      val path = File(locks, "storage.lock")
      val fd =
          Os.open(
              path.path, OsConstants.O_CREAT or OsConstants.O_RDWR or OsConstants.O_NOFOLLOW, 384)
      try {
        val actual = Os.fstat(fd)
        val named = Os.lstat(path.path)
        require(
            OsConstants.S_ISREG(actual.st_mode) &&
                actual.st_uid == Os.getuid() &&
                actual.st_nlink == 1L &&
                actual.st_dev == named.st_dev &&
                actual.st_ino == named.st_ino) {
              "E_STORAGE_LOCK_FILE"
            }
        val stream = FileOutputStream(fd)
        val channel = stream.channel
        val deadline = SystemClock.elapsedRealtime() + 30000
        var lock: FileLock? = null
        try {
          while (lock == null) {
            lock =
                try {
                  channel.tryLock()
                } catch (_: OverlappingFileLockException) {
                  null
                }
            if (lock == null) {
              check(SystemClock.elapsedRealtime() < deadline) { "E_STORAGE_BUSY" }
              Thread.sleep(10)
            }
          }
          return work(base)
        } finally {
          lock?.release()
          // Android's FileOutputStream(fd) is non-owning; the native
          // descriptor remains ours and is closed exactly once below.
          channel.close()
        }
      } finally {
        Os.close(fd)
      }
    } finally {
      local.unlock()
    }
  }

  fun managedPresent(base: File): Boolean {
    val children = base.list()?.toSet() ?: error("E_STORAGE_DIRECTORY")
    if (children.any { it != "locks" }) return true
    val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    return keys.aliases().toList().any { it.startsWith("foundation.storage.v3.") }
  }
}
