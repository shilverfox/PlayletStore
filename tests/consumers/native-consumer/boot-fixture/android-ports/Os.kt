package android.system
import java.nio.file.*
import java.io.FileDescriptor
class ErrnoException(val functionName: String, val errno: Int): Exception(functionName)
data class StructStat(val st_mode: Int, val st_uid: Int, val st_dev: Long, val st_ino: Long)
object OsConstants {
  const val ENOENT=2; const val EACCES=13
  const val O_RDONLY=0; const val O_NOFOLLOW=2
  fun S_ISDIR(mode:Int) = (mode and 0xf000) == 0x4000
}
/** Controlled Android FD/errno type port; filesystem nodes use real host NOFOLLOW reads.
 * This is not an Android OS/KeyStore execution or an atomic-race proof. */
object Os {
  private val held=java.util.IdentityHashMap<FileDescriptor, StructStat>()
  fun lstat(value:String):StructStat {
    try {
      val p=Path.of(value); val flags=arrayOf(LinkOption.NOFOLLOW_LINKS)
      return StructStat((Files.getAttribute(p,"unix:mode",*flags) as Number).toInt(),(Files.getAttribute(p,"unix:uid",*flags) as Number).toInt(),(Files.getAttribute(p,"unix:dev",*flags) as Number).toLong(),(Files.getAttribute(p,"unix:ino",*flags) as Number).toLong())
    } catch(e:NoSuchFileException) { throw ErrnoException("lstat",OsConstants.ENOENT) }
  }
  fun open(path:String,flags:Int,mode:Int):FileDescriptor {
    check(flags == (OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW))
    return FileDescriptor().also{held[it]=lstat(path)}
  }
  fun fstat(fd:FileDescriptor)=checkNotNull(held[fd])
  fun close(fd:FileDescriptor){check(held.remove(fd)!=null)}
}
