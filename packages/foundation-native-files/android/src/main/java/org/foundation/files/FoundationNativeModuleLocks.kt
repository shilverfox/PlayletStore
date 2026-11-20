package org.foundation.files

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.OverlappingFileLockException
import java.util.UUID
import java.util.concurrent.TimeUnit
import org.foundation.storage.FoundationCommitAndroidFiles

/** The existing physical module lease registry, without Session business transactions. */
class FoundationNativeModuleLocks(private val context: Context) {
  private val held = mutableSetOf<String>()
  private val released = mutableSetOf<String>()
  private val releases = mutableMapOf<String, java.util.concurrent.CompletableFuture<Unit>>()

  fun acquire(name: String, timeoutMs: Long, checkCurrent: () -> Unit): String {
    check(name == "foundation-modules" || name.matches(Regex("rc-[a-f0-9]{60}"))) {
      "E_MODULE_LOCK_OWNER"
    }
    require(timeoutMs in 1..60000) { "E_MODULE_LOCK" }
    checkCurrent()
    val root = File(context.filesDir, "foundation")
    val directory = File(root, "locks")
    for (file in listOf(root, directory)) {
      check(!FoundationCommitAndroidFiles.isSymbolicLink(file)) { "E_MODULE_LOCK_REPLACED" }
      check(file.isDirectory || file.mkdirs()) { "E_MODULE_LOCK" }
    }
    val path = File(directory, "$name.lock")
    check(!FoundationCommitAndroidFiles.isSymbolicLink(path)) { "E_MODULE_LOCK_REPLACED" }
    val file = RandomAccessFile(path, "rw")
    var transferred = false
    try {
      val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
      while (true) {
        checkCurrent()
        val lock =
            try {
              file.channel.tryLock()
            } catch (_: OverlappingFileLockException) {
              null
            }
        if (lock != null) {
          try {
            checkCurrent()
            val token = UUID.randomUUID().toString()
            FoundationModuleLockLeaseV3.register(context, token, name, path, file, lock)
            synchronized(held) { held.add(token) }
            transferred = true
            return token
          } finally {
            if (!transferred) lock.release()
          }
        }
        check(System.nanoTime() < deadline) { "E_MODULE_LOCK_BUSY" }
        Thread.sleep(10)
      }
    } finally {
      if (!transferred) file.close()
    }
  }

  fun release(token: String) {
    var submit = false
    val completion =
        synchronized(held) {
          if (token in released) return
          check(token in held) { "E_MODULE_LOCK_TOKEN" }
          releases.getOrPut(token) {
            submit = true
            java.util.concurrent.CompletableFuture<Unit>()
          }
        }
    if (submit) {
      try {
        FoundationModuleLockLeaseV3.revoke(token) { error ->
          if (error == null) completion.complete(Unit) else completion.completeExceptionally(error)
        }
      } catch (error: Throwable) {
        completion.completeExceptionally(error)
      }
    }
    completion.get(30, TimeUnit.SECONDS)
    synchronized(held) {
      held.remove(token)
      released.add(token)
      releases.remove(token)
    }
  }

  fun close() {
    val tokens = synchronized(held) { held.toList() }
    for (token in tokens) release(token)
  }
}
