import {
  androidNativeSource,
  androidNativeCompileSources,
  androidNativeRelativeSource,
} from "../../../packages/tooling/tests/android-native-sources.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_PREPARED_COMMIT_TESTS === "1";
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
let work,
  classes,
  cp,
  seq = 0;
function jar(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, item.name);
    if (item.isFile() && name.endsWith(".jar")) return name;
    if (item.isDirectory()) {
      const value = jar(name);
      if (value) return value;
    }
  }
}
function execute(cmd, args, timeout = 120000) {
  const r = spawnSync(cmd, args, { encoding: "utf8", cwd: ROOT, timeout });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "foundation-prepared-commit-"));
  classes = path.join(work, "classes");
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
  cp = [jars[1], jars.at(-1), json].join(":");
  const runner = path.join(work, "PreparedRunner.kt");
  writeFileSync(
    runner,
    String.raw`package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardOpenOption
import java.nio.file.StandardCopyOption
import java.nio.channels.FileChannel
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.crypto.spec.GCMParameterSpec
fun main(args:Array<String>){
 val input=JSONObject(File(args[0]).readText());val root=File(input.getString("root")).apply{mkdirs()};val app=input.optString("appId","com.boilerplate");val installation=input.optString("installation","installation-a");val names=listOf("network","debug","commit");val anchorsFile=File(root,"protected.json");val outerFile=File(root,"outer.prepare");val expectedFile=File(root,"expected.json");val result=JSONObject();var syncs=0;var advances=0;var payloadValidations=0;var authorityChecks=0
 fun sync(dir:File){syncs++;FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun atomic(file:File,bytes:ByteArray){val temp=File(file.parentFile,"provider.part");FileOutputStream(temp).use{it.write(bytes);it.fd.sync()};Files.move(temp.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);sync(file.parentFile)}
 fun anchors()=if(anchorsFile.exists())JSONObject(anchorsFile.readText())else JSONObject()
 fun fromJson(v:JSONObject)=FoundationCommitFloor(v.getLong("version"),v.getString("digest"))
 fun json(f:FoundationCommitFloor?):Any=f?.let{JSONObject().put("version",it.version).put("digest",it.digest)}?:JSONObject.NULL
 fun same(a:Any,b:Any)=JSONObject(JSONObject().put("v",a).toString()).similar(JSONObject(JSONObject().put("v",b).toString()))
 fun crypt(raw:ByteArray,encrypt:Boolean,purpose:String):ByteArray {val c=Cipher.getInstance("AES/GCM/NoPadding");val key=SecretKeySpec(ByteArray(32){9},"AES");if(encrypt)c.init(Cipher.ENCRYPT_MODE,key)else{check(raw.size>=28);c.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,raw.copyOfRange(0,12)))};c.updateAAD((app+"\u0000"+installation+"\u0000"+purpose).toByteArray());return if(encrypt)c.iv+c.doFinal(raw)else c.doFinal(raw.copyOfRange(12,raw.size))}
 val provider=object:FoundationCommitAnchors{
  override fun current(name:String):FoundationCommitFloor?=anchors().optJSONObject(name)?.let{fromJson(it)}
  override fun advance(name:String,target:FoundationCommitFloor){advances++;val a=anchors();check(target.version==(a.optJSONObject(name)?.getLong("version")?:0)+1);a.put(name,json(target));atomic(anchorsFile,a.toString().toByteArray())}
  override fun prune(name:String){}
 }
 var cut=input.optString("cut")
 val wal=FoundationRecoverableCommit(root,"state.enc","session",app,installation,1048576,names,provider,{crypt(it,true,"inner")},{crypt(it,false,"inner")},::sync,{bytes,floors->payloadValidations++;FoundationMetadataCommitPolicy.session(JSONObject(crypt(bytes,false,"candidate").toString(Charsets.UTF_8)),floors)},{Files.isSymbolicLink(it.toPath())},{a,b->Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);Unit},{},{point->
  if(input.optBoolean("corruptReadback")&&point=="prepared"){val f=File(root,"commit.prepare");val b=f.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
  if(point==cut){cut="";throw IllegalStateException("cut:"+point)}
 })
 fun payload(changed:Boolean)=JSONObject().put("networkRetirements",JSONArray(if(changed)listOf("a".repeat(64))else emptyList<String>())).put("debugRegistry",if(changed)JSONObject().put("schemaVersion",2).put("records",JSONArray()).put("handoffEscrow",JSONObject.NULL)else JSONObject.NULL).put("public",JSONObject().put("generation",7).put("revision",if(changed)2 else 1)).put("credentials","synthetic-host-model-only")
 fun expected()=JSONObject(expectedFile.readText())
 // Test-native outer authority: real AES-GCM/readback and exact full source /
 // plan comparison. It is not the future complete composite migration provider.
 fun validateOuter(plan:JSONObject){
  authorityChecks++;check(outerFile.isFile){"Prepared authority missing"};val raw=outerFile.readBytes();check(raw.size<=4194304)
  val outer=JSONObject(crypt(raw,false,"outer").toString(Charsets.UTF_8));check(outer.keys().asSequence().toSet()==setOf("purpose","appId","installation","sourceCipherHash","sourceFloors","inner"));check(outer.getString("purpose")=="prepared-test-native-outer"&&outer.getString("appId")==app&&outer.getString("installation")==installation)
  check(outer.getJSONObject("inner").similar(plan)){"Prepared authority plan mismatch"};check(outer.getString("sourceCipherHash")==plan.getString("beforeCipherHash")){"Prepared source hash"}
  val source=outer.getJSONObject("sourceFloors");check(source.keys().asSequence().toSet()==names.toSet());val rows=plan.getJSONArray("floors");check(rows.length()==names.size)
  var beforeSeen=false
  for(i in names.indices){val row=rows.getJSONObject(i);check(row.getString("name")==names[i]);val before=row.get("before");val after=row.get("after");check(same(source.get(names[i]),before)){"Prepared full source floor"};val observed=json(provider.current(names[i]));val atBefore=same(observed,before);val atAfter=same(observed,after);check(atBefore||atAfter){"Prepared full observed floor"};if(!same(before,after)){if(atBefore)beforeSeen=true else check(!beforeSeen){"Prepared full source prefix"}}}
 }
 RandomAccessFile(File(root,"state.lock"),"rw").use{lock->lock.channel.lock().use{
  try{
   when(input.getString("action")){
    "init"->{wal.commit(crypt(payload(false).toString().toByteArray(),true,"candidate"),null,mapOf("network" to null,"debug" to null));val source=anchors();val targetPayload=payload(true);val candidate=crypt(targetPayload.toString().toByteArray(),true,"candidate");val h=FoundationRecoverableCommit.hash(candidate);val network=FoundationNetworkFenceGuard.retirementDigest(listOf("a".repeat(64)));val debug=FoundationDebugIdentityRegistry.digest(targetPayload.get("debugRegistry"));val after=mapOf("network" to FoundationCommitFloor(1,network),"debug" to FoundationCommitFloor(1,debug),"commit" to FoundationCommitFloor(provider.current("commit")!!.version+1,h));val rows=JSONArray(names.map{n->JSONObject().put("name",n).put("before",json(provider.current(n))).put("after",json(after[n]))});val plan=JSONObject().put("formatVersion",1).put("transactionId","12345678-1234-1234-1234-123456789abc").put("domain","session").put("appId",app).put("installation",installation).put("beforeCipherHash",wal.activeHash()).put("candidateHash",h).put("candidateCipher",java.util.Base64.getEncoder().encodeToString(candidate)).put("floors",rows);atomic(expectedFile,plan.toString().toByteArray());val fullSource=JSONObject();names.forEach{fullSource.put(it,source.opt(it)?:JSONObject.NULL)};val outer=JSONObject().put("purpose","prepared-test-native-outer").put("appId",app).put("installation",installation).put("sourceCipherHash",wal.activeHash()).put("sourceFloors",fullSource).put("inner",plan);atomic(outerFile,crypt(outer.toString().toByteArray(),true,"outer"));result.put("candidateHash",h)}
    "prepared"->{val plan=expected();input.optJSONObject("patch")?.let{p->p.keys().forEach{plan.put(it,p.get(it))}};val status=wal.commitPrepared(plan,::validateOuter);result.put("status",status.name)}
    "ordinary"->{val plan=expected();val rows=plan.getJSONArray("floors");val after=names.dropLast(1).associateWith{n->(0 until rows.length()).map{rows.getJSONObject(it)}.first{it.getString("name")==n}.let{if(it.isNull("after"))null else fromJson(it.getJSONObject("after"))}};wal.commit(java.util.Base64.getDecoder().decode(plan.getString("candidateCipher")),plan.getString("beforeCipherHash"),after)}
    "recover"->wal.recover()
    "deleteInner"->File(root,"commit.prepare").delete()
    "deleteOuter"->outerFile.delete()
    "corruptOuter"->{val b=outerFile.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();outerFile.writeBytes(b)}
    "setFloor"->{val a=anchors();val name=input.getString("name");if(input.isNull("floor"))a.remove(name)else a.put(name,input.get("floor"));atomic(anchorsFile,a.toString().toByteArray())}
    "writeActiveCandidate"->File(root,"state.enc").writeBytes(java.util.Base64.getDecoder().decode(expected().getString("candidateCipher")))
    "writeThirdActive"->File(root,"state.enc").writeBytes("third-unrelated-cipher".toByteArray())
    "tamperAuthenticatedSource"->{val outer=JSONObject(crypt(outerFile.readBytes(),false,"outer").toString(Charsets.UTF_8));outer.getJSONObject("sourceFloors").put("network",JSONObject().put("version",5).put("digest","f".repeat(64)));atomic(outerFile,crypt(outer.toString().toByteArray(),true,"outer"))}
    "describe"->{result.put("plan",expected());if(File(root,"commit.prepare").exists())result.put("inner",JSONObject(crypt(File(root,"commit.prepare").readBytes(),false,"inner").toString(Charsets.UTF_8)))}
    else->error("action")
   };result.put("ok",true)
  }catch(e:Exception){result.put("error",e.message?:e.javaClass.simpleName)}
  result.put("advances",advances).put("syncs",syncs).put("payloadValidations",payloadValidations).put("authorityChecks",authorityChecks).put("activeHash",wal.activeHash()?:JSONObject.NULL).put("floors",anchors()).put("innerExists",File(root,"commit.prepare").exists())
 }}
 print(result.toString())
}`,
  );
  const native = path.join(
    ROOT,
    "apps/mobile/android/app/src/main/java/com/boilerplate",
  );
  execute(java, [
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
      "FoundationNetworkFenceGuard.kt",
      "FoundationDebugIdentityRegistry.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
    runner,
  ]);
}
function call(input) {
  prepare();
  const file = path.join(work, `input-${++seq}.json`);
  writeFileSync(file, JSON.stringify(input));
  return JSON.parse(
    execute(java, [
      "-cp",
      `${classes}:${cp}`,
      "org.foundation.session.PreparedRunnerKt",
      file,
    ]),
  );
}
function fixture() {
  prepare();
  const root = mkdtempSync(path.join(work, "fs-"));
  const first = call({ root, action: "init" });
  assert.equal(first.ok, true, JSON.stringify(first));
  return { root, first, plan: call({ root, action: "describe" }).plan };
}
function snapshot(root) {
  return Object.fromEntries(
    readdirSync(root)
      .sort()
      .map((n) => [n, readFileSync(path.join(root, n)).toString("base64")]),
  );
}
function unchanged(f, input) {
  const before = snapshot(f.root);
  const r = call({ root: f.root, action: "prepared", ...input });
  assert.ok(r.error, JSON.stringify(r));
  assert.equal(r.advances, 0);
  assert.equal(r.syncs, 0);
  assert.deepEqual(snapshot(f.root), before);
  return r;
}
function t(name, fn) {
  test(name, { skip: !enabled }, fn);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

t(
  "preallocated exact plan commits; authenticated no-inner replay is zero-write ALREADY_COMMITTED",
  () => {
    const f = fixture();
    const committed = call({ root: f.root, action: "prepared" });
    assert.equal(committed.status, "COMMITTED", JSON.stringify(committed));
    assert.equal(committed.activeHash, f.plan.candidateHash);
    assert.equal(committed.advances, 3);
    const before = snapshot(f.root);
    const replay = call({ root: f.root, action: "prepared" });
    assert.equal(replay.status, "ALREADY_COMMITTED");
    assert.equal(replay.authorityChecks, 1);
    assert.equal(replay.advances, 0);
    assert.equal(replay.syncs, 0);
    assert.deepEqual(snapshot(f.root), before);
  },
);
for (const cut of [
  "prepared",
  "floor:network",
  "floor:debug",
  "floor:commit",
  "candidate",
  "verified",
  "journal-removed",
])
  t(
    `same authenticated inner plan resumes after ${cut} without a second floor`,
    () => {
      const f = fixture();
      const interrupted = call({ root: f.root, action: "prepared", cut });
      assert.equal(interrupted.error, `cut:${cut}`);
      const restored = call({ root: f.root, action: "prepared" });
      assert.equal(
        restored.status,
        cut === "journal-removed" ? "ALREADY_COMMITTED" : "RECOVERED",
        JSON.stringify(restored),
      );
      assert.equal(restored.activeHash, f.plan.candidateHash);
      assert.deepEqual(
        restored.floors,
        Object.fromEntries(
          f.plan.floors
            .map((r) => [r.name, r.after])
            .filter(([, v]) => v !== null),
        ),
      );
      assert.equal(restored.innerExists, false);
    },
  );
for (const cut of ["prepared", "floor:network", "floor:debug", "floor:commit"])
  t(
    `durable outer recreates missing inner at legal prefix after ${cut}`,
    () => {
      const f = fixture();
      assert.equal(
        call({ root: f.root, action: "prepared", cut }).error,
        `cut:${cut}`,
      );
      call({ root: f.root, action: "deleteInner" });
      const restored = call({
        root: f.root,
        action: "prepared",
        cut: "prepared",
      });
      assert.equal(restored.error, "cut:prepared");
      const inner = call({ root: f.root, action: "describe" }).inner;
      assert.deepEqual(inner, f.plan);
      const completed = call({ root: f.root, action: "prepared" });
      assert.equal(completed.status, "RECOVERED");
      assert.equal(completed.activeHash, f.plan.candidateHash);
    },
  );
for (const cut of ["prepared", "floor:network"])
  t(
    `foreign ordinary WAL at ${cut} is neither recovered nor garbage-collected`,
    () => {
      const f = fixture();
      assert.equal(
        call({ root: f.root, action: "ordinary", cut }).error,
        `cut:${cut}`,
      );
      const r = unchanged(f);
      assert.match(r.error, /foreign ordinary WAL/);
      assert.equal(r.authorityChecks, 0);
      assert.equal(r.payloadValidations, 0);
    },
  );
t(
  "completed Android digest floors do not prove a different transaction without outer authority",
  () => {
    const f = fixture();
    assert.equal(
      call({ root: f.root, action: "prepared" }).status,
      "COMMITTED",
    );
    const r = unchanged(f, {
      patch: { transactionId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
    });
    assert.match(r.error, /authority plan mismatch/);
    call({ root: f.root, action: "deleteOuter" });
    assert.match(unchanged(f).error, /authority missing/);
  },
);
for (const action of [
  "deleteOuter",
  "corruptOuter",
  "tamperAuthenticatedSource",
])
  t(
    `${action} cannot authorize prepared commit and does not mutate ordinary state`,
    () => {
      const f = fixture();
      call({ root: f.root, action });
      const r = unchanged(f);
      assert.equal(r.payloadValidations, 0);
    },
  );
t(
  "candidate ahead of floors, third active cipher, unknown and non-prefix floors remain blocked",
  () => {
    for (const scenario of ["candidate", "third", "unknown", "nonprefix"]) {
      const f = fixture();
      if (scenario === "candidate")
        call({ root: f.root, action: "writeActiveCandidate" });
      if (scenario === "third")
        call({ root: f.root, action: "writeThirdActive" });
      if (scenario === "unknown")
        call({
          root: f.root,
          action: "setFloor",
          name: "network",
          floor: { version: 99, digest: "f".repeat(64) },
        });
      if (scenario === "nonprefix")
        call({
          root: f.root,
          action: "setFloor",
          name: "debug",
          floor: f.plan.floors[1].after,
        });
      unchanged(f);
    }
  },
);
t(
  "wrong source, scope, candidate, transaction or fixed-floor plan rejects before writes",
  () => {
    const mutations = [
      { beforeCipherHash: "e".repeat(64) },
      { appId: "foreign" },
      { installation: "foreign" },
      { candidateHash: "b".repeat(64) },
      { candidateCipher: "AA==" },
      { transactionId: "not-a-uuid" },
      { unexpected: true },
      { formatVersion: true },
    ];
    for (const patch of mutations) unchanged(fixture(), { patch });
    const f = fixture();
    unchanged(f, { patch: { floors: [...f.plan.floors].reverse() } });
    const changed = structuredClone(f.plan.floors);
    changed[0].after.digest = "c".repeat(64);
    unchanged(f, { patch: { floors: changed } });
  },
);
t(
  "prepared disk readback corruption is detected before protected floor publication",
  () => {
    const f = fixture(),
      active = readFileSync(path.join(f.root, "state.enc")),
      anchors = readFileSync(path.join(f.root, "protected.json"));
    const r = call({ root: f.root, action: "prepared", corruptReadback: true });
    assert.match(r.error, /durable prepare changed/);
    assert.equal(r.advances, 0);
    assert.deepEqual(readFileSync(path.join(f.root, "state.enc")), active);
    assert.deepEqual(
      readFileSync(path.join(f.root, "protected.json")),
      anchors,
    );
    assert.equal(existsSync(path.join(f.root, "commit.prepare")), true);
    unchanged(f);
  },
);
