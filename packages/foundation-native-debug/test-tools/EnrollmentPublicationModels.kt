package org.foundation.session
import org.foundation.storage.*
import android.content.Context
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.*
import java.nio.file.attribute.PosixFilePermissions
import java.security.KeyStore
import javax.crypto.spec.SecretKeySpec
/** Host FS/KeyInfo/protected-store models; actual production glue/Store/crypto
 * are invoked. This does NOT execute Android Os or AndroidKeyStore. */
internal fun publicationModel(context:Context,store:FoundationSessionStore,base:File):FoundationSessionCandidateEnrollmentPublicationV1 {
 val root=File(context.noBackupFilesDir,"foundation-session-v2")
 fun hash(b:ByteArray)=FoundationRecoverableCommit.hash(b)
 fun sync(f:File){FileChannel.open(f.toPath(),READ).use{it.force(true)};File(base,"test-parent-sync-events").appendText((if(f==root)"root" else "engine")+"\n")}
 val side=object:FoundationSessionCandidateEnrollmentSidecarsV1.Files {
  override fun guardRoot(r:File){check(r.isDirectory&&!Files.isSymbolicLink(r.toPath()));check(r.list()!!.none{(it.startsWith("candidate-key-")||it.startsWith(".candidate-key-"))&&it !in setOf("candidate-key-intent.enc","candidate-key-binding.enc","candidate-key-composite.enc",".candidate-key-intent.enc.part",".candidate-key-binding.enc.part",".candidate-key-composite.enc.part")})}
  override fun read(f:File,limit:Int):ByteArray?{val p=f.toPath();if(!Files.exists(p,NOFOLLOW_LINKS))return null;check(Files.isRegularFile(p,NOFOLLOW_LINKS)&&(Files.getAttribute(p,"unix:nlink") as Number).toInt()==1);return Files.readAllBytes(p).also{check(it.size in 1..limit)}}
  override fun writeExclusiveSynced(f:File,b:ByteArray){Files.newByteChannel(f.toPath(),setOf(WRITE,CREATE_NEW),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))).use{it.write(ByteBuffer.wrap(b));(it as FileChannel).force(true)};ModelAndroidKeyStore.fault("record-temp:"+f.name)}
  override fun publish(a:File,b:File){check(!b.exists());Files.move(a.toPath(),b.toPath(),ATOMIC_MOVE);ModelAndroidKeyStore.fault("record-formal:"+b.name)}
  override fun syncExisting(f:File,b:ByteArray){check(read(f,b.size)!!.contentEquals(b));FileChannel.open(f.toPath(),READ).use{it.force(true)}}
  override fun sync(r:File){FileChannel.open(r.toPath(),READ).use{it.force(true)}}
 }
 val sf=object:FoundationSessionCandidateCompositeStageV1.Files {
  fun path(s:FoundationSessionCandidateCompositeStageV1.Slot)=File(root,s.relative)
  override fun guard(){side.guardRoot(root)}
  override fun read(s:FoundationSessionCandidateCompositeStageV1.Slot)=side.read(path(s),4194304)
  override fun writeTempSynced(b:ByteArray){side.writeExclusiveSynced(path(FoundationSessionCandidateCompositeStageV1.Slot.TEMP),b);ModelAndroidKeyStore.fault("stage-temp")}
  override fun syncSlot(s:FoundationSessionCandidateCompositeStageV1.Slot,b:ByteArray){side.syncExisting(path(s),b)}
  override fun syncRoot(){sync(root)}
  override fun publishTempExact(b:ByteArray){check(read(FoundationSessionCandidateCompositeStageV1.Slot.TEMP)!!.contentEquals(b));side.publish(path(FoundationSessionCandidateCompositeStageV1.Slot.TEMP),path(FoundationSessionCandidateCompositeStageV1.Slot.STAGED))}
  override fun ensureActiveDirectory(){val d=File(root,"network-legacy-v3");if(!d.exists()){Files.createDirectory(d.toPath(),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));sync(root)}}
  fun identity(f:File):FoundationSessionCandidateCompositeStageV1.DirectoryIdentity {val p=f.toPath();check(!Files.isSymbolicLink(p));return FoundationSessionCandidateCompositeStageV1.DirectoryIdentity.fromNative((Files.getAttribute(p,"unix:dev",NOFOLLOW_LINKS)as Number).toLong(),(Files.getAttribute(p,"unix:ino",NOFOLLOW_LINKS)as Number).toLong(),(Files.getAttribute(p,"unix:uid",NOFOLLOW_LINKS)as Number).toInt(),(Files.getAttribute(p,"unix:mode",NOFOLLOW_LINKS)as Number).toInt())}
  override fun capturePublicationParents():FoundationSessionCandidateCompositeStageV1.PublicationParents {val a=identity(root);val d=File(root,"network-legacy-v3");val b=identity(d);return object:FoundationSessionCandidateCompositeStageV1.PublicationParents {
   override fun checkpoint(){a.requireSame(identity(root));b.requireSame(identity(d))}
   override fun syncBoth(){checkpoint();sync(root);checkpoint();sync(d);checkpoint()}
  }}
  override fun promoteStagedExact(b:ByteArray,p:FoundationSessionCandidateCompositeStageV1.PublicationParents){p.checkpoint();val a=path(FoundationSessionCandidateCompositeStageV1.Slot.STAGED);val z=path(FoundationSessionCandidateCompositeStageV1.Slot.ACTIVE);check(a.readBytes().contentEquals(b)&&!z.exists());Files.move(a.toPath(),z.toPath(),ATOMIC_MOVE);p.checkpoint();ModelAndroidKeyStore.fault("stage-promoted")}
 }
 return FoundationSessionCandidateEnrollmentPublicationV1.forNativeTesting(FoundationSessionCandidateEnrollmentPublicationV1.StoreSession(context,store),{v->publicationProviderModel(context,base,v)},side,{sf},{r->object:FoundationSessionCandidateEnrollmentBudgetV1.Inventory {
  override fun available()=100L*1024*1024
  override fun scan()=r.walkTopDown().filter{it.isFile}.map{f->check(!Files.isSymbolicLink(f.toPath()));FoundationSessionCandidateEnrollmentBudgetV1.Entry(f.relativeTo(r).invariantSeparatorsPath,f.length(),hash(f.readBytes()))}.toList()
 }})
}

internal fun publicationProviderModel(context:Context,base:File,validator:FoundationSessionCandidateKeyProviderV1.NativeProofValidator):FoundationSessionCandidateKeyProviderV1 {
 val backend=object:FoundationSessionCandidateKeyProviderV1.KeyBackend {
  fun keys()=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
  override fun aliases()=keys().aliases()
  override fun load(alias:String):FoundationSessionCandidateKeyProviderV1.StoredKey? {val key=keys().getKey(alias,null)as?javax.crypto.SecretKey?:return null;return FoundationSessionCandidateKeyProviderV1.StoredKey(key,FoundationSessionCandidateKeyProviderV1.KeyMetadata(alias,"HmacSHA256",256,1,3,listOf("SHA-256"),false))}
  override fun create(alias:String){check(!keys().containsAlias(alias));keys().setKeyEntry(alias,SecretKeySpec(ByteArray(32).also{java.security.SecureRandom().nextBytes(it)},"HmacSHA256"),null,null);ModelAndroidKeyStore.fault(when{alias.contains(".intent.")->"latch:intent";alias.contains(".bound.")->"latch:bound";alias.contains(".final.")->"latch:final";else->"candidate-key"})}
 }
 val lock=object:FoundationSessionCandidateKeyProviderV1.Locking {override fun<T> locked(work:()->T):T=RandomAccessFile(File(base,"provider-model.lock"),"rw").use{it.channel.lock().use{work()}}}
 return FoundationSessionCandidateKeyProviderV1.forTesting(context.packageName,validator,backend,lock)
}
