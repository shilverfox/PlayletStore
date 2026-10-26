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
  existsSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_METADATA_COMMIT_TESTS === "1";
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
let work,
  classes,
  cp,
  seq = 0;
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
function execute(command, args, timeout = 60000) {
  const r = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", timeout });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "foundation-recoverable-"));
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
  const runner = path.join(work, "Runner.kt");
  writeFileSync(
    runner,
    String.raw`package org.foundation.session
import org.foundation.http.*
import org.foundation.storage.*
import org.foundation.image.FoundationImageMetadataPolicy
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.nio.file.StandardOpenOption
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.crypto.spec.GCMParameterSpec
fun main(args:Array<String>){
 val input=JSONObject(File(args[0]).readText());val root=File(input.getString("root"));root.mkdirs();val result=JSONObject();val domain=input.optString("domain","session");val installation=input.optString("installation","installation-a");val app=input.optString("appId","com.boilerplate");val name=if(domain=="session")"state.enc" else "index.json";val names=if(domain=="session")listOf("network","debug","commit")else listOf("image","commit");val secure=File(root,"protected").apply{mkdirs()};val anchorFile=File(secure,"anchors.json")
 fun sync(dir:File){FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun atomic(file:File,bytes:ByteArray){val temp=File(file.parentFile,file.name+".part");FileOutputStream(temp).use{it.write(bytes);it.fd.sync()};Files.move(temp.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);sync(file.parentFile)}
 fun anchors()=if(anchorFile.exists())JSONObject(anchorFile.readText())else JSONObject()
 fun floor(v:JSONObject)=FoundationCommitFloor(v.getLong("version"),v.getString("digest"))
 fun crypto(raw:ByteArray,encrypt:Boolean,purpose:String):ByteArray {val c=Cipher.getInstance("AES/GCM/NoPadding");val key=SecretKeySpec(ByteArray(32){7},"AES");if(encrypt)c.init(Cipher.ENCRYPT_MODE,key)else{check(raw.size>=29&&raw[0].toInt()==1);c.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,raw.copyOfRange(1,13)))};c.updateAAD((app+"\u0000"+installation+"\u0000"+domain+"\u0000"+purpose).toByteArray());return if(encrypt)byteArrayOf(1)+c.iv+c.doFinal(raw)else c.doFinal(raw.copyOfRange(13,raw.size))}
 val provider=object:FoundationCommitAnchors {
  override fun current(name:String):FoundationCommitFloor?=anchors().optJSONObject(name)?.let{floor(it)}
  override fun advance(name:String,target:FoundationCommitFloor){val a=anchors();val previous=a.optJSONObject(name)?.getLong("version")?:0;check(target.version==previous+1);a.put(name,JSONObject().put("version",target.version).put("digest",target.digest));atomic(anchorFile,a.toString().toByteArray())}
  override fun prune(name:String){}
 }
 var syncCount=0
 val commit=FoundationRecoverableCommit(root,name,domain,app,installation,if(domain=="session")1048576 else 262144,names,provider,{crypto(it,true,"prepare")},{crypto(it,false,"prepare")},{syncCount++;sync(it)},{bytes,floors->
  val payload=JSONObject(crypto(bytes,false,"candidate").toString(Charsets.UTF_8));if(domain=="session")FoundationMetadataCommitPolicy.session(payload,floors)else{val f=floors["image"]!!;check(f.digest==FoundationRecoverableCommit.hash(("image-v2:"+f.version).toByteArray()));FoundationImageMetadataPolicy.image(payload,f.version){r->val id=r.getJSONObject("identity");check(id.getString("installation")==installation&&id.getString("appId")==app);FoundationDebugIdentityRegistry.key(id)}}
 },{Files.isSymbolicLink(it.toPath())},{from,to->Files.move(from.toPath(),to.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);Unit},{}, {point->
  if(input.optBoolean("corruptPrepared")&&point=="prepared"){val f=File(root,"commit.prepare");val b=f.readBytes();b[b.size-1]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
  if(input.optString("pauseAt")==point){File(root,"paused").writeText(point);val release=File(root,"release");val deadline=System.currentTimeMillis()+10000;while(!release.exists()){check(System.currentTimeMillis()<deadline);Thread.sleep(5)}}
  if(input.optString("cut")==point)throw IllegalStateException("cut:"+point)
 })
 val lock=File(root,"state.lock");java.io.RandomAccessFile(lock,"rw").use{f->f.channel.lock().use{
  try {
   when(input.optString("action","commit")){
    "recover"->commit.recover()
    "describe"->{val j=JSONObject(crypto(File(root,"commit.prepare").readBytes(),false,"prepare").toString(Charsets.UTF_8));result.put("journal",j)}
    "patch"->{val j=JSONObject(crypto(File(root,"commit.prepare").readBytes(),false,"prepare").toString(Charsets.UTF_8));val patch=input.getJSONObject("patch");patch.keys().forEach{key->j.put(key,patch.get(key))};atomic(File(root,"commit.prepare"),crypto(j.toString().toByteArray(),true,"prepare"))}
    "setFloor"->{val a=anchors();val n=input.getString("name");if(input.isNull("floor"))a.remove(n)else a.put(n,input.getJSONObject("floor"));atomic(anchorFile,a.toString().toByteArray())}
    "commit"->{commit.recover();val before=if(input.has("expectedBefore")){if(input.isNull("expectedBefore"))null else input.getString("expectedBefore")}else commit.activeHash();val payload=input.getJSONObject("payload");val target=mutableMapOf<String,FoundationCommitFloor?>()
     if(domain=="session"){
      val rows=payload.getJSONArray("networkRetirements");val digest=FoundationNetworkFenceGuard.retirementDigest((0 until rows.length()).map{rows.getString(it)});val old=provider.current("network");target["network"]=if(old?.digest==digest||old==null&&rows.length()==0)old else FoundationCommitFloor((old?.version?:0)+1,digest)
      val registry=payload.get("debugRegistry");val oldDebug=provider.current("debug");target["debug"]=if(registry==JSONObject.NULL){check(oldDebug==null);null}else{val d=FoundationDebugIdentityRegistry.digest(registry);if(d==oldDebug?.digest)oldDebug else FoundationCommitFloor((oldDebug?.version?:0)+1,d)}
     }else{val n=(provider.current("image")?.version?:0)+1;payload.put("revision",n);target["image"]=FoundationCommitFloor(n,FoundationRecoverableCommit.hash(("image-v2:"+n).toByteArray()))}
     commit.commit(crypto(payload.toString().toByteArray(),true,"candidate"),before,target)
    }
    else->error("action")
   };result.put("ok",true)
  }catch(e:Exception){result.put("error",e.message?:e.javaClass.simpleName)}
  result.put("syncCount",syncCount).put("floors",anchors()).put("activeHash",commit.activeHash()?:JSONObject.NULL).put("journalExists",File(root,"commit.prepare").exists())
  if(File(root,name).exists())try{result.put("value",JSONObject(crypto(File(root,name).readBytes(),false,"candidate").toString(Charsets.UTF_8)))}catch(_:Exception){}
 }}
 print(result.toString())
}`,
  );
  const native = path.join(
    ROOT,
    "apps/mobile/android/app/src/main/java/com/boilerplate",
  );
  execute(
    java,
    [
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
      ].flatMap((p) => androidNativeCompileSources(native, p)),
      runner,
    ],
    120000,
  );
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
const payload = (revision = 1) => ({
  networkRetirements: [],
  debugRegistry: null,
  public: { generation: 7, revision },
  credentials: "synthetic-model-only",
});
const changed = () => ({
  ...payload(2),
  networkRetirements: ["a".repeat(64)],
  debugRegistry: { schemaVersion: 2, records: [], handoffEscrow: null },
});
const image = () => ({
  formatVersion: 2,
  revision: 1,
  selection: null,
  records: [],
});
function inputFile(input) {
  prepare();
  const p = path.join(work, `input-${++seq}.json`);
  writeFileSync(p, JSON.stringify(input));
  return p;
}
function call(input) {
  return JSON.parse(
    execute(java, [
      "-cp",
      `${classes}:${cp}`,
      "org.foundation.session.RunnerKt",
      inputFile(input),
    ]),
  );
}
function fixture(domain = "session") {
  prepare();
  const root = mkdtempSync(path.join(work, `${domain}-`));
  const base = { root, domain };
  const first = call({
    ...base,
    payload: domain === "session" ? payload() : image(),
  });
  assert.equal(first.ok, true, JSON.stringify(first));
  return {
    base,
    first,
    active: path.join(root, domain === "session" ? "state.enc" : "index.json"),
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
    "verified",
    "journal-removed",
  ]) {
    t(
      `${domain}: actual production commit/FS resumes exact candidate after ${cut}`,
      () => {
        const f = fixture(domain),
          before = readFileSync(f.active);
        const r = call({
          ...f.base,
          payload: domain === "session" ? changed() : image(),
          cut,
        });
        assert.equal(r.error, `cut:${cut}`);
        const candidate = r.journalExists
          ? call({ ...f.base, action: "describe" }).journal.candidateHash
          : r.activeHash;
        const restored = call({ ...f.base, action: "recover" });
        assert.equal(restored.ok, true, JSON.stringify(restored));
        assert.equal(restored.activeHash, candidate);
        assert.equal(restored.journalExists, false);
        assert.notDeepEqual(readFileSync(f.active), before);
        assert.equal(
          call({ ...f.base, action: "recover" }).activeHash,
          candidate,
        );
      },
    );
  }
t(
  "unknown floor, non-prefix mixed floors, active third cipher, and candidate ahead of floors remain blocked",
  () => {
    for (const mode of ["unknown", "nonprefix", "third", "ahead"]) {
      const f = fixture();
      call({ ...f.base, payload: changed(), cut: "prepared" });
      const j = call({ ...f.base, action: "describe" }).journal;
      if (mode === "unknown")
        call({
          ...f.base,
          action: "setFloor",
          name: "network",
          floor: { version: 99, digest: "b".repeat(64) },
        });
      if (mode === "nonprefix")
        call({
          ...f.base,
          action: "setFloor",
          name: "debug",
          floor: j.floors.find((v) => v.name === "debug").after,
        });
      if (mode === "third")
        writeFileSync(f.active, Buffer.from("unrelated-cipher"));
      if (mode === "ahead")
        writeFileSync(f.active, Buffer.from(j.candidateCipher, "base64"));
      const before = readFileSync(f.active),
        anchors = readFileSync(
          path.join(f.base.root, "protected/anchors.json"),
        );
      const r = call({ ...f.base, action: "recover" });
      assert.ok(r.error, mode);
      assert.equal(r.journalExists, true);
      assert.deepEqual(readFileSync(f.active), before);
      assert.deepEqual(
        readFileSync(path.join(f.base.root, "protected/anchors.json")),
        anchors,
      );
    }
  },
);
t(
  "authentication corruption, missing journal with advanced floor, foreign install, and replayed valid old WAL do not repair/reset",
  () => {
    for (const mode of ["auth", "missing", "foreign", "replay"]) {
      const f = fixture();
      const old = readFileSync(f.active);
      call({ ...f.base, payload: changed(), cut: "floor:network" });
      const journal = path.join(f.base.root, "commit.prepare"),
        saved = readFileSync(journal);
      if (mode === "auth") {
        const bad = Buffer.from(saved);
        bad[bad.length - 1] ^= 1;
        writeFileSync(journal, bad);
      }
      if (mode === "missing") rmSync(journal);
      if (mode === "replay") {
        assert.equal(call({ ...f.base, action: "recover" }).ok, true);
        assert.equal(
          call({
            ...f.base,
            payload: { ...changed(), public: { generation: 8, revision: 3 } },
          }).ok,
          true,
        );
        writeFileSync(journal, saved);
        writeFileSync(f.active, old);
      }
      const r = call({
        ...f.base,
        action: "recover",
        ...(mode === "foreign" ? { installation: "installation-b" } : {}),
      });
      assert.ok(r.error, mode);
      assert.equal(existsSync(journal), mode !== "missing");
    }
  },
);
t(
  "authenticated but invalid schema/scope/before/candidate/floor binding journal is rejected without anchor mutation",
  () => {
    for (const patch of [
      { extra: true },
      { formatVersion: true },
      { domain: "image" },
      { appId: "foreign" },
      { installation: "foreign" },
      { beforeCipherHash: "f".repeat(64) },
      { candidateHash: "f".repeat(64) },
      { candidateCipher: "AA==" },
      { transactionId: "invalid" },
    ]) {
      const f = fixture();
      call({ ...f.base, payload: changed(), cut: "prepared" });
      call({ ...f.base, action: "patch", patch });
      const before = readFileSync(
        path.join(f.base.root, "protected/anchors.json"),
      );
      assert.ok(
        call({ ...f.base, action: "recover" }).error,
        JSON.stringify(patch),
      );
      assert.deepEqual(
        readFileSync(path.join(f.base.root, "protected/anchors.json")),
        before,
      );
    }
  },
);
t(
  "normal full-cipher writes advance commit anchor while metadata/public generation stay unchanged and reject old state",
  () => {
    const f = fixture();
    const old = readFileSync(f.active);
    const second = call({ ...f.base, payload: payload(2) });
    assert.equal(second.ok, true);
    assert.equal(second.floors.network, undefined);
    assert.equal(second.floors.debug, undefined);
    assert.equal(
      second.floors.commit.version,
      f.first.floors.commit.version + 1,
    );
    assert.equal(second.value.public.generation, 7);
    writeFileSync(f.active, old);
    assert.match(
      call({ ...f.base, action: "recover" }).error,
      /anchor mismatch/,
    );
  },
);
t(
  "stale caller, oversized candidate, invalid production metadata, unknown journal fields never advance anchors",
  () => {
    for (const input of [
      { expectedBefore: "e".repeat(64), payload: payload(2) },
      { payload: { ...payload(), padding: "x".repeat(1048576) } },
      {
        payload: {
          ...payload(),
          debugRegistry: {
            schemaVersion: 2,
            records: [{}],
            handoffEscrow: null,
          },
        },
      },
    ]) {
      const f = fixture(),
        before = readFileSync(path.join(f.base.root, "protected/anchors.json")),
        active = readFileSync(f.active);
      assert.ok(call({ ...f.base, ...input }).error);
      assert.deepEqual(
        readFileSync(path.join(f.base.root, "protected/anchors.json")),
        before,
      );
      assert.deepEqual(readFileSync(f.active), active);
      assert.equal(existsSync(path.join(f.base.root, "commit.prepare")), false);
    }
  },
);
t(
  "a second real JVM process waits for OS lock then recovers the first process durable candidate",
  async () => {
    const f = fixture(),
      file = inputFile({ ...f.base, payload: changed(), pauseAt: "prepared" });
    const child = spawn(
      java,
      ["-cp", `${classes}:${cp}`, "org.foundation.session.RunnerKt", file],
      { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    const finished = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(Error(`exit ${code}`)),
      );
    });
    const deadline = Date.now() + 10000;
    while (!existsSync(path.join(f.base.root, "paused"))) {
      assert.ok(Date.now() < deadline);
      await new Promise((r) => setTimeout(r, 10));
    }
    const nextInput = inputFile({ ...f.base, action: "recover" });
    const next = spawn(
      java,
      ["-cp", `${classes}:${cp}`, "org.foundation.session.RunnerKt", nextInput],
      { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
    );
    let recovered = "";
    next.stdout.on("data", (d) => (recovered += d));
    const nextDone = new Promise((resolve, reject) => {
      next.once("error", reject);
      next.once("exit", (code) =>
        code === 0 ? resolve() : reject(Error(`exit ${code}`)),
      );
    });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(recovered, "");
    child.kill("SIGKILL");
    await finished.catch(() => {});
    await nextDone;
    const r = JSON.parse(recovered);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.journalExists, false);
    assert.equal(r.value.public.revision, 2);
    assert.equal(output, "");
  },
);

t(
  "durable prepare readback corruption fails before any protected floor advances",
  () => {
    const f = fixture(),
      before = readFileSync(path.join(f.base.root, "protected/anchors.json")),
      active = readFileSync(f.active);
    const r = call({ ...f.base, payload: changed(), corruptPrepared: true });
    assert.match(r.error, /durable prepare changed/);
    assert.equal(r.journalExists, true);
    assert.deepEqual(
      readFileSync(path.join(f.base.root, "protected/anchors.json")),
      before,
    );
    assert.deepEqual(readFileSync(f.active), active);
    assert.ok(call({ ...f.base, action: "recover" }).error);
  },
);

t(
  "stable recover/read performs no directory fsync; actual owned temporary GC does",
  () => {
    const f = fixture();
    const stable = call({ ...f.base, action: "recover" });
    assert.equal(stable.ok, true);
    assert.equal(stable.syncCount, 0);
    writeFileSync(
      path.join(
        f.base.root,
        ".foundation-commit-12345678-1234-1234-1234-123456789abc.part",
      ),
      "orphan-encrypted-part",
    );
    const gc = call({ ...f.base, action: "recover" });
    assert.equal(gc.ok, true);
    assert.equal(gc.syncCount, 1);
    assert.equal(
      existsSync(
        path.join(
          f.base.root,
          ".foundation-commit-12345678-1234-1234-1234-123456789abc.part",
        ),
      ),
      false,
    );
    assert.equal(call({ ...f.base, action: "recover" }).syncCount, 0);
  },
);
