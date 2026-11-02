package org.foundation.observability

import android.system.Os
import android.system.OsConstants
import android.os.Process
import java.io.Closeable
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.channels.FileLock
import java.util.UUID

/** Own sandbox only, no symlinks, one writer, bounded fsynced atomic replacements. */
internal class DiagnosticsFileStore(base: File) : DiagnosticPersistence, Closeable {
  private val directory = File(base.canonicalFile, "foundation-native-diagnostics")
  private val target = File(directory, "queue.json")
  private val lockFile: RandomAccessFile
  private val lock: FileLock
  private var closed = false

  init {
    val parent = Os.lstat(base.canonicalPath)
    require(OsConstants.S_ISDIR(parent.st_mode) && parent.st_uid == Process.myUid())
    if (!directory.exists()) Os.mkdir(directory.path, 448) // 0700
    val dir = Os.lstat(directory.path)
    require(
        OsConstants.S_ISDIR(dir.st_mode) &&
            dir.st_uid == Process.myUid() &&
            dir.st_mode and 63 == 0)
    val path = File(directory, "writer.lock")
    val fd =
        Os.open(path.path, OsConstants.O_CREAT or OsConstants.O_RDWR or OsConstants.O_NOFOLLOW, 384)
    try {
      val stat = Os.fstat(fd)
      require(
          OsConstants.S_ISREG(stat.st_mode) &&
              stat.st_uid == Process.myUid() &&
              stat.st_mode and 63 == 0 &&
              stat.st_nlink == 1L)
    } finally {
      Os.close(fd)
    }
    // Directory is private; retaining the file handle prevents concurrent writers.
    lockFile = RandomAccessFile(path, "rw")
    try {
      lock = lockFile.channel.tryLock() ?: error("diagnostics-writer-busy")
    } catch (e: Throwable) {
      lockFile.close()
      throw e
    }
    try {
      val entries = directory.listFiles() ?: error("diagnostics-directory-unavailable")
      require(entries.size <= 34)
      for (file in entries) {
        if (file.name == "queue.json" || file.name == "writer.lock") continue
        require(Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\\.part").matches(file.name))
        val stat = Os.lstat(file.path)
        require(
            OsConstants.S_ISREG(stat.st_mode) &&
                stat.st_uid == Process.myUid() &&
                stat.st_nlink == 1L &&
                stat.st_mode and 63 == 0 &&
                stat.st_size in 0..DiagnosticsQueue.MAX_STATE.toLong())
        // Only this SDK's interrupted replacement files, never user/OS data.
        check(file.delete()) { "diagnostics-part-cleanup-failed" }
      }
    } catch (e: Throwable) {
      close()
      throw e
    }
  }

  override fun read(): String? {
    if (!target.exists()) return null
    val fd = Os.open(target.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    return FileInputStream(fd).use { stream ->
      val stat = Os.fstat(fd)
      require(
          OsConstants.S_ISREG(stat.st_mode) &&
              stat.st_uid == Process.myUid() &&
              stat.st_mode and 63 == 0 &&
              stat.st_nlink == 1L &&
              stat.st_size in 1..DiagnosticsQueue.MAX_STATE.toLong())
      val out = java.io.ByteArrayOutputStream()
      val buffer = ByteArray(8192)
      while (true) {
        val count = stream.read(buffer)
        if (count < 0) break
        require(out.size() + count <= DiagnosticsQueue.MAX_STATE)
        out.write(buffer, 0, count)
      }
      val content = out.toByteArray()
      val decoder = Charsets.UTF_8.newDecoder()
      decoder.decode(java.nio.ByteBuffer.wrap(content)).toString()
    }
  }

  override fun write(value: String) {
    val data = value.toByteArray(Charsets.UTF_8)
    require(data.size <= DiagnosticsQueue.MAX_STATE)
    val temporary = File(directory, UUID.randomUUID().toString() + ".part")
    try {
      val fd =
          Os.open(
              temporary.path,
              OsConstants.O_WRONLY or
                  OsConstants.O_CREAT or
                  OsConstants.O_EXCL or
                  OsConstants.O_NOFOLLOW,
              384) // 0600
      FileOutputStream(fd).use {
        it.write(data)
        it.flush()
        Os.fsync(fd)
      }
      Os.rename(temporary.path, target.path)
      val directoryFd = Os.open(directory.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
      try {
        require(OsConstants.S_ISDIR(Os.fstat(directoryFd).st_mode))
        Os.fsync(directoryFd)
      } finally {
        Os.close(directoryFd)
      }
    } finally {
      if (temporary.exists()) temporary.delete()
    }
  }

  @Synchronized
  override fun close() {
    if (closed) return
    closed = true
    try {
      lock.release()
    } finally {
      lockFile.close()
    }
  }
}
