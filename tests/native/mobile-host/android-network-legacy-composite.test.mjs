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
import { spawnSync, spawn } from "node:child_process";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_NETWORK_COMPOSITE_TESTS === "1";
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
  work = mkdtempSync(path.join(tmpdir(), "foundation-network-composite-"));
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
  const runner = path.join(work, "CompositeRunner.kt");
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
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.channels.FileChannel
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.crypto.spec.GCMParameterSpec
fun main(args:Array<String>){
 val input=JSONObject(File(args[0]).readText());val root=File(input.getString("root")).apply{mkdirs()};val app="synthetic.composite.test";val install="installation-a";val dir=File(root,"network-legacy-v3");val names=listOf("network","debug","commit");val anchorFile=File(root,"protected.json");var syncs=0;var advances=0;var stable=0;var sources=0;var targets=0;var refs=0;var authorities=0;var outerPhysical=0;val result=JSONObject()
 var cut=input.optString("cut")
 fun cutting(point:String){if(cut==point){cut="";if(input.optBoolean("kill"))Runtime.getRuntime().halt(137);error("cut:"+point)}}
 fun sync(d:File){syncs++;FileChannel.open(d.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun atomic(f:File,b:ByteArray){val t=File(f.parentFile,"test-provider.part");FileOutputStream(t).use{it.write(b);it.fd.sync()};Files.move(t.toPath(),f.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);sync(f.parentFile)}
 fun crypt(aad:ByteArray,b:ByteArray,encrypt:Boolean):ByteArray{val c=Cipher.getInstance("AES/GCM/NoPadding");val k=SecretKeySpec(ByteArray(32){it.toByte()},"AES");if(encrypt)c.init(Cipher.ENCRYPT_MODE,k)else{check(b.size>=28);c.init(Cipher.DECRYPT_MODE,k,GCMParameterSpec(128,b.copyOfRange(0,12)))};c.updateAAD(aad);return if(encrypt)c.iv+c.doFinal(b)else c.doFinal(b.copyOfRange(12,b.size))}
 fun encrypt(b:ByteArray,p:String)=crypt(p.toByteArray(),b,true)
 fun clear(b:ByteArray,p:String)=crypt(p.toByteArray(),b,false)
 fun hash(b:ByteArray)=FoundationRecoverableCommit.hash(b)
 fun same(a:JSONObject,b:JSONObject)=JSONObject(a.toString()).similar(JSONObject(b.toString()))
 fun anchor()=if(anchorFile.exists())JSONObject(anchorFile.readText())else JSONObject()
 fun floor(j:JSONObject)=FoundationCommitFloor(j.getLong("version"),j.getString("digest"))
 fun fj(f:FoundationCommitFloor?):Any=f?.let{JSONObject().put("version",it.version).put("digest",it.digest)}?:JSONObject.NULL
 val anchors=object:FoundationCommitAnchors{
  override fun current(n:String)=anchor().optJSONObject(n)?.let(::floor)
  override fun advance(n:String,t:FoundationCommitFloor){advances++;val j=anchor();check(t.version==(j.optJSONObject(n)?.getLong("version")?:0)+1);j.put(n,fj(t));atomic(anchorFile,j.toString().toByteArray())}
  override fun prune(n:String){}
 }
 fun padded(s:String):ByteArray{val b=s.toByteArray();return if(input.optBoolean("maxSession")){check(b.size<=1048548);b+ByteArray(1048548-b.size){32}}else b}
 fun decode(b:ByteArray)=JSONObject(clear(b,"session-payload").toString(Charsets.UTF_8))
 fun strict(j:JSONObject,keys:Set<String>){check(j.keys().asSequence().toSet()==keys){"test-native exact schema"}}
 fun validatePayload(b:ByteArray,f:Map<String,FoundationCommitFloor?>){val j=decode(b);strict(j,setOf("schema","keys","ref","public","credential"));check(j.getString("credential")=="synthetic-no-real-secret");strict(j.getJSONObject("public"),setOf("generation","revision"));val keys=(0 until j.getJSONArray("keys").length()).map{j.getJSONArray("keys").getString(it)};if(j.getInt("schema")==2){check(j.isNull("ref"));FoundationNetworkFenceGuard.verifyRetirementFloor(keys,f["network"]?.digest)}else{check(j.getInt("schema")==3&&keys.isEmpty());check(j.getJSONObject("ref").getString("sourceSetDigest")==f["network"]?.digest||f["network"]==null)};check(f["commit"]?.digest==hash(b))}
 val wal=FoundationRecoverableCommit(root,"state.enc","session",app,install,1048576,names,anchors,{encrypt(it,"inner")},{clear(it,"inner")},::sync,::validatePayload,{Files.isSymbolicLink(it.toPath())},{a,b->Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);Unit},{},{cutting("wal:"+it)})
 val fs=object:FoundationNetworkCompositeFiles{
  override fun symbolic(f:File)=Files.isSymbolicLink(f.toPath())
  override fun read(f:File,limit:Int):ByteArray?{if(!Files.exists(f.toPath(),java.nio.file.LinkOption.NOFOLLOW_LINKS))return null;check(!symbolic(f)&&f.isFile&&f.length() in 1..limit.toLong());return f.readBytes().also{check(it.size<=limit)}}
  override fun writeExclusiveSynced(f:File,b:ByteArray){Files.newOutputStream(f.toPath(),StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE).use{it.write(if(input.optBoolean("shortWrite"))b.copyOf(b.size-1)else b)};FileChannel.open(f.toPath(),StandardOpenOption.WRITE).use{it.force(true)};cutting(if(File(dir,"outer.prepare").exists())"asset:temp" else "outer:temp")}
  override fun replace(a:File,b:File){Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);cutting(b.name+":rename")}
  override fun sync(d:File){sync(d);if(d==dir){if(File(dir,"negative.enc").exists())cutting("asset:durable")else if(File(dir,"outer.prepare").exists())cutting("outer:durable")}}
  override fun available(d:File)=input.optLong("available",100L*1024*1024)
 }
 val crypto=object:FoundationNetworkCompositeCrypto{override fun seal(a:ByteArray,p:ByteArray):ByteArray{val outer=a.toString(Charsets.UTF_8).startsWith("session-v3-network-legacy-migration\n");val clear=if(outer)p+ByteArray(input.optInt("outerPadding",0)){32}else p;val c=crypt(a,clear,true);if(outer)outerPhysical=JSONObject().put("formatVersion",1).put("transactionId","outer-a").put("cipher",FoundationNetworkLegacyComposite.encode(c)).toString().toByteArray().size;return c};override fun open(a:ByteArray,c:ByteArray)=crypt(a,c,false)}
 val session=object:FoundationNetworkCompositeSession{
  override fun floors()=names.associateWith{anchors.current(it)}
  override fun decodeInnerWithoutRecovery(c:ByteArray)=JSONObject(clear(c,"inner").toString(Charsets.UTF_8))
  override fun rawReference(c:ByteArray):JSONObject?{refs++;val j=decode(c);strict(j,setOf("schema","keys","ref","public","credential"));check(j.getInt("schema") in 2..3);return if(j.isNull("ref"))null else j.getJSONObject("ref")}
  override fun validateSource(c:ByteArray,s:JSONObject,k:List<String>){sources++;val j=decode(c);check(j.getInt("schema")==2);validatePayload(c,floors());val keys=(0 until j.getJSONArray("keys").length()).map{j.getJSONArray("keys").getString(it)};check(k==keys&&s.getString("sourceSessionCipherHash")==hash(c));names.forEach{n->val observed=JSONObject().put("v",fj(anchors.current(n)));check(same(observed,JSONObject().put("v",s.getJSONObject("sourceFloors").get(n))))}}
  override fun validateTarget(c:ByteArray,r:JSONObject,a:JSONObject,f:Map<String,FoundationCommitFloor?>){targets++;val j=decode(c);check(j.getInt("schema")==3&&same(j.getJSONObject("ref"),r));check(a.getString("assetId")==r.getString("assetId"));validatePayload(c,f)}
  override fun validateStable(c:ByteArray,r:JSONObject?){stable++;validatePayload(c,floors());val actual=rawReference(c);check(if(r==null)actual==null else actual!=null&&same(actual,r))}
  override fun commitPrepared(p:JSONObject,v:(JSONObject)->Unit)=wal.commitPrepared(p){authorities++;v(it)}
 }
 val engine=FoundationNetworkLegacyComposite(root,app,install,fs,crypto,session)
 fun request()=JSONObject(File(root.parentFile,root.name+"-test-request.json").readText())
 RandomAccessFile(File(root,"test.lock"),"rw").use{l->l.channel.lock().use{
 try{
 when(input.getString("action")){
 "init"->{val count=input.optInt("count",3);val keys=(0 until count).map{hash(("legacy-key-"+it).toByteArray())};val keysArray=JSONArray(keys);val payload=JSONObject().put("schema",2).put("keys",keysArray).put("ref",JSONObject.NULL).put("public",JSONObject().put("generation",8).put("revision",9)).put("credential","synthetic-no-real-secret");val sourceCipher=encrypt(padded(payload.toString()),"session-payload");val net=if(count==0)null else FoundationCommitFloor(1,FoundationNetworkFenceGuard.retirementDigest(keys));wal.commit(sourceCipher,null,mapOf("network" to net,"debug" to null));val source=JSONObject().put("sourceVersion",2).put("sourceSessionCipherHash",hash(sourceCipher)).put("sourceSetDigest",FoundationNetworkFenceGuard.retirementDigest(keys)).put("sourceCount",count).put("sourceFloors",JSONObject().put("platform","android").also{j->names.forEach{j.put(it,fj(anchors.current(it)))}});val asset=JSONObject(source.toString()).put("formatVersion",1).put("purpose","network-legacy-negative-v3").put("installation",install).put("appId",app).put("domain","network").put("assetId","asset-a").put("keys",keysArray);val assetBytes=crypto.seal(("network-legacy-negative-v3\n"+app+"\n"+install+"\nnetwork\nasset-a").toByteArray(),asset.toString().toByteArray());val ref=JSONObject(asset.toString());ref.remove("keys");ref.put("cipherHash",hash(assetBytes));val target=JSONObject(payload.toString()).put("schema",3).put("keys",JSONArray()).put("ref",ref);val candidate=encrypt(padded(target.toString()),"session-payload");val after=names.associateWith{if(it=="commit")FoundationCommitFloor(anchors.current(it)!!.version+1,hash(candidate))else anchors.current(it)};val p=JSONObject().put("formatVersion",1).put("purpose","session-v3-network-legacy-migration").put("transactionId","outer-a").put("sessionTransactionId","12345678-1234-1234-1234-123456789abc").put("installation",install).put("appId",app).put("domain","session").put("source",source).put("assetReference",ref).put("assetCandidateCipher",FoundationNetworkLegacyComposite.encode(assetBytes)).put("sessionCandidateHash",hash(candidate)).put("sessionCandidateCipher",FoundationNetworkLegacyComposite.encode(candidate)).put("sessionFloors",JSONArray(names.map{n->JSONObject().put("name",n).put("before",fj(anchors.current(n))).put("after",fj(after[n]))}));File(root.parentFile,root.name+"-test-request.json").writeText(p.toString());result.put("candidateHash",hash(candidate)).put("assetSize",assetBytes.size).put("sourceSize",sourceCipher.size).put("candidateSize",candidate.size).put("rootBytes",root.walkTopDown().filter{it.isFile}.sumOf{it.length()})}
 "start"->{val p=request();input.optString("scenario").let{v->when(v){
 "sourcehash"->p.getJSONObject("source").put("sourceSessionCipherHash","0".repeat(64))
 "refsource"->p.getJSONObject("assetReference").put("sourceCount",2)
 "assetid"->p.getJSONObject("assetReference").put("assetId","wrong-aad")
 "floors"->p.getJSONArray("sessionFloors").getJSONObject(0).put("after",JSONObject().put("version",2).put("digest","0".repeat(64)))
 "candidatehash"->p.put("sessionCandidateHash","0".repeat(64))
 "noncanonical"->p.put("sessionCandidateCipher",p.getString("sessionCandidateCipher")+"====")
 "oversize"->p.put("sessionCandidateCipher",FoundationNetworkLegacyComposite.encode(ByteArray(1048577)))
 "boolcount"->p.getJSONObject("source").put("sourceCount",true)
 "overcount"->p.getJSONObject("source").put("sourceCount",12001)
 "precise-fraction"->p.getJSONObject("source").put("sourceCount",java.math.BigDecimal("3.0000000000000000001"))
 "precise-range"->p.getJSONObject("source").put("sourceCount",java.math.BigDecimal("9007199254740991.1"))
 }};input.optJSONObject("patch")?.let{v->v.keys().forEach{p.put(it,v.get(it))}};result.put("status",engine.prepareAndCommit(p).name)}
 "recover"->result.put("status",engine.recover().name)
 "private-parse"->engine.strictPrivateJSON(input.getString("raw").toByteArray(Charsets.UTF_8),1048576)
 "native-number"->{val p=request();p.put("formatVersion",java.math.BigDecimal(input.getString("number")));engine.prepareAndCommit(p)}
 "prune"->engine.pruneStableTemps()
 "inspect-forged"->{val r=request().getJSONObject("assetReference");r.put("assetId","forged");engine.inspectReferenced(r)}
 "inspect"->{val j=engine.inspectReferenced(request().getJSONObject("assetReference"));result.put("count",j.getJSONArray("keys").length())}
 "ordinary"->{val j=decode(File(root,"state.enc").readBytes());j.getJSONObject("public").put("revision",10);wal.commit(encrypt(j.toString().toByteArray(),"session-payload"),wal.activeHash(),names.dropLast(1).associateWith{anchors.current(it)})}
 "ordinaryRecover"->wal.recover()
 "mutate"->{when(input.getString("what")){
 "outer-delete"->File(dir,"outer.prepare").delete()
 "asset-delete"->File(dir,"negative.enc").delete()
 "inner-delete"->File(root,"commit.prepare").delete()
 "third"->File(root,"state.enc").writeBytes("third".toByteArray())
 "candidate-ahead"->File(root,"state.enc").writeBytes(java.util.Base64.getDecoder().decode(request().getString("sessionCandidateCipher")))
 "unknown-floor"->{val j=anchor();j.put("commit",JSONObject().put("version",8).put("digest","f".repeat(64)));atomic(anchorFile,j.toString().toByteArray())}
 "replay"->{dir.mkdirs();File(dir,"outer.prepare").writeBytes(File(root.parentFile,root.name+"-test-outer-copy").readBytes())}
 "copy-outer"->File(root.parentFile,root.name+"-test-outer-copy").writeBytes(File(dir,"outer.prepare").readBytes())
 "asset-corrupt"->{val f=File(dir,"negative.enc");val b=f.readBytes();b[b.lastIndex]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
 "precise-outer","trailing-outer","duplicate-outer","utf8-outer"->{val f=File(dir,"outer.prepare");val env=JSONObject(f.readText());val aad=("session-v3-network-legacy-migration\n"+app+"\n"+install+"\nsession\nouter-a").toByteArray();val original=crypto.open(aad,java.util.Base64.getDecoder().decode(env.getString("cipher"))).toString(Charsets.UTF_8);val clear=when(input.getString("what")){"precise-outer"->original.replace("\"sourceCount\":3","\"sourceCount\":3.0000000000000000001").toByteArray();"trailing-outer"->(original+"{}").toByteArray();"duplicate-outer"->original.replaceFirst("{","{\"formatVersion\":1,").toByteArray();else->original.toByteArray()+byteArrayOf(255.toByte())};env.put("cipher",FoundationNetworkLegacyComposite.encode(crypto.seal(aad,clear)));f.writeText(env.toString())}
 "outer-corrupt"->{val f=File(dir,"outer.prepare");val b=f.readBytes();b[b.lastIndex]=(b.last().toInt() xor 1).toByte();f.writeBytes(b)}
 "inner-foreign"->{val f=File(root,"commit.prepare");val j=JSONObject(clear(f.readBytes(),"inner").toString(Charsets.UTF_8));j.put("transactionId","aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");f.writeBytes(encrypt(j.toString().toByteArray(),"inner"))}
 "unknown"->{dir.mkdirs();File(dir,"unknown-resource").writeText("keep")}
 "temp"->{dir.mkdirs();File(dir,".foundation-network-composite-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.part").writeBytes(ByteArray(input.optInt("size",3)){7})}
 "temp2"->{dir.mkdirs();File(dir,".foundation-network-composite-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.part").writeBytes(ByteArray(3){8})}
 "root-bytes"->File(root,"existing-framework-marker").writeBytes(ByteArray(input.getInt("size")){4})
 "temp-symlink"->{dir.mkdirs();Files.createSymbolicLink(File(dir,".foundation-network-composite-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.part").toPath(),File(root,"state.enc").toPath())}
 else->error("mutation")}}
 else->error("action")
 };result.put("ok",true)
 }catch(e:Exception){result.put("error",e.message?:e.javaClass.simpleName)}
 result.put("outerSize",outerPhysical).put("syncs",syncs).put("advances",advances).put("stable",stable).put("sources",sources).put("targets",targets).put("refs",refs).put("authorities",authorities).put("activeHash",wal.activeHash()?:JSONObject.NULL).put("floors",anchor()).put("inner",File(root,"commit.prepare").exists()).put("outer",File(dir,"outer.prepare").exists()).put("asset",File(dir,"negative.enc").exists())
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
      "FoundationNetworkLegacyComposite.kt",
      "FoundationNetworkFenceGuard.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
    runner,
  ]);
}
function call(input, killed = false) {
  prepare();
  const f = path.join(work, `input-${++seq}.json`);
  writeFileSync(f, JSON.stringify(input));
  const r = spawnSync(
    java,
    ["-cp", `${classes}:${cp}`, "org.foundation.session.CompositeRunnerKt", f],
    { cwd: ROOT, encoding: "utf8", timeout: 120000 },
  );
  if (killed) {
    assert.equal(r.status, 137, r.stderr || r.stdout);
    return;
  }
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}
function fixture(count = 3, extra = {}) {
  prepare();
  const root = mkdtempSync(path.join(work, "fs-"));
  const first = call({ root, action: "init", count, ...extra });
  assert.equal(first.ok, true, JSON.stringify(first));
  return { root, first };
}
function snap(root) {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => {
        const p = path.join(f.parentPath, f.name);
        return [path.relative(root, p), readFileSync(p).toString("base64")];
      })
      .sort((a, b) => a[0].localeCompare(b[0])),
  );
}
function rejected(f, action = "recover", extra = {}) {
  const before = snap(f.root);
  const r = call({ root: f.root, action, ...extra });
  assert.ok(r.error, JSON.stringify(r));
  assert.equal(r.advances, 0);
  assert.equal(r.syncs, 0);
  assert.deepEqual(snap(f.root), before);
  return r;
}
function t(name, fn) {
  test(name, { skip: !enabled }, fn);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
t(
  "actual composite + ordinary prepared WAL commits and authenticated asset remains read-only",
  () => {
    const f = fixture();
    const r = call({ root: f.root, action: "start" });
    assert.equal(r.status, "COMMITTED", JSON.stringify(r));
    assert.equal(r.activeHash, f.first.candidateHash);
    assert.equal(r.outer, false);
    assert.equal(r.inner, false);
    assert.equal(r.authorities, 1);
    assert.equal(call({ root: f.root, action: "inspect" }).count, 3);
    const before = snap(f.root);
    const again = call({ root: f.root, action: "recover" });
    assert.equal(again.status, "NO_PENDING");
    assert.equal(again.syncs, 0);
    assert.deepEqual(snap(f.root), before);
  },
);
for (const count of [0, 12000])
  t(
    `verified ${count} old hashes preserve exact order and authenticated immutable asset`,
    () => {
      const f = fixture(count);
      assert.equal(call({ root: f.root, action: "start" }).status, "COMMITTED");
      assert.equal(call({ root: f.root, action: "inspect" }).count, count);
      assert.ok(f.first.assetSize <= 1048576);
    },
  );
for (const cut of [
  "outer.prepare:rename",
  "outer:durable",
  "negative.enc:rename",
  "asset:durable",
  "wal:prepared",
  "wal:floor:commit",
  "wal:candidate",
  "wal:verified",
  "wal:journal-removed",
])
  t(
    `real subprocess SIGKILL after ${cut} recovers exact ciphertext without duplicate floor`,
    () => {
      const f = fixture();
      call({ root: f.root, action: "start", cut, kill: true }, true);
      const r = call({ root: f.root, action: "recover" });
      assert.equal(r.status, "RECOVERED", JSON.stringify(r));
      assert.equal(r.activeHash, f.first.candidateHash);
      assert.equal(r.floors.commit.version, 2);
      assert.equal(r.outer, false);
      assert.equal(r.inner, false);
    },
  );
t(
  "inner missing at legal protected prefix resumes only from authenticated durable outer",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "wal:floor:commit", kill: true },
      true,
    );
    call({ root: f.root, action: "mutate", what: "inner-delete" });
    assert.equal(call({ root: f.root, action: "recover" }).status, "RECOVERED");
  },
);
t(
  "foreign authenticated ordinary WAL rejected before asset publication",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "wal:prepared", kill: true },
      true,
    );
    call({ root: f.root, action: "mutate", what: "asset-delete" });
    call({ root: f.root, action: "mutate", what: "inner-foreign" });
    assert.match(rejected(f).error, /foreign ordinary WAL/);
    assert.equal(call({ root: f.root, action: "inspect" }).asset, false);
  },
);
for (const what of ["outer-corrupt", "third", "asset-corrupt"])
  t(`${what} preserved and rejected with no floor mutation`, () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "wal:prepared", kill: true },
      true,
    );
    call({ root: f.root, action: "mutate", what });
    rejected(f);
  });
t(
  "asset without Session reference and outer authority is an orphan, never adopted",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "asset:durable", kill: true },
      true,
    );
    call({ root: f.root, action: "mutate", what: "outer-delete" });
    assert.match(rejected(f).error, /orphan/);
  },
);
for (const what of ["asset-delete", "asset-corrupt"])
  t(`referenced ${what} without outer blocked and preserved`, () => {
    const f = fixture();
    assert.equal(call({ root: f.root, action: "start" }).status, "COMMITTED");
    call({ root: f.root, action: "mutate", what });
    rejected(f);
  });
t(
  "ordinary WAL before migration is routed unchanged without stable/GC; ordinary recovery still works",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "ordinary", cut: "wal:floor:commit", kill: true },
      true,
    );
    call({ root: f.root, action: "mutate", what: "temp" });
    const before = snap(f.root);
    const r = call({ root: f.root, action: "recover" });
    assert.equal(r.status, "NO_PENDING");
    assert.equal(r.stable, 0);
    assert.equal(r.syncs, 0);
    assert.deepEqual(snap(f.root), before);
    assert.equal(call({ root: f.root, action: "ordinaryRecover" }).ok, true);
  },
);
t(
  "referenced asset and later ordinary WAL are validated without premature stable assertion",
  () => {
    const f = fixture();
    assert.equal(call({ root: f.root, action: "start" }).status, "COMMITTED");
    call(
      { root: f.root, action: "ordinary", cut: "wal:floor:commit", kill: true },
      true,
    );
    const r = call({ root: f.root, action: "recover" });
    assert.equal(r.status, "NO_PENDING");
    assert.equal(r.stable, 0);
    assert.equal(r.syncs, 0);
    assert.equal(call({ root: f.root, action: "ordinaryRecover" }).ok, true);
  },
);
t(
  "new >2MiB composite temp never matches ordinary WAL GC and NO_PENDING does not delete it",
  () => {
    const f = fixture();
    call({ root: f.root, action: "mutate", what: "temp", size: 2097153 });
    const before = snap(f.root);
    assert.equal(
      call({ root: f.root, action: "recover" }).status,
      "NO_PENDING",
    );
    assert.deepEqual(snap(f.root), before);
    assert.equal(call({ root: f.root, action: "ordinaryRecover" }).ok, true);
    assert.ok(
      readdirSync(path.join(f.root, "network-legacy-v3")).some((n) =>
        n.endsWith(".part"),
      ),
    );
  },
);
t("unknown private file blocked, no cleanup by mtime", () => {
  const f = fixture();
  call({ root: f.root, action: "mutate", what: "unknown" });
  rejected(f);
});
t(
  "space preflight fails before creating outer, asset or changing floors",
  () => {
    const f = fixture();
    assert.match(
      rejected(f, "start", { available: 1 }).error,
      /disk unavailable/,
    );
  },
);
t(
  "short durable temp is detected before floor advancement and cannot be adopted",
  () => {
    const f = fixture();
    const r = call({ root: f.root, action: "start", shortWrite: true });
    assert.match(r.error, /temporary readback/);
    assert.equal(r.advances, 0);
    assert.equal(r.outer, false);
    const before = snap(f.root);
    const recovery = call({ root: f.root, action: "recover" });
    assert.equal(recovery.status, "NO_PENDING");
    assert.deepEqual(snap(f.root), before);
  },
);
for (const patch of [
  { formatVersion: true },
  { installation: "wrong" },
  { transactionId: "bad\nline" },
  { sessionCandidateCipher: "YQ===" },
  { extra: "unknown" },
])
  t(`strict malformed prepare ${JSON.stringify(patch)} is zero-write`, () =>
    rejected(fixture(), "start", { patch }),
  );
for (const scenario of [
  "sourcehash",
  "refsource",
  "assetid",
  "floors",
  "candidatehash",
  "noncanonical",
  "oversize",
  "boolcount",
  "overcount",
])
  t(
    `authenticated-plan preflight rejects ${scenario} before any resource publication`,
    () => rejected(fixture(), "start", { scenario }),
  );
for (const what of ["candidate-ahead", "unknown-floor"])
  t(`${what} cannot authorize forward recovery`, () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "outer:durable", kill: true },
      true,
    );
    const changed = call({ root: f.root, action: "mutate", what });
    assert.equal(changed.ok, true);
    rejected(f);
  });
t(
  "replayed valid outer after a later ordinary Session commit cannot roll back floors or active cipher",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "outer:durable", kill: true },
      true,
    );
    assert.equal(
      call({ root: f.root, action: "mutate", what: "copy-outer" }).ok,
      true,
    );
    assert.equal(call({ root: f.root, action: "recover" }).status, "RECOVERED");
    assert.equal(call({ root: f.root, action: "ordinary" }).ok, true);
    assert.equal(
      call({ root: f.root, action: "mutate", what: "replay" }).ok,
      true,
    );
    rejected(f);
  },
);
t(
  "outer temp before durable prepare is preserved; it supplies no authority for asset adoption",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "outer:temp", kill: true },
      true,
    );
    const before = snap(f.root);
    const r = call({ root: f.root, action: "recover" });
    assert.equal(r.status, "NO_PENDING");
    assert.equal(r.asset, false);
    assert.equal(r.syncs, 0);
    assert.deepEqual(snap(f.root), before);
  },
);
t(
  "asset temp interruption still recovers from the original authenticated outer",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "asset:temp", kill: true },
      true,
    );
    const r = call({ root: f.root, action: "recover" });
    assert.equal(r.status, "RECOVERED", JSON.stringify(r));
    assert.equal(r.activeHash, f.first.candidateHash);
    assert.equal(
      readdirSync(path.join(f.root, "network-legacy-v3")).some((n) =>
        n.endsWith(".part"),
      ),
      false,
    );
  },
);
async function parallel(input) {
  prepare();
  const file = path.join(work, `parallel-${++seq}.json`);
  writeFileSync(file, JSON.stringify(input));
  return new Promise((resolve, reject) => {
    const p = spawn(
      java,
      ["-cp", `${classes}:${cp}`, "org.foundation.session.CompositeRunnerKt", file],
      { cwd: ROOT },
    );
    let out = "",
      err = "";
    p.stdout.on("data", (v) => (out += v));
    p.stderr.on("data", (v) => (err += v));
    p.on("error", reject);
    p.on("exit", (code) => {
      try {
        assert.equal(code, 0, err);
        resolve(JSON.parse(out));
      } catch (e) {
        reject(e);
      }
    });
  });
}
t(
  "two actual processes serialize composite recovery on the existing Session OS lock",
  async () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "wal:floor:commit", kill: true },
      true,
    );
    const replies = await Promise.all([
      parallel({ root: f.root, action: "recover" }),
      parallel({ root: f.root, action: "recover" }),
    ]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [
      "NO_PENDING",
      "RECOVERED",
    ]);
    assert.ok(
      replies.every(
        (r) =>
          r.activeHash === f.first.candidateHash &&
          r.floors.commit.version === 2,
      ),
    );
  },
);
for (const scenario of ["precise-fraction", "precise-range"])
  t(
    `precise native BigDecimal ${scenario} rejected before JSONObject clone`,
    () => rejected(fixture(), "start", { scenario }),
  );
t(
  "two stale outer temps require explicit native stable prune; NO_PENDING does not silently prune",
  () => {
    const f = fixture();
    for (const what of ["temp", "temp2"])
      assert.equal(call({ root: f.root, action: "mutate", what }).ok, true);
    const before = snap(f.root);
    assert.equal(
      call({ root: f.root, action: "recover" }).status,
      "NO_PENDING",
    );
    assert.deepEqual(snap(f.root), before);
    assert.match(rejected(f, "start").error, /temporary capacity/);
    assert.equal(call({ root: f.root, action: "prune" }).ok, true);
    assert.equal(call({ root: f.root, action: "start" }).status, "COMMITTED");
  },
);
t("explicit prune rejects ordinary pending state and symlink resources", () => {
  const f = fixture();
  call(
    { root: f.root, action: "ordinary", cut: "wal:prepared", kill: true },
    true,
  );
  rejected(f, "prune");
  const other = fixture();
  assert.equal(
    call({ root: other.root, action: "mutate", what: "temp-symlink" }).ok,
    true,
  );
  rejected(other, "prune");
});
t(
  "inspect requires current native reference and stable state, never trusts supplied identity",
  () => {
    const f = fixture();
    assert.equal(call({ root: f.root, action: "start" }).status, "COMMITTED");
    rejected(f, "inspect-forged");
    call(
      { root: f.root, action: "ordinary", cut: "wal:floor:commit", kill: true },
      true,
    );
    rejected(f, "inspect");
  },
);
t(
  "missing asset AFTER target publication cannot be reconstructed even with durable authenticated outer",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "wal:candidate", kill: true },
      true,
    );
    assert.equal(
      call({ root: f.root, action: "mutate", what: "asset-delete" }).ok,
      true,
    );
    assert.match(rejected(f).error, /referenced asset missing/);
  },
);
t(
  "all existing Session framework files count toward actual 16MiB disk preflight",
  () => {
    const f = fixture();
    assert.equal(
      call({
        root: f.root,
        action: "mutate",
        what: "root-bytes",
        size: 12 * 1024 * 1024,
      }).ok,
      true,
    );
    assert.match(rejected(f, "start").error, /disk capacity/);
  },
);
t(
  "actual computed disk peak accepts exact available bytes and rejects one byte below with zero writes",
  () => {
    const measured = fixture(12000);
    const committed = call({ root: measured.root, action: "start" });
    assert.equal(committed.status, "COMMITTED");
    const n = measured.first;
    const exact =
      n.rootBytes +
      n.candidateSize +
      2 * n.assetSize +
      2 * committed.outerSize +
      2 * 2097152 +
      4096;
    assert.ok(exact <= 16777216);
    const f = fixture(12000);
    assert.equal(f.first.rootBytes, n.rootBytes);
    assert.equal(
      call({ root: f.root, action: "start", available: exact }).status,
      "COMMITTED",
    );
    const below = fixture(12000);
    assert.match(
      rejected(below, "start", { available: exact - 1 }).error,
      /disk unavailable/,
    );
  },
);
t(
  "whole authenticated outer envelope is bounded at last representable <=4MiB and next encoded quantum",
  () => {
    const f = fixture();
    const probe = call({ root: f.root, action: "start", available: 1 });
    assert.match(probe.error, /disk unavailable/);
    const base = probe.outerSize;
    assert.ok(base > 0);
    const padding = Math.floor((4194304 - base) / 4) * 3;
    const last = fixture();
    const accepted = call({
      root: last.root,
      action: "start",
      outerPadding: padding,
    });
    assert.equal(accepted.status, "COMMITTED", JSON.stringify(accepted));
    assert.ok(accepted.outerSize <= 4194304 && accepted.outerSize > 4194300);
    const above = fixture();
    const r = rejected(above, "start", { outerPadding: padding + 3 });
    assert.match(r.error, /outer capacity/);
    assert.ok(r.outerSize > 4194304);
  },
);
t(
  "authenticated raw decimal JSON is rejected before org.json can round the original number lexeme",
  () => {
    const f = fixture();
    call(
      { root: f.root, action: "start", cut: "outer:durable", kill: true },
      true,
    );
    assert.equal(
      call({ root: f.root, action: "mutate", what: "precise-outer" }).ok,
      true,
    );
    assert.match(rejected(f).error, /precise integer/);
  },
);
for (const what of ["trailing-outer", "duplicate-outer", "utf8-outer"])
  t(
    `authenticated ${what} original JSON is rejected without storage mutation`,
    () => {
      const f = fixture();
      call(
        { root: f.root, action: "start", cut: "outer:durable", kill: true },
        true,
      );
      assert.equal(call({ root: f.root, action: "mutate", what }).ok, true);
      rejected(f);
    },
  );
t(
  "real AES 1MiB source/target with 12000 legacy keys fit whole outer and framework budgets",
  () => {
    const f = fixture(12000, { maxSession: true });
    assert.equal(f.first.sourceSize, 1048576);
    assert.equal(f.first.candidateSize, 1048576);
    const r = call({ root: f.root, action: "start" });
    assert.equal(r.status, "COMMITTED", JSON.stringify(r));
    assert.ok(r.outerSize <= 4194304);
    assert.equal(call({ root: f.root, action: "inspect" }).count, 12000);
  },
);
t(
  "actual framework 16MiB peak accepts exact limit and rejects one additional existing byte",
  () => {
    const measured = fixture();
    const probe = call({ root: measured.root, action: "start", available: 1 });
    const n = measured.first;
    const peak =
      n.rootBytes +
      n.candidateSize +
      2 * n.assetSize +
      2 * probe.outerSize +
      2 * 2097152 +
      4096;
    const padding = 16777216 - peak;
    assert.ok(padding > 0);
    const f = fixture();
    assert.equal(
      call({
        root: f.root,
        action: "mutate",
        what: "root-bytes",
        size: padding,
      }).ok,
      true,
    );
    assert.equal(call({ root: f.root, action: "start" }).status, "COMMITTED");
    const over = fixture();
    assert.equal(
      call({
        root: over.root,
        action: "mutate",
        what: "root-bytes",
        size: padding + 1,
      }).ok,
      true,
    );
    assert.match(rejected(over, "start").error, /disk capacity/);
  },
);
for (const number of [
  "1e2147483647",
  "1e-2147483647",
  "1.000000000000000000000000001",
])
  for (const native of [false, true])
    t(
      `r2 bounded precise parser rejects ${native ? "native Number" : "raw JSON"} ${number}`,
      () => {
        const f = fixture();
        const start = Date.now();
        rejected(
          f,
          native ? "native-number" : "private-parse",
          native ? { number } : { raw: `{"n":${number}}` },
        );
        assert.ok(Date.now() - start < 2000);
      },
    );
for (const raw of [
  '{"s":"\\ud800"}',
  '{"s":"\\udc00"}',
  '{"schema":2,"\\u0073chema":2}',
])
  t(`r2 pure parser rejects escaped UTF16/duplicate ${raw}`, () =>
    rejected(fixture(), "private-parse", { raw }),
  );
t("r2 pure strict parser retains legal literal and escaped emoji pairs", () => {
  const f = fixture();
  for (const raw of ['{"s":"😀"}', '{"s":"\\ud83d\\ude00"}'])
    assert.equal(call({ root: f.root, action: "private-parse", raw }).ok, true);
});
