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
const enabled = process.env.FOUNDATION_NATIVE_METADATA_COMMIT_TESTS === "1";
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
  work = mkdtempSync(path.join(tmpdir(), "actual-metadata-adapters-"));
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
 public ModelAndroidKeyStore(){super("AndroidKeyStore",1.0,"HOST MODEL ONLY, NOT ANDROID KEYSTORE");put("KeyStore.AndroidKeyStore",Store.class.getName());put("KeyGenerator.AES",AES.class.getName());put("KeyGenerator.HmacSHA256",HMAC.class.getName());}
 static File root(){File f=new File(System.getProperty("model.secure"));f.mkdirs();return f;}
 static File file(String alias){return new File(root(),Base64.getUrlEncoder().withoutPadding().encodeToString(alias.getBytes(java.nio.charset.StandardCharsets.UTF_8)));}
 static void save(String alias,SecretKey key){try{File f=file(alias);try(FileOutputStream o=new FileOutputStream(f)){o.write((key.getAlgorithm()+"\n"+Base64.getEncoder().encodeToString(key.getEncoded())).getBytes());o.getFD().sync();}}catch(Exception e){throw new IllegalStateException(e);}}
 public static void fault(String phase){if(phase.equals(System.getProperty("model.cut"))&&!new File(root(),"used").exists()){try{new File(root(),"used").createNewFile();}catch(Exception e){throw new IllegalStateException(e);}throw new IllegalStateException("cut:"+phase);}}
 public static class Store extends KeyStoreSpi {
  public Key engineGetKey(String a,char[] p){try{File f=file(a);if(!f.exists())return null;String[] v=Files.readString(f.toPath()).split("\n");return new SecretKeySpec(Base64.getDecoder().decode(v[1]),v[0]);}catch(Exception e){throw new IllegalStateException(e);}}
  public Certificate[] engineGetCertificateChain(String a){return null;}public Certificate engineGetCertificate(String a){return null;}public Date engineGetCreationDate(String a){return new Date();}
  public void engineSetKeyEntry(String a,Key k,char[] p,Certificate[] c){save(a,(SecretKey)k);}public void engineSetKeyEntry(String a,byte[] k,Certificate[] c){throw new UnsupportedOperationException();}public void engineSetCertificateEntry(String a,Certificate c){throw new UnsupportedOperationException();}
  public void engineDeleteEntry(String a){file(a).delete();}public Enumeration<String> engineAliases(){List<String> r=new ArrayList<>();for(String s:root().list())if(!s.equals("used"))r.add(new String(Base64.getUrlDecoder().decode(s),java.nio.charset.StandardCharsets.UTF_8));return Collections.enumeration(r);}public boolean engineContainsAlias(String a){return file(a).exists();}public int engineSize(){return Collections.list(engineAliases()).size();}public boolean engineIsKeyEntry(String a){return engineContainsAlias(a);}public boolean engineIsCertificateEntry(String a){return false;}public String engineGetCertificateAlias(Certificate c){return null;}public void engineStore(OutputStream o,char[] p){}public void engineLoad(InputStream i,char[] p){}
 }
 public static class Gen extends KeyGeneratorSpi {
  String alias;int size=256;String algorithm;Gen(String algorithm){this.algorithm=algorithm;}protected void engineInit(SecureRandom r){}protected void engineInit(int s,SecureRandom r){size=s;}
  protected void engineInit(AlgorithmParameterSpec p,SecureRandom r){try{alias=(String)p.getClass().getMethod("getAlias").invoke(p);size=(Integer)p.getClass().getMethod("getKeySize").invoke(p);}catch(Exception e){throw new IllegalStateException(e);}}
  protected SecretKey engineGenerateKey(){byte[] b=new byte[size/8];new SecureRandom().nextBytes(b);SecretKey key=new SecretKeySpec(b,algorithm);save(alias,key);if(alias.startsWith("foundation.session.network.retired."))fault("floor:network");if(alias.startsWith("foundation.session.debug.registry."))fault("floor:debug");if(alias.startsWith("foundation.image.identity.v2."))fault("floor:image");if(alias.startsWith("foundation.commit."))fault("floor:commit");return key;}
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
open class Context(val noBackupFilesDir:File,val packageName:String="com.boilerplate"){val applicationContext:Context get()=this}`,
  );
  file(
    "Clock.kt",
    String.raw`package android.os
object SystemClock {fun elapsedRealtime()=System.nanoTime()/1000000}
object Debug {var calls=0;fun threadCpuTimeNanos():Long {calls++;return java.lang.management.ManagementFactory.getThreadMXBean().currentThreadCpuTime}}
class StatFs(path:String){val availableBytes=java.io.File(path).usableSpace}`,
  );
  file(
    "Keys.kt",
    String.raw`package android.security.keystore
import java.security.spec.AlgorithmParameterSpec
class KeyGenParameterSpec(val alias:String,val keySize:Int):AlgorithmParameterSpec {class Builder(val alias:String,val purposes:Int){private var bits=256;fun setKeySize(v:Int)=apply{bits=v};fun setBlockModes(vararg v:String)=this;fun setEncryptionPaddings(vararg v:String)=this;fun setRandomizedEncryptionRequired(v:Boolean)=this;fun setDigests(vararg v:String)=this;fun setUserAuthenticationRequired(v:Boolean)=apply{check(!v){"Authentication model unavailable"}};fun build()=KeyGenParameterSpec(alias,bits)}}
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
class StructStat(val st_mode:Int,val st_size:Long=0,val st_dev:Long=1,val st_ino:Long=1,val st_uid:Int=0,val st_gid:Int=0,val st_nlink:Long)
object OsConstants {const val EEXIST=17;const val ENOENT=2;const val O_RDONLY=1;const val O_RDWR=2;const val O_CREAT=4;const val O_NOFOLLOW=8;const val O_NONBLOCK=16;const val O_WRONLY=32;const val O_EXCL=64;fun S_ISLNK(mode:Int)=mode==10;fun S_ISREG(mode:Int)=mode==1;fun S_ISDIR(mode:Int)=mode==2}
object Os {
 fun remove(path:String){Files.delete(File(path).toPath())}
 fun mkdir(path:String,mode:Int){val p=File(path).toPath();try{Files.createDirectory(p)}catch(e:FileAlreadyExistsException){throw ErrnoException("mkdir",OsConstants.EEXIST)};Files.setAttribute(p,"unix:mode",mode)}
 fun getuid()=0
 fun getgid()=0
 private data class Held(val file:File,val channel:FileChannel?,val raf:RandomAccessFile?)
 private val held=IdentityHashMap<FileDescriptor,Held>()
 fun lstat(path:String):StructStat {val p=File(path).toPath();if(!Files.exists(p,LinkOption.NOFOLLOW_LINKS))throw ErrnoException("lstat",2);return StructStat(if(Files.isSymbolicLink(p))10 else if(File(path).isDirectory)2 else 1,File(path).length(),st_nlink=(Files.getAttribute(p,"unix:nlink",LinkOption.NOFOLLOW_LINKS) as Number).toLong())}
 fun fstat(fd:FileDescriptor):StructStat {val h=held[fd]?:error("fd");return StructStat(if(h.file.isDirectory)2 else 1,h.file.length(),st_nlink=(Files.getAttribute(h.file.toPath(),"unix:nlink",LinkOption.NOFOLLOW_LINKS) as Number).toLong())}
 fun open(path:String,flags:Int,mode:Int):FileDescriptor {val f=File(path);if(flags and OsConstants.O_NOFOLLOW!=0)check(!Files.isSymbolicLink(f.toPath()));return if(f.isDirectory){FileDescriptor().also{held[it]=Held(f,FileChannel.open(f.toPath(),StandardOpenOption.READ),null)}}else{if(flags and OsConstants.O_EXCL!=0)check(f.createNewFile());val raf=RandomAccessFile(f,"rw");raf.fd.also{held[it]=Held(f,null,raf)}}}
 fun fsync(fd:FileDescriptor){val h=held[fd]?:error("fd");h.channel?.force(true)?:fd.sync();if(h.file.isDirectory){val j=File(h.file,"commit.prepare");if(j.exists()){
  if(System.getProperty("model.corrupt")=="true"&&!File(System.getProperty("model.secure"),"used").exists()){val b=j.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();j.writeBytes(b);File(System.getProperty("model.secure"),"used").createNewFile()}
  ModelAndroidKeyStore.fault("prepared")
 }}}
 fun close(fd:FileDescriptor){val h=held.remove(fd)?:return;h.channel?.close();h.raf?.close()}
 fun rename(from:String,to:String){Files.move(File(from).toPath(),File(to).toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);val f=File(to);if(f.name in setOf("state.enc","index.json")&&File(f.parentFile,"commit.prepare").exists())ModelAndroidKeyStore.fault("candidate")}
}`,
  );
  file(
    "TimingLog.kt",
    `package android.util
object Log {fun e(tag:String,message:String):Int=0;fun d(tag:String,message:String):Int=0}`,
  );
  const session = readFileSync(
    androidNativeSource(native, "FoundationSessionPackage.kt"),
    "utf8",
  );
  const imageSource = readFileSync(
    androidNativeSource(native, "FoundationImageModule.kt"),
    "utf8",
  );
  // Byte-for-byte bodies of the actual production classes; only unused platform imports/other RN classes are excluded.
  const store =
    session.slice(
      session.indexOf("internal class FoundationSessionStore"),
      session.indexOf("/**\n * Boot -> Session OS lock"),
    );
  const ledger = imageSource.slice(
    imageSource.indexOf("internal class FoundationImageIdentityLedger"),
  );
  file(
    "ActualAdapters.kt",
    String.raw`package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import org.foundation.image.*
import org.foundation.image.InstallationProvider
import org.foundation.image.ExistingSessionInstallationProvider
import org.foundation.image.verifiedInstallation
import org.foundation.image.FoundationImageMetadataPolicy
import android.content.Context
import android.system.Os
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.os.SystemClock
import android.system.OsConstants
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
      "\n" +
      ledger +
      String.raw`
fun main(args:Array<String>){
 FoundationSessionHost.configure(SessionHostConfiguration("com.boilerplate",BuildConfig.FOUNDATION_INTERNAL_HOST,BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,"",object:SessionModuleStoragePort {override fun <T> withExclusiveLock(context:Context,work:()->T):T=error("ModuleStorage port not exercised by this primitive harness");override fun validateEmptyLegacyInventory(context:Context){error("ModuleStorage inventory not exercised by this primitive harness")}}))

 val x=JSONObject(File(args[0]).readText());val base=File(x.getString("root"));val secure=File(base,"model-keys");System.setProperty("model.secure",secure.path);System.setProperty("model.cut",x.optString("cut"));System.setProperty("model.corrupt",x.optBoolean("corrupt").toString());Security.addProvider(ModelAndroidKeyStore());val context=Context(File(base,"no-backup").apply{mkdirs()});val store=FoundationSessionStore(context);val out=JSONObject();val domain=x.optString("domain","session");val action=x.optString("action","read");val target=File(context.noBackupFilesDir,if(domain=="session")"foundation-session-v2/state.enc" else "foundation-image-identities-v2/index.json")
 fun sessionInit(){store.locked{val v=store.read("boot-a","realm-a","development");store.write(v)}}
 fun id(g:Long)=mapOf<String,Any?>("installation" to File(context.noBackupFilesDir,"foundation-session-v2/installation.id").readText(),"appId" to context.packageName,"environment" to "development","accountId" to "account-a","generation" to g)
 fun summary(){if(target.exists())out.put("hash",FoundationRecoverableCommit.hash(target.readBytes()));out.put("journal",File(target.parentFile,"commit.prepare").exists());val k=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};out.put("aliases",JSONArray(k.aliases().asSequence().toList().sorted()))}
 try {
  if(action=="init")sessionInit()
  if(action=="key-only"){
   if(domain=="session")store.locked{store.read("boot-a","realm-a","development");store.javaClass.getDeclaredMethod("key",java.lang.Boolean.TYPE).apply{isAccessible=true}.invoke(store,true)}
   else{sessionInit();val l=FoundationImageIdentityLedger(context, ExistingSessionInstallationProvider);l.exclusive{l.javaClass.getDeclaredMethod("aesKey",java.lang.Boolean.TYPE).apply{isAccessible=true}.invoke(l,true)}}
  }else if(domain=="session")store.locked{
   val v=store.read("boot-a","realm-a","development")
   if(action in setOf("mutate","retry")){v.getJSONObject("state").getJSONObject("fence").put("revision",2);v.put("debugRegistry",FoundationDebugIdentityRegistry.newRegistry());v.getJSONArray("networkRetirements").put("a".repeat(64))
    if(action=="retry"){try{store.writeDebug(v)}catch(_:Exception){};File(target.parentFile,"commit.prepare").delete();System.setProperty("model.cut","");try{store.writeDebug(v);out.put("retryAllowed",true)}catch(e:Exception){out.put("retryError",e.message?:"error")}}
    else store.writeDebug(v)
   };if(action=="legacy"){val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};keys.aliases().asSequence().toList().filter{it.startsWith("foundation.commit.session.")}.forEach{keys.deleteEntry(it)}};val loaded=if(action=="retry")null else store.read("boot-a","realm-a","development");if(loaded!=null)out.put("public",loaded.getJSONObject("state")).put("retirements",loaded.getJSONArray("networkRetirements").length())
  } else {
   val l=FoundationImageIdentityLedger(context, ExistingSessionInstallationProvider);l.exclusive {
    if(action=="init")l.prepare(id(1))
    if(action=="mutate")l.prepare(id(2))
    val method=l.javaClass.getDeclaredMethod("records").apply{isAccessible=true};val records=method.invoke(l) as JSONArray;out.put("records",records.length())
    if(action=="legacy"){
     val floor=l.javaClass.getDeclaredMethod("secureFloor").apply{isAccessible=true}.invoke(l) as Long
     val doc=JSONObject().put("formatVersion",2).put("revision",floor).put("selection",JSONObject.NULL).put("records",records).toString()
     val mac=l.javaClass.getDeclaredMethod("mac",String::class.java,java.lang.Long.TYPE).apply{isAccessible=true}.invoke(l,doc,floor)
     target.writeText(JSONObject().put("body",doc).put("mac",mac).toString());val k=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};k.aliases().asSequence().toList().filter{it.startsWith("foundation.commit.image.")}.forEach{k.deleteEntry(it)}
    }
   }
  };out.put("ok",true)
 }catch(e:Exception){out.put("error",(e.cause?:e).message?:"error")}
 summary();print(out.toString())
}`,
  );
  exec(path.join(jdk, "bin/java"), [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    cp + path.delimiter + path.join(process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk"), "platforms/android-36/android.jar"),
    "-d",
    classes,
    ...[
      "FoundationRecoverableCommit.kt",
      "FoundationNetworkLegacyComposite.kt",
      "FoundationNetworkLegacyFiles.kt",
      "FoundationSessionPersistenceV3.kt",
      "FoundationSessionPayloadCodecV3.kt",
      "FoundationSessionLifecyclePolicyV3.kt",
      "FoundationMetadataCommitPolicy.kt",
      "InstallationProvider.kt",
      "ExistingSessionInstallationProvider.kt",
      "FoundationCommitAndroidFiles.kt",
      "FoundationNetworkFenceGuard.kt",
      "FoundationDebugIdentityRegistry.kt",
    ].flatMap((p) => androidNativeCompileSources(native, p)),
    path.join(ROOT,"packages/foundation-native-session/android/src/main/java/org/foundation/session/SessionHostConfiguration.kt"),
    ...sources,
  ]);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
function run(input) {
  prepare();
  const f = path.join(work, `input-${++seq}.json`);
  writeFileSync(f, JSON.stringify(input));
  return JSON.parse(
    exec(path.join(jdk, "bin/java"), [
      "-cp",
      cp,
      "org.foundation.session.ActualAdaptersKt",
      f,
    ]),
  );
}
function fixture(domain) {
  prepare();
  const root = mkdtempSync(path.join(work, `${domain}-`));
  const base = { root, domain };
  const init = run({ ...base, action: "init" });
  assert.equal(init.ok, true, JSON.stringify(init));
  return {
    base,
    init,
    active: path.join(
      root,
      "no-backup",
      domain === "session"
        ? "foundation-session-v2/state.enc"
        : "foundation-image-identities-v2/index.json",
    ),
  };
}
function t(name, fn) {
  test(name, { skip: !enabled }, fn);
}
for (const domain of ["session", "image"])
  for (const cut of [
    "prepared",
    ...(domain === "session"
      ? ["floor:network", "floor:debug"]
      : ["floor:image"]),
    "floor:commit",
    "candidate",
  ])
    t(
      `actual ${domain} native class load/save recovers ${cut} with modeled Android keys/OS`,
      () => {
        const f = fixture(domain);
        const r = run({ ...f.base, action: "mutate", cut });
        assert.ok(r.error, JSON.stringify(r));
        assert.equal(r.journal, true);
        const recovered = run({ ...f.base, action: "read" });
        assert.equal(recovered.ok, true, JSON.stringify(recovered));
        assert.equal(recovered.journal, false);
        assert.notEqual(recovered.hash, f.init.hash);
        if (domain === "session") {
          assert.equal(recovered.retirements, 1);
          assert.equal(recovered.public.fence.generation, 0);
          assert.equal(recovered.public.fence.revision, 2);
        } else assert.equal(recovered.records, 2);
      },
    );
t(
  "actual SessionStore refuses retry from in-memory value when old floor has no durable candidate",
  () => {
    const f = fixture("session");
    const r = run({ ...f.base, action: "retry", cut: "floor:network" });
    assert.ok(r.retryError);
    assert.equal(r.retryAllowed, undefined);
    assert.equal(r.journal, false);
    assert.equal(r.hash, f.init.hash);
    assert.ok(run({ ...f.base, action: "read" }).error);
  },
);
for (const domain of ["session", "image"])
  t(
    `actual ${domain} load/save detects durable WAL corruption before floor/active mutation`,
    () => {
      const f = fixture(domain);
      const r = run({ ...f.base, action: "mutate", corrupt: true });
      assert.ok(r.error, JSON.stringify(r));
      assert.equal(r.hash, f.init.hash);
      assert.deepEqual(
        r.aliases.filter(
          (a) =>
            a.startsWith("foundation.commit.") ||
            a.includes(".retired.") ||
            a.includes(".registry.") ||
            a.startsWith("foundation.image.identity.v2."),
        ),
        f.init.aliases.filter(
          (a) =>
            a.startsWith("foundation.commit.") ||
            a.includes(".retired.") ||
            a.includes(".registry.") ||
            a.startsWith("foundation.image.identity.v2."),
        ),
      );
      assert.ok(run({ ...f.base, action: "read" }).error);
    },
  );
t(
  "actual ImageLedger verifies legacy v2 HMAC before private envelope3 migration",
  () => {
    const f = fixture("image");
    assert.equal(run({ ...f.base, action: "legacy" }).ok, true);
    assert.equal(readFileSync(f.active)[0], 123);
    assert.equal(run({ ...f.base, action: "read" }).ok, true);
    const migrated = run({ ...f.base, action: "mutate" });
    assert.equal(migrated.ok, true, JSON.stringify(migrated));
    assert.equal(migrated.records, 2);
    assert.equal(readFileSync(f.active)[0], 3);
  },
);
t(
  "actual ImageLedger rejects corrupt legacy HMAC without making new private anchor",
  () => {
    const f = fixture("image");
    run({ ...f.base, action: "legacy" });
    const v = JSON.parse(readFileSync(f.active, "utf8"));
    v.mac = "0".repeat(64);
    writeFileSync(f.active, JSON.stringify(v));
    const before = readFileSync(f.active);
    const r = run({ ...f.base, action: "mutate" });
    assert.ok(r.error);
    assert.deepEqual(readFileSync(f.active), before);
    assert.equal(r.journal, false);
    assert.equal(
      r.aliases.some((a) => a.startsWith("foundation.commit.image.")),
      false,
    );
  },
);

for (const domain of ["session", "image"])
  t(
    `actual ${domain} key-created fresh bootstrap without WAL/cipher stays blocked`,
    () => {
      prepare();
      const base = {
        root: mkdtempSync(path.join(work, `key-only-${domain}-`)),
        domain,
      };
      assert.equal(run({ ...base, action: "key-only" }).ok, true);
      const r = run({ ...base, action: "read" });
      assert.ok(r.error, JSON.stringify(r));
      assert.equal(r.journal, false);
      assert.equal(r.hash, undefined);
    },
  );
t(
  "actual SessionStore validates legacy v2 payload/floors then enrolls private full-cipher anchor",
  () => {
    const f = fixture("session");
    assert.equal(run({ ...f.base, action: "legacy" }).ok, true);
    const legacy = run({ ...f.base, action: "read" });
    assert.equal(legacy.ok, true);
    assert.equal(
      legacy.aliases.some((a) => a.startsWith("foundation.commit.session.")),
      false,
    );
    const next = run({ ...f.base, action: "mutate" });
    assert.equal(next.ok, true, JSON.stringify(next));
    assert.equal(next.retirements, 1);
    assert.equal(
      next.aliases.some((a) => a.startsWith("foundation.commit.session.")),
      true,
    );
    assert.equal(readFileSync(f.active)[0], 2);
  },
);
