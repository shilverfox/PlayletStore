import {sessionRelativeSource} from '../../../packages/foundation-native-session/tests/native-source-locator.mjs';
/** Actual new Kotlin provider + frozen pure helpers. KeyStore/KeyInfo are explicit
 * host models; real JDK OS FileLocks are used. No device/OS key creation. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { spawnSync, spawn } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled =
  process.env.FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS === "1";
const work = mkdtempSync(path.join(tmpdir(), "candidate-key-provider-"));
const androidRoot = "apps/mobile/android/app/src/main/java/com/boilerplate/";
const files = [
  "FoundationSessionCandidateKeyProviderV1.kt",
  "FoundationSessionCandidateKeyPossessionV1.kt",
  "FoundationSessionCandidateCommitmentV3.kt",
].map((n) => sessionRelativeSource(androidRoot + n));
const frozen = [
  "docs/tasks/b15b-candidate-key-enrollment-root-decisions.md",
  "docs/tasks/b15b-candidate-key-possession-v1.md",
  "tests/native/mobile-host/test-cases/key-possession-v1.json",
  "tests/native/mobile-host/test-cases/candidate-commitment-v1.json",
];
const hashes = () =>
  Object.fromEntries(
    [...files, ...frozen].map((f) => [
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
function run(program, args) {
  const r = spawnSync(program, args, {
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
      const found = jar(at);
      if (found) return found;
    }
  }
}
let command;
function prepare() {
  if (command) return command;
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
  assert.ok(platform);
  const androidJar = path.join(sdk, "platforms", platform, "android.jar");
  const source = path.join(work, "KeyProviderRunner.kt");
  writeFileSync(
    source,
    String.raw`package org.foundation.session
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException
import java.security.MessageDigest
import java.util.Collections
import java.util.Enumeration
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.json.JSONArray
private typealias P=FoundationSessionCandidateKeyProviderV1
private fun hash(b:ByteArray)=MessageDigest.getInstance("SHA-256").digest(b).joinToString(""){"%02x".format(it)}
private fun text(s:String):ByteArray {val b=s.toByteArray();val n=b.size;return byteArrayOf((n ushr 24).toByte(),(n ushr 16).toByte(),(n ushr 8).toByte(),n.toByte())+b}
private val app="com.boilerplate"
private val appHash=hash(text(app))
private val candidateBase="foundation.session.candidate.hmac.v1.$appHash"
private val latchBase="foundation.session.candidate.enrollment.v1.$appHash"
private val plan="1".repeat(64);private val binding="a".repeat(64);private val final="b".repeat(64)
private fun scope(t:JSONObject)=hash(text(app)+text(t.getString("installation")))
private fun candidate(t:JSONObject)="$candidateBase.__KOTLIN_OPEN__scope(t)}"
private fun meta(alias:String,algorithm:String="HmacSHA256",bits:Int=256,origin:Int=1,purposes:Int=12,digests:List<String> =listOf("SHA-256"),auth:Boolean=false)=FoundationSessionCandidateKeyProviderV1.KeyMetadata(alias,algorithm,bits,origin,purposes,digests,auth)
private fun handle(seed:Int=1,algorithm:String="HmacSHA256"):SecretKey=SecretKeySpec(ByteArray(32){(it+seed).toByte()},algorithm)
private open class MemoryBackend:FoundationSessionCandidateKeyProviderV1.KeyBackend {
 val values=linkedMapOf<String,FoundationSessionCandidateKeyProviderV1.StoredKey>();var creates=0;var loaded=0;var iterated=0;var loseReply:String?=null;var beforeCreate:((String)->Unit)?=null;var afterCreate:((String)->Unit)?=null
 override fun aliases():Enumeration<String>{val iter=values.keys.toList().iterator();return object:Enumeration<String>{override fun hasMoreElements()=iter.hasNext();override fun nextElement():String{iterated++;return iter.next()}}}
 override fun load(alias:String):FoundationSessionCandidateKeyProviderV1.StoredKey?{loaded++;return values[alias]}
 override fun create(alias:String){check(!values.containsKey(alias));beforeCreate?.invoke(alias);creates++;values[alias]=FoundationSessionCandidateKeyProviderV1.StoredKey(handle(creates),meta(alias));afterCreate?.invoke(alias);if(loseReply==alias){loseReply=null;error("MODEL_UNKNOWN_REPLY_PRIVATE_SENTINEL")}}
 fun add(alias:String,m:FoundationSessionCandidateKeyProviderV1.KeyMetadata=meta(alias),key:SecretKey=handle()){values[alias]=FoundationSessionCandidateKeyProviderV1.StoredKey(key,m)}
}
private class HostLock(private val root:File):FoundationSessionCandidateKeyProviderV1.Locking {
 override fun<T>locked(work:()->T):T {root.mkdirs();return RandomAccessFile(File(root,"provider.lock"),"rw").use{f->var held:FileLock?=null;val end=System.nanoTime()+3_000_000_000L;while(held==null){held=try{f.channel.tryLock()}catch(_:OverlappingFileLockException){null};if(held==null){check(System.nanoTime()<end);Thread.sleep(10)}};held.use{work()}}}
}
private class Proof:FoundationSessionCandidateKeyProviderV1.NativeProofValidator {
 val calls=mutableListOf<FoundationSessionCandidateKeyProviderV1.Stage>();var deny:FoundationSessionCandidateKeyProviderV1.Stage?=null;var first:FoundationSessionCandidateKeyProviderV1.ProofDecision=FoundationSessionCandidateKeyProviderV1.ProofDecision.NoBindingRecord;var nonFirst:FoundationSessionCandidateKeyProviderV1.ProofDecision=FoundationSessionCandidateKeyProviderV1.ProofDecision.Validated;var observedScope:String?=null;var observe:((FoundationSessionCandidateKeyProviderV1.ProofRequest)->Unit)?=null
 override fun validate(r:FoundationSessionCandidateKeyProviderV1.ProofRequest):FoundationSessionCandidateKeyProviderV1.ProofDecision {calls.add(r.stage);observedScope=r.scope.scopeHash;observe?.invoke(r);check(r.stage!=deny){"MODEL_BAD_SOURCE_PRIVATE_SENTINEL"};return if(r.stage==FoundationSessionCandidateKeyProviderV1.Stage.FIRST_BINDING)first else nonFirst}
}
private class Fixture(val directory:File,val target:JSONObject) {
 val backend=MemoryBackend();val proof=Proof();val lock=HostLock(directory);val provider=FoundationSessionCandidateKeyProviderV1.forTesting(app,proof,backend,lock)
 fun fresh()=FoundationSessionCandidateKeyProviderV1.forTesting(app,proof,backend,lock)
 fun intent(){provider.ensureIntent(target.getString("installation"),target.getString("planCipherHash"))}
 fun initial():ByteArray {intent();return provider.initialPossession(target)}
 fun bound():ByteArray {val tag=initial();provider.ensureBound(target,tag,binding);return tag}
 fun finalized():ByteArray {val tag=bound();provider.ensureFinal(target,tag,binding,final);return tag}
}
private fun blocked(work:()->Unit){var failed=false;try{work()}catch(e:FoundationSessionCandidateKeyProviderV1.Blocked){check(e.message=="E_CANDIDATE_KEY_BLOCKED"&&e.cause==null);failed=true};check(failed)}
private fun invalid(work:()->Unit){var failed=false;try{work()}catch(e:FoundationSessionCandidateKeyProviderV1.InvalidInput){check(e.message=="E_INVALID_REQUEST"&&e.cause==null);failed=true};check(failed)}
private fun copy(t:JSONObject)=JSONObject(t.toString())
private class DiskBackend(private val root:File):FoundationSessionCandidateKeyProviderV1.KeyBackend {
 init{root.mkdirs()}
 override fun aliases():Enumeration<String> =Collections.enumeration(root.listFiles()!!.map{it.name})
 override fun load(alias:String):FoundationSessionCandidateKeyProviderV1.StoredKey?=if(File(root,alias).exists())FoundationSessionCandidateKeyProviderV1.StoredKey(handle(),meta(alias))else null
 override fun create(alias:String){check(File(root,alias).createNewFile())}
}
fun main(args:Array<String>){
 val root=File(args[0]);val target=JSONObject(File(args[1]).readText()).getJSONArray("positives").getJSONObject(0).getJSONObject("input")
 if(args.size>2&&args[2] in listOf("hold","intent")){val disk=DiskBackend(File(root,"aliases"));val proof=Proof();if(args[2]=="hold")proof.observe={if(it.stage==FoundationSessionCandidateKeyProviderV1.Stage.INTENT){println("locked");System.out.flush();Thread.sleep(750)}};val p=FoundationSessionCandidateKeyProviderV1.forTesting(app,proof,disk,HostLock(root));p.ensureIntent(target.getString("installation"),plan);println(JSONObject().put("phase",p.discover().phase).put("aliases",File(root,"aliases").list()!!.size));return}
 val rows=JSONArray();var serial=0
 fun f()=Fixture(File(root,"case-__KOTLIN_OPEN__++serial}"),copy(target))
 fun test(name:String,body:()->Unit){body();rows.put(name)}
 test("trusted native OS base admits exact 0700 regardless of group") {check(FoundationCandidateTrustedOsBaseV1.validDirectory(16384+448,10001,20001,10001,10001))}
 test("trusted native OS base admits Android 0771 with real process gid") {check(FoundationCandidateTrustedOsBaseV1.validDirectory(16384+505,1010001,1010001,1010001,1010001))}
 test("trusted native OS base rejects 0771 wrong gid") {check(!FoundationCandidateTrustedOsBaseV1.validDirectory(16384+505,10001,10002,10001,10001))}
 test("trusted native OS base rejects wrong uid") {check(!FoundationCandidateTrustedOsBaseV1.validDirectory(16384+448,10002,10001,10001,10001))}
 test("trusted native OS base rejects world write") {check(!FoundationCandidateTrustedOsBaseV1.validDirectory(16384+511,10001,10001,10001,10001))}
 test("trusted native OS base rejects other modes") {for(m in listOf(493,504,449,488))check(!FoundationCandidateTrustedOsBaseV1.validDirectory(16384+m,10001,10001,10001,10001))}
 test("trusted native OS base rejects special bits") {for(m in listOf(512,1024,2048))check(!FoundationCandidateTrustedOsBaseV1.validDirectory(16384+505+m,10001,10001,10001,10001))}
 test("trusted native OS base rejects symlink and regular file") {for(t in listOf(40960,32768))check(!FoundationCandidateTrustedOsBaseV1.validDirectory(t+448,10001,10001,10001,10001))}
 test("trusted native OS base rejects same name parent inode replacement") {val a=FoundationCandidateTrustedOsBaseV1.Identity(1,2,10001,10001,16384+505);check(!FoundationCandidateTrustedOsBaseV1.same(a,a.copy(ino=3)))}
 test("trusted native OS base compares gid fullmode and device") {val a=FoundationCandidateTrustedOsBaseV1.Identity(1,2,10001,10001,16384+505);for(b in listOf(a.copy(gid=10002),a.copy(mode=16384+448),a.copy(dev=2),a.copy(uid=10002)))check(!FoundationCandidateTrustedOsBaseV1.same(a,b))}
 test("trusted native OS base exact identity survives readback") {val a=FoundationCandidateTrustedOsBaseV1.Identity(1,2,10001,10001,16384+505);check(FoundationCandidateTrustedOsBaseV1.same(a,a.copy()))}
 test("empty discovery is not a grant and fixed app/scope TEXT hashes match") {val f=f();check(f.provider.discover().phase=="empty");check(f.backend.creates==0);f.intent();check(f.proof.observedScope==scope(target));check(f.backend.values.keys.single()=="$latchBase.intent.$plan")}
 test("INTENT/key/BOUND/FINAL strictly ordered and each exact replay is load-only") {val f=f();val tag=f.finalized();val n=f.backend.creates;val snapshot=f.provider.discover();check(snapshot.phase=="final"&&snapshot.candidateScopeHash==scope(target));f.fresh().ensureIntent(target.getString("installation"),plan);f.fresh().ensureBound(target,tag,binding);f.fresh().ensureFinal(target,tag,binding,final);check(f.backend.creates==n&&f.provider.verifyBoundPossession(target,tag));check(f.backend.values.size==4)}
 test("mandatory real proof denial before INTENT creates no key or marker") {val f=f();f.proof.deny=FoundationSessionCandidateKeyProviderV1.Stage.INTENT;blocked{f.intent()};check(f.backend.creates==0)}
 test("mandatory first-window denial never creates candidate key") {val f=f();f.intent();val n=f.backend.creates;f.proof.deny=FoundationSessionCandidateKeyProviderV1.Stage.FIRST_BINDING;blocked{f.provider.initialPossession(target)};check(f.backend.creates==n)}
 test("wrong native evidence union cannot authorize first binding") {val f=f();f.intent();f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.Validated;blocked{f.provider.initialPossession(target)};check(f.backend.creates==1)}
 test("first key unknown reply remains discoverable and retry does not recreate") {val f=f();f.intent();f.backend.loseReply=candidate(target);blocked{f.provider.initialPossession(target)};val n=f.backend.creates;check(f.fresh().initialPossession(target).size==32&&f.backend.creates==n)}
 test("INTENT unknown reply reload accepts exact marker without recreating") {val f=f();f.backend.loseReply="$latchBase.intent.$plan";blocked{f.intent()};val n=f.backend.creates;f.fresh().ensureIntent(target.getString("installation"),plan);check(f.backend.creates==n)}
 test("BOUND unknown reply reload retains original R and exact marker") {val f=f();val tag=f.initial();f.backend.loseReply="$latchBase.bound.$binding";blocked{f.provider.ensureBound(target,tag,binding)};val n=f.backend.creates;check(f.fresh().ensureBound(target,tag,binding).phase=="bound"&&f.backend.creates==n)}
 test("FINAL unknown reply reload retains exact final hash") {val f=f();val tag=f.bound();f.backend.loseReply="$latchBase.final.$final";blocked{f.provider.ensureFinal(target,tag,binding,final)};val n=f.backend.creates;check(f.fresh().ensureFinal(target,tag,binding,final).phase=="final"&&f.backend.creates==n)}
 test("existing R is verified and returned unchanged, never replaced with new tag") {val f=f();val tag=f.initial();f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,target,tag);val n=f.backend.creates;check(f.fresh().initialPossession(target).contentEquals(tag)&&f.backend.creates==n);f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,target,ByteArray(32));blocked{f.fresh().initialPossession(target)};check(f.backend.creates==n)}
 test("existing R with missing key is blocked before any create") {val f=f();f.intent();f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,target,ByteArray(32));val n=f.backend.creates;blocked{f.provider.initialPossession(target)};check(f.backend.creates==n)}
 test("readback missing newly created marker is never success") {val f=f();f.backend.afterCreate={f.backend.values.remove(it)};blocked{f.intent()};check(f.backend.creates==1&&f.backend.values.isEmpty())}
 test("readback wrong generated metadata blocks without cleanup or reset") {val f=f();f.backend.afterCreate={f.backend.values[it]=FoundationSessionCandidateKeyProviderV1.StoredKey(handle(),meta(it,origin=2))};blocked{f.intent()};check(f.backend.creates==1&&f.backend.values.size==1);blocked{f.fresh().discover()};check(f.backend.creates==1)}
 test("existing R short TAG is not a new signature request") {val f=f();f.initial();val n=f.backend.creates;invalid{f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,target,ByteArray(31))};check(f.backend.creates==n)}
 test("R exact target mismatch cannot reuse its old tag") {val f=f();val tag=f.initial();val wrong=copy(target);wrong.put("keyId","ffffffff-ffff-4fff-8fff-ffffffffffff");f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,wrong,tag);val n=f.backend.creates;blocked{f.provider.initialPossession(target)};check(f.backend.creates==n)}
 test("authorized unfinished first window may bind current key without claiming historical equality") {val f=f();val old=f.initial();f.backend.values[candidate(target)]=FoundationSessionCandidateKeyProviderV1.StoredKey(handle(99),meta(candidate(target)));val n=f.backend.creates;val current=f.provider.initialPossession(target);check(!old.contentEquals(current)&&f.backend.creates==n);f.proof.deny=FoundationSessionCandidateKeyProviderV1.Stage.FIRST_BINDING;blocked{f.provider.initialPossession(target)}}
 test("wrong proof union cannot authorize nonfirst operation") {val f=f();f.proof.nonFirst=FoundationSessionCandidateKeyProviderV1.ProofDecision.NoBindingRecord;blocked{f.intent()};check(f.backend.creates==0)}
 for(field in listOf("formatVersion","candidateCanonicalVersion"))for(value in listOf("1.000000000000000000001","0.999999999999999999999"))test("original R evidence exact native decimal $field $value is rejected before clone") {val f=f();val tag=f.initial();val evidence=copy(target);evidence.put(field,java.math.BigDecimal(value));val n=f.backend.creates;invalid{FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,evidence,tag)};check(f.backend.creates==n)}
 test("R evidence malformed hash rejects before copying or store I/O") {val f=f();invalid{FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord("not-hex",target,ByteArray(32))};check(f.backend.iterated==0&&f.backend.creates==0)}
 test("R evidence 33-byte tag rejects before copying or store I/O") {val f=f();invalid{FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,target,ByteArray(33))};check(f.backend.iterated==0&&f.backend.creates==0)}
 test("R evidence exact integer decimal remains valid without fraction rounding") {val f=f();val tag=f.initial();val evidence=copy(target);evidence.put("formatVersion",java.math.BigDecimal("1.000000000000000000000"));f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,evidence,tag);check(f.provider.initialPossession(target).contentEquals(tag))}
 test("R evidence captures target and tag separately from caller mutable inputs") {val f=f();val original=f.initial();val tag=original.copyOf();val evidence=copy(target);f.proof.first=FoundationSessionCandidateKeyProviderV1.ProofDecision.ExistingBindingRecord(binding,evidence,tag);tag.fill(0);evidence.put("keyId","ffffffff-ffff-4fff-8fff-ffffffffffff");check(f.provider.initialPossession(target).contentEquals(original))}
 test("BOUND key loss never recreates under initial or final paths") {val f=f();val tag=f.bound();f.backend.values.remove(candidate(target));val n=f.backend.creates;blocked{f.provider.initialPossession(target)};blocked{f.provider.ensureFinal(target,tag,binding,final)};check(f.backend.creates==n)}
 test("same alias/metadata with changed key does not prove same key") {val f=f();val tag=f.finalized();f.backend.values[candidate(target)]=FoundationSessionCandidateKeyProviderV1.StoredKey(handle(99),meta(candidate(target)));val n=f.backend.creates;blocked{f.provider.verifyBoundPossession(target,tag)};blocked{f.provider.ensureFinal(target,tag,binding,final)};check(f.backend.creates==n)}
 test("foreign installation cannot replace an app-fixed enrollment") {val f=f();f.initial();val t=copy(target);t.put("installation","foreign-installation");val n=f.backend.creates;blocked{f.provider.ensureIntent("foreign-installation",plan)};blocked{f.provider.initialPossession(t)};check(f.backend.creates==n)}
 test("plan/R/final changes cannot fork an existing latch") {val f=f();val tag=f.finalized();val n=f.backend.creates;blocked{f.provider.ensureIntent(target.getString("installation"),"c".repeat(64))};blocked{f.provider.ensureBound(target,tag,"c".repeat(64))};blocked{f.provider.ensureFinal(target,tag,binding,"c".repeat(64))};check(f.backend.creates==n)}
 test("private initial mint stops once BOUND exists") {val f=f();f.bound();blocked{f.provider.initialPossession(target)}}
 test("FINAL cannot precede BOUND") {val f=f();val tag=f.initial();val n=f.backend.creates;blocked{f.provider.ensureFinal(target,tag,binding,final)};check(f.backend.creates==n)}
 for(stage in listOf(FoundationSessionCandidateKeyProviderV1.Stage.BOUND,FoundationSessionCandidateKeyProviderV1.Stage.FINAL,FoundationSessionCandidateKeyProviderV1.Stage.VERIFY_BOUND))test("native proof denial is enforced for $stage") {val f=f();val tag=if(stage==FoundationSessionCandidateKeyProviderV1.Stage.BOUND)f.initial()else f.bound();val n=f.backend.creates;f.proof.deny=stage;blocked{when(stage){FoundationSessionCandidateKeyProviderV1.Stage.BOUND->f.provider.ensureBound(target,tag,binding);FoundationSessionCandidateKeyProviderV1.Stage.FINAL->f.provider.ensureFinal(target,tag,binding,final);else->f.provider.verifyBoundPossession(target,tag)}};check(f.backend.creates==n)}
 test("proof copies cannot alter actual target or expected tag") {val f=f();val tag=f.initial();f.proof.observe={r->r.enrollmentTarget()?.put("appId","mutated");r.expectedTag32()?.fill(0)};f.provider.ensureBound(target,tag,binding);f.provider.ensureFinal(target,tag,binding,final);check(f.provider.verifyBoundPossession(target,tag)&&target.getString("appId")==app)}
 test("OS state is reread after proof before append") {val f=f();f.proof.observe={if(it.stage==FoundationSessionCandidateKeyProviderV1.Stage.INTENT)f.backend.add("$latchBase.unknown.__KOTLIN_OPEN__"c".repeat(64)}")};blocked{f.intent()};check(f.backend.creates==0)}
 val malformed=listOf("$candidateBase",candidateBase+"adjacent",candidateBase+".bad",latchBase+"adjacent","$latchBase.unknown.$plan","$latchBase.intent.bad","$latchBase.final.$final","$latchBase.bound.$binding")
 for((i,alias)in malformed.withIndex())test("unknown/malformed/orphan namespace $i is failclosed") {val f=f();f.backend.add(alias);blocked{f.provider.discover()};check(f.backend.creates==0)}
 for(phase in listOf("intent","bound","final"))test("duplicate $phase digests never choose latest or prune") {val f=f();f.finalized();f.backend.add("$latchBase.$phase.__KOTLIN_OPEN__"c".repeat(64)}");val before=f.backend.values.keys.toSet();blocked{f.provider.discover()};check(f.backend.values.keys.toSet()==before)}
 test("orphan candidate is not an empty installation") {val f=f();f.backend.add(candidate(target));blocked{f.provider.discover()};check(f.backend.creates==0)}
 test("second candidate immediately blocks streaming before third alias") {val f=f();f.backend.add(candidate(target));f.backend.add("$candidateBase.__KOTLIN_OPEN__"c".repeat(64)}");f.backend.add("unrelated-third");blocked{f.provider.discover()};check(f.backend.iterated==2)}
 val mods=listOf<(String)->FoundationSessionCandidateKeyProviderV1.KeyMetadata>({meta("wrong")},{meta(it,"HmacSHA512")},{meta(it,bits=128)},{meta(it,origin=2)},{meta(it,purposes=4)},{meta(it,digests=listOf("SHA-512"))},{meta(it,digests=listOf("SHA-256","SHA-256"))},{meta(it,auth=true)})
 for((i,change)in mods.withIndex())test("KeyInfo mismatch $i is rejected for protected aliases") {val f=f();val alias="$latchBase.intent.$plan";f.backend.add(alias,change(alias));blocked{f.provider.discover()};check(f.backend.creates==0)}
 test("actual handle algorithm must also match KeyInfo") {val f=f();val a="$latchBase.intent.$plan";f.backend.add(a,key=handle(1,"HmacSHA512"));blocked{f.provider.discover()}}
 test("bad new target rejects before protected state I/O") {val f=f();val bad=copy(target);bad.put("extra",true);invalid{f.provider.initialPossession(bad)};check(f.backend.creates==0&&f.backend.iterated==0&&f.backend.loaded==0)}
 test("short expected TAG never reaches protected store") {val f=f();invalid{f.provider.ensureBound(target,ByteArray(31),binding)};check(f.backend.iterated==0)}
 val credential=JSONObject(File(args[2]).readText()).getJSONArray("positives").getJSONObject(0).getJSONObject("input");credential.getJSONObject("identity").put("appId",app).put("installation",target.getString("installation"))
 test("credential mint needs FINAL, native current proof and unchanged enrollment possession every attempt") {val f=f();val tag=f.bound();blocked{f.provider.credentialCommitment(target,tag,credential)};f.provider.ensureFinal(target,tag,binding,final);val actual=f.provider.credentialCommitment(target,tag,credential);val expected=FoundationSessionCandidateCommitmentV3.commitment(credential,f.backend.values[candidate(target)]!!.handle);check(actual.contentEquals(expected));val calls=f.proof.calls.count{it==FoundationSessionCandidateKeyProviderV1.Stage.CREDENTIAL};f.proof.deny=FoundationSessionCandidateKeyProviderV1.Stage.CREDENTIAL;blocked{f.provider.credentialCommitment(target,tag,credential)};check(f.proof.calls.count{it==FoundationSessionCandidateKeyProviderV1.Stage.CREDENTIAL}==calls+1);f.proof.deny=null;f.backend.values[candidate(target)]=FoundationSessionCandidateKeyProviderV1.StoredKey(handle(99),meta(candidate(target)));blocked{f.provider.credentialCommitment(target,tag,credential)}}
 test("credential proof receives deep copies rather than mutable execution input") {val f=f();val tag=f.finalized();f.proof.observe={r->r.credentialTarget()?.getJSONObject("credentials")?.put("accessToken","mutated-copy");r.enrollmentTarget()?.put("keyId","mutated");r.expectedTag32()?.fill(0)};val actual=f.provider.credentialCommitment(target,tag,credential);val expected=FoundationSessionCandidateCommitmentV3.commitment(credential,f.backend.values[candidate(target)]!!.handle);check(actual.contentEquals(expected))}
 test("credential scope cannot escape actual binary installation") {val f=f();val tag=f.finalized();val wrong=copy(credential);wrong.getJSONObject("identity").put("installation","foreign");blocked{f.provider.credentialCommitment(target,tag,wrong)}}
 test("publication requires existing exact BOUND before action and never creates") {val f=f();var called=false;blocked{f.provider.withBoundCompositePublication(target,ByteArray(32),binding){called=true}};check(!called&&f.backend.creates==0)}
 test("publication has native readonly proof separated from synchronous action") {val f=f();val tag=f.bound();val n=f.backend.creates;val result=f.provider.withBoundCompositePublication(target,tag,binding){s->s.checkpoint();42};check(result==42&&f.backend.creates==n&&f.proof.calls.count{it==FoundationSessionCandidateKeyProviderV1.Stage.PUBLICATION}==3)}
 test("FINAL cannot authorize republishing a staged C") {val f=f();val tag=f.finalized();var called=false;blocked{f.provider.withBoundCompositePublication(target,tag,binding){called=true}};check(!called)}
 test("publication native proof denial executes no action") {val f=f();val tag=f.bound();f.proof.deny=FoundationSessionCandidateKeyProviderV1.Stage.PUBLICATION;var called=false;val n=f.backend.creates;blocked{f.provider.withBoundCompositePublication(target,tag,binding){called=true}};check(!called&&f.backend.creates==n)}
 test("checkpoint repeats native source proof within held OS scope") {val f=f();val tag=f.bound();var calls=0;f.proof.observe={if(it.stage==FoundationSessionCandidateKeyProviderV1.Stage.PUBLICATION){calls++;if(calls==2)f.proof.deny=it.stage}};blocked{f.provider.withBoundCompositePublication(target,tag,binding){it.checkpoint()}};check(calls==2)}
 test("escaped scope is invalid after return with zero later provider IO") {val f=f();val tag=f.bound();var escaped:FoundationSessionCandidateKeyProviderV1.ActionScope?=null;f.provider.withBoundCompositePublication(target,tag,binding){escaped=it};val n=f.backend.loaded;blocked{escaped!!.checkpoint()};check(f.backend.loaded==n)}
 test("scope invalidates on action exception and strips private error") {val f=f();val tag=f.bound();var escaped:FoundationSessionCandidateKeyProviderV1.ActionScope?=null;blocked{f.provider.withBoundCompositePublication(target,tag,binding){escaped=it;error("PRIVATE_MODEL_SENTINEL")}};blocked{escaped!!.checkpoint()};check(f.provider.discover().phase=="bound")}
 test("scope cannot execute on a second native thread") {val f=f();val tag=f.bound();val denied=java.util.concurrent.atomic.AtomicBoolean(false);f.provider.withBoundCompositePublication(target,tag,binding){lease->val worker=Thread{try{lease.checkpoint()}catch(_:FoundationSessionCandidateKeyProviderV1.Blocked){denied.set(true)}};worker.start();worker.join();check(denied.get())}}
 test("checkpoint detects samealias key replacement by actual HMAC not keyId") {val f=f();val tag=f.bound();val n=f.backend.creates;blocked{f.provider.withBoundCompositePublication(target,tag,binding){scope->f.backend.values[candidate(target)]=FoundationSessionCandidateKeyProviderV1.StoredKey(handle(99),meta(candidate(target)));scope.checkpoint()}};check(f.backend.creates==n)}
 test("wrong exact binding cannot enter publication") {val f=f();val tag=f.bound();var called=false;blocked{f.provider.withBoundCompositePublication(target,tag,"c".repeat(64)){called=true}};check(!called)}
 test("FINAL recovery requires actual exact FINAL state") {val f=f();val tag=f.bound();var called=false;blocked{f.provider.withFinalRecovery(target,tag,binding,final){called=true}};check(!called)}
 test("FINAL recovery action revalidates readonly native proof and possession") {val f=f();val tag=f.finalized();val n=f.backend.creates;val result=f.provider.withFinalRecovery(target,tag,binding,final){it.checkpoint();7};check(result==7&&f.backend.creates==n&&f.proof.calls.count{it==FoundationSessionCandidateKeyProviderV1.Stage.FINAL_RECOVERY}==3)}
 test("wrong FINAL hash cannot enter recovery action") {val f=f();val tag=f.finalized();var called=false;blocked{f.provider.withFinalRecovery(target,tag,binding,"d".repeat(64)){called=true}};check(!called)}
 test("FINAL recovery proof denial cannot enter cleanup") {val f=f();val tag=f.finalized();f.proof.deny=FoundationSessionCandidateKeyProviderV1.Stage.FINAL_RECOVERY;var called=false;blocked{f.provider.withFinalRecovery(target,tag,binding,final){called=true}};check(!called)}
 test("publication wrong proof decision is never a native grant") {val f=f();val tag=f.bound();f.proof.nonFirst=FoundationSessionCandidateKeyProviderV1.ProofDecision.NoBindingRecord;var called=false;blocked{f.provider.withBoundCompositePublication(target,tag,binding){called=true}};check(!called)}
 test("publication original precision fails before native lock or reads") {val f=f();val tag=f.bound();val bad=copy(target).put("formatVersion",java.math.BigDecimal("1.000000000000000000001"));val n=f.backend.loaded;invalid{f.provider.withBoundCompositePublication(bad,tag,binding){error("must not execute")}};check(f.backend.loaded==n)}
 print(JSONObject().put("passed",rows.length()).put("cases",rows).put("modelOnly",true).put("osKeyEnrollmentAccepted",false).put("appHash",appHash).put("scopeHash",scope(target)))
}
`.replaceAll("__KOTLIN_OPEN__", "$" + "{"),
  );
  const classpath = [jars[1], jars.at(-1), json, androidJar].join(":");
  const classes = path.join(work, "classes");
  const nativeFiles = files.map((f) => path.join(ROOT, f));
  run(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    classpath,
    "-d",
    classes,
    ...nativeFiles,
    source,
  ]);
  run(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    [jars[1], jars.at(-1), androidJar].join(":"),
    "-d",
    path.join(work, "sdk-classes"),
    ...nativeFiles,
  ]);
  command = [
    "-cp",
    [classes, classpath].join(":"),
    "org.foundation.session.KeyProviderRunnerKt",
  ];
  return command;
}
const possession = path.join(
  ROOT,
  "tests/native/mobile-host/test-cases/key-possession-v1.json",
);
const credential = path.join(
  ROOT,
  "tests/native/mobile-host/test-cases/candidate-commitment-v1.json",
);
test(
  "actual Android provider native model enforces namespace/KeyInfo/order/proof/recovery and SDK compiles",
  { skip: !enabled },
  () => {
    const args = prepare();
    const report = JSON.parse(
      run(java, [...args, path.join(work, "cases"), possession, credential]),
    );
    assert.equal(report.passed, 90);
    const source = JSON.parse(readFileSync(possession, "utf8")).positives[0]
      .input;
    const text = (value) => {
      const data = Buffer.from(value);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(data.length);
      return Buffer.concat([size, data]);
    };
    assert.equal(
      report.appHash,
      createHash("sha256").update(text(source.appId)).digest("hex"),
    );
    assert.equal(
      report.scopeHash,
      createHash("sha256")
        .update(Buffer.concat([text(source.appId), text(source.installation)]))
        .digest("hex"),
    );
    if (process.env.FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR) {
      const dir =
        process.env.FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR;
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, "model-report.json"),
        JSON.stringify(report, null, 2) + "\n",
      );
    }
    assert.equal(report.modelOnly, true);
    assert.equal(report.osKeyEnrollmentAccepted, false);
  },
);
test(
  "two native JVM processes contend on the same OS FileLock and exact INTENT is created once",
  { skip: !enabled },
  async () => {
    const args = prepare();
    const dir = path.join(work, "concurrent");
    mkdirSync(dir);
    const first = spawn(java, [...args, dir, possession, "hold"], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    const completed = new Promise((resolve, reject) => {
      first.on("error", reject);
      first.on("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(stderr)),
      );
    });
    await new Promise((resolve, reject) => {
      first.stdout.on("data", (data) => {
        stdout += data;
        if (stdout.includes("locked\n")) resolve();
      });
      first.stderr.on("data", (data) => (stderr += data));
      first.on("exit", () => {
        if (!stdout.includes("locked\n")) reject(new Error(stderr));
      });
    });
    const start = Date.now();
    const second = JSON.parse(run(java, [...args, dir, possession, "intent"]));
    assert.ok(Date.now() - start >= 400);
    assert.equal(second.phase, "intent");
    assert.equal(second.aliases, 1);
    await completed;
    assert.equal(JSON.parse(stdout.trim().split("\n").at(-1)).aliases, 1);
    if (process.env.FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR) {
      writeFileSync(
        path.join(
          process.env.FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR,
          "lock-report.json",
        ),
        JSON.stringify(
          {
            processes: 2,
            exclusiveOsFileLock: true,
            elapsedMs: Date.now() - start,
            aliases: second.aliases,
            phase: second.phase,
          },
          null,
          2,
        ) + "\n",
      );
    }
  },
);
