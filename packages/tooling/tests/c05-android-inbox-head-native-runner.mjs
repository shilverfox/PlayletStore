import { deepLinkAndroidRelativeSource, deepLinkKotlinClass } from "./deeplink-native-sources.mjs";
/** Complete real production20TU compiler + host POSIX/JCA harness. Only
 * KeyStore and Android fd metadata are modeled. No ART/OS rollback claim. */
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {spawnSync} from '../../foundation-native-session/tests/native-port-process.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ROOT,OLD_SOURCES,NEW_SOURCES,environment as baseEnvironment,hash} from './c05-android-inbox-prepared-native-runner.mjs';
export {ROOT,hash};
export const NEW_HEAD_SOURCES=['Namespace','HeadProvider','HeadWriter','HeadBootstrap','ExistingLoader'].map(n=>deepLinkAndroidRelativeSource('FoundationDeepLinkInbox'+n+'V1.kt'));
export const SOURCES=[...new Set([...OLD_SOURCES,...NEW_SOURCES,...NEW_HEAD_SOURCES])];
// Current head implementations also link the Store V2 codec dependencies.
export const DEPENDENCY_SOURCES=['Codec','Crypto','PreparedCodec','PreparedCrypto'].map(n=>deepLinkAndroidRelativeSource('FoundationDeepLinkInboxStore'+n+'V2.kt'));
const EXTRA=String.raw`
private typealias HP=FoundationDeepLinkInboxHeadProviderV1
private typealias HW=FoundationDeepLinkInboxHeadWriterV1
private typealias HB=FoundationDeepLinkInboxHeadBootstrapV1
private typealias NS=FoundationDeepLinkInboxNamespaceV1
private class HeadKeys(val old:OsKeys,val events:Events):FoundationDeepLinkInboxHeadWriterV1.Backend{
 var creates=0;var deletes=0;var enumeration=0;var namesOverride:List<String>?=null
 var onAliases:(()->Unit)?=null;var transform:((String,FoundationDeepLinkInboxKeyProviderV1.StoredKey)->FoundationDeepLinkInboxKeyProviderV1.StoredKey)?=null
 override fun aliases():java.util.Enumeration<String>{enumeration++;onAliases?.invoke();return Collections.enumeration(namesOverride?:old.values.keys.toList())}
 override fun load(alias:String):FoundationDeepLinkInboxKeyProviderV1.StoredKey?{val s=old.load(alias)?:return null;return transform?.invoke(alias,s)?:s}
 override fun createHeadKey(alias:String){events.point("head-create-before");old.create(alias,false);creates++;events.point("head-create-after")}
 override fun deleteHeadKey(alias:String){events.point("head-delete-before");check(old.values.remove(alias)!=null);deletes++;events.point("head-delete-after")}
}
private class HeadFilesBackend(private val f:HostFiles):FoundationDeepLinkInboxFilesV1.Backend by ExistingFilesBackend(f){
 private fun leaf(s:FoundationDeepLinkInboxFilesV1.Slot)=FoundationDeepLinkInboxBootstrapFilesV1.Leaf.values().first{it.directory==FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX&&it.leaf==s.leaf}
 private fun convert(n:FoundationDeepLinkInboxBootstrapFilesV1.Node)=FoundationDeepLinkInboxFilesV1.Node(FoundationDeepLinkInboxFilesV1.Identity(n.dev,n.ino,n.uid,n.gid,n.mode),n.links,n.bytes)
 override fun createTemp(slot:FoundationDeepLinkInboxFilesV1.Slot,raw:ByteArray)=convert(f.create(leaf(slot),raw))
 override fun rename(from:FoundationDeepLinkInboxFilesV1.Slot,to:FoundationDeepLinkInboxFilesV1.Slot,expectedSource:FoundationDeepLinkInboxFilesV1.Node,expectedTarget:FoundationDeepLinkInboxFilesV1.Node?){
  check(stat(from)==expectedSource&&stat(to)==expectedTarget);f.events.point("head-rename-before");Files.move(f.file(leaf(from)),f.file(leaf(to)),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);check(stat(from)==null&&stat(to)==expectedSource);f.events.point("head-rename-after")
 }
 override fun syncFile(slot:FoundationDeepLinkInboxFilesV1.Slot,expectedNode:FoundationDeepLinkInboxFilesV1.Node){val n=f.stat(leaf(slot))!!;check(convert(n)==expectedNode);f.syncFile(leaf(slot),n)}
 override fun syncDirectory()=f.syncDirectory(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)
 override fun remove(slot:FoundationDeepLinkInboxFilesV1.Slot,expectedNode:FoundationDeepLinkInboxFilesV1.Node){check(stat(slot)==expectedNode);f.events.point("head-remove-before");Files.delete(f.file(leaf(slot)));check(stat(slot)==null);f.events.point("head-remove-after")}
}
private class HeadFixture(parent:Path,name:String){
 val f=Fixture(parent,name);val keys=HeadKeys(f.keys,f.events)
 fun seed()=HB.forNativeTesting(app,keys,f.files).seedInitialOrResume()
 fun writer()=HW.forNativeTesting(app,keys,HeadFilesBackend(f.files))
 fun loader()=FoundationDeepLinkInboxExistingLoaderV1.forNativeTesting(app,keys,HeadFilesBackend(f.files))
 fun observe()=HP.forNativeTesting(app,keys).observeExisting()
 fun scope()=FoundationDeepLinkInboxCodecV1.Scope(app,observe().snapshot().installation!!,"android")
 fun io()=FoundationDeepLinkInboxFilesV1.forNativeTesting(scope(),HeadFilesBackend(f.files))
 fun initialize(){f.owner().initializeOrResume()}
 fun reset(){f.events.recorded.clear();f.events.count=0;f.events.cut=null}
 fun headAliases()=f.keys.values.keys.filter{it.startsWith(NS.base(app)+".head.")}
 fun closed(){f.closed()}
 fun namespace()=f.keys.values.keys.sorted()
 fun prepared(version:Long=2):Pair<ByteArray,ByteArray>{
   val before=f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!
   val key=f.keys.values.getValue(NS.base(app)+".aes."+scope().inboxInstallation).handle
   val old=FoundationDeepLinkInboxCryptoV1.openActive(before,scope(),key).ledger();old.put("version",version)
   val after=FoundationDeepLinkInboxCryptoV1.sealActive(old,scope(),key)
   val raw=FoundationDeepLinkInboxPreparedCryptoV1.sealPrepared(before,after,scope(),java.util.UUID.randomUUID().toString(),key)
   io().withExistingLease{l->l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,raw);l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,raw,null)}
   return Pair(raw,after)
 }
 fun publish(after:ByteArray){io().withExistingLease{l->val before=l.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)!!.bytes();l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,after);l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,after,before)}}
 fun clear(raw:ByteArray){io().withExistingLease{it.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE,raw)}}
}
private fun rejectHead(work:()->Unit){var failed=false;try{work()}catch(e:Exception){check(e is FoundationDeepLinkInboxHeadProviderV1.Blocked||e is FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired||e is FoundationDeepLinkInboxHeadProviderV1.Unknown||e is FoundationDeepLinkInboxHeadProviderV1.Capacity||e is FoundationDeepLinkInboxKeyProviderV1.DiscoveryLimit);check(e.cause==null&&!e.toString().contains("SENTINEL"));failed=true};check(failed)}
private fun expectHead(code:String,work:()->Unit){var caught=false;try{work()}catch(e:Exception){check(e.message==code&&e.cause==null);caught=true};check(caught)}
private class BrokenMacKey:javax.crypto.SecretKey{override fun getAlgorithm()="HmacSHA256";override fun getFormat()="RAW";override fun getEncoded():ByteArray=throw IllegalStateException("SENTINEL")}
private fun maximumRun(parent:Path,fixturePath:String){
 val vectors=JSONObject(java.io.File(fixturePath).readText());val v=vectors.getJSONArray("positives").getJSONObject(6);val sc=v.getJSONObject("scope")
 val publicScope=FoundationDeepLinkInboxCodecV1.Scope(sc.getString("appId"),sc.getString("inboxInstallation"),"android")
 val publicKey=SecretKeySpec(ByteArray(32){it.toByte()},"AES")
 val candidate=FoundationDeepLinkInboxPreparedCryptoV1.openPrepared(java.util.Base64.getDecoder().decode(v.getString("frameBase64")),publicScope,publicKey).candidateLedger()
 val f=HeadFixture(parent,"maximum");f.initialize();f.seed();val scope=f.scope();check(app.length==256)
 candidate.put("appId",app).put("inboxInstallation",scope.inboxInstallation)
 fun prepare(ledger:JSONObject):Pair<ByteArray,ByteArray>{
  val key=f.f.keys.values.getValue(NS.base(app)+".aes."+scope.inboxInstallation).handle
  val before=f.f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!
  val after=FoundationDeepLinkInboxCryptoV1.sealActive(ledger,scope,key)
  val raw=FoundationDeepLinkInboxPreparedCryptoV1.sealPrepared(before,after,scope,java.util.UUID.randomUUID().toString(),key)
  f.io().withExistingLease{l->l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,raw);l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.PREPARE,raw,null)}
  return Pair(raw,after)
 }
 val (firstRaw,firstAfter)=prepare(candidate);f.writer().withExistingWritable{it.advancePrepared()};f.publish(firstAfter);f.writer().withExistingWritable{it.collectPredecessor()};f.clear(firstRaw)
 check(f.loader().loadExisting().canonicalBytes().size==524288)
 candidate.put("version",3);val (raw,after)=prepare(candidate);check(raw.size==1049114&&after.size==524326)
 f.writer().withExistingWritable{it.advancePrepared()}
 var peak=0L
 f.io().withExistingLease{l->val old=l.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)!!.bytes();l.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,after);peak=l.inventory().bytes;check(peak==2097802L);l.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE,after,old)}
 f.writer().withExistingWritable{it.collectPredecessor()};f.clear(raw);val result=f.loader().loadExisting();check(result.version==3L&&result.canonicalBytes().size==524288)
 val bad=vectors.getJSONArray("negatives");var plus:ByteArray?=null;for(i in 0 until bad.length())if(bad.getJSONObject(i).getString("id")=="real-ledger-maximum-plus1")plus=java.util.Base64.getDecoder().decode(bad.getJSONObject(i).getString("frameBase64"))
 check(plus!!.size==1049115);val path=f.f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE);Files.write(path,plus,StandardOpenOption.CREATE_NEW);Files.setPosixFilePermissions(path,PosixFilePermissions.fromString("rw-------"));val beforeDisk=f.f.disk();val ns=f.namespace();var rejected=false
 try{f.writer().withExistingWritable{it.advancePrepared()}}catch(_:FoundationDeepLinkInboxHeadProviderV1.Capacity){rejected=true};check(rejected&&beforeDisk==f.f.disk()&&ns==f.namespace());f.closed()
 print(JSONObject().put("ledgerBytes",524288).put("bothActiveFrames",524326).put("preparedFrameBytes",raw.size).put("realFsCandidateTempPeak",peak).put("ordinaryCurrentVersion",result.version).put("plus1PreparedBytes",plus.size).put("plus1RejectedPreserved",true).put("androidARTExecuted",false).put("androidKeyStoreExecuted",false))
}
fun main(args:Array<String>){
 val parent=Path.of(args[0]);Files.createDirectories(parent)
 if(args.size>1&&args[1]=="--child-lock"){
  val files=HostFiles(parent,Events());println("attempting");System.out.flush()
  files.locked(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.LOCK,files.directory(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)!!.copy(links=0,bytes=0)){println("acquired")};check(files.handles==0);return
 }
 if(args.size>1&&args[1]=="--maximum"){maximumRun(parent,args[2]);return}
 val vectors=JSONObject(java.io.File(args[1]).readText());val rows=JSONArray();var serial=0
 fun row(name:String,work:()->Unit){try{work()}catch(e:Throwable){System.err.println("FAILED "+name+" ("+e.javaClass.simpleName+")");throw e};rows.put(name)}
 val template=HeadFixture(parent,"initial-template");template.initialize();template.closed()
 // Clone one actually initialized synthetic image; every seed performs its own
 // real sync/readback. This fixture is not an OS KeyStore provisioning claim.
 fun fresh(seed:Boolean=true):HeadFixture{
  val f=HeadFixture(parent,"head-"+(serial++));Files.walk(template.f.base).use{paths->paths.filter{it!=template.f.base}.forEach{source->
   val target=f.f.base.resolve(template.f.base.relativize(source));if(Files.isDirectory(source,*nofollow))Files.createDirectory(target,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))else{Files.copy(source,target);Files.setPosixFilePermissions(target,PosixFilePermissions.fromString("rw-------"))}
  }};f.f.keys.values.putAll(template.f.keys.values);f.f.keys.creates=5
  if(seed)f.seed();f.reset();return f
 }
 fun child(f:HeadFixture)=ProcessBuilder(System.getProperty("java.home")+"/bin/java","-cp",System.getProperty("java.class.path"),"${deepLinkKotlinClass('HeadRunnerKt')}",f.f.base.toString(),"--child-lock").start()
 fun finish(p:Process){check(p.waitFor(4000,java.util.concurrent.TimeUnit.MILLISECONDS)&&p.exitValue()==0);p.inputStream.close();p.errorStream.close();p.outputStream.close()}
 val aliases=vectors.getJSONArray("aliases");val all=(0 until aliases.length()).map{aliases.getString(it)};val vectorApp=vectors.getJSONObject("scope").getString("appId")
 val mk=OsKeys(Events());for(a in all)mk.create(a,a.contains(".aes."));val vk=HeadKeys(mk,mk.events)
 val masks=vectors.getJSONArray("masks")
 for(i in 0 until masks.length())row("independent-namespace-mask-$i"){
  val v=masks.getJSONObject(i);vk.namesOverride=all.filterIndexed{j,_->v.getInt("mask") and (1 shl j)!=0}
  val expected=v.getString("expected")
  if(expected=="BLOCKED"){var bad=false;try{NS.observe(vectorApp,vk)}catch(_:FoundationDeepLinkInboxKeyProviderV1.Blocked){bad=true};check(bad)}
  else {val s=NS.observe(vectorApp,vk);check(s.stage().name==expected);check(HP.forNativeTesting(vectorApp,vk).observeExisting().stage().name==expected)}
 }
 val bad=vectors.getJSONArray("invalidSuffixes");val vectorBase=NS.base(vectorApp)
 for(i in 0 until bad.length())row("independent-malformed-suffix-$i"){
  vk.namesOverride=all.take(8)+vectorBase+bad.getString(i)
  var rejected=false;try{NS.observe(vectorApp,vk)}catch(_:FoundationDeepLinkInboxKeyProviderV1.Blocked){rejected=true};check(rejected)
 }
 row("exact249-byte-safe-max-head"){
  val alias=vectors.getString("headMaxAlias");check(alias.length==249);mk.create(alias,false);vk.namesOverride=all.take(7)+alias
  check(NS.observe(vectorApp,vk).heads().single().version==9007199254740991L)
 }
 row("global4096-complete-not-partial-empty"){
  vk.namesOverride=all.take(8)+List(4088){"foreign.$it"};check(NS.observe(vectorApp,vk).total==4096)
  vk.namesOverride=all.take(8)+List(4089){"foreign.$it"};rejectHead{HP.forNativeTesting(vectorApp,vk).observeExisting()}
 }
 row("initial-head-loader-idempotent-zero-effects"){
  val f=fresh();val disk=f.f.disk();val ns=f.namespace();val c=f.loader().loadExisting();check(c.version==1L);c.canonicalBytes().fill(0);c.ledger().put("version",99);check(c.ledger().getLong("version")==1L);f.seed();check(disk==f.f.disk()&&ns==f.namespace()&&f.keys.creates==3);check(c.toString()=="InboxExistingCurrentObservation(at-read-only-not-authority)");f.closed()
 }
 row("ordinary-unseeded-does-not-initialize"){
  val f=fresh(false);val d=f.f.disk();val n=f.namespace();rejectHead{f.loader().loadExisting()};check(d==f.f.disk()&&n==f.namespace()&&f.keys.creates==0);f.closed()
 }
 row("existing-seed-no-sibling-recreation"){
  val f=fresh(false);Files.delete(f.f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BINDING));Files.delete(f.f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.BOOT_LOCK));Files.delete(f.f.files.dir(FoundationDeepLinkInboxBootstrapFilesV1.Directory.BOOTSTRAP));val d=f.f.disk();rejectHead{f.seed()};check(d==f.f.disk()&&f.keys.creates==0);f.closed()
 }
 row("ready-head-loss-is-not-unseeded"){
  val f=fresh();f.f.keys.values.remove(f.headAliases().single());val n=f.namespace();val d=f.f.disk();rejectHead{f.seed()};rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("S2-head-evidence-blocks-before-bootstrap-private-effects"){
  val f=fresh();val d=f.f.disk();val n=f.namespace();blocked{f.f.owner().initializeOrResume()};check(d==f.f.disk()&&n==f.namespace());f.closed()
 }
 for(slot in listOf(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.MARKER,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.LOCK))row("current-missing-$slot-preserves"){
  val f=fresh();Files.delete(f.f.files.file(slot));val n=f.namespace();val d=f.f.disk();rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("ordinary-complete-cycle-and-bounded-GC"){
  val f=fresh();for(version in 2L..6L){val (raw,after)=f.prepared(version);val d=f.f.disk();expectHead("E_INBOX_RECOVERY_REQUIRED"){f.loader().loadExisting()};f.writer().withExistingWritable{check(it.advancePrepared().version==version)};check(f.headAliases().size==2&&f.f.keys.values.size==9&&d==f.f.disk());rejectHead{f.loader().loadExisting()};f.publish(after);f.writer().withExistingWritable{it.collectPredecessor()};check(f.headAliases().size==1&&f.f.keys.values.size==8);rejectHead{f.loader().loadExisting()};f.clear(raw);check(f.loader().loadExisting().version==version)};check(f.keys.deletes==5);f.closed()
 }
 row("fresh-U4088-refused-before-first-private-create"){
  val f=HeadFixture(parent,"head-"+(serial++));val key=SecretKeySpec(ByteArray(32),"HmacSHA256");val meta=FoundationDeepLinkInboxKeyProviderV1.Metadata("foreign","HmacSHA256",256,1,12,emptyList(),emptyList(),listOf("SHA-256"),false);repeat(4088){f.f.keys.values["foreign.$it"]=FoundationDeepLinkInboxKeyProviderV1.StoredKey(key,meta)};val d=f.f.disk();blocked{f.initialize()};check(f.f.keys.creates==0&&d==f.f.disk());f.closed()
 }
 row("transition-global-quota-no-key-create"){
  val f=fresh();f.prepared();val key=SecretKeySpec(ByteArray(32),"HmacSHA256");val meta=FoundationDeepLinkInboxKeyProviderV1.Metadata("foreign","HmacSHA256",256,1,12,emptyList(),emptyList(),listOf("SHA-256"),false);repeat(4088){f.f.keys.values["foreign.$it"]=FoundationDeepLinkInboxKeyProviderV1.StoredKey(key,meta)};val d=f.f.disk();val n=f.namespace();rejectHead{f.writer().withExistingWritable{it.advancePrepared()}};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("advance-preflights-actual-free-before-key"){
  val f=fresh();val (_,after)=f.prepared();f.f.files.availableBytes=after.size+65535L;val n=f.namespace();val d=f.f.disk();expectHead("E_INBOX_CAPACITY"){f.writer().withExistingWritable{it.advancePrepared()}};check(n==f.namespace()&&d==f.f.disk());f.f.files.availableBytes++;f.writer().withExistingWritable{it.advancePrepared()};check(f.headAliases().size==2);f.closed()
 }
 for(slot in listOf(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.PREPARE_TEMP,FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE_TEMP))row("untrusted-or-partial-$slot-zero-effects"){
  val f=fresh();val p=f.f.files.file(slot);Files.write(p,byteArrayOf(1,2,3),StandardOpenOption.CREATE_NEW);Files.setPosixFilePermissions(p,PosixFilePermissions.fromString("rw-------"));val d=f.f.disk();val n=f.namespace();rejectHead{f.loader().loadExisting()};rejectHead{f.writer().withExistingWritable{it.advancePrepared()}};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("active-after-before-head-invalid-order-preserved"){
  val f=fresh();val (_,after)=f.prepared();f.publish(after);val d=f.f.disk();val n=f.namespace();rejectHead{f.writer().withExistingWritable{it.advancePrepared()}};check(d==f.f.disk()&&n==f.namespace());f.closed()
 }
 row("two-head-without-WAL-not-max-version-selection"){
  val f=fresh();val (raw,_)=f.prepared();f.writer().withExistingWritable{it.advancePrepared()};f.clear(raw);val n=f.namespace();val d=f.f.disk();rejectHead{f.loader().loadExisting()};rejectHead{f.writer().withExistingWritable{it.collectPredecessor()}};check(d==f.f.disk()&&n==f.namespace());f.closed()
 }
 row("prepare-only-RO-no-write-upgrade"){
  val f=fresh();f.prepared();Files.delete(f.f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE));val d=f.f.disk();val n=f.namespace();rejectHead{f.writer().withExistingWritable{it.advancePrepared()}};rejectHead{f.loader().loadExisting()};check(d==f.f.disk()&&n==f.namespace());f.closed()
 }
 row("restored-before-with-after-head-does-not-rollback-or-recreate"){
  val f=fresh();val before=f.f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!;val (_,after)=f.prepared();f.writer().withExistingWritable{it.advancePrepared()};f.publish(after);f.writer().withExistingWritable{it.collectPredecessor()};Files.write(f.f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE),before);val n=f.namespace();f.writer().withExistingWritable{it.advancePrepared()};check(n==f.namespace());rejectHead{f.loader().loadExisting()};f.closed()
 }
 row("GC-before-publish-refused"){
  val f=fresh();f.prepared();f.writer().withExistingWritable{it.advancePrepared()};val n=f.namespace();val d=f.f.disk();rejectHead{f.writer().withExistingWritable{it.collectPredecessor()}};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("writer-thread-and-expired-context-no-side-effect"){
  val f=fresh();f.prepared();var saved:FoundationDeepLinkInboxHeadWriterV1.WriterContext?=null
  f.writer().withExistingWritable{c->saved=c;var failure:Throwable?=null;val t=Thread{try{c.advancePrepared()}catch(e:Throwable){failure=e}};t.start();t.join(1000);check(!t.isAlive&&failure is FoundationDeepLinkInboxHeadProviderV1.Blocked)}
  val n=f.namespace();val d=f.f.disk();rejectHead{saved!!.advancePrepared()};check(n==f.namespace()&&d==f.f.disk());f.writer().withExistingWritable{it.advancePrepared()};f.closed()
 }
 row("same-cross-thread-owner-rejection-keeps-real-kernel-lock"){
  val f=fresh();f.prepared();var process:Process?=null
  f.writer().withExistingWritable{c->
    rejectHead{f.loader().loadExisting()};var err:Throwable?=null;val t=Thread{try{f.writer().withExistingWritable{it.advancePrepared()}}catch(e:Throwable){err=e}};t.start();t.join(1000);check(!t.isAlive&&err is FoundationDeepLinkInboxHeadProviderV1.Blocked)
    process=child(f);check(process!!.inputStream.bufferedReader().readLine()=="attempting");check(!process!!.waitFor(250,java.util.concurrent.TimeUnit.MILLISECONDS));check(f.f.files.handles==1);c.advancePrepared()
  };finish(process!!);f.closed()
 }
 row("reverse-Files-owner-rejects-head-seed-before-effects"){
  val f=fresh(false);val n=f.namespace();val d=f.f.disk();f.io().withExistingLease{rejectHead{f.seed()};check(f.f.files.handles==1)};check(n==f.namespace()&&d==f.f.disk());f.seed();f.closed()
 }
 for(role in listOf("head-intent","head-ready","head"))for(fault in 0..5)row("head-metadata-$role-$fault"){
  val f=fresh();f.keys.transform={a,x->if(a.startsWith(NS.base(app)+"."+role+".")){
   val m=x.metadata;FoundationDeepLinkInboxKeyProviderV1.StoredKey(x.handle,FoundationDeepLinkInboxKeyProviderV1.Metadata(if(fault==0)"wrong"else m.alias,m.algorithm,if(fault==1)128 else m.sizeBits,if(fault==2)2 else m.origin,if(fault==3)0 else m.purposes,m.blockModes,m.encryptionPaddings,if(fault==4)listOf("SHA-1")else m.digests,fault==5))
  }else x};val n=f.namespace();val d=f.f.disk();rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("head-possession-key-replaced-between-fresh-loads"){
  val f=fresh();var count=0;f.keys.transform={a,x->if(a.startsWith(NS.base(app)+".head.")){count++;if(count>=3)FoundationDeepLinkInboxKeyProviderV1.StoredKey(SecretKeySpec(ByteArray(32){9},"HmacSHA256"),x.metadata)else x}else x};val d=f.f.disk();rejectHead{f.observe()};check(d==f.f.disk());f.closed()
 }
 row("wrong-AES-handle-ordinary-read-zero-effects"){
  val f=fresh();f.keys.transform={a,x->if(a.startsWith(NS.base(app)+".aes."))FoundationDeepLinkInboxKeyProviderV1.StoredKey(SecretKeySpec(ByteArray(32){9},"AES"),x.metadata)else x};val n=f.namespace();val d=f.f.disk();rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("enumeration-throws-not-no-installation-evidence"){
  val f=fresh();val n=f.namespace();val d=f.f.disk();f.keys.onAliases={throw IllegalStateException("SENTINEL")};rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("head-latched-root-loss-blocks-old-S2-without-private-recreate"){
  val f=fresh();Files.walk(f.f.files.dir(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX)).use{it.sorted(Comparator.reverseOrder()).forEach(Files::delete)};val n=f.namespace();val d=f.f.disk();blocked{f.f.owner().initializeOrResume()};rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("all-result-constructors-closed"){
  for(c in listOf(FoundationDeepLinkInboxHeadProviderV1.Observation::class.java,FoundationDeepLinkInboxHeadWriterV1.WriterContext::class.java,FoundationDeepLinkInboxExistingLoaderV1.ExistingCurrentObservation::class.java,FoundationDeepLinkInboxHeadBootstrapV1.SeedObservation::class.java))check(c.declaredConstructors.filter{!it.isSynthetic}.all{java.lang.reflect.Modifier.isPrivate(it.modifiers)})
 }
 row("actual-MAC-operation-failure-opaque-preserves"){
  val f=fresh();f.keys.transform={a,x->if(a.startsWith(NS.base(app)+".head."))FoundationDeepLinkInboxKeyProviderV1.StoredKey(BrokenMacKey(),x.metadata)else x};val d=f.f.disk();val n=f.namespace();expectHead("E_INBOX_HEAD_BLOCKED"){f.observe()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("valid-resealed-active-same-version-wrong-raw-head-preserved"){
  val f=fresh();val s=f.scope();val key=f.f.keys.values.getValue(NS.base(app)+".aes."+s.inboxInstallation).handle;val old=f.f.files.read(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE)!!;val clear=FoundationDeepLinkInboxCryptoV1.openActive(old,s,key).ledger();val replacement=FoundationDeepLinkInboxCryptoV1.sealActive(clear,s,key);check(!replacement.contentEquals(old));Files.write(f.f.files.file(FoundationDeepLinkInboxBootstrapFilesV1.Leaf.ACTIVE),replacement);val n=f.namespace();val d=f.f.disk();expectHead("E_INBOX_HEAD_BLOCKED"){f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 row("highest-head-loss-with-ready-blocked-no-genesis-repair"){
  val f=fresh();val (raw,after)=f.prepared();f.writer().withExistingWritable{it.advancePrepared()};f.publish(after);f.writer().withExistingWritable{it.collectPredecessor()};f.clear(raw);f.f.keys.values.remove(f.headAliases().single());val n=f.namespace();val d=f.f.disk();rejectHead{f.seed()};rejectHead{f.loader().loadExisting()};check(n==f.namespace()&&d==f.f.disk());f.closed()
 }
 val seedBase=fresh(false);seedBase.seed();val seedEvents=seedBase.f.events.recorded.filter{!it.startsWith("read-open:")};seedBase.closed()
 for(cut in seedEvents.indices)row("seed-cut-"+cut+"-"+seedEvents[cut]){
  val f=fresh(false);val d=f.f.disk();f.f.events.cut=cut;expectHead(if(seedEvents[cut].startsWith("head-create")||seedEvents[cut].startsWith("key-"))"E_INBOX_HEAD_UNKNOWN"else "E_INBOX_HEAD_BLOCKED"){f.seed()};f.closed();check(d==f.f.disk());f.seed();check(f.f.keys.values.size==8&&f.loader().loadExisting().version==1L);f.closed()
 }
 val advBase=fresh();advBase.prepared();advBase.reset();advBase.writer().withExistingWritable{it.advancePrepared()};val advanceEvents=advBase.f.events.recorded.filter{!it.startsWith("read-open:")};advBase.closed()
 for(cut in advanceEvents.indices)row("advance-cut-"+cut+"-"+advanceEvents[cut]){
  val f=fresh();f.prepared();f.reset();val d=f.f.disk();f.f.events.cut=cut;expectHead(if(advanceEvents[cut].startsWith("head-create")||advanceEvents[cut].startsWith("key-"))"E_INBOX_HEAD_UNKNOWN"else "E_INBOX_HEAD_BLOCKED"){f.writer().withExistingWritable{it.advancePrepared()}};f.closed();check(d==f.f.disk());f.writer().withExistingWritable{it.advancePrepared()};check(f.f.keys.values.size==9&&f.headAliases().size==2);f.closed()
 }
 val gcBase=fresh();val (_,gcAfter)=gcBase.prepared();gcBase.writer().withExistingWritable{it.advancePrepared()};gcBase.publish(gcAfter);gcBase.reset();gcBase.writer().withExistingWritable{it.collectPredecessor()};val gcEvents=gcBase.f.events.recorded.filter{!it.startsWith("read-open:")};gcBase.closed()
 for(cut in gcEvents.indices)row("gc-cut-"+cut+"-"+gcEvents[cut]){
  val f=fresh();val (_,after)=f.prepared();f.writer().withExistingWritable{it.advancePrepared()};f.publish(after);f.reset();val d=f.f.disk();f.f.events.cut=cut;expectHead(if(gcEvents[cut].startsWith("head-delete"))"E_INBOX_HEAD_UNKNOWN"else "E_INBOX_HEAD_BLOCKED"){f.writer().withExistingWritable{it.collectPredecessor()}};f.closed();check(d==f.f.disk());f.writer().withExistingWritable{it.collectPredecessor()};check(f.headAliases().size==1&&f.f.keys.values.size==8);f.closed()
 }
 check(rows.length()==(0 until rows.length()).map{rows.getString(it)}.toSet().size)
 print(JSONObject().put("passed",rows.length()).put("cases",rows).put("independentNamespaceMasks",masks.length()).put("negativeSuffixes",bad.length()).put("seedCutEvents",seedEvents.size).put("advanceCutEvents",advanceEvents.size).put("gcCutEvents",gcEvents.size).put("completeProductionTUs",20).put("actualHostJCA",true).put("actualHostPosix",true).put("actualMultiJvmKernelLock",true).put("androidARTExecuted",false).put("androidKeyStoreExecuted",false).put("productionJournalOrStore",false))
}
`;
let retained;
export function environment(){if(retained)return retained;const e=baseEnvironment();const work=mkdtempSync(path.join(process.env.FOUNDATION_ANDROID_INBOX_HEAD_ARTIFACTS??tmpdir(),'c05-head-'));let count=0;
 function command(bin,args,timeout=900000){const id=++count;const r=spawnSync(bin,args,{cwd:ROOT,encoding:'utf8',timeout,maxBuffer:32*1024*1024});writeFileSync(path.join(work,'command-'+id+'.log'),JSON.stringify({bin,args,status:r.status,error:r.error?.message})+'\n'+(r.stdout??'')+'\nSTDERR\n'+(r.stderr??''));if(r.status!==0)throw Error('failed; retained '+path.join(work,'command-'+id+'.log'));return r.stdout.trim()}
 const hostInput=readFileSync(path.join(ROOT,'tests/native/mobile-host/test-tools/DeepLinkInboxBootstrapRunner.kt'),'utf8');const prefix=hostInput.slice(0,hostInput.indexOf('fun main(args:Array<String>)')).replace('private val app = "com.foundation.synthetic.bootstrap"','private val app = System.getProperty("foundation.head.test.app") ?: "com.foundation.synthetic.bootstrap"');
 const harness=path.join(work,'HeadRunner.kt');writeFileSync(harness,prefix+EXTRA);const classes=path.join(work,'classes');command(e.java,[...e.compiler,'-classpath',e.cp,'-d',classes,...[...SOURCES,...DEPENDENCY_SOURCES].map(p=>path.join(ROOT,p)),harness]);return retained={...e,work,classes,command};
}
let result;
export function nativeResult(){if(result)return result;const e=environment();const state=path.join(e.work,'fs');mkdirSync(state);const stdout=e.command(e.java,['-Xmx768m','-cp',e.classes+':'+e.cp,deepLinkKotlinClass('HeadRunnerKt'),state,path.join(ROOT,'packages/tooling/tests/fixtures/c05-inbox-head-v1-vectors.json')]);const parsed=JSON.parse(stdout);writeFileSync(path.join(e.work,'native-summary.json'),JSON.stringify(parsed,null,2)+'\n');return result={...parsed,work:e.work}}
export function compileSdk(){const e=environment();e.command(e.java,[...e.compiler,'-classpath',[e.jars[1],e.jars.at(-1),e.android].join(':'),'-d',path.join(e.work,'sdk-classes'),...[...SOURCES,...DEPENDENCY_SOURCES].map(p=>path.join(ROOT,p))]);return {productionTUs:SOURCES.length,platform:'android-36',androidJarSha256:hash(e.android),work:e.work,noModelsOrHostJson:true,androidARTExecuted:false}}

export function maximumResult(){const e=environment();const fs=path.join(e.work,'max-fs');mkdirSync(fs);const raw=e.command(e.java,['-Xmx768m','-Dfoundation.head.test.app='+ 'a'.repeat(256),'-cp',e.classes+':'+e.cp,deepLinkKotlinClass('HeadRunnerKt'),fs,'--maximum',path.join(ROOT,'packages/tooling/tests/fixtures/c05-inbox-prepared-v1-vectors.json')]);const parsed=JSON.parse(raw);writeFileSync(path.join(e.work,'maximum-summary.json'),JSON.stringify(parsed,null,2)+'\n');return parsed}
