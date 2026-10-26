package android.system
import java.io.*
import java.nio.file.*
class ErrnoException(val errno:Int):Exception()
class StructStat(val st_mode:Int)
object OsConstants {const val ENOENT=2;const val O_RDONLY=1;const val O_NOFOLLOW=2;const val O_NONBLOCK=4;fun S_ISLNK(mode:Int)=mode==10;fun S_ISREG(mode:Int)=mode==1}
/** Models Android directory descriptors/fsync only. Host tests do not claim OS durability. */
object Os {
 fun lstat(path:String):StructStat {val p=File(path).toPath();if(!Files.exists(p,LinkOption.NOFOLLOW_LINKS))throw ErrnoException(2);return StructStat(if(Files.isSymbolicLink(p))10 else if(Files.isDirectory(p))2 else 1)}
 fun rename(a:String,b:String){Files.move(File(a).toPath(),File(b).toPath(),StandardCopyOption.REPLACE_EXISTING)}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor {check(File(path).isDirectory){"Only directory descriptor modeled"};return FileDescriptor()}
 fun fsync(fd:FileDescriptor)=Unit
 fun fstat(fd:FileDescriptor):StructStat=throw UnsupportedOperationException("regular-read descriptor not modeled")
 fun close(fd:FileDescriptor)=Unit
}
