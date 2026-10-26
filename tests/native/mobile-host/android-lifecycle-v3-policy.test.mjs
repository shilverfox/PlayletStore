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
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_LIFECYCLE_V3_TESTS === "1";
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
let work, cp, classes;
function jar(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, item.name);
    if (item.isFile() && name.endsWith(".jar")) return name;
    if (item.isDirectory()) {
      const found = jar(name);
      if (found) return found;
    }
  }
}
function run(command, args, timeout = 120000) {
  const r = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", timeout });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "foundation-lifecycle-v3-"));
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
  const runner = path.join(work, "LifecycleRunner.kt");
  writeFileSync(
    runner,
    String.raw`package org.foundation.session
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
private fun jid(i:FoundationSessionLifecyclePolicyV3.Identity)=JSONObject().put("installation",i.installation).put("appId",i.appId).put("environment",i.environment).put("accountId",i.accountId?:JSONObject.NULL).put("generation",i.generation)
private fun jcoverage(c:FoundationSessionLifecyclePolicyV3.Coverage)=JSONObject().put("coverageId",c.coverageId).put("startGeneration",c.startGeneration).put("retiredThrough",c.retiredThrough)
private fun jrecords(rows:List<FoundationSessionLifecyclePolicyV3.Record>)=JSONArray(rows.map{JSONObject().put("identity",jid(it.identity)).put("status",it.status)})
fun execute(c:JSONObject):JSONObject {
 try {
  val p=FoundationSessionLifecyclePolicyV3(c.getString("appId"),c.getString("installation"),c.getJSONObject("budget"));val state=c.getJSONObject("state");val life=c.getJSONObject("lifecycle");val request=c.getJSONObject("request");val pending=c.optJSONObject("pending");p.validateLifecycle(life,if(c.getString("action")=="close-before")c.getJSONObject("beforeState")else state)
  val out=JSONObject().put("ok",true)
  when(c.getString("action")){
   "retained-snapshot"->p.validateRetainedSnapshot(life,state,pending)
   "current"->out.put("identity",jid(p.current(request,state,c.getLong("now"),life,pending)))
   "candidate-context"->out.put("identity",jid(p.candidateContext(request,state,pending!!,life)))
   "candidate"->out.put("identity",jid(p.candidate(request,state,pending!!,life)))
   "pending-cleanup"->out.put("identity",jid(p.pendingCleanup(request,state,pending!!,life)))
   "ack"->out.put("confirmations",JSONObject(p.acknowledge(request,state,pending!!,life)))
   "close-before"->out.put("lifecycle",p.closeBefore(life,c.getJSONObject("beforeState"),state,c.optJSONObject("beforePending")))
   "inspect-retired"->out.put("observation",p.inspectRetired(request,life,state,pending,p.coverage(c.getJSONObject("inventory").getJSONObject("coverage"))))
   "compact"->{val inv=c.getJSONObject("inventory");check(inv.keys().asSequence().toSet()==setOf("coverage","records","pins"));val rs=inv.getJSONArray("records");val records=(0 until rs.length()).map{val r=rs.getJSONObject(it);check(r.keys().asSequence().toSet()==setOf("identity","status"));FoundationSessionLifecyclePolicyV3.Record(p.identity(r.getJSONObject("identity")),r.get("status") as String)};val ps=inv.getJSONArray("pins");val pins=(0 until ps.length()).map{p.identity(ps.getJSONObject(it))};val plan=p.compact(request,life,state,pending,FoundationSessionLifecyclePolicyV3.Inventory(p.coverage(inv.getJSONObject("coverage")),records,pins));out.put("coverage",jcoverage(plan.coverage)).put("retained",jrecords(plan.retained)).put("removed",JSONArray(plan.removed.map{jid(it)}))}
   else->error("action")
  };return out
 }catch(e:FoundationSessionLifecyclePolicyV3.Rejected){return JSONObject().put("error",e.code)}catch(_:Exception){return JSONObject().put("error","E_INVALID_REQUEST")}
}
fun main(args:Array<String>){
 val input=JSONObject(File(args[0]).readText());if(input.getString("action")=="cases"){val cases=JSONObject(File(input.getString("cases")).readText()).getJSONArray("cases");val results=JSONArray();for(i in 0 until cases.length()){val c=cases.getJSONObject(i);results.put(JSONObject().put("name",c.getString("name")).put("actual",execute(c)))};print(results.toString());return}
 val root=File(input.getString("root")).apply{mkdirs()};val policy=FoundationSessionLifecyclePolicyV3("com.boilerplate","installation-a",JSONObject().put("lifecycleBytes",65536));val template=JSONObject(File(input.getString("cases")).readText()).getJSONArray("cases").getJSONObject(0);var state=template.getJSONObject("state");state.getJSONObject("fence").put("generation",0).put("revision",1);var lifecycle=template.getJSONObject("lifecycle").put("producerClosedThrough",-1);var coverage=FoundationSessionLifecyclePolicyV3.Coverage("coverage-debug",0,-1)
 fun sync(dir:File){FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun atomic(file:File,bytes:ByteArray){val t=File(file.parentFile,"anchors.part");FileOutputStream(t).use{it.write(bytes);it.fd.sync()};Files.move(t.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);sync(file.parentFile)}
 val anchorFile=File(root,"protected.json");fun anchors()=if(anchorFile.exists())JSONObject(anchorFile.readText())else JSONObject()
 val provider=object:FoundationCommitAnchors{
  override fun current(name:String):FoundationCommitFloor?=anchors().optJSONObject(name)?.let{FoundationCommitFloor(it.getLong("version"),it.getString("digest"))}
  override fun advance(name:String,target:FoundationCommitFloor){val a=anchors();a.put(name,JSONObject().put("version",target.version).put("digest",target.digest));atomic(anchorFile,a.toString().toByteArray())}
  override fun prune(name:String){}
 }
 fun crypt(bytes:ByteArray,encrypt:Boolean,purpose:String):ByteArray{val cipher=Cipher.getInstance("AES/GCM/NoPadding");val key=SecretKeySpec(ByteArray(32){5},"AES");if(encrypt)cipher.init(Cipher.ENCRYPT_MODE,key)else cipher.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,bytes.copyOfRange(0,12)));cipher.updateAAD(("host-model-only:"+purpose).toByteArray());return if(encrypt)cipher.iv+cipher.doFinal(bytes)else cipher.doFinal(bytes.copyOfRange(12,bytes.size))}
 var cut=input.optString("cut");var maxBytes=0;var commits=0
 val wal=FoundationRecoverableCommit(root,"state.enc","session","com.boilerplate","installation-a",1048576,listOf("commit"),provider,{crypt(it,true,"prepare")},{crypt(it,false,"prepare")},::sync,{bytes,_->val value=JSONObject(crypt(bytes,false,"candidate").toString(Charsets.UTF_8));check(value.keys().asSequence().toSet()==setOf("state","lifecycle","coverage"));policy.validateLifecycle(value.getJSONObject("lifecycle"),value.getJSONObject("state"));val parsed=policy.coverage(value.getJSONObject("coverage"));check(parsed.retiredThrough<=value.getJSONObject("lifecycle").getLong("producerClosedThrough"))},{Files.isSymbolicLink(it.toPath())},{a,b->Files.move(a.toPath(),b.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);Unit},{},{point->if(point==cut){cut="";throw IllegalStateException("cut:"+point)}})
 var first:ByteArray?=null;var recovered=false
 RandomAccessFile(File(root,"state.lock"),"rw").use{lock->lock.channel.lock().use{
  for(g in 0 until input.optInt("iterations",10000)){
   val before=JSONObject(state.toString());val transitioning=JSONObject(state.toString()).put("phase","transitioning").put("cleanupPending",true);transitioning.getJSONObject("fence").put("generation",g+1).put("revision",g*2+2)
   lifecycle=policy.closeBefore(lifecycle,before,transitioning)
   // Supply the valid final anonymous snapshot of each adapter commit, not a
   // second implementation of Session begin/ACK/auth/commit or domain cleanup.
   state=JSONObject(transitioning.toString()).put("phase","anonymous").put("cleanupPending",false);state.getJSONObject("fence").put("revision",g*2+3)
   val request=JSONObject().put("protocolVersion",3).put("domain","debug").put("fence",state.getJSONObject("fence"))
   coverage=policy.compact(request,lifecycle,state,null,FoundationSessionLifecyclePolicyV3.Inventory(coverage,emptyList(),emptyList())).coverage
   val clear=JSONObject().put("state",state).put("lifecycle",lifecycle).put("coverage",jcoverage(coverage)).toString().toByteArray();maxBytes=maxOf(maxBytes,clear.size);val candidate=crypt(clear,true,"candidate");val expected=FoundationRecoverableCommit.hash(candidate)
   try{wal.commit(candidate,wal.activeHash(),emptyMap())}catch(e:Exception){if(!e.message.orEmpty().startsWith("cut:"))throw e;wal.recover();check(wal.activeHash()==expected);recovered=true}
   check(wal.activeHash()==expected);commits++;if(first==null)first=File(root,"state.enc").readBytes()
  }
  val active=File(root,"state.enc").readBytes();File(root,"state.enc").writeBytes(first!!);var replayRejected=false;try{wal.recover()}catch(_:Exception){replayRejected=true};check(replayRejected);File(root,"state.enc").writeBytes(active);wal.recover()
 }}
 print(JSONObject().put("commits",commits).put("maxBytes",maxBytes).put("retiredThrough",coverage.retiredThrough).put("candidates",lifecycle.getJSONArray("candidates").length()).put("replayRejected",true).put("recovered",recovered).put("journalRemaining",File(root,"commit.prepare").exists()).put("files",JSONArray(root.list()!!.sorted())).toString())
}`,
  );
  const native = path.join(
    ROOT,
    "apps/mobile/android/app/src/main/java/com/boilerplate",
  );
  run(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    cp,
    "-d",
    classes,
    androidNativeSource(native, "FoundationSessionLifecyclePolicyV3.kt"),
    ...androidNativeCompileSources(native, "FoundationRecoverableCommit.kt"),
    runner,
  ]);
}
function call(input) {
  prepare();
  const file = path.join(work, "input.json");
  writeFileSync(
    file,
    JSON.stringify({
      cases: path.join(
        ROOT,
        "tests/native/mobile-host/test-cases/session-lifecycle-v3-policy.json",
      ),
      ...input,
    }),
  );
  return JSON.parse(
    run(
      java,
      ["-cp", `${classes}:${cp}`, "org.foundation.session.LifecycleRunnerKt", file],
      300000,
    ),
  );
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
test(
  "actual Kotlin A1 policy consumes shared A/I exact-wire negative and positive cases",
  { skip: !enabled },
  () => {
    const expected = JSON.parse(
      readFileSync(
        path.join(
          ROOT,
          "tests/native/mobile-host/test-cases/session-lifecycle-v3-policy.json",
        ),
      ),
    ).cases;
    const results = call({ action: "cases" });
    assert.equal(results.length, expected.length);
    for (const [index, result] of results.entries())
      assert.deepEqual(result.actual, expected[index].expected, result.name);
  },
);
test(
  "10000 resource-free policy snapshots compact bounded metadata through actual WAL and real FS/flock",
  { skip: !enabled },
  () => {
    prepare();
    const out = call({
      action: "lifecycle",
      root: path.join(work, "stress"),
      iterations: 10000,
    });
    assert.equal(out.commits, 10000);
    assert.equal(out.retiredThrough, 9999);
    assert.equal(out.candidates, 0);
    assert.ok(out.maxBytes < 2048, JSON.stringify(out));
    assert.equal(out.replayRejected, true);
    assert.equal(out.journalRemaining, false);
    assert.deepEqual(out.files, ["protected.json", "state.enc", "state.lock"]);
  },
);
for (const cut of [
  "prepared",
  "floor:commit",
  "candidate",
  "verified",
  "journal-removed",
])
  test(
    `actual new lifecycle bytes remain bound through production WAL cut ${cut}`,
    { skip: !enabled },
    () => {
      prepare();
      const out = call({
        action: "lifecycle",
        root: path.join(work, cut.replaceAll(":", "-")),
        iterations: 2,
        cut,
      });
      assert.equal(out.commits, 2);
      assert.equal(out.recovered, true);
      assert.equal(out.replayRejected, true);
      assert.equal(out.journalRemaining, false);
    },
  );
