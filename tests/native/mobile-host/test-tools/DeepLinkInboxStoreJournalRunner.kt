package org.foundation.deeplink

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import java.nio.channels.FileChannel
import java.nio.channels.OverlappingFileLockException
import java.nio.ByteBuffer
import java.util.Collections
import javax.crypto.spec.SecretKeySpec
import java.security.SecureRandom
import org.json.JSONObject
import org.json.JSONArray

private typealias BF = FoundationDeepLinkInboxBootstrapFilesV1
private typealias BK = FoundationDeepLinkInboxBootstrapKeysV1
private typealias B = FoundationDeepLinkInboxBootstrapV1
private val app = "com.foundation.synthetic.bootstrap"
private val nofollow = arrayOf(LinkOption.NOFOLLOW_LINKS)
private class Fault : RuntimeException("synthetic cut")
private class Events {
  val recorded=mutableListOf<String>();var cut: Int?=null;var count=0;var action:((String)->Unit)?=null
  fun point(s:String){recorded.add(s);action?.invoke(s);if(!s.startsWith("read-open:")&&count++==cut){cut=null;throw Fault()}}
}
private fun nodeAt(p:Path):FoundationDeepLinkInboxBootstrapFilesV1.Node?=try{val a=Files.readAttributes(p,"unix:dev,ino,uid,gid,mode,nlink,size",*nofollow);fun n(k:String)=(a.getValue(k) as Number).toLong()
FoundationDeepLinkInboxBootstrapFilesV1.Node(n("dev"),n("ino"),n("uid").toInt(),n("gid").toInt(),n("mode").toInt(),n("nlink"),n("size"))}catch(_:java.nio.file.NoSuchFileException){null}
private class OsKeys(val events:Events):FoundationDeepLinkInboxBootstrapKeysV1.Backend,FoundationDeepLinkInboxHeadWriterV1.Backend {
  val values=linkedMapOf<String,FoundationDeepLinkInboxKeyProviderV1.StoredKey>();var creates=0;var loads=0
  override fun createHeadKey(alias:String)=create(alias,false)
  override fun deleteHeadKey(alias:String){events.point("key-delete-before");check(values.remove(alias)!=null);events.point("key-delete-after")}
  override fun aliases()=Collections.enumeration(values.keys.toList())
  override fun load(alias:String):FoundationDeepLinkInboxKeyProviderV1.StoredKey?{loads++;events.point("key-load");return values[alias]}
  override fun create(alias:String,aes:Boolean){events.point("key-before:${alias.substringAfter(".v1.").substringAfter('.') .substringBefore('.')}");check(!values.containsKey(alias));val b=ByteArray(32);SecureRandom().nextBytes(b)
    val algorithm=if(aes)"AES" else "HmacSHA256";val key=SecretKeySpec(b,algorithm)
    val m=FoundationDeepLinkInboxKeyProviderV1.Metadata(alias,algorithm,256,1,if(aes)3 else 12,if(aes)listOf("GCM")else emptyList(),if(aes)listOf("NoPadding")else emptyList(),if(aes)emptyList()else listOf("SHA-256"),false)
    values[alias]=FoundationDeepLinkInboxKeyProviderV1.StoredKey(key,m);creates++;events.point("key-after:${alias.substringAfter(".v1.").substringAfter('.').substringBefore('.')}")
  }
}
/** Real POSIX host files + JVM FileChannel locks. Android Os/fd metadata and
 * AndroidKeyStore are NOT run; host FDs are correctly owned/closed by NIO. */
private class HostFiles(basePath:Path,val events:Events):FoundationDeepLinkInboxBootstrapFilesV1.Backend {
  val base=basePath.toRealPath()
  override val appId=app;override val uid=nodeAt(base)!!.uid
  override val lockIdentity=base.toAbsolutePath().toString()
  override val inboxLockKey=base.resolve(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX.leaf).toAbsolutePath().toString()
  private val baseIdentity=nodeAt(base)!!.copy(links=0,bytes=0)
  val channels=mutableMapOf<FoundationDeepLinkInboxBootstrapFilesV1.Leaf,FileChannel>()
  var handles=0;var availableBytes=100_000_000L
  fun dir(d:FoundationDeepLinkInboxBootstrapFilesV1.Directory)=base.resolve(d.leaf)
  fun file(l:FoundationDeepLinkInboxBootstrapFilesV1.Leaf)=dir(l.directory).resolve(l.leaf)
  override fun baseCheckpoint(){check(nodeAt(base)!!.copy(links=0,bytes=0)==baseIdentity)}
  override fun directory(which:FoundationDeepLinkInboxBootstrapFilesV1.Directory)=nodeAt(dir(which))
  override fun createDirectory(which:FoundationDeepLinkInboxBootstrapFilesV1.Directory):FoundationDeepLinkInboxBootstrapFilesV1.Node{events.point("mkdir-before:$which");Files.createDirectory(dir(which),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));val created=directory(which)!!;events.point("mkdir-after:$which");check(directory(which)==created);return created}
  override fun names(which:FoundationDeepLinkInboxBootstrapFilesV1.Directory)=Files.newDirectoryStream(dir(which)).use{it.map{p->p.fileName.toString()}}
  override fun stat(leaf:FoundationDeepLinkInboxBootstrapFilesV1.Leaf)=nodeAt(file(leaf))
  override fun read(leaf:FoundationDeepLinkInboxBootstrapFilesV1.Leaf):ByteArray?{if(stat(leaf)==null)return null;handles++;return try{FileChannel.open(file(leaf),setOf(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)).use{c->events.point("read-open:$leaf");check(c.size()<=leaf.max);val out=java.io.ByteArrayOutputStream();val b=ByteBuffer.allocate(8192);while(true){val n=c.read(b);if(n<0)break;check(out.size()+n<=leaf.max);out.write(b.array(),0,n);b.clear()};out.toByteArray()}}finally{handles--}}
  override fun create(leaf:FoundationDeepLinkInboxBootstrapFilesV1.Leaf,raw:ByteArray):FoundationDeepLinkInboxBootstrapFilesV1.Node{events.point("create-before:$leaf");handles++;return try{FileChannel.open(file(leaf),setOf(StandardOpenOption.WRITE,StandardOpenOption.CREATE_NEW,LinkOption.NOFOLLOW_LINKS),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))).use{c->events.point("create-after:$leaf");val b=ByteBuffer.wrap(raw);while(b.hasRemaining()){val old=b.limit();b.limit(minOf(old,b.position()+17));check(c.write(b)>0);b.limit(old);events.point("write:$leaf")};events.point("fsync-before:$leaf");c.force(true);events.point("fsync-after:$leaf");val created=stat(leaf)!!;events.point("create-handoff:$leaf");created}}finally{handles--}}
  override fun syncFile(leaf:FoundationDeepLinkInboxBootstrapFilesV1.Leaf,node:FoundationDeepLinkInboxBootstrapFilesV1.Node){check(stat(leaf)==node);events.point("syncfile-before:$leaf");handles++;try{FileChannel.open(file(leaf),setOf(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)).use{it.force(true)}}finally{handles--};check(stat(leaf)==node);events.point("syncfile-after:$leaf")}
  override fun syncDirectory(which:FoundationDeepLinkInboxBootstrapFilesV1.Directory){events.point("syncdir-before:$which");handles++;try{FileChannel.open(dir(which),setOf(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)).use{it.force(true)}}finally{handles--};events.point("syncdir-after:$which")}
  override fun syncBase(){events.point("syncbase-before");handles++;try{FileChannel.open(base,setOf(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)).use{it.force(true)}}finally{handles--};events.point("syncbase-after")}
  override fun rename(from:FoundationDeepLinkInboxBootstrapFilesV1.Leaf,to:FoundationDeepLinkInboxBootstrapFilesV1.Leaf,node:FoundationDeepLinkInboxBootstrapFilesV1.Node){check(stat(from)==node&&stat(to)==null);events.point("rename-before:$from");Files.move(file(from),file(to),StandardCopyOption.ATOMIC_MOVE);check(stat(from)==null&&stat(to)==node);events.point("rename-after:$from")}
  override fun available()=availableBytes
  override fun <T> locked(leaf:FoundationDeepLinkInboxBootstrapFilesV1.Leaf,root:FoundationDeepLinkInboxBootstrapFilesV1.Node,work:(FoundationDeepLinkInboxBootstrapFilesV1.Held)->T):T {
    val expected=stat(leaf)!!;check(directory(leaf.directory)!!.copy(links=0,bytes=0)==root);handles++
    return try{FileChannel.open(file(leaf),setOf(StandardOpenOption.READ,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)).use{c->channels[leaf]=c;var held:java.nio.channels.FileLock?=null;val start=System.nanoTime();while(held==null){held=try{c.tryLock()}catch(_:OverlappingFileLockException){null};if(held==null){check(System.nanoTime()-start<3_000_000_000L);Thread.sleep(10)}};held.use{val h=object:FoundationDeepLinkInboxBootstrapFilesV1.Held{override fun checkpoint(){check(c.isOpen&&c.size()==0L&&stat(leaf)==expected&&directory(leaf.directory)!!.copy(links=0,bytes=0)==root)};override fun sync(){checkpoint();events.point("held-sync-before:$leaf");c.force(true);events.point("held-sync-after:$leaf");checkpoint()}};h.checkpoint();try{work(h)}finally{h.checkpoint()}}}}finally{channels.remove(leaf);handles--;events.point("physical-lock-closed:$leaf")}
  }
}
/** Old Files TU is exercised unchanged except the approved process gate wrapper. */
private class ExistingFilesBackend(private val f:HostFiles):FoundationDeepLinkInboxFilesV1.Backend {
  override val appId=app;override val uid=f.uid;override val lockKey=f.inboxLockKey
  private fun identity(n:FoundationDeepLinkInboxBootstrapFilesV1.Node)=FoundationDeepLinkInboxFilesV1.Identity(n.dev,n.ino,n.uid,n.gid,n.mode)
  private fun node(n:FoundationDeepLinkInboxBootstrapFilesV1.Node)=FoundationDeepLinkInboxFilesV1.Node(identity(n),n.links,n.bytes)
  private fun leaf(s:FoundationDeepLinkInboxFilesV1.Slot)=FoundationDeepLinkInboxBootstrapFilesV1.Leaf.values().first{it.directory==FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX&&it.leaf==s.leaf}
  override fun root():FoundationDeepLinkInboxFilesV1.Root? {f.baseCheckpoint();val d=f.directory(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)?:return null;return FoundationDeepLinkInboxFilesV1.Root(identity(nodeAt(f.base)!!),identity(d))}
  override fun names()=f.names(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)
  override fun stat(slot:FoundationDeepLinkInboxFilesV1.Slot)=f.stat(leaf(slot))?.let(::node)
  override fun read(slot:FoundationDeepLinkInboxFilesV1.Slot)=f.read(leaf(slot))
  override fun available()=f.available()
  override fun <T> locked(root:FoundationDeepLinkInboxFilesV1.Root,work:(FoundationDeepLinkInboxFilesV1.HeldLock)->T):T {val value=f.locked(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.LOCK,f.directory(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)!!.copy(links=0,bytes=0)){held->work(object:FoundationDeepLinkInboxFilesV1.HeldLock{override fun checkpoint()=held.checkpoint()})};f.events.point("physical-nio-lock-closed");return value}
  override fun createTemp(slot:FoundationDeepLinkInboxFilesV1.Slot,raw:ByteArray)=node(f.create(leaf(slot),raw))
  override fun rename(from:FoundationDeepLinkInboxFilesV1.Slot,to:FoundationDeepLinkInboxFilesV1.Slot,expectedSource:FoundationDeepLinkInboxFilesV1.Node,expectedTarget:FoundationDeepLinkInboxFilesV1.Node?){check(stat(from)==expectedSource&&stat(to)==expectedTarget);f.events.point("rename-before:$from");Files.move(f.file(leaf(from)),f.file(leaf(to)),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);f.events.point("rename-after:$from")}
  override fun syncFile(slot:FoundationDeepLinkInboxFilesV1.Slot,expectedNode:FoundationDeepLinkInboxFilesV1.Node){check(stat(slot)==expectedNode);f.syncFile(leaf(slot),f.stat(leaf(slot))!!)}
  override fun syncDirectory()=f.syncDirectory(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)
  override fun remove(slot:FoundationDeepLinkInboxFilesV1.Slot,expectedNode:FoundationDeepLinkInboxFilesV1.Node){check(stat(slot)==expectedNode);f.events.point("remove-before:$slot");Files.delete(f.file(leaf(slot)));f.events.point("remove-after:$slot")}

}
private class Fixture(parent:Path,name:String){val base=Files.createDirectory(parent.resolve(name),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));val events=Events();val keys=OsKeys(events);val files=HostFiles(base,events);fun owner()=B.forNativeTesting(app,keys,files);fun closed(){check(files.handles==0)};fun closedDuringLock(){check(files.handles==1)};fun disk():Map<String,String>{val out=linkedMapOf<String,String>();Files.walk(base).use{it.filter{p->Files.isRegularFile(p,*nofollow)}.forEach{p->out[base.relativize(p).toString()]=java.util.Base64.getEncoder().encodeToString(Files.readAllBytes(p))}};return out}}

private fun initialize(f:Fixture){f.owner().initializeOrResume();FoundationDeepLinkInboxHeadBootstrapV1.forNativeTesting(app,f.keys,f.files).seedInitialOrResume();f.closed()}
private fun store(f:Fixture)=FoundationDeepLinkInboxStoreJournalV2.forNativeTesting(app,f.keys,ExistingFilesBackend(f.files),f.files)
private fun legacy(f:Fixture)=FoundationDeepLinkInboxJournalV1.forNativeTesting(app,f.keys,ExistingFilesBackend(f.files))
private fun next(f:Fixture)=store(f).recoverExisting().ledger().also{it.put("version",it.getLong("version")+1)}
private fun error(work:()->Unit):String{try{work()}catch(e:Exception){return e.message?:e.javaClass.name};error("expected rejection")}
private fun replaceBytes(f:Fixture,leaf:FoundationDeepLinkInboxBootstrapFilesV1.Leaf,raw:ByteArray){val target=f.files.file(leaf);val tmp=target.resolveSibling("replacement-test-only");Files.write(tmp,raw,StandardOpenOption.CREATE_NEW);Files.setPosixFilePermissions(tmp,PosixFilePermissions.fromString("rw-------"));Files.move(tmp,target,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)}
private fun installLegacy(f:Fixture,p:JSONObject){val scope=FoundationDeepLinkInboxCodecV1.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android");val key=f.keys.values.entries.first{it.key.contains(".aes.")}.value.handle;val raw=FoundationDeepLinkInboxCryptoV1.sealActive(p,scope,key);replaceBytes(f,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE,raw);val old=f.keys.values.keys.single{it.contains(".head.")};f.keys.values.remove(old);f.keys.createHeadKey(FoundationDeepLinkInboxNamespaceV1.headAlias(app,scope.inboxInstallation,FoundationDeepLinkInboxNamespaceV1.Head(p.getLong("version"),FoundationDeepLinkInboxBootstrapCodecV1.hash(raw),"33333333-3333-4333-8333-333333333333")))}
private fun legacyScope(f:Fixture)=FoundationDeepLinkInboxCodecV1.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android")
private fun inboxFiles(f:Fixture)=FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(legacyScope(f),ExistingFilesBackend(f.files))
private fun outerFiles(f:Fixture)=FoundationDeepLinkInboxBootstrapFilesV1.forNativeTesting(f.files)
private fun lockWorker(args:Array<String>){val base=Path.of(args[1]);val f=HostFiles(base,Events());val scope=FoundationDeepLinkInboxCodecV1.Scope(app,args[2],"android");println("worker-before-outer");System.out.flush();FoundationDeepLinkInboxBootstrapFilesV1.forNativeTesting(f).withExistingJournalOwner{outer->FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(scope,ExistingFilesBackend(f)).withBorrowedJournalLease(outer){println("worker-both-acquired");System.out.flush();it.checkpoint()}};check(f.handles==0)}

/** Complete real Inbox lifecycle owners + a real Lite encrypted store in the same
 * process. POSIX files/JCA are real; the existing explicit OS/key provider ports
 * remain host models, so this does not claim Android Context/Keystore execution. */
private fun liteComposition(parentPath: String) {
  val parent = Path.of(parentPath)
  Files.createDirectory(parent, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))
  val sessionStore = org.foundation.session.lite.LiteStore(parent.resolve("lite-state").toFile(), app, {
    SecretKeySpec(ByteArray(32) { 7 }, "AES")
  }, { directory -> FileChannel.open(directory.toPath(), StandardOpenOption.READ).use { it.force(true) } })
  val session = org.foundation.session.lite.LiteOwner(sessionStore, "development", listOf(object : org.foundation.session.lite.LiteCleanupDomain {
    override val name = "test-cleanup"
    override fun cleanup(targetIdentity: org.foundation.session.lite.LiteIdentity) {}
  }))
  session.open()
  val capture = session.capture(session.createRealm())
  val writes = sessionStore.writes
  val generation = session.snapshot().identity!!.generation
  val fixture = Fixture(parent, "inbox")
  fixture.owner().initializeOrResume()
  FoundationDeepLinkInboxHeadBootstrapV1.forNativeTesting(app,fixture.keys,fixture.files).seedInitialOrResume()
  check(FoundationDeepLinkInboxExistingLoaderV1.forNativeTesting(app,fixture.keys,ExistingFilesBackend(fixture.files)).loadExisting().version == 1L)
  check(legacy(fixture).recoverExisting().version == 1L)
  check(store(fixture).migrateExisting().version == 2L)
  check(store(fixture).recoverExisting().version == 2L)
  fixture.closed()
  check(session.isCurrent(capture))
  check(sessionStore.writes == writes && session.snapshot().identity!!.generation == generation)
  println(JSONObject().put("liteWritesBefore",writes).put("liteWritesAfter",sessionStore.writes)
    .put("generationBefore",generation).put("generationAfter",session.snapshot().identity!!.generation)
    .put("operations",JSONArray(listOf("initializeOrResume","seedInitialHeadOrResume","loadExisting","recoverExistingV1","migrateExistingV2","recoverExistingV2")))
    .put("androidContextExecuted",false))
}

fun main(args:Array<String>){if(args[0]=="--lite-composition"){liteComposition(args[1]);return};if(args[0]=="--lock-worker"){lockWorker(args);return};val parent=Path.of(args[0]);Files.createDirectory(parent,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));val passed=JSONArray()
 fun test(name:String,work:(Fixture)->Unit){val f=Fixture(parent,name);initialize(f);work(f);f.closed();passed.put(name);System.err.println("CASE_PASS $name")}
 test("actual-migration-two-cold-mode0"){f->check(store(f).migrateExisting().version==2L);for(n in 3L..4L)check(store(f).commitSuccessor(next(f)).version==n);check(f.keys.values.size==8);check(error{legacy(f).recoverExisting()}=="E_INBOX_RECOVERY_REQUIRED")}
 test("invalid-successor-no-effects"){f->store(f).migrateExisting();val disk=f.disk();val names=f.keys.values.keys.toSet();check(error{store(f).commitSuccessor(store(f).recoverExisting().ledger())}=="E_INVALID_REQUEST");check(disk==f.disk()&&names==f.keys.values.keys)}
 test("mode0-projection-swap-no-effects"){f->store(f).migrateExisting();val p=next(f);p.put("projection",JSONObject().put("deepLinkRegistryVersion",1).put("deepLinkRegistryDigest","aa".repeat(32)).put("records",JSONArray()));val disk=f.disk();check(error{store(f).commitSuccessor(p)}=="E_INVALID_REQUEST");check(disk==f.disk())}
 for(migrate in listOf(false,true))for(active in listOf(false,true))test("rename-effect-cut-$migrate-$active"){f->if(!migrate)store(f).migrateExisting();val p=if(migrate)null else next(f);var cut=false;f.events.action={e->if(!cut&&e=="rename-after:"+(if(active)"ACTIVE_TEMP"else"PREPARE_TEMP")){cut=true;throw Fault()}};check(error{if(migrate)store(f).migrateExisting()else store(f).commitSuccessor(p!!)}=="E_INBOX_JOURNAL_UNKNOWN");check(cut);f.events.action=null;val w=f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE)!!;val scope=FoundationDeepLinkInboxStoreCodecV2.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android");val key=f.keys.values.entries.first{it.key.contains(".aes.")}.value.handle;val expected=FoundationDeepLinkInboxStorePreparedCryptoV2.openPrepared(w,scope,key).candidateFrame();check(store(f).recoverExisting().status=="committed");check(f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!.contentEquals(expected)&&f.keys.values.size==8)}
 for(migrate in listOf(false,true))test("partial-prepare-17bytes-$migrate"){f->if(!migrate)store(f).migrateExisting();val p=if(migrate)null else next(f);var cut=false;f.events.action={e->if(!cut&&e=="write:PREPARE_TEMP"){cut=true;throw Fault()}};check(error{if(migrate)store(f).migrateExisting()else store(f).commitSuccessor(p!!)}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP)!!.size==17);check((if(migrate)store(f).migrateExisting()else store(f).recoverExisting()).version==2L)}
 test("actual-nio-close-then-synthetic-backend-failure-no-receipt"){f->store(f).migrateExisting();val disk=f.disk();var cut=false;f.events.action={e->if(e=="physical-nio-lock-closed"){cut=true;throw Fault()}};check(error{store(f).recoverExisting()}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(cut&&disk==f.disk())}
 test("key-add-after-effect-unknown-exact-recovery"){f->store(f).migrateExisting();val p=next(f);var cut=false;f.events.action={e->if(!cut&&e=="key-after:head"){cut=true;throw Fault()}};check(error{store(f).commitSuccessor(p)}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(cut&&f.keys.values.size==9);check(store(f).recoverExisting().version==3L&&f.keys.values.size==8)}

 test("mode2-formal-no-parent-refuses-no-effects"){f->store(f).migrateExisting();val p=next(f);p.put("projection",JSONObject().put("deepLinkRegistryVersion",1).put("deepLinkRegistryDigest","aa".repeat(32)).put("records",JSONArray()));val oldscope=FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!;val scope=FoundationDeepLinkInboxStoreCodecV2.Scope(app,oldscope,"android");val key=f.keys.values.entries.first{it.key.contains(".aes.")}.value.handle;val after=FoundationDeepLinkInboxStoreCryptoV2.sealActive(p,scope,key);val w=FoundationDeepLinkInboxStorePreparedCryptoV2.sealPrepared(f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!,after,scope,"33333333-3333-4333-8333-333333333333",key,FoundationDeepLinkInboxStorePreparedCodecV2.Reference(2,1,ByteArray(32){0xaa.toByte()}));f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE,w);val disk=f.disk();val names=f.keys.values.keys.toSet();check(error{store(f).recoverExisting()}=="E_INBOX_JOURNAL_UNKNOWN");check(disk==f.disk()&&names==f.keys.values.keys);check(error{legacy(f).recoverExisting()}=="E_INBOX_RECOVERY_REQUIRED")}
 for(leaf in listOf(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE_TEMP))test("legacy-V2-signal-$leaf"){f->f.files.create(leaf,byteArrayOf(70,68,73,80,2));val disk=f.disk();check(error{legacy(f).recoverExisting()}=="E_INBOX_RECOVERY_REQUIRED");check(disk==f.disk())}
 test("unknown-future-header-never-old-parser"){f->f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE,byteArrayOf(70,68,73,80,3));val disk=f.disk();check(error{legacy(f).recoverExisting()}=="E_INBOX_RECOVERY_REQUIRED");check(disk==f.disk())}
 test("key-delete-after-effect-exact-recovery"){f->store(f).migrateExisting();val p=next(f);var cut=false;f.events.action={e->if(!cut&&e=="key-delete-after"){cut=true;throw Fault()}};check(error{store(f).commitSuccessor(p)}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(cut&&f.keys.values.size==8);check(store(f).recoverExisting().version==3L)}
 test("WAL-unlink-after-effect-error-is-unknown-then-stable"){f->store(f).migrateExisting();val p=next(f);var cut=false;f.events.action={e->if(!cut&&e=="remove-after:PREPARE"){cut=true;throw Fault()}};check(error{store(f).commitSuccessor(p)}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(cut&&store(f).recoverExisting().version==3L)}
 test("migration-MAX-with-scratch-zero-effects"){f->val scope=FoundationDeepLinkInboxCodecV1.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android");val key=f.keys.values.entries.first{it.key.contains(".aes.")}.value.handle;val p=FoundationDeepLinkInboxCryptoV1.openActive(f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!,scope,key).ledger();p.put("version",9007199254740991L);installLegacy(f,p);f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(17));val disk=f.disk();val names=f.keys.values.keys.toSet();run{val rejected=error{store(f).migrateExisting()};System.err.println("MAX_REJECT $rejected");check(rejected=="E_INBOX_HEAD_BLOCKED")};check(disk==f.disk()&&names==f.keys.values.keys)}
 test("migration-authenticated-near-cap-with-scratch-zero-effects"){f->val scope=FoundationDeepLinkInboxCodecV1.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android");val p=JSONObject(String(Files.readAllBytes(Path.of(args[1])),Charsets.UTF_8)).getJSONArray("maximum").getJSONObject(0);p.put("appId",app).put("inboxInstallation",scope.inboxInstallation).put("platform","android");val episodes=p.getJSONArray("episodes");for(i in 0 until episodes.length())episodes.getJSONObject(i).put("taskId",0);val r=p.getJSONArray("records").getJSONObject(31);r.put("link",r.getString("link").dropLast(500));val n=FoundationDeepLinkInboxCodecV1.encode(p,scope).size;r.put("link",r.getString("link")+"a".repeat(524288-n));check(FoundationDeepLinkInboxCodecV1.encode(p,scope).size==524288);installLegacy(f,p);f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(17));val disk=f.disk();val names=f.keys.values.keys.toSet();check(error{store(f).migrateExisting()}=="E_INBOX_CAPACITY");check(disk==f.disk()&&names==f.keys.values.keys)}
 test("migration-available-with-scratch-zero-effects"){f->f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(17));f.files.availableBytes=65536;val disk=f.disk();val names=f.keys.values.keys.toSet();check(error{store(f).migrateExisting()}=="E_INBOX_CAPACITY");check(disk==f.disk()&&names==f.keys.values.keys)}
 test("same-lease-scratch-preflight-replaced-inode-refuses"){f->f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(17));val scope=FoundationDeepLinkInboxCodecV1.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android");FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(scope,ExistingFilesBackend(f.files)).withExistingLease{l->val obs=l.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)!!;replaceBytes(f,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,obs.bytes());check(error{l.preflightJournalAfterUnpreparedDiscard(obs,1000,1000)}=="E_INBOX_STORAGE_BLOCKED")}}
 test("legacy-byte-remove-rebind-observed-new-typed-remove-refuses"){f->val scope=FoundationDeepLinkInboxCodecV1.Scope(app,FoundationDeepLinkInboxKeyProviderV1.forNativeTesting(app,f.keys).observeExisting().inboxInstallation()!!,"android");val files=FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(scope,ExistingFilesBackend(f.files));f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(17));files.withExistingLease{l->val o=l.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)!!;replaceBytes(f,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,o.bytes());l.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE_TEMP,o.bytes());check(l.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)==null)};f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(17));files.withExistingLease{l->val o=l.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)!!;replaceBytes(f,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,o.bytes());val current=l.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)!!;check(error{l.removeExactScratch(o)}=="E_INBOX_STORAGE_BLOCKED");check(l.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)!!.node==current.node)};System.err.println("LEGACY_BYTES_REBOUND true; TYPED_ORIGINAL_REFUSED true")}
 test("active-same-bytes-new-inode-during-key-load-refuses-before-effects"){f->store(f).migrateExisting();val p=next(f);val names=f.keys.values.keys.toSet();var armed=false;var changed=false;f.events.action={e->if(e=="read-open:ACTIVE")armed=true;if(armed&&!changed&&e=="key-load"){changed=true;replaceBytes(f,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE,Files.readAllBytes(f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)))}};check(error{store(f).commitSuccessor(p)}=="E_INBOX_HEAD_BLOCKED");f.events.action=null;check(changed&&names==f.keys.values.keys&&f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE)==null&&f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP)==null)}
 test("shared-real-outer-and-inner-single-process-owner"){f->val files=inboxFiles(f);outerFiles(f).withExistingJournalOwner{owner->check(f.files.handles==1);files.withBorrowedJournalLease(owner){l->check(f.files.handles==2);l.checkpoint();check(l.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)!=null)};check(f.files.handles==1)};f.closed()}
 test("naive-independent-nested-API-still-rejects-before-FD"){f->val files=inboxFiles(f);outerFiles(f).lockedExisting{val n=f.files.handles;check(n==1);check(error{files.withExistingLease{error("must not run")}}=="E_INBOX_STORAGE_BLOCKED");check(f.files.handles==n)}}
 test("borrowed-wrong-native-derived-owner-key-rejects"){f->val g=Fixture(parent,"wrong-other");initialize(g);outerFiles(g).withExistingJournalOwner{owner->check(error{inboxFiles(f).withBorrowedJournalLease(owner){error("wrong-key accepted")}}=="E_INBOX_STORAGE_BLOCKED");check(f.files.handles==0&&g.files.handles==1)};g.closed()}
 test("same-key-wrong-installation-scope-refuses-before-inner-lock"){f->val bad=legacyScope(f).copy(inboxInstallation="22222222-2222-4222-8222-222222222222");val files=FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(bad,ExistingFilesBackend(f.files));outerFiles(f).withExistingJournalOwner{owner->check(error{files.withBorrowedJournalLease(owner){error("scope accepted")}}=="E_INBOX_STORAGE_BLOCKED");check(f.files.handles==1)}}
 test("borrowed-cross-thread-owner-rejects-before-inner-FD"){f->val files=inboxFiles(f);outerFiles(f).withExistingJournalOwner{owner->var rejected=false;val t=Thread{rejected=error{files.withBorrowedJournalLease(owner){error("cross-thread accepted")}}=="E_INBOX_STORAGE_BLOCKED"};t.start();t.join(2000);check(!t.isAlive&&rejected&&f.files.handles==1)}}
 test("escaped-owner-and-inner-lease-reject-after-physical-close"){f->val files=inboxFiles(f);var escaped:FoundationDeepLinkInboxBootstrapFilesV1.JournalOwner?=null;var inner:FoundationDeepLinkInboxFilesV1.ExistingLease?=null;outerFiles(f).withExistingJournalOwner{owner->escaped=owner;files.withBorrowedJournalLease(owner){inner=it};check(error{inner!!.checkpoint()}=="E_INBOX_STORAGE_BLOCKED")};check(f.files.handles==0);check(error{files.withBorrowedJournalLease(escaped!!){error("escaped accepted")}}=="E_INBOX_STORAGE_BLOCKED");check(error{inner!!.checkpoint()}=="E_INBOX_STORAGE_BLOCKED")}
 test("borrowed-nested-inner-rejects-no-duplicate-FD"){f->val files=inboxFiles(f);outerFiles(f).withExistingJournalOwner{owner->files.withBorrowedJournalLease(owner){check(f.files.handles==2);check(error{files.withBorrowedJournalLease(owner){error("nested accepted")}}=="E_INBOX_STORAGE_BLOCKED");check(f.files.handles==2)}}}
 test("same-process-other-thread-competition-rejects-no-FD"){f->val files=inboxFiles(f);outerFiles(f).withExistingJournalOwner{owner->files.withBorrowedJournalLease(owner){var rejected=false;val t=Thread{val a=error{files.withExistingLease{error("competing accepted")}};val b=error{outerFiles(f).lockedExisting{error("competing outer accepted")}};rejected=a=="E_INBOX_STORAGE_BLOCKED"&&b=="E_INBOX_OWNER_BUSY"};t.start();t.join(2000);check(!t.isAlive&&rejected&&f.files.handles==2)}}}
 test("physical-outer-channel-closed-after-inner-no-observation"){f->store(f).migrateExisting();val disk=f.disk();var closed=false;f.events.action={e->if(!closed&&e=="physical-lock-closed:LOCK"){closed=true;f.files.channels.getValue(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BOOT_LOCK).close()}};check(error{store(f).recoverExisting()}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(closed&&disk==f.disk());check(store(f).recoverExisting().version==2L)}
 for(commit in listOf(false,true))test("outer-after-real-close-error-unknown-$commit"){f->store(f).migrateExisting();val p=if(commit)next(f)else null;var failed=false;f.events.action={e->if(e=="physical-lock-closed:BOOT_LOCK"){check(f.files.handles==0);failed=true;throw Fault()}};check(error{if(commit)store(f).commitSuccessor(p!!)else store(f).recoverExisting()}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(failed&&store(f).recoverExisting().version==if(commit)3L else 2L)}
 test("inner-after-real-close-error-unknown-with-outer-cleanup"){f->store(f).migrateExisting();var failed=false;f.events.action={e->if(e=="physical-lock-closed:LOCK"){check(f.files.handles==1);failed=true;throw Fault()}};check(error{store(f).recoverExisting()}=="E_INBOX_JOURNAL_UNKNOWN");f.events.action=null;check(failed&&store(f).recoverExisting().version==2L)}
 test("outer-prelude-held-error-before-work-is-unknown"){f->var failed=false;var work=false;f.events.action={e->if(!failed&&e=="held-sync-before:BOOT_LOCK"){failed=true;throw Fault()}};check(error{outerFiles(f).withExistingJournalOwner{work=true}}=="E_INBOX_JOURNAL_OWNER_UNKNOWN");f.events.action=null;check(failed&&!work);f.closed();check(store(f).migrateExisting().version==2L)}
 test("two-JVMs-real-bootstrap-then-inbox-lock-contention"){f->val scope=legacyScope(f);var child:Process?=null;outerFiles(f).withExistingJournalOwner{owner->inboxFiles(f).withBorrowedJournalLease(owner){val argv=listOf(Path.of(System.getProperty("java.home"),"bin","java").toString(),"-cp",System.getProperty("java.class.path"),FoundationDeepLinkInboxStoreJournalV2::class.java.packageName + ".DeepLinkInboxStoreJournalRunnerKt","--lock-worker",f.base.toString(),scope.inboxInstallation);child=ProcessBuilder(argv).start();check(child!!.inputStream.bufferedReader().readLine()=="worker-before-outer");Thread.sleep(100);check(child!!.isAlive)};Thread.sleep(100);check(child!!.isAlive)};check(child!!.waitFor(5,java.util.concurrent.TimeUnit.SECONDS));val err=String(child!!.errorStream.readBytes());check(child!!.exitValue()==0){err};check(String(child!!.inputStream.readBytes()).contains("worker-both-acquired"));check(store(f).migrateExisting().version==2L)}
 test("zero-byte-unprepared-scratch-only-new-journal-route"){f->f.files.create(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,ByteArray(0));check(error{outerFiles(f).lockedExisting{}}=="E_INBOX_BOOTSTRAP_BLOCKED");check(store(f).migrateExisting().version==2L)}
 println(JSONObject().put("passed",passed.length()).put("cases",passed).put("realHostFilesLocksAndJCA",true).put("androidARTExecuted",false).put("androidKeyStoreExecuted",false).put("AndroidOuterBootstrapOwnerIntegrated",true))
}
