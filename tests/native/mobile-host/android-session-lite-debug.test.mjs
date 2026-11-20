import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const enabled=process.env.FOUNDATION_NATIVE_SESSION_LITE_DEBUG_TESTS==='1';
test('Lite debug uses native ownership, real locked files, stale realm rejection and physical drain', {skip:!enabled}, () => {
  const root=process.cwd(),work=fs.mkdtempSync(path.join(os.tmpdir(),'lite-debug-'));
  const cache=process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ?? path.join(os.homedir(),'.gradle/caches/modules-2/files-2.1');
  const find=(dir)=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isFile()&&e.name.endsWith('.jar'))return p;if(e.isDirectory()){const r=find(p);if(r)return r;}}};
  const jar=p=>{const found=find(path.join(cache,p));assert.ok(found,p);return found;};
  const compiler=['org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20','org.jetbrains.kotlin/kotlin-stdlib/2.1.20','org.jetbrains.kotlin/kotlin-script-runtime/2.1.20','org.jetbrains.kotlin/kotlin-reflect/1.6.10','org.jetbrains.intellij.deps/trove4j/1.0.20181211','org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0','org.jetbrains/annotations/13.0'].map(jar);
  const classes=path.join(work,'classes');fs.mkdirSync(classes);
  const session=path.join(root,'packages/foundation-native-session/android');
  const cp=[classes,compiler[1],compiler.at(-1),jar('org.json/json/20180813'),jar('com.squareup.okhttp3/okhttp/4.9.2'),jar('com.squareup.okio/okio/2.9.0')].join(path.delimiter);
  const sources=[];
  const write=(name,text)=>{const p=path.join(work,name);fs.writeFileSync(p,text);sources.push(p);};
  try {
    write('Context.kt',String.raw`package android.content
import java.io.File
class AppInfo(var flags:Int=2)
class Assets(private val root:File) {fun open(name:String)=File(root,name).inputStream()}
open class Context(val filesDir:File,val noBackupFilesDir:File,val packageName:String="test") {val applicationContext get()=this;val applicationInfo=AppInfo();val assets=Assets(File(filesDir.parentFile,"assets"))}`);
    write('ApplicationInfo.kt',String.raw`package android.content.pm
object ApplicationInfo {const val FLAG_DEBUGGABLE=2}`);
    write('Clock.kt',String.raw`package android.os
object Process {fun myUid()=(java.nio.file.Files.getAttribute(java.io.File(".").toPath(),"unix:uid") as Number).toInt()}
object SystemClock {fun elapsedRealtime()=System.nanoTime()/1000000}`);
    write('Uri.kt',String.raw`package android.net
object Uri {fun fromFile(file:java.io.File)=file.toURI()}`);
    write('Os.kt',String.raw`package android.system
import java.io.*
import java.nio.channels.FileChannel
import java.nio.file.*
class ErrnoException(val functionName:String,val errno:Int):Exception(functionName)
class StructStat(val st_mode:Int,val st_size:Long,val st_dev:Long,val st_ino:Long,val st_uid:Int,val st_nlink:Long,val st_mtime:Long,val st_ctime:Long)
object OsConstants {const val ENOENT=2;const val O_RDONLY=1;const val O_WRONLY=2;const val O_CREAT=4;const val O_EXCL=8;const val O_NOFOLLOW=16;const val O_CLOEXEC=32;const val O_NONBLOCK=64;fun S_ISREG(v:Int)=v and 61440==32768;fun S_ISDIR(v:Int)=v and 61440==16384;fun S_ISLNK(v:Int)=v and 61440==40960}
object Os {
 private data class Handle(val file:File,val channel:FileChannel?,val raf:RandomAccessFile?)
 private val handles=java.util.IdentityHashMap<FileDescriptor,Handle>()
 private fun stat(file:File,follow:Boolean):StructStat {try {val options=if(follow)emptyArray<LinkOption>() else arrayOf(LinkOption.NOFOLLOW_LINKS);val a=Files.readAttributes(file.toPath(),"unix:*",*options);fun n(k:String)=(a[k] as Number).toLong()
 return StructStat(n("mode").toInt(),n("size"),n("dev"),n("ino"),n("uid").toInt(),n("nlink"),(a["lastModifiedTime"] as java.nio.file.attribute.FileTime).toMillis(),(a["ctime"] as java.nio.file.attribute.FileTime).toMillis())}catch(e:NoSuchFileException){throw ErrnoException("lstat",2)}}
 fun read(fd:FileDescriptor,buffer:ByteArray,offset:Int,length:Int):Int = checkNotNull(handles[fd]?.raf).read(buffer,offset,length)
 fun mkdir(path:String,mode:Int) {Files.createDirectory(File(path).toPath());Files.setAttribute(File(path).toPath(),"unix:mode",mode)}
 fun lstat(path:String)=stat(File(path),false)
 fun fstat(fd:FileDescriptor):StructStat {val h=handles[fd];if(h!=null)return stat(h.file,true);val field=FileDescriptor::class.java.getDeclaredField("fd");field.isAccessible=true;val type=Class.forName("sun.nio.fs.UnixFileAttributes");val get=type.getDeclaredMethod("get",Int::class.javaPrimitiveType);get.isAccessible=true;val value=get.invoke(null,field.getInt(fd))
 fun n(name:String):Long {val f=type.getDeclaredField(name);f.isAccessible=true;return (f.get(value) as Number).toLong()}
 return StructStat(n("st_mode").toInt(),n("st_size"),n("st_dev"),n("st_ino"),n("st_uid").toInt(),n("st_nlink"),n("st_mtime_sec")*1000+n("st_mtime_nsec")/1000000,n("st_ctime_sec")*1000+n("st_ctime_nsec")/1000000)}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor {val f=File(path);check(flags and OsConstants.O_NOFOLLOW==0||!Files.isSymbolicLink(f.toPath()));if(flags and OsConstants.O_EXCL!=0)check(f.createNewFile());return if(f.isDirectory)FileDescriptor().also {handles[it]=Handle(f,FileChannel.open(f.toPath(),StandardOpenOption.READ),null)} else {val raf=RandomAccessFile(f,if(flags and OsConstants.O_WRONLY!=0)"rw" else "r");raf.fd.also {handles[it]=Handle(f,null,raf)}}}
 fun fsync(fd:FileDescriptor) {val h=handles[fd];if(h?.channel!=null)h.channel.force(true) else fd.sync()}
 fun close(fd:FileDescriptor) {val h=handles.remove(fd);h?.channel?.close();h?.raf?.close()}
 fun rename(from:String,to:String) {Files.move(File(from).toPath(),File(to).toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING)}
}`);
    write('Runner.kt',String.raw`package org.foundation.session.lite
import java.io.File
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import java.util.concurrent.*
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.foundation.session.lite.debug.LiteDebugDomain
fun main(args:Array<String>) {
 val root=File(args[0]);val ctx=android.content.Context(File(root,"files").apply{mkdirs()},File(root,"secure").apply{mkdirs()})
 File(root,"assets").mkdirs()
 val server=com.sun.net.httpserver.HttpServer.create(java.net.InetSocketAddress("127.0.0.1",0),0)
 val started=CountDownLatch(1);val finish=CountDownLatch(1)
 server.createContext("/slow") {exchange->started.countDown();finish.await(5,TimeUnit.SECONDS);runCatching {exchange.sendResponseHeaders(200,1);exchange.responseBody.use{it.write(1)}};exchange.close()};server.executor=Executors.newCachedThreadPool {Thread(it).apply{isDaemon=true}};server.start()
 try {
 val origin="http://127.0.0.1:"+server.address.port
 File(root,"assets/native-devtools.json").writeText(JSONObject().put("allowLoopbackHttp",true).put("trustedSessionOrigins",org.json.JSONArray(listOf(origin))).put("trustedArtifactOrigins",org.json.JSONArray()).toString())
 val key=SecretKeySpec(ByteArray(32){it.toByte()},"AES")
 val store=LiteStore(File(root,"session"),"test",LiteKeySource{key},LiteDirectorySync{dir->FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}})
 val domain=LiteDebugDomain(ctx,true);domain.cleanup(LiteIdentity("preflight","development",0));val owner=LiteOwner(store,"development",listOf(domain));owner.open();val authority=LiteIdentityAuthority(owner)
 fun rejects(block:()->Unit) {var fail=false;try{block()}catch(e:Exception){fail=true};check(fail)}
 fun body(vararg fields:Pair<String,Any?>)=JSONObject().put("ticket",JSONObject()).also {o->fields.forEach{(k,v)->o.put(k,v?:JSONObject.NULL)}}
 val realm=owner.createRealm();val port=authority.forRealm(realm)
 rejects {LiteDebugDomain(ctx,false).command(port,"prepare",body())};ctx.applicationInfo.flags=0;rejects{domain.command(port,"prepare",body())};ctx.applicationInfo.flags=2
 val registration=body("namespace" to "debug/s/m","debugSessionId" to "s","moduleId" to "m","owner" to JSONObject().put("moduleId","debug-host").put("sessionId","host-one"))
 domain.command(port,"register",registration)
 rejects{domain.command(port,"register",body("namespace" to "debug/s/m","debugSessionId" to "s","moduleId" to "m","owner" to JSONObject().put("moduleId","evil").put("sessionId","host-one")))}
 rejects{domain.file(port,body("operation" to "readText","moduleLockToken" to null,"path" to "../escape"))}
 rejects{domain.file(port,body("operation" to "readText","moduleLockToken" to null,"path" to "installed/debug/other/m/x"))}
 val stage="staging/modules-debug-v2-test"
 domain.command(port,"stage",body("namespace" to "debug/s/m","stage" to stage))
 domain.file(port,body("operation" to "mkdir","moduleLockToken" to null,"path" to stage))
 domain.file(port,body("operation" to "writeTextAtomic","moduleLockToken" to null,"path" to "$stage/value","text" to "real-file"))
 check(domain.file(port,body("operation" to "readText","moduleLockToken" to null,"path" to "$stage/value"))=="real-file")
 check(File(ctx.filesDir,"foundation/$stage/value").readText()=="real-file")
 val worker=Executors.newSingleThreadExecutor();val job=worker.submit {runCatching {domain.request(port,body("requestId" to "slow","url" to "$origin/slow","method" to "GET","headers" to JSONObject()),false)}}
 check(started.await(3,TimeUnit.SECONDS));check(domain.command(port,"drain",body())==true);job.get(3,TimeUnit.SECONDS);finish.countDown();server.stop(0);worker.shutdownNow()
 owner.createRealm();rejects{domain.file(port,body("operation" to "readText","moduleLockToken" to null,"path" to "$stage/value"))}
 val target=owner.snapshot().identity!!;domain.cleanup(target);domain.cleanup(target);check(File(ctx.filesDir,"foundation/$stage/value").readText()=="real-file")
 owner.logout();val next=owner.snapshot().identity!!;val nextPort=authority.forRealm(owner.createRealm())
 check(!File(ctx.filesDir,"foundation/$stage").exists())
 domain.command(nextPort,"register",body("namespace" to "debug/next/m","debugSessionId" to "next","moduleId" to "m","owner" to JSONObject().put("moduleId","debug-host").put("sessionId","host-next")))
 val newStage="staging/modules-debug-v2-next"
 domain.command(nextPort,"stage",body("namespace" to "debug/next/m","stage" to newStage))
 domain.file(nextPort,body("operation" to "mkdir","moduleLockToken" to null,"path" to newStage))
 domain.file(nextPort,body("operation" to "writeTextAtomic","moduleLockToken" to null,"path" to "$newStage/value","text" to "new-generation"))
 domain.cleanup(next);domain.cleanup(target);check(File(ctx.filesDir,"foundation/$newStage/value").readText()=="new-generation")
 println("flags,owner,path,real-fsync,late-realm,cancel-drain,idempotent-cleanup=PASS")
 } finally {finish.countDown();server.stop(0)}
}`);
    const source=path.join(session,'src/main/java/org/foundation/session/lite');
    sources.push(...fs.readdirSync(source).filter(n=>n.endsWith('.kt')&&n!=='AndroidLiteKeys.kt').map(n=>path.join(source,n)),path.join(source,'debug/LiteDebugDomain.kt'));
    for(const [pkg,name] of [['files','FoundationDebugModuleStoreV3.kt'],['files','FoundationModuleLockLeaseV3.kt'],['storage','FoundationCommitAndroidFiles.kt'],['storage','FoundationFileTransactions.kt'],['http','FoundationNetworkFenceGuard.kt'],['session','FoundationDebugIdentityRegistry.kt'],['session','FoundationSessionDebugFilesV3.kt']]) sources.push(path.join(root,`packages/foundation-native-${pkg}/android/src/main/java/org/foundation/${pkg}/${name}`));
    const java=path.join(process.env.FOUNDATION_NATIVE_TEST_JDK??'/opt/homebrew/opt/openjdk@17','bin/java');
    const compile=spawnSync(java,['-cp',compiler.join(path.delimiter),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-jvm-target','17','-classpath',cp,'-d',classes,...sources],{encoding:'utf8',timeout:120000});
    assert.equal(compile.status,0,compile.stderr||compile.stdout);
    const run=spawnSync(java,['--add-opens','java.base/java.io=ALL-UNNAMED','--add-opens','java.base/sun.nio.fs=ALL-UNNAMED','-cp',cp,'org.foundation.session.lite.RunnerKt',work],{encoding:'utf8',timeout:30000});
    assert.equal(run.status,0,run.stderr||run.stdout);assert.match(run.stdout,/idempotent-cleanup=PASS/);
  } finally {fs.rmSync(work,{recursive:true,force:true});}
});
