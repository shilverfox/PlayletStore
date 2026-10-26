package org.foundation.session
import org.foundation.storage.*
import android.content.Context
import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.*
import java.nio.file.attribute.PosixFilePermissions
/** Actual typed helper/Store/WAL, with host FS and explicit KeyStore models. */
internal fun typedAttachModel(context:Context,store:FoundationSessionStore,base:File):FoundationSessionAttachV3 {
 val root=store.candidateEnrollmentRootExisting()
 val initial=Files.getAttribute(root.toPath(),"unix:ino",NOFOLLOW_LINKS)
 val io=object:FoundationSessionAttachV3.Files {
  override fun guardRoot(r:File){check(r==root&&Files.isDirectory(r.toPath(),NOFOLLOW_LINKS)&&!Files.isSymbolicLink(r.toPath())&&Files.getAttribute(r.toPath(),"unix:ino",NOFOLLOW_LINKS)==initial&&Files.getPosixFilePermissions(r.toPath())==PosixFilePermissions.fromString("rwx------"))}
  override fun read(f:File,limit:Int):ByteArray?{guardRoot(root);if(!Files.exists(f.toPath(),NOFOLLOW_LINKS))return null;check(Files.isRegularFile(f.toPath(),NOFOLLOW_LINKS)&&(Files.getAttribute(f.toPath(),"unix:nlink")as Number).toInt()==1);return Files.readAllBytes(f.toPath()).also{check(it.size in 1..limit)}}
  override fun writeExclusiveSynced(f:File,b:ByteArray){guardRoot(root);if(File(base,"test-short-write").exists()){Files.write(f.toPath(),b.copyOf(b.size/2),CREATE_NEW,WRITE);FileChannel.open(f.toPath(),WRITE).use{it.force(true)};error("synthetic short write")};Files.newByteChannel(f.toPath(),setOf(WRITE,CREATE_NEW),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))).use{it.write(ByteBuffer.wrap(b));(it as FileChannel).force(true)}}
  override fun publish(a:File,b:File){guardRoot(root);check(!Files.exists(b.toPath(),NOFOLLOW_LINKS));Files.move(a.toPath(),b.toPath(),ATOMIC_MOVE)}
  override fun syncExisting(f:File,b:ByteArray){check(read(f,b.size)!!.contentEquals(b));FileChannel.open(f.toPath(),READ).use{it.force(true)}}
  override fun sync(r:File){guardRoot(r);FileChannel.open(r.toPath(),READ).use{it.force(true)}}
  override fun removeExact(f:File,b:ByteArray){check(read(f,b.size)!!.contentEquals(b));Files.delete(f.toPath());guardRoot(root)}
 }
 val inventory=object:FoundationSessionCandidateEnrollmentBudgetV1.Inventory {
  override fun available()=100L*1024*1024
  override fun scan()=root.walkTopDown().filter{it.isFile}.map{f->check(!Files.isSymbolicLink(f.toPath()));FoundationSessionCandidateEnrollmentBudgetV1.Entry(f.relativeTo(root).invariantSeparatorsPath,f.length(),FoundationRecoverableCommit.hash(f.readBytes()))}.toList()
 }
 return FoundationSessionAttachV3.forNativeTesting(context,store,{v->publicationProviderModel(context,base,v)},io,inventory){ModelAndroidKeyStore.fault(it)}
}
