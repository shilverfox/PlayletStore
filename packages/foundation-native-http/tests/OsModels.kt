package android.system

import java.io.*
import java.nio.file.*
import java.util.IdentityHashMap

/** Models POSIX shape and real JVM file-channel locking, not Android kernel/Keystore. */
class ErrnoException(val errno: Int) : Exception()

class StructStat(
  val st_mode: Int,
  val st_nlink: Long = 1,
  val st_uid: Int = 1000,
  val st_dev: Long = 1,
  val st_ino: Long = 0,
)

object OsConstants {
  const val ENOENT = 2
  const val O_RDONLY = 1
  const val O_NOFOLLOW = 2
  const val O_NONBLOCK = 4
  const val O_RDWR = 8
  const val O_CREAT = 16

  fun S_ISLNK(mode: Int) = mode and 0xf000 == 0xa000

  fun S_ISREG(mode: Int) = mode and 0xf000 == 0x8000

  fun S_ISDIR(mode: Int) = mode and 0xf000 == 0x4000
}

object Os {
  /** Fault injection for modeled filesystem tests only; not an Android fsync implementation. */
  var beforeFsync: (String) -> Unit = {}

  private data class Open(val file: File, val stream: RandomAccessFile?)

  private val descriptors = IdentityHashMap<FileDescriptor, Open>()

  fun lstat(path: String): StructStat {
    val p = File(path).toPath()
    if (!Files.exists(p, LinkOption.NOFOLLOW_LINKS)) throw ErrnoException(2)
    return StructStat(
      (if (Files.isSymbolicLink(p)) 0xa000 else if (Files.isDirectory(p)) 0x4000 else 0x8000) or
        0x180
    )
  }

  fun rename(a: String, b: String) {
    Files.move(File(a).toPath(), File(b).toPath(), StandardCopyOption.REPLACE_EXISTING)
  }

  @Synchronized
  fun open(path: String, flags: Int, mode: Int): FileDescriptor {
    val file = File(path)
    if (Files.isSymbolicLink(file.toPath())) throw IOException("NOFOLLOW")
    if (!file.exists() && flags and OsConstants.O_CREAT == 0) throw ErrnoException(2)
    val stream =
      if (file.isDirectory) null
      else RandomAccessFile(file, if (flags and OsConstants.O_RDWR != 0) "rw" else "r")
    val fd = stream?.fd ?: FileDescriptor()
    descriptors[fd] = Open(file, stream)
    return fd
  }

  @Synchronized
  fun fstat(fd: FileDescriptor): StructStat = lstat(checkNotNull(descriptors[fd]).file.path)

  @Synchronized
  fun close(fd: FileDescriptor) {
    descriptors.remove(fd)?.stream?.close()
  }

  fun fsync(fd: FileDescriptor) {
    beforeFsync(checkNotNull(descriptors[fd]).file.path)
  }

  fun chmod(path: String, mode: Int) {}

  fun getuid() = 1000
}
