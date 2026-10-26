package android.system
import java.io.*
import java.nio.file.*
class ErrnoException(val errno:Int):Exception()
class StructStat(val st_mode:Int)
object OsConstants {const val ENOENT=2;const val O_RDONLY=1;const val O_NOFOLLOW=2;const val O_NONBLOCK=4;fun S_ISLNK(mode:Int)=mode==10;fun S_ISREG(mode:Int)=mode==1}
/** Only Android directory descriptors/fsync are modeled; real files and OS FileLock remain in use. */
object Os {
 var syncs=0;var renames=0;var failSync=false;var failRename=false
 fun lstat(path:String):StructStat {val p=File(path).toPath();if(!Files.exists(p,LinkOption.NOFOLLOW_LINKS))throw ErrnoException(2);return StructStat(if(Files.isSymbolicLink(p))10 else if(Files.isDirectory(p))2 else 1)}
 fun rename(a:String,b:String){if(failRename)throw IOException("modeled rename failure");Files.move(File(a).toPath(),File(b).toPath(),StandardCopyOption.REPLACE_EXISTING);renames++}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor {check(File(path).isDirectory);return FileDescriptor()}
 fun fsync(fd:FileDescriptor){if(failSync)throw IOException("modeled directory sync failure");syncs++}
 fun fstat(fd:FileDescriptor):StructStat=throw UnsupportedOperationException("not used by AppInfo")
 fun close(fd:FileDescriptor)=Unit
}
