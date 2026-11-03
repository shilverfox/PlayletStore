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
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { createHash } from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS === "1";
let work,
  binary,
  serial = 0;
function exec(command, args) {
  const r = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "foundation-ios-debug-"));
  binary = path.join(work, "policy");
  const source = path.join(work, "policy.mm");
  writeFileSync(
    source,
    String.raw`
#import "FoundationDebugIdentityRegistry.h"
static NSMutableDictionary *ledger(NSString *p){return [NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:p] options:NSJSONReadingMutableContainers error:nil];}
static void saveLedger(NSString *p,NSDictionary *s){FDCheck([FDJSON(s) writeToFile:p options:NSDataWritingAtomic error:nil],@"E_DEBUG_IDENTITY_UNAVAILABLE");int fd=open(p.fileSystemRepresentation,O_RDONLY|O_NOFOLLOW);FDCheck(fd>=0&&fsync(fd)==0,@"E_DEBUG_IDENTITY_UNAVAILABLE");close(fd);}
static NSDictionary *readPlan(NSString *p,NSDictionary *i){NSMutableDictionary *s=ledger(p);NSMutableDictionary *plan=[FDPlan(s,i,@"com.boilerplate") mutableCopy];if([plan[@"status"] isEqual:@"retiring"])plan[@"registry"]=s[@"debugRegistry"];return plan;}
int main(int argc,char **argv){@autoreleasepool{
 @try {
  NSData *data=[NSData dataWithContentsOfFile:@(argv[1])];NSMutableDictionary *r=[NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingMutableContainers error:nil];
  NSString *action=r[@"action"] ?: @"apply";NSMutableDictionary *s=r[@"state"];id result;
  if([action isEqual:@"apply"])result=FDApply(s,r[@"op"],r[@"input"],@"com.boilerplate",[r[@"now"] unsignedLongLongValue],[r[@"internal"] boolValue],[r[@"clean"] boolValue]);
  else if([action isEqual:@"plan"])result=FDPlan(s,r[@"input"],@"com.boilerplate");
  else if([action isEqual:@"finish"])result=FDFinish(s,r[@"input"],r[@"plan"],@"com.boilerplate");
  else if([action isEqual:@"transition"]){FDTransition(s,r[@"kind"],r[@"code"],r[@"input"],r[@"previous"],[r[@"now"] unsignedLongLongValue],@"com.boilerplate");result=@YES;}
  else if([action isEqual:@"validate"]){FDValidateRegistry(r[@"registry"]);result=@YES;}
  else if([action isEqual:@"domain"]){FDRegistryDomain(s,@"com.boilerplate");result=@YES;}
  else if([action isEqual:@"inventory"]||[action isEqual:@"delete"]){result=FDWithModuleLock(r[@"root"],^id{FDInventory(r[@"root"],r[@"registry"]);if([action isEqual:@"delete"])FDDeletePlan(r[@"root"],r[@"plan"]);return @YES;});}
  else if([action isEqual:@"serialized-wait"]){
   NSDictionary *stale=readPlan(r[@"ledger"],r[@"input"]);FDCheck([stale[@"status"] isEqual:@"retiring"],@"E_DEBUG_OWNER");puts("captured");fflush(stdout);
   result=FDWithCurrentCleanupPlan(r[@"root"],^NSDictionary *{return readPlan(r[@"ledger"],r[@"input"]);},[r[@"begin"] boolValue],^id(NSDictionary *current){
    if([r[@"begin"] boolValue]){FDCheck([@"cancelled" writeToFile:r[@"cancelLog"] atomically:YES encoding:NSUTF8StringEncoding error:nil],@"E_DEBUG_IDENTITY_UNAVAILABLE");return FDIdentityReceipt(r[@"input"][@"identity"],@"pending");}
    FDInventory(r[@"root"],current[@"registry"]);FDDeletePlan(r[@"root"],current);NSMutableDictionary *latest=ledger(r[@"ledger"]);NSDictionary *receipt=FDFinish(latest,r[@"input"],current,@"com.boilerplate");saveLedger(r[@"ledger"],latest);return receipt;
   });
  }
  else if([action isEqual:@"hold-complete-rebind"]){result=FDWithModuleLock(r[@"root"],^id{
   puts("locked");fflush(stdout);double end=NSProcessInfo.processInfo.systemUptime+2;while(![NSFileManager.defaultManager fileExistsAtPath:r[@"gate"]]){FDCheck(NSProcessInfo.processInfo.systemUptime<end,@"E_DEBUG_IDENTITY_UNAVAILABLE");usleep(1000);}
   NSDictionary *oldPlan=readPlan(r[@"ledger"],r[@"input"]);FDInventory(r[@"root"],oldPlan[@"registry"]);FDDeletePlan(r[@"root"],oldPlan);NSMutableDictionary *latest=ledger(r[@"ledger"]);FDFinish(latest,r[@"input"],oldPlan,@"com.boilerplate");saveLedger(r[@"ledger"],latest);
   NSDictionary *oldSession=oldPlan[@"record"][@"sessions"][0];latest[@"phase"]=@"authenticated";latest[@"accountId"]=@"B";latest[@"expiresAt"]=@900000;latest[@"pending"]=NSNull.null;latest[@"fence"][@"realmId"]=@"realm-2";
   NSMutableDictionary *cur=[@{@"protocolVersion":@2,@"identity":FDStateIdentity(latest,@"com.boilerplate"),@"fence":latest[@"fence"]} mutableCopy];FDApply(latest,@"prepareIdentity",cur,@"com.boilerplate",100000,YES,YES);
   for(NSString *k in @[@"debugSessionId",@"moduleId",@"namespace",@"owner"])cur[k]=oldSession[k];FDApply(latest,@"registerIdentitySession",cur,@"com.boilerplate",100000,YES,NO);saveLedger(r[@"ledger"],latest);
   NSString *newFile=FDPath(r[@"root"],r[@"newPath"]);FDCheck([NSFileManager.defaultManager createDirectoryAtPath:newFile.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil],@"E_DEBUG_IDENTITY_UNAVAILABLE");FDCheck([@"B-new-bytes" writeToFile:newFile atomically:YES encoding:NSUTF8StringEncoding error:nil],@"E_DEBUG_IDENTITY_UNAVAILABLE");return @YES;
  });}
  else if([action isEqual:@"reference-capture"]){
   NSDictionary *owner=@{@"moduleId":@"debug-host",@"sessionId":@"same-owner"};NSMutableDictionary *a=[@{@"requestId":@"same-request",@"owner":owner,@"cancelled":@NO}mutableCopy],*b=[a mutableCopy],*other=[@{@"requestId":@"unrelated",@"owner":@{@"moduleId":@"other",@"sessionId":@"other"},@"cancelled":@NO}mutableCopy];
   NSMutableDictionary *tasks=[@{@"same-request":a,@"unrelated":other}mutableCopy];NSArray *captured=FDCaptureOwnerObjects(tasks.allValues,@[owner],^NSDictionary *(id item){return item[@"owner"];});tasks[@"same-request"]=b;
   for(NSMutableDictionary *item in captured){item[@"cancelled"]=@YES;FDRemoveExactObject(tasks,item[@"requestId"],item);}
   FDCheck(captured.count==1&&captured[0]==a&&[a[@"cancelled"] boolValue]&&![b[@"cancelled"] boolValue]&&![other[@"cancelled"] boolValue]&&tasks[@"same-request"]==b,@"E_DEBUG_OWNER");result=@YES;
  }
  else if([action isEqual:@"hold"]){result=FDWithModuleLock(r[@"root"],^id{puts("locked");fflush(stdout);usleep(4500000);return @YES;});}
  else FDCheck(NO,@"E_INVALID_REQUEST");
  NSDictionary *out=s?@{@"state":s,@"result":result}:@{@"result":result};fwrite(FDJSON(out).bytes,1,FDJSON(out).length,stdout);
 }@catch(NSException *e){NSDictionary *out=@{@"error":e.reason ?: @"unknown"};NSData *outData=FDJSON(out);fwrite(outData.bytes,1,outData.length,stdout);}return 0;
}}
`,
  );
  exec("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-I",
    path.join(ROOT, "apps/mobile/ios/Boilerplate"),
    source,
    "-o",
    binary,
  ]);
}
function run(input) {
  prepare();
  const file = path.join(work, `${++serial}.json`);
  writeFileSync(
    file,
    JSON.stringify({ now: 100000, internal: true, clean: false, ...input }),
  );
  return JSON.parse(exec(binary, [file]));
}
function state(accountId = "A", generation = 4, realmId = "realm-1") {
  return {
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
    pending: null,
    debugRegistry: null,
    networkRetirements: ["a".repeat(64)],
    receipts: { retained: "opaque-existing-receipt" },
    order: ["retained"],
  };
}
function identity(s) {
  return {
    installation: s.fence.installation,
    appId: "com.boilerplate",
    environment: s.fence.environment,
    accountId: s.accountId,
    generation: s.fence.generation,
  };
}
function current(s, extra = {}) {
  return {
    protocolVersion: 2,
    identity: identity(s),
    fence: structuredClone(s.fence),
    ...extra,
  };
}
function owned(s, extra = {}) {
  return current(s, {
    debugSessionId: "qr-1",
    moduleId: "remote",
    namespace: "debug/qr-1/remote",
    ...extra,
  });
}
const owner = { moduleId: "debug-host", sessionId: "owner-1" };
function apply(s, op, input, extra = {}) {
  return run({ state: s, op, input, ...extra });
}
function good(s, op, input, extra) {
  const r = apply(s, op, input, extra);
  assert.equal(r.error, undefined, JSON.stringify(r));
  return r;
}
function prepared(s = state()) {
  return good(s, "prepareIdentity", current(s), { clean: true }).state;
}
function registered(s = prepared()) {
  return good(s, "registerIdentitySession", owned(s, { owner })).state;
}
function pending(s, intent = "switch") {
  const old = structuredClone(s);
  s = structuredClone(s);
  s.pending = {
    ticket: "ticket-1",
    intent,
    cleanupPrevious: old,
    acked: false,
    bootId: s.fence.bootId,
    realmId: s.fence.realmId,
  };
  s.phase = "transitioning";
  s.accountId = null;
  s.expiresAt = null;
  s.fence.generation++;
  s.fence.revision++;
  return { s, old, target: { protocolVersion: 2, identity: identity(old) } };
}
function retire(s) {
  const p = pending(s);
  return { ...p, s: good(p.s, "beginIdentityCleanup", p.target).state };
}
function root() {
  prepare();
  const p = path.join(work, `fs-${++serial}`);
  mkdirSync(p);
  return p;
}
function file(rootPath, relative, value) {
  const p = path.join(rootPath, relative);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, value);
}
const native = (name, fn) => test(name, { skip: !enabled }, fn);
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

native(
  "production iOS policy bootstraps only after inventory proof and preserves fence, network history and receipts",
  () => {
    const s = state(null, 0),
      before = structuredClone(s);
    assert.equal(
      apply(s, "prepareIdentity", current(s)).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
    const p = prepared(s);
    assert.deepEqual(p.fence, before.fence);
    assert.deepEqual(p.networkRetirements, before.networkRetirements);
    assert.deepEqual(p.receipts, before.receipts);
    assert.deepEqual(p.order, before.order);
    assert.deepEqual(good(p, "prepareIdentity", current(p)).state, p);
    const transition = pending(s);
    const boot = good(transition.s, "beginIdentityCleanup", transition.target, {
      clean: true,
    });
    assert.equal(boot.state.debugRegistry.records[0].status, "retiring");
    const nonInitial = pending(state("A", 3));
    assert.equal(
      apply(nonInitial.s, "beginIdentityCleanup", nonInitial.target, {
        clean: true,
      }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
  },
);
native(
  "all fence fields, numeric booleans, exact keys, binary app/account identity and internal creation are checked",
  () => {
    const s = prepared();
    for (const k of Object.keys(s.fence)) {
      const i = current(s);
      i.fence[k] = typeof i.fence[k] === "number" ? i.fence[k] + 1 : "wrong";
      assert.equal(
        apply(s, "registerIdentitySession", {
          ...owned(s, { owner }),
          fence: i.fence,
        }).error,
        "E_STALE_FENCE",
      );
    }
    for (const k of ["revision", "generation"]) {
      const z = prepared(state("A", 1));
      z.fence.revision = 1;
      const i = owned(z, { owner });
      i.fence[k] = true;
      assert.equal(
        apply(z, "registerIdentitySession", i).error,
        "E_INVALID_REQUEST",
      );
    }
    for (const k of [
      "appId",
      "installation",
      "environment",
      "accountId",
      "generation",
    ]) {
      const i = owned(s, { owner });
      i.identity[k] =
        k === "generation" ? 9 : k === "environment" ? "staging" : "other";
      assert.ok(apply(s, "registerIdentitySession", i).error);
    }
    assert.equal(
      apply(
        s,
        "registerIdentitySession",
        owned(s, { owner, secret: "forbidden" }),
      ).error,
      "E_INVALID_REQUEST",
    );
    assert.equal(
      apply(s, "registerIdentitySession", owned(s, { owner }), {
        internal: false,
      }).error,
      "E_DEBUG_IDENTITY_UNAVAILABLE",
    );
  },
);
native(
  "namespace and owner ownership, stage pre-registration and repair association fail closed",
  () => {
    let s = registered();
    assert.equal(
      apply(
        s,
        "registerIdentitySession",
        owned(s, { owner: { ...owner, sessionId: "wrong" } }),
      ).error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      apply(
        s,
        "registerIdentitySession",
        owned(s, { owner, namespace: "debug/other/remote" }),
      ).error,
      "E_DEBUG_OWNER",
    );
    for (const stage of [
      "staging/modules-debug-old",
      "../escape",
      "staging/modules-debug-v2-a/child",
      "staging/modules-debug-v2-a\n",
    ])
      assert.equal(
        apply(s, "registerIdentityStage", owned(s, { stage })).error,
        "E_DEBUG_OWNER",
      );
    const repair = {
      journal: "journals/debug-v2-repair1.json",
      stage: "staging/modules-debug-v2-stage1",
      target: `installed/debug/qr-1/remote/${"b".repeat(64)}`,
      quarantine: "quarantine/debug-v2-repair1",
    };
    assert.equal(
      apply(s, "registerIdentityRepair", owned(s, repair)).error,
      "E_DEBUG_OWNER",
    );
    s = good(
      s,
      "registerIdentityStage",
      owned(s, { stage: repair.stage }),
    ).state;
    const r = good(s, "registerIdentityRepair", owned(s, repair));
    assert.equal(r.result.journal, repair.journal);
    assert.deepEqual(
      good(r.state, "registerIdentityRepair", owned(r.state, repair)).state,
      r.state,
    );
    assert.equal(
      apply(
        s,
        "registerIdentityRepair",
        owned(s, { ...repair, quarantine: "quarantine/debug-v2-other" }),
      ).error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      apply(
        s,
        "registerIdentityRepair",
        owned(s, {
          ...repair,
          target: `installed/debug/other/remote/${"b".repeat(64)}`,
        }),
      ).error,
      "E_DEBUG_OWNER",
    );
  },
);
native(
  "same realm execution remains retired and restart-required; new realm completes without altering public fence",
  () => {
    let s = registered();
    s = good(s, "markIdentityExecuting", owned(s)).state;
    const p = retire(s),
      plan = run({ action: "plan", state: p.s, input: p.target }).result;
    assert.equal(plan.status, "restart-required");
    const no = run({ action: "finish", state: p.s, input: p.target, plan });
    assert.equal(no.result.status, "restart-required");
    assert.equal(no.state.debugRegistry.records[0].status, "retiring");
    p.s.fence.realmId = "realm-2";
    p.s.fence.bootId = "boot-2";
    const fresh = run({ action: "plan", state: p.s, input: p.target }).result;
    assert.equal(fresh.status, "retiring");
    const done = run({
      action: "finish",
      state: p.s,
      input: p.target,
      plan: fresh,
    });
    assert.equal(done.result.status, "completed");
    assert.deepEqual(done.state.fence, p.s.fence);
  },
);
native(
  "second remote execution in the same realm is rejected and retired identity cannot be prepared again",
  () => {
    let s = registered();
    s = good(s, "markIdentityExecuting", owned(s)).state;
    const other = owned(s, {
      debugSessionId: "qr-2",
      namespace: "debug/qr-2/remote",
      owner,
    });
    s = good(s, "registerIdentitySession", other).state;
    assert.equal(
      apply(
        s,
        "markIdentityExecuting",
        owned(s, { debugSessionId: "qr-2", namespace: "debug/qr-2/remote" }),
      ).error,
      "E_RESTART_REQUIRED",
    );
    const p = retire(s);
    p.s.phase = "authenticated";
    p.s.accountId = "A";
    p.s.expiresAt = 900000;
    p.s.pending = null;
    p.s.fence.generation = identity(s).generation;
    assert.equal(
      apply(p.s, "prepareIdentity", current(p.s)).error,
      "E_DEBUG_IDENTITY_RETIRED",
    );
  },
);
native(
  "real module FS inventory rejects unmapped legacy resources, corrupt journals and symlinks",
  () => {
    for (const relative of [
      "staging/modules-debug-old/file",
      "installed/debug/unknown/remote/file",
      "quarantine/debug-old/file",
      "journals/unknown.json",
    ]) {
      const p = root();
      file(p, relative, "unknown");
      assert.equal(
        run({ action: "inventory", root: p, registry: null }).error,
        "E_DEBUG_MIGRATION_REQUIRED",
      );
    }
    const p = root();
    mkdirSync(path.join(p, "staging"));
    symlinkSync("/tmp", path.join(p, "staging/modules-debug-v2-stage1"));
    const s = good(
      registered(),
      "registerIdentityStage",
      owned(state(), { stage: "staging/modules-debug-v2-stage1" }),
    ).state;
    assert.equal(
      run({ action: "inventory", root: p, registry: s.debugRegistry }).error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
  },
);
native(
  "real production FS cleanup removes only registered namespace/stage/repair with interrupted-delete replay",
  () => {
    let s = registered();
    const stage = "staging/modules-debug-v2-stage1",
      journal = "journals/debug-v2-repair1.json",
      target = `installed/debug/qr-1/remote/${"b".repeat(64)}`,
      quarantine = "quarantine/debug-v2-repair1";
    s = good(s, "registerIdentityStage", owned(s, { stage })).state;
    s = good(
      s,
      "registerIdentityRepair",
      owned(s, { stage, journal, target, quarantine }),
    ).state;
    const p = retire(s),
      plan = run({ action: "plan", state: p.s, input: p.target }).result,
      dir = root();
    file(dir, `${target}/index.bundle`, "owned");
    file(dir, "pointers/debug/qr-1/remote/active.json", "{}");
    file(dir, `${stage}/partial`, "partial");
    file(dir, `${quarantine}/old.bundle`, "old");
    file(
      dir,
      journal,
      JSON.stringify({
        schemaVersion: 1,
        stage,
        target,
        quarantine,
        phase: "isolated",
      }),
    );
    file(dir, "installed/formal/hash/index.bundle", "keep");
    assert.equal(
      run({ action: "inventory", root: dir, registry: p.s.debugRegistry })
        .result,
      true,
    );
    // Simulate a crash after one exact delete but before Session receipt save.
    rmSync(path.join(dir, stage), { recursive: true });
    assert.equal(
      run({ action: "delete", root: dir, registry: p.s.debugRegistry, plan })
        .result,
      true,
    );
    assert.equal(existsSync(path.join(dir, target)), false);
    assert.equal(existsSync(path.join(dir, journal)), false);
    assert.equal(
      readFileSync(
        path.join(dir, "installed/formal/hash/index.bundle"),
        "utf8",
      ),
      "keep",
    );
    assert.equal(
      run({ action: "delete", root: dir, registry: p.s.debugRegistry, plan })
        .result,
      true,
    );
    const done = run({ action: "finish", state: p.s, input: p.target, plan });
    assert.equal(done.result.status, "completed");
  },
);
native(
  "completed old receipt never deletes a freshly rebound same namespace and same owner scope",
  () => {
    const p = retire(registered()),
      plan = run({ action: "plan", state: p.s, input: p.target }).result;
    let s = run({ action: "finish", state: p.s, input: p.target, plan }).state;
    s.phase = "authenticated";
    s.accountId = "B";
    s.expiresAt = 900000;
    s.pending = null;
    s.fence.realmId = "realm-2";
    s = prepared(s);
    s = registered(s);
    const dir = root();
    file(dir, "installed/debug/qr-1/remote/current.bundle", "B-new-bytes");
    const oldPlan = run({ action: "plan", state: s, input: p.target }).result;
    assert.equal(oldPlan.status, "completed");
    assert.equal(
      run({ action: "finish", state: s, input: p.target, plan: oldPlan }).result
        .status,
      "completed",
    );
    assert.equal(
      readFileSync(
        path.join(dir, "installed/debug/qr-1/remote/current.bundle"),
        "utf8",
      ),
      "B-new-bytes",
    );
  },
);
native(
  "retiring old owner prevents another identity reusing namespace or owner before completion",
  () => {
    const p = retire(registered());
    let s = p.s;
    s.phase = "authenticated";
    s.accountId = "B";
    s.expiresAt = 900000;
    s.pending = null;
    s.fence.realmId = "realm-2";
    s = prepared(s);
    assert.equal(
      apply(s, "registerIdentitySession", owned(s, { owner })).error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      apply(
        s,
        "registerIdentitySession",
        owned(s, {
          debugSessionId: "qr-2",
          namespace: "debug/qr-2/remote",
          owner,
        }),
      ).error,
      "E_DEBUG_OWNER",
    );
  },
);
function handoffState() {
  let s = registered();
  const link =
      "foundation-debug://session?url=https%3A%2F%2Fdebug.invalid%2Fopaque-example",
    digest = createHash("sha256").update(link).digest("hex");
  s = good(
    s,
    "registerIdentityHandoff",
    owned(s, { owner, link, digest, expiresAt: 800000 }),
  ).state;
  return { s, link, digest };
}
function restoreCandidate(s, account = "A") {
  const p = pending(s, "restore");
  let r = run({
    action: "transition",
    state: p.s,
    kind: "begin",
    code: "OK",
    input: { intent: "restore" },
    previous: p.old,
  }).state;
  r = good(r, "beginIdentityCleanup", p.target).state;
  const plan = run({ action: "plan", state: r, input: p.target }).result;
  r = run({ action: "finish", state: r, input: p.target, plan }).state;
  r.pending.acked = true;
  const candidate = { ...identity(r), accountId: account };
  r = good(r, "prepareIdentity", { ...current(r), identity: candidate }).state;
  return { s: r, candidate, previous: structuredClone(r) };
}
native(
  "restore handoff is encrypted-ledger metadata eligible only after exact preCommit; consume is at most once",
  () => {
    const h = handoffState(),
      r = restoreCandidate(h.s);
    let s = r.s;
    assert.equal(s.debugRegistry.handoffEscrow.eligibleIdentity.accountId, "A");
    const previous = structuredClone(s),
      ticket = s.pending.ticket;
    s.phase = "authenticated";
    s.accountId = "A";
    s.expiresAt = 900000;
    s.pending = null;
    s.fence.revision++;
    s.fence.realmId = "realm-2";
    s = run({
      action: "transition",
      state: s,
      kind: "commit",
      code: "OK",
      input: { ticket, fence: previous.fence },
      previous,
    }).state;
    const p = good(s, "prepareIdentity", current(s));
    assert.equal(p.state.debugRegistry.handoffEscrow.link, h.link);
    s = p.state;
    const consumed = good(
      s,
      "consumeIdentityHandoff",
      current(s, { owner: { ...owner, sessionId: "new-owner" } }),
    );
    assert.equal(consumed.result.handoff.link, h.link);
    assert.equal(consumed.state.debugRegistry.handoffEscrow, null);
    assert.equal(
      good(
        consumed.state,
        "consumeIdentityHandoff",
        current(consumed.state, {
          owner: { ...owner, sessionId: "new-owner" },
        }),
      ).result.status,
      "empty",
    );
  },
);
native(
  "wrong digest, expiry, account, switch, fail and a new restore ticket never release an old link",
  () => {
    const h = handoffState();
    assert.equal(
      apply(
        h.s,
        "registerIdentityHandoff",
        owned(h.s, {
          owner,
          link: h.link,
          digest: "f".repeat(64),
          expiresAt: 800000,
        }),
      ).error,
      "E_INVALID_REQUEST",
    );
    assert.equal(
      apply(
        h.s,
        "registerIdentityHandoff",
        owned(h.s, {
          owner,
          link: h.link,
          digest: h.digest,
          expiresAt: 100000,
        }),
      ).error,
      "E_INVALID_REQUEST",
    );
    for (const account of ["B", null])
      assert.equal(
        restoreCandidate(h.s, account).s.debugRegistry.handoffEscrow,
        null,
      );
    const p = pending(h.s, "switch");
    assert.equal(
      run({
        action: "transition",
        state: p.s,
        kind: "begin",
        code: "OK",
        input: {},
        previous: p.old,
      }).state.debugRegistry.handoffEscrow,
      null,
    );
    let r = restoreCandidate(h.s).s;
    assert.equal(
      run({
        action: "transition",
        state: r,
        kind: "fail",
        code: "OK",
        input: {},
        previous: r,
      }).state.debugRegistry.handoffEscrow,
      null,
    );
    const next = pending(r, "restore");
    assert.equal(
      run({
        action: "transition",
        state: next.s,
        kind: "begin",
        code: "OK",
        input: {},
        previous: r,
      }).state.debugRegistry.handoffEscrow,
      null,
    );
    assert.equal(
      run({
        action: "transition",
        state: r,
        kind: "commit",
        code: "EXPIRED",
        input: { ticket: r.pending.ticket, fence: r.fence },
        previous: r,
      }).state.debugRegistry.handoffEscrow,
      null,
    );
  },
);
native(
  "retained records, sessions and stages have strict non-evicting capacity and schema guards",
  () => {
    let s = registered();
    for (let i = 1; i < 64; i++)
      s = good(
        s,
        "registerIdentitySession",
        owned(s, {
          debugSessionId: `qr-${i + 1}`,
          namespace: `debug/qr-${i + 1}/remote`,
          owner,
        }),
      ).state;
    assert.equal(
      apply(
        s,
        "registerIdentitySession",
        owned(s, {
          debugSessionId: "qr-65",
          namespace: "debug/qr-65/remote",
          owner,
        }),
      ).error,
      "E_DEBUG_CAPACITY",
    );
    s = registered();
    s.debugRegistry.records[0].sessions[0].stages = Array.from(
      { length: 256 },
      (_, i) => `staging/modules-debug-v2-${i}`,
    );
    assert.equal(
      apply(
        s,
        "registerIdentityStage",
        owned(s, { stage: "staging/modules-debug-v2-overflow" }),
      ).error,
      "E_DEBUG_CAPACITY",
    );
    const invalid = structuredClone(s.debugRegistry);
    invalid.records[0].sessions[0].unexpected = "secret";
    assert.ok(run({ action: "validate", registry: invalid }).error);
    const bad = structuredClone(s.debugRegistry);
    bad.records[0].identity.generation = true;
    assert.equal(
      run({ action: "validate", registry: bad }).error,
      "E_INVALID_REQUEST",
    );
  },
);
native(
  "full record capacity and corrupt cross-domain ledger metadata refuse admission without eviction",
  () => {
    let s = state();
    s.debugRegistry = {
      schemaVersion: 2,
      records: Array.from({ length: 256 }, (_, i) => ({
        identity: { ...identity(s), generation: i + 10 },
        status: "completed",
        sessions: [],
      })),
      handoffEscrow: null,
    };
    assert.equal(
      apply(s, "prepareIdentity", current(s)).error,
      "E_DEBUG_CAPACITY",
    );
    assert.equal(s.debugRegistry.records.length, 256);
    const p = registered();
    p.debugRegistry.records[0].identity.appId = "other.binary";
    assert.equal(
      run({ action: "domain", state: p }).error,
      "E_DEBUG_IDENTITY_UNAVAILABLE",
    );
  },
);
native(
  "unknown or mismatched repair resource blocks the whole delete plan and keeps owned bytes for retry",
  () => {
    let s = registered();
    const stage = "staging/modules-debug-v2-x";
    s = good(s, "registerIdentityStage", owned(s, { stage })).state;
    const p = retire(s),
      plan = run({ action: "plan", state: p.s, input: p.target }).result,
      dir = root();
    file(dir, `${stage}/partial`, "keep-retiring");
    file(
      dir,
      "journals/debug-v2-unknown.json",
      JSON.stringify({
        schemaVersion: 1,
        stage,
        target: `installed/debug/qr-1/remote/${"a".repeat(64)}`,
        quarantine: "quarantine/debug-v2-unknown",
        phase: "prepared",
      }),
    );
    assert.equal(
      run({ action: "delete", root: dir, registry: p.s.debugRegistry, plan })
        .error,
      "E_DEBUG_MIGRATION_REQUIRED",
    );
    assert.equal(
      readFileSync(path.join(dir, `${stage}/partial`), "utf8"),
      "keep-retiring",
    );
    assert.equal(p.s.debugRegistry.records[0].status, "retiring");
  },
);
native(
  "production module flock excludes concurrent mutation instead of copying an active directory",
  async () => {
    prepare();
    const dir = root(),
      request = path.join(work, "hold.json");
    writeFileSync(request, JSON.stringify({ action: "hold", root: dir }));
    const child = spawn(binary, [request], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    await new Promise((resolve, reject) => {
      child.stdout.once("data", resolve);
      child.once("error", reject);
    });
    const result = run({ action: "inventory", root: dir, registry: null });
    assert.equal(result.error, "E_DEBUG_IDENTITY_UNAVAILABLE");
    await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(
      run({ action: "inventory", root: dir, registry: null }).result,
      true,
    );
  },
);
native(
  "waiting old complete re-reads under the real process lock and cannot delete a rebound namespace",
  async () => {
    prepare();
    for (const begin of [false]) {
      const p = retire(registered()),
        dir = root(),
        ledger = path.join(dir, "host-model-ledger.json"),
        gate = path.join(dir, "continue"),
        cancelLog = path.join(dir, "cancelled-owner"),
        newPath = `installed/debug/qr-1/remote/${"b".repeat(64)}/index.bundle`;
      writeFileSync(ledger, JSON.stringify(p.s));
      file(
        dir,
        `installed/debug/qr-1/remote/${"a".repeat(64)}/index.bundle`,
        "A-old-bytes",
      );
      const launch = (data, signal) => {
        const request = path.join(work, `process-${++serial}.json`);
        writeFileSync(request, JSON.stringify(data));
        const child = spawn(binary, [request], {
          cwd: ROOT,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "",
          errors = "";
        let readyResolve, readyReject;
        const ready = new Promise((resolve, reject) => {
          readyResolve = resolve;
          readyReject = reject;
        });
        child.stdout.on("data", (chunk) => {
          output += chunk;
          if (output.includes(signal + "\n")) readyResolve();
        });
        child.stderr.on("data", (chunk) => (errors += chunk));
        const finished = new Promise((resolve, reject) => {
          child.once("error", (error) => {
            readyReject(error);
            reject(error);
          });
          child.once("exit", (code) => {
            if (code !== 0) {
              const error = Error(errors || output);
              readyReject(error);
              reject(error);
            } else {
              readyReject(Error("process exited before signal"));
              resolve(JSON.parse(output.slice(output.indexOf("\n") + 1)));
            }
          });
        });
        return { ready, finished };
      };
      const holder = launch(
        {
          action: "hold-complete-rebind",
          root: dir,
          ledger,
          gate,
          input: p.target,
          newPath,
        },
        "locked",
      );
      await holder.ready;
      const waiting = launch(
        {
          action: "serialized-wait",
          root: dir,
          ledger,
          input: p.target,
          begin,
          cancelLog,
        },
        "captured",
      );
      await waiting.ready;
      writeFileSync(gate, "continue");
      assert.equal((await holder.finished).result, true);
      assert.equal((await waiting.finished).result.status, "completed");
      assert.equal(
        readFileSync(path.join(dir, newPath), "utf8"),
        "B-new-bytes",
      );
      assert.equal(existsSync(cancelLog), false);
      const latest = JSON.parse(readFileSync(ledger, "utf8"));
      assert.equal(latest.debugRegistry.records[0].status, "completed");
      assert.equal(latest.debugRegistry.records[1].identity.accountId, "B");
      assert.deepEqual(
        latest.debugRegistry.records[1].sessions[0].owner,
        owner,
      );
    }
  },
);
native(
  "captured native task objects survive owner/requestId reuse and cancellation does not wait for module flock",
  async () => {
    prepare();
    const dir = root(),
      request = path.join(work, `hold-capture-${++serial}.json`);
    writeFileSync(request, JSON.stringify({ action: "hold", root: dir }));
    const child = spawn(binary, [request], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const done = new Promise((resolve, reject) => {
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(Error("lock holder failed")),
      );
      child.once("error", reject);
    });
    await new Promise((resolve, reject) => {
      child.stdout.once("data", resolve);
      child.once("error", reject);
    });
    const start = performance.now();
    assert.equal(run({ action: "reference-capture" }).result, true);
    assert.ok(
      performance.now() - start < 1000,
      "reference capture/cancel waited for module lock",
    );
    await done;
  },
);
native(
  "clear handoff is exact-owner/digest, idempotent and preserves public fence and other metadata",
  () => {
    const h = handoffState(),
      input = owned(h.s, { owner, digest: h.digest }),
      before = structuredClone(h.s);
    for (const wrong of [
      { owner: { ...owner, sessionId: "wrong" } },
      { digest: "f".repeat(64) },
      { namespace: "debug/wrong/remote" },
    ])
      assert.equal(
        apply(h.s, "clearIdentityHandoff", { ...input, ...wrong }).error,
        "E_DEBUG_OWNER",
      );
    const done = good(h.s, "clearIdentityHandoff", input);
    assert.equal(done.result.status, "cleared");
    assert.equal(done.state.debugRegistry.records[0].sessions[0].handoff, null);
    assert.deepEqual(done.state.fence, before.fence);
    assert.deepEqual(done.state.receipts, before.receipts);
    assert.deepEqual(
      good(done.state, "clearIdentityHandoff", input).state,
      done.state,
    );
    const nextLink = h.link + "-new",
      nextDigest = createHash("sha256").update(nextLink).digest("hex");
    const next = good(
      done.state,
      "registerIdentityHandoff",
      owned(done.state, {
        owner,
        link: nextLink,
        digest: nextDigest,
        expiresAt: 800000,
      }),
    ).state;
    assert.equal(
      apply(next, "clearIdentityHandoff", input).error,
      "E_DEBUG_OWNER",
    );
    assert.equal(
      next.debugRegistry.records[0].sessions[0].handoff.digest,
      nextDigest,
    );
  },
);
native(
  "completed old clear requires the latest full fence and cannot touch a fresh identity handoff",
  () => {
    const h = handoffState(),
      p = retire(h.s);
    p.s = run({
      action: "transition",
      state: p.s,
      kind: "begin",
      code: "OK",
      input: {},
      previous: p.old,
    }).state;
    const plan = run({ action: "plan", state: p.s, input: p.target }).result;
    let next = run({
      action: "finish",
      state: p.s,
      input: p.target,
      plan,
    }).state;
    next.phase = "authenticated";
    next.accountId = "B";
    next.expiresAt = 900000;
    next.pending = null;
    next.fence.realmId = "realm-2";
    next = registered(prepared(next));
    const value = h.link + "-B",
      digest = createHash("sha256").update(value).digest("hex");
    next = good(
      next,
      "registerIdentityHandoff",
      owned(next, { owner, link: value, digest, expiresAt: 800000 }),
    ).state;
    const old = {
      ...owned(h.s, { owner, digest: h.digest }),
      fence: next.fence,
    };
    const replay = good(next, "clearIdentityHandoff", old);
    assert.equal(replay.result.status, "cleared");
    assert.deepEqual(replay.state, next);
    assert.equal(
      apply(
        next,
        "clearIdentityHandoff",
        owned(h.s, { owner, digest: h.digest }),
      ).error,
      "E_STALE_FENCE",
    );
  },
);
native(
  "lost clear observer can retry without deleting a later handoff and failed persistence keeps original link",
  () => {
    const h = handoffState(),
      input = owned(h.s, { owner, digest: h.digest }),
      dir = root(),
      ledger = path.join(dir, "clear-observer-model.json");
    writeFileSync(ledger, JSON.stringify(h.s));
    // Before physical save failure: discard the private mutation; durable file is unchanged.
    const candidate = good(h.s, "clearIdentityHandoff", input);
    assert.equal(
      JSON.parse(readFileSync(ledger, "utf8")).debugRegistry.records[0]
        .sessions[0].handoff.digest,
      h.digest,
    );
    // Save succeeded but observer was lost: retry reads null and returns the same strict receipt.
    writeFileSync(ledger, JSON.stringify(candidate.state));
    const retry = good(
      JSON.parse(readFileSync(ledger, "utf8")),
      "clearIdentityHandoff",
      input,
    );
    assert.deepEqual(retry.result, candidate.result);
    assert.deepEqual(retry.state, candidate.state);
  },
);
native(
  "actual production Debug, Session and Network compile against the iOS SDK and React public headers",
  () => {
    prepare();
    const sdk = exec("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"]);
    for (const name of [
      "FoundationDebug",
      "FoundationSession",
      "FoundationNetwork",
    ])
      exec("xcrun", [
        "--sdk",
        "iphonesimulator",
        "clang++",
        "-std=c++20",
        "-fobjc-arc",
        "-fmodules",
        "-Wno-nullability-completeness",
        "-target",
        "arm64-apple-ios15.1-simulator",
        "-isysroot",
        sdk,
        "-I",
        "apps/mobile/ios/Pods/Headers/Public",
        "-I",
        "apps/mobile/ios/Pods/Headers/Public/React-Core",
        ...readdirSync("apps/mobile/ios/Pods/Headers/Public", { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .flatMap((entry) => ["-I", `apps/mobile/ios/Pods/Headers/Public/${entry.name}`]),
        "-F",
        "apps/mobile/ios/Pods/React-Core-prebuilt/React.xcframework/ios-arm64_x86_64-simulator",
        "-c",
        name === "FoundationNetwork" ? "packages/foundation-native-http/ios/FoundationNetwork.mm" : name === "FoundationSession" ? "packages/foundation-native-session/ios/FoundationSession.mm" : "apps/mobile/ios/Boilerplate/FoundationDebug.mm",
        "-o",
        path.join(work, `${name}.o`),
      ]);
  },
);
