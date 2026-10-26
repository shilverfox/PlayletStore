import { androidNativeCompileSources } from "../../../packages/tooling/tests/android-native-sources.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  existsSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { createHash } from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS === "1";
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  (process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, "bin/java")
    : "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java");
let work,
  classes,
  classpath,
  sequence = 0;
function exec(command, args, timeout = 60000) {
  const r = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", timeout });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
function firstJar(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith(".jar")) return file;
    if (entry.isDirectory()) {
      const found = firstJar(file);
      if (found) return found;
    }
  }
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "foundation-android-debug-"));
  classes = path.join(work, "classes");
  const base =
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
  ].map((item) => firstJar(path.join(base, item)));
  const json = firstJar(path.join(base, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  classpath = [jars[1], jars.at(-1), json].join(":");
  const runner = path.join(work, "Runner.kt");
  writeFileSync(
    runner,
    String.raw`package org.foundation.session
import com.boilerplate.FoundationDebugIdentityFilePolicy
import com.boilerplate.FoundationDebugIdentityCleanup
import org.foundation.http.*
import org.json.JSONObject
import java.io.File
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
fun main(args:Array<String>){
 val raw=JSONObject(File(args[0]).readText());val value=raw.optJSONObject("value");val result=JSONObject()
 try{
  val op=raw.optString("action","apply");val now=raw.optLong("now",100000);val registry=value?.optJSONObject("debugRegistry")
  fun filePolicy()=FoundationDebugIdentityFilePolicy(File(raw.getString("root")),File(raw.getString("secure")),{java.nio.file.Files.isSymbolicLink(it.toPath())}){dir->FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}}
  when(op){
   "validate"->{FoundationDebugIdentityRegistry.validate(raw.get("registry"));result.put("result",true)}
   "inventory"->{val p=filePolicy();if(registry==null)p.legacyEmpty() else p.assertOwned(registry);result.put("result",true)}
   "delete"->{filePolicy().cleanup(raw.getJSONObject("record"));result.put("result",true)}
   "snapshot"->{
    class Task(val id:String){var finished=false;var calls=0}
    val old=Task("same-id");val tasks=mutableMapOf(old.id to old)
    val cancel=FoundationOwnedTaskSnapshot.capture(tasks.values){task->
      if(FoundationOwnedTaskSnapshot.isCurrent(tasks,task.id,task)&&!task.finished){task.finished=true;tasks.remove(task.id)}
      task.calls++
    }
    val next=Task("same-id");tasks[next.id]=next
    cancel();result.put("retained",tasks[next.id]===next).put("newCancelled",next.calls).put("oldCancelled",old.calls).put("newFinished",next.finished)
   }
   "choreography"->{
    var ledger=JSONObject(value!!.toString());val target=raw.getJSONObject("identity");val trace=org.json.JSONArray();var held=false
    val method=raw.getString("method")
    val outcome=FoundationDebugIdentityCleanup.run(method,
     mutate={val r=ledger.getJSONObject("debugRegistry");val state=ledger.getJSONObject("state");
      val status=if(method=="begin"){FoundationDebugIdentityRegistry.begin(r,target,state,ledger.optJSONObject("pending")?.optJSONObject("cleanupPrevious"),"com.boilerplate");"pending"}else{trace.put(if(held)"finalize-under-module" else "replay-without-module");FoundationDebugIdentityRegistry.complete(r,target,state.getJSONObject("fence").getString("realmId"))};JSONObject().put("status",status)},
     plan={val r=ledger.getJSONObject("debugRegistry");JSONObject().put("record",FoundationDebugIdentityRegistry.plan(r,target)).put("registry",JSONObject(r.toString()))},
     moduleLock={work->trace.put("module-lock");if(raw.has("latest"))ledger=JSONObject(raw.getJSONObject("latest").toString());val lock=File(raw.getString("root"),"locks/foundation-modules.lock");lock.parentFile.mkdirs();java.io.RandomAccessFile(lock,"rw").use{f->f.channel.lock().use{held=true;try{work()}finally{held=false}}}},
     cancel={_->if(raw.has("latest"))ledger=JSONObject(raw.getJSONObject("latest").toString());val latest=FoundationDebugIdentityRegistry.plan(ledger.getJSONObject("debugRegistry"),target);if(latest.getString("status")!="completed")trace.put("cancel-owned")},
     cleanup={r,record->check(held);filePolicy().assertOwned(r);filePolicy().cleanup(record);trace.put("delete-owned")})
    result.put("result",outcome).put("trace",trace).put("ledger",ledger)
   }
   "digest"->result.put("result",FoundationDebugIdentityRegistry.digest(raw.get("registry")))
   "transition"->{FoundationDebugIdentityRegistry.transition(registry!!,value!!.getJSONObject("state"),value.optJSONObject("pending"),raw.getString("kind"),now);result.put("result",true)}
   "committed"->{FoundationDebugIdentityRegistry.committed(registry!!,value!!.getJSONObject("state"),"com.boilerplate");result.put("result",true)}
   "plan"->result.put("result",FoundationDebugIdentityRegistry.plan(registry!!,raw.getJSONObject("identity")))
   "complete"->result.put("result",FoundationDebugIdentityRegistry.complete(registry!!,raw.getJSONObject("identity"),value!!.getJSONObject("state").getJSONObject("fence").getString("realmId")))
   "bootstrap"->{filePolicy().legacyEmpty();value!!.put("debugRegistry",FoundationDebugIdentityRegistry.newRegistry());result.put("result",true)}
   else->{
    val method=raw.getString("method");val input=FoundationDebugIdentityRegistry.request(method,raw.getJSONObject("input"));val r=registry?:throw DebugIdentityException("E_DEBUG_MIGRATION_REQUIRED");val state=value!!.getJSONObject("state");val target=input.getJSONObject("identity")
    when(method){
     "prepare"->FoundationDebugIdentityRegistry.prepare(r,target,input.getJSONObject("fence"),state,value.optJSONObject("pending"),"com.boilerplate",now)
     "register"->FoundationDebugIdentityRegistry.register(r,input,state,"com.boilerplate",now)
     "stage"->FoundationDebugIdentityRegistry.registerStage(r,input,state,"com.boilerplate",now)
     "repair"->FoundationDebugIdentityRegistry.registerRepair(r,input,state,"com.boilerplate",now)
     "executing"->FoundationDebugIdentityRegistry.executing(r,input,state,"com.boilerplate",now)
     "clear"->FoundationDebugIdentityRegistry.clearHandoff(r,input,state,"com.boilerplate",now)
     "handoff"->FoundationDebugIdentityRegistry.registerHandoff(r,input,state,"com.boilerplate",now)
     "consume"->result.put("handoff",FoundationDebugIdentityRegistry.consume(r,input,state,"com.boilerplate",now)?:JSONObject.NULL)
     "begin"->FoundationDebugIdentityRegistry.begin(r,target,state,value.optJSONObject("pending")?.optJSONObject("cleanupPrevious"),"com.boilerplate")
     "complete"->result.put("result",FoundationDebugIdentityRegistry.complete(r,target,state.getJSONObject("fence").getString("realmId")))
    }
    FoundationDebugIdentityRegistry.validate(r);if(!result.has("result"))result.put("result",true)
   }
  }
  if(value!=null)result.put("value",value)
 }catch(e:DebugIdentityException){result.put("error",e.code)}catch(e:NetworkFenceException){result.put("error",e.code)}catch(e:Exception){result.put("error","E_INVALID_REQUEST")}
 print(result.toString())
}`,
  );
  const native = path.join(
    ROOT,
    "apps/mobile/android/app/src/main/java/com/boilerplate",
  );
  exec(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    classpath,
    "-d",
    classes,
    ...[
      "FoundationNetworkFenceGuard.kt",
      "FoundationDebugIdentityRegistry.kt",
      "FoundationDebugIdentityFilePolicy.kt",
      "FoundationDebugIdentityCleanup.kt",
      "FoundationOwnedTaskSnapshot.kt",
    ].flatMap((file) => androidNativeCompileSources(native, file)),
    runner,
  ]);
}
function run(input) {
  prepare();
  const f = path.join(work, `${++sequence}.json`);
  writeFileSync(f, JSON.stringify({ now: 100000, ...input }));
  return JSON.parse(
    exec(
      java,
      ["-cp", `${classes}:${classpath}`, "org.foundation.session.RunnerKt", f],
      10000,
    ),
  );
}
function state(accountId = "A", generation = 4, realmId = "realm-1") {
  return {
    state: {
      fence: {
        installation: "installation",
        bootId: "boot",
        realmId,
        environment: "development",
        generation,
        revision: 8,
      },
      phase: accountId === null ? "anonymous" : "authenticated",
      accountId,
      expiresAt: accountId === null ? null : 900000,
      cleanupPending: false,
    },
    pending: null,
    debugRegistry: { schemaVersion: 2, records: [], handoffEscrow: null },
    networkRetirements: ["a".repeat(64)],
    receipts: { retained: "existing" },
    order: ["retained"],
  };
}
function identity(v) {
  const s = v.state;
  return {
    installation: s.fence.installation,
    appId: "com.boilerplate",
    environment: s.fence.environment,
    accountId: s.accountId,
    generation: s.fence.generation,
  };
}
function current(v, extra = {}) {
  return {
    protocolVersion: 2,
    identity: identity(v),
    fence: structuredClone(v.state.fence),
    ...extra,
  };
}
const owner = { moduleId: "debug-host", sessionId: "owner-1" };
function owned(v, extra = {}) {
  return current(v, {
    debugSessionId: "qr-1",
    moduleId: "remote",
    namespace: "debug/qr-1/remote",
    ...extra,
  });
}
function apply(value, method, input, extra = {}) {
  return run({ value, method, input, ...extra });
}
function good(value, method, input, extra) {
  const r = apply(value, method, input, extra);
  assert.equal(r.error, undefined, JSON.stringify(r));
  return r.value;
}
function prepared(v = state()) {
  return good(v, "prepare", current(v));
}
function registered(v = prepared()) {
  return good(v, "register", owned(v, { owner }));
}
function pending(v, intent = "switch") {
  const old = structuredClone(v.state);
  v = structuredClone(v);
  v.pending = { ticket: "restore-1", intent, cleanupPrevious: old };
  v.state = {
    ...v.state,
    accountId: null,
    phase: "transitioning",
    expiresAt: null,
    cleanupPending: true,
    fence: {
      ...v.state.fence,
      generation: v.state.fence.generation + 1,
      revision: v.state.fence.revision + 1,
    },
  };
  return {
    v,
    old,
    target: {
      installation: old.fence.installation,
      appId: "com.boilerplate",
      environment: old.fence.environment,
      accountId: old.accountId,
      generation: old.fence.generation,
    },
  };
}
function retired(v = registered()) {
  const p = pending(v);
  p.v = good(p.v, "begin", { protocolVersion: 2, identity: p.target });
  return p;
}
function directory() {
  prepare();
  const root = path.join(work, `fs-${++sequence}`),
    secure = path.join(work, `secure-${++sequence}`);
  mkdirSync(root);
  return { root, secure };
}
function file(root, relative, body = "owned") {
  const p = path.join(root, relative);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, body);
}
const native = (name, fn) => test(name, { skip: !enabled }, fn);
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

native(
  "Android production policy preserves public fence/network retirement/receipts and exact prepare is idempotent",
  () => {
    const v = state(),
      p = prepared(v);
    for (const k of ["state", "networkRetirements", "receipts", "order"])
      assert.deepEqual(p[k], v[k]);
    assert.deepEqual(prepared(p), p);
    const bad = state();
    bad.debugRegistry = null;
    assert.equal(
      apply(bad, "prepare", current(bad)).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
    const dir = directory(),
      boot = run({ action: "bootstrap", value: bad, ...dir });
    assert.equal(boot.error, undefined);
    assert.equal(boot.value.debugRegistry.records.length, 0);
  },
);
native(
  "Android actual shared request schema and all exact fence fields reject wrong authority/type/extra",
  () => {
    const v = prepared();
    for (const key of Object.keys(v.state.fence)) {
      const i = owned(v, { owner });
      i.fence[key] =
        typeof i.fence[key] === "number"
          ? i.fence[key] + 1
          : key === "environment"
            ? "staging"
            : "wrong";
      assert.equal(apply(v, "register", i).error, "E_STALE_FENCE");
    }
    for (const key of ["generation", "revision"]) {
      const i = owned(v, { owner });
      i.fence[key] = true;
      assert.equal(apply(v, "register", i).error, "E_INVALID_REQUEST");
    }
    for (const key of [
      "appId",
      "installation",
      "environment",
      "accountId",
      "generation",
    ]) {
      const i = owned(v, { owner });
      i.identity[key] =
        key === "generation" ? 9 : key === "environment" ? "staging" : "wrong";
      assert.ok(apply(v, "register", i).error);
    }
    assert.equal(
      apply(v, "register", owned(v, { owner, unknown: "value" })).error,
      "E_INVALID_REQUEST",
    );
    assert.equal(
      apply(v, "register", owned(v, { owner, protocolVersion: true })).error,
      "E_INVALID_REQUEST",
    );
  },
);
native(
  "Android production owner and namespace registration plus stage/repair association are exact",
  () => {
    let v = registered();
    assert.equal(
      apply(
        v,
        "register",
        owned(v, { owner: { ...owner, sessionId: "wrong" } }),
      ).error,
      "E_DEBUG_OWNER",
    );
    assert.ok(
      apply(v, "register", owned(v, { owner, namespace: "debug/other/remote" }))
        .error,
    );
    const repair = {
      journal: "journals/debug-v2-r.json",
      stage: "staging/modules-debug-v2-s",
      target: `installed/debug/qr-1/remote/${"b".repeat(64)}`,
      quarantine: "quarantine/debug-v2-r",
    };
    assert.equal(apply(v, "repair", owned(v, repair)).error, "E_DEBUG_OWNER");
    v = good(v, "stage", owned(v, { stage: repair.stage }));
    v = good(v, "repair", owned(v, repair));
    assert.deepEqual(good(v, "repair", owned(v, repair)), v);
    assert.ok(
      apply(
        v,
        "repair",
        owned(v, { ...repair, quarantine: "quarantine/debug-v2-other" }),
      ).error,
    );
    assert.ok(
      apply(v, "stage", owned(v, { stage: "staging/modules-debug-legacy" }))
        .error,
    );
  },
);
native(
  "same realm restart remains retiring and fresh realm completes; old receipt and current owner isolation",
  () => {
    let v = registered();
    v = good(v, "executing", owned(v));
    const p = retired(v);
    assert.equal(
      run({ action: "complete", value: p.v, identity: p.target }).result,
      "restart-required",
    );
    p.v.state.fence.realmId = "realm-2";
    const done = run({ action: "complete", value: p.v, identity: p.target });
    assert.equal(done.result, "completed");
    assert.deepEqual(done.value.state.fence, p.v.state.fence);
    const next = done.value;
    next.state.phase = "authenticated";
    next.state.accountId = "B";
    next.state.expiresAt = 900000;
    next.state.cleanupPending = false;
    next.pending = null;
    v = registered(prepared(next));
    const dir = directory();
    file(dir.root, "installed/debug/qr-1/remote/new.bundle", "new-B");
    const old = run({ action: "plan", value: v, identity: p.target }).result;
    assert.equal(old.status, "completed");
    assert.equal(
      run({ action: "delete", value: v, record: old, ...dir }).result,
      true,
    );
    assert.equal(
      readFileSync(
        path.join(dir.root, "installed/debug/qr-1/remote/new.bundle"),
        "utf8",
      ),
      "new-B",
    );
    assert.equal(
      run({ action: "complete", value: v, identity: p.target }).result,
      "completed",
    );
  },
);
native(
  "noncompleted old identity prevents new namespace or owner rebinding, completed identity allows both",
  () => {
    const p = retired();
    p.v.state.phase = "authenticated";
    p.v.state.accountId = "B";
    p.v.state.expiresAt = 900000;
    p.v.state.cleanupPending = false;
    p.v.state.fence.realmId = "realm-2";
    p.v.pending = null;
    const next = prepared(p.v);
    assert.equal(
      apply(next, "register", owned(next, { owner })).error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      apply(
        next,
        "register",
        owned(next, {
          debugSessionId: "other",
          namespace: "debug/other/remote",
          owner,
        }),
      ).error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      apply(
        next,
        "register",
        owned(next, {
          debugSessionId: "other",
          namespace: "debug/other/remote",
          owner: { ...owner, sessionId: "new" },
        }),
      ).error,
      undefined,
    );
  },
);
native(
  "first exact gen0 empty cleanup is allowed; unknown authenticated previous mapping cannot be invented",
  () => {
    const initial = pending(state(null, 0));
    initial.v.debugRegistry = {
      schemaVersion: 2,
      records: [],
      handoffEscrow: null,
    };
    assert.equal(
      apply(initial.v, "begin", {
        protocolVersion: 2,
        identity: initial.target,
      }).error,
      undefined,
    );
    const unknown = pending(state("A", 3));
    assert.equal(
      apply(unknown.v, "begin", {
        protocolVersion: 2,
        identity: unknown.target,
      }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
    const wrong = { ...initial.target, generation: 1 };
    assert.equal(
      apply(initial.v, "begin", { protocolVersion: 2, identity: wrong }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
  },
);
native(
  "real production filesystem bootstrap rejects legacy namespaces, stage, quarantine, corrupt journals, symlink and opaque secure storage",
  () => {
    for (const entry of [
      "installed/debug/legacy/remote/a",
      "pointers/debug/legacy/remote/active.json",
      "staging/modules-debug-legacy/part",
      "quarantine/debug-legacy/a",
      "journals/invalid.json",
    ]) {
      const dir = directory();
      file(dir.root, entry);
      assert.equal(
        run({
          action: "inventory",
          value: { ...state(), debugRegistry: null },
          ...dir,
        }).error,
        "E_DEBUG_MIGRATION_REQUIRED",
      );
    }
    const dir = directory();
    mkdirSync(path.join(dir.root, "staging"));
    symlinkSync("/tmp", path.join(dir.root, "staging/modules-debug-v2-s"));
    assert.equal(
      run({
        action: "inventory",
        value: { ...state(), debugRegistry: null },
        ...dir,
      }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
    const sec = directory();
    file(sec.secure, "opaque.enc", "cipher");
    assert.equal(
      run({
        action: "inventory",
        value: { ...state(), debugRegistry: null },
        ...sec,
      }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
  },
);
native(
  "real production filesystem cleans exact registered paths and survives partial deletion while preserving formal files",
  () => {
    let v = registered();
    const repair = {
      journal: "journals/debug-v2-r.json",
      stage: "staging/modules-debug-v2-s",
      target: `installed/debug/qr-1/remote/${"b".repeat(64)}`,
      quarantine: "quarantine/debug-v2-r",
    };
    v = good(v, "stage", owned(v, { stage: repair.stage }));
    v = good(v, "repair", owned(v, repair));
    const p = retired(v),
      record = run({ action: "plan", value: p.v, identity: p.target }).result,
      dir = directory();
    file(dir.root, `${repair.target}/index.bundle`);
    file(dir.root, "pointers/debug/qr-1/remote/active.json", "{}");
    file(dir.root, `${repair.stage}/partial`);
    file(dir.root, `${repair.quarantine}/old`);
    file(
      dir.root,
      repair.journal,
      JSON.stringify({
        schemaVersion: 1,
        stage: repair.stage,
        target: repair.target,
        quarantine: repair.quarantine,
        phase: "isolated",
      }),
    );
    file(dir.root, "installed/formal/module/current", "keep");
    assert.equal(run({ action: "inventory", value: p.v, ...dir }).result, true);
    rmSync(path.join(dir.root, repair.stage), { recursive: true });
    assert.equal(
      run({ action: "delete", value: p.v, record, ...dir }).result,
      true,
    );
    assert.equal(existsSync(path.join(dir.root, repair.target)), false);
    assert.equal(existsSync(path.join(dir.root, repair.quarantine)), false);
    assert.equal(existsSync(path.join(dir.root, repair.journal)), false);
    assert.equal(
      readFileSync(
        path.join(dir.root, "installed/formal/module/current"),
        "utf8",
      ),
      "keep",
    );
    assert.equal(
      run({ action: "delete", value: p.v, record, ...dir }).result,
      true,
    );
    const unknown = directory();
    file(unknown.root, "installed/debug/unknown/remote/a");
    assert.equal(
      run({ action: "inventory", value: p.v, ...unknown }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
  },
);
function handoff(v) {
  const link =
    "foundation-debug://session?url=https%3A%2F%2Fdebug.test%2Fsession%3Ftoken%3Dfixture";
  return owned(v, {
    owner,
    link,
    digest: createHash("sha256").update(link).digest("hex"),
    expiresAt: 800000,
  });
}
function escrow() {
  let v = registered();
  v = good(v, "handoff", handoff(v));
  const p = pending(v, "restore");
  p.v = run({ action: "transition", value: p.v, kind: "begin" }).value;
  p.v = good(p.v, "begin", { protocolVersion: 2, identity: p.target });
  p.v.state.fence.realmId = "realm-2";
  p.v = run({ action: "complete", value: p.v, identity: p.target }).value;
  p.v.state.cleanupPending = false;
  return p;
}
native(
  "native restore escrow only survives same validated account and commits for one explicit consume",
  () => {
    const p = escrow();
    const candidate = { ...p.target, generation: p.v.state.fence.generation };
    p.v = good(p.v, "prepare", {
      protocolVersion: 2,
      identity: candidate,
      fence: p.v.state.fence,
    });
    assert.deepEqual(
      p.v.debugRegistry.handoffEscrow.eligibleIdentity,
      candidate,
    );
    p.v.state.phase = "authenticated";
    p.v.state.accountId = "A";
    p.v.state.expiresAt = 900000;
    p.v.pending = null;
    p.v = run({ action: "committed", value: p.v }).value;
    // Active prepare is idempotent and retains committed eligible escrow.
    p.v = prepared(p.v);
    assert.ok(p.v.debugRegistry.handoffEscrow);
    const consumed = apply(p.v, "consume", current(p.v, { owner }));
    assert.equal(consumed.handoff.namespace, "debug/qr-1/remote");
    assert.equal(consumed.value.debugRegistry.handoffEscrow, null);
    assert.equal(
      apply(consumed.value, "consume", current(consumed.value, { owner }))
        .handoff,
      null,
    );
    assert.equal(
      consumed.value.debugRegistry.records.at(-1).sessions[0].creatorRealmId,
      "realm-2",
    );
  },
);
native(
  "handoff mismatch account/ticket/expiry and fail/logout/new begin wipe escrow without secret receipt",
  () => {
    for (const change of ["account", "ticket", "expired"]) {
      const p = escrow();
      if (change === "ticket") p.v.pending.ticket = "other";
      const candidate = {
        ...p.target,
        generation: p.v.state.fence.generation,
        ...(change === "account" ? { accountId: "B" } : {}),
      };
      const out = apply(
        p.v,
        "prepare",
        { protocolVersion: 2, identity: candidate, fence: p.v.state.fence },
        { now: change === "expired" ? 900000 : 100000 },
      );
      assert.equal(out.value.debugRegistry.handoffEscrow, null);
    }
    const p = escrow();
    assert.equal(
      run({ action: "transition", value: p.v, kind: "fail" }).value
        .debugRegistry.handoffEscrow,
      null,
    );
    const next = pending(p.v, "restore");
    assert.equal(
      run({ action: "transition", value: next.v, kind: "begin" }).value
        .debugRegistry.handoffEscrow,
      null,
    );
    let v = good(registered(), "handoff", handoff(registered()));
    const logout = pending(v, "logout");
    assert.equal(
      run({ action: "transition", value: logout.v, kind: "begin" }).value
        .debugRegistry.handoffEscrow,
      null,
    );
  },
);
native(
  "registry rejects duplicate mapping/capacity/corruption and its canonical digest changes for producer metadata",
  () => {
    const v = registered(),
      before = run({ action: "digest", registry: v.debugRegistry }).result,
      next = good(
        v,
        "stage",
        owned(v, { stage: "staging/modules-debug-v2-s" }),
      );
    assert.notEqual(
      run({ action: "digest", registry: next.debugRegistry }).result,
      before,
    );
    const invalid = structuredClone(v.debugRegistry);
    invalid.records.push(structuredClone(invalid.records[0]));
    assert.ok(run({ action: "validate", registry: invalid }).error);
    const extra = structuredClone(v.debugRegistry);
    extra.secret = "unknown";
    assert.ok(run({ action: "validate", registry: extra }).error);
    const capacity = {
      schemaVersion: 2,
      records: Array.from({ length: 257 }, (_, generation) => ({
        identity: { ...identity(v), generation },
        status: "prepared",
        sessions: [],
      })),
      handoffEscrow: null,
    };
    assert.equal(
      run({ action: "validate", registry: capacity }).error,
      "E_DEBUG_CAPACITY",
    );
  },
);

native(
  "actual Android cleanup choreography rechecks the plan after module lock before deleting or cancelling rebound owners",
  () => {
    const p = retired();
    p.v.state.fence.realmId = "realm-2";
    const done = run({
      action: "complete",
      value: p.v,
      identity: p.target,
    }).value;
    done.state.phase = "authenticated";
    done.state.accountId = "B";
    done.state.expiresAt = 900000;
    done.state.cleanupPending = false;
    done.pending = null;
    const next = registered(prepared(done));
    for (const method of ["begin", "complete"]) {
      const dir = directory();
      file(dir.root, "installed/debug/qr-1/remote/current.bundle", "new-B");
      const out = run({
        action: "choreography",
        method,
        value: p.v,
        latest: next,
        identity: p.target,
        ...dir,
      });
      assert.equal(out.error, undefined);
      assert.equal(out.trace.includes("cancel-owned"), false);
      assert.equal(out.trace.includes("delete-owned"), false);
      assert.equal(
        readFileSync(
          path.join(dir.root, "installed/debug/qr-1/remote/current.bundle"),
          "utf8",
        ),
        "new-B",
      );
    }
    const fresh = directory();
    const cleanup = run({
      action: "choreography",
      method: "complete",
      value: p.v,
      identity: p.target,
      ...fresh,
    });
    assert.equal(cleanup.result.status, "completed");
    assert.deepEqual(cleanup.trace, [
      "module-lock",
      "delete-owned",
      "finalize-under-module",
    ]);
    const replay = run({
      action: "choreography",
      method: "complete",
      value: cleanup.ledger,
      identity: p.target,
      ...fresh,
    });
    assert.deepEqual(replay.trace, ["replay-without-module"]);
  },
);

native(
  "actual production native task snapshot cancels only captured object and never same owner/id replacement",
  () => {
    const out = run({ action: "snapshot" });
    assert.equal(out.error, undefined);
    assert.equal(out.retained, true);
    assert.equal(out.oldCancelled, 1);
    assert.equal(out.newCancelled, 0);
    assert.equal(out.newFinished, false);
  },
);

native(
  "explicit clear changes only exact handoff and stale digest/owner/fence cannot delete a newer handoff",
  () => {
    let v = registered();
    const h = handoff(v);
    v = good(v, "handoff", h);
    const input = owned(v, { owner, digest: h.digest });
    for (const bad of [
      { ...input, digest: "0".repeat(64) },
      { ...input, owner: { ...owner, sessionId: "wrong" } },
      {
        ...input,
        fence: { ...input.fence, revision: input.fence.revision + 1 },
      },
      { ...input, namespace: "debug/wrong/remote" },
      { ...input, unknown: "value" },
    ])
      assert.ok(apply(v, "clear", bad).error);
    const before = structuredClone(v);
    v = good(v, "clear", input);
    assert.equal(v.debugRegistry.records[0].sessions[0].handoff, null);
    for (const k of [
      "state",
      "pending",
      "networkRetirements",
      "receipts",
      "order",
    ])
      assert.deepEqual(v[k], before[k]);
    assert.deepEqual(good(v, "clear", input), v);
    const link = h.link + "-next",
      next = {
        ...h,
        link,
        digest: createHash("sha256").update(link).digest("hex"),
      };
    v = good(v, "handoff", next);
    assert.equal(apply(v, "clear", input).error, "E_DEBUG_OWNER");
    assert.equal(
      v.debugRegistry.records[0].sessions[0].handoff.digest,
      next.digest,
    );
  },
);
native(
  "completed old clear validates current fence and old owner then returns without touching rebound identity handoff",
  () => {
    const p = retired();
    p.v.state.fence.realmId = "realm-2";
    let v = run({ action: "complete", value: p.v, identity: p.target }).value;
    v.state.phase = "authenticated";
    v.state.accountId = "B";
    v.state.expiresAt = 900000;
    v.state.cleanupPending = false;
    v.pending = null;
    v = registered(prepared(v));
    const next = handoff(v);
    v = good(v, "handoff", next);
    const input = {
      protocolVersion: 2,
      identity: p.target,
      fence: structuredClone(v.state.fence),
      debugSessionId: "qr-1",
      moduleId: "remote",
      namespace: "debug/qr-1/remote",
      owner,
      digest: "a".repeat(64),
    };
    assert.deepEqual(good(v, "clear", input), v);
    assert.equal(
      apply(v, "clear", { ...input, owner: { ...owner, sessionId: "wrong" } })
        .error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      apply(v, "clear", { ...input, fence: { ...input.fence, revision: 0 } })
        .error,
      "E_STALE_FENCE",
    );
    const missing = {
      ...input,
      identity: { ...input.identity, generation: 1 },
    };
    assert.equal(
      apply(v, "clear", missing).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
  },
);
