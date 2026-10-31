package org.foundation.deeplink

import org.foundation.session.SessionTrustedOsBase as FoundationCandidateTrustedOsBaseV1

import android.content.Context
import android.os.StatFs
import android.os.SystemClock
import android.system.Os
import android.system.OsConstants
import android.system.ErrnoException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.nio.channels.OverlappingFileLockException

/** Fixed S2b IO. Does not widen existing-only Files or use its RO callback.
 * All methods operate synchronously inside bootstrap->inbox cooperative locks. */
internal class FoundationDeepLinkInboxBootstrapFilesV1 private constructor(private val backend: Backend) {
  enum class Directory(val leaf: String) { BOOTSTRAP("foundation-deeplink-inbox-bootstrap-v1"), INBOX("foundation-deeplink-inbox-v1") }
  enum class Leaf(val directory: Directory, val leaf: String, val max: Int) {
    BOOT_LOCK(Directory.BOOTSTRAP,"bootstrap.lock",0), BINDING(Directory.BOOTSTRAP,"binding.bin",16384), BINDING_TEMP(Directory.BOOTSTRAP,".binding.part",16384),
    LOCK(Directory.INBOX,"inbox.lock",0), MARKER(Directory.INBOX,"installation.id",36), ACTIVE(Directory.INBOX,"inbox.enc",786432), ACTIVE_TEMP(Directory.INBOX,".inbox-state.part",786432),
    PREPARE(Directory.INBOX,"inbox.prepare.enc",1572864), PREPARE_TEMP(Directory.INBOX,".inbox-prepare.part",1572864)
  }
  data class Node(val dev: Long,val ino: Long,val uid: Int,val gid: Int,val mode: Int,val links: Long,val bytes: Long)
  internal interface Held { fun checkpoint(); fun sync() }
  internal interface Backend {
    val appId: String; val uid: Int; val lockIdentity: String; val inboxLockKey: String
    fun baseCheckpoint()
    fun directory(which: Directory): Node?
    fun createDirectory(which: Directory): Node
    fun names(which: Directory): List<String>
    fun stat(leaf: Leaf): Node?
    fun read(leaf: Leaf): ByteArray?
    fun create(leaf: Leaf, raw: ByteArray): Node
    fun syncFile(leaf: Leaf, node: Node)
    fun syncDirectory(which: Directory)
    fun syncBase()
    fun rename(from: Leaf, to: Leaf, node: Node)
    fun available(): Long
    fun <T> locked(leaf: Leaf, root: Node, work: (Held)->T): T
  }
  class DurableBinding private constructor(private val owner: FoundationDeepLinkInboxBootstrapFilesV1, raw: ByteArray) {
    private val captured = raw.copyOf()
    internal fun checkedBytes(): ByteArray { owner.assertBindingDurable(captured); return captured.copyOf() }
    override fun toString() = "InboxDurableBinding(private)"
    companion object { internal fun verified(owner: FoundationDeepLinkInboxBootstrapFilesV1, raw: ByteArray): DurableBinding { owner.assertBindingDurable(raw); return DurableBinding(owner, raw) } }
  }
  class DurableInitial private constructor(private val owner: FoundationDeepLinkInboxBootstrapFilesV1, raw: ByteArray, private val installation: String, frame: ByteArray) {
    private val captured = raw.copyOf(); private val active = frame.copyOf()
    internal fun checkedBytes(): ByteArray { owner.assertInitialDurable(captured, installation, active); return captured.copyOf() }
    internal fun checkedFor(binding: FoundationDeepLinkInboxBootstrapCodecV1.Binding) {
      owner.need(captured.contentEquals(binding.bytes()) && installation == binding.scope().inboxInstallation && active.contentEquals(binding.activeFrame()))
      owner.assertInitialDurable(captured, installation, active)
    }
    override fun toString() = "InboxDurableInitial(private)"
    companion object { internal fun verified(owner: FoundationDeepLinkInboxBootstrapFilesV1, raw: ByteArray, installation: String, frame: ByteArray): DurableInitial { owner.assertInitialDurable(raw, installation, frame); return DurableInitial(owner,raw,installation,frame) } }
  }
  class JournalUncertain : IllegalStateException("E_INBOX_JOURNAL_OWNER_UNKNOWN")
  private class JournalAcquisition {var heldStarted=false}
  /** Minted only inside a physically acquired bootstrap lock plus the one
   * process owner. Files still acquires and closes its own Inbox lock. */
  class JournalOwner private constructor(private val files:FoundationDeepLinkInboxBootstrapFilesV1,private val process:FoundationDeepLinkInboxProcessOwnerV1.SharedOwner){
    private var active=true
    internal fun checkpointForInbox(expectedKey:String){
      files.need(active && files.inboxHeld==null)
      process.checkpoint(expectedKey);files.owner()
    }
    internal companion object {
      fun <T> acquired(files:FoundationDeepLinkInboxBootstrapFilesV1,work:(JournalOwner)->T):T {
        val acquisition=JournalAcquisition()
        try{return FoundationDeepLinkInboxProcessOwnerV1.withSharedOwner(files.backend.inboxLockKey){process->
          files.need(!files.journalExisting);files.journalExisting=true
          try {files.lockedBody(false,acquisition){val lease=JournalOwner(files,process);try{lease.checkpointForInbox(files.backend.inboxLockKey);work(lease)}finally{lease.active=false}}}
          finally{files.journalExisting=false}
        }}catch(e:Exception){if(acquisition.heldStarted)throw JournalUncertain();throw e}
      }
    }
  }
  internal fun <T> withExistingJournalOwner(work:(JournalOwner)->T):T = JournalOwner.acquired(this,work)
  private var journalExisting=false
  private var ownerThread: Thread? = null
  private var bootHeld: Held? = null
  private var inboxHeld: Held? = null
  private var bootRoot: Node? = null
  private var inboxRoot: Node? = null
  private fun need(ok: Boolean) { if (!ok) throw FoundationDeepLinkInboxBootstrapV1.Blocked() }
  private fun owner() { need(ownerThread === Thread.currentThread() && bootHeld != null); backend.baseCheckpoint(); bootHeld!!.checkpoint(); need(directory(Directory.BOOTSTRAP) == bootRoot); inboxHeld?.checkpoint(); inboxRoot?.let { need(directory(Directory.INBOX) == it) } }
  internal fun checkpointBootstrap() { owner() }
  private fun directory(which: Directory): Node? = backend.directory(which)?.also { need(it.mode and 61440 == 16384 && it.mode and 4095 == 448 && it.uid == backend.uid) }.let { it?.copy(links=0,bytes=0) }
  private fun node(leaf: Leaf, n: Node) {
    need(n.mode and 61440 == 32768 && n.mode and 4095 == 384 && n.uid == backend.uid && n.links == 1L && n.bytes in 0..leaf.max.toLong())
    if (leaf in setOf(Leaf.BINDING,Leaf.BINDING_TEMP,Leaf.ACTIVE,Leaf.ACTIVE_TEMP,Leaf.PREPARE,Leaf.PREPARE_TEMP)) need(n.bytes > 0 || (journalExisting && leaf in setOf(Leaf.ACTIVE_TEMP,Leaf.PREPARE_TEMP)))
    if (leaf == Leaf.MARKER) need(n.bytes == 36L)
  }
  fun inventory(): Map<Leaf,Node> {
    owner(); val out = linkedMapOf<Leaf,Node>()
    for (d in Directory.values()) {
      val root = directory(d) ?: continue
      val names = backend.names(d); need(names.size <= Leaf.values().count { it.directory == d } && names.distinct().size == names.size)
      for (name in names) { val l = Leaf.values().find { it.directory == d && it.leaf == name } ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked(); val n = backend.stat(l) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked(); node(l,n); out[l] = n }
      need(directory(d) == root)
    }
    val boot = out.filterKeys { it.directory == Directory.BOOTSTRAP }.values.sumOf { it.bytes }; val inbox = out.filterKeys { it.directory == Directory.INBOX }.values.sumOf { it.bytes }
    if (boot > 65536 || inbox > 4194304) throw FoundationDeepLinkInboxBootstrapV1.Capacity()
    owner(); return out.toMap()
  }
  fun read(leaf: Leaf): ByteArray? {
    owner(); val before = backend.stat(leaf) ?: return null.also { need(backend.stat(leaf) == null); owner() }; node(leaf,before)
    // Closing a second descriptor to a POSIX fcntl-locked inode can release
    // this process's locks. Held zero-byte lock leaves are metadata-only reads.
    val held = if (leaf == Leaf.BOOT_LOCK) bootHeld else if (leaf == Leaf.LOCK) inboxHeld else null
    val raw = if (leaf == Leaf.BOOT_LOCK || leaf == Leaf.LOCK) { held?.checkpoint(); need(before.bytes == 0L); ByteArray(0) } else backend.read(leaf) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked()
    need(raw.size.toLong() == before.bytes && backend.stat(leaf) == before); owner(); return raw.copyOf()
  }
  fun preflight(incomingBoot: Int, incomingInbox: Int) {
    need(incomingBoot >= 0 && incomingInbox >= 0); val inv = inventory()
    val b = inv.filterKeys { it.directory == Directory.BOOTSTRAP }.values.sumOf { it.bytes }
    val i = inv.filterKeys { it.directory == Directory.INBOX }.values.sumOf { it.bytes }
    if (b + incomingBoot > 65536 || i + incomingInbox > 4194304 || backend.available() < incomingBoot.toLong() + incomingInbox + 65536) throw FoundationDeepLinkInboxBootstrapV1.Capacity()
    owner()
  }
  fun hasInbox(): Boolean { owner(); return directory(Directory.INBOX) != null }
  private fun syncExact(leaf: Leaf, raw: ByteArray, expectedNode: Node? = null) {
    owner(); if (expectedNode != null) need(backend.stat(leaf) == expectedNode); need(read(leaf)?.contentEquals(raw) == true); val n = backend.stat(leaf) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked(); node(leaf,n); if (expectedNode != null) need(n == expectedNode)
    val held = if (leaf == Leaf.BOOT_LOCK) bootHeld else if (leaf == Leaf.LOCK) inboxHeld else null
    if (held != null) held.sync() else backend.syncFile(leaf,n)
    need(backend.stat(leaf) == n && read(leaf)?.contentEquals(raw) == true)
    backend.syncDirectory(leaf.directory); need(backend.stat(leaf) == n && read(leaf)?.contentEquals(raw) == true); owner()
  }
  fun createExact(leaf: Leaf, raw: ByteArray) {
    need(leaf in setOf(Leaf.BINDING_TEMP,Leaf.MARKER,Leaf.ACTIVE_TEMP,Leaf.LOCK)); owner(); need(read(leaf) == null)
    preflight(if (leaf.directory == Directory.BOOTSTRAP) raw.size else 0,if (leaf.directory == Directory.INBOX) raw.size else 0)
    val created=backend.create(leaf,raw.copyOf()); node(leaf,created); need(backend.stat(leaf)==created); syncExact(leaf,raw,created)
  }
  fun publishExact(from: Leaf, to: Leaf, raw: ByteArray) {
    owner(); need(from == Leaf.BINDING_TEMP && to == Leaf.BINDING || from == Leaf.ACTIVE_TEMP && to == Leaf.ACTIVE)
    need(read(to) == null); syncExact(from,raw); val n = backend.stat(from) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked()
    backend.rename(from,to,n); need(read(from) == null && backend.stat(to) == n && read(to)?.contentEquals(raw) == true)
    backend.syncDirectory(to.directory); syncExact(to,raw)
  }
  private fun assertBindingDurable(raw: ByteArray) { owner(); need(read(Leaf.BINDING_TEMP) == null); syncExact(Leaf.BINDING,raw) }
  private fun assertInitialDurable(raw: ByteArray, installation: String, frame: ByteArray) {
    owner(); need(inboxHeld != null && read(Leaf.ACTIVE_TEMP) == null && read(Leaf.PREPARE) == null && read(Leaf.PREPARE_TEMP) == null)
    assertBindingDurable(raw); syncExact(Leaf.MARKER,installation.toByteArray(Charsets.US_ASCII)); syncExact(Leaf.ACTIVE,frame); syncExact(Leaf.LOCK,ByteArray(0)); backend.syncBase(); owner()
  }
  fun durableBinding(raw: ByteArray) = DurableBinding.verified(this,raw)
  fun durableInitial(raw: ByteArray, installation: String, frame: ByteArray) = DurableInitial.verified(this,raw,installation,frame)
  fun <T> withInbox(create: Boolean, work: () -> T): T {
    owner(); need(inboxHeld == null)
    if (directory(Directory.INBOX) == null) { need(create); preflight(0,0); val created=backend.createDirectory(Directory.INBOX).copy(links=0,bytes=0); need(directory(Directory.INBOX)==created); backend.syncBase(); need(directory(Directory.INBOX)==created) }
    inboxRoot = directory(Directory.INBOX) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked()
    try {
      val inv = inventory(); need(inv.keys.none { it.directory == Directory.INBOX && it !in setOf(Leaf.LOCK,Leaf.MARKER,Leaf.ACTIVE,Leaf.ACTIVE_TEMP) })
      if (read(Leaf.LOCK) == null) { need(create && inv.keys.none { it.directory == Directory.INBOX }); createExact(Leaf.LOCK,ByteArray(0)) }
      return backend.locked(Leaf.LOCK,inboxRoot!!) { held -> inboxHeld=held; try { owner(); work() } finally { try { owner() } finally { inboxHeld=null } } }
    } finally { inboxRoot=null }
  }
  fun <T> locked(work: () -> T): T = lockedMode(true,work)
  fun <T> lockedExisting(work: () -> T): T = lockedMode(false,work)
  private fun <T> lockedMode(create: Boolean, work: () -> T): T = FoundationDeepLinkInboxProcessOwnerV1.withOwner(backend.inboxLockKey) {lockedBody(create,work=work)}
  private fun <T> lockedBody(create: Boolean, journal:JournalAcquisition?=null,work: () -> T): T {
    val active = lockThreads.get() ?: mutableSetOf<String>().also { lockThreads.set(it) }; need(active.add(backend.lockIdentity))
    return try {
      backend.baseCheckpoint()
      if (directory(Directory.BOOTSTRAP) == null) { need(create); val created=backend.createDirectory(Directory.BOOTSTRAP).copy(links=0,bytes=0); need(directory(Directory.BOOTSTRAP)==created); backend.syncBase(); need(directory(Directory.BOOTSTRAP)==created) }
      val r = directory(Directory.BOOTSTRAP) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked()
      // Pre-lock inventory can reject unknown objects but cannot authorize keys/root creation.
      val names = backend.names(Directory.BOOTSTRAP); need(names.all { it in setOf("bootstrap.lock","binding.bin",".binding.part") })
      if (backend.stat(Leaf.BOOT_LOCK) == null) { need(create && names.isEmpty()); val created=backend.create(Leaf.BOOT_LOCK,ByteArray(0)); node(Leaf.BOOT_LOCK,created); need(backend.stat(Leaf.BOOT_LOCK)==created); backend.syncDirectory(Directory.BOOTSTRAP); backend.syncBase(); need(backend.stat(Leaf.BOOT_LOCK)==created) }
      val n = backend.stat(Leaf.BOOT_LOCK) ?: throw FoundationDeepLinkInboxBootstrapV1.Blocked(); node(Leaf.BOOT_LOCK,n)
      backend.locked(Leaf.BOOT_LOCK,r) { held ->
        journal?.heldStarted=true
        ownerThread=Thread.currentThread(); bootHeld=held; bootRoot=r
        try { owner(); inventory(); syncExact(Leaf.BOOT_LOCK,ByteArray(0)); backend.syncBase(); owner(); work() } finally { try { owner() } finally { ownerThread=null; bootHeld=null; bootRoot=null } }
      }
    } finally { active.remove(backend.lockIdentity); if (active.isEmpty()) lockThreads.remove() }
  }
  companion object {
    private val lockThreads = ThreadLocal<MutableSet<String>>()
    fun forNativeContext(context: Context) = FoundationDeepLinkInboxBootstrapFilesV1(AndroidBackend(context.applicationContext))
    internal fun forNativeTesting(backend: Backend) = FoundationDeepLinkInboxBootstrapFilesV1(backend)
  }
  private class AndroidBackend(context: Context): Backend {
    override val appId = context.packageName
    override val uid get() = Os.getuid()
    private val trusted = FoundationCandidateTrustedOsBaseV1(context)
    private val base = trusted.path
    private val identity = trusted.capture()
    override val lockIdentity = appId + ":" + File(base,Directory.BOOTSTRAP.leaf).path
    override val inboxLockKey = appId + ":" + File(base,Directory.INBOX.leaf).path
    private fun dir(d: Directory) = File(base,d.leaf)
    private fun file(l: Leaf) = File(dir(l.directory),l.leaf)
    private fun node(s: android.system.StructStat) = Node(s.st_dev,s.st_ino,s.st_uid,s.st_gid,s.st_mode,s.st_nlink,s.st_size)
    private fun optional(f: File): Node? = try { node(Os.lstat(f.path)) } catch (e: ErrnoException) { if (e.errno == OsConstants.ENOENT) null else throw e }
    override fun baseCheckpoint() = trusted.check(identity)
    override fun directory(which: Directory): Node? { baseCheckpoint(); val d=dir(which);val n=optional(d) ?: return null.also { baseCheckpoint() };check(d.canonicalFile == d.absoluteFile);baseCheckpoint();return n }
    override fun createDirectory(which: Directory): Node { baseCheckpoint();check(directory(which)==null);Os.mkdir(dir(which).path,448);val created=directory(which) ?: error("missing");baseCheckpoint();check(directory(which)==created);return created }
    override fun names(which: Directory) = dir(which).list()?.toList() ?: error("unavailable")
    override fun stat(leaf: Leaf) = optional(file(leaf))
    private fun <T> fd(leaf: Leaf, flags: Int, work: (java.io.FileDescriptor)->T): T { val f=Os.open(file(leaf).path,flags or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,384);try{return work(f)}finally{Os.close(f)} }
    override fun read(leaf: Leaf): ByteArray? {
      val n=stat(leaf) ?: return null
      return fd(leaf,OsConstants.O_RDONLY) { f -> check(node(Os.fstat(f))==n)
        // Android FileInputStream(fd) is NON-OWNING; explicit outer fd finally owns close.
        FileInputStream(f).use { input -> val out=java.io.ByteArrayOutputStream();val b=ByteArray(8192);while(true){val k=input.read(b);if(k<0)break;check(out.size().toLong()+k<=leaf.max);out.write(b,0,k)};check(node(Os.fstat(f))==n&&stat(leaf)==n);out.toByteArray() }
      }
    }
    override fun create(leaf: Leaf, raw: ByteArray): Node { check(stat(leaf)==null);return fd(leaf,OsConstants.O_WRONLY or OsConstants.O_CREAT or OsConstants.O_EXCL) { f -> val initial=node(Os.fstat(f));check(initial.bytes==0L&&initial.mode and 4095==384&&initial.links==1L&&initial.uid==uid)
      var at=0;while(at<raw.size){val n=try{Os.write(f,raw,at,raw.size-at)}catch(e:ErrnoException){if(e.errno==OsConstants.EINTR)continue else throw e};check(n>0);at+=n};Os.fsync(f);val end=node(Os.fstat(f));check(end.copy(bytes=initial.bytes)==initial&&end.bytes==raw.size.toLong()&&stat(leaf)==end);end
    } }
    override fun syncFile(leaf: Leaf,node: Node) { fd(leaf,OsConstants.O_RDONLY) { f -> check(this.node(Os.fstat(f))==node&&stat(leaf)==node);Os.fsync(f);check(this.node(Os.fstat(f))==node&&stat(leaf)==node) } }
    override fun syncDirectory(which: Directory) { val n=directory(which) ?: error("missing");val f=Os.open(dir(which).path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0);try{check(node(Os.fstat(f))==n);Os.fsync(f);check(node(Os.fstat(f))==n&&directory(which)==n)}finally{Os.close(f)} }
    override fun syncBase() { baseCheckpoint();val f=Os.open(base.path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0);try{val n=node(Os.fstat(f));check(n.dev==identity.dev&&n.ino==identity.ino&&n.uid==identity.uid&&n.gid==identity.gid&&n.mode==identity.mode);Os.fsync(f);check(node(Os.fstat(f))==n);baseCheckpoint()}finally{Os.close(f)} }
    override fun rename(from: Leaf,to: Leaf,node: Node) { check(from.directory==to.directory&&stat(from)==node&&stat(to)==null);Os.rename(file(from).path,file(to).path);check(stat(from)==null&&stat(to)==node) }
    override fun available() = StatFs(base.path).availableBytes
    override fun <T> locked(leaf: Leaf,root: Node,work: (Held)->T): T = fd(leaf,OsConstants.O_RDWR) { f ->
      val before=stat(leaf) ?: error("missing");check(node(Os.fstat(f))==before&&directory(leaf.directory)?.copy(links=0,bytes=0)==root)
      FileOutputStream(f).use { stream -> var lock: java.nio.channels.FileLock?=null;val start=SystemClock.elapsedRealtime()
        while(lock==null){lock=try{stream.channel.tryLock()}catch(_:OverlappingFileLockException){null};if(lock==null){val now=SystemClock.elapsedRealtime();check(now>=start&&now-start<3000);try{Thread.sleep(10)}catch(e:InterruptedException){Thread.currentThread().interrupt();throw e}}}
        lock.use { val held=object:Held { override fun checkpoint(){baseCheckpoint();check(directory(leaf.directory)?.copy(links=0,bytes=0)==root&&stat(leaf)==before&&node(Os.fstat(f))==before)}; override fun sync(){checkpoint();Os.fsync(f);checkpoint()} };held.checkpoint();try{work(held)}finally{held.checkpoint()} }
      }
    }
  }
}
