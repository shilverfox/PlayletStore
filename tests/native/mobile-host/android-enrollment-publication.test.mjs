import {
  androidNativeSource,
  androidNativeCompileSources,
  androidNativeRelativeSource,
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
  process.env.FOUNDATION_NATIVE_ENROLLMENT_PUBLICATION_TESTS === "1";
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
  work = mkdtempSync(path.join(tmpdir(), "actual-enrollment-publication-"));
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
open class Context(val noBackupFilesDir:File,val packageName:String="com.boilerplate"){val applicationContext get()=this}`,
  );
  file(
    "Clock.kt",
    String.raw`package android.os
object SystemClock {fun elapsedRealtime()=System.nanoTime()/1000000}
object Debug {var calls=0;fun threadCpuTimeNanos():Long {calls++;return java.lang.management.ManagementFactory.getThreadMXBean().currentThreadCpuTime}}
object Process {fun myUid()=0}
class StatFs(path:String){val availableBytes=java.io.File(path).usableSpace}`,
  );
  file(
    "Keys.kt",
    String.raw`package android.security.keystore
import java.security.spec.AlgorithmParameterSpec
class KeyGenParameterSpec(val alias:String,val keySize:Int):AlgorithmParameterSpec {class Builder(val alias:String,val purposes:Int){private var bits=256;fun setKeySize(v:Int)=apply{bits=v};fun setBlockModes(vararg v:String)=this;fun setEncryptionPaddings(vararg v:String)=this;fun setRandomizedEncryptionRequired(v:Boolean)=this;fun setDigests(vararg v:String)=this;fun setUserAuthenticationRequired(v:Boolean)=this;fun build()=KeyGenParameterSpec(alias,bits)}}
class KeyInfo:java.security.spec.KeySpec {val keystoreAlias="";val keySize=256;val origin=1;val purposes=3;val digests=arrayOf("SHA-256");val isUserAuthenticationRequired=false}
object KeyProperties {const val ORIGIN_GENERATED=1;const val KEY_ALGORITHM_AES="AES";const val KEY_ALGORITHM_HMAC_SHA256="HmacSHA256";const val PURPOSE_SIGN=1;const val PURPOSE_VERIFY=2;const val PURPOSE_ENCRYPT=4;const val PURPOSE_DECRYPT=8;const val BLOCK_MODE_GCM="GCM";const val ENCRYPTION_PADDING_NONE="NoPadding";const val DIGEST_SHA256="SHA-256"}`,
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
class StructStat(val st_mode:Int,val st_size:Long=0,val st_uid:Int=0,val st_nlink:Long=1,val st_dev:Long=1,val st_ino:Long=1,val st_gid:Int=0)
object OsConstants {const val ENOENT=2;const val EEXIST=17;const val O_RDONLY=1;const val O_RDWR=2;const val O_CREAT=4;const val O_NOFOLLOW=8;const val O_NONBLOCK=16;const val O_WRONLY=32;const val O_EXCL=64;fun S_ISLNK(mode:Int)=mode==10;fun S_ISREG(mode:Int)=mode==1||(mode and 61440)==32768;fun S_ISDIR(mode:Int)=mode==2||(mode and 61440)==16384}
object Os {
 fun getuid()=0
 fun getgid()=0
 private data class Held(val file:File,val channel:FileChannel?,val raf:RandomAccessFile?)
 private val held=IdentityHashMap<FileDescriptor,Held>()
 fun mkdir(path:String,mode:Int){java.nio.file.Files.createDirectory(java.io.File(path).toPath())}
 fun lstat(path:String):StructStat {val p=File(path).toPath();if(!Files.exists(p,LinkOption.NOFOLLOW_LINKS))throw ErrnoException("lstat",2);return StructStat(if(Files.isSymbolicLink(p))10 else if(File(path).isDirectory)(16384 or 448) else (32768 or 384),File(path).length(),st_dev=(Files.getAttribute(p,"unix:dev",LinkOption.NOFOLLOW_LINKS) as Number).toLong(),st_ino=(Files.getAttribute(p,"unix:ino",LinkOption.NOFOLLOW_LINKS) as Number).toLong())}
 fun fstat(fd:FileDescriptor):StructStat {val h=held[fd]?:error("fd");return lstat(h.file.path)}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor {val f=File(path);if(flags and OsConstants.O_NOFOLLOW!=0)check(!Files.isSymbolicLink(f.toPath()));return if(f.isDirectory){FileDescriptor().also{held[it]=Held(f,FileChannel.open(f.toPath(),StandardOpenOption.READ),null)}}else{if(flags and OsConstants.O_EXCL!=0)check(f.createNewFile());val raf=RandomAccessFile(f,"rw");raf.fd.also{held[it]=Held(f,null,raf)}}}
 fun fsync(fd:FileDescriptor){val h=held[fd]?:error("fd");h.channel?.force(true)?:fd.sync();if(h.file.isDirectory){if(h.file.name=="network-legacy-v3"&&File(h.file,"outer.prepare").exists())ModelAndroidKeyStore.fault("outer");val j=File(h.file,"commit.prepare");if(!j.exists()&&File(h.file,"network-legacy-v3/outer.prepare").exists())ModelAndroidKeyStore.fault("gc:inner-dir");if(h.file.name=="network-legacy-v3"&&!File(h.file,"outer.prepare").exists()&&File(h.file,"negative.enc").exists())ModelAndroidKeyStore.fault("gc:outer-dir");if(j.exists()){
  if(System.getProperty("model.corrupt")=="true"&&!File(System.getProperty("model.secure"),"used").exists()){val b=j.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();j.writeBytes(b);File(System.getProperty("model.secure"),"used").createNewFile()}
  ModelAndroidKeyStore.fault("prepared")
 }}}
 fun close(fd:FileDescriptor){val h=held.remove(fd)?:return;h.channel?.close();h.raf?.close()}
 fun rename(from:String,to:String){Files.move(File(from).toPath(),File(to).toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);val f=File(to);if(f.name in setOf("state.enc","index.json")&&File(f.parentFile,"commit.prepare").exists())ModelAndroidKeyStore.fault("candidate")}
}`,
  );
  const source = readFileSync(
    androidNativeSource(native, "FoundationSessionPackage.kt"),
    "utf8",
  );
  file("UnusedBoot.kt",`package org.foundation.boot
object FoundationBootLedger {fun configureReleaseFailureJournal(enabled:Boolean){check(!enabled){"Unexercised Boot publication authority"}}}`);
  file("UnusedLog.kt",`package android.util
object Log {fun e(tag:String,message:String):Int=0;fun d(tag:String,message:String):Int=0}`);
  file("UnusedResourceAuthority.kt",`package org.foundation.session
fun FoundationSessionResourceAuthorityV3(context:android.content.Context):org.foundation.storage.ResourceSessionAuthorityV3=error("Unexercised resource authority in primitive publication fixture")`);
  const store = source.slice(
    source.indexOf("internal class FoundationSessionStore"),
    source.indexOf("/**\n * Boot -> Session OS lock"),
  );
  file(
    "ActualSessionV3.kt",
    String.raw`package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import android.content.Context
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
` +
      disabledCandidateGateKotlin +
      store +
      String.raw`
fun main(args:Array<String>){
 FoundationSessionHost.configure(SessionHostConfiguration("com.boilerplate",BuildConfig.FOUNDATION_INTERNAL_HOST,BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,"",object:SessionModuleStoragePort {override fun <T> withExclusiveLock(context:Context,work:()->T):T=error("ModuleStorage port not exercised by this primitive harness");override fun validateEmptyLegacyInventory(context:Context){error("ModuleStorage inventory not exercised by this primitive harness")}}))

 val x=JSONObject(File(args[0]).readText());val base=File(x.getString("root"));val secure=File(base,"model-keys");System.setProperty("model.secure",secure.path);System.setProperty("model.cut",x.optString("cut"));System.setProperty("model.kill",x.optBoolean("kill").toString());System.setProperty("model.dropOnSeal",x.optBoolean("dropOnSeal").toString());Security.addProvider(ModelAndroidKeyStore());val context=Context(File(base,"no-backup").apply{mkdirs()});val store=FoundationSessionStore(context);val root=File(context.noBackupFilesDir,"foundation-session-v2");val out=JSONObject();val saved=File(base,"test-retained-payload.json");val old=File(base,"test-source.json");val oldCipher=File(base,"test-old-cipher");val policy={v:JSONObject->FoundationSessionPersistenceV3(context.packageName,v.getJSONObject("state").getJSONObject("fence").getString("installation"))}
 fun hash(b:ByteArray)=FoundationRecoverableCommit.hash(b)
 fun sourceState()=JSONObject(old.readText())
 fun target(v:JSONObject):JSONObject {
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
 try{
 val sourceAuthentication=if(x.getString("action")=="enroll-prepare") {
  val capture=store.locked {val raw=store.attachV3Active();FoundationSessionSource2Authentication.Capture.read(context.packageName,raw,store.candidateEnrollmentSourcePayload(raw))}
  val trusted=object:SessionSource2AuthenticationProvider {
   override fun authenticate(request:SessionAuthenticationRequest,completion:SessionAuthenticationCompletion)=error("ordinary auth is outside this source fixture")
   override fun validateExistingSource(request:SessionSource2AuthenticationRequest,completion:SessionSource2AuthenticationCompletion) {
    if(request.accountId!="account-a" || request.accessToken!="synthetic-not-secret" || request.refreshToken!="synthetic-refresh" || request.expiresAt!=9007199254740000L)completion.rejected()
    else completion.verified(SessionVerifiedAuthentication(request.accountId,request.accessToken,request.expiresAt,request.refreshToken))
   }
  }
  val approval=FoundationSessionSource2Authentication.authorize(trusted,capture).get(5,java.util.concurrent.TimeUnit.SECONDS)
  store.locked {val raw=store.attachV3Active();val actual=FoundationSessionSource2Authentication.Capture.read(context.packageName,raw,store.candidateEnrollmentSourcePayload(raw));approval.claim(actual).normalized(actual)}
 } else null
 store.locked{when(x.getString("action")){
 "init"->{val v=store.read("boot-a","realm-a","development");v.getJSONObject("state").getJSONObject("fence").put("generation",3).put("revision",9);if(x.optBoolean("auth",true)){v.getJSONObject("state").put("phase","authenticated").put("accountId","account-a").put("expiresAt",9007199254740000L);v.put("credentials",JSONObject().put("accessToken","synthetic-not-secret").put("refreshToken","synthetic-refresh").put("expiresAt",9007199254740000L))};val r=FoundationDebugIdentityRegistry.newRegistry();val prior=JSONObject(v.getJSONObject("state").toString());prior.getJSONObject("fence").put("generation",2);val id=JSONObject().put("installation",prior.getJSONObject("fence").get("installation")).put("appId",context.packageName).put("environment","development").put("accountId",prior.get("accountId")).put("generation",2);FoundationDebugIdentityRegistry.prepare(r,id,prior.getJSONObject("fence"),prior,null,context.packageName,0);val request=JSONObject().put("identity",id).put("fence",prior.get("fence")).put("debugSessionId","session-a").put("moduleId","module-a").put("namespace","debug/session-a/module-a").put("owner",JSONObject().put("moduleId","debug-controller").put("sessionId",if(x.optBoolean("emojiOwner"))"owner-a\uD83D\uDE00" else "owner-a"));FoundationDebugIdentityRegistry.register(r,request,prior,context.packageName,0);val stage=JSONObject(request.toString()).put("stage","staging/modules-debug-v2-stage-a");FoundationDebugIdentityRegistry.registerStage(r,stage,prior,context.packageName,0);val repair=JSONObject(request.toString()).put("stage",stage.get("stage")).put("journal","journals/debug-v2-repair-a.json").put("target","installed/debug/session-a/module-a/"+"a".repeat(64)).put("quarantine","quarantine/debug-v2-repair-a");FoundationDebugIdentityRegistry.registerRepair(r,repair,prior,context.packageName,0);val link="foundation-debug://session?url=https://example.invalid/a\\/b";val handoff=JSONObject(request.toString()).put("link",link).put("digest",hash(link.toByteArray())).put("expiresAt",9007199254740000L);FoundationDebugIdentityRegistry.registerHandoff(r,handoff,prior,context.packageName,0);r.put("handoffEscrow",JSONObject().put("sourceIdentity",id).put("targetGeneration",3).put("restoreTicket","restore-a").put("eligibleIdentity",JSONObject.NULL).put("debugSessionId",request.get("debugSessionId")).put("moduleId",request.get("moduleId")).put("namespace",request.get("namespace")).put("link",link).put("digest",handoff.get("digest")).put("expiresAt",handoff.get("expiresAt")));v.put("debugRegistry",if(x.optBoolean("missingMapping"))JSONObject.NULL else r);v.put("networkRetirements",if(x.optBoolean("emptyNetwork"))JSONArray()else JSONArray().put("b".repeat(64)).put("a".repeat(64)));v.getJSONArray("receipts").put(JSONObject().put("requestHash","a".repeat(64)).put("receipt",JSONObject().put("operationId","source-op").put("status","committed").put("code","OK").put("state",JSONObject(v.getJSONObject("state").toString())).put("ticket",JSONObject.NULL)));if(x.optBoolean("refreshPending"))v.put("pending",JSONObject().put("kind","refresh").put("ticket","refresh-a").put("ownerBoot","boot-a").put("ownerRealm","realm-a").put("deadline",9007199254740000L));if(x.optBoolean("transitionPending")){val previous=JSONObject(v.getJSONObject("state").toString());previous.getJSONObject("fence").put("generation",2).put("revision",8);v.getJSONObject("state").put("accountId",JSONObject.NULL).put("expiresAt",JSONObject.NULL).put("phase","transitioning").put("cleanupPending",true);v.put("credentials",JSONObject.NULL).put("pending",JSONObject().put("kind","transition").put("ticket","transition-a").put("ownerBoot","boot-a").put("ownerRealm","realm-a").put("cleanupPrevious",previous).put("acknowledged",false).put("intent","restore"))};store.write(v);val src=store.read("boot-a","realm-a","development");old.writeText(src.toString());oldCipher.writeBytes(File(root,"state.enc").readBytes());java.nio.file.Files.setPosixFilePermissions(root.toPath(),java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));describe(src)}
 "enroll-prepare"->{val v=target(sourceState());modify(v,x.optString("change"));publicationModel(context,store,base).prepareFirst(v,sourceAuthentication)}
 "enroll-bind"->publicationModel(context,store,base).bindFirst()
 "enroll-publish"->publicationModel(context,store,base).publishOrResume()
 "enroll-status"->{val v=store.persistedPayload();describe(v);out.put("stage",File(root,"candidate-key-composite.enc").exists()).put("ctemp",File(root,".candidate-key-composite.enc.part").exists());out.put("pHash",File(root,"candidate-key-intent.enc").takeIf{it.exists()}?.let{hash(it.readBytes())}?:JSONObject.NULL).put("rHash",File(root,"candidate-key-binding.enc").takeIf{it.exists()}?.let{hash(it.readBytes())}?:JSONObject.NULL)}
 "enroll-copy-C"->File(base,"test-C-backup").writeBytes(File(root,"candidate-key-composite.enc").readBytes())
 "enroll-replay-C"->File(root,"candidate-key-composite.enc").writeBytes(File(base,"test-C-backup").readBytes())
 "enroll-record-temp"->{val name=if(x.getString("kind")=="P")"candidate-key-intent.enc" else "candidate-key-binding.enc";java.nio.file.Files.move(File(root,name).toPath(),File(root,"."+name+".part").toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE)}
 "enroll-key-change"->{val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};val alias=ks.aliases().asSequence().first{it.startsWith("foundation.session.candidate.hmac.v1.")};if(x.optBoolean("remove"))ks.deleteEntry(alias)else ks.setKeyEntry(alias,javax.crypto.spec.SecretKeySpec(ByteArray(32){77},"HmacSHA256"),null,null)}
 "enroll-bad-inner"->File(root,"commit.prepare").writeBytes(byteArrayOf(2,3,4))
 "enroll-orphan"->{File(root,"candidate-key-composite.enc").writeBytes("synthetic-final-orphan".toByteArray())}
 "enroll-r-corrupt"->{val f=File(root,"candidate-key-binding.enc");val b=f.readBytes();b[b.lastIndex]=(b.last().toInt()xor 1).toByte();f.writeBytes(b)}
 "build"->{store.persistedPayload();val v=target(sourceState());modify(v,x.optString("change"));val sealed=store.sealCandidateEnrollmentPlanExisting(v);val p=sealed.plan();out.put("candidateHash",sealed.sessionCandidateCipherHash).put("outerHash",sealed.cipherHash).put("sessionTransactionId",sealed.sessionTransactionId).put("sourceHash",p.getJSONObject("source").getString("sourceSessionCipherHash")).put("sourceFloors",p.getJSONObject("source").get("sourceFloors"));val returned=sealed.rawBytes();returned.fill(0);check(sealed.cipherHash==hash(sealed.rawBytes()));val changed=sealed.plan();changed.put("sessionTransactionId","bad");check(sealed.plan().getString("sessionTransactionId")==sealed.sessionTransactionId)}
 "build-without-read"->store.buildMigrationPlanExisting(target(sourceState()))
 "stale-builder"->{val v=store.persistedPayload();val candidate=target(v);val another=FoundationSessionStore(context);val w=another.read("boot-a","realm-a","development");another.write(w);val latest=hash(File(root,"state.enc").readBytes());try{store.buildMigrationPlanExisting(candidate);error("stale builder permitted")}catch(e:Exception){out.put("staleError",e.message)};check(hash(File(root,"state.enc").readBytes())==latest)}
 "build-invalid-without-read"->{val v=target(sourceState());modify(v,x.getString("change"));store.buildMigrationPlanExisting(v)}
 "migrate"->{store.persistedPayload();val v=target(sourceState());modify(v,x.optString("change"));out.put("status",store.controlledMigrationV3(v).name);describe(store.persistedPayload())}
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
 out.put("parentSyncs",File(base,"test-parent-sync-events").takeIf{it.exists()}?.readLines()?.size?:0);val active=File(root,"state.enc");if(active.exists())out.put("hash",hash(active.readBytes()));out.put("inner",File(root,"commit.prepare").exists()).put("outer",File(root,"network-legacy-v3/outer.prepare").exists());val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};out.put("aesGenerations",ModelAndroidKeyStore.aesGenerations).put("aliases",JSONArray(ks.aliases().asSequence().toList().sorted()));print(out.toString())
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
      "FoundationSessionCandidateKeyPossessionV1.kt",
      "FoundationSessionCandidateCommitmentV3.kt",
      "FoundationSessionCandidateKeyProviderV1.kt",
      "FoundationSessionCandidateEnrollmentCodecV1.kt",
      "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
      "FoundationSessionCandidateCompositeStageV1.kt",
      "FoundationSessionCandidateEnrollmentBudgetV1.kt",
      "FoundationSessionCandidateEnrollmentPublicationV1.kt",
      "FoundationSessionStorageLeaseV3.kt",
      "FoundationSessionAnonymousPolicyV3.kt",
    ].flatMap((n) => ["FoundationSessionStorageLeaseV3.kt","FoundationSessionAnonymousPolicyV3.kt"].includes(n) ? [path.join(ROOT,"packages/foundation-native-session/android/src/main/java/org/foundation/session",n)] : androidNativeCompileSources(native, n)),
    path.join(
      ROOT,
      "tests/native/mobile-host/test-tools/EnrollmentPublicationModels.kt",
    ),
    path.join(ROOT,"packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionHostConfiguration.kt"),
    ...sources,
  ]);
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platform = readdirSync(path.join(sdk, "platforms"))
    .filter((p) => /^android-\d+$/u.test(p))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  assert.ok(platform);
  const sdkSource = path.join(work, "ActualSessionStoreSDK.kt");
  writeFileSync(
    sdkSource,
    `package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import android.content.Context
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
${disabledCandidateGateKotlin}
${store}`,
  );
  exec(path.join(jdk, "bin/java"), [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    [
      jars[1],
      jars.at(-1),
      path.join(sdk, "platforms", platform, "android.jar"),
    ].join(":"),
    "-d",
    path.join(work, "sdk-classes"),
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
      "FoundationSessionCandidateKeyPossessionV1.kt",
      "FoundationSessionCandidateCommitmentV3.kt",
      "FoundationSessionCandidateKeyProviderV1.kt",
      "FoundationSessionCandidateEnrollmentCodecV1.kt",
      "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
      "FoundationSessionCandidateCompositeStageV1.kt",
      "FoundationSessionCandidateEnrollmentBudgetV1.kt",
      "FoundationSessionCandidateEnrollmentPublicationV1.kt",
      "FoundationSessionStorageLeaseV3.kt",
      "FoundationSessionAnonymousPolicyV3.kt",
    ].flatMap((n) => ["FoundationSessionStorageLeaseV3.kt","FoundationSessionAnonymousPolicyV3.kt"].includes(n) ? [path.join(ROOT,"packages/foundation-native-session/android/src/main/java/org/foundation/session",n)] : androidNativeCompileSources(native, n)),
    ...sources.filter(p=>["UnusedBoot.kt","UnusedResourceAuthority.kt"].includes(path.basename(p))),
    sdkSource,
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
function prepared() {
  const f = fixture();
  const r = run({ root: f.root, action: "enroll-prepare" });
  assert.equal(r.ok, true, JSON.stringify(r));
  return f;
}
function bound() {
  const f = prepared();
  const r = run({ root: f.root, action: "enroll-bind" });
  assert.equal(r.ok, true, JSON.stringify(r));
  return f;
}
t(
  "actual Store/default adapter/provider publication reaches FINAL then C-free fresh process",
  () => {
    const f = bound();
    let r = run({ root: f.root, action: "enroll-publish" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.inner, false);
    assert.equal(r.outer, false);
    const beforeParentSyncs = r.parentSyncs;
    r = run({ root: f.root, action: "enroll-publish" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.parentSyncs, beforeParentSyncs + 2);
    const st = run({ root: f.root, action: "enroll-status" });
    assert.equal(st.schema, 3);
    assert.equal(st.stage, false);
    assert.equal(st.ctemp, false);
  },
);
t(
  "FINAL permanent P/R admits actual valid metadata successor with no historical C fixture",
  () => {
    const f = bound();
    assert.equal(run({ root: f.root, action: "enroll-publish" }).ok, true);
    const st = run({ root: f.root, action: "enroll-status" });
    assert.equal(st.ok, true);
    const r = run({ root: f.root, action: "write" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(run({ root: f.root, action: "enroll-publish" }).ok, true);
  },
);
t("FINAL staged orphan is blocked and preserved", () => {
  const f = bound();
  assert.equal(run({ root: f.root, action: "enroll-publish" }).ok, true);
  run({ root: f.root, action: "enroll-orphan" });
  blocked(f, "enroll-publish");
});
t("FINAL corrupt R blocks and preserves", () => {
  const f = bound();
  assert.equal(run({ root: f.root, action: "enroll-publish" }).ok, true);
  run({ root: f.root, action: "enroll-r-corrupt" });
  blocked(f, "enroll-publish");
});
for (const cut of [
  "record-temp:.candidate-key-intent.enc.part",
  "record-formal:candidate-key-intent.enc",
  "latch:intent",
  "candidate-key",
  "record-temp:.candidate-key-binding.enc.part",
  "record-formal:candidate-key-binding.enc",
  "latch:bound",
  "stage-promoted",
  "outer",
  "prepared",
  "floor:debug",
  "floor:commit",
  "candidate",
  "latch:final",
  "gc:inner-dir",
  "gc:outer-dir",
]) {
  t(`actual new-JVM enrollment recovery after unknown ${cut}`, () => {
    let f;
    if (cut.startsWith("record-") && cut.includes("intent")) {
      f = fixture();
      const r = run({ root: f.root, action: "enroll-prepare", cut });
      assert.ok(r.error, JSON.stringify(r));
      assert.equal(run({ root: f.root, action: "enroll-prepare" }).ok, true);
      assert.equal(run({ root: f.root, action: "enroll-bind" }).ok, true);
    } else if (
      [
        "latch:intent",
        "candidate-key",
        "record-temp:.candidate-key-binding.enc.part",
        "record-formal:candidate-key-binding.enc",
        "latch:bound",
      ].includes(cut)
    ) {
      f = prepared();
      assert.ok(run({ root: f.root, action: "enroll-bind", cut }).error);
      const r = run({ root: f.root, action: "enroll-bind" });
      if (cut === "latch:bound") {
        assert.ok(r.error);
      } else assert.equal(r.ok, true, JSON.stringify(r));
    } else {
      f = bound();
      assert.ok(run({ root: f.root, action: "enroll-publish", cut }).error);
    }
    const r = run({ root: f.root, action: "enroll-publish" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.inner, false);
    assert.equal(r.outer, false);
    assert.equal(run({ root: f.root, action: "enroll-publish" }).ok, true);
  });
}

for (const change of ["capacity", "secret", "public"]) {
  t(
    `pure/semantic invalid prepare ${change} never recovers existing malformed inner`,
    () => {
      const f = fixture();
      if (change !== "capacity")
        assert.ok(
          run({ root: f.root, action: "enroll-prepare", change }).error,
        );
      run({ root: f.root, action: "enroll-bad-inner" });
      blocked(f, "enroll-prepare", { change });
    },
  );
}
for (const remove of [false, true]) {
  t(
    `BOUND candidate key ${remove ? "missing" : "same-alias replacement"} rejects without reenrollment`,
    () => {
      const f = bound();
      run({ root: f.root, action: "enroll-key-change", remove });
      blocked(f, "enroll-publish");
    },
  );
}
t(
  "FINAL exact original valid C replay remains orphan, never re-adopted",
  () => {
    const f = bound();
    run({ root: f.root, action: "enroll-copy-C" });
    assert.equal(run({ root: f.root, action: "enroll-publish" }).ok, true);
    run({ root: f.root, action: "enroll-replay-C" });
    blocked(f, "enroll-publish");
  },
);

t(
  "BOUND and FINAL require formal P/R; complete temp never substitutes authorization",
  () => {
    for (const kind of ["P", "R"])
      for (const final of [false, true]) {
        const f = bound();
        if (final)
          assert.equal(
            run({ root: f.root, action: "enroll-publish" }).ok,
            true,
          );
        run({ root: f.root, action: "enroll-record-temp", kind });
        blocked(f, "enroll-publish");
      }
  },
);
