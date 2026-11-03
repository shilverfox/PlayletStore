import {
  androidNativeSource,
  androidNativeCompileSources,
  androidNativeRelativeSource,
} from "../../../packages/tooling/tests/android-native-sources.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import {
  spawnSync,
  spawn,
} from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import path from "node:path";
import { createHash } from "node:crypto";
const ROOT = path.resolve(import.meta.dirname, "../../..");
process.umask(0o077);
const enabled = process.env.FOUNDATION_NATIVE_CANDIDATE_GATE_TESTS === "1";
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
  work = mkdtempSync(path.join(tmpdir(), "actual-enrollment-gate-"));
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
 public static void fault(String phase){if(phase.equals(System.getProperty("model.cut"))&&!new File(root(),"used").exists()){try{new File(root(),"used").createNewFile();}catch(Exception e){throw new IllegalStateException(e);}if("true".equals(System.getProperty("model.pause"))){try{new File(root().getParentFile(),"test-cut-paused").createNewFile();Thread.sleep(60000);}catch(Exception e){throw new IllegalStateException(e);}}if("true".equals(System.getProperty("model.kill")))Runtime.getRuntime().halt(137);throw new IllegalStateException("cut:"+phase);}}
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
open class Context(val noBackupFilesDir:File,val packageName:String="com.boilerplate"){val applicationContext get()=this;val packageManager=PackageManager()}
class PackageManager {fun getPackageInfo(name:String,flags:Int)=PackageInfo()}
class PackageInfo {val lastUpdateTime=1L}`,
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
 fun remove(path:String){Files.delete(File(path).toPath())}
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
  file(
    "Base64.kt",
    String.raw`package android.util
object Base64 {const val NO_WRAP=2;fun decode(s:String,flags:Int)=java.util.Base64.getDecoder().decode(s);fun encodeToString(b:ByteArray,flags:Int)=java.util.Base64.getEncoder().encodeToString(b)}`,
  );
  file(
    "UnusedResourceAuthority.kt",
    `package org.foundation.session
fun FoundationSessionResourceAuthorityV3(context:android.content.Context):org.foundation.storage.ResourceSessionAuthorityV3=error("Primitive old Bridge fixture has no resource authority")`,
  );
  file(
    "Log.kt",
    `package android.util
object Log {val timings=mutableListOf<String>();var fail=false;fun e(tag:String,message:String):Int=0;fun d(tag:String,message:String):Int {timings.add(message);if(fail)error("synthetic observer failure");return 0}}`,
  );
  const gateSource = readFileSync(
    androidNativeSource(native, "FoundationCandidateEnrollmentGateV1.kt"),
    "utf8",
  );
  const access = /return AndroidAccess\(context,\s*store\)/g;
  assert.equal(
    [...gateSource.matchAll(access)].length,
    1,
    "One explicit OS-port adaptation required",
  );
  file(
    "ActualGate.kt",
    gateSource.replace(access, "return ModelGateAccess(context,store)"),
  );
  const sessionText = readFileSync(
    androidNativeSource(native, "FoundationSessionPackage.kt"),
    "utf8",
  );
  // This matrix preserves the old V2 consumer's refusal of Schema3. Its exact
  // historical Bridge body drives CURRENT native Store/Gate/Attach/WAL methods.
  // It does not claim the current V3 Bridge or Source2 async entry was exercised.
  // Retained C without P first obtains a fresh real Source2 provider binding;
  // the legacy Bridge still drives the subsequent native recovery/refusal.
  const captured = JSON.parse(
    readFileSync(
      path.join(
        ROOT,
        "packages/foundation-native-session/tests/fixtures/mobile-original.json",
      ),
      "utf8",
    ),
  ).files.find((r) => r.path.endsWith("/FoundationSessionPackage.kt"));
  assert.equal(
    createHash("sha256").update(captured.utf8Source).digest("hex"),
    captured.sha256,
  );
  const actualAttach = captured.utf8Source.match(
    /@ReactMethod\s+fun attach\([^]*?(?=@ReactMethod\s+fun inspect\()/,
  )?.[0];
  assert(actualAttach, "Immutable legacy attach fixture boundary missing");
  const methods = [
    " private fun clone(",
    " private fun encode(",
    " private fun exact(input:",
    " private fun input(raw:",
    " private fun perform(",
    " private fun <T> gate(",
    " private fun state(",
    " private fun fence(",
    " private fun bump(",
  ];
  const methodLines = methods.map(
    (prefix) =>
      sessionText.match(
        new RegExp(
          `^ ${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^]*?(?=\\n  private fun|\\n  @ReactMethod)`,
          "m",
        ),
      )?.[0],
  );
  assert.ok(methodLines.every(Boolean));
  file(
    "ActualAttach.kt",
    `package org.foundation.session
import org.foundation.boot.FoundationBootLedger
import org.foundation.http.*
import org.foundation.storage.*
import android.content.Context
import java.util.UUID
import org.json.JSONObject
import org.json.JSONArray
internal class ActualAttach(private val context:Context,private val store:FoundationSessionStore){private val realm=UUID.randomUUID().toString();private var closed=false;private var attachedBoot:String?=null;private val schema3Attempt=FoundationSessionAttachV3.NativeAttempt();fun attached()=attachedBoot!=null
${methodLines.join("\n")}
${actualAttach}
}`,
  );
  const source = readFileSync(
    androidNativeSource(native, "FoundationSessionPackage.kt"),
    "utf8",
  );
  const store = source.slice(
    source.indexOf("internal class FoundationSessionStore"),
    source.indexOf("/**\n * Boot -> Session OS lock"),
  );
  file(
    "ActualSessionV3.kt",
    String.raw`package org.foundation.session
import org.foundation.boot.FoundationBootLedger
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
object BuildConfig {val FOUNDATION_INTERNAL_HOST get()=System.getProperty("test.compiled.internal","true")=="true";const val APPLICATION_ID="com.boilerplate";const val VERSION_NAME="synthetic";const val VERSION_CODE=1;val FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED get()=System.getProperty("test.compiled.enabled","true")=="true";val FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH get()=System.getProperty("test.compiled.policy","a".repeat(64))}
` +
      store +
      String.raw`
fun main(args:Array<String>){


 org.foundation.boot.FoundationBootHost.configure(org.foundation.boot.BootHostConfiguration(
  preflight={context->FoundationCandidateEnrollmentGateV1.preBootCheck(context)},
  binaryIdentity={context->BuildConfig.VERSION_NAME+":"+BuildConfig.VERSION_CODE+":"+context.packageManager.getPackageInfo(context.packageName,0).lastUpdateTime}
 ))
 val x=JSONObject(File(args[0]).readText());val base=File(x.getString("root"));val secure=File(base,"model-keys");System.setProperty("model.secure",secure.path);System.setProperty("model.cut",x.optString("cut"));System.setProperty("model.kill",x.optBoolean("kill").toString());System.setProperty("model.pause",x.optBoolean("pause").toString());System.setProperty("model.dropOnSeal",x.optBoolean("dropOnSeal").toString());System.setProperty("test.compiled.internal",x.optBoolean("internalHost",true).toString());System.setProperty("test.compiled.enabled",x.optBoolean("enabled",true).toString());System.setProperty("test.compiled.policy",x.optString("policy",if(x.optBoolean("enabled",true))"a".repeat(64)else ""));FoundationSessionHost.configure(SessionHostConfiguration("com.boilerplate",BuildConfig.FOUNDATION_INTERNAL_HOST,BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,BuildConfig.FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH,object:SessionModuleStoragePort {override fun <T> withExclusiveLock(context:Context,work:()->T):T=error("ModuleStorage port not exercised by this primitive harness");override fun validateEmptyLegacyInventory(context:Context){error("ModuleStorage inventory not exercised by this primitive harness")}}));Security.addProvider(ModelAndroidKeyStore());val context=Context(File(base,"no-backup").apply{mkdirs()});val store=FoundationSessionStore(context);val root=File(context.noBackupFilesDir,"foundation-session-v2");val out=JSONObject();val saved=File(base,"test-retained-payload.json");val old=File(base,"test-source.json");val oldCipher=File(base,"test-old-cipher");val policy={v:JSONObject->FoundationSessionPersistenceV3(context.packageName,v.getJSONObject("state").getJSONObject("fence").getString("installation"))}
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
 fun authorizeSource():FoundationSessionSource2Authentication.Binding {
  val capture=store.locked {val raw=store.attachV3Active();FoundationSessionSource2Authentication.Capture.read(context.packageName,raw,store.candidateEnrollmentSourcePayload(raw))}
  val trusted=object:SessionSource2AuthenticationProvider {
   override fun authenticate(request:SessionAuthenticationRequest,completion:SessionAuthenticationCompletion)=error("Ordinary auth is outside this source fixture")
   override fun validateExistingSource(request:SessionSource2AuthenticationRequest,completion:SessionSource2AuthenticationCompletion){
    if(request.accountId!="account-a" || request.accessToken!="synthetic-not-secret" || request.refreshToken!="synthetic-refresh" || request.expiresAt!=9007199254740000L)completion.rejected()
    else completion.verified(SessionVerifiedAuthentication(request.accountId,request.accessToken,request.expiresAt,request.refreshToken))
   }
  }
  val approval=FoundationSessionSource2Authentication.authorize(trusted,capture).get(5,java.util.concurrent.TimeUnit.SECONDS)
  return store.locked {val raw=store.attachV3Active();val current=FoundationSessionSource2Authentication.Capture.read(context.packageName,raw,store.candidateEnrollmentSourcePayload(raw));approval.claim(current).normalized(current)}
 }
 val sourceAuthentication=if(x.getString("action")=="enroll-prepare")authorizeSource()else null
 // Mirror the current caller's required Source2 handshake, using real production
 // authorization and publication APIs. A Ctemp is never itself authorization.
 fun prepareRetainedSource2(boot:String){
  val names=root.list()?.toSet()?:emptySet()
  if(names.none{it in setOf("candidate-key-composite.enc",".candidate-key-composite.enc.part")} || names.any{it in setOf("candidate-key-intent.enc",".candidate-key-intent.enc.part")})return
  val template=FoundationBootLedger.withSessionGate(context,boot){store.locked{publicationModel(context,store,base).retainedTemplateReadOnly()}}?:return
  val authentication=authorizeSource()
  FoundationBootLedger.withSessionGate(context,boot){store.locked{publicationModel(context,store,base).prepareFirst(template,authentication)}}
 }
 fun dispatch(){when(x.getString("action")){
 "timing-observer"->{
  android.util.Log.timings.clear();android.os.Debug.calls=0;android.util.Log.fail=x.optBoolean("observerFailure")
  val sentinel=Any();val failure=IllegalStateException("synthetic-private-token-and-path");var calls=0;var sameError=false
  val result=FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.PERFORM){
   repeat(2){FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.RAW_SCHEMA_VALIDATE){calls++;sentinel}}
   try{FoundationSessionStore.timed(FoundationSessionStore.DiagnosticPhase.RAW_DECRYPT){throw failure}}catch(e:Exception){sameError=e===failure}
   sentinel
  }
  out.put("sameReturn",result===sentinel).put("sameError",sameError).put("calls",calls)
  out.put("clockCalls",android.os.Debug.calls).put("logs",JSONArray(android.util.Log.timings))
 }

 "init"->{val v=store.read("boot-a","realm-a","development");v.getJSONObject("state").getJSONObject("fence").put("generation",3).put("revision",9);if(x.optBoolean("auth",true)){v.getJSONObject("state").put("phase","authenticated").put("accountId","account-a").put("expiresAt",9007199254740000L);v.put("credentials",JSONObject().put("accessToken","synthetic-not-secret").put("refreshToken","synthetic-refresh").put("expiresAt",9007199254740000L))};val r=FoundationDebugIdentityRegistry.newRegistry();val prior=JSONObject(v.getJSONObject("state").toString());prior.getJSONObject("fence").put("generation",2);val id=JSONObject().put("installation",prior.getJSONObject("fence").get("installation")).put("appId",context.packageName).put("environment","development").put("accountId",prior.get("accountId")).put("generation",2);FoundationDebugIdentityRegistry.prepare(r,id,prior.getJSONObject("fence"),prior,null,context.packageName,0);val request=JSONObject().put("identity",id).put("fence",prior.get("fence")).put("debugSessionId","session-a").put("moduleId","module-a").put("namespace","debug/session-a/module-a").put("owner",JSONObject().put("moduleId","debug-controller").put("sessionId",if(x.optBoolean("emojiOwner"))"owner-a\uD83D\uDE00" else "owner-a"));FoundationDebugIdentityRegistry.register(r,request,prior,context.packageName,0);val stage=JSONObject(request.toString()).put("stage","staging/modules-debug-v2-stage-a");FoundationDebugIdentityRegistry.registerStage(r,stage,prior,context.packageName,0);val repair=JSONObject(request.toString()).put("stage",stage.get("stage")).put("journal","journals/debug-v2-repair-a.json").put("target","installed/debug/session-a/module-a/"+"a".repeat(64)).put("quarantine","quarantine/debug-v2-repair-a");FoundationDebugIdentityRegistry.registerRepair(r,repair,prior,context.packageName,0);val link="foundation-debug://session?url=https://example.invalid/a\\/b";val handoff=JSONObject(request.toString()).put("link",link).put("digest",hash(link.toByteArray())).put("expiresAt",9007199254740000L);FoundationDebugIdentityRegistry.registerHandoff(r,handoff,prior,context.packageName,0);r.put("handoffEscrow",JSONObject().put("sourceIdentity",id).put("targetGeneration",3).put("restoreTicket","restore-a").put("eligibleIdentity",JSONObject.NULL).put("debugSessionId",request.get("debugSessionId")).put("moduleId",request.get("moduleId")).put("namespace",request.get("namespace")).put("link",link).put("digest",handoff.get("digest")).put("expiresAt",handoff.get("expiresAt")));v.put("debugRegistry",if(x.optBoolean("missingMapping"))JSONObject.NULL else r);v.put("networkRetirements",if(x.optBoolean("emptyNetwork"))JSONArray()else JSONArray().put("b".repeat(64)).put("a".repeat(64)));v.getJSONArray("receipts").put(JSONObject().put("requestHash","a".repeat(64)).put("receipt",JSONObject().put("operationId","source-op").put("status","committed").put("code","OK").put("state",JSONObject(v.getJSONObject("state").toString())).put("ticket",JSONObject.NULL)));if(x.optBoolean("refreshPending"))v.put("pending",JSONObject().put("kind","refresh").put("ticket","refresh-a").put("ownerBoot","boot-a").put("ownerRealm","realm-a").put("deadline",9007199254740000L));if(x.optBoolean("transitionPending")){val previous=JSONObject(v.getJSONObject("state").toString());previous.getJSONObject("fence").put("generation",2).put("revision",8);v.getJSONObject("state").put("accountId",JSONObject.NULL).put("expiresAt",JSONObject.NULL).put("phase","transitioning").put("cleanupPending",true);v.put("credentials",JSONObject.NULL).put("pending",JSONObject().put("kind","transition").put("ticket","transition-a").put("ownerBoot","boot-a").put("ownerRealm","realm-a").put("cleanupPrevious",previous).put("acknowledged",false).put("intent","restore"))};store.write(v);val src=store.read("boot-a","realm-a","development");old.writeText(src.toString());oldCipher.writeBytes(File(root,"state.enc").readBytes());java.nio.file.Files.setPosixFilePermissions(root.toPath(),java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));describe(src)}
 "init-first-zero"->{val v=store.read("boot-a","realm-a","development");v.put("debugRegistry",FoundationDebugIdentityRegistry.newRegistry()).put("networkRetirements",JSONArray());store.write(v);old.writeText(v.toString());oldCipher.writeBytes(File(root,"state.enc").readBytes());java.nio.file.Files.setPosixFilePermissions(root.toPath(),java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));describe(v)}
 "embedded-enroll-persist"->{val helper=typedAttachModel(context,store,base,true);val value=store.attachV3Payload(store.attachV3Active());val state=value.getJSONObject("state");val f=state.getJSONObject("fence");val identity=JSONObject().put("installation",f.get("installation")).put("appId",context.packageName).put("environment",f.get("environment")).put("accountId",state.get("accountId")).put("generation",f.get("generation"));val command=JSONObject().put("kind","enroll").put("coverageId","retained-native-coverage")
  if(x.optBoolean("legacy")){val method=helper.javaClass.getDeclaredMethod("commitBusiness",kotlin.jvm.functions.Function1::class.java).apply{isAccessible=true};val build:(JSONObject)->JSONObject={source->JSONObject().put("kind","native-embedded-domain-command").put("domain","debug").put("command",command).put("admittedAt",1234).put("context",JSONObject().put("kind","enrollment").put("identity",identity).put("fence",source.getJSONObject("state").getJSONObject("fence")).put("ticket",JSONObject.NULL))};method.invoke(helper,build)}
  else helper.commitEmbeddedDomain("debug",command,"enrollment",identity,f,null)
 }
 "embedded-enroll-witness"->{val helper=typedAttachModel(context,store,base,true);val body=helper.javaClass.getDeclaredMethod("open",ByteArray::class.java).apply{isAccessible=true}.invoke(helper,File(root,"session-business-prepare.enc").readBytes())as JSONObject;val inner=body.getJSONObject("inner");val candidate=android.util.Base64.decode(inner.getString("candidateCipher"),android.util.Base64.NO_WRAP);val payload=store.attachV3Payload(candidate);out.put("candidateHash",hash(candidate)).put("requestKind",body.getJSONObject("request").getString("kind")).put("nativeEntry",payload.getJSONObject("lifecycle").getJSONObject("enrollment").has("debug")).put("headCoverage",payload.getJSONObject("debugHead").getJSONObject("environments").has("development"))}
 "embedded-enroll-recover"->{typedAttachModel(context,store,base,true).recoverPendingExact();val value=store.attachV3Payload(store.attachV3Active());out.put("nativeEntry",value.getJSONObject("lifecycle").getJSONObject("enrollment").has("debug")).put("headCoverage",value.getJSONObject("debugHead").getJSONObject("environments").has("development")).put("businessWitness",File(root,"session-business-prepare.enc").exists())}
 "debug-cleanup-wal"->out.put("cleanup",debugCleanupWalModel(context,store,base,x.getString("operation")))
 "typed-memo"->out.put("memo",testAttachActionMemo(context,store,base,x.getString("kind")))
 "typed-witness-forge"->{val helper=typedAttachModel(context,store,base);val getBody=helper.javaClass.getDeclaredMethod("open",ByteArray::class.java).apply{isAccessible=true};val getBytes=helper.javaClass.getDeclaredMethod("bytes",Any::class.java).apply{isAccessible=true};val f=File(root,"session-attach-prepare.enc");val body=getBody.invoke(helper,f.readBytes())as JSONObject;val inner=body.getJSONObject("inner");val kind=x.getString("kind");when(kind){
  "unknown"->body.put("unknown",true)
  "version-bool"->body.put("formatVersion",true)
  "reuse-enrollment-tx"->{val pair=helper.javaClass.getDeclaredMethod("records").apply{isAccessible=true}.invoke(helper)as Pair<*,*>;val tx=(pair.second as FoundationSessionCandidateEnrollmentSidecarsV1.Record).body().getString("sessionTransactionId");body.put("transactionId",tx);inner.put("transactionId",tx)}
  "before-refresh"->body.put("beforeRefresh",JSONObject().put("kind","refresh").put("ticket","invented").put("ownerBoot","old").put("ownerRealm","old").put("deadline",1))
  "generation","credential","new-refresh","transition-owner"->{val c=store.attachV3Payload(android.util.Base64.decode(inner.getString("candidateCipher"),2));when(kind){"generation"->c.getJSONObject("state").getJSONObject("fence").put("generation",4);"credential"->c.getJSONObject("credentials").put("accessToken","synthetic-invented");"new-refresh"->c.put("pending",JSONObject().put("kind","refresh").put("ticket","invented").put("ownerBoot","old").put("ownerRealm","old").put("deadline",1));"transition-owner"->c.getJSONObject("pending").put("ownerRealm","invented")};val raw=store.attachV3Seal(c);inner.put("candidateCipher",FoundationNetworkLegacyComposite.encode(raw)).put("candidateHash",hash(raw));inner.getJSONArray("floors").getJSONObject(2).getJSONObject("after").put("digest",hash(raw))}
 };var clear=getBytes.invoke(helper,body)as ByteArray;when(kind){"fraction"->clear=String(clear).replace("\"formatVersion\":1","\"formatVersion\":1.0000000000000000000001").toByteArray();"duplicate"->clear=("{\"purpose\":\"session-schema3-attach-v1\","+String(clear).drop(1)).toByteArray();"trailing"->clear=clear+" true".toByteArray();"utf8"->clear=clear+byteArrayOf(255.toByte())};val tx=body.getString("transactionId");val aad=("session-schema3-attach-v1\n"+context.packageName+"\n"+store.candidateEnrollmentInstallationExisting()+"\nsession\n"+tx).toByteArray();val cipher=store.candidateEnrollmentCryptExisting(aad,clear,true);val e=JSONObject().put("formatVersion",1).put("transactionId",tx).put("cipher",FoundationNetworkLegacyComposite.encode(cipher));f.writeBytes(getBytes.invoke(helper,e)as ByteArray)}
 "typed-fixture"->{val v=store.attachV3Payload(store.attachV3Active());when(x.optString("variant")){
  "max-tokens"->{v.getJSONObject("credentials").put("accessToken","/".repeat(16384)).put("refreshToken","\\".repeat(16384))}
  "refresh"->v.put("pending",JSONObject().put("kind","refresh").put("ticket","refresh-retained").put("ownerBoot","retained-boot").put("ownerRealm","retained-realm").put("deadline",9007199254740000L))
  "transition"->{val previous=JSONObject(v.getJSONObject("state").toString());previous.getJSONObject("fence").put("generation",2);v.getJSONObject("state").put("phase","transitioning").put("accountId",JSONObject.NULL).put("expiresAt",JSONObject.NULL).put("cleanupPending",true);v.put("credentials",JSONObject.NULL).put("pending",JSONObject().put("kind","transition").put("ticket","transition-retained").put("ownerBoot","retained-boot").put("ownerRealm","retained-realm").put("cleanupPrevious",previous).put("acknowledged",false).put("intent","restore"))}
  "expired"->{v.getJSONObject("state").put("expiresAt",0);v.getJSONObject("credentials").put("expiresAt",0)}
  "anon"->{v.getJSONObject("state").put("phase","anonymous").put("accountId",JSONObject.NULL).put("expiresAt",JSONObject.NULL);v.put("credentials",JSONObject.NULL)}
 };val raw=store.attachV3Seal(v);val before=store.attachV3Active();val floors=store.attachV3Floors();val typedFloors=listOf("network","debug").associateWith{n->if(floors.isNull(n))null else floors.getJSONObject(n).let{FoundationCommitFloor(it.getLong("version"),it.getString("digest"))}};store.attachV3Wal().commit(raw,hash(before),typedFloors);out.put("payload",store.attachV3Payload(store.attachV3Active()))}
 "typed-budget-commit"->{val boot=FoundationBootLedger.beginHostBoot(context);check(!boot.getBoolean("recoveryRequired"));val module=ActualAttach(context,store);val request=ReadableMap(JSONObject().put("protocolVersion",2).put("bootId",boot.getString("bootId")).put("environment","development"));System.setProperty("model.cut","attach-instance-planned");val first=Promise();module.attach(request,first);check(first.code=="E_SESSION");val attempt=module.javaClass.getDeclaredField("schema3Attempt").apply{isAccessible=true}.get(module)as FoundationSessionAttachV3.NativeAttempt;val raw=attempt.raw!!.copyOf();val before=hash(store.attachV3Active());lateinit var padding:File;var peak=0L;FoundationBootLedger.withSessionGate(context,boot.getString("bootId")){store.locked{val helper=typedAttachModel(context,store,base);peak=helper.requiredPeak(raw);padding=File(root,"unrelated-stale-exact-commit");java.io.RandomAccessFile(padding,"rw").use{it.setLength(16777216L-peak+1)}}};val over=Promise();module.attach(request,over);check(over.code=="E_SESSION"&&hash(store.attachV3Active())==before&&attempt.raw!!.contentEquals(raw)&&!File(root,"session-attach-prepare.enc").exists());java.io.RandomAccessFile(padding,"rw").use{it.setLength(padding.length()-1)};val good=Promise();module.attach(request,good);check(good.code=="E_SESSION_UNAVAILABLE"&&hash(store.attachV3Active())==attempt.candidateHash);out.put("plusOneCode",over.code).put("exactCode",good.code).put("sourceHash",before).put("targetHash",attempt.candidateHash).put("completed",attempt.completed).put("rawReleased",attempt.raw==null).put("payload",store.attachV3Payload(store.attachV3Active()))}
 "typed-budget"->{val helper=typedAttachModel(context,store,base);val build=helper.javaClass.getDeclaredMethod("buildNoWrite",String::class.java,String::class.java).apply{isAccessible=true};val raw=build.invoke(helper,"budget-boot","budget-realm")as ByteArray;val peak=helper.requiredPeak(raw);val padding=File(root,"unrelated-stale-budget");java.io.RandomAccessFile(padding,"rw").use{it.setLength(16777216L-peak)};val exact=helper.requiredPeak(raw);check(exact==16777216L);java.io.RandomAccessFile(padding,"rw").use{it.setLength(padding.length()+1)};var rejected=false;try{helper.requiredPeak(raw)}catch(_:FoundationSessionAttachV3.Capacity){rejected=true};check(rejected);out.put("exactPeak",exact).put("plusOneRejected",rejected).put("beforeHash",hash(store.attachV3Active()))}
 "typed-read"->out.put("payload",store.attachV3Payload(store.attachV3Active())).put("floors",store.attachV3Floors())
 "typed-callers"->{val boot=FoundationBootLedger.beginHostBoot(context);check(!boot.getBoolean("recoveryRequired"));out.put("boot",boot);val module=ActualAttach(context,store);val requests=JSONArray();val firstBoot=boot.getString("bootId");var currentBoot=firstBoot
  fun call(owner:ActualAttach,env:String="development",b:String=currentBoot){val p=Promise();owner.attach(ReadableMap(JSONObject().put("protocolVersion",2).put("bootId",b).put("environment",env)),p);synchronized(requests){requests.put(JSONObject().put("code",p.code?:JSONObject.NULL).put("attached",owner.attached()).put("hash",hash(store.attachV3Active())).put("witnessHash",root.listFiles()?.firstOrNull{it.name=="session-attach-prepare.enc"||it.name.startsWith(".foundation-session-attach-")}?.let{hash(it.readBytes())}?:JSONObject.NULL).put("state",store.attachV3Payload(store.attachV3Active()).get("state")))}}
  if(x.optString("mode")=="threads"){val owners=listOf(module,ActualAttach(context,store));val threads=(0 until 8).map{i->Thread{call(owners[i%2])}.apply{start()}};threads.forEach{it.join()}}else call(module);if(x.optString("mode")=="wrong-env")call(module,"staging");if(x.optString("mode")=="wrong-boot")call(module,"development","not-current-boot")
  if(!x.optBoolean("single")){call(module);call(ActualAttach(context,store))};if(x.optString("mode")=="new-boot"){currentBoot=FoundationBootLedger.beginHostBoot(context).getString("bootId");call(module);call(ActualAttach(context,store))}
  out.put("calls",requests).put("payload",store.attachV3Payload(store.attachV3Active())).put("floors",store.attachV3Floors())}
 "gate-boot"->out.put("boot",FoundationBootLedger.beginHostBoot(context))
 "gate-attach"->{val boot=FoundationBootLedger.beginHostBoot(context);out.put("boot",boot);if(boot.getBoolean("recoveryRequired"))error("Boot unavailable");prepareRetainedSource2(boot.getString("bootId"));val module=ActualAttach(context,store);val promise=Promise();module.attach(ReadableMap(JSONObject().put("protocolVersion",2).put("bootId",boot.getString("bootId")).put("environment","development")),promise);out.put("attached",module.attached()).put("bridgeCode",promise.code?:JSONObject.NULL).put("bridgeValue",promise.value?:JSONObject.NULL)}
 "gate-attach-twice"->{val boot=FoundationBootLedger.beginHostBoot(context);check(!boot.getBoolean("recoveryRequired"));val module=ActualAttach(context,store);val raw=ReadableMap(JSONObject().put("protocolVersion",2).put("bootId",boot.getString("bootId")).put("environment","development"));val first=Promise();module.attach(raw,first);check(first.code==null);val before=hash(File(root,"state.enc").readBytes());val second=Promise();module.attach(raw,second);out.put("firstCode",first.code?:JSONObject.NULL).put("secondCode",second.code?:JSONObject.NULL).put("attached",module.attached()).put("sameCipher",before==hash(File(root,"state.enc").readBytes()))}
 "gate-old-read"->{val boot=FoundationBootLedger.beginHostBoot(context);check(!boot.getBoolean("recoveryRequired"));out.put("boot",boot);FoundationBootLedger.withSessionGate(context,boot.getString("bootId")){store.locked{store.read(boot.getString("bootId"),"gate-test","development")}}}
 "gate-old-persist"->store.persistedPayload()
 "gate-old-write"->{val method=store.javaClass.getDeclaredMethod("rawPayload",ByteArray::class.java).apply{isAccessible=true};store.write(method.invoke(store,File(root,"state.enc").readBytes())as JSONObject)}
 "gate-old-write-v3"->store.writeV3(target(sourceState()))
 "gate-old-migration"->store.controlledMigrationV3(target(sourceState()))
 "gate-hold-boot"->{val boot=FoundationBootLedger.beginHostBoot(context);check(!boot.getBoolean("recoveryRequired"));FoundationBootLedger.withSessionGate(context,boot.getString("bootId")){File(base,"test-boot-held").writeText("held");Thread.sleep(1200)};out.put("boot",boot)}
 "gate-noop"->FoundationCandidateEnrollmentGateV1.preBootCheck(context)
 "gate-remove-intent"->{val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};keys.aliases().asSequence().filter{it.contains(".enrollment.v1.")&&it.contains(".intent.")}.toList().forEach{keys.deleteEntry(it)}}
 "gate-orphan-key"->{val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};val appBytes=context.packageName.toByteArray();val n=appBytes.size;val appHash=hash(byteArrayOf((n ushr 24).toByte(),(n ushr 16).toByte(),(n ushr 8).toByte(),n.toByte())+appBytes);keys.setKeyEntry("foundation.session.candidate.hmac.v1."+appHash+"."+"b".repeat(64),javax.crypto.spec.SecretKeySpec(ByteArray(32){9},"HmacSHA256"),null,null)}
 "gate-source-missing"->File(root,"installation.id").delete()
 "gate-drop-root"->root.deleteRecursively()
 "gate-c-no-p"->{File(root,"candidate-key-intent.enc").delete();File(root,"candidate-key-binding.enc").delete()}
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
 };out.put("ok",true)}
 try{if(x.getString("action") in setOf("timing-observer","gate-boot","gate-attach","gate-noop","gate-old-read","gate-hold-boot","gate-attach-twice","typed-callers","typed-budget-commit"))dispatch()else store.locked{dispatch()}}catch(e:Exception){out.put("error",(e.cause?:e).message?:"error")}
 out.put("parentSyncs",File(base,"test-parent-sync-events").takeIf{it.exists()}?.readLines()?.size?:0);val active=File(root,"state.enc");if(active.exists())out.put("hash",hash(active.readBytes()));out.put("inner",File(root,"commit.prepare").exists()).put("outer",File(root,"network-legacy-v3/outer.prepare").exists());val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};out.put("aesGenerations",ModelAndroidKeyStore.aesGenerations).put("aliases",JSONArray(ks.aliases().asSequence().toList().sorted())).put("bootKey",ks.containsAlias("foundation.native.boot.hmac.v1")).put("bootFile",File(context.noBackupFilesDir,"foundation-boot/state.json").exists()).put("sessionRoot",root.exists()).put("installationFile",File(root,"installation.id").exists())
 if(active.exists())try{val method=store.javaClass.getDeclaredMethod("rawPayload",ByteArray::class.java).apply{isAccessible=true};out.put("nativeState",(method.invoke(store,active.readBytes())as JSONObject).get("state"))}catch(_:Exception){}
 print(out.toString())
}`,
  );
  const additiveSources = [
    "FoundationSessionStorageLeaseV3.kt",
    "FoundationSessionAnonymousPolicyV3.kt",
    "FoundationSessionBusinessReducerV3.kt",
    "FoundationSessionEmbeddedDomainReducerV3.kt",
    "FoundationSessionDebugCommandsV3.kt",
    "FoundationSessionDebugTransitionV3.kt",
    "FoundationSessionReferenceGraphV3.kt",
  ].map((n) =>
    path.join(
      ROOT,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session",
      n,
    ),
  );
  // Test-only counters wrap exact calls in the CURRENT production Attach;
  // no parser/crypto implementation is replaced. The SDK compile below stays uninstrumented.
  const attachText = readFileSync(
    androidNativeSource(native, "FoundationSessionAttachV3.kt"),
    "utf8",
  );
  const bodyParse = "engine.strictPrivateJSON(opened, actualLimit)";
  assert.equal(attachText.split(bodyParse).length, 2);
  const decryptCall =
    /store\.candidateEnrollmentCryptExisting\(\s*aad\(tx\), cipher, false\)/g;
  assert.equal([...attachText.matchAll(decryptCall)].length, 1);
  const countedAttach = path.join(work, "ObservedActualAttach.kt");
  const envelopeCalls = [
    ["parser.strictPrivateJSON(raw, actualLimit)", "envelopeParse"],
    ["bytes(envelope)", "envelopeCanonical"],
    ['decode(envelope.get("cipher"), actualLimit)', "envelopeDecode"],
  ];
  let countedText = attachText
    .replace(bodyParse, `AttachMemoReadCounters.bodyParse { ${bodyParse} }`)
    .replace(
      decryptCall,
      (call) => `AttachMemoReadCounters.decrypt { ${call} }`,
    );
  for (const [call, counter] of envelopeCalls) {
    assert.equal(attachText.split(call).length, 2);
    countedText = countedText.replace(
      call,
      `AttachMemoReadCounters.${counter} { ${call} }`,
    );
  }
  const baselineEnvelope = readFileSync(
    path.join(
      ROOT,
      "tests/native/mobile-host/test-tools/AttachEnvelopeBefore.kt.fixture",
    ),
    "utf8",
  );
  assert.equal(
    countedText.split("  private fun open(raw: ByteArray)").length,
    2,
  );
  countedText = countedText.replace(
    "  private fun open(raw: ByteArray)",
    baselineEnvelope + "\n  private fun open(raw: ByteArray)",
  );
  writeFileSync(countedAttach, countedText);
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
      "FoundationBootLedger.kt",
      "FoundationSessionAttachV3.kt",
      "FoundationSessionCandidateKeyPossessionV1.kt",
      "FoundationSessionCandidateCommitmentV3.kt",
      "FoundationSessionCandidateKeyProviderV1.kt",
      "FoundationSessionCandidateEnrollmentCodecV1.kt",
      "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
      "FoundationSessionCandidateCompositeStageV1.kt",
      "FoundationSessionCandidateEnrollmentBudgetV1.kt",
      "FoundationSessionCandidateEnrollmentPublicationV1.kt",
    ].flatMap((n) =>
      n === "FoundationSessionAttachV3.kt"
        ? [countedAttach]
        : androidNativeCompileSources(native, n),
    ),
    path.join(
      ROOT,
      "tests/native/mobile-host/test-tools/EnrollmentPublicationModels.kt",
    ),
    path.join(
      ROOT,
      "tests/native/mobile-host/test-tools/EnrollmentGateModels.kt",
    ),
    path.join(
      ROOT,
      "tests/native/mobile-host/test-tools/SessionAttachModels.kt",
    ),
    path.join(
      ROOT,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionHostConfiguration.kt",
    ),
    ...additiveSources,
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
import org.foundation.boot.FoundationBootLedger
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
object BuildConfig {const val FOUNDATION_INTERNAL_HOST=true;const val APPLICATION_ID="com.boilerplate";const val VERSION_NAME="synthetic";const val VERSION_CODE=1;val FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED get()=System.getProperty("test.compiled.enabled","true")=="true";val FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH get()=System.getProperty("test.compiled.policy","a".repeat(64))}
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
      "FoundationBootLedger.kt",
      "FoundationSessionAttachV3.kt",
      "FoundationSessionCandidateKeyPossessionV1.kt",
      "FoundationSessionCandidateCommitmentV3.kt",
      "FoundationSessionCandidateKeyProviderV1.kt",
      "FoundationSessionCandidateEnrollmentCodecV1.kt",
      "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
      "FoundationSessionCandidateCompositeStageV1.kt",
      "FoundationSessionCandidateEnrollmentBudgetV1.kt",
      "FoundationSessionCandidateEnrollmentPublicationV1.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
    androidNativeSource(native, "FoundationCandidateEnrollmentGateV1.kt"),
    ...additiveSources,
    ...sources.filter((p) => path.basename(p) === "UnusedResourceAuthority.kt"),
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
  const init = run({ root, action: "init", enabled: false, ...options });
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
  if (process.env.FOUNDATION_NATIVE_SCHEMA3_ATTACH_ONLY !== "1")
    test(name, { skip: !enabled }, fn);
}
function migrated() {
  const f = fixture();
  const r = run({ root: f.root, action: "migrate" });
  assert.equal(r.status, "COMMITTED", JSON.stringify(r));
  assert.equal(r.schema, 3);
  return { f, r };
}
function pending() {
  const f = fixture();
  const r = run({ root: f.root, action: "enroll-prepare", enabled: false });
  assert.equal(r.ok, true, JSON.stringify(r));
  return f;
}
function bounded() {
  const f = pending();
  const r = run({ root: f.root, action: "enroll-bind", enabled: false });
  assert.equal(r.ok, true, JSON.stringify(r));
  return f;
}
function sessionSnap(f) {
  return Object.fromEntries(
    Object.entries(snapshot(f)).filter(
      ([p]) =>
        p.startsWith("no-backup/foundation-session-v2/") ||
        (p.startsWith("model-keys/") &&
          !Buffer.from(p.slice(11), "base64url")
            .toString()
            .startsWith("foundation.native.boot.")),
    ),
  );
}
function bootDenied(f, extra = {}) {
  const before = sessionSnap(f);
  const r = run({ root: f.root, action: "gate-boot", ...extra });
  assert.equal(r.boot.recoveryRequired, true, JSON.stringify(r));
  assert.equal(r.bootKey, false);
  assert.equal(r.bootFile, false);
  assert.deepEqual(sessionSnap(f), before);
  return r;
}
function fresh() {
  prepare();
  return { root: mkdtempSync(path.join(work, "fresh-")) };
}
t(
  "actual Boot gate fresh readonly observation creates no Session material; actual attach stays v2",
  () => {
    const f = fresh();
    const b = run({ root: f.root, action: "gate-boot" });
    assert.equal(b.boot.recoveryRequired, false, JSON.stringify(b));
    assert.equal(b.sessionRoot, false);
    assert.equal(b.installationFile, false);
    const a = run({ root: f.root, action: "gate-attach" });
    assert.equal(a.attached, true, JSON.stringify(a));
    assert.equal(a.bridgeCode, null);
    assert.equal(a.nativeState.phase, "anonymous");
  },
);
for (const cfg of [
  { enabled: false, policy: "" },
  { enabled: true, policy: "" },
  { enabled: true, policy: "A".repeat(64) },
  { enabled: false, policy: "a".repeat(64) },
]) {
  t(
    `compiled gate configuration ${JSON.stringify(cfg)} has no runtime fallback`,
    () => {
      const f = fresh();
      if (!cfg.enabled && !cfg.policy) {
        const r = run({ root: f.root, action: "gate-boot", ...cfg });
        assert.equal(r.boot.recoveryRequired, false);
        assert.equal(r.sessionRoot, false);
      } else bootDenied(f, cfg);
    },
  );
}
for (const phase of ["intent", "bound", "final", "orphan"]) {
  t(
    `whole Sessionroot loss with protected ${phase} prevents any new Boot identity`,
    () => {
      let f;
      if (phase === "orphan") {
        f = fixture();
        assert.equal(
          run({ root: f.root, action: "gate-orphan-key", enabled: false }).ok,
          true,
        );
      } else if (phase === "intent") {
        f = pending();
        assert.ok(
          run({
            root: f.root,
            action: "enroll-bind",
            enabled: false,
            cut: "latch:intent",
          }).error,
        );
      } else {
        f = bounded();
        if (phase === "final")
          assert.equal(
            run({ root: f.root, action: "enroll-publish", enabled: false }).ok,
            true,
          );
      }
      assert.equal(
        run({ root: f.root, action: "gate-drop-root", enabled: false }).ok,
        true,
      );
      const r = bootDenied(f);
      assert.equal(r.sessionRoot, false);
      assert.equal(r.installationFile, false);
    },
  );
}
t(
  "pending exact P/C blocks every old Store read/private persist without ordinary GC",
  () => {
    const f = pending();
    const before = sessionSnap(f);
    const r = run({ root: f.root, action: "gate-old-read" });
    assert.ok(r.error);
    assert.equal(r.inner, false);
    assert.equal(r.outer, false);
    assert.deepEqual(sessionSnap(f), before);
    assert.ok(run({ root: f.root, action: "gate-old-persist" }).error);
    assert.deepEqual(sessionSnap(f), before);
  },
);
t(
  "actual attach owns recovery before any bump, returns schema3 unavailable and never attaches",
  () => {
    const f = bounded();
    const before = f.init.state;
    const r = run({ root: f.root, action: "gate-attach" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.bridgeCode, "E_SESSION_UNAVAILABLE");
    assert.equal(r.attached, false);
    assertTypedFence(r, before, 1);
    assert.equal(r.inner, false);
    assert.equal(r.outer, false);
    const again = run({ root: f.root, action: "gate-attach" });
    assert.equal(again.bridgeCode, "E_SESSION_UNAVAILABLE");
    assertTypedFence(again, before, 2);
  },
);
t(
  "sole complete Ctemp without P recovers exact controlled source during actual attach",
  () => {
    const f = fixture();
    assert.ok(
      run({
        root: f.root,
        action: "enroll-prepare",
        enabled: false,
        cut: "stage-temp",
      }).error,
    );
    const before = sessionSnap(f);
    const b = run({ root: f.root, action: "gate-boot" });
    assert.equal(b.boot.recoveryRequired, false, JSON.stringify(b));
    assert.deepEqual(sessionSnap(f), before);
    const r = run({ root: f.root, action: "gate-attach" });
    assert.equal(r.bridgeCode, "E_SESSION_UNAVAILABLE", JSON.stringify(r));
    assert.equal(r.attached, false);
    assertTypedFence(r, f.init.state, 1);
  },
);
t(
  "first-window complete Rtemp is load-only existing TAG on Boot, then explicit attach recovery",
  () => {
    const f = pending();
    assert.ok(
      run({
        root: f.root,
        action: "enroll-bind",
        enabled: false,
        cut: "record-temp:.candidate-key-binding.enc.part",
      }).error,
    );
    const before = sessionSnap(f);
    const b = run({ root: f.root, action: "gate-boot" });
    assert.equal(b.boot.recoveryRequired, false, JSON.stringify(b));
    assert.deepEqual(sessionSnap(f), before);
    const r = run({ root: f.root, action: "gate-attach" });
    assert.equal(r.bridgeCode, "E_SESSION_UNAVAILABLE", JSON.stringify(r));
  },
);
t(
  "BOUND complete Rtemp never substitutes formal authorization during preBoot",
  () => {
    const f = bounded();
    run({
      root: f.root,
      action: "enroll-record-temp",
      kind: "R",
      enabled: false,
    });
    bootDenied(f);
  },
);
t("missing original installation under INTENT never recreates source", () => {
  const f = pending();
  assert.ok(
    run({
      root: f.root,
      action: "enroll-bind",
      enabled: false,
      cut: "latch:intent",
    }).error,
  );
  run({ root: f.root, action: "gate-source-missing", enabled: false });
  const r = bootDenied(f);
  assert.equal(r.installationFile, false);
});
t(
  "every Boot scope rediscovers; malformed OS order cannot reuse earlier absence",
  () => {
    const f = fixture();
    const good = run({ root: f.root, action: "gate-boot" });
    assert.equal(good.boot.recoveryRequired, false);
    run({ root: f.root, action: "gate-orphan-key", enabled: false });
    const r = run({ root: f.root, action: "gate-boot" });
    assert.equal(r.boot.recoveryRequired, true);
  },
);

t(
  "all original save/private persistence entries reject pending enrollment before ordinary recovery",
  () => {
    const f = pending();
    for (const action of [
      "gate-old-write",
      "gate-old-write-v3",
      "gate-old-migration",
    ]) {
      const before = sessionSnap(f);
      const r = run({ root: f.root, action });
      assert.match(r.error, /E_KEY_ENROLLMENT_BLOCKED/u, JSON.stringify(r));
      assert.deepEqual(sessionSnap(f), before);
    }
  },
);
t(
  "direct Store lock observes lost protected root before mkdir/state.lock",
  () => {
    const f = bounded();
    run({ root: f.root, action: "gate-drop-root", enabled: false });
    const r = run({ root: f.root, action: "gate-old-persist" });
    assert.ok(r.error);
    assert.equal(r.sessionRoot, false);
    assert.equal(r.installationFile, false);
  },
);
function asyncRun(input) {
  prepare();
  const file = path.join(work, `async-${++seq}.json`);
  writeFileSync(file, JSON.stringify(input));
  const child = spawn(
    path.join(jdk, "bin/java"),
    ["-cp", cp, "org.foundation.session.ActualSessionV3Kt", file],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (b) => (stdout += b));
  child.stderr.on("data", (b) => (stderr += b));
  const completion = new Promise((resolve) =>
    child.once("exit", (code, signal) =>
      resolve({ code, signal, stdout, stderr }),
    ),
  );
  return { child, completion };
}
async function untilFile(file) {
  for (let n = 0; n < 200 && !existsSync(file); n++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(existsSync(file), true, "native cut/lock marker missing");
}
t(
  "two actual JVMs serialize Boot OS lock without provider-to-Session inversion",
  async () => {
    const f = fresh();
    const a = asyncRun({ root: f.root, action: "gate-hold-boot" });
    await untilFile(path.join(f.root, "test-boot-held"));
    const started = Date.now();
    const b = run({ root: f.root, action: "gate-boot" });
    assert.equal(b.boot.recoveryRequired, false, JSON.stringify(b));
    assert.ok(Date.now() - started >= 500);
    const result = await a.completion;
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).ok, true);
  },
);
t(
  "actual SIGKILL after durable inner prepare is resumed by first attach in a new JVM",
  async () => {
    const f = bounded();
    const a = asyncRun({
      root: f.root,
      action: "gate-attach",
      cut: "prepared",
      pause: true,
    });
    await untilFile(path.join(f.root, "test-cut-paused"));
    assert.equal(a.child.kill("SIGKILL"), true);
    const killed = await a.completion;
    assert.equal(killed.signal, "SIGKILL");
    const result = run({ root: f.root, action: "gate-attach" });
    assert.equal(
      result.bridgeCode,
      "E_SESSION_UNAVAILABLE",
      JSON.stringify(result),
    );
    assert.equal(result.attached, false);
    assert.equal(result.inner, false);
    assert.equal(result.outer, false);
    assertTypedFence(result, f.init.state, 1);
  },
);

t(
  "successful actual v2 owner refuses second attach before any read/recovery/bump",
  () => {
    const f = fresh();
    const result = run({ root: f.root, action: "gate-attach-twice" });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.firstCode, null);
    assert.equal(result.secondCode, "E_SESSION");
    assert.equal(result.attached, true);
    assert.equal(result.sameCipher, true);
  },
);

function assertTypedFence(result, before, delta) {
  const expected = structuredClone(before);
  expected.fence = {
    ...expected.fence,
    bootId: result.boot.bootId,
    realmId: result.nativeState.fence.realmId,
    revision: before.fence.revision + delta,
  };
  assert.notEqual(result.nativeState.fence.realmId, before.fence.realmId);
  assert.deepEqual(result.nativeState, expected);
}
export { fixture, run, snapshot, asyncRun, untilFile, bounded };

t(
  "native timing aggregates fixed phases once and preserves work and failures",
  () => {
    const f = fixture();
    const before = snapshot(f);
    for (const observerFailure of [false, true]) {
      const result = run({
        root: f.root,
        action: "timing-observer",
        observerFailure,
      });
      assert.equal(result.sameReturn, true);
      assert.equal(result.sameError, true);
      assert.equal(result.calls, 2);
      assert.equal(result.clockCalls, 8);
      assert.equal(result.logs.length, 1);
      assert.match(
        result.logs[0],
        /^root=PERFORM javaThread=\d+ wallStartNs=\d+ wallEndNs=\d+ cpuStartNs=\d+ cpuEndNs=\d+ outcome=returned inclusiveCountWallMaxCpu=\[/,
      );
      assert.match(result.logs[0], /RAW_SCHEMA_VALIDATE:2\//);
      assert.match(result.logs[0], /RAW_DECRYPT:1\//);
      assert.doesNotMatch(
        result.logs[0],
        /synthetic|private-token|path|operationId|credentials/,
      );
    }
    const disabled = run({
      root: f.root,
      action: "timing-observer",
      internalHost: false,
    });
    assert.equal(disabled.sameReturn, true);
    assert.equal(disabled.sameError, true);
    assert.equal(disabled.calls, 2);
    assert.equal(disabled.clockCalls, 0);
    assert.deepEqual(disabled.logs, []);
    assert.deepEqual(snapshot(f), before);
  },
);
