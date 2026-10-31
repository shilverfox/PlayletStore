package org.foundation.deeplink

import org.foundation.session.SessionTrustedOsBase as FoundationCandidateTrustedOsBaseV1

import org.foundation.storage.*

import android.content.Context
import android.os.StatFs
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException

/** Existing-only fixed-leaf IO, not ingress/crypto/Session/WAL authority.
 * Default Android backend is real; injected host backend is only a test model.
 * Parent/fd pre/post checks detect changes, not noncooperating same-UID ABA CAS. */
internal class FoundationDeepLinkInboxFilesV1 private constructor(
  private val scope: FoundationDeepLinkInboxCodecV1.Scope, private val backend: Backend,
  private val recoverTemporaryLeaves: Boolean = false
) {
  companion object {
    const val DIRECTORY = "foundation-deeplink-inbox-v1"
    const val ACTIVE_LIMIT = 786432
    const val PREPARE_LIMIT = 1572864
    const val ROOT_LIMIT = 4194304L
    const val HEADROOM = 65536L
    private val threads = ThreadLocal<MutableSet<String>>()
    fun forExistingNativeContext(context: Context, expected: FoundationDeepLinkInboxCodecV1.Scope): FoundationDeepLinkInboxFilesV1 = native(context, expected, false)
    internal fun forJournalNativeContext(context: Context, expected: FoundationDeepLinkInboxCodecV1.Scope): FoundationDeepLinkInboxFilesV1 = native(context, expected, true)
    private fun native(context: Context, expected: FoundationDeepLinkInboxCodecV1.Scope, recovery: Boolean): FoundationDeepLinkInboxFilesV1 {
      // Validate native scope before touching the Context OS base; normalize
      // constructor/Context IO failures too, without exposing private paths.
      try {
        FoundationDeepLinkInboxCodecV1.app(expected.appId)
        FoundationDeepLinkInboxCodecV1.uuid(expected.inboxInstallation)
        if (expected.platform != "android" || expected.appId != context.packageName) throw InvalidInput()
      } catch (_: Exception) { throw InvalidInput() }
      return try { FoundationDeepLinkInboxFilesV1(expected, AndroidBackend(context.applicationContext, recovery), recovery) }
        catch (e: InvalidInput) { throw e } catch (_: Exception) { throw Blocked() }
    }
    internal fun forNativeTesting(expected: FoundationDeepLinkInboxCodecV1.Scope, backend: Backend) =
      FoundationDeepLinkInboxFilesV1(expected, backend)
    internal fun forJournalNativeTesting(expected: FoundationDeepLinkInboxCodecV1.Scope, backend: Backend) =
      FoundationDeepLinkInboxFilesV1(expected, backend, true)
  }
  class Blocked : IllegalStateException("E_INBOX_STORAGE_BLOCKED")
  class Capacity : IllegalStateException("E_INBOX_CAPACITY")
  class InvalidInput : IllegalArgumentException("E_INVALID_REQUEST")
  enum class Slot(val leaf: String, val limit: Int) {
    LOCK("inbox.lock", 0), INSTALLATION("installation.id", 36),
    ACTIVE("inbox.enc", ACTIVE_LIMIT), PREPARE("inbox.prepare.enc", PREPARE_LIMIT),
    ACTIVE_TEMP(".inbox-state.part", ACTIVE_LIMIT), PREPARE_TEMP(".inbox-prepare.part", PREPARE_LIMIT)
  }
  enum class DataSlot(internal val slot: Slot) { ACTIVE(Slot.ACTIVE), PREPARE(Slot.PREPARE), ACTIVE_TEMP(Slot.ACTIVE_TEMP), PREPARE_TEMP(Slot.PREPARE_TEMP) }
  enum class Temp(internal val temporary: Slot, internal val formal: Slot) { ACTIVE(Slot.ACTIVE_TEMP, Slot.ACTIVE), PREPARE(Slot.PREPARE_TEMP, Slot.PREPARE) }
  enum class Removable(internal val slot: Slot) { PREPARE(Slot.PREPARE), ACTIVE_TEMP(Slot.ACTIVE_TEMP), PREPARE_TEMP(Slot.PREPARE_TEMP) }
  enum class Access { READ_ONLY, READ_WRITE }
  enum class State { ABSENT, INCOMPLETE, EXISTING }
  data class Identity(val dev: Long, val ino: Long, val uid: Int, val gid: Int, val mode: Int)
  data class Node(val identity: Identity, val nlink: Long, val bytes: Long)
  data class Root(val base: Identity, val directory: Identity)
  data class Entry(val slot: Slot, val node: Node)
  class Inventory internal constructor(entries: List<Entry>, val bytes: Long) {
    private val captured = entries.toList()
    fun entries(): List<Entry> = captured.toList()
    internal fun node(slot: Slot) = captured.find { it.slot == slot }?.node
    override fun toString() = "Inventory(count=${captured.size};bytes=$bytes)"
  }
  data class ExistingObservation(val state: State, val access: Access?, val count: Int)
  class ByteObservation internal constructor(raw: ByteArray, internal val node: Node) {
    private val captured = raw.copyOf()
    fun bytes(): ByteArray = captured.copyOf()
    override fun toString() = "ByteObservation(private)"
  }
  data class CapacityPlan(val observedBytes: Long, val incomingBytes: Int, val peakBytes: Long)
  internal interface HeldLock { fun checkpoint() }
  /** Every path operation belongs to the same native fixed root. No JS backend. */
  internal interface Backend {
    val appId: String
    val uid: Int
    val lockKey: String
    fun root(): Root?
    fun names(): List<String>
    fun stat(slot: Slot): Node?
    fun read(slot: Slot): ByteArray?
    fun available(): Long
    fun <T> locked(root: Root, work: (HeldLock) -> T): T
    fun createTemp(slot: Slot, raw: ByteArray): Node
    fun rename(from: Slot, to: Slot, expectedSource: Node, expectedTarget: Node?)
    fun syncFile(slot: Slot, expectedNode: Node)
    fun syncDirectory()
    fun remove(slot: Slot, expectedNode: Node)
  }
  init {
    try {
      FoundationDeepLinkInboxCodecV1.app(scope.appId)
      FoundationDeepLinkInboxCodecV1.uuid(scope.inboxInstallation)
      check(scope.platform == "android" && scope.appId == backend.appId)
    } catch (_: Exception) { throw InvalidInput() }
  }
  private fun requireIO(ok: Boolean) { if (!ok) throw Blocked() }
  private fun directory(i: Identity) = (i.mode and 61440) == 16384 && (i.mode and 4095) == 448 && i.uid == backend.uid
  private fun node(slot: Slot, n: Node) {
    requireIO((n.identity.mode and 61440) == 32768 && (n.identity.mode and 4095) == 384 && n.identity.uid == backend.uid && n.nlink == 1L)
    requireIO(when (slot) { Slot.LOCK -> n.bytes == 0L; Slot.INSTALLATION -> n.bytes == 36L; else -> n.bytes in (if (recoverTemporaryLeaves && slot in setOf(Slot.ACTIVE_TEMP, Slot.PREPARE_TEMP)) 0L else 1L)..slot.limit.toLong() })
  }
  private fun root(): Root? = backend.root()?.also { requireIO(directory(it.directory)) }
  private fun sameRoot(expected: Root) { requireIO(root() == expected) }
  private inline fun <T> guarded(work: () -> T): T = try { work() }
    catch (e: Capacity) { throw e } catch (e: InvalidInput) { throw e } catch (e: Blocked) { throw e }
    catch (_: Exception) { throw Blocked() }
  private fun inventory(expected: Root): Inventory {
    sameRoot(expected)
    val names = backend.names(); requireIO(names.size <= Slot.values().size && names.distinct().size == names.size)
    val slots = names.map { name -> Slot.values().find { it.leaf == name } ?: throw Blocked() }
    var total = 0L
    val entries = slots.map { slot ->
      val n = backend.stat(slot) ?: throw Blocked(); node(slot, n)
      if (n.bytes > ROOT_LIMIT || total > ROOT_LIMIT - n.bytes) throw Capacity()
      total += n.bytes; Entry(slot, n)
    }
    sameRoot(expected)
    return Inventory(entries, total)
  }
  private fun read(expected: Root, slot: Slot): ByteObservation? {
    sameRoot(expected)
    val before = backend.stat(slot)
    if (before == null) { requireIO(backend.stat(slot) == null); sameRoot(expected); return null }
    node(slot, before)
    val raw = backend.read(slot) ?: throw Blocked()
    requireIO(raw.size.toLong() == before.bytes)
    val after = backend.stat(slot) ?: throw Blocked(); node(slot, after)
    requireIO(before == after); sameRoot(expected)
    return ByteObservation(raw, after)
  }
  private fun material(expected: Root, found: Inventory): Access? {
    if (found.node(Slot.LOCK) == null || found.node(Slot.INSTALLATION) == null) return null
    val marker = read(expected, Slot.INSTALLATION) ?: throw Blocked()
    requireIO(marker.bytes().contentEquals(scope.inboxInstallation.toByteArray(Charsets.US_ASCII)))
    return when { found.node(Slot.ACTIVE) != null -> Access.READ_WRITE; found.node(Slot.PREPARE) != null -> Access.READ_ONLY; else -> null }
  }
  fun inspectExisting(): ExistingObservation = guarded {
    val r = root() ?: return@guarded ExistingObservation(State.ABSENT, null, 0)
    val inv = inventory(r); val access = material(r, inv)
    ExistingObservation(if (access == null) State.INCOMPLETE else State.EXISTING, access, inv.entries().size)
  }
  fun <T> withExistingLease(work: (ExistingLease) -> T): T = withLease(null,work)
  internal fun <T> withBorrowedJournalLease(owner:FoundationDeepLinkInboxBootstrapFilesV1.JournalOwner,work:(ExistingLease)->T):T = withLease(owner,work)
  private fun <T> withLease(borrowed:FoundationDeepLinkInboxBootstrapFilesV1.JournalOwner?,work:(ExistingLease)->T):T = guarded {
    val active = threads.get() ?: mutableSetOf<String>().also { threads.set(it) }
    requireIO(active.add(backend.lockKey))
    try {
      val ownedWork = {
      borrowed?.checkpointForInbox(backend.lockKey)
      val r = root() ?: throw Blocked()
      // Preliminary inventory never grants a lease. Re-read everything locked.
      requireIO(material(r, inventory(r)) != null)
      backend.locked(r) { lock ->
        lock.checkpoint(); sameRoot(r)
        val access = material(r, inventory(r)) ?: throw Blocked()
        val lease = Lease(r, lock, access,borrowed)
        try { work(lease) } finally {
          try { lease.checkpoint() } finally { lease.invalidate() }
        }
      }
      }
      if(borrowed==null)FoundationDeepLinkInboxProcessOwnerV1.withOwner(backend.lockKey,ownedWork)else ownedWork()
    } finally {
      active.remove(backend.lockKey)
      if (active.isEmpty()) threads.remove()
    }
  }
  interface ExistingLease {
    val access: Access
    fun checkpoint()
    fun installationObserved(): String
    fun inventory(): Inventory
    fun read(slot: DataSlot): ByteObservation?
    fun preflightTemp(kind: Temp, incomingBytes: Int): CapacityPlan
    fun preflightJournal(prepareBytes: Int, candidateBytes: Int): CapacityPlan
    fun preflightJournalAfterUnpreparedDiscard(scratch: ByteObservation, prepareBytes: Int, candidateBytes: Int): CapacityPlan
    fun writeExclusiveTemp(kind: Temp, raw: ByteArray): ByteObservation
    fun publishExact(kind: Temp, expectedTemp: ByteArray, expectedOld: ByteArray?): ByteObservation
    fun syncExact(slot: DataSlot, expectedBytes: ByteArray): ByteObservation
    fun removeExact(slot: Removable, expectedBytes: ByteArray)
    fun removeExactScratch(original: ByteObservation)
    fun syncParent()
  }
  private inner class Lease(private val expected: Root, private val lock: HeldLock, override val access: Access,private val borrowed:FoundationDeepLinkInboxBootstrapFilesV1.JournalOwner?) : ExistingLease {
    private val thread = Thread.currentThread()
    private var active = true
    internal fun invalidate() { active = false }
    private fun owner() { requireIO(active && Thread.currentThread() === thread);borrowed?.checkpointForInbox(backend.lockKey) }
    private fun writable() { owner(); requireIO(access == Access.READ_WRITE) }
    override fun checkpoint() = guarded { owner(); sameRoot(expected); lock.checkpoint(); requireIO(material(expected, inventory(expected)) == access); sameRoot(expected) }
    override fun installationObserved(): String = guarded { checkpoint(); val inv = inventory(expected); requireIO(material(expected, inv) != null); checkpoint(); scope.inboxInstallation }
    override fun inventory(): Inventory = guarded { checkpoint(); inventory(expected).also { checkpoint() } }
    override fun read(slot: DataSlot): ByteObservation? = guarded { checkpoint(); read(expected, slot.slot).also { checkpoint() } }
    private fun expect(slot: Slot, bytes: ByteArray?): ByteObservation? {
      val actual = read(expected, slot)
      requireIO(if (bytes == null) actual == null else actual != null && actual.bytes().contentEquals(bytes))
      return actual
    }
    private fun preflight(kind: Temp, incoming: Int): CapacityPlan {
      writable()
      if (incoming !in 1..kind.temporary.limit) throw InvalidInput()
      checkpoint(); val inv = inventory(expected)
      requireIO(inv.node(kind.temporary) == null)
      if (inv.bytes > ROOT_LIMIT - incoming) throw Capacity()
      val available = backend.available()
      if (available < incoming.toLong() + HEADROOM) throw Capacity()
      checkpoint()
      return CapacityPlan(inv.bytes, incoming, inv.bytes + incoming)
    }
    override fun preflightTemp(kind: Temp, incomingBytes: Int): CapacityPlan = guarded { preflight(kind, incomingBytes) }
    override fun preflightJournal(prepareBytes: Int, candidateBytes: Int): CapacityPlan = guarded {
      writable(); requireIO(recoverTemporaryLeaves)
      if (prepareBytes !in 1..PREPARE_LIMIT || candidateBytes !in 1..ACTIVE_LIMIT) throw InvalidInput()
      checkpoint(); val inv = inventory(expected)
      requireIO(inv.node(Slot.PREPARE) == null && inv.node(Slot.PREPARE_TEMP) == null && inv.node(Slot.ACTIVE_TEMP) == null)
      val incoming = prepareBytes.toLong() + candidateBytes
      if (inv.bytes > ROOT_LIMIT - incoming || backend.available() < incoming + HEADROOM) throw Capacity()
      checkpoint(); CapacityPlan(inv.bytes, incoming.toInt(), inv.bytes + incoming)
    }
    override fun preflightJournalAfterUnpreparedDiscard(scratch: ByteObservation, prepareBytes: Int, candidateBytes: Int): CapacityPlan = guarded {
      writable(); requireIO(recoverTemporaryLeaves)
      if (prepareBytes !in 1..PREPARE_LIMIT || candidateBytes !in 1..ACTIVE_LIMIT) throw InvalidInput()
      checkpoint(); bound(Slot.PREPARE_TEMP, scratch); val inv = inventory(expected)
      requireIO(inv.node(Slot.PREPARE) == null && inv.node(Slot.ACTIVE_TEMP) == null && inv.node(Slot.PREPARE_TEMP) == scratch.node)
      // Include the still-present scratch. No credit for a future unlink.
      val incoming = prepareBytes.toLong() + candidateBytes
      if (inv.bytes > ROOT_LIMIT - incoming || backend.available() < incoming + HEADROOM) throw Capacity()
      bound(Slot.PREPARE_TEMP, scratch); checkpoint()
      CapacityPlan(inv.bytes, incoming.toInt(), inv.bytes + incoming)
    }
    // Bind every guard to the operation's first fresh observation, not a later
    // same-byte replacement. This is detection across guards, not syscall CAS.
    private fun bound(slot: Slot, observation: ByteObservation?): ByteObservation? {
      val actual = expect(slot, observation?.bytes())
      requireIO(actual?.node == observation?.node)
      return actual
    }
    override fun writeExclusiveTemp(kind: Temp, raw: ByteArray): ByteObservation = guarded {
      preflight(kind, raw.size); val bytes = raw.copyOf()
      checkpoint(); val createdNode = backend.createTemp(kind.temporary, bytes); checkpoint()
      val created = expect(kind.temporary, bytes) ?: throw Blocked()
      requireIO(created.node == createdNode)
      bound(kind.temporary, created); backend.syncDirectory(); checkpoint()
      bound(kind.temporary, created) ?: throw Blocked()
    }
    override fun publishExact(kind: Temp, expectedTemp: ByteArray, expectedOld: ByteArray?): ByteObservation = guarded {
      writable(); if (expectedTemp.size !in 1..kind.temporary.limit || (expectedOld != null && expectedOld.size !in 1..kind.formal.limit)) throw InvalidInput()
      val bytes = expectedTemp.copyOf(); val old = expectedOld?.copyOf()
      checkpoint(); inventory(expected)
      val source = read(expected, kind.temporary)
      if (source == null) {
        // Physical formal-byte replay, not proof of a prior WAL transaction.
        val formal = expect(kind.formal, bytes) ?: throw Blocked()
        bound(kind.temporary, null); bound(kind.formal, formal)
        backend.syncFile(kind.formal, formal.node); checkpoint()
        bound(kind.temporary, null); bound(kind.formal, formal)
        backend.syncDirectory(); checkpoint()
        bound(kind.temporary, null)
        return@guarded bound(kind.formal, formal) ?: throw Blocked()
      }
      requireIO(source.bytes().contentEquals(bytes))
      val target = expect(kind.formal, old)
      // Explicitly make the exact original temp and its name durable before rename.
      bound(kind.temporary, source); bound(kind.formal, target)
      backend.syncFile(kind.temporary, source.node); checkpoint()
      bound(kind.temporary, source); bound(kind.formal, target)
      backend.syncDirectory(); checkpoint()
      bound(kind.temporary, source); bound(kind.formal, target)
      backend.rename(kind.temporary, kind.formal, source.node, target?.node); checkpoint()
      bound(kind.temporary, null); bound(kind.formal, source)
      backend.syncFile(kind.formal, source.node); checkpoint()
      bound(kind.temporary, null); bound(kind.formal, source)
      backend.syncDirectory(); checkpoint()
      bound(kind.temporary, null)
      bound(kind.formal, source) ?: throw Blocked()
    }
    override fun syncExact(slot: DataSlot, expectedBytes: ByteArray): ByteObservation = guarded {
      writable(); if (expectedBytes.size !in 1..slot.slot.limit) throw InvalidInput()
      val bytes = expectedBytes.copyOf(); checkpoint()
      val original = expect(slot.slot, bytes) ?: throw Blocked()
      bound(slot.slot, original); backend.syncFile(slot.slot, original.node); checkpoint()
      bound(slot.slot, original); backend.syncDirectory(); checkpoint()
      bound(slot.slot, original) ?: throw Blocked()
    }
    override fun removeExact(slot: Removable, expectedBytes: ByteArray) = guarded {
      writable(); val minimum = if (recoverTemporaryLeaves && slot != Removable.PREPARE) 0 else 1
      if (expectedBytes.size !in minimum..slot.slot.limit) throw InvalidInput()
      val bytes = expectedBytes.copyOf(); checkpoint(); inventory(expected)
      val original = read(expected, slot.slot)
      requireIO(original == null || original.bytes().contentEquals(bytes))
      if (original != null) {
        bound(slot.slot, original); backend.remove(slot.slot, original.node); checkpoint()
        bound(slot.slot, null)
      }
      // An absent retry still crosses the parent durability gate.
      bound(slot.slot, null); backend.syncDirectory(); checkpoint(); bound(slot.slot, null); Unit
    }
    override fun removeExactScratch(original: ByteObservation) = guarded {
      writable(); requireIO(recoverTemporaryLeaves)
      checkpoint(); inventory(expected); bound(Slot.PREPARE_TEMP, original)
      backend.remove(Slot.PREPARE_TEMP, original.node); checkpoint()
      bound(Slot.PREPARE_TEMP, null); backend.syncDirectory(); checkpoint()
      bound(Slot.PREPARE_TEMP, null); Unit
    }
    override fun syncParent() = guarded { writable(); checkpoint(); backend.syncDirectory(); checkpoint() }
  }

  private class AndroidBackend(context: Context, private val recoverTemporaryLeaves: Boolean = false) : Backend {
    override val appId = context.packageName
    override val uid get() = Os.getuid()
    private val trusted = FoundationCandidateTrustedOsBaseV1(context)
    private val base = trusted.path
    private val directory = File(base, DIRECTORY)
    override val lockKey = appId + ":" + directory.path
    private fun identity(s: android.system.StructStat) = Identity(s.st_dev, s.st_ino, s.st_uid, s.st_gid, s.st_mode)
    private fun node(s: android.system.StructStat) = Node(identity(s), s.st_nlink, s.st_size)
    private fun file(slot: Slot) = File(directory, slot.leaf)
    private fun optional(file: File): android.system.StructStat? = try { Os.lstat(file.path) } catch (e: ErrnoException) { if (e.errno == OsConstants.ENOENT) null else throw e }
    override fun root(): Root? {
      val b = trusted.capture()
      val d = optional(directory) ?: return null.also { trusted.check(b) }
      check(OsConstants.S_ISDIR(d.st_mode) && d.st_uid == uid && d.st_mode and 4095 == 448 && directory.canonicalFile == directory.absoluteFile)
      trusted.check(b)
      return Root(Identity(b.dev,b.ino,b.uid,b.gid,b.mode),identity(d))
    }
    private fun unchanged(expected: Root) { check(root() == expected) }
    override fun names(): List<String> = directory.list()?.toList() ?: error("directory unavailable")
    override fun stat(slot: Slot): Node? = optional(file(slot))?.let(::node)
    private fun regular(n: Node, slot: Slot) {
      check((n.identity.mode and 61440)==32768 && (n.identity.mode and 4095)==384 && n.identity.uid==uid && n.nlink==1L)
      check(if(slot==Slot.LOCK)n.bytes==0L else if(slot==Slot.INSTALLATION)n.bytes==36L else n.bytes in (if(recoverTemporaryLeaves&&slot in setOf(Slot.ACTIVE_TEMP,Slot.PREPARE_TEMP))0L else 1L)..slot.limit.toLong())
    }
    override fun read(slot: Slot): ByteArray? {
      val r = root() ?: error("root missing"); val before = stat(slot) ?: return null.also { unchanged(r) }; regular(before,slot)
      val bytes = FoundationCommitAndroidFiles.openRegularRead(file(slot)).use { input ->
        val opened=node(Os.fstat(input.fd));regular(opened,slot);check(opened==before);unchanged(r)
        val out=java.io.ByteArrayOutputStream();val buffer=ByteArray(8192)
        while(true){val n=input.read(buffer);if(n<0)break;check(out.size().toLong()+n<=slot.limit);out.write(buffer,0,n)}
        val end=node(Os.fstat(input.fd));regular(end,slot);check(end==before && end.bytes==out.size().toLong());out.toByteArray()
      }
      check(stat(slot)==before);unchanged(r);return bytes
    }
    override fun available(): Long = StatFs(directory.path).availableBytes
    override fun <T> locked(root: Root, work: (HeldLock) -> T): T {
      unchanged(root); val before=stat(Slot.LOCK)?:error("lock missing");regular(before,Slot.LOCK)
      val fd=Os.open(file(Slot.LOCK).path,OsConstants.O_RDWR or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0)
      try {
        check(node(Os.fstat(fd))==before)
        // Android public streams(fd) are non-owning; finally owns Os.close once.
        return FileOutputStream(fd).use { stream ->
          var held:FileLock?=null;val started=SystemClock.elapsedRealtime()
          while(held==null){held=try{stream.channel.tryLock()}catch(_:OverlappingFileLockException){null};if(held==null){val now=SystemClock.elapsedRealtime();check(now>=started && now-started<3000);try{Thread.sleep(10)}catch(e:InterruptedException){Thread.currentThread().interrupt();throw e}}}
          held.use {
            val lock=object:HeldLock {override fun checkpoint(){unchanged(root);val path=stat(Slot.LOCK)?:error("lock missing");regular(path,Slot.LOCK);check(path==before && node(Os.fstat(fd))==before)}}
            lock.checkpoint();try{work(lock)}finally{lock.checkpoint()}
          }
        }
      } finally { Os.close(fd) }
    }
    override fun createTemp(slot: Slot, raw: ByteArray): Node {
      check(slot in setOf(Slot.ACTIVE_TEMP,Slot.PREPARE_TEMP) && raw.size in 1..slot.limit)
      val r=root()?:error("root missing");check(stat(slot)==null)
      val fd=Os.open(file(slot).path,OsConstants.O_WRONLY or OsConstants.O_CREAT or OsConstants.O_EXCL or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,384)
      try {
        val before=node(Os.fstat(fd));check((before.identity.mode and 61440)==32768 && (before.identity.mode and 4095)==384 && before.identity.uid==uid && before.nlink==1L && before.bytes==0L)
        unchanged(r);var offset=0
        while(offset<raw.size){val n=try{Os.write(fd,raw,offset,raw.size-offset)}catch(e:ErrnoException){if(e.errno==OsConstants.EINTR)continue else throw e};check(n>0);offset+=n}
        Os.fsync(fd);val after=node(Os.fstat(fd));regular(after,slot);check(after.identity==before.identity && after.bytes==raw.size.toLong() && stat(slot)==after);unchanged(r)
        return after
      } finally { Os.close(fd) }
    }
    override fun rename(from: Slot, to: Slot, expectedSource: Node, expectedTarget: Node?) {
      check((from==Slot.ACTIVE_TEMP&&to==Slot.ACTIVE)||(from==Slot.PREPARE_TEMP&&to==Slot.PREPARE))
      val r=root()?:error("root missing");regular(expectedSource,from);expectedTarget?.let{regular(it,to)}
      check(stat(from)==expectedSource && stat(to)==expectedTarget);unchanged(r)
      check(stat(from)==expectedSource && stat(to)==expectedTarget)
      Os.rename(file(from).path,file(to).path);unchanged(r);check(stat(from)==null&&stat(to)==expectedSource)
    }
    override fun syncFile(slot: Slot, expectedNode: Node) {
      check(slot!=Slot.LOCK&&slot!=Slot.INSTALLATION)
      val r=root()?:error("root missing");val before=expectedNode;regular(before,slot);check(stat(slot)==before)
      val fd=Os.open(file(slot).path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0)
      try{check(node(Os.fstat(fd))==before);unchanged(r);Os.fsync(fd);check(node(Os.fstat(fd))==before&&stat(slot)==before);unchanged(r)}finally{Os.close(fd)}
    }
    override fun syncDirectory() {
      val r=root()?:error("root missing")
      val fd=Os.open(directory.path,OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,0)
      try{check(identity(Os.fstat(fd))==r.directory);unchanged(r);Os.fsync(fd);unchanged(r);check(identity(Os.fstat(fd))==r.directory)}finally{Os.close(fd)}
    }
    override fun remove(slot: Slot, expectedNode: Node) {
      check(slot in setOf(Slot.PREPARE,Slot.ACTIVE_TEMP,Slot.PREPARE_TEMP))
      val r=root()?:error("root missing");regular(expectedNode,slot);check(stat(slot)==expectedNode);unchanged(r)
      check(stat(slot)==expectedNode);Os.remove(file(slot).path);unchanged(r);check(stat(slot)==null)
    }
  }
}
