package org.foundation.session

import org.foundation.storage.*

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream

/** API21 no-follow adapter; existing Session gate excludes cooperating writers.
 * This is not a public generic Files API. No production Session caller yet. */
internal object FoundationNetworkLegacyFiles:FoundationNetworkCompositeFiles {
 override fun symbolic(file:File)=FoundationCommitAndroidFiles.isSymbolicLink(file)
 override fun read(file:File,limit:Int):ByteArray? {
  val stat=try{Os.lstat(file.path)}catch(e:ErrnoException){if(e.errno==OsConstants.ENOENT)return null else throw e}
  check(OsConstants.S_ISREG(stat.st_mode)&&stat.st_size in 1..limit.toLong()){"Composite regular file"}
  return FoundationCommitAndroidFiles.openRegularRead(file).use{stream->val out=java.io.ByteArrayOutputStream();val b=ByteArray(8192);while(true){val n=stream.read(b);if(n<0)break;check(out.size().toLong()+n<=limit);out.write(b,0,n)};out.toByteArray().also{check(it.size.toLong()==stat.st_size)}}
 }
 override fun writeExclusiveSynced(file:File,data:ByteArray){
  val fd=Os.open(file.path,OsConstants.O_WRONLY or OsConstants.O_CREAT or OsConstants.O_EXCL or OsConstants.O_NOFOLLOW,384)
  // FileOutputStream(fd) releases its channel but does not own this Os.open fd.
  try{FileOutputStream(fd).use{it.write(data);it.fd.sync()}}finally{Os.close(fd)}
 }
 override fun replace(from:File,to:File)=FoundationCommitAndroidFiles.replace(from,to)
 override fun sync(directory:File){val fd=Os.open(directory.path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW,0);try{check(OsConstants.S_ISDIR(Os.fstat(fd).st_mode));Os.fsync(fd)}finally{Os.close(fd)}}
 override fun available(directory:File):Long=android.os.StatFs(directory.path).availableBytes
}
