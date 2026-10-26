import {sessionRelativeSource} from '../../../packages/foundation-native-session/tests/native-source-locator.mjs';
/** Actual Kotlin P/R implementation; host JCA AES + strict NIO files are explicit
 * test adapters. Android Os adapter is SDK compiled, not device-tested here. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  existsSync,
  realpathSync,
  mkdirSync,
} from "node:fs";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_ANDROID_ENROLLMENT_RECORD_TESTS === "1";
const work = realpathSync(
  mkdtempSync(path.join(tmpdir(), "candidate-enrollment-records-")),
);
const base = "apps/mobile/android/app/src/main/java/com/boilerplate/";
const inputs = [
  "FoundationSessionCandidateEnrollmentCodecV1.kt",
  "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
  "FoundationSessionCandidateKeyPossessionV1.kt",
].map((n) => sessionRelativeSource(base + n));
const frozen = [
  "docs/tasks/b15b-candidate-enrollment-private-wire.md",
  "tests/native/mobile-host/test-cases/key-possession-v1.json",
];
const hashes = () =>
  Object.fromEntries(
    [...inputs, ...frozen].map((f) => [
      f,
      createHash("sha256")
        .update(readFileSync(path.join(ROOT, f)))
        .digest("hex"),
    ]),
  );
const before = hashes();
after(() => {
  try {
    assert.deepEqual(hashes(), before);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  assert.equal(existsSync(work), false);
});
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function jar(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, e.name);
    if (e.isFile() && at.endsWith(".jar")) return at;
    if (e.isDirectory()) {
      const f = jar(at);
      if (f) return f;
    }
  }
}
test(
  "actual native P/R exact codec, AES isolation, add-only FS and unknown-result recovery; SDK compiles",
  { skip: !enabled },
  () => {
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
    const json = jar(path.join(cache, "org.json/json/20180813"));
    assert.ok(jars.every(Boolean) && json);
    const sdk =
      process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
    const platform = readdirSync(path.join(sdk, "platforms"))
      .filter((p) => /^android-\d+$/u.test(p))
      .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
    const androidJar = path.join(sdk, "platforms", platform, "android.jar");
    const source = path.join(work, "EnrollmentRecordsRunner.kt");
    writeFileSync(
      source,
      String.raw`package org.foundation.session
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardOpenOption
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.json.JSONArray
private typealias C=FoundationSessionCandidateEnrollmentCodecV1
private typealias S=FoundationSessionCandidateEnrollmentSidecarsV1
private fun hash(b:ByteArray)=MessageDigest.getInstance("SHA-256").digest(b).joinToString(""){"%02x".format(it)}
private fun copy(o:JSONObject)=JSONObject(o.toString())
private fun reject(code:String="E_INVALID_REQUEST",f:()->Unit){var failed=false;try{f()}catch(e:FoundationSessionCandidateEnrollmentCodecV1.Rejected){check(e.code==code&&e.cause==null);failed=true};check(failed)}
private fun blocked(f:()->Unit){var failed=false;try{f()}catch(e:FoundationSessionCandidateEnrollmentSidecarsV1.Blocked){check(e.message=="E_CANDIDATE_ENROLLMENT_BLOCKED"&&e.cause==null);failed=true}catch(_:FoundationSessionCandidateEnrollmentCodecV1.Rejected){failed=true};check(failed)}
private class Crypto:FoundationSessionCandidateEnrollmentSidecarsV1.ExistingInstallationCrypto {
 var seals=0;var opens=0;var missing=false
 private val key=SecretKeySpec(ByteArray(32){(it+1).toByte()},"AES")
 override fun seal(aad:ByteArray,plain:ByteArray):ByteArray {check(!missing);seals++;val c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key);c.updateAAD(aad);return byteArrayOf(2)+c.iv+c.doFinal(plain)}
 override fun open(aad:ByteArray,cipher:ByteArray):ByteArray {check(!missing);opens++;check(cipher.size>=29&&cipher[0].toInt()==2);val c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,cipher.copyOfRange(1,13)));c.updateAAD(aad);return c.doFinal(cipher.copyOfRange(13,cipher.size))}
}
private class Disk:FoundationSessionCandidateEnrollmentSidecarsV1.Files {
 var reads=0;var writes=0;var publishes=0;var syncs=0;var fileSyncs=0;var cut:String?=null
 private fun trip(at:String){if(cut==at){cut=null;error("SYNTHETIC_IO_CUT")}}
 override fun guardRoot(root:File){val p=root.toPath();check(root.canonicalFile==root.absoluteFile&&Files.isDirectory(p,NOFOLLOW_LINKS)&&Files.getPosixFilePermissions(p)==PosixFilePermissions.fromString("rwx------"));var q=p;while(q!=null){check(!Files.isSymbolicLink(q));q=q.parent};check(root.list()!!.none{(it.startsWith("candidate-key-")||it.startsWith(".candidate-key-"))&&it !in setOf("candidate-key-intent.enc","candidate-key-binding.enc","candidate-key-composite.enc",".candidate-key-intent.enc.part",".candidate-key-binding.enc.part",".candidate-key-composite.enc.part")})}
 override fun read(file:File,limit:Int):ByteArray?{reads++;val p=file.toPath();if(!Files.exists(p,NOFOLLOW_LINKS))return null;check(Files.isRegularFile(p,NOFOLLOW_LINKS)&&Files.getPosixFilePermissions(p)==PosixFilePermissions.fromString("rw-------")&&(Files.getAttribute(p,"unix:nlink") as Number).toInt()==1);val b=Files.readAllBytes(p);check(b.size in 1..limit);if(writes>0)trip(if(publishes>0)"read-after-publish" else "read-after-write");trip("read");return b}
 override fun writeExclusiveSynced(file:File,raw:ByteArray){writes++;val p=file.toPath();Files.newByteChannel(p,setOf(StandardOpenOption.WRITE,StandardOpenOption.CREATE_NEW),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))).use{ch->val n=if(cut=="short")raw.size/2 else raw.size;ch.write(java.nio.ByteBuffer.wrap(raw,0,n));(ch as java.nio.channels.FileChannel).force(true)};trip("short");trip("write")}
 override fun publish(temp:File,target:File){publishes++;trip("rename-before");check(!Files.exists(target.toPath(),NOFOLLOW_LINKS));Files.move(temp.toPath(),target.toPath(),StandardCopyOption.ATOMIC_MOVE);trip("rename-after")}
 override fun syncExisting(file:File,exactRaw:ByteArray){check(read(file,exactRaw.size)!!.contentEquals(exactRaw));fileSyncs++;java.nio.channels.FileChannel.open(file.toPath(),StandardOpenOption.READ).use{it.force(true)};trip("formal-file-sync");check(read(file,exactRaw.size)!!.contentEquals(exactRaw))}
 override fun sync(root:File){syncs++;java.nio.channels.FileChannel.open(root.toPath(),StandardOpenOption.READ).use{it.force(true)};trip(if(publishes==0)"temp-sync" else "dir-sync")}
}
private class F(val root:File,val app:String,val installation:String){val disk=Disk();val crypto=Crypto();var budgets=0;var deny=false;init{if(!root.exists())Files.createDirectory(root.toPath(),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))};fun side()=S(root,app,installation,crypto,FoundationSessionCandidateEnrollmentSidecarsV1.NativeBudget{_,_->budgets++;check(!deny)},disk)}
fun main(args:Array<String>){
 val target=JSONObject(File(args[1]).readText()).getJSONArray("positives").getJSONObject(0).getJSONObject("input")
 val app=target.getString("appId");val installation=target.getString("installation");val rows=JSONArray();var serial=0
 fun test(name:String,body:()->Unit){try{body()}catch(e:Throwable){throw IllegalStateException(name,e)};rows.put(name)}
 fun f()=F(File(args[0],"case-__OPEN__++serial}"),app,installation)
 val p=JSONObject();for(k in listOf("formatVersion","algorithm","candidateCanonicalVersion","appId","installation","keyId","enrollmentTransactionId","challenge","compositePrepareCipherHash","sessionTransactionId","sessionCandidateCipherHash"))p.put(k,target.get(k));p.put("purpose",FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT.purpose)
 val source=JSONObject().put("sessionSchema",2).put("sessionCipherHash","1".repeat(64)).put("fullFloors",JSONObject().put("platform","android").put("network",JSONObject.NULL).put("debug",JSONObject.NULL).put("commit",JSONObject.NULL));p.put("source",source)
 fun r(planHash:String="2".repeat(64))=FoundationSessionCandidateEnrollmentCodecV1.possessionTarget(p,planHash,app,installation).put("possessionTag","3".repeat(64))
 if(args.size>2){val f=F(File(args[0],"cross-jvm-formal"),app,installation);if(args[2]=="unknown"){f.disk.cut="dir-sync";blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r())};val seen=f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING)!!;check(!seen.durableTemp);println(JSONObject().put("present",true).put("rawHash",seen.rawHash))}else{val seen=f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING)!!;check(f.disk.fileSyncs==0&&f.disk.syncs==0);val done=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r());check(done.rawHash==seen.rawHash&&f.crypto.seals==0&&f.disk.writes==0&&f.disk.fileSyncs>=1&&f.disk.syncs>=1);println(JSONObject().put("rawHash",done.rawHash).put("fileSyncs",f.disk.fileSyncs).put("parentSyncs",f.disk.syncs).put("seals",f.crypto.seals).put("writes",f.disk.writes))};return}
 test("P canonical exact body roundtrip and isolation"){val b=FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p,app,installation);check(FoundationSessionCandidateEnrollmentCodecV1.decodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,b,app,installation).getString("keyId")==p.getString("keyId"));val d=FoundationSessionCandidateEnrollmentCodecV1.decodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,b,app,installation);d.put("keyId","bad");check(FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p,app,installation).contentEquals(b))}
 test("R exact union and P relationship"){val v=r();FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(p,"2".repeat(64),v,app,installation);for(k in listOf("keyId","challenge","sourceSessionCipherHash","compositePrepareCipherHash","sessionTransactionId","sessionCandidateCipherHash")){val bad=copy(v);bad.put(k,if(k.endsWith("Id"))"ffffffff-ffff-4fff-8fff-ffffffffffff" else "f".repeat(64));reject{FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(p,"2".repeat(64),bad,app,installation)}}}
 test("native FINAL deterministic and precise initial floor"){val h=FoundationSessionCandidateEnrollmentCodecV1.finalBindingHash(p,"2".repeat(64),r(),"4".repeat(64),app,installation);check(h.matches(Regex("[a-f0-9]{64}")));val changed=copy(p);changed.getJSONObject("source").getJSONObject("fullFloors").put("commit",JSONObject().put("version",9007199254740991L).put("digest","1".repeat(64)));reject{FoundationSessionCandidateEnrollmentCodecV1.finalBindingHash(changed,"2".repeat(64),r(),"4".repeat(64),app,installation)}}
 for(kind in FoundationSessionCandidateEnrollmentCodecV1.Kind.values()){
 val valid=if(kind==FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT)p else r();val raw=FoundationSessionCandidateEnrollmentCodecV1.encodeBody(kind,valid,app,installation)
 for(k in valid.keys().asSequence().toList())test("missing exact field $kind $k"){val bad=copy(valid);bad.remove(k);reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(kind,bad,app,installation)}}
 test("unknown exact field $kind"){reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(kind,copy(valid).put("unknown",true),app,installation)}}
 for(field in listOf("formatVersion","candidateCanonicalVersion"))for(v in listOf("1.000000000000000000001","0.999999999999999999999","1e1000000000"))test("native original precision $kind $field $v"){reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(kind,copy(valid).put(field,java.math.BigDecimal(v)),app,installation)}}
 test("bool version invalid $kind"){reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(kind,copy(valid).put("formatVersion",true),app,installation)}}
 for(t in listOf("{\"formatVersion\":1,\"formatVersion\":1}","{\"a\":1,\"\\u0061\":2}","{\"a\":\"\\ud800\"}","{\"a\":1} trailing",String(raw,Charsets.UTF_8)+" ","\ufeff"+String(raw,Charsets.UTF_8),String(raw,Charsets.UTF_8).replace("\"formatVersion\":1","\"formatVersion\":1.000000000000000000001")))test("strict text $kind __OPEN__hash(t.toByteArray()).take(8)}"){reject{FoundationSessionCandidateEnrollmentCodecV1.decodeBody(kind,t.toByteArray(Charsets.UTF_8),app,installation)}}
 test("strict UTF8 $kind"){reject{FoundationSessionCandidateEnrollmentCodecV1.decodeBody(kind,byteArrayOf(0xc0.toByte(),0xaf.toByte()),app,installation)}}
 test("outer exact/base64/cap $kind"){val e=FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(kind,p.getString("enrollmentTransactionId"),ByteArray(29).also{it[0]=2});check(FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(kind,e).cipherBytes().size==29);reject{FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(kind,(String(e).replace("\"formatVersion\":1","\"formatVersion\":true")).toByteArray())};reject("E_IDENTITY_METADATA_CAPACITY"){FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(kind,p.getString("enrollmentTransactionId"),ByteArray(kind.limit).also{it[0]=2})};reject{FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(kind,String(e).replace("\"cipher\":\"","\"cipher\":\"!").toByteArray())}}
 test("physical raw cap+1 $kind"){reject("E_IDENTITY_METADATA_CAPACITY"){FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(kind,ByteArray(kind.limit+1))}}
 }
 for(field in listOf("keyId","enrollmentTransactionId","sessionTransactionId"))test("uppercase UUID rejected $field"){reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,copy(p).put(field,"ABCDEFAB-1234-1234-1234-123456789ABC"),app,installation)}}
 for(field in listOf("challenge","compositePrepareCipherHash","sessionCandidateCipherHash"))test("malformed HEX rejected $field"){reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,copy(p).put(field,"A".repeat(64)),app,installation)}}
 for(v in listOf("-1","0","9007199254740992","1.000000000000000000001"))test("original source floor exact uint $v"){val bad=copy(p);bad.getJSONObject("source").getJSONObject("fullFloors").put("debug",JSONObject().put("version",java.math.BigDecimal(v)).put("digest","a".repeat(64)));reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,bad,app,installation)}}
 test("outer canonical noSlash distinct from platform writer"){val cipher=ByteArray(32){0xff.toByte()}.also{it[0]=2};val raw=FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p.getString("enrollmentTransactionId"),cipher);check(String(raw).contains("/"));check(!String(raw).contains("\\/"));reject{FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,String(raw).replace("/","\\/").toByteArray())}}
 test("P source fullfloor same digest and original uint"){val bad=copy(p);bad.getJSONObject("source").getJSONObject("fullFloors").put("commit",JSONObject().put("version",1).put("digest","0".repeat(64)));reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,bad,app,installation)};bad.getJSONObject("source").getJSONObject("fullFloors").put("commit",JSONObject().put("version",java.math.BigDecimal("1.000000000000000000001")).put("digest","1".repeat(64)));reject{FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,bad,app,installation)}}
 test("add-only exact replay never reseals or rewrites"){val f=f();val a=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);val n=f.crypto.seals;val b=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);check(a.raw().contentEquals(b.raw())&&n==f.crypto.seals&&f.disk.writes==1);val altered=copy(p).put("challenge","a".repeat(64));blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,altered)};check(f.crypto.seals==n)}
 test("R exact ciphertext and durable temp unknown readback remain present"){val f=f();val a=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);val v=r(a.rawHash);val b=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,v);check(f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING)!!.rawHash==b.rawHash);FoundationSessionCandidateEnrollmentCodecV1.verifyBinding(p,a.rawHash,b.body(),app,installation)}
 for(cut in listOf("write","temp-sync","rename-before","rename-after","dir-sync","read-after-write","read-after-publish"))test("complete R survives real thrown IO cut $cut without reseal"){val f=f();f.disk.cut=cut;blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r())};val n=f.crypto.seals;val found=f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING);check(found!=null);val raw=found!!.raw();val result=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r());check(result.raw().contentEquals(raw)&&!result.durableTemp&&f.crypto.seals==n)}
 for(cut in listOf("formal-file-sync","dir-sync"))test("formal R replay retry crosses file+parent durability gate $cut"){val f=f();f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r());val raw=f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING)!!.raw();val n=f.crypto.seals;val syncs=f.disk.syncs;val fileSyncs=f.disk.fileSyncs;f.disk.cut=cut;blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r())};check(f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING)!!.raw().contentEquals(raw));val afterFailure=f.disk.syncs;val reopened=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r());check(reopened.raw().contentEquals(raw)&&f.crypto.seals==n&&f.disk.fileSyncs>fileSyncs&&f.disk.syncs>afterFailure&&f.disk.syncs>syncs)}
 test("readonly R observation does not perform durability or claim BOUND"){val f=f();f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r());val a=f.disk.syncs;val b=f.disk.fileSyncs;f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING);check(f.disk.syncs==a&&f.disk.fileSyncs==b)}
 test("sole exact C temp sibling permits readonly authenticated P observation not C authority"){val f=f();val pRecord=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);val temp=File(f.root,".candidate-key-composite.enc.part");temp.writeBytes(byteArrayOf(2)+ByteArray(32){7});Files.setPosixFilePermissions(temp.toPath(),PosixFilePermissions.fromString("rw-------"));val n=f.disk.syncs;check(f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT)!!.rawHash==pRecord.rawHash&&f.disk.syncs==n&&temp.exists())}
 test("unknown C temp sibling is blocked and preserved"){val f=f();f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);val temp=File(f.root,".candidate-key-composite.enc.part.unknown");temp.writeText("preserve-orphan");blocked{f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT)};check(temp.readText()=="preserve-orphan")}
 test("short write remains blocked evidence not absent or overwritten"){val f=f();f.disk.cut="short";blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r())};val n=f.crypto.seals;blocked{f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING)};blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING,r())};check(f.crypto.seals==n&&f.disk.writes==1)}
 test("capacity admission rejects before any file writes"){val f=f();f.deny=true;blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p)};check(f.disk.writes==0&&f.root.list()!!.isEmpty())}
 test("invalid original request performs zero read/budget/recovery"){val f=f();reject{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,copy(p).put("formatVersion",java.math.BigDecimal("1.000000000000000000001")))};check(f.disk.reads==0&&f.disk.writes==0&&f.budgets==0&&f.crypto.seals==0)}
 test("missing existing installation crypto no create or fallback"){val f=f();f.crypto.missing=true;blocked{f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p)};check(f.disk.writes==0)}
 for(mutation in listOf("bitflip","wrong-scope","wrong-purpose","outer-tx"))test("authenticated envelope isolation $mutation"){val f=f();val value=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);val file=File(f.root,"candidate-key-intent.enc");when(mutation){"bitflip"->{val e=FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,value.raw());val c=e.cipherBytes();c[c.size-1]=(c.last().toInt() xor 1).toByte();file.writeBytes(FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,e.enrollmentTransactionId,c))};"outer-tx"->{val e=FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,value.raw());file.writeBytes(FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,"ffffffff-ffff-4fff-8fff-ffffffffffff",e.cipherBytes()))};"wrong-purpose"->{Files.move(file.toPath(),File(f.root,"candidate-key-binding.enc").toPath())}}
 blocked{if(mutation=="wrong-scope")S(f.root,app,"other-installation",f.crypto,FoundationSessionCandidateEnrollmentSidecarsV1.NativeBudget{_,_->},f.disk).read(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT)else f.side().read(if(mutation=="wrong-purpose")FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING else FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT)}}
 for(mutation in listOf("symlink","hardlink","wide-file","wide-root","unknown-temp","dual"))test("private file guard $mutation"){val f=f();val value=f.side().persist(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,p);val file=File(f.root,"candidate-key-intent.enc");when(mutation){"symlink"->{val other=File(f.root,"other");Files.move(file.toPath(),other.toPath());Files.createSymbolicLink(file.toPath(),other.toPath())};"hardlink"->Files.createLink(File(f.root,"alias").toPath(),file.toPath());"wide-file"->Files.setPosixFilePermissions(file.toPath(),PosixFilePermissions.fromString("rw-r--r--"));"wide-root"->Files.setPosixFilePermissions(f.root.toPath(),PosixFilePermissions.fromString("rwxr-xr-x"));"unknown-temp"->File(f.root,".candidate-key-binding.enc.unknown").writeText("orphan");"dual"->{val temp=File(f.root,".candidate-key-intent.enc.part");temp.writeBytes(value.raw());Files.setPosixFilePermissions(temp.toPath(),PosixFilePermissions.fromString("rw-------"))}};blocked{f.side().read(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT)}}
 val max=copy(p).put("appId","a".repeat(256)).put("installation","b".repeat(256));val maxBody=FoundationSessionCandidateEnrollmentCodecV1.encodeBody(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,max,"a".repeat(256),"b".repeat(256));val c=Crypto();val maxRaw=FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,max.getString("enrollmentTransactionId"),c.seal(FoundationSessionCandidateEnrollmentCodecV1.aad(FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT,"a".repeat(256),"b".repeat(256),max.getString("enrollmentTransactionId")),maxBody))
 println(JSONObject().put("passed",rows.length()).put("cases",rows).put("actualJcaAesGcm",true).put("actualHostFileIo",true).put("androidFilesDeviceTested",false).put("osKeyEnrollmentAccepted",false).put("maximumSyntheticPBodyBytes",maxBody.size).put("maximumSyntheticPEnvelopeBytes",maxRaw.size).put("finalVector",FoundationSessionCandidateEnrollmentCodecV1.finalBindingHash(p,"2".repeat(64),r(),"4".repeat(64),app,installation)))
}
`.replaceAll("__OPEN__", "${"),
    );
    const classes = path.join(work, "classes");
    const compiler = [
      "-cp",
      jars.join(":"),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      "-no-stdlib",
      "-no-reflect",
    ];
    const classpath = [jars[1], jars.at(-1), json, androidJar].join(":");
    run(java, [
      ...compiler,
      "-classpath",
      classpath,
      "-d",
      classes,
      ...inputs.map((f) => path.join(ROOT, f)),
      source,
    ]);
    run(java, [
      ...compiler,
      "-classpath",
      [jars[1], jars.at(-1), androidJar].join(":"),
      "-d",
      path.join(work, "sdk-classes"),
      ...inputs.map((f) => path.join(ROOT, f)),
    ]);
    const report = JSON.parse(
      run(java, [
        "-cp",
        [classes, classpath].join(":"),
        "org.foundation.session.EnrollmentRecordsRunnerKt",
        work,
        path.join(ROOT, frozen[1]),
      ]),
    );
    const crossJvm = (mode) =>
      JSON.parse(
        run(java, [
          "-cp",
          [classes, classpath].join(":"),
          "org.foundation.session.EnrollmentRecordsRunnerKt",
          work,
          path.join(ROOT, frozen[1]),
          mode,
        ]),
      );
    const unknown = crossJvm("unknown");
    const retried = crossJvm("retry");
    assert.equal(unknown.present, true);
    assert.equal(retried.rawHash, unknown.rawHash);
    assert.equal(retried.writes, 0);
    assert.equal(retried.seals, 0);
    assert.ok(retried.fileSyncs >= 1 && retried.parentSyncs >= 1);
    report.crossJvmFormalReplay = { processes: 2, ...retried };
    assert.equal(report.passed, 107);
    const synthetic = JSON.parse(
      readFileSync(path.join(ROOT, frozen[1]), "utf8"),
    ).positives[0].input;
    const finalRecord = {
      formatVersion: 1,
      purpose: "session-candidate-key-final-v1",
      appId: synthetic.appId,
      installation: synthetic.installation,
      enrollmentTransactionId: synthetic.enrollmentTransactionId,
      planCipherHash: "2".repeat(64),
      bindingCipherHash: "4".repeat(64),
      sessionTransactionId: synthetic.sessionTransactionId,
      sessionCandidateCipherHash: synthetic.sessionCandidateCipherHash,
      targetCommitFloor: {
        version: 1,
        digest: synthetic.sessionCandidateCipherHash,
      },
    };
    const canonical = (value) =>
      value !== null && typeof value === "object"
        ? "{" +
          Object.keys(value)
            .sort()
            .map((key) => JSON.stringify(key) + ":" + canonical(value[key]))
            .join(",") +
          "}"
        : JSON.stringify(value);
    assert.equal(
      report.finalVector,
      createHash("sha256")
        .update("foundation-session-candidate-key-final-v1\0", "ascii")
        .update(canonical(finalRecord), "ascii")
        .digest("hex"),
    );
    assert.equal(report.actualJcaAesGcm, true);
    assert.equal(report.osKeyEnrollmentAccepted, false);
    if (process.env.FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR) {
      mkdirSync(process.env.FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR, {
        recursive: true,
      });
      writeFileSync(
        path.join(
          process.env.FOUNDATION_ANDROID_ENROLLMENT_RECORD_EVIDENCE_DIR,
          "report.json",
        ),
        JSON.stringify({ ...report, sourceHashes: before }, null, 2) + "\n",
      );
    }
  },
);
