package org.foundation.files

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.FileLock

/**
 * Native-only borrowing of the existing JS module transaction. No new OS lock, path export or React
 * API. Release revokes immediately; the actual descriptor remains pinned until every native
 * borrower has finished.
 */
object FoundationModuleLockLeaseV3 {
  private class Entry(
      val app: String,
      val root: String,
      val name: String,
      val path: File,
      val file: RandomAccessFile,
      val lock: FileLock
  ) {
    var pins = 0
    var revoked = false
    var closing = false
    val waiters = mutableListOf<(Exception?) -> Unit>()
  }

  private val entries = mutableMapOf<String, Entry>()

  internal fun register(
      context: Context,
      token: String,
      name: String,
      path: File,
      file: RandomAccessFile,
      lock: FileLock
  ) {
    synchronized(entries) {
      check(token !in entries) { "E_MODULE_LOCK_TOKEN" }
      entries[token] =
          Entry(
              context.packageName,
              File(context.filesDir, "foundation").absolutePath,
              name,
              path,
              file,
              lock)
    }
  }

  private fun valid(entry: Entry) {
    check(!entry.revoked && entry.lock.isValid && entry.file.channel.isOpen) {
      "E_MODULE_LOCK_REVOKED"
    }
    val descriptor = Os.fstat(entry.file.fd)
    val path = Os.lstat(entry.path.path)
    check(
        OsConstants.S_ISREG(descriptor.st_mode) &&
            OsConstants.S_ISREG(path.st_mode) &&
            descriptor.st_dev == path.st_dev &&
            descriptor.st_ino == path.st_ino &&
            descriptor.st_uid == android.os.Process.myUid() &&
            path.st_nlink == 1L) {
          "E_MODULE_LOCK_REPLACED"
        }
  }

  fun <T> withExistingModuleLock(
      context: Context,
      token: String,
      work: (assertHeld: () -> Unit) -> T
  ): T = withExistingNamedLock(context, token, "foundation-modules", work)

  /** Native callers derive this exact name from their managed path, never from RN input. */
  fun <T> withExistingNamedLock(
      context: Context,
      token: String,
      expectedName: String,
      work: (() -> Unit) -> T
  ): T {
    check(expectedName == "foundation-modules" || expectedName.matches(Regex("rc-[a-f0-9]{60}"))) {
      "E_MODULE_LOCK_OWNER"
    }
    val entry =
        synchronized(entries) {
          val e = entries[token] ?: error("E_MODULE_LOCK_TOKEN")
          check(
              e.app == context.packageName &&
                  e.root == File(context.filesDir, "foundation").absolutePath &&
                  e.name == expectedName) {
                "E_MODULE_LOCK_OWNER"
              }
          valid(e)
          check(e.pins == 0) { "E_MODULE_LOCK_BORROW_BUSY" }
          e.pins++
          e
        }
    val thread = Thread.currentThread()
    var active = true
    val checkpoint = {
      synchronized(entries) {
        check(active && Thread.currentThread() === thread) { "E_MODULE_LOCK_BORROW_EXPIRED" }
        valid(entry)
      }
    }
    try {
      checkpoint()
      return work(checkpoint)
    } finally {
      active = false
      val close =
          synchronized(entries) {
            entry.pins--
            check(entry.pins >= 0)
            if (entry.revoked && entry.pins == 0 && !entry.closing) {
              entry.closing = true
              true
            } else false
          }
      if (close) close(token, entry)
    }
  }

  internal fun revoke(token: String, completed: (Exception?) -> Unit = {}) {
    val pair =
        synchronized(entries) {
          val e = entries[token] ?: error("E_MODULE_LOCK_TOKEN")
          e.revoked = true
          e.waiters.add(completed)
          val close = e.pins == 0 && !e.closing
          if (close) e.closing = true
          e to close
        }
    if (pair.second) close(token, pair.first)
  }

  private fun close(token: String, entry: Entry) {
    var error: Exception? = null
    try {
      entry.lock.release()
    } catch (e: Exception) {
      error = e
    }
    try {
      entry.file.close()
    } catch (e: Exception) {
      if (error == null) error = e
    }
    val callbacks =
        synchronized(entries) {
          if (entries[token] === entry) entries.remove(token)
          entry.waiters.toList().also { entry.waiters.clear() }
        }
    for (callback in callbacks) callback(error)
  }
}
