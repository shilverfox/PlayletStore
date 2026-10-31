import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../../..");
function jar(directory) {
  if (!fs.existsSync(directory)) return undefined;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && file.endsWith(".jar")) return file;
    if (entry.isDirectory()) {
      const found = jar(file);
      if (found) return found;
    }
  }
}

test(
  "Android actual legacy planner preserves exact negative mappings and rejects ambiguous inventory before publication",
  {
    skip: process.env.FOUNDATION_NATIVE_STORAGE_ANDROID_TESTS !== "1",
  },
  () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "storage-legacy-v3-"));
    try {
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const compiler = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => jar(path.join(cache, p)));
      const json = jar(path.join(cache, "org.json/json/20180813"));
      assert(
        compiler.every(Boolean) && json,
        "Build Android once with the locked dependency cache",
      );
      const java =
        process.env.FOUNDATION_NATIVE_TEST_JAVA ??
        (process.env.JAVA_HOME
          ? path.join(process.env.JAVA_HOME, "bin/java")
          : "java");
      const runner = path.join(work, "Runner.kt");
      fs.writeFileSync(
        runner,
        String.raw`
package org.foundation.storage
import org.json.*
private val plan=FoundationStorageLegacyPlanV3
private val app="org.foundation.legacyprobe"
private val old=ResourceIdentityV3("install",app,"production","account",9)
private val now=old.copy(accountId=null,generation=10)
private val foreign=old.copy(environment="staging",generation=3)
private val fence=ResourceFenceV3("install","boot","realm","production",10,1)
private fun hash(value:Any)=FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.bytes(value))
private val account=JSONObject().put("appId",app).put("environment","production").put("accountId","account")
private val module=JSONObject(account.toString()).put("moduleId","probe")
private fun target(i:ResourceIdentityV3,epoch:String):Pair<String,JSONObject>{val raw=FoundationResourceJsonV3.json(i);raw.remove("appId");val key=hash(raw);return key to JSONObject().put("identity",raw).put("transactionId",key).put("expectedEpoch",epoch)}
private fun state():JSONObject {val (id,t)=target(old,"epoch-old");return JSONObject().put("formatVersion",2).put("account",account).put("epoch","epoch-old").put("scopes",JSONObject().put(hash(module),module)).put("pendingCleanup",JSONObject.NULL).put("cleanupReceipts",JSONObject()).put("identityTargets",JSONObject().put(id,t))}
private fun envelope(empty:Boolean=false):JSONObject {val data=if(empty)JSONObject() else JSONObject().put("score",java.math.BigDecimal("1e21"));val record=JSONObject().put("schemaVersion",1).put("data",data).put("digest",if(empty)hash(JSONObject().put("schemaVersion",1).put("data",data)) else "a".repeat(64));return JSONObject().put("formatVersion",1).put("scope",module).put("epoch","epoch-old").put("revision",if(empty)0 else 3).put("current",record).put("backup",JSONObject.NULL)}
private fun build(s:JSONObject=state(),f:Map<String,ByteArray> =mapOf((hash(module)+".json") to FoundationResourceJsonV3.bytes(envelope())),pins:List<ResourceIdentityV3> =listOf(old,now,foreign)):JSONObject = ResourceSessionScopeV3.runAuthorized(ResourceAuthorizationKindV3.ENROLLMENT,now,fence,null,9,emptyMap(),{},{"a".repeat(64)},retainedPins=pins){scope->plan.preflight(scope,mapOf((hash(account)+".json") to FoundationResourceJsonV3.bytes(s)),f)}
private var rejected=0
private fun rejects(work:()->Unit){var caught=false;try{work()}catch(e:Exception){caught=true};check(caught);rejected++}
fun main(){
 val manifest=build();check(manifest.getJSONArray("entries").length()==2)
 val entry=checkNotNull(plan.entry(manifest,old));check(entry.getString("oldEpoch")=="epoch-old" && entry.getString("mapping")=="retained")
 check(entry.getJSONArray("files").getJSONObject(0).getString("digest")==FoundationStorageDomainHeadV3.hash(FoundationResourceJsonV3.bytes(envelope())))
 val head=plan.head(manifest);check(head.getJSONArray("live").length()==0 && head.getJSONArray("legacy").length()==2)
 plan.verifyHead(head,manifest);val coverage=head.getJSONObject("environments").getJSONObject("production");check(coverage.getLong("startGeneration")==10L && coverage.getLong("retiredThrough")==9L)
 check(!head.getJSONObject("environments").has("staging"))
 check(!manifest.toString().contains("score"))
 val again=FoundationResourceJsonV3.copy(manifest);check(plan.head(again).toString()==head.toString())
 val damaged=FoundationResourceJsonV3.copy(manifest);damaged.getJSONObject("enrollment").put("coverageId","another");rejects{plan.verifyHead(head,damaged)}
 rejects{plan.verifyHead(head,null)}
 val forged=FoundationResourceJsonV3.copy(head);forged.getJSONArray("legacy").getJSONObject(0).put("sourceDigest","b".repeat(64));rejects{plan.verifyHead(forged,manifest)}
 val tomb=build(f=mapOf((hash(module)+".json") to FoundationResourceJsonV3.bytes(envelope(true))),pins=listOf(now));check(plan.entry(tomb,old)!!.getString("mapping")=="empty-unpinned" && plan.head(tomb).getJSONArray("legacy").length()==0)
 val pinnedTomb=build(f=mapOf((hash(module)+".json") to FoundationResourceJsonV3.bytes(envelope(true))));check(plan.entry(pinnedTomb,old)!!.getString("mapping")=="retained")
 val without=state().put("identityTargets",JSONObject());rejects{build(s=without)}
 val badHash=state();val raw=badHash.getJSONObject("scopes").remove(hash(module));badHash.getJSONObject("scopes").put("b".repeat(64),raw);rejects{build(s=badHash)}
 rejects{build(f=emptyMap())}
 rejects{build(f=mapOf("unknown.json" to byteArrayOf(1)))}
 val wrong=state();val t=wrong.getJSONObject("identityTargets");val(key,other)=target(old.copy(generation=8),"epoch-old");t.put(key,other);rejects{build(s=wrong)}
 val future=state();val (fk,ft)=target(old.copy(generation=11),"epoch-old");future.put("identityTargets",JSONObject().put(fk,ft));rejects{build(s=future)}
 val otherInstall=state();val(ik,it)=target(old.copy(installation="other"),"epoch-old");otherInstall.put("identityTargets",JSONObject().put(ik,it));rejects{build(s=otherInstall)}
 val p=hash(module)+".json";val temp=p+".abcdefab-abcd-abcd-abcd-abcdefabcdef.tmp"
 val tempOnly=build(f=mapOf(temp to FoundationResourceJsonV3.bytes(envelope())));check(plan.entry(tempOnly,old)!!.getJSONArray("files").getJSONObject(0).getString("kind")=="temp")
 val plainAndTemp=build(f=mapOf(p to FoundationResourceJsonV3.bytes(envelope()),temp to FoundationResourceJsonV3.bytes(envelope())));check(plan.row(plan.entry(plainAndTemp,old)!!).getJSONObject("payload").getJSONArray("writes").length()==1)
 rejects{build(f=mapOf(p to FoundationResourceJsonV3.bytes(envelope()),temp to FoundationResourceJsonV3.bytes(envelope().put("epoch","different"))))}
 rejects{build(f=mapOf(temp to FoundationResourceJsonV3.bytes(envelope()),(p+".11111111-1111-1111-1111-111111111111.tmp") to FoundationResourceJsonV3.bytes(envelope())))}
 val receipt=JSONObject().put("transactionId","old-cleanup").put("oldEpoch","epoch-old").put("nextEpoch","next").put("status","completed");val withReceipt=state().put("cleanupReceipts",JSONObject().put("old-cleanup",receipt));check(plan.head(build(s=withReceipt)).getJSONArray("legacy").getJSONObject(0).getString("status")=="prepared")
 val completion=FoundationResourceJsonV3.copy(head);val rows=completion.getJSONArray("legacy");for(i in 0 until rows.length()){val row=rows.getJSONObject(i);row.put("status","completed");row.getJSONObject("payload").put("scopes",JSONArray()).put("writes",JSONArray())};plan.verifyHead(completion,manifest)
 println("actual native legacy plan PASS; negative cases="+rejected+"; no KeyStore/OS integration claim")
}
`,
      );
      const source = path.join(
        root,
        "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
      );
      const classes = path.join(work, "classes");
      const compile = spawnSync(
        java,
        [
          "-cp",
          compiler.join(path.delimiter),
          "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
          "-no-stdlib",
          "-no-reflect",
          "-jvm-target",
          "17",
          "-classpath",
          [compiler[1], compiler[6], json].join(path.delimiter),
          "-d",
          classes,
          ...[
            "FoundationResourceJsonV3.kt",
            "ResourceSessionAuthorityV3.kt",
            "FoundationStorageDomainHeadV3.kt",
            "FoundationStorageLegacyPlanV3.kt",
          ].map((p) => path.join(source, p)),
          runner,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      assert.equal(compile.status, 0, compile.stderr || compile.stdout);
      const run = spawnSync(
        java,
        [
          "-Xmx96m",
          "-cp",
          [classes, compiler[1], json].join(path.delimiter),
          "org.foundation.storage.RunnerKt",
        ],
        { encoding: "utf8", timeout: 15000 },
      );
      assert.equal(run.status, 0, run.stderr || run.stdout);
      assert.match(
        run.stdout,
        /actual native legacy plan PASS; negative cases=12/,
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
