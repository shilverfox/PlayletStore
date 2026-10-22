package com.boilerplate
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileDescriptor
import java.io.FileInputStream

/** API21 Android adapter. The production commit policy does not link API26 java.nio.file. */
internal object FoundationCommitAndroidFiles {
 fun isSymbolicLink(file:File):Boolean=try{OsConstants.S_ISLNK(Os.lstat(file.path).st_mode)}catch(e:ErrnoException){if(e.errno==OsConstants.ENOENT)false else throw e}
 fun replace(from:File,to:File){check(!isSymbolicLink(from)&&!isSymbolicLink(to));Os.rename(from.path,to.path)}
 fun openRegularRead(file:File):FileInputStream {
  val descriptor=Os.open(file.path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0)
  try {
   check(OsConstants.S_ISREG(Os.fstat(descriptor).st_mode)){"Expected regular file"}
   return OwnedInputStream(descriptor)
  } catch(error:Throwable){Os.close(descriptor);throw error}
 }
 // Android's public FileInputStream(fd) is non-owning. Keep the Os.open
 // ownership with the returned stream, including channel-close and repeat-close.
 private class OwnedInputStream(private val descriptor:FileDescriptor):FileInputStream(descriptor) {
  private var ownerClosed=false
  @Synchronized override fun close(){
   if(ownerClosed)return
   ownerClosed=true
   try{super.close()}finally{Os.close(descriptor)}
  }
 }
}
