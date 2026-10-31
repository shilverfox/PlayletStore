package org.foundation.deeplink
import org.foundation.session.FoundationCandidateTrustedOsBaseV1

import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.channels.OverlappingFileLockException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.OpenOption
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

private typealias F = FoundationDeepLinkInboxFilesV1
private val S = FoundationDeepLinkInboxCodecV1.Scope("com.foundation.synthetic", "11111111-1111-4111-8111-111111111111", "android")
private val noFollow = arrayOf(LinkOption.NOFOLLOW_LINKS)
private fun permissions(p: Path, mode: String) { Files.setPosixFilePermissions(p, PosixFilePermissions.fromString(mode)) }
private fun stat(p: Path): FoundationDeepLinkInboxFilesV1.Node? = try {
  val a=Files.readAttributes(p,"unix:dev,ino,uid,gid,mode,nlink,size",*noFollow)
  fun n(k:String)=(a.getValue(k) as Number).toLong()
  FoundationDeepLinkInboxFilesV1.Node(FoundationDeepLinkInboxFilesV1.Identity(n("dev"),n("ino"),n("uid").toInt(),n("gid").toInt(),n("mode").toInt()),n("nlink"),n("size"))
} catch(_:java.nio.file.NoSuchFileException){null}
/** Real host FS + real JVM FileChannel locks; Android Context/Os/fd metadata
 * are NOT executed. fd identity beyond available NIO APIs is a model seam. */
private class HostBackend(basePath: Path) : FoundationDeepLinkInboxFilesV1.Backend {
  val base=basePath.toRealPath()
  val dir=base.resolve(FoundationDeepLinkInboxFilesV1.DIRECTORY)
  override val appId=S.appId
  override val uid=stat(base)!!.identity.uid
  override val lockKey=dir.toAbsolutePath().toString()
  val events=mutableListOf<String>()
  var hook:((String)->Unit)?=null
  var availableBytes=100L*1024*1024
  var changedNode:((FoundationDeepLinkInboxFilesV1.Slot,FoundationDeepLinkInboxFilesV1.Node)->FoundationDeepLinkInboxFilesV1.Node)?=null
  var changedRoot:((FoundationDeepLinkInboxFilesV1.Root)->FoundationDeepLinkInboxFilesV1.Root)?=null
  var openHandles=0
  fun point(s:String){synchronized(events){events.add(s)};hook?.invoke(s)}
  fun path(s:FoundationDeepLinkInboxFilesV1.Slot)=dir.resolve(s.leaf)
  override fun root():FoundationDeepLinkInboxFilesV1.Root? {
    point("root");val b=stat(base)?:error("base missing")
    check(FoundationCandidateTrustedOsBaseV1.validDirectory(b.identity.mode,b.identity.uid,b.identity.gid,uid,b.identity.gid))
    val d=stat(dir)?:return null
    check(dir.toFile().canonicalFile==dir.toFile().absoluteFile)
    return FoundationDeepLinkInboxFilesV1.Root(b.identity,d.identity).let{changedRoot?.invoke(it)?:it}
  }
  override fun names():List<String>{point("names");return Files.newDirectoryStream(dir).use{it.map{p->p.fileName.toString()}}}
  override fun stat(slot:FoundationDeepLinkInboxFilesV1.Slot):FoundationDeepLinkInboxFilesV1.Node?{point("stat:$slot");return stat(path(slot))?.let{changedNode?.invoke(slot,it)?:it}}
  override fun read(slot:FoundationDeepLinkInboxFilesV1.Slot):ByteArray? {
    point("read:$slot");if(stat(slot)==null)return null
    val options=setOf<OpenOption>(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)
    openHandles++
    return try{FileChannel.open(path(slot),options).use{channel->
      check(channel.size()<=slot.limit);val out=java.io.ByteArrayOutputStream();val b=ByteBuffer.allocate(8192)
      while(true){val n=channel.read(b);if(n<0)break;check(out.size().toLong()+n<=slot.limit);out.write(b.array(),0,n);b.clear()};point("read-complete:$slot");out.toByteArray()
    }}finally{openHandles--}
  }
  override fun available():Long{point("available");return availableBytes}
  override fun <T> locked(root:FoundationDeepLinkInboxFilesV1.Root,work:(FoundationDeepLinkInboxFilesV1.HeldLock)->T):T {
    point("lock-open");val before=stat(FoundationDeepLinkInboxFilesV1.Slot.LOCK)?:error("missing lock")
    val options=setOf<OpenOption>(StandardOpenOption.READ,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)
    openHandles++
    return try{FileChannel.open(path(FoundationDeepLinkInboxFilesV1.Slot.LOCK),options).use{channel->
      var held:java.nio.channels.FileLock?=null;val start=System.nanoTime()
      while(held==null){held=try{channel.tryLock()}catch(_:OverlappingFileLockException){null};if(held==null){check(System.nanoTime()-start<3_000_000_000L);Thread.sleep(10)}}
      held.use{point("locked");val token=object:FoundationDeepLinkInboxFilesV1.HeldLock{override fun checkpoint(){point("lock-checkpoint");check(stat(FoundationDeepLinkInboxFilesV1.Slot.LOCK)==before && channel.isOpen && channel.size()==0L)}};try{work(token)}finally{token.checkpoint();point("unlock")}}
    }}finally{openHandles--}
  }
  override fun createTemp(slot:FoundationDeepLinkInboxFilesV1.Slot,raw:ByteArray):FoundationDeepLinkInboxFilesV1.Node{
    point("create:$slot");val options=setOf<OpenOption>(StandardOpenOption.WRITE,StandardOpenOption.CREATE_NEW,LinkOption.NOFOLLOW_LINKS)
    openHandles++
    return try{FileChannel.open(path(slot),options,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))).use{c->
      val original=stat(slot)!!
      point("created:$slot");val bytes=ByteBuffer.wrap(raw)
      while(bytes.hasRemaining()){val oldLimit=bytes.limit();bytes.limit(minOf(oldLimit,bytes.position()+17));check(c.write(bytes)>0);bytes.limit(oldLimit);point("short-write:$slot")}
      point("before-file-sync:$slot");c.force(true);point("after-file-sync:$slot")
      val after=stat(slot)!!;check(after.identity==original.identity&&after.nlink==1L&&after.bytes==raw.size.toLong());after
    }}finally{openHandles--}
  }
  override fun rename(from:FoundationDeepLinkInboxFilesV1.Slot,to:FoundationDeepLinkInboxFilesV1.Slot,expectedSource:FoundationDeepLinkInboxFilesV1.Node,expectedTarget:FoundationDeepLinkInboxFilesV1.Node?){point("before-rename");check(stat(from)==expectedSource&&stat(to)==expectedTarget);Files.move(path(from),path(to),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);point("after-rename");check(stat(from)==null&&stat(to)==expectedSource)}
  override fun syncFile(slot:FoundationDeepLinkInboxFilesV1.Slot,expectedNode:FoundationDeepLinkInboxFilesV1.Node){point("before-sync:$slot");check(stat(slot)==expectedNode);openHandles++;try{FileChannel.open(path(slot),setOf<OpenOption>(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)).use{it.force(true)}}finally{openHandles--};point("after-sync:$slot");check(stat(slot)==expectedNode)}
  override fun syncDirectory(){point("before-directory-sync");openHandles++;try{FileChannel.open(dir,setOf<OpenOption>(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)).use{it.force(true)}}finally{openHandles--};point("after-directory-sync")}
  override fun remove(slot:FoundationDeepLinkInboxFilesV1.Slot,expectedNode:FoundationDeepLinkInboxFilesV1.Node){point("before-remove:$slot");check(stat(slot)==expectedNode);Files.delete(path(slot));point("after-remove:$slot");check(stat(slot)==null)}
}
private class Fixture(base:Path, active:Boolean=true, prepare:Boolean=false, root:Boolean=true, marker:Boolean=true, lock:Boolean=true){
  val backend=HostBackend(base)
  val files:F
  init{
    if(root){Files.createDirectory(backend.dir,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));if(marker)put(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION,S.inboxInstallation.toByteArray());if(lock)put(FoundationDeepLinkInboxFilesV1.Slot.LOCK,ByteArray(0));if(active)put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,byteArrayOf(1,2,3));if(prepare)put(FoundationDeepLinkInboxFilesV1.Slot.PREPARE,byteArrayOf(4,5,6))}
    files=FoundationDeepLinkInboxFilesV1.forNativeTesting(S,backend)
  }
  fun put(slot:FoundationDeepLinkInboxFilesV1.Slot,raw:ByteArray){Files.write(backend.path(slot),raw);permissions(backend.path(slot),"rw-------")}
  fun read(slot:FoundationDeepLinkInboxFilesV1.Slot)=Files.readAllBytes(backend.path(slot))
  fun assertClosed(){check(backend.openHandles==0)}
}
private fun blocked(work:()->Unit){var failed=false;try{work()}catch(e:FoundationDeepLinkInboxFilesV1.Blocked){check(e.cause==null&&e.message=="E_INBOX_STORAGE_BLOCKED");failed=true};check(failed)}
private fun invalid(work:()->Unit){var failed=false;try{work()}catch(e:FoundationDeepLinkInboxFilesV1.InvalidInput){check(e.cause==null&&e.message=="E_INVALID_REQUEST");failed=true};check(failed)}
private fun capacity(work:()->Unit){var failed=false;try{work()}catch(e:FoundationDeepLinkInboxFilesV1.Capacity){check(e.cause==null&&e.message=="E_INBOX_CAPACITY");failed=true};check(failed)}
fun main(args:Array<String>){
  val parent=File(args[0]).toPath()
  if(args.size>1){
    val backend=HostBackend(parent);val files=FoundationDeepLinkInboxFilesV1.forNativeTesting(S,backend)
    files.withExistingLease{if(args[1]=="hold"){println("locked");System.out.flush();Thread.sleep(600)}else println("acquired")};check(backend.openHandles==0);return
  }
  val rows=JSONArray();var serial=0
  fun f(active:Boolean=true,prepare:Boolean=false,root:Boolean=true,marker:Boolean=true,lock:Boolean=true):Fixture {val base=Files.createDirectory(parent.resolve("case-${++serial}"));permissions(base,"rwx------");return Fixture(base,active,prepare,root,marker,lock)}
  fun test(name:String,work:()->Unit){try{work()}catch(e:Throwable){System.err.println("FAILED: $name (${e.javaClass.simpleName})");throw e};rows.put(name)}
  test("missing root inspect absent and lease fails without private create"){val f=f(root=false);check(f.files.inspectExisting().state==FoundationDeepLinkInboxFilesV1.State.ABSENT);blocked{f.files.withExistingLease{error("PRIVATE")}};check(!Files.exists(f.backend.dir));f.assertClosed()}
  for(which in listOf("lock","marker"))test("missing $which remains incomplete no implicit init"){val f=if(which=="lock")f(lock=false)else f(marker=false);check(f.files.inspectExisting().state==FoundationDeepLinkInboxFilesV1.State.INCOMPLETE);val before=f.backend.names().toSet();blocked{f.files.withExistingLease{}};check(f.backend.names().toSet()==before);f.assertClosed()}
  test("marker wrong expected UUID is blocked without mutation"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION,"22222222-2222-4222-8222-222222222222".toByteArray());blocked{f.files.inspectExisting()};blocked{f.files.withExistingLease{}};f.assertClosed()}
  test("marker length is exact36"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION,byteArrayOf(1));blocked{f.files.inspectExisting()}}
  test("lock length must remain zero"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.LOCK,byteArrayOf(1));blocked{f.files.withExistingLease{}};check(f.read(FoundationDeepLinkInboxFilesV1.Slot.LOCK).size==1)}
  test("only marker lock no payload is incomplete no mutation"){val f=f(active=false);check(f.files.inspectExisting().state==FoundationDeepLinkInboxFilesV1.State.INCOMPLETE);blocked{f.files.withExistingLease{}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE)))}
  test("temp-only payload is incomplete and retained"){val f=f(active=false);f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));check(f.files.inspectExisting().state==FoundationDeepLinkInboxFilesV1.State.INCOMPLETE);blocked{f.files.withExistingLease{}};check(f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP).contentEquals(byteArrayOf(9)))}
  test("active grants physical RW lease and exact observed marker"){val f=f();f.files.withExistingLease{check(it.access==FoundationDeepLinkInboxFilesV1.Access.READ_WRITE&&it.installationObserved()==S.inboxInstallation&&it.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)!!.bytes().contentEquals(byteArrayOf(1,2,3)))};f.assertClosed()}
  test("formal prepare-only grants physical read-only lease"){val f=f(active=false,prepare=true);check(f.files.inspectExisting().access==FoundationDeepLinkInboxFilesV1.Access.READ_ONLY);f.files.withExistingLease{check(it.access==FoundationDeepLinkInboxFilesV1.Access.READ_ONLY);check(it.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)==null);check(it.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)!!.bytes().size==3);check(it.inventory().bytes==39L)};f.assertClosed()}
  for(op in listOf("preflight","create","publish","sync","remove","syncParent"))test("prepare-only rejects $op before mutating backend"){val f=f(active=false,prepare=true);f.files.withExistingLease{l->val before=f.backend.events.size;blocked{when(op){"preflight"->l.preflightTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,1);"create"->l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9));"publish"->l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),null);"sync"->l.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE,byteArrayOf(4,5,6));"remove"->l.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,byteArrayOf(4,5,6));else->l.syncParent()}};check(f.backend.events.size==before)};check(f.read(FoundationDeepLinkInboxFilesV1.Slot.PREPARE).size==3);f.assertClosed()}
  test("RO lease cannot upgrade if active appears"){val f=f(active=false,prepare=true);blocked{f.files.withExistingLease{l->f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,byteArrayOf(1));blocked{l.checkpoint()}}};f.assertClosed()}
  test("RW lease cannot survive active disappearance"){val f=f();blocked{f.files.withExistingLease{l->Files.delete(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE));blocked{l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP)));f.assertClosed()}
  test("unknown sibling is rejected and never deleted"){val f=f();Files.write(f.backend.dir.resolve("unknown.part"),byteArrayOf(1));blocked{f.files.inspectExisting()};check(Files.exists(f.backend.dir.resolve("unknown.part")))}
  test("subdirectory is not allowed leaf"){val f=f();Files.createDirectory(f.backend.dir.resolve("nested"));blocked{f.files.withExistingLease{}}}
  test("symlink leaf is rejected before read"){val f=f();Files.delete(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE));Files.createSymbolicLink(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE),f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION));blocked{f.files.withExistingLease{}}}
  test("hardlink leaf is rejected nlink2"){val f=f();Files.createLink(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP),f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE));blocked{f.files.withExistingLease{}};check(stat(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE))!!.nlink==2L)}
  test("FIFO in fixed leaf is rejected before blocking read"){val f=f();Files.delete(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE));val p=ProcessBuilder("/usr/bin/mkfifo",f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE).toString()).start();check(p.waitFor()==0);permissions(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE),"rw-------");blocked{f.files.withExistingLease{}}}
  for(mode in listOf("rw-r--r--","rw-rw----","r--------"))test("wrong leaf mode $mode blocked"){val f=f();permissions(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE),mode);blocked{f.files.withExistingLease{}}}
  for(mode in listOf("rwxrwxrwx","rwxr-xr-x","rwx--x--x"))test("private root mode $mode blocked"){val f=f();permissions(f.backend.dir,mode);blocked{f.files.withExistingLease{}}}
  test("root symlink to private same-owner directory is rejected"){val f=f();val old=f.backend.base.resolve("moved");Files.move(f.backend.dir,old);Files.createSymbolicLink(f.backend.dir,old);blocked{f.files.withExistingLease{}}}
  test("modeled wrong UID is not accepted as actual app owner"){val f=f();f.backend.changedNode={s,n->if(s==FoundationDeepLinkInboxFilesV1.Slot.ACTIVE)n.copy(identity=n.identity.copy(uid=n.identity.uid+1))else n};blocked{f.files.withExistingLease{}}}
  test("modeled special bits in file fullmode are rejected"){val f=f();f.backend.changedNode={s,n->if(s==FoundationDeepLinkInboxFilesV1.Slot.ACTIVE)n.copy(identity=n.identity.copy(mode=n.identity.mode or 2048))else n};blocked{f.files.withExistingLease{}}}
  test("same-name private parent replacement detected after native callback"){val f=f();blocked{f.files.withExistingLease{Files.move(f.backend.dir,f.backend.base.resolve("old"));Files.createDirectory(f.backend.dir,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))}};f.assertClosed()}
  test("same inode chmod during callback invalidates finally"){val f=f();blocked{f.files.withExistingLease{permissions(f.backend.dir,"rwxr-xr-x")}};f.assertClosed()}
  for(field in listOf("gid","dev","ino","mode"))test("modeled parent $field mutation is detected"){val f=f();blocked{f.files.withExistingLease{f.backend.changedRoot={r->r.copy(directory=when(field){"gid"->r.directory.copy(gid=r.directory.gid+1);"dev"->r.directory.copy(dev=r.directory.dev+1);"ino"->r.directory.copy(ino=r.directory.ino+1);else->r.directory.copy(mode=r.directory.mode or 1024)})}}};f.assertClosed()}
  test("lock inode replacement is detected under held old channel"){val f=f();blocked{f.files.withExistingLease{Files.move(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.LOCK),f.backend.base.resolve("old-lock"));f.put(FoundationDeepLinkInboxFilesV1.Slot.LOCK,ByteArray(0))}};f.assertClosed()}
  test("marker loss during callback cannot seed a replacement"){val f=f();blocked{f.files.withExistingLease{Files.delete(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION))}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION)));f.assertClosed()}
  test("lease escaped after success is invalid with zero backend IO"){val f=f();var escaped:FoundationDeepLinkInboxFilesV1.ExistingLease?=null;f.files.withExistingLease{escaped=it};val n=f.backend.events.size;blocked{escaped!!.inventory()};blocked{escaped!!.syncParent()};check(n==f.backend.events.size);f.assertClosed()}
  test("lease escaped after private exception invalidates without cause"){val f=f();var escaped:FoundationDeepLinkInboxFilesV1.ExistingLease?=null;blocked{f.files.withExistingLease{escaped=it;error("PRIVATE_PAYLOAD_SENTINEL")}};val n=f.backend.events.size;blocked{escaped!!.checkpoint()};check(n==f.backend.events.size);f.assertClosed()}
  test("lease cross-thread fails before backend IO"){val f=f();f.files.withExistingLease{l->val n=f.backend.events.size;val rejected=AtomicBoolean();val t=Thread{try{l.checkpoint()}catch(_:FoundationDeepLinkInboxFilesV1.Blocked){rejected.set(true)}};t.start();t.join();check(rejected.get()&&n==f.backend.events.size)};f.assertClosed()}
  test("same-root same-thread reentry rejects without second lock or IO"){val f=f();val other=FoundationDeepLinkInboxFilesV1.forNativeTesting(S,f.backend);f.files.withExistingLease{val n=f.backend.events.size;blocked{other.withExistingLease{}};check(n==f.backend.events.size)};f.assertClosed()}
  test("same-root second thread fails busy before IO then owner-outside retry succeeds"){val f=f();val start=CountDownLatch(1);val acquired=AtomicBoolean();val rejected=AtomicBoolean();var worker:Thread?=null;f.files.withExistingLease{val n=f.backend.events.size;worker=Thread{start.countDown();try{FoundationDeepLinkInboxFilesV1.forNativeTesting(S,f.backend).withExistingLease{acquired.set(true)}}catch(e:FoundationDeepLinkInboxFilesV1.Blocked){check(e.message=="E_INBOX_STORAGE_BLOCKED"&&e.cause==null);rejected.set(true)}};worker!!.start();check(start.await(2,TimeUnit.SECONDS));worker!!.join(1000);check(!worker!!.isAlive&&rejected.get()&&!acquired.get()&&n==f.backend.events.size&&f.backend.openHandles==1)};FoundationDeepLinkInboxFilesV1.forNativeTesting(S,f.backend).withExistingLease{acquired.set(true)};check(acquired.get());f.assertClosed()}
  test("observation bytes are isolated and string is private"){val f=f();f.files.withExistingLease{val a=it.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)!!;a.bytes().fill(99);check(a.bytes().contentEquals(byteArrayOf(1,2,3)));check(!a.toString().contains(S.inboxInstallation))};f.assertClosed()}
  test("nullable data read is only missing; all reads do not fsync"){val f=f();f.files.withExistingLease{val n=f.backend.events.size;check(it.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)==null);it.inventory();check(f.backend.events.drop(n).none{e->e.startsWith("before-sync")||e.startsWith("before-directory-sync")})};f.assertClosed()}
  test("write new temp short-write loop readback and parent sync"){val f=f();val raw=ByteArray(101){it.toByte()};f.files.withExistingLease{l->val a=l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,raw);check(a.bytes().contentEquals(raw));check(f.backend.events.count{it=="short-write:ACTIVE_TEMP"}==6);check(f.backend.events.contains("after-directory-sync"))};f.assertClosed()}
  test("temp conflict never truncates or replaces even same bytes"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));f.files.withExistingLease{blocked{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}};check(f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP).contentEquals(byteArrayOf(9)));f.assertClosed()}
  for(kind in listOf(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,FoundationDeepLinkInboxFilesV1.Temp.PREPARE))test("leaf $kind exact limit writes, plus one invalid before creation"){val f=f();val bytes=ByteArray(kind.temporary.limit){3};f.files.withExistingLease{l->l.writeExclusiveTemp(kind,bytes);invalid{l.writeExclusiveTemp(if(kind==FoundationDeepLinkInboxFilesV1.Temp.ACTIVE)FoundationDeepLinkInboxFilesV1.Temp.PREPARE else FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,ByteArray(if(kind==FoundationDeepLinkInboxFilesV1.Temp.ACTIVE)FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT+1 else FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT+1))}};check(f.read(kind.temporary).size==bytes.size);f.assertClosed()}
  test("zero incoming bytes are invalid with no temp creation"){val f=f();f.files.withExistingLease{invalid{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,ByteArray(0))}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP)));f.assertClosed()}
  test("root exact4MiB counts marker and existing formal plus temp"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,ByteArray(FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.PREPARE,ByteArray(FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,ByteArray(FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT));val incoming=(FoundationDeepLinkInboxFilesV1.ROOT_LIMIT-36-2*FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT-FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT).toInt();f.files.withExistingLease{l->val p=l.preflightTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,incoming);check(p.peakBytes==FoundationDeepLinkInboxFilesV1.ROOT_LIMIT);l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,ByteArray(incoming));check(l.inventory().bytes==FoundationDeepLinkInboxFilesV1.ROOT_LIMIT)};f.assertClosed()}
  test("root quota plus1 rejects before first new write"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,ByteArray(FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.PREPARE,ByteArray(FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,ByteArray(FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT));val incoming=(FoundationDeepLinkInboxFilesV1.ROOT_LIMIT-36-2*FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT-FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT+1).toInt();f.files.withExistingLease{l->capacity{l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,ByteArray(incoming))}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.PREPARE_TEMP)));f.assertClosed()}
  test("full four-slot physical inventory exceeds4MiB and preserves all files"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,ByteArray(FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,ByteArray(FoundationDeepLinkInboxFilesV1.ACTIVE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.PREPARE,ByteArray(FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT));f.put(FoundationDeepLinkInboxFilesV1.Slot.PREPARE_TEMP,ByteArray(FoundationDeepLinkInboxFilesV1.PREPARE_LIMIT));capacity{f.files.inspectExisting()};check(f.backend.names().size==6)}
  test("available incoming+64KiB exact admits and minus1 capacity rejects"){val f=f();f.backend.availableBytes=FoundationDeepLinkInboxFilesV1.HEADROOM+1;f.files.withExistingLease{it.preflightTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,1)};f.backend.availableBytes=FoundationDeepLinkInboxFilesV1.HEADROOM;f.files.withExistingLease{capacity{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP)));f.assertClosed()}
  for(point in listOf("created:ACTIVE_TEMP","short-write:ACTIVE_TEMP","before-file-sync:ACTIVE_TEMP","after-file-sync:ACTIVE_TEMP","before-directory-sync","after-directory-sync"))test("unknown $point preserves sole temp and invalidates lease"){val f=f();f.backend.hook={if(it==point)error("PRIVATE_IO_SENTINEL")};blocked{f.files.withExistingLease{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9,8,7))}};check(Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP)));f.assertClosed()}
  test("modeled ENOSPC after create keeps temp, not reset success"){val f=f();f.backend.hook={if(it=="created:ACTIVE_TEMP")throw java.io.IOException("MODEL_ENOSPC_PRIVATE")};blocked{f.files.withExistingLease{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}};check(Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP)));f.assertClosed()}
  test("exact publish replaces only expected old active and removes temp"){val f=f();f.files.withExistingLease{l->l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9));val p=l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3));check(p.bytes().contentEquals(byteArrayOf(9)));check(l.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP)==null)};f.assertClosed()}
  test("publish wrong old bytes does not rename"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));f.files.withExistingLease{blocked{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(0))}};check(f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE).contentEquals(byteArrayOf(1,2,3)));check(f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP).contentEquals(byteArrayOf(9)));f.assertClosed()}
  test("publish wrong temp bytes does not rename"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));f.files.withExistingLease{blocked{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(8),byteArrayOf(1,2,3))}};check(f.backend.events.none{it=="before-rename"});f.assertClosed()}
  test("prepare publish with expected absent and replay explicitly fsync formal and parent"){val f=f();f.files.withExistingLease{l->l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,byteArrayOf(8));l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,byteArrayOf(8),null);val n=f.backend.events.size;l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,byteArrayOf(8),null);check(f.backend.events.drop(n).contains("before-sync:PREPARE")&&f.backend.events.drop(n).contains("before-directory-sync"))};f.assertClosed()}
  for(point in listOf("before-rename","after-rename","before-sync:ACTIVE","after-sync:ACTIVE"))test("publish exception $point preserves exact temp or formal without rollback"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));f.backend.hook={if(it==point)error("PRIVATE_RENAME_SENTINEL")};blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}};check(Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP))||f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE).contentEquals(byteArrayOf(9)));f.assertClosed()}
  test("rename succeeded dirs sync unknown then fresh instance exact replay retries fsync"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));var renamed=false;f.backend.hook={if(it=="after-rename")renamed=true;if(renamed&&it=="before-directory-sync")error("PRIVATE_DIR_UNKNOWN")};blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP))&&f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE).contentEquals(byteArrayOf(9)));f.backend.hook=null;val n=f.backend.events.size;FoundationDeepLinkInboxFilesV1.forNativeTesting(S,f.backend).withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))};check(f.backend.events.drop(n).contains("before-sync:ACTIVE")&&f.backend.events.drop(n).contains("before-directory-sync"));f.assertClosed()}
  test("syncExact readback requires actual exact file not matching size only"){val f=f();f.files.withExistingLease{blocked{it.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE,byteArrayOf(9,8,7))}};check(f.backend.events.none{it=="before-sync:ACTIVE"});f.assertClosed()}
  test("syncExact formal does not rewrite ciphertext"){val f=f();val before=stat(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE))!!;f.files.withExistingLease{it.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE,byteArrayOf(1,2,3))};check(before==stat(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE)));f.assertClosed()}
  test("remove wrong exact data never unlinks"){val f=f(prepare=true);f.files.withExistingLease{blocked{it.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,byteArrayOf(9))}};check(f.read(FoundationDeepLinkInboxFilesV1.Slot.PREPARE).size==3);f.assertClosed()}
  test("unlink succeeded sync unknown then absent retry still syncs bound parent"){val f=f(prepare=true);var removed=false;f.backend.hook={if(it=="after-remove:PREPARE")removed=true;if(removed&&it=="before-directory-sync")error("PRIVATE_UNLINK_UNKNOWN")};blocked{f.files.withExistingLease{it.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,byteArrayOf(4,5,6))}};check(!Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.PREPARE)));f.backend.hook=null;val n=f.backend.events.size;f.files.withExistingLease{it.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,byteArrayOf(4,5,6))};check(f.backend.events.drop(n).contains("before-directory-sync"));f.assertClosed()}
  test("same-parent replacement at rename hook is detected not claimed zero side effects"){val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9));f.backend.hook={if(it=="after-rename"){f.backend.hook=null;Files.move(f.backend.dir,f.backend.base.resolve("old"));Files.createDirectory(f.backend.dir,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))}};blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}};check(Files.readAllBytes(f.backend.base.resolve("old/inbox.enc")).contentEquals(byteArrayOf(9)));f.assertClosed()}
  test("read failure is not converted to nullable missing"){val f=f();f.backend.hook={if(it=="read:ACTIVE")throw java.io.IOException("PRIVATE_READ_DENIED")};blocked{f.files.withExistingLease{it.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)}};f.assertClosed()}
  test("read same-size payload alteration during read is detected by expected bytes when syncExact"){val f=f();f.backend.hook={if(it=="read-complete:ACTIVE"){f.backend.hook=null;f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,byteArrayOf(9,8,7))}};f.files.withExistingLease{blocked{it.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE,byteArrayOf(1,2,3))}};f.assertClosed()}
  test("actual host symlink swap before read rejects instead of following"){val f=f();f.backend.hook={if(it=="read:ACTIVE"){f.backend.hook=null;Files.delete(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE));Files.createSymbolicLink(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE),f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.INSTALLATION))}};blocked{f.files.withExistingLease{it.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)}};f.assertClosed()}
  test("file gid metadata change model cannot pass stable readback"){val f=f();var changed=false;f.backend.hook={if(it=="read-complete:ACTIVE")changed=true};f.backend.changedNode={s,x->if(s==FoundationDeepLinkInboxFilesV1.Slot.ACTIVE&&changed)x.copy(identity=x.identity.copy(gid=x.identity.gid+1))else x};blocked{f.files.withExistingLease{it.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)}};f.assertClosed()}
  // Real namespace replacements between named guards; not a syscall ABA proof.
  fun replace(f:Fixture,slot:FoundationDeepLinkInboxFilesV1.Slot,raw:ByteArray){
    val old=stat(f.backend.path(slot))!!
    Files.move(f.backend.path(slot),f.backend.base.resolve("retained-"+slot.name))
    f.put(slot,raw)
    check(stat(f.backend.path(slot))!!.identity.ino!=old.identity.ino)
  }
  for(sameBytes in listOf(true,false)){
    val label=if(sameBytes)"same bytes new inode" else "different bytes new inode"
    for(point in listOf("before-sync:ACTIVE","after-sync:ACTIVE","before-directory-sync","after-directory-sync"))test("syncExact binds first inode: $label at $point"){
      val f=f();f.backend.hook={if(it==point){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,if(sameBytes)byteArrayOf(1,2,3)else byteArrayOf(9,8,7))}}
      blocked{f.files.withExistingLease{it.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE,byteArrayOf(1,2,3))}};f.assertClosed()
    }
    for(point in listOf("before-sync:ACTIVE_TEMP","after-sync:ACTIVE_TEMP","before-directory-sync","after-directory-sync","before-rename"))test("publish binds original temp inode: $label at $point"){
      val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9))
      f.backend.hook={if(it==point){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,if(sameBytes)byteArrayOf(9)else byteArrayOf(8))}}
      blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}}
      check(f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE).contentEquals(byteArrayOf(1,2,3)));f.assertClosed()
    }
    for(point in listOf("before-directory-sync","before-rename"))test("publish binds original old formal inode: $label at $point"){
      val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9))
      f.backend.hook={if(it==point){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,if(sameBytes)byteArrayOf(1,2,3)else byteArrayOf(7,8,9))}}
      blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}}
      check(f.read(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP).contentEquals(byteArrayOf(9)));f.assertClosed()
    }
    for(point in listOf("after-rename","before-sync:ACTIVE","after-sync:ACTIVE"))test("publish formal must remain original temp inode: $label at $point"){
      val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9))
      f.backend.hook={if(it==point){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,if(sameBytes)byteArrayOf(9)else byteArrayOf(8))}}
      blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}};f.assertClosed()
    }
    for(point in listOf("before-sync:ACTIVE","after-sync:ACTIVE","before-directory-sync","after-directory-sync"))test("formal replay binds first formal inode: $label at $point"){
      val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,byteArrayOf(9))
      f.backend.hook={if(it==point){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,if(sameBytes)byteArrayOf(9)else byteArrayOf(8))}}
      blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),byteArrayOf(1,2,3))}};f.assertClosed()
    }
    test("remove binds original inode before unlink: $label"){
      val f=f(prepare=true);f.backend.hook={if(it=="before-remove:PREPARE"){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.PREPARE,if(sameBytes)byteArrayOf(4,5,6)else byteArrayOf(7,8,9))}}
      blocked{f.files.withExistingLease{it.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,byteArrayOf(4,5,6))}};check(Files.exists(f.backend.path(FoundationDeepLinkInboxFilesV1.Slot.PREPARE)));f.assertClosed()
    }
    test("new temp write readback binds first inode across parent sync: $label"){
      val f=f();f.backend.hook={if(it=="before-directory-sync"){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,if(sameBytes)byteArrayOf(9)else byteArrayOf(8))}}
      blocked{f.files.withExistingLease{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}};f.assertClosed()
    }
  }
  for(point in listOf("before-directory-sync","after-directory-sync"))test("remove absence stays bound across parent sync at $point"){
    val f=f(prepare=true);f.backend.hook={if(it==point){f.backend.hook=null;f.put(FoundationDeepLinkInboxFilesV1.Slot.PREPARE,byteArrayOf(4,5,6))}}
    blocked{f.files.withExistingLease{it.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,byteArrayOf(4,5,6))}};f.assertClosed()
  }
  test("formal replay cannot accept a temp appearing during sync"){
    val f=f();f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE,byteArrayOf(9));f.backend.hook={if(it=="after-sync:ACTIVE"){f.backend.hook=null;f.put(FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9))}}
    blocked{f.files.withExistingLease{it.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9),null)}};f.assertClosed()
  }
  test("new temp backend initial inode rejects same bytes replacement before returning"){
    val f=f();f.backend.hook={if(it=="after-file-sync:ACTIVE_TEMP"){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9))}}
    blocked{f.files.withExistingLease{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}};f.assertClosed()
  }
  test("new temp first read cannot discard backend original fd node"){
    val f=f();var created=false;f.backend.hook={if(it=="after-file-sync:ACTIVE_TEMP")created=true;if(created&&it=="lock-checkpoint"){f.backend.hook=null;replace(f,FoundationDeepLinkInboxFilesV1.Slot.ACTIVE_TEMP,byteArrayOf(9))}}
    blocked{f.files.withExistingLease{it.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,byteArrayOf(9))}};f.assertClosed()
  }
  test("scope app and platform mismatch reject before backend IO"){val f=f();for(s in listOf(S.copy(appId="com.other"),S.copy(platform="ios"),S.copy(inboxInstallation="bad"))){val n=f.backend.events.size;invalid{FoundationDeepLinkInboxFilesV1.forNativeTesting(s,f.backend)};check(n==f.backend.events.size)}}
  print(JSONObject().put("passed",rows.length()).put("cases",rows).put("runtime","actual-new-TU/JVM-host-FS-FileChannel;AndroidBackend-SDK-only").put("syntheticContextScopeAndUidModel",true).put("realHostFilesystemAndOSFileLocks",true).put("androidBackendExecuted",false).put("cryptoOrSessionAuthority",false).put("readOnlyPrepareOnlyEnforced",true))
}
