import { deepLinkAndroidRelativeSource, deepLinkKotlinClass } from "./deeplink-native-sources.mjs";
/** Real host POSIX/JCA journal and process-kill harness; KeyStore is modeled. */
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {spawnSync} from '../../foundation-native-session/tests/native-port-process.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ROOT,hash,SOURCES as HEAD_SOURCES,DEPENDENCY_SOURCES,environment as headEnvironment} from './c05-android-inbox-head-native-runner.mjs';
export {ROOT,hash};
export const SOURCES=[...HEAD_SOURCES,deepLinkAndroidRelativeSource('FoundationDeepLinkInboxJournalV1.kt')];
const EXTRA=String.raw`
private typealias J=FoundationDeepLinkInboxJournalV1
private typealias L=FoundationDeepLinkInboxBootstrapFilesV1.Leaf
private class JournalBackend(val host:HostFiles):FoundationDeepLinkInboxFilesV1.Backend by HeadFilesBackend(host){
 var locks=0;var peak=0L;var failAfterClose=false;var failBeforeUnlock=false;var failLockEntry=false;var finalCheckpointFault=false;var onLocked:(()->Unit)?=null
 override fun <T> locked(root:FoundationDeepLinkInboxFilesV1.Root,work:(FoundationDeepLinkInboxFilesV1.HeldLock)->T):T {
  locks++;if(failLockEntry)throw Fault();var checkpoints=0
  val value=HeadFilesBackend(host).locked(root){held->onLocked?.invoke();val r=work(object:FoundationDeepLinkInboxFilesV1.HeldLock{override fun checkpoint(){held.checkpoint();checkpoints++;if(finalCheckpointFault&&!Files.exists(host.file(L.PREPARE))&&Files.exists(host.file(L.ACTIVE))&&Files.size(host.file(L.ACTIVE))>0&&host.events.recorded.any{it=="head-remove-after"})throw Fault()}});held.checkpoint();if(failBeforeUnlock)throw Fault();r}
  check(host.handles==0);if(failAfterClose)throw Fault();return value
 }
 override fun createTemp(slot:FoundationDeepLinkInboxFilesV1.Slot,raw:ByteArray):FoundationDeepLinkInboxFilesV1.Node{val n=HeadFilesBackend(host).createTemp(slot,raw);val inv=host.names(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX).sumOf{Files.size(host.dir(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX).resolve(it))};peak=maxOf(peak,inv);return n}
}
private class JournalFixture(val h:HeadFixture){
 val backend=JournalBackend(h.f.files)
 fun journal()=J.forNativeTesting(app,h.keys,backend)
 fun next():JSONObject=h.loader().loadExisting().ledger().put("version",h.loader().loadExisting().version+1)
 fun closed(){h.closed()}
}
private fun opaque(code:String?=null,work:()->Unit):Exception{try{work()}catch(e:Exception){check(e.cause==null&&!(e.message?:"").contains("SENTINEL"));if(code!=null)check(e.message==code){"expected "+code+" got "+e.message};return e};error("expected failure")}
private fun put(f:HeadFixture,leaf:L,raw:ByteArray?){val p=f.f.files.file(leaf);if(raw==null){Files.deleteIfExists(p);return};Files.write(p,raw,StandardOpenOption.CREATE,StandardOpenOption.TRUNCATE_EXISTING);Files.setPosixFilePermissions(p,PosixFilePermissions.fromString("rw-------"))}
private fun saveModelKeys(keys:OsKeys,path:Path){val rows=JSONArray();for((a,s)in keys.values){rows.put(JSONObject().put("alias",a).put("algorithm",s.metadata.algorithm).put("bytes",java.util.Base64.getEncoder().encodeToString(s.handle.encoded)))};Files.write(path,rows.toString().toByteArray(Charsets.UTF_8),StandardOpenOption.CREATE,StandardOpenOption.TRUNCATE_EXISTING);Files.setPosixFilePermissions(path,PosixFilePermissions.fromString("rw-------"))}
private fun loadModelKeys(keys:OsKeys,path:Path){keys.values.clear();val rows=JSONArray(String(Files.readAllBytes(path),Charsets.UTF_8));for(i in 0 until rows.length()){val r=rows.getJSONObject(i);val a=r.getString("alias");val aes=r.getString("algorithm")=="AES";val algorithm=if(aes)"AES"else"HmacSHA256";val metadata=FoundationDeepLinkInboxKeyProviderV1.Metadata(a,algorithm,256,1,if(aes)3 else 12,if(aes)listOf("GCM")else emptyList(),if(aes)listOf("NoPadding")else emptyList(),if(aes)emptyList()else listOf("SHA-256"),false);keys.values[a]=FoundationDeepLinkInboxKeyProviderV1.StoredKey(SecretKeySpec(java.util.Base64.getDecoder().decode(r.getString("bytes")),algorithm),metadata)}}
private fun childMode(args:Array<String>){
 val base=Path.of(args[0]);val events=Events();val keys=OsKeys(events);val keyfile=Path.of(args[2]);loadModelKeys(keys,keyfile);val hk=HeadKeys(keys,events);val files=HostFiles(base,events);val backend=JournalBackend(files);val journal=J.forNativeTesting(app,hk,backend)
 if(args[1]=="--kill-child"){
  val target=args[3];events.action={event->if(event==target){saveModelKeys(keys,keyfile);println("PAUSED "+event);System.out.flush();Thread.sleep(300000)}}
  val marker=String(files.read(L.MARKER)!!,Charsets.US_ASCII);val scope=FoundationDeepLinkInboxCodecV1.Scope(app,marker,"android");val current=FoundationDeepLinkInboxCryptoV1.openActive(files.read(L.ACTIVE)!!,scope,keys.values.getValue(NS.base(app)+".aes."+marker).handle).ledger();current.put("version",current.getLong("version")+1)
  journal.commitSuccessor(current);error("kill cut not reached")
 }
 if(args[1]=="--lock-child"){println("attempting");System.out.flush();HeadFilesBackend(files).locked(HeadFilesBackend(files).root()!!){println("acquired");System.out.flush()};check(files.handles==0);return}
 error("unknown child mode")
}
private fun runMaximum(parent:Path,fixturePath:String){
 val rows=JSONObject(java.io.File(fixturePath).readText());val v=rows.getJSONArray("positives").getJSONObject(6);val sc=v.getJSONObject("scope");val publicScope=FoundationDeepLinkInboxCodecV1.Scope(sc.getString("appId"),sc.getString("inboxInstallation"),"android")
 val candidate=FoundationDeepLinkInboxPreparedCryptoV1.openPrepared(java.util.Base64.getDecoder().decode(v.getString("frameBase64")),publicScope,SecretKeySpec(ByteArray(32){it.toByte()},"AES")).candidateLedger()
 val h=HeadFixture(parent,"maximum");h.initialize();h.seed();val f=JournalFixture(h);candidate.put("appId",app).put("inboxInstallation",h.scope().inboxInstallation)
 check(app.length==256);check(f.journal().commitSuccessor(candidate).canonicalBytes().size==524288);candidate.put("version",3)
 val d=h.f.disk();val n=h.namespace();val oldLocks=f.backend.locks;h.f.files.availableBytes=1638975
 opaque("E_INBOX_CAPACITY"){f.journal().commitSuccessor(candidate)};check(d==h.f.disk()&&n==h.namespace()&&f.backend.locks==oldLocks+1)
 h.f.files.availableBytes=1638976;f.backend.peak=0;val r=f.journal().commitSuccessor(candidate);check(r.version==3L&&r.canonicalBytes().size==524288&&f.backend.peak==2097802L)
 val too=candidate.getJSONArray("records").getJSONObject(31);too.put("link",too.getString("link")+"x");candidate.put("version",4);val before=h.f.disk();val ns=h.namespace();opaque("E_INBOX_CAPACITY"){f.journal().commitSuccessor(candidate)};check(before==h.f.disk()&&ns==h.namespace());f.closed()
 print(JSONObject().put("ledgerBytes",524288).put("activeFrameBytes",524326).put("preparedFrameBytes",1049114).put("actualCandidatePeak",f.backend.peak).put("combinedMinimumAvailable",1638976).put("minus1Preserved",true).put("plus1Preserved",true).put("androidARTExecuted",false).put("androidKeyStoreExecuted",false))
}
fun main(args:Array<String>){
 val parent=Path.of(args[0]);if(args.size>1&&args[1].endsWith("child")){childMode(args);return};Files.createDirectories(parent)
 if(args.size>1&&args[1]=="--maximum"){runMaximum(parent,args[2]);return}
 val vectors=JSONObject(String(Files.readAllBytes(Path.of(args[1])),Charsets.UTF_8));val results=JSONArray();var serial=0
 fun row(name:String,work:()->Unit){try{work()}catch(e:Throwable){System.err.println("FAILED "+name+" "+e.javaClass.simpleName+" "+e.message);throw e};results.put(name)}
 val template=HeadFixture(parent,"template");template.initialize();template.seed();template.closed()
 fun fresh():JournalFixture{val h=HeadFixture(parent,"journal-"+(serial++));Files.walk(template.f.base).use{paths->paths.filter{it!=template.f.base}.forEach{source->val target=h.f.base.resolve(template.f.base.relativize(source));if(Files.isDirectory(source,*nofollow))Files.createDirectory(target,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))else{Files.copy(source,target);Files.setPosixFilePermissions(target,PosixFilePermissions.fromString("rw-------"))}}};h.f.keys.values.putAll(template.f.keys.values);h.reset();return JournalFixture(h)}
 row("stable-current-noeffects-single-lease") {val f=fresh();val d=f.h.f.disk();val n=f.h.namespace();val r=f.journal().recoverExisting();check(r.status=="stable"&&r.version==1L&&d==f.h.f.disk()&&n==f.h.namespace()&&f.backend.locks==1);f.closed()}
 row("five-successive-real-journal-transactions"){val f=fresh();for(v in 2L..6L){val next=f.next();val locks=f.backend.locks;val r=f.journal().commitSuccessor(next);check(r.version==v&&r.status=="committed"&&f.backend.locks==locks+1&&f.h.headAliases().size==1&&f.h.f.keys.values.size==8);check(f.h.loader().loadExisting().version==v);r.canonicalBytes().fill(0);r.ledger().put("version",99);check(r.ledger().getLong("version")==v);check(!r.toString().contains(app))};f.closed()}
 for(kind in listOf("stale","skip","scope","unknown","oversize"))row("invalid-successor-"+kind+"-zeroeffects"){val f=fresh();val c=f.next();when(kind){"stale"->c.put("version",1);"skip"->c.put("version",3);"scope"->c.put("appId","other.app");"unknown"->c.put("extra",true);"oversize"->c.put("appId","x".repeat(257))};val d=f.h.f.disk();val n=f.h.namespace();opaque{f.journal().commitSuccessor(c)};check(d==f.h.f.disk()&&n==f.h.namespace());f.closed()}
 row("global4096-reserve-before-file-key-create"){val f=fresh();val c=f.next();val key=SecretKeySpec(ByteArray(32),"HmacSHA256");repeat(4088){val a="foreign.$it";f.h.f.keys.values[a]=FoundationDeepLinkInboxKeyProviderV1.StoredKey(key,FoundationDeepLinkInboxKeyProviderV1.Metadata(a,"HmacSHA256",256,1,12,emptyList(),emptyList(),listOf("SHA-256"),false))};val d=f.h.f.disk();val n=f.h.namespace();opaque("E_INBOX_CAPACITY"){f.journal().commitSuccessor(c)};check(d==f.h.f.disk()&&n==f.h.namespace());f.closed()}
 row("final-physical-close-error-after-commit-is-unknown"){val f=fresh();val c=f.next();f.backend.failAfterClose=true;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};check(f.h.f.files.handles==0);f.backend.failAfterClose=false;val r=f.journal().recoverExisting();check(r.status=="stable"&&r.version==2L);f.closed()}
 row("pending-commit-observed-WAL-normal-close-recovery-required-outer-close-error-unknown"){val f=fresh();val c=f.next();f.h.prepared();val disk=f.h.f.disk();val ns=f.h.namespace();opaque("E_INBOX_RECOVERY_REQUIRED"){f.journal().commitSuccessor(c)};check(disk==f.h.f.disk()&&ns==f.h.namespace());f.backend.failAfterClose=true;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};check(disk==f.h.f.disk()&&ns==f.h.namespace());f.closed();f.backend.failAfterClose=false;check(f.journal().recoverExisting().version==2L)}
 row("pending-pair-before-WAL-read-normal-recovery-required-close-failure-unknown"){val f=fresh();val c=f.next();f.h.prepared();f.h.writer().withExistingWritable{it.advancePrepared()};val disk=f.h.f.disk();val ns=f.h.namespace();opaque("E_INBOX_RECOVERY_REQUIRED"){f.journal().commitSuccessor(c)};f.backend.failAfterClose=true;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};check(disk==f.h.f.disk()&&ns==f.h.namespace());f.closed()}
 row("observed-pair-entry-failure-is-unknown-single-entry-failure-blocked"){val f=fresh();val c=f.next();f.backend.failLockEntry=true;opaque("E_INBOX_HEAD_BLOCKED"){f.journal().commitSuccessor(c)};f.backend.failLockEntry=false;f.h.prepared();f.h.writer().withExistingWritable{it.advancePrepared()};val disk=f.h.f.disk();val ns=f.h.namespace();f.backend.failLockEntry=true;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};check(disk==f.h.f.disk()&&ns==f.h.namespace());f.closed()}
 row("outer-backend-final-checkpoint-before-unlock-is-unknown"){val f=fresh();val c=f.next();f.backend.failBeforeUnlock=true;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};f.closed();f.backend.failBeforeUnlock=false;check(f.journal().recoverExisting().version==2L)}
 row("caller-candidate-mutation-after-freeze-not-adopted"){val f=fresh();val c=f.next();f.h.f.events.action={event->if(event=="create-before:PREPARE_TEMP"){c.put("version",99).put("timeFloor",99);f.h.f.events.action=null}};val r=f.journal().commitSuccessor(c);check(r.version==2L&&r.ledger().getLong("timeFloor")==0L);f.closed()}
 row("ordinary-factory-stays-strict-for-zero-temp"){val f=fresh();put(f.h,L.PREPARE_TEMP,ByteArray(0));val disk=f.h.f.disk();opaque{f.h.io().withExistingLease{}};opaque{f.h.loader().loadExisting()};check(disk==f.h.f.disk());check(f.journal().recoverExisting().status=="discardedUnprepared");f.closed()}
 for(kind in listOf("mode","hardlink","symlink","unknown-leaf","prepare-only"))row("recovery-does-not-weaken-"+kind){val f=fresh();val h=f.h;h.prepared();h.writer().withExistingWritable{it.advancePrepared()};when(kind){
  "mode"->{put(h,L.ACTIVE_TEMP,ByteArray(0));Files.setPosixFilePermissions(h.f.files.file(L.ACTIVE_TEMP),PosixFilePermissions.fromString("rw-r--r--"))}
  "hardlink"->{put(h,L.ACTIVE_TEMP,ByteArray(0));Files.createLink(h.f.base.resolve("outside-temp-link"),h.f.files.file(L.ACTIVE_TEMP))}
  "symlink"->Files.createSymbolicLink(h.f.files.file(L.ACTIVE_TEMP),h.f.files.file(L.ACTIVE))
  "unknown-leaf"->Files.write(h.f.files.dir(FoundationDeepLinkInboxBootstrapFilesV1.Directory.INBOX).resolve("unexpected"),byteArrayOf(1),StandardOpenOption.CREATE_NEW)
  "prepare-only"->put(h,L.ACTIVE,null)
 };val d=h.f.disk();val n=h.namespace();opaque{f.journal().recoverExisting()};check(d==h.f.disk()&&n==h.namespace());f.closed()}
 row("actual-child-kernel-lock-still-held-after-WAL-unlink-IO"){
  val f=fresh();val c=f.next();val keyfile=f.h.f.base.resolve("lock-model-keys.json");var child:Process?=null
  f.h.f.events.action={event->if(event=="head-remove-after"&&child==null){saveModelKeys(f.h.f.keys,keyfile);val process=ProcessBuilder(System.getProperty("java.home")+"/bin/java","-cp",System.getProperty("java.class.path"),"${deepLinkKotlinClass('JournalRunnerKt')}",f.h.f.base.toString(),"--lock-child",keyfile.toString()).redirectError(f.h.f.base.resolve("lock-child.stderr").toFile()).start();child=process;val deadline=System.nanoTime()+15_000_000_000L;while(process.inputStream.available()==0&&process.isAlive&&System.nanoTime()<deadline)Thread.sleep(10);check(process.inputStream.available()>0&&process.inputStream.bufferedReader().readLine()=="attempting");Thread.sleep(150);check(process.inputStream.available()==0&&process.isAlive)}}
  f.journal().commitSuccessor(c);val process=child?:error("child absent");check(process.waitFor(5,java.util.concurrent.TimeUnit.SECONDS)&&process.exitValue()==0);check(String(process.inputStream.readAllBytes(),Charsets.UTF_8).trim()=="acquired");process.inputStream.close();process.errorStream.close();process.outputStream.close();f.closed()
 }
 row("final-checkpoint-after-WAL-unlink-is-unknown"){val f=fresh();val c=f.next();f.backend.finalCheckpointFault=true;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};f.backend.finalCheckpointFault=false;check(f.journal().recoverExisting().version==2L);f.closed()}
 row("reentry-and-concurrent-thread-open-no-second-lock-FD"){val f=fresh();val c=f.next();var calls=0;f.backend.onLocked={f.backend.onLocked=null;val locks=f.backend.locks;opaque{f.journal().recoverExisting()};check(f.backend.locks==locks);val thread=Thread{opaque{f.journal().recoverExisting()}};thread.start();thread.join();check(f.backend.locks==locks);calls++};f.journal().commitSuccessor(c);check(calls==1);f.closed()}
 val states=vectors.getJSONArray("states")
 for(i in 0 until states.length())row("independent-state/"+states.getJSONObject(i).getString("id")){
  val v=states.getJSONObject(i);val f=fresh();val h=f.h;val before=h.f.files.read(L.ACTIVE)!!;val (wal,after)=h.prepared()
  if(v.getString("head") in listOf("BC","C")){h.writer().withExistingWritable{it.advancePrepared()};if(v.getString("head")=="C"){h.publish(after);h.writer().withExistingWritable{it.collectPredecessor()}}}
  if(v.getString("head")=="none")for(a in h.headAliases())h.f.keys.values.remove(a)
  when(v.getString("active")){"B"->put(h,L.ACTIVE,before);"C"->put(h,L.ACTIVE,after);"alien"->put(h,L.ACTIVE,byteArrayOf(1,2,3));"missing"->put(h,L.ACTIVE,null)}
  when(v.getString("wal")){"none"->put(h,L.PREPARE,null);"bad"->{val b=wal.copyOf();b[b.lastIndex]=(b.last().toInt()xor 1).toByte();put(h,L.PREPARE,b)}}
  when(v.getString("pt")){"zero"->put(h,L.PREPARE_TEMP,ByteArray(0));"full"->put(h,L.PREPARE_TEMP,wal)}
  when(v.getString("at")){"zero"->put(h,L.ACTIVE_TEMP,ByteArray(0));"exact"->put(h,L.ACTIVE_TEMP,after);"garbage"->put(h,L.ACTIVE_TEMP,byteArrayOf(9,8,7))}
  val disk=h.f.disk();val ns=h.namespace();val expected=v.getString("expected")
  if(expected=="reject"){opaque{f.journal().recoverExisting()};check(disk==h.f.disk()&&ns==h.namespace())}
  else {val r=f.journal().recoverExisting();check(r.status==expected);val expectedVersion=if(expected=="committed"||v.getString("head")=="C")2L else 1L;check(r.version==expectedVersion&&h.loader().loadExisting().version==expectedVersion);if(expected=="committed")check(h.f.files.read(L.ACTIVE)!!.contentEquals(after))}
  f.closed()
 }
 val sample=fresh();sample.journal().commitSuccessor(sample.next());val events=sample.h.f.events.recorded.filter{!it.startsWith("read-open:")};check(events.isNotEmpty());sample.closed()
 for(cut in events.indices)row("real-transaction-cut-$cut-"+events[cut]){val f=fresh();val c=f.next();f.h.reset();f.h.f.events.cut=cut;opaque("E_INBOX_JOURNAL_UNKNOWN"){f.journal().commitSuccessor(c)};f.closed();f.h.reset();val wal=f.h.f.files.read(L.PREPARE);val committed=wal!=null||f.h.observe().snapshot().heads().any{it.version==2L};val expectedCipher=wal?.let{HP.forNativeTesting(app,f.h.keys).openPrepared(it,f.h.observe()).candidateFrame()};val r=f.journal().recoverExisting();check(r.version==if(committed)2L else 1L);check(f.h.loader().loadExisting().version==r.version);if(expectedCipher!=null)check(f.h.f.files.read(L.ACTIVE)!!.contentEquals(expectedCipher));f.closed()}
 var actualKills=0;val killReceipts=JSONArray()
 for(target in listOf("create-after:PREPARE_TEMP","write:PREPARE_TEMP","create-after:ACTIVE_TEMP","write:ACTIVE_TEMP"))row("real-process-kill-"+target){
  val f=fresh();val keyfile=f.h.f.base.resolve("synthetic-model-keys.json");saveModelKeys(f.h.f.keys,keyfile)
  val child=ProcessBuilder(System.getProperty("java.home")+"/bin/java","-cp",System.getProperty("java.class.path"),"${deepLinkKotlinClass('JournalRunnerKt')}",f.h.f.base.toString(),"--kill-child",keyfile.toString(),target).redirectError(f.h.f.base.resolve("child.stderr").toFile()).start()
  val deadline=System.nanoTime()+30_000_000_000L;while(child.inputStream.available()==0&&child.isAlive&&System.nanoTime()<deadline)Thread.sleep(10)
  val line=if(child.inputStream.available()>0)child.inputStream.bufferedReader().readLine()else null
  if(line!="PAUSED "+target){child.destroyForcibly();child.waitFor();error("child did not pause: "+line+" stderr="+String(Files.readAllBytes(f.h.f.base.resolve("child.stderr")),Charsets.UTF_8))}
  val leaf=if(target.contains("PREPARE"))L.PREPARE_TEMP else L.ACTIVE_TEMP;val observed=Files.size(f.h.f.files.file(leaf));check(if(target.startsWith("create-after"))observed==0L else observed==17L)
  child.destroyForcibly();check(child.waitFor(5,java.util.concurrent.TimeUnit.SECONDS));check(child.exitValue()==137);killReceipts.put(JSONObject().put("target",target).put("pid",(java.lang.Process::class.java.getMethod("pid").invoke(child) as Number).toLong()).put("exitCode",child.exitValue()).put("requestedSignal","SIGKILL via Process.destroyForcibly").put("actualTempBytesBeforeKill",observed).put("keyModel","synthetic host SecretKeySpec persisted for child replay, not OS KeyStore"));actualKills++;loadModelKeys(f.h.f.keys,keyfile);child.inputStream.close();child.errorStream.close();child.outputStream.close()
  val r=f.journal().recoverExisting();check(r.version==if(target.contains("PREPARE"))1L else 2L);check(f.h.loader().loadExisting().version==r.version);f.closed()
 }
 check(results.length()==(0 until results.length()).map{results.getString(it)}.toSet().size)
 print(JSONObject().put("passed",results.length()).put("cases",results).put("independentStates",states.length()).put("transactionCutEvents",events.size).put("actualMultiJvmKernelLock",true).put("actualProcessKills",actualKills).put("processKillReceipts",killReceipts).put("productionTUs",21).put("actualHostPosix",true).put("actualHostJCA",true).put("actualKeyStoreModel",true).put("androidARTExecuted",false).put("androidKeyStoreExecuted",false).put("storeOrIngressImplemented",false))
}
`;
let retained;
export function environment(){if(retained)return retained;const e=headEnvironment();const work=mkdtempSync(path.join(process.env.FOUNDATION_ANDROID_INBOX_JOURNAL_ARTIFACTS??tmpdir(),'c05-journal-'));let count=0;function command(bin,args,timeout=900000){const r=spawnSync(bin,args,{cwd:ROOT,encoding:'utf8',timeout,maxBuffer:32*1024*1024});const log=path.join(work,'command-'+(++count)+'.log');writeFileSync(log,JSON.stringify({bin,args,status:r.status,error:r.error?.message})+'\n'+(r.stdout??'')+'\nSTDERR\n'+(r.stderr??''));if(r.status!==0)throw Error('failed; retained '+log);return r.stdout.trim()};const old=readFileSync(path.join(e.work,'HeadRunner.kt'),'utf8');const prefix=old.slice(0,old.indexOf('fun main(args:Array<String>)'));const harness=path.join(work,'JournalRunner.kt');writeFileSync(harness,prefix+EXTRA);const classes=path.join(work,'classes');command(e.java,[...e.compiler,'-classpath',e.cp,'-d',classes,...[...SOURCES,...DEPENDENCY_SOURCES].map(p=>path.join(ROOT,p)),harness]);return retained={...e,work,classes,command}}
let result;
export function nativeResult(){if(result)return result;const e=environment();const state=path.join(e.work,'fs');mkdirSync(state);const raw=e.command(e.java,['-Xmx768m','-cp',e.classes+':'+e.cp,deepLinkKotlinClass('JournalRunnerKt'),state,path.join(ROOT,'packages/tooling/tests/fixtures/c05-inbox-journal-v1-vectors.json')]);result={...JSON.parse(raw),work:e.work};writeFileSync(path.join(e.work,'native-summary.json'),JSON.stringify(result,null,2)+'\n');return result}
export function compileSdk(){const e=environment();e.command(e.java,[...e.compiler,'-classpath',[e.jars[1],e.jars.at(-1),e.android].join(':'),'-d',path.join(e.work,'sdk-classes'),...[...SOURCES,...DEPENDENCY_SOURCES].map(p=>path.join(ROOT,p))]);return {productionTUs:SOURCES.length,noModelsOrHostJSON:true,platform:'android-36',androidJarSHA256:hash(e.android),androidARTExecuted:false,work:e.work}}
export function maximumResult(){const e=environment();const state=path.join(e.work,'max-fs');mkdirSync(state);const raw=e.command(e.java,['-Xmx768m','-Dfoundation.head.test.app='+'a'.repeat(256),'-cp',e.classes+':'+e.cp,deepLinkKotlinClass('JournalRunnerKt'),state,'--maximum',path.join(ROOT,'packages/tooling/tests/fixtures/c05-inbox-prepared-v1-vectors.json')]);const r=JSON.parse(raw);writeFileSync(path.join(e.work,'maximum-summary.json'),JSON.stringify(r,null,2)+'\n');return r}
