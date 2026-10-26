package org.foundation.session

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.security.MessageDigest

/** Inactive exact C staging. No AEAD re-seal, OS latch or Session reducer. Caller
 * holds Boot->Session; publication additionally holds provider BOUND scope. */
internal class FoundationSessionCandidateCompositeStageV1(
  private val files: Files,
  private val inspect: (ByteArray)->FoundationNetworkLegacyComposite.PreparedEnvelope,
  private val admission: NativeAdmission
) {
  enum class Slot(val relative:String) {
    STAGED("candidate-key-composite.enc"), TEMP(".candidate-key-composite.enc.part"), ACTIVE("network-legacy-v3/outer.prepare")
  }
  interface Files {
    fun guard()
    fun read(slot:Slot):ByteArray?
    fun writeTempSynced(raw:ByteArray)
    fun syncSlot(slot:Slot, exactRaw:ByteArray)
    fun syncRoot()
    fun publishTempExact(raw:ByteArray)
    fun ensureActiveDirectory()
    fun capturePublicationParents():PublicationParents
    fun promoteStagedExact(raw:ByteArray,parents:PublicationParents)
  }
  interface PublicationParents {fun checkpoint();fun syncBoth()}
  /** Native metadata only; shared with actual FS fault harness. Not authority. */
  class DirectoryIdentity private constructor(private val dev:Long,private val ino:Long,private val uid:Int,private val mode:Int){
    fun requireSame(other:DirectoryIdentity){check(dev==other.dev&&ino==other.ino&&uid==other.uid&&mode==other.mode){"Publication parent identity changed"}}
    companion object {fun fromNative(dev:Long,ino:Long,uid:Int,mode:Int):DirectoryIdentity {check((mode and 61440)==16384&&(mode and 4095)==448&&uid>=0);return DirectoryIdentity(dev,ino,uid,mode)}}
  }
  interface NativeAdmission {
    /** Must revalidate exact stable source/full floors before first staging.
     * No JS callback/noop. Both methods are readonly and precede writes. */
    fun stableSource(facts:FoundationNetworkLegacyComposite.PreparedEnvelope)
    /** Fresh P/R/BOUND/possession/full source prefix proof under provider lock. */
    fun boundPublication(facts:FoundationNetworkLegacyComposite.PreparedEnvelope)
    /** Actual full-root phase planner; authenticate roles before deduction. */
    fun preflight(facts:FoundationNetworkLegacyComposite.PreparedEnvelope)
  }
  class Blocked:IllegalStateException("E_CANDIDATE_COMPOSITE_BLOCKED")
  private inline fun<T> guarded(work:()->T):T=try{work()}catch(_:Exception){throw Blocked()}
  private fun same(a:ByteArray,b:ByteArray)=MessageDigest.isEqual(a,b)
  /** Raw copies only. Caller must native-authenticate orphan/temp to an exact
   * source request; presence is never INTENT or a new first-window grant. */
  fun pendingRaw():ByteArray?=guarded {
    files.guard();val staged=files.read(Slot.STAGED);val temp=files.read(Slot.TEMP);val active=files.read(Slot.ACTIVE)
    check(listOf(staged,temp,active).count{it!=null}<=1)
    (staged?:temp?:active)?.copyOf()
  }
  fun stage(exactRaw:ByteArray):FoundationNetworkLegacyComposite.PreparedEnvelope=guarded {
    val raw=exactRaw.copyOf();val facts=inspect(raw);files.guard()
    admission.stableSource(facts)
    val staged=files.read(Slot.STAGED);val temp=files.read(Slot.TEMP)
    check(files.read(Slot.ACTIVE)==null&&!(staged!=null&&temp!=null))
    val existing=staged?:temp
    if(existing!=null)check(same(existing,raw))
    admission.preflight(facts)
    if(staged!=null){files.syncSlot(Slot.STAGED,raw);files.syncRoot();return@guarded facts}
    if(temp==null){files.writeTempSynced(raw);check(files.read(Slot.TEMP)?.let{same(it,raw)}==true)}
    // Even a complete existing temp needs the directory durability barrier.
    files.syncSlot(Slot.TEMP,raw);files.syncRoot();files.publishTempExact(raw);files.syncSlot(Slot.STAGED,raw);files.syncRoot()
    check(files.read(Slot.TEMP)==null&&files.read(Slot.STAGED)?.let{same(it,raw)}==true)
    facts
  }
  fun promote(exactRaw:ByteArray):FoundationNetworkLegacyComposite.PreparedEnvelope=guarded {
    val raw=exactRaw.copyOf();val facts=inspect(raw);files.guard()
    admission.boundPublication(facts)
    val staged=files.read(Slot.STAGED);val active=files.read(Slot.ACTIVE)
    check(files.read(Slot.TEMP)==null&&((staged!=null) xor (active!=null)))
    check(same((staged?:active)!!,raw));admission.preflight(facts)
    files.ensureActiveDirectory()
    val parents=files.capturePublicationParents();parents.checkpoint()
    if(active!=null){files.syncSlot(Slot.ACTIVE,raw);parents.checkpoint();parents.syncBoth();parents.checkpoint();return@guarded facts}
    files.syncSlot(Slot.STAGED,raw);parents.checkpoint();parents.syncBoth();parents.checkpoint()
    files.promoteStagedExact(raw,parents);parents.checkpoint();files.syncSlot(Slot.ACTIVE,raw);parents.checkpoint();parents.syncBoth();parents.checkpoint()
    check(files.read(Slot.STAGED)==null&&files.read(Slot.ACTIVE)?.let{same(it,raw)}==true)
    facts
  }
  /** Real Android adapter, SDK compiled separately from host FS fault models.
   * Root is native fixed Sessionroot; callers cannot choose arbitrary paths. */
  internal class AndroidFiles(private val root:File):Files {
    private fun permission(mode:Int,wanted:Int)=(mode and 4095)==wanted
    private fun identity(file:File):DirectoryIdentity{val s=Os.lstat(file.path);check(s.st_uid==Os.getuid());return DirectoryIdentity.fromNative(s.st_dev,s.st_ino,s.st_uid,s.st_mode)}
    private val originalRoot=identity(root)
    private fun directory(file:File){val s=Os.lstat(file.path);check(OsConstants.S_ISDIR(s.st_mode)&&!OsConstants.S_ISLNK(s.st_mode)&&s.st_uid==Os.getuid()&&permission(s.st_mode,448))}
    private fun file(slot:Slot)=File(root,slot.relative)
    override fun guard(){
      check(root.isAbsolute&&root.canonicalFile==root.absoluteFile);var p:File?=root
      while(p!=null){val s=Os.lstat(p.path);check(OsConstants.S_ISDIR(s.st_mode)&&!OsConstants.S_ISLNK(s.st_mode));p=p.parentFile}
      directory(root);originalRoot.requireSame(identity(root))
      val accepted=setOf("candidate-key-intent.enc","candidate-key-binding.enc","candidate-key-composite.enc",".candidate-key-intent.enc.part",".candidate-key-binding.enc.part",".candidate-key-composite.enc.part")
      check(root.list()?.none{(it.startsWith("candidate-key-")||it.startsWith(".candidate-key-"))&&it !in accepted}==true)
      val dir=File(root,"network-legacy-v3");val stat=try{Os.lstat(dir.path)}catch(e:ErrnoException){if(e.errno==OsConstants.ENOENT)null else throw e};if(stat!=null)directory(dir)
    }
    override fun read(slot:Slot):ByteArray?=FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles.read(file(slot),FoundationNetworkLegacyComposite.OUTER_LIMIT)
    override fun writeTempSynced(raw:ByteArray){originalRoot.requireSame(identity(root));check(raw.size in 1..FoundationNetworkLegacyComposite.OUTER_LIMIT);FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles.writeExclusiveSynced(file(Slot.TEMP),raw);originalRoot.requireSame(identity(root))}
    override fun syncSlot(slot:Slot,exactRaw:ByteArray){originalRoot.requireSame(identity(root));FoundationSessionCandidateEnrollmentSidecarsV1.AndroidFiles.syncExisting(file(slot),exactRaw);originalRoot.requireSame(identity(root))}
    override fun syncRoot(){syncExactDirectory(root,originalRoot){originalRoot.requireSame(identity(root))}}
    private fun syncExactDirectory(dir:File,expected:DirectoryIdentity,checkpoint:()->Unit){
      checkpoint()
      val fd=Os.open(dir.path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0)
      try{val stat=Os.fstat(fd);check(stat.st_uid==Os.getuid());expected.requireSame(DirectoryIdentity.fromNative(stat.st_dev,stat.st_ino,stat.st_uid,stat.st_mode));checkpoint();Os.fsync(fd);checkpoint()}finally{Os.close(fd)}
      checkpoint()
    }
    private fun rename(from:Slot,to:Slot,raw:ByteArray){
      guard();check(read(from)?.let{MessageDigest.isEqual(it,raw)}==true&&read(to)==null)
      val source=file(from);val destination=file(to);directory(source.parentFile!!);directory(destination.parentFile!!)
      val sourceParent=identity(source.parentFile!!);val targetParent=identity(destination.parentFile!!)
      fun parents(){originalRoot.requireSame(identity(root));sourceParent.requireSame(identity(source.parentFile!!));targetParent.requireSame(identity(destination.parentFile!!))}
      parents()
      val before=Os.lstat(source.path);check(OsConstants.S_ISREG(before.st_mode)&&before.st_nlink==1L&&before.st_uid==Os.getuid()&&permission(before.st_mode,384)&&before.st_size==raw.size.toLong());check(before.st_dev==Os.lstat(destination.parentFile!!.path).st_dev)
      parents();Os.rename(source.path,destination.path);parents()
      syncExactDirectory(source.parentFile!!,sourceParent,::parents)
      if(source.parentFile!=destination.parentFile)syncExactDirectory(destination.parentFile!!,targetParent,::parents)
      parents()
      val after=Os.lstat(destination.path);check(before.st_dev==after.st_dev&&before.st_ino==after.st_ino)
      check(read(from)==null&&read(to)?.let{MessageDigest.isEqual(it,raw)}==true);parents()
    }
    override fun publishTempExact(raw:ByteArray)=rename(Slot.TEMP,Slot.STAGED,raw)
    override fun ensureActiveDirectory(){
      originalRoot.requireSame(identity(root))
      val dir=File(root,"network-legacy-v3");val stat=try{Os.lstat(dir.path)}catch(e:ErrnoException){if(e.errno==OsConstants.ENOENT)null else throw e}
      if(stat==null){Os.mkdir(dir.path,448);originalRoot.requireSame(identity(root));syncRoot()};directory(dir);originalRoot.requireSame(identity(root))
    }
    private inner class Parents:PublicationParents {
      val owner=this@AndroidFiles
      private val thread=Thread.currentThread()
      private val source=identity(root)
      private val target=identity(File(root,"network-legacy-v3"))
      override fun checkpoint(){check(Thread.currentThread()===thread);originalRoot.requireSame(identity(root));source.requireSame(identity(root));target.requireSame(identity(File(root,"network-legacy-v3")))}
      override fun syncBoth(){syncExactDirectory(root,source,::checkpoint);syncExactDirectory(File(root,"network-legacy-v3"),target,::checkpoint);checkpoint()}
    }
    override fun capturePublicationParents():PublicationParents {guard();return Parents().also{it.checkpoint()}}
    override fun promoteStagedExact(raw:ByteArray,parents:PublicationParents){
      val scope=parents as? Parents?:error("Publication parent scope required");check(scope.owner===this);scope.checkpoint()
      check(read(Slot.STAGED)?.let{MessageDigest.isEqual(it,raw)}==true&&read(Slot.ACTIVE)==null);scope.checkpoint()
      val before=Os.lstat(file(Slot.STAGED).path);check(OsConstants.S_ISREG(before.st_mode)&&before.st_nlink==1L&&before.st_uid==Os.getuid()&&permission(before.st_mode,384)&&before.st_size==raw.size.toLong())
      check(before.st_dev==Os.lstat(file(Slot.ACTIVE).parentFile!!.path).st_dev);scope.checkpoint()
      Os.rename(file(Slot.STAGED).path,file(Slot.ACTIVE).path);scope.checkpoint()
      val after=Os.lstat(file(Slot.ACTIVE).path);check(before.st_dev==after.st_dev&&before.st_ino==after.st_ino)
      check(read(Slot.STAGED)==null&&read(Slot.ACTIVE)?.let{MessageDigest.isEqual(it,raw)}==true);scope.checkpoint();scope.syncBoth();scope.checkpoint()
    }
  }
}
