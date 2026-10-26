package android.system
import java.io.FileDescriptor
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path

class ErrnoException(val functionName: String, val errno: Int): Exception(functionName)
data class StructStat(val st_dev: Long, val st_ino: Long, val st_uid: Int, val st_gid: Int, val st_mode: Int)
object OsConstants {
  const val ENOENT = 2
  fun S_ISDIR(mode: Int) = (mode and 0xf000) == 0x4000
  fun S_ISREG(mode: Int) = (mode and 0xf000) == 0x8000
}
/** Host POSIX IO port, not an Android OS execution. fstat uses the actual open FD,
 * not a cached named path; lstat uses real NOFOLLOW unix filesystem metadata. */
object Os {
  init { System.load(System.getProperty("foundation.stat.library")) }
  private external fun descriptor(fd: FileDescriptor): LongArray
  private external fun user(): Int
  fun getuid() = user()
  fun lstat(value: String): StructStat = try {
    val row = Files.readAttributes(Path.of(value), "unix:dev,ino,uid,gid,mode", LinkOption.NOFOLLOW_LINKS)
    StructStat((row["dev"] as Number).toLong(), (row["ino"] as Number).toLong(), (row["uid"] as Number).toInt(), (row["gid"] as Number).toInt(), (row["mode"] as Number).toInt())
  } catch (_: NoSuchFileException) { throw ErrnoException("lstat", OsConstants.ENOENT) }
  fun fstat(fd: FileDescriptor): StructStat {
    val row = descriptor(fd)
    return StructStat(row[0], row[1], row[2].toInt(), row[3].toInt(), row[4].toInt())
  }
}
