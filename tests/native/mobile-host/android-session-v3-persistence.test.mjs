import {
  androidNativeSource,
  androidNativeCompileSources,
  androidNativeRelativeSource,
  trustedOsBaseKotlin,
} from "../../../packages/tooling/tests/android-native-sources.mjs";
import { disabledCandidateGateKotlin } from "./test-tools/disabled-candidate-gate.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  mkdirSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled =
  process.env.FOUNDATION_NATIVE_SESSION_V3_PERSISTENCE_TESTS === "1";
const jdk =
  process.env.FOUNDATION_NATIVE_TEST_JDK ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
let work,
  classes,
  cp,
  seq = 0;
const native = path.join(
  ROOT,
  "apps/mobile/android/app/src/main/java/com/boilerplate",
);
function exec(bin, args, timeout = 120000) {
  const r = spawnSync(bin, args, { cwd: ROOT, encoding: "utf8", timeout });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
function jar(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const r = jar(p);
      if (r) return r;
    }
  }
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "actual-session-v3-persistence-"));
  classes = path.join(work, "classes");
  mkdirSync(classes);
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
  const jars = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((p) => jar(path.join(cache, p)));
  cp = [
    classes,
    jars[1],
    jars.at(-1),
    jar(path.join(cache, "org.json/json/20180813")),
  ].join(":");
  const provider = path.join(work, "ModelAndroidKeyStore.java");
  writeFileSync(
    provider,
    String.raw`package org.foundation.session;
import java.io.*;import java.security.*;import java.security.cert.Certificate;import java.security.spec.AlgorithmParameterSpec;import java.util.*;import javax.crypto.*;import javax.crypto.spec.SecretKeySpec;import java.nio.file.*;
public class ModelAndroidKeyStore extends Provider {
 public static int aesGenerations=0;
 public ModelAndroidKeyStore(){super("AndroidKeyStore",1.0,"HOST MODEL ONLY, NOT ANDROID KEYSTORE");put("KeyStore.AndroidKeyStore",Store.class.getName());put("KeyGenerator.AES",AES.class.getName());put("KeyGenerator.HmacSHA256",HMAC.class.getName());}
 static File root(){File f=new File(System.getProperty("model.secure"));f.mkdirs();return f;}
 static File file(String alias){return new File(root(),Base64.getUrlEncoder().withoutPadding().encodeToString(alias.getBytes(java.nio.charset.StandardCharsets.UTF_8)));}
 static void save(String alias,SecretKey key){try{File f=file(alias);try(FileOutputStream o=new FileOutputStream(f)){o.write((key.getAlgorithm()+"\n"+Base64.getEncoder().encodeToString(key.getEncoded())).getBytes());o.getFD().sync();}}catch(Exception e){throw new IllegalStateException(e);}}
 public static void fault(String phase){if(phase.equals(System.getProperty("model.cut"))&&!new File(root(),"used").exists()){try{new File(root(),"used").createNewFile();}catch(Exception e){throw new IllegalStateException(e);}if("true".equals(System.getProperty("model.kill")))Runtime.getRuntime().halt(137);throw new IllegalStateException("cut:"+phase);}}
 public static class Store extends KeyStoreSpi {
  public Key engineGetKey(String a,char[] p){try{File f=file(a);if("true".equals(System.getProperty("model.dropOnSeal"))&&a.startsWith("foundation.session.v2.aes.")&&Arrays.stream(Thread.currentThread().getStackTrace()).anyMatch(e->e.getMethodName().equals("sealExisting"))){f.delete();}if(!f.exists())return null;String[] v=Files.readString(f.toPath()).split("\n");return new SecretKeySpec(Base64.getDecoder().decode(v[1]),v[0]);}catch(Exception e){throw new IllegalStateException(e);}}
  public Certificate[] engineGetCertificateChain(String a){return null;}public Certificate engineGetCertificate(String a){return null;}public Date engineGetCreationDate(String a){return new Date();}
  public void engineSetKeyEntry(String a,Key k,char[] p,Certificate[] c){save(a,(SecretKey)k);}public void engineSetKeyEntry(String a,byte[] k,Certificate[] c){throw new UnsupportedOperationException();}public void engineSetCertificateEntry(String a,Certificate c){throw new UnsupportedOperationException();}
  public void engineDeleteEntry(String a){file(a).delete();}public Enumeration<String> engineAliases(){List<String> r=new ArrayList<>();for(String s:root().list())if(!s.equals("used"))r.add(new String(Base64.getUrlDecoder().decode(s),java.nio.charset.StandardCharsets.UTF_8));return Collections.enumeration(r);}public boolean engineContainsAlias(String a){return file(a).exists();}public int engineSize(){return Collections.list(engineAliases()).size();}public boolean engineIsKeyEntry(String a){return engineContainsAlias(a);}public boolean engineIsCertificateEntry(String a){return false;}public String engineGetCertificateAlias(Certificate c){return null;}public void engineStore(OutputStream o,char[] p){}public void engineLoad(InputStream i,char[] p){}
 }
 public static class Gen extends KeyGeneratorSpi {
  String alias;int size=256;String algorithm;Gen(String algorithm){this.algorithm=algorithm;}protected void engineInit(SecureRandom r){}protected void engineInit(int s,SecureRandom r){size=s;}
  protected void engineInit(AlgorithmParameterSpec p,SecureRandom r){try{alias=(String)p.getClass().getMethod("getAlias").invoke(p);size=(Integer)p.getClass().getMethod("getKeySize").invoke(p);}catch(Exception e){throw new IllegalStateException(e);}}
  protected SecretKey engineGenerateKey(){if(algorithm.equals("AES"))aesGenerations++;byte[] b=new byte[size/8];new SecureRandom().nextBytes(b);SecretKey key=new SecretKeySpec(b,algorithm);save(alias,key);if(alias.startsWith("foundation.session.network.retired."))fault("floor:network");if(alias.startsWith("foundation.session.debug.registry."))fault("floor:debug");if(alias.startsWith("foundation.image.identity.v2."))fault("floor:image");if(alias.startsWith("foundation.commit."))fault("floor:commit");return key;}
 }public static class AES extends Gen {public AES(){super("AES");}}public static class HMAC extends Gen {public HMAC(){super("HmacSHA256");}}
}`,
  );
  exec(path.join(jdk, "bin/javac"), ["-d", classes, provider]);
  const sources = [];
  function file(name, value) {
    const p = path.join(work, name);
    writeFileSync(p, value);
    sources.push(p);
  }
  file(
    "Context.kt",
    String.raw`package android.content
import java.io.File
open class Context(val noBackupFilesDir:File,val packageName:String="com.boilerplate"){val applicationContext:Context get()=this;val filesDir:File get()=File(noBackupFilesDir.parentFile,"files").apply{mkdirs()}}`,
  );
  file(
    "Clock.kt",
    String.raw`package android.os
object Looper {fun myLooper():Any?=null;fun getMainLooper():Any=Unit}
object SystemClock {fun elapsedRealtime()=System.nanoTime()/1000000}
object Debug {var calls=0;fun threadCpuTimeNanos():Long {calls++;return java.lang.management.ManagementFactory.getThreadMXBean().currentThreadCpuTime}}
class StatFs(path:String){val availableBytes=java.io.File(path).usableSpace}`,
  );
  file(
    "Keys.kt",
    String.raw`package android.security.keystore
import java.security.spec.AlgorithmParameterSpec
class KeyGenParameterSpec(val alias:String,val keySize:Int):AlgorithmParameterSpec {class Builder(val alias:String,val purposes:Int){private var bits=256;fun setKeySize(v:Int)=apply{bits=v};fun setBlockModes(vararg v:String)=this;fun setEncryptionPaddings(vararg v:String)=this;fun setRandomizedEncryptionRequired(v:Boolean)=this;fun setDigests(vararg v:String)=this;fun build()=KeyGenParameterSpec(alias,bits)}}
object KeyProperties {const val KEY_ALGORITHM_AES="AES";const val KEY_ALGORITHM_HMAC_SHA256="HmacSHA256";const val PURPOSE_SIGN=1;const val PURPOSE_VERIFY=2;const val PURPOSE_ENCRYPT=4;const val PURPOSE_DECRYPT=8;const val BLOCK_MODE_GCM="GCM";const val ENCRYPTION_PADDING_NONE="NoPadding";const val DIGEST_SHA256="SHA-256"}`,
  );
  file(
    "Os.kt",
    String.raw`package android.system
import java.io.*
import java.nio.channels.FileChannel
import java.nio.file.*
import java.util.IdentityHashMap
import org.foundation.session.ModelAndroidKeyStore
class ErrnoException(val call:String,val errno:Int):Exception(call)
class StructStat(val st_mode:Int,val st_size:Long=0,val st_dev:Long=1,val st_ino:Long=1,val st_uid:Int=0,val st_gid:Int=0,val st_nlink:Long=1)
object OsConstants {const val EEXIST=17;const val ENOENT=2;const val O_RDONLY=1;const val O_RDWR=2;const val O_CREAT=4;const val O_NOFOLLOW=8;const val O_NONBLOCK=16;const val O_WRONLY=32;const val O_EXCL=64;fun S_ISLNK(mode:Int)=mode==10;fun S_ISREG(mode:Int)=mode==1;fun S_ISDIR(mode:Int)=mode==2}
object Os {
 fun mkdir(path:String,mode:Int){if(!File(path).mkdir())throw ErrnoException("mkdir",if(File(path).exists())17 else 2)}
 fun getuid()=0
 fun getgid()=0
 private data class Held(val file:File,val channel:FileChannel?,val raf:RandomAccessFile?)
 private val held=IdentityHashMap<FileDescriptor,Held>()
 fun lstat(path:String):StructStat {val p=File(path).toPath();if(!Files.exists(p,LinkOption.NOFOLLOW_LINKS))throw ErrnoException("lstat",2);return StructStat(if(Files.isSymbolicLink(p))10 else if(File(path).isDirectory)2 else 1,File(path).length())}
 fun fstat(fd:FileDescriptor):StructStat {val h=held[fd]?:error("fd");return StructStat(if(h.file.isDirectory)2 else 1,h.file.length())}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor {val f=File(path);if(flags and OsConstants.O_NOFOLLOW!=0)check(!Files.isSymbolicLink(f.toPath()));return if(f.isDirectory){FileDescriptor().also{held[it]=Held(f,FileChannel.open(f.toPath(),StandardOpenOption.READ),null)}}else{if(flags and OsConstants.O_EXCL!=0)check(f.createNewFile());val raf=RandomAccessFile(f,"rw");raf.fd.also{held[it]=Held(f,null,raf)}}}
 fun fsync(fd:FileDescriptor){val h=held[fd]?:error("fd");h.channel?.force(true)?:fd.sync();if(h.file.isDirectory){if(h.file.name=="network-legacy-v3"&&File(h.file,"outer.prepare").exists())ModelAndroidKeyStore.fault("outer");val j=File(h.file,"commit.prepare");if(j.exists()){
  if(System.getProperty("model.corrupt")=="true"&&!File(System.getProperty("model.secure"),"used").exists()){val b=j.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();j.writeBytes(b);File(System.getProperty("model.secure"),"used").createNewFile()}
  ModelAndroidKeyStore.fault("prepared")
 }}}
 fun close(fd:FileDescriptor){val h=held.remove(fd)?:return;h.channel?.close();h.raf?.close()}
 fun rename(from:String,to:String){Files.move(File(from).toPath(),File(to).toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);val f=File(to);if(f.name in setOf("state.enc","index.json")&&File(f.parentFile,"commit.prepare").exists())ModelAndroidKeyStore.fault("candidate")}
}`,
  );
  // Exercise the unchanged production Barrier + ManagedLock. Android OS/KeyStore
  // surfaces remain explicit host models; Session AES/GCM/full codec are real.
  const storage = path.join(
    ROOT,
    "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
  );
  const slot = readFileSync(
    path.join(storage, "FoundationStorageProtectedSlotV3.kt"),
    "utf8",
  );
  file(
    "StoragePathGuards.kt",
    `package org.foundation.storage
import java.io.File
import android.system.*
internal object FoundationStorageProtectedSlotV3 {
${slot.slice(slot.indexOf("    fun checkDirectory(file:"), slot.indexOf("    fun sync(directory:"))}
}`,
  );
  sources.push(
    path.join(storage, "FoundationStorageManagedLockV3.kt"),
    path.join(storage, "FoundationStorageLegacyBarrierV3.kt"),
  );
  file(
    "TimingLog.kt",
    `package android.util
object Log {val messages=java.util.Collections.synchronizedList(mutableListOf<String>());fun e(tag:String,message:String):Int=0;fun d(tag:String,message:String):Int{messages.add(message);return 0}}`,
  );
  const source = readFileSync(
    androidNativeSource(native, "FoundationSessionPackage.kt"),
    "utf8",
  );
  const store =
    source.slice(
      source.indexOf("internal class FoundationSessionStore"),
      source.indexOf("/**\n * Boot -> Session OS lock"),
    ) +
    "\n" +
    trustedOsBaseKotlin();
  file(
    "ActualSessionV3.kt",
    String.raw`package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import android.content.Context
import android.system.Os
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.*
import java.security.*
import java.util.UUID
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject
import org.json.JSONArray
object BuildConfig {const val FOUNDATION_INTERNAL_HOST=true;const val FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED=false}
// The primitive harness never composes V3 owners/auth providers; this is only
// the host flag consumed by Store diagnostics/environment. Its mutable fault
// port tests that a memo cannot bypass the real environment check.
object FoundationSessionHost {var internalHost=true;data class Configuration(val internalHost:Boolean);fun configuration()=Configuration(internalHost)}
` +
      disabledCandidateGateKotlin +
      store +
      String.raw`
fun main(args:Array<String>){


 val x=JSONObject(File(args[0]).readText());val base=File(x.getString("root"));val secure=File(base,"model-keys");System.setProperty("model.secure",secure.path);System.setProperty("model.cut",x.optString("cut"));System.setProperty("model.kill",x.optBoolean("kill").toString());System.setProperty("model.dropOnSeal",x.optBoolean("dropOnSeal").toString());Security.addProvider(ModelAndroidKeyStore());val context=Context(File(base,"no-backup").apply{mkdirs()});val store=FoundationSessionStore(context);val root=File(context.noBackupFilesDir,"foundation-session-v2");val out=JSONObject();val saved=File(base,"test-retained-payload.json");val old=File(base,"test-source.json");val oldCipher=File(base,"test-old-cipher");val policy={v:JSONObject->FoundationSessionPersistenceV3(context.packageName,v.getJSONObject("state").getJSONObject("fence").getString("installation"))}
 fun hash(b:ByteArray)=FoundationRecoverableCommit.hash(b)
 fun sourceState()=JSONObject(old.readText())
 fun target(v:JSONObject):JSONObject {
  if(x.optBoolean("nativeBuilder"))return policy(v).partialMigrationTarget(v,"native-initial-migration")
  val reg=if(v.isNull("debugRegistry"))FoundationDebugIdentityRegistry.newRegistry()else v.getJSONObject("debugRegistry");val p=policy(v);val installation=v.getJSONObject("state").getJSONObject("fence").getString("installation");val life=JSONObject().put("formatVersion",3).put("producerClosedThrough",-1).put("enrollment",JSONObject()).put("candidates",JSONArray()).put("candidateAuthorization",JSONObject.NULL).put("cleanupConfirmation",JSONObject.NULL).put("migration",JSONObject().put("id","migration-a").put("phase","preparing").put("sourceDigests",JSONObject()).put("targetDigests",JSONObject()).put("completedDomains",JSONArray()).put("legacyNetworkAsset",JSONObject.NULL))
  fun head(n:String)=JSONObject().put("formatVersion",3).put("domain",n).put("installation",installation).put("appId",context.packageName).put("revision",0).put("environments",JSONObject()).put("live",JSONArray()).put("legacy",JSONArray()).put("references",if(n=="debug")JSONObject().put("handoffEscrow",reg.get("handoffEscrow"))else JSONObject().put("legacyNegative",JSONObject.NULL))
  val debug=head("debug");val rows=reg.getJSONArray("records");for(i in 0 until rows.length()){val r=rows.getJSONObject(i);debug.getJSONArray("legacy").put(JSONObject().put("identity",r.get("identity")).put("status",r.get("status")).put("payload",JSONObject().put("sessions",r.get("sessions"))).put("sourceVersion",2).put("sourceDigest",p.digest(reg)))}
  return JSONObject().put("schema",3).put("state",v.get("state")).put("credentials",v.get("credentials")).put("pending",v.get("pending")).put("receipts",v.get("receipts")).put("lifecycleReceipts",JSONArray()).put("lifecycle",life).put("debugHead",debug).put("networkHead",head("network"))
 }
 fun modify(v:JSONObject,kind:String){when(kind){
  "public"->v.getJSONObject("state").getJSONObject("fence").put("revision",10)
  "generation"->v.getJSONObject("state").getJSONObject("fence").put("generation",4)
  "secret"->v.getJSONObject("credentials").put("accessToken","changed-synthetic")
  "receipt"->v.put("receipts",JSONArray())
  "legacy"->v.getJSONObject("debugHead").put("legacy",JSONArray())
  "stage"->v.getJSONObject("debugHead").getJSONArray("legacy").getJSONObject(0).getJSONObject("payload").getJSONArray("sessions").getJSONObject(0).put("stages",JSONArray())
  "escrow"->v.getJSONObject("debugHead").getJSONObject("references").put("handoffEscrow",JSONObject.NULL)
  "coverage"->v.getJSONObject("debugHead").getJSONObject("environments").put("development",JSONObject().put("coverageId","new-coverage").put("startGeneration",3).put("retiredThrough",-1))
  "closed"->v.getJSONObject("lifecycle").put("producerClosedThrough",0)
  "unknown-digest"->v.getJSONObject("lifecycle").getJSONObject("migration").getJSONObject("sourceDigests").put("image","a".repeat(64))
 "unknown-target-digest"->v.getJSONObject("lifecycle").getJSONObject("migration").getJSONObject("targetDigests").put("image","a".repeat(64))
  "phase"->v.getJSONObject("lifecycle").getJSONObject("migration").put("phase","publishing")
  "completed"->v.getJSONObject("lifecycle").getJSONObject("migration").put("completedDomains",JSONArray().put("network"))
  "headjump"->v.getJSONObject("debugHead").put("revision",2)
  "revision"->{v.getJSONObject("debugHead").put("revision",v.getJSONObject("debugHead").getLong("revision")+1);v.getJSONObject("networkHead").put("revision",v.getJSONObject("networkHead").getLong("revision")+1);v.getJSONObject("lifecycle").getJSONObject("migration").put("targetDigests",JSONObject().put("debug","f".repeat(64)).put("network","e".repeat(64)))}
  "capacity"->v.getJSONObject("debugHead").getJSONArray("legacy").getJSONObject(0).getJSONObject("payload").getJSONArray("sessions").getJSONObject(0).getJSONArray("stages").put("x".repeat(400000))
  "shape"->v.put("unknown",true)
  else->if(kind.isNotEmpty())error("unknown mutation")
 }}
 fun describe(v:JSONObject){out.put("schema",v.getInt("schema")).put("state",v.get("state"));if(v.getInt("schema")==3){val p=policy(v);val src=sourceState();out.put("publicPreserved",p.same(v.get("state"),src.get("state"))).put("secretPreserved",p.same(v.get("credentials"),src.get("credentials"))).put("receiptsPreserved",p.same(v.get("receipts"),src.get("receipts"))).put("heads",JSONObject().put("debug",v.getJSONObject("debugHead").get("revision")).put("network",v.getJSONObject("networkHead").get("revision")));saved.writeText(v.toString())}}
 fun action(work:()->Unit){if(x.getString("action")=="storage-source-guard"||x.getString("action").startsWith("memo-"))work()else store.locked{work()}}
 try{action{when(x.getString("action")){
 "init"->{val v=store.read("boot-a","realm-a","development");v.getJSONObject("state").getJSONObject("fence").put("generation",3).put("revision",9);if(x.optBoolean("auth",true)){v.getJSONObject("state").put("phase","authenticated").put("accountId","account-a").put("expiresAt",9007199254740000L);v.put("credentials",JSONObject().put("accessToken","synthetic-not-secret").put("refreshToken","synthetic-refresh").put("expiresAt",9007199254740000L))};val r=FoundationDebugIdentityRegistry.newRegistry();val prior=JSONObject(v.getJSONObject("state").toString());prior.getJSONObject("fence").put("generation",2);val id=JSONObject().put("installation",prior.getJSONObject("fence").get("installation")).put("appId",context.packageName).put("environment","development").put("accountId",prior.get("accountId")).put("generation",2);FoundationDebugIdentityRegistry.prepare(r,id,prior.getJSONObject("fence"),prior,null,context.packageName,0);val request=JSONObject().put("identity",id).put("fence",prior.get("fence")).put("debugSessionId","session-a").put("moduleId","module-a").put("namespace","debug/session-a/module-a").put("owner",JSONObject().put("moduleId","debug-controller").put("sessionId",if(x.optBoolean("emojiOwner"))"owner-a\uD83D\uDE00" else "owner-a"));FoundationDebugIdentityRegistry.register(r,request,prior,context.packageName,0);val stage=JSONObject(request.toString()).put("stage","staging/modules-debug-v2-stage-a");FoundationDebugIdentityRegistry.registerStage(r,stage,prior,context.packageName,0);val repair=JSONObject(request.toString()).put("stage",stage.get("stage")).put("journal","journals/debug-v2-repair-a.json").put("target","installed/debug/session-a/module-a/"+"a".repeat(64)).put("quarantine","quarantine/debug-v2-repair-a");FoundationDebugIdentityRegistry.registerRepair(r,repair,prior,context.packageName,0);val link="foundation-debug://session?url=https://example.invalid/a\\/b";val handoff=JSONObject(request.toString()).put("link",link).put("digest",hash(link.toByteArray())).put("expiresAt",9007199254740000L);FoundationDebugIdentityRegistry.registerHandoff(r,handoff,prior,context.packageName,0);r.put("handoffEscrow",JSONObject().put("sourceIdentity",id).put("targetGeneration",3).put("restoreTicket","restore-a").put("eligibleIdentity",JSONObject.NULL).put("debugSessionId",request.get("debugSessionId")).put("moduleId",request.get("moduleId")).put("namespace",request.get("namespace")).put("link",link).put("digest",handoff.get("digest")).put("expiresAt",handoff.get("expiresAt")));v.put("debugRegistry",if(x.optBoolean("missingMapping"))JSONObject.NULL else r);v.put("networkRetirements",if(x.optBoolean("emptyNetwork"))JSONArray()else JSONArray().put("b".repeat(64)).put("a".repeat(64)));v.getJSONArray("receipts").put(JSONObject().put("requestHash","a".repeat(64)).put("receipt",JSONObject().put("operationId","source-op").put("status","committed").put("code","OK").put("state",JSONObject(v.getJSONObject("state").toString())).put("ticket",JSONObject.NULL)));if(x.optBoolean("refreshPending"))v.put("pending",JSONObject().put("kind","refresh").put("ticket","refresh-a").put("ownerBoot","boot-a").put("ownerRealm","realm-a").put("deadline",9007199254740000L));if(x.optBoolean("transitionPending")){val previous=JSONObject(v.getJSONObject("state").toString());previous.getJSONObject("fence").put("generation",2).put("revision",8);v.getJSONObject("state").put("accountId",JSONObject.NULL).put("expiresAt",JSONObject.NULL).put("phase","transitioning").put("cleanupPending",true);v.put("credentials",JSONObject.NULL).put("pending",JSONObject().put("kind","transition").put("ticket","transition-a").put("ownerBoot","boot-a").put("ownerRealm","realm-a").put("cleanupPrevious",previous).put("acknowledged",false).put("intent","restore"))};store.write(v);val src=store.read("boot-a","realm-a","development");old.writeText(src.toString());oldCipher.writeBytes(File(root,"state.enc").readBytes());describe(src)}
 // This invokes the actual private pure decoder; it grants no producer/current
 // authority. AES/GCM, composite construction, full codec and OS FileLock are real;
 // only Android KeyStore/host policy surfaces above are explicit host models.
 "memo-probe", "memo-origin"->{
   val kind=x.getString("kind")
   val cipher=File(root,"state.enc").readBytes()
   val before=cipher.copyOf()
   val rawMethod=store.javaClass.getDeclaredMethod("rawPayload",ByteArray::class.java).apply{isAccessible=true}
   val cryptMethod=store.javaClass.getDeclaredMethod("crypt",ByteArray::class.java,java.lang.Boolean.TYPE,String::class.java).apply{isAccessible=true}
   fun raw(s:FoundationSessionStore=store,bytes:ByteArray=cipher):JSONObject=rawMethod.invoke(s,bytes) as JSONObject
   fun seal(bytes:ByteArray)=cryptMethod.invoke(store,bytes,true,"state") as ByteArray
   fun refused(work:()->Unit){var failed=false;try{work()}catch(e:Exception){failed=true};check(failed){"expected real native refusal"}}
   val reports=JSONArray()
   fun report(work:()->Unit){android.util.Log.messages.clear();work();reports.put(JSONArray(android.util.Log.messages.toList()))}
   fun scope(work:()->Unit){if(x.getString("action")=="memo-origin")store.withOriginPayloadCapsule(work)else store.locked(work)}
   when(kind){
     "repeat"->report{scope{
       val first=raw()
       val original=first.toString()
       check(first.get("schema") is Long)
       check(first.getJSONObject("state").getJSONObject("fence").get("revision") is Long)
       check(first.getJSONObject("state").get("cleanupPending") is Boolean)
       first.getJSONObject("state").getJSONObject("fence").put("revision",-1)
       first.getJSONObject("state").put("cleanupPending",true)
       first.getJSONArray("lifecycleReceipts").put(JSONObject().put("injected",true))
       first.getJSONObject("lifecycle").put("candidateAuthorization",JSONObject().put("injected",true))
       val next=raw(FoundationSessionStore(context))
       check(next.toString()==original)
       check(next.getJSONObject("lifecycle").get("candidateAuthorization")===JSONObject.NULL)
       check(next.getJSONArray("lifecycleReceipts").length()==0)
       raw()
     }}
     "bytes-lru"->{
       val plain=cryptMethod.invoke(store,cipher,false,"state") as ByteArray
       val a=seal(plain);val b=seal(plain+byteArrayOf(10));val c=seal(plain+byteArrayOf(32))
       plain.fill(0)
       report{scope{for(bytes in listOf(a,b,a,c,a,b))raw(bytes=bytes)}}
     }
     "schema2"->report{scope{raw();raw()}}
     "operation"->{report{scope{raw();raw()}};report{scope{raw();raw()}};report{raw();raw()}}
     "exception"->{report{try{scope{raw();error("synthetic-work-failure")}}catch(e:IllegalStateException){check(e.message=="synthetic-work-failure")}};report{scope{raw();raw()}}}
     "thread"->report{scope{
       raw();var failure:Throwable?=null
       val t=Thread{try{raw();raw()}catch(e:Throwable){failure=e}}
       t.start();t.join();failure?.let{throw it};raw()
     }}
     "installation"->report{scope{
       raw();val marker=File(root,"installation.id");val original=marker.readBytes()
       try{marker.writeText("12345678-1234-1234-1234-123456789abc");refused{raw()}}finally{marker.writeBytes(original)}
       raw()
     }}
     "key"->report{scope{
       raw();val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};val alias="foundation.session.v2.aes."+context.packageName
       val original=keys.getKey(alias,null)
       try{keys.deleteEntry(alias);refused{raw()}}finally{keys.setKeyEntry(alias,original,null,null)}
       raw()
     }}
     "environment"->report{scope{
       raw();try{FoundationSessionHost.internalHost=false;refused{raw()}}finally{FoundationSessionHost.internalHost=true};raw()
     }}
     "root"->report{scope{
       raw();val otherContext=Context(File(base,"other-no-backup").apply{mkdirs()});val otherRoot=File(otherContext.noBackupFilesDir,"foundation-session-v2").apply{mkdirs()}
       File(otherRoot,"installation.id").writeBytes(File(root,"installation.id").readBytes())
       raw(FoundationSessionStore(otherContext));raw()
     }}
     "invalid"->{
       val plain=cryptMethod.invoke(store,cipher,false,"state") as ByteArray
       val duplicate=seal(("{\"schema\":3,"+String(plain,Charsets.UTF_8).drop(1)).toByteArray())
       plain.fill(0)
       report{scope{raw();refused{raw(bytes=duplicate)};refused{raw(bytes=duplicate)};raw()}}
     }
     "owned-zeroing"->{
       var owned:ByteArray?=null
       report{scope{
         raw()
         val local=FoundationSessionStore::class.java.getDeclaredField("originPayloadCapsules").apply{isAccessible=true}.get(null) as ThreadLocal<*>
         val capsule=local.get()!!
         val entry=capsule.javaClass.getDeclaredField("entry").apply{isAccessible=true}.get(capsule)!!
         owned=entry.javaClass.getDeclaredField("plain").apply{isAccessible=true}.get(entry) as ByteArray
         check(owned!!.any{it.toInt()!=0});raw()
       }}
       check(owned!!.all{it.toInt()==0});out.put("ownedPlainZeroed",true)
     }
     "nested"->report{scope{raw();scope{raw();raw()};raw()}}
     else->error("unknown memo case")
   }
   check(cipher.contentEquals(before))
   out.put("timings",reports).put("callerCipherUnchanged",true)
 }
 "memo-binding"->{
   val kind=x.getString("kind");val cipher=File(root,"state.enc").readBytes()
   val originalCipher=cipher.copyOf()
   val method=store.javaClass.getDeclaredMethod("candidateBinding",ByteArray::class.java,Map::class.java).apply{isAccessible=true}
   val floorMethod=store.javaClass.getDeclaredMethod("currentFloors").apply{isAccessible=true}
   val prefixMethod=store.javaClass.getDeclaredMethod("commitFloorPrefix",String::class.java).apply{isAccessible=true}
   val rawMethod=store.javaClass.getDeclaredMethod("rawPayload",ByteArray::class.java).apply{isAccessible=true}
   val cryptMethod=store.javaClass.getDeclaredMethod("crypt",ByteArray::class.java,java.lang.Boolean.TYPE,String::class.java).apply{isAccessible=true}
   fun floors(s:FoundationSessionStore=store)=floorMethod.invoke(s) as Map<String,FoundationCommitFloor?>
   fun bind(s:FoundationSessionStore=store,bytes:ByteArray=cipher){method.invoke(s,bytes,floors(s))}
   fun seal(bytes:ByteArray)=cryptMethod.invoke(store,bytes,true,"state") as ByteArray
   fun refused(work:()->Unit){var failed=false;try{work()}catch(e:Exception){failed=true};check(failed){"expected native binding refusal"}}
   val reports=JSONArray()
   fun report(work:()->Unit){android.util.Log.messages.clear();work();reports.put(JSONArray(android.util.Log.messages.toList()))}
   when(kind){
     "repeat"->report{store.locked{
       bind();val changed=rawMethod.invoke(store,cipher) as JSONObject
       changed.getJSONObject("networkHead").getJSONObject("references").getJSONObject("legacyNegative").put("assetId","mutated-returned-copy")
       bind(FoundationSessionStore(context));bind()
     }}
     "scopes"->{
       report{try{store.locked{bind();bind();error("synthetic-after-binding")}}catch(e:IllegalStateException){check(e.message=="synthetic-after-binding")}}
       report{store.locked{bind();bind()}}
       report{bind();bind()}
     }
     "bytes-lru"->{
       val plain=cryptMethod.invoke(store,cipher,false,"state") as ByteArray
       val a=seal(plain);val b=seal(plain+byteArrayOf(10));val c=seal(plain+byteArrayOf(32));plain.fill(0)
       report{store.locked{for(bytes in listOf(a,b,a,c,a,b))bind(bytes=bytes)}}
     }
     "pure-invalid"->{
       val v=JSONObject(saved.readText());v.getJSONObject("lifecycle").getJSONObject("migration").getJSONObject("targetDigests").put("network","0".repeat(64))
       val bad=seal(v.toString().toByteArray())
       report{store.locked{bind();refused{bind(bytes=bad)};refused{bind(bytes=bad)};bind()}}
     }
     "asset", "delete-asset"->report{store.locked{
       bind();val file=File(root,"network-legacy-v3/negative.enc");val original=file.readBytes()
       try{if(kind=="asset"){val bad=original.copyOf();bad[bad.size-1]=(bad.last().toInt() xor 1).toByte();file.writeBytes(bad)}else check(file.delete());refused{bind()}}finally{file.writeBytes(original)}
       bind()
     }}
     "network-floor", "debug-floor"->report{store.locked{
       bind();val name=kind.removeSuffix("-floor");val prefix=prefixMethod.invoke(store,name) as String
       val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
       val original=keys.aliases().asSequence().filter{it.startsWith(prefix)}.associateWith{keys.getKey(it,null)};check(original.isNotEmpty())
       try{original.keys.forEach{keys.deleteEntry(it)};refused{bind()}}finally{original.forEach{(alias,key)->keys.setKeyEntry(alias,key,null,null)}}
       bind()
     }}
     "key"->report{store.locked{
       bind();val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};val alias="foundation.session.v2.aes."+context.packageName;val original=keys.getKey(alias,null)
       try{keys.deleteEntry(alias);refused{bind()}}finally{keys.setKeyEntry(alias,original,null,null)};bind()
     }}
     "installation"->report{store.locked{
       bind();val marker=File(root,"installation.id");val original=marker.readBytes()
       try{marker.writeText("12345678-1234-1234-1234-123456789abc");refused{bind()}}finally{marker.writeBytes(original)};bind()
     }}
     "environment"->report{store.locked{
       bind();try{FoundationSessionHost.internalHost=false;refused{bind()}}finally{FoundationSessionHost.internalHost=true};bind()
     }}
     "reference-copy"->store.locked{
       val value=rawMethod.invoke(store,cipher) as JSONObject
       val policy=policy(value);val facts=policy.preparePure(value);val reference=policy.reference(value)!!
       val canonical=FoundationDebugIdentityRegistry.canonical(reference)
       val physical=store.javaClass.getDeclaredMethod("physicalAsset",JSONObject::class.java).apply{isAccessible=true}
       var observations=0
       repeat(3){policy.bindDynamic(facts,floors()){ref->
         observations++;check(FoundationDebugIdentityRegistry.canonical(ref)==canonical)
         for(name in listOf("sourceVersion","sourceCount","formatVersion"))check(ref.get(name) is Long)
         for(name in listOf("network","debug","commit"))if(!ref.getJSONObject("sourceFloors").isNull(name))check(ref.getJSONObject("sourceFloors").getJSONObject(name).get("version") is Long)
         val asset=physical.invoke(store,ref) as JSONObject
         ref.put("assetId","mutated-witness-copy");ref.getJSONObject("sourceFloors").put("debug",JSONObject.NULL)
         asset
       }}
       check(observations==3)
       refused{FoundationSessionPersistenceV3("other.native.app",reference.getString("installation")).bindDynamic(facts,floors()){observations++;error("wrong scope reached witness")}}
       refused{FoundationSessionPersistenceV3(context.packageName,"12345678-1234-1234-1234-123456789abc").bindDynamic(facts,floors()){observations++;error("wrong installation reached witness")}}
       check(observations==3);check(FoundationDebugIdentityRegistry.canonical(reference)==canonical)
       out.put("canonicalReferenceAndLongsPreserved",true).put("witnessMutationIsolated",true)
     }
     else->error("unknown binding memo case")
   }
   check(cipher.contentEquals(originalCipher));out.put("timings",reports).put("callerCipherUnchanged",true)
 }
 "migrate"->{store.persistedPayload();val v=target(sourceState());modify(v,x.optString("change"));out.put("status",store.controlledMigrationV3(v).name);describe(store.persistedPayload())}
 "storage-source-guard"->{
   val throwClassifier=x.optBoolean("throwClassifier");var classified=false;var calls=0
   FoundationStorageLegacyBarrierV3.configureSourceGuard { nativeContext ->
     calls++;if(throwClassifier)error("synthetic-classifier-failure")
     FoundationSessionStore(nativeContext).let{ source->source.locked { classified=source.usesSchema3ReadOnly();classified }}
   }
   check(!File(context.filesDir,"foundation-storage-v3").exists())
   val refused=JSONArray();val permitted=JSONArray()
   for(p in listOf("pointers/storage/scope.json","Pointers/Storage/scope.json","POINTERS/STORAGE-ACCOUNTS/account.json")){
     try{FoundationStorageLegacyBarrierV3.withTransaction(context){FoundationStorageLegacyBarrierV3.checkAccess(p)};error("reserved path escaped")}
     catch(e:IllegalStateException){check(e.message=="E_STORAGE_V3_REQUIRED");refused.put(p)}
   }
   val before=calls
   for(p in listOf("installed/demo/manifest.json","pointers/module-current.json","staging/modules-release-demo")){
     FoundationStorageLegacyBarrierV3.withTransaction(context){FoundationStorageLegacyBarrierV3.checkAccess(p)};permitted.put(p)
   }
   check(calls==before)
   val managed=File(context.filesDir,"foundation-storage-v3")
   check(managed.list()!!.toSet()==setOf("locks"))
   check(!KeyStore.getInstance("AndroidKeyStore").apply{load(null)}.aliases().asSequence().any{it.startsWith("foundation.storage.v3.")})
   out.put("classifiedSource3",classified).put("classifierThrows",throwClassifier).put("refused",refused).put("permitted",permitted).put("storageHeadMinted",false)
 }
 "load"->describe(store.persistedPayload())
 "old-read"->store.read("boot-a","realm-a","development")
 "old-write"->store.write(sourceState())
 "write"->{val v=store.persistedPayload();modify(v,x.optString("change","revision"));store.writeV3(v);describe(store.persistedPayload())}
 "bad-without-read"->{val v=JSONObject(saved.readText());modify(v,x.optString("change","capacity"));store.writeV3(v)}
 "stale-migration"->{val v=store.persistedPayload();val candidate=target(v);val another=FoundationSessionStore(context);val w=another.read("boot-a","realm-a","development");another.write(w);val latest=hash(File(root,"state.enc").readBytes());try{store.controlledMigrationV3(candidate);error("stale migration permitted")}catch(e:Exception){out.put("staleError",e.message)};check(hash(File(root,"state.enc").readBytes())==latest);val fresh=store.persistedPayload();out.put("status",store.controlledMigrationV3(target(fresh)).name);describe(store.persistedPayload())}
 "same-write"->{val v=store.persistedPayload();store.writeV3(v);describe(store.persistedPayload())}
 "stale"->{val v=store.persistedPayload();val another=FoundationSessionStore(context);val w=another.persistedPayload();modify(w,"revision");another.writeV3(w);val hashBefore=hash(File(root,"state.enc").readBytes());try{store.writeV3(v);error("stale permitted")}catch(e:Exception){out.put("staleError",e.message)};check(hash(File(root,"state.enc").readBytes())==hashBefore);describe(another.persistedPayload())}
 "tamper-source"->{val text=old.readText();val kind=x.getString("kind");val clear=when(kind){"duplicate-same"->text.replaceFirst("{","{\"schema\":2,").toByteArray();"duplicate-different"->text.replaceFirst("{","{\"schema\":3,").toByteArray();"escaped-schema"->text.replaceFirst("{","{\"\\u0073chema\":2,").toByteArray();"exponent-large"->text.replace("\"schema\":2","\"schema\":1e2147483647").toByteArray();"exponent-small"->text.replace("\"schema\":2","\"schema\":1e-2147483647").toByteArray();"fraction"->text.replace("\"schema\":2","\"schema\":2.0000000000000000000000000001").toByteArray();"high-surrogate"->text.replace("synthetic-not-secret","synthetic-not-secret\\ud800").toByteArray();"low-surrogate"->text.replace("synthetic-not-secret","synthetic-not-secret\\udc00").toByteArray();"escaped-emoji"->text.replace("owner-a\uD83D\uDE00","owner-a\\ud83d\\ude00").toByteArray();else->text.toByteArray()+byteArrayOf(255.toByte())};val crypt=store.javaClass.getDeclaredMethod("crypt",ByteArray::class.java,java.lang.Boolean.TYPE,String::class.java).apply{isAccessible=true};File(root,"state.enc").writeBytes(crypt.invoke(store,clear,true,"state") as ByteArray);val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};keys.aliases().asSequence().toList().filter{it.startsWith("foundation.commit.session.")}.forEach{keys.deleteEntry(it)}}
 "replay"->File(root,"state.enc").writeBytes(oldCipher.readBytes())
 "asset-delete"->File(root,"network-legacy-v3/negative.enc").delete()
 else->error("action")
 };out.put("ok",true)}}catch(e:Exception){out.put("error",(e.cause?:e).message?:"error")}
 val active=File(root,"state.enc");if(active.exists())out.put("hash",hash(active.readBytes()));out.put("inner",File(root,"commit.prepare").exists()).put("outer",File(root,"network-legacy-v3/outer.prepare").exists());val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};out.put("aesGenerations",ModelAndroidKeyStore.aesGenerations).put("aliases",JSONArray(ks.aliases().asSequence().toList().sorted()));print(out.toString())
}`,
  );
  exec(path.join(jdk, "bin/java"), [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    cp,
    "-d",
    classes,
    ...[
      "FoundationRecoverableCommit.kt",
      "FoundationMetadataCommitPolicy.kt",
      "FoundationCommitAndroidFiles.kt",
      "FoundationNetworkFenceGuard.kt",
      "FoundationDebugIdentityRegistry.kt",
      "FoundationNetworkLegacyComposite.kt",
      "FoundationNetworkLegacyFiles.kt",
      "FoundationSessionPersistenceV3.kt",
      "FoundationSessionPayloadCodecV3.kt",
      "FoundationSessionLifecyclePolicyV3.kt",
    ]
      .flatMap((n) => androidNativeCompileSources(native, n))
      .filter((p) => !p.endsWith("/SessionHostConfiguration.kt")),
    ...sources,
  ]);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
function run(input, killed = false) {
  prepare();
  const f = path.join(work, `input-${++seq}.json`);
  writeFileSync(f, JSON.stringify(input));
  const r = spawnSync(
    path.join(jdk, "bin/java"),
    ["-cp", cp, "org.foundation.session.ActualSessionV3Kt", f],
    { cwd: ROOT, encoding: "utf8", timeout: 120000 },
  );
  if (killed) {
    assert.equal(r.status, 137, r.stderr || r.stdout);
    return;
  }
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}
function fixture(options = {}) {
  prepare();
  const root = mkdtempSync(path.join(work, "fs-"));
  const init = run({ root, action: "init", ...options });
  assert.equal(init.ok, true, JSON.stringify(init));
  return { root, init };
}
function snapshot(f) {
  const base = f.root;
  const files = readdirSync(base, { withFileTypes: true, recursive: true });
  return Object.fromEntries(
    files
      .filter((e) => e.isFile() && !e.name.startsWith("test-"))
      .map((e) => {
        const p = path.join(e.parentPath, e.name);
        return [path.relative(base, p), readFileSync(p).toString("base64")];
      })
      .sort((a, b) => a[0].localeCompare(b[0])),
  );
}
function blocked(f, action, extra = {}) {
  const before = snapshot(f);
  const r = run({ root: f.root, action, ...extra });
  assert.ok(r.error, JSON.stringify(r));
  assert.deepEqual(snapshot(f), before);
  return r;
}
function t(name, fn) {
  test(name, { skip: !enabled }, fn);
}
function migrated() {
  const f = fixture();
  const r = run({ root: f.root, action: "migrate" });
  assert.equal(r.status, "COMMITTED", JSON.stringify(r));
  assert.equal(r.schema, 3);
  return { f, r };
}
t(
  "actual original Store/key/floors/WAL + actual full codec + actual composite preserve native source facts",
  () => {
    const { f, r } = migrated();
    assert.equal(r.publicPreserved, true);
    assert.equal(r.secretPreserved, true);
    assert.equal(r.receiptsPreserved, true);
    assert.equal(r.state.fence.generation, 3);
    assert.equal(r.state.fence.revision, 9);
    assert.equal(r.inner, false);
    assert.equal(r.outer, false);
    assert.equal(run({ root: f.root, action: "load" }).schema, 3);
  },
);
for (const action of ["old-read", "old-write"])
  t(
    `schema3 ${action} explicitly refuses old consumers with no mutation`,
    () => {
      const { f } = migrated();
      blocked(f, action);
    },
  );
t(
  "metadata-only v3 ordinary writer permits same facts / head +1 and native recomputes digests",
  () => {
    const { f, r } = migrated();
    const next = run({ root: f.root, action: "write" });
    assert.equal(next.ok, true, JSON.stringify(next));
    assert.deepEqual(next.heads, { debug: 1, network: 1 });
    assert.equal(next.publicPreserved, true);
    assert.equal(next.secretPreserved, true);
    assert.equal(next.receiptsPreserved, true);
    const a = r.aliases.filter((a) =>
      a.startsWith("foundation.session.network.retired."),
    );
    assert.deepEqual(
      next.aliases.filter((a) =>
        a.startsWith("foundation.session.network.retired."),
      ),
      a,
    );
    assert.equal(run({ root: f.root, action: "load" }).schema, 3);
  },
);
for (const change of [
  "public",
  "generation",
  "secret",
  "receipt",
  "legacy",
  "stage",
  "escrow",
  "coverage",
  "closed",
  "unknown-digest",
  "phase",
  "completed",
  "headjump",
  "capacity",
  "shape",
])
  t(`metadata-only refuses ${change} and preserves all durable bytes`, () => {
    const { f } = migrated();
    blocked(f, "write", { change });
  });
for (const change of [
  "public",
  "generation",
  "secret",
  "receipt",
  "legacy",
  "stage",
  "escrow",
  "closed",
  "unknown-digest",
  "capacity",
  "shape",
])
  t(
    `controlled migration rejects ${change} without publishing asset/floor`,
    () => blocked(fixture(), "migrate", { change }),
  );
t("unmapped source registry is retained and migration refused", () =>
  blocked(fixture({ missingMapping: true }), "migrate"),
);
t("private v3 CAS rejects another committed native metadata update", () => {
  const { f } = migrated();
  const r = run({ root: f.root, action: "stale" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.staleError, /CAS/);
  assert.equal(r.heads.debug, 1);
});
for (const cut of [
  "outer",
  "prepared",
  "floor:debug",
  "floor:commit",
  "candidate",
])
  t(
    `real Store composite resumes same exact candidate after process halt at ${cut}`,
    () => {
      const f = fixture();
      run({ root: f.root, action: "migrate", cut, kill: true }, true);
      const r = run({ root: f.root, action: "load" });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.schema, 3);
      assert.equal(r.publicPreserved, true);
      assert.equal(r.secretPreserved, true);
      assert.equal(r.receiptsPreserved, true);
      assert.equal(r.outer, false);
      assert.equal(r.inner, false);
    },
  );
for (const cut of ["prepared", "floor:debug", "floor:commit", "candidate"])
  t(`actual v3 ordinary candidate branch recovers ${cut}`, () => {
    const { f } = migrated();
    run({ root: f.root, action: "write", cut, kill: true }, true);
    const r = run({ root: f.root, action: "load" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.heads.debug, 1);
    assert.equal(r.state.fence.revision, 9);
  });
for (const change of ["capacity", "shape"])
  t(
    `bad new ${change} request does not recover an existing legitimate ordinary WAL`,
    () => {
      const { f } = migrated();
      run(
        { root: f.root, action: "write", cut: "floor:debug", kill: true },
        true,
      );
      assert.match(
        blocked(f, "bad-without-read", { change }).error,
        change === "capacity"
          ? /E_IDENTITY_METADATA_CAPACITY/
          : /E_INVALID_REQUEST/,
      );
      const r = run({ root: f.root, action: "load" });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.heads.debug, 1);
    },
  );
t(
  "replay of original v2 cipher after schema3 commit is blocked by actual persisted floors",
  () => {
    const { f } = migrated();
    assert.equal(run({ root: f.root, action: "replay" }).ok, true);
    blocked(f, "load");
  },
);
t(
  "schema3 referenced asset loss blocks actual Store load and is not silently rebuilt",
  () => {
    const { f } = migrated();
    assert.equal(run({ root: f.root, action: "asset-delete" }).ok, true);
    blocked(f, "load");
  },
);
for (const options of [
  { auth: false },
  { emptyNetwork: true },
  { auth: false, emptyNetwork: true },
])
  t(
    `actual controlled source options ${JSON.stringify(options)} preserve empty authenticated negative asset`,
    () => {
      const f = fixture(options);
      const r = run({ root: f.root, action: "migrate" });
      assert.equal(r.status, "COMMITTED", JSON.stringify(r));
      assert.equal(r.publicPreserved, true);
      assert.equal(r.secretPreserved, true);
      assert.equal(run({ root: f.root, action: "load" }).schema, 3);
    },
  );
for (const kind of [
  "duplicate-same",
  "duplicate-different",
  "escaped-schema",
  "bad-utf8",
])
  t(
    `actual authenticated legacy raw classifier rejects ${kind} before lossy platform parsing`,
    () => {
      const f = fixture();
      assert.equal(
        run({ root: f.root, action: "tamper-source", kind }).ok,
        true,
      );
      const r = blocked(f, "load");
      if (kind !== "bad-utf8") assert.match(r.error, /duplicate JSON field/);
    },
  );
t(
  "metadata-only writer refuses unknown Image/Storage target digest declaration",
  () => {
    const { f } = migrated();
    blocked(f, "write", { change: "unknown-target-digest" });
  },
);
t(
  "private persistence cannot enroll key or installation on a fresh unknown source",
  () => {
    prepare();
    const root = mkdtempSync(path.join(work, "fresh-"));
    const r = run({ root, action: "load" });
    assert.match(r.error, /Existing Session key/);
    assert.deepEqual(r.aliases, []);
    assert.equal(
      readdirSync(path.join(root, "no-backup/foundation-session-v2")).includes(
        "installation.id",
      ),
      false,
    );
  },
);
t(
  "controlled migration old observation cannot survive identical-facts v2 re-seal; explicit fresh load allows retry",
  () => {
    const f = fixture();
    const r = run({ root: f.root, action: "stale-migration" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.staleError, /CAS/);
    assert.equal(r.status, "COMMITTED");
    assert.equal(r.publicPreserved, true);
  },
);
t(
  "same-facts native metadata reseal remains allowed without changing head revisions",
  () => {
    const { f } = migrated();
    const r = run({ root: f.root, action: "same-write" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.heads, { debug: 0, network: 0 });
  },
);
for (const action of ["migrate", "write"])
  t(
    `AES key disappearing inside actual ${action} seal is not regenerated and floors do not advance`,
    () => {
      const f = action === "write" ? migrated().f : fixture();
      const before = snapshot(f);
      const r = run({ root: f.root, action, dropOnSeal: true });
      assert.match(r.error, /Missing session key/);
      assert.equal(r.aesGenerations, 0);
      const after = snapshot(f);
      const removed = Object.keys(before).filter((k) => !(k in after));
      assert.equal(removed.length, 1);
      assert.ok(removed[0].startsWith("model-keys/"));
      const expected = { ...before };
      delete expected[removed[0]];
      assert.deepEqual(after, expected);
      assert.equal(r.outer, false);
      assert.equal(r.inner, false);
    },
  );
for (const kind of [
  "exponent-large",
  "exponent-small",
  "fraction",
  "high-surrogate",
  "low-surrogate",
])
  t(
    `actual legacy raw precheck rejects ${kind} before branch without destructive recovery`,
    () => {
      const f = fixture();
      assert.equal(
        run({ root: f.root, action: "tamper-source", kind }).ok,
        true,
      );
      const start = Date.now();
      const r = blocked(f, "load");
      if (kind.includes("surrogate")) assert.match(r.error, /UTF16/);
      assert.ok(Date.now() - start < 2000);
    },
  );
t(
  "actual legacy raw precheck accepts well formed literal/escaped emoji and keeps trusted v2 floor",
  () => {
    const f = fixture({ emojiOwner: true });
    assert.equal(run({ root: f.root, action: "load" }).schema, 2);
    assert.equal(
      run({ root: f.root, action: "tamper-source", kind: "escaped-emoji" }).ok,
      true,
    );
    const r = run({ root: f.root, action: "load" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.schema, 2);
  },
);
for (const options of [{ refreshPending: true }, { transitionPending: true }])
  t(
    `actual nonquiescent source ${JSON.stringify(options)} remains unchanged and migration refused`,
    () => blocked(fixture(options), "migrate"),
  );

t(
  "actual authenticated Source3 closes generic Storage before first head, including aliases; classifier failure is fail-closed",
  () => {
    for (const throwClassifier of [false, true]) {
      const { f } = migrated();
      const sourceBefore = readFileSync(
        path.join(f.root, "no-backup/foundation-session-v2/state.enc"),
      );
      const r = run({
        root: f.root,
        action: "storage-source-guard",
        throwClassifier,
      });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.classifiedSource3, !throwClassifier);
      assert.equal(r.refused.length, 3);
      assert.equal(r.permitted.length, 3);
      assert.equal(r.storageHeadMinted, false);
      assert.deepEqual(
        readFileSync(
          path.join(f.root, "no-backup/foundation-session-v2/state.enc"),
        ),
        sourceBefore,
      );
    }
  },
);

t(
  "native initial partial-target builder preserves anonymous/authenticated V2 and cannot create producer facts",
  () => {
    for (const auth of [false, true]) {
      const f = fixture({ auth });
      const r = run({ root: f.root, action: "migrate", nativeBuilder: true });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.schema, 3);
      assert.equal(r.publicPreserved, true);
      assert.equal(r.secretPreserved, true);
      assert.equal(r.receiptsPreserved, true);
      assert.deepEqual(r.heads, { debug: 0, network: 0 });
    }
  },
);

// Counts come only from the production timed() diagnostics around the actual
// decrypted/strict/full-codec paths, not a parallel parser or synthetic counter.
function phaseCounts(messages) {
  const result = {};
  for (const message of messages) {
    for (const match of message.matchAll(/(?:\[|,)(RAW_[A-Z_]+):(\d+)\//g))
      result[match[1]] = (result[match[1]] ?? 0) + Number(match[2]);
  }
  return result;
}
function memoProbe(kind, expected, schema2 = false, origin = false) {
  const f = schema2 ? fixture() : migrated().f;
  const r = run({
    root: f.root,
    action: origin ? "memo-origin" : "memo-probe",
    kind,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.callerCipherUnchanged, true);
  if (expected)
    assert.deepEqual(
      r.timings.map(phaseCounts),
      expected.map(([decrypt, strict, validate]) => ({
        RAW_PAYLOAD: decrypt,
        RAW_DECRYPT: decrypt,
        ...(strict ? { RAW_STRICT: strict } : {}),
        ...(validate ? { RAW_SCHEMA_VALIDATE: validate } : {}),
      })),
    );
}
t(
  "schema3 memo decrypts each time and returns independent strict Long/Boolean/NULL/object/array values",
  () => memoProbe("repeat", [[3, 1, 1]]),
);
t("schema3 memo keys exact plaintext bytes with two-entry LRU", () =>
  memoProbe("bytes-lru", [[6, 4, 4]]),
);
t("schema2 decoding is never memoized", () =>
  memoProbe("schema2", [[2, 2, 2]], true),
);
t("schema3 memo ends at each OS lock boundary and is absent outside it", () =>
  memoProbe("operation", [
    [2, 1, 1],
    [2, 1, 1],
    [2, 2, 2],
  ]),
);
t("schema3 memo is destroyed on work exception before the next operation", () =>
  memoProbe("exception", [
    [1, 1, 1],
    [2, 1, 1],
  ]),
);
t("schema3 memo is not shared with another thread", () =>
  memoProbe("thread", [[4, 3, 3]]),
);
t("schema3 memo still requires fresh installation AAD", () =>
  memoProbe("installation", [[3, 1, 1]]),
);
t("schema3 memo still requires the actual key on every call", () =>
  memoProbe("key", [[3, 1, 1]]),
);
t("schema3 memo still enforces current compiled environment", () =>
  memoProbe("environment", null),
);
t("schema3 memo does not cross a different actual Store root", () =>
  memoProbe("root", [[3, 2, 2]]),
);
t(
  "schema3 memo cannot hide duplicate-key plaintext or cache invalid parses",
  () => memoProbe("invalid", [[4, 3, 1]]),
);

function bindingPhaseCounts(messages) {
  const result = {};
  for (const message of messages)
    for (const match of message.matchAll(
      /(?:\[|,)(SOURCE_BINDING(?:_PREPARE|_WITNESS)?):(\d+)\//g,
    ))
      result[match[1]] = (result[match[1]] ?? 0) + Number(match[2]);
  return result;
}
function bindingProbe(kind, expected) {
  const { f } = migrated();
  const before = snapshot(f);
  const r = run({ root: f.root, action: "memo-binding", kind });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.callerCipherUnchanged, true);
  assert.deepEqual(snapshot(f), before);
  if (expected)
    assert.deepEqual(
      r.timings.map(bindingPhaseCounts),
      expected.map(([binding, prepare, witness]) => ({
        SOURCE_BINDING: binding,
        ...(prepare ? { SOURCE_BINDING_PREPARE: prepare } : {}),
        SOURCE_BINDING_WITNESS: witness,
      })),
    );
  return r;
}
t(
  "binding facts prepare once while every actual physical witness remains fresh",
  () => bindingProbe("repeat", [[3, 1, 3]]),
);
t(
  "binding facts end on scope/exception boundaries and never cache outside the real lock",
  () =>
    bindingProbe("scopes", [
      [2, 1, 2],
      [2, 1, 2],
      [2, 0, 2],
    ]),
);
t(
  "binding facts follow exact authenticated bytes and existing two-entry LRU",
  () => bindingProbe("bytes-lru", [[6, 4, 6]]),
);
t("binding facts never cache failed migration-digest validation", () =>
  bindingProbe("pure-invalid", [[4, 1, 4]]),
);
for (const kind of [
  "asset",
  "delete-asset",
  "network-floor",
  "debug-floor",
  "key",
  "installation",
  "environment",
])
  t(`binding facts cannot hide fresh native ${kind} failure`, () =>
    bindingProbe(
      kind,
      kind === "environment"
        ? null
        : [[3, 1, ["key", "installation"].includes(kind) ? 2 : 3]],
    ),
  );
t(
  "binding facts reconstruct canonical strict Long references and isolate witness mutation",
  () => {
    const r = bindingProbe("reference-copy", null);
    assert.equal(r.canonicalReferenceAndLongsPreserved, true);
    assert.equal(r.witnessMutationIsolated, true);
  },
);

for (const [kind, expected] of [
  ["repeat", [[3, 1, 1]]],
  ["bytes-lru", [[6, 6, 6]]],
  [
    "operation",
    [
      [2, 1, 1],
      [2, 1, 1],
      [2, 2, 2],
    ],
  ],
  [
    "exception",
    [
      [1, 1, 1],
      [2, 1, 1],
    ],
  ],
  ["thread", [[4, 3, 3]]],
  ["installation", [[3, 1, 1]]],
  ["key", [[3, 1, 1]]],
  ["root", [[3, 2, 2]]],
  ["invalid", [[4, 3, 1]]],
  ["owned-zeroing", [[2, 1, 1]]],
  ["nested", [[4, 3, 3]]],
])
  t(`origin-only capsule retains actual fresh reads/isolation: ${kind}`, () =>
    memoProbe(kind, expected, false, true),
  );
t("origin-only capsule preserves compiled environment rejection", () =>
  memoProbe("environment", null, false, true),
);
t("origin-only capsule never memoizes legacy schema2", () =>
  memoProbe("schema2", [[2, 2, 2]], true, true),
);
