// Compatibility/fault matrix: the immutable captured V2 Bridge consumer drives
// CURRENT native Store/Gate/Attach/WAL. Its refusal is the historical consumer
// behavior, not a claim that the current V3 Bridge is unavailable. Current V3
// Bridge startup/scanner behavior is verified by the separate installed App.
import test from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
} from "node:fs";
import path from "node:path";
const enabled = process.env.FOUNDATION_NATIVE_SCHEMA3_ATTACH_TESTS === "1";
process.env.FOUNDATION_NATIVE_SCHEMA3_ATTACH_ONLY = "1";
const { fixture, run, snapshot, asyncRun, untilFile, bounded } =
  await import("./android-candidate-enrollment-gate.test.mjs");
function t(name, fn) {
  test(
    "legacy captured V2 consumer / current native core: " + name,
    { skip: !enabled },
    fn,
  );
}
function enrolled() {
  const f = bounded();
  const r = run({ root: f.root, action: "enroll-publish", enabled: false });
  assert.equal(r.ok, true, JSON.stringify(r));
  return f;
}
function read(f) {
  const r = run({ root: f.root, action: "typed-read", enabled: false });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
}
function facts(value) {
  const v = structuredClone(value);
  delete v.state.fence;
  if (v.pending?.kind === "refresh") v.pending = null;
  return v;
}
function slots(f) {
  const root = path.join(f.root, "no-backup/foundation-session-v2");
  return readdirSync(root).filter(
    (n) =>
      n === "session-attach-prepare.enc" ||
      n.startsWith(".foundation-session-attach-"),
  );
}
for (const variant of [
  "authenticated",
  "anon",
  "expired",
  "refresh",
  "transition",
  "max-tokens",
]) {
  t(
    `actual typed attach ${variant} preserves exact credentials/transition/heads/receipts and remains unavailable`,
    () => {
      const f = enrolled();
      if (variant !== "authenticated")
        assert.equal(
          run({
            root: f.root,
            action: "typed-fixture",
            variant,
            enabled: false,
          }).ok,
          true,
        );
      const before = read(f);
      const r = run({ root: f.root, action: "typed-callers" });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.calls[0].code, "E_SESSION_UNAVAILABLE", JSON.stringify(r));
      assert.equal(r.calls[0].attached, false);
      assert.equal(r.calls[1].code, "E_SESSION_UNAVAILABLE");
      assert.equal(r.calls[1].hash, r.calls[0].hash);
      assert.equal(r.calls[2].code, "E_SESSION");
      assert.equal(r.calls[2].hash, r.calls[0].hash);
      assert.equal(
        r.payload.state.fence.revision,
        before.payload.state.fence.revision + 1,
      );
      assert.equal(
        r.payload.state.fence.generation,
        before.payload.state.fence.generation,
      );
      assert.deepEqual(facts(r.payload), facts(before.payload));
      assert.equal(r.floors.commit.version, before.floors.commit.version + 1);
      assert.deepEqual(r.floors.debug, before.floors.debug);
      assert.deepEqual(r.floors.network, before.floors.network);
      assert.deepEqual(slots(f), []);
    },
  );
}
t(
  "real same instance refuses new Boot while fresh instance commits exactly one native successor",
  () => {
    const f = enrolled();
    const before = read(f);
    const r = run({ root: f.root, action: "typed-callers", mode: "new-boot" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.calls[3].code, "E_SESSION");
    assert.equal(r.calls[4].code, "E_SESSION_UNAVAILABLE");
    assert.equal(
      r.payload.state.fence.revision,
      before.payload.state.fence.revision + 2,
    );
    assert.equal(r.calls[3].hash, r.calls[0].hash);
  },
);
for (const cut of [
  "attach-instance-reserved",
  "attach-instance-planned",
  "witness-temp-file-sync",
  "witness-temp-directory-sync",
  "witness-renamed",
  "witness-directory-sync",
  "wal:prepared",
  "wal:floor:commit",
  "wal:candidate",
  "wal:verified",
  "attach-inner-gc",
  "attach-witness-unlinked",
  "attach-witness-gc-directory-sync",
  "attach-instance-completed",
]) {
  t(
    `same native slot retries unknown ${cut} without a second candidate/revision`,
    () => {
      const f = enrolled();
      const before = read(f);
      const r = run({ root: f.root, action: "typed-callers", cut });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.calls[0].code, "E_SESSION");
      assert.equal(r.calls[1].code, "E_SESSION_UNAVAILABLE", JSON.stringify(r));
      assert.equal(r.calls[2].code, "E_SESSION");
      assert.equal(
        r.payload.state.fence.revision,
        before.payload.state.fence.revision + 1,
      );
      assert.deepEqual(facts(r.payload), facts(before.payload));
      assert.deepEqual(slots(f), []);
    },
  );
}
for (const cut of [
  "witness-temp-file-sync",
  "witness-renamed",
  "wal:prepared",
  "wal:floor:commit",
  "wal:candidate",
  "attach-inner-gc",
  "attach-witness-unlinked",
]) {
  t(
    `actual child SIGKILL ${cut} preserves exact old attempt then current Boot successor`,
    async () => {
      const f = enrolled();
      const before = read(f);
      const a = asyncRun({
        root: f.root,
        action: "typed-callers",
        cut,
        pause: true,
      });
      await untilFile(path.join(f.root, "test-cut-paused"));
      assert.equal(a.child.kill("SIGKILL"), true);
      assert.equal((await a.completion).signal, "SIGKILL");
      const hadWitness = slots(f).length > 0;
      const r = run({ root: f.root, action: "typed-callers" });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.calls[0].code, "E_SESSION_UNAVAILABLE", JSON.stringify(r));
      assert.equal(
        r.payload.state.fence.revision,
        before.payload.state.fence.revision +
          (hadWitness || cut === "attach-witness-unlinked" ? 2 : 1),
      );
      assert.deepEqual(facts(r.payload), facts(before.payload));
      assert.deepEqual(slots(f), []);
    },
  );
}
for (const kind of [
  "unknown",
  "version-bool",
  "fraction",
  "duplicate",
  "trailing",
  "utf8",
  "reuse-enrollment-tx",
  "before-refresh",
  "generation",
  "credential",
  "new-refresh",
  "transition-owner",
]) {
  t(
    `AEAD-authenticated invalid typed witness ${kind} blocks before recovery and preserves exact files`,
    () => {
      const f = enrolled();
      if (kind === "transition-owner")
        assert.equal(
          run({
            root: f.root,
            action: "typed-fixture",
            variant: "transition",
            enabled: false,
          }).ok,
          true,
        );
      const a = run({
        root: f.root,
        action: "typed-callers",
        cut: "witness-renamed",
        single: true,
      });
      assert.equal(a.calls[0].code, "E_SESSION");
      assert.equal(slots(f).length, 1);
      const forged = run({
        root: f.root,
        action: "typed-witness-forge",
        kind,
        enabled: false,
      });
      assert.equal(forged.ok, true, JSON.stringify(forged));
      const before = snapshot(f);
      const r = run({ root: f.root, action: "gate-noop" });
      assert.ok(r.error, JSON.stringify(r));
      assert.deepEqual(snapshot(f), before);
    },
  );
}
t(
  "unknown stale bytes are charged before first typed witness and zero candidate/floor mutation",
  () => {
    const f = enrolled();
    const before = read(f);
    const junk = path.join(
      f.root,
      "no-backup/foundation-session-v2/unrelated-owned-stale",
    );
    writeFileSync(junk, Buffer.alloc(16 * 1024 * 1024));
    const r = run({ root: f.root, action: "typed-callers", single: true });
    assert.equal(r.calls[0].code, "E_SESSION");
    assert.equal(r.calls[0].hash, before.floors.commit.digest);
    assert.deepEqual(slots(f), []);
    assert.deepEqual(read(f).floors, before.floors);
    assert.equal(readFileSync(junk).length, 16 * 1024 * 1024);
  },
);
t(
  "actual native phase planner hits 16MiB exact and rejects +1 with same encoded candidate",
  () => {
    const f = enrolled();
    const before = read(f);
    const r = run({ root: f.root, action: "typed-budget", enabled: false });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.exactPeak, 16777216);
    assert.equal(r.plusOneRejected, true);
    assert.equal(r.beforeHash, before.floors.commit.digest);
    assert.deepEqual(slots(f), []);
    assert.deepEqual(read(f).floors, before.floors);
  },
);
for (const mode of ["wrong-env", "wrong-boot"]) {
  t(
    `actual ${mode} after planned witness cannot recover or change another scope`,
    () => {
      const f = enrolled();
      const r = run({
        root: f.root,
        action: "typed-callers",
        cut: "witness-renamed",
        mode,
      });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.calls[0].code, "E_SESSION");
      assert.equal(r.calls[1].code, "E_SESSION");
      assert.equal(r.calls[1].hash, r.calls[0].hash);
      assert.equal(r.calls[1].witnessHash, r.calls[0].witnessHash);
      assert.equal(r.calls[2].code, "E_SESSION_UNAVAILABLE");
      assert.deepEqual(slots(f), []);
    },
  );
}
t(
  "eight actual native threads and two instance slots advance current Boot at most once",
  () => {
    const f = enrolled();
    const before = read(f);
    const r = run({
      root: f.root,
      action: "typed-callers",
      mode: "threads",
      single: true,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.calls.length, 8);
    assert.equal(
      r.calls.filter((c) => c.code === "E_SESSION_UNAVAILABLE").length,
      4,
    );
    assert.equal(r.calls.filter((c) => c.code === "E_SESSION").length, 4);
    assert.equal(
      r.payload.state.fence.revision,
      before.payload.state.fence.revision + 1,
    );
    assert.deepEqual(facts(r.payload), facts(before.payload));
  },
);
t(
  "short witness write retains partial evidence and never advances a native floor",
  () => {
    const f = enrolled();
    const before = read(f);
    writeFileSync(path.join(f.root, "test-short-write"), "synthetic");
    const r = run({ root: f.root, action: "typed-callers", single: true });
    assert.equal(r.calls[0].code, "E_SESSION");
    assert.deepEqual(read(f).floors, before.floors);
    assert.equal(r.calls[0].hash, before.floors.commit.digest);
    assert.equal(slots(f).length, 1);
    const snap = snapshot(f);
    const denied = run({ root: f.root, action: "gate-noop" });
    assert.ok(denied.error);
    assert.deepEqual(snapshot(f), snap);
  },
);
t(
  "actual native caller same planned ciphertext rejects +1 before write then commits exact16MiB",
  () => {
    const f = enrolled();
    const before = read(f);
    const r = run({ root: f.root, action: "typed-budget-commit" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.plusOneCode, "E_SESSION");
    assert.equal(r.exactCode, "E_SESSION_UNAVAILABLE");
    assert.equal(r.completed, true);
    assert.equal(r.rawReleased, true);
    assert.notEqual(r.targetHash, r.sourceHash);
    assert.equal(
      r.payload.state.fence.revision,
      before.payload.state.fence.revision + 1,
    );
    assert.deepEqual(slots(f), []);
    assert.deepEqual(facts(r.payload), facts(before.payload));
  },
);

for (const kind of [
  "isolation",
  "nested",
  "envelope-order",
  "envelope-benchmark",
  "raw",
  "key",
  "floor",
  "negative",
  "available",
  "names",
  "failure",
]) {
  t(
    `actual action memo ${kind} keeps fresh authority and isolates owned validation bytes`,
    () => {
      const f = enrolled();
      const prepared = run({
        root: f.root,
        action: "typed-callers",
        cut: "witness-renamed",
        single: true,
      });
      assert.equal(prepared.calls[0].code, "E_SESSION");
      const before = snapshot(f);
      const result = run({
        root: f.root,
        action: "typed-memo",
        kind,
        enabled: false,
      });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.memo.actualNativeMethods, true);
      assert.equal(result.memo.clearedAtActionEnd, true);
      assert.equal(result.memo.nextActionDoesFullShape, true);
      if (kind === "isolation") {
        assert.equal(result.memo.hitBodyStrictParses, 0);
        assert.equal(result.memo.hitFreshDecrypts, 1);
        assert.equal(result.memo.hitEnvelopeParses, 0);
        assert.equal(result.memo.hitEnvelopeCanonicals, 0);
        assert.equal(result.memo.hitEnvelopeDecodes, 0);
        assert.equal(result.memo.hitDynamicRechecks, 1);
        assert.equal(result.memo.typedTreeCopiesIsolated, true);
      }
      if (kind === "envelope-order") {
        assert.equal(result.memo.differentialErrorCases, 11);
        assert.equal(result.memo.wrongKindRejected, true);
      }
      if (kind === "nested")
        assert.equal(result.memo.instanceAndModeIsolated, true);
      if (kind === "envelope-benchmark")
        console.log(
          JSON.stringify({
            actualNativePureEnvelopeBenchmark:
              result.memo.pureTransformerBenchmark,
          }),
        );
      assert.deepEqual(snapshot(f), before);
    },
  );
}

for (const legacy of [true, false]) {
  t(
    `retained ${legacy ? "legacy head-only" : "versioned atomic"} enrollment WAL survives interruption with exact candidate`,
    () => {
      const f = fixture({ action: "init-first-zero" });
      for (const action of [
        "enroll-prepare",
        "enroll-bind",
        "enroll-publish",
      ]) {
        const r = run({ root: f.root, action, enabled: false });
        assert.equal(r.ok, true, JSON.stringify(r));
      }
      const prepared = run({
        root: f.root,
        action: "embedded-enroll-persist",
        legacy,
        cut: "witness-renamed",
        enabled: false,
      });
      assert.ok(prepared.error, JSON.stringify(prepared));
      const witness = run({
        root: f.root,
        action: "embedded-enroll-witness",
        enabled: false,
      });
      assert.equal(witness.ok, true, JSON.stringify(witness));
      assert.equal(
        witness.requestKind,
        legacy
          ? "native-embedded-domain-command"
          : "native-embedded-domain-enrollment",
      );
      assert.equal(witness.nativeEntry, !legacy);
      assert.equal(witness.headCoverage, true);
      assert.notEqual(prepared.hash, witness.candidateHash);
      const recovered = run({
        root: f.root,
        action: "embedded-enroll-recover",
        enabled: false,
      });
      assert.equal(recovered.ok, true, JSON.stringify(recovered));
      assert.equal(recovered.hash, witness.candidateHash);
      assert.equal(recovered.nativeEntry, !legacy);
      assert.equal(recovered.headCoverage, true);
      assert.equal(recovered.businessWitness, false);
      const replay = run({
        root: f.root,
        action: "embedded-enroll-recover",
        enabled: false,
      });
      assert.equal(replay.ok, true, JSON.stringify(replay));
      assert.equal(replay.hash, witness.candidateHash);
      assert.equal(replay.nativeEntry, !legacy);
    },
  );
}

for (const cut of [
  "witness-renamed",
  "wal:prepared",
  "wal:floor:debug",
  "wal:floor:commit",
  "wal:candidate",
  "attach-inner-gc",
]) {
  t(
    `Debug finish-confirm existing encrypted WAL exact recovery at ${cut}`,
    () => {
      const f = fixture({ action: "init-first-zero" });
      for (const action of ["enroll-prepare", "enroll-bind", "enroll-publish"])
        assert.equal(run({ root: f.root, action, enabled: false }).ok, true);
      const setup = run({
        root: f.root,
        action: "debug-cleanup-wal",
        operation: "setup",
        enabled: false,
      });
      assert.equal(setup.ok, true, JSON.stringify(setup));
      assert.equal(setup.cleanup.proof, null);
      assert.equal(setup.cleanup.head.live[0].status, "retiring");
      const beforeRevision = setup.cleanup.head.revision;
      const stopped = run({
        root: f.root,
        action: "debug-cleanup-wal",
        operation: "combined",
        cut,
        enabled: false,
      });
      assert.ok(stopped.error, JSON.stringify(stopped));
      const witness = run({
        root: f.root,
        action: "debug-cleanup-wal",
        operation: "witness",
        enabled: false,
      });
      assert.equal(witness.ok, true, JSON.stringify(witness));
      assert.equal(witness.cleanup.requestKind, "native-cleanup-confirmation");
      const recovered = run({
        root: f.root,
        action: "debug-cleanup-wal",
        operation: "recover",
        enabled: false,
      });
      assert.equal(recovered.cleanup.activeHash, witness.cleanup.candidateHash);
      assert.equal(recovered.ok, true, JSON.stringify(recovered));
      assert.equal(recovered.cleanup.head.live[0].status, "completed");
      assert.equal(recovered.cleanup.head.revision, beforeRevision + 1);
      assert.equal(
        recovered.cleanup.proof.headRevision,
        recovered.cleanup.head.revision,
      );
      assert.equal(recovered.cleanup.proof.basis, "physical");
      assert.equal(recovered.cleanup.businessWitness, false);
      const again = run({
        root: f.root,
        action: "debug-cleanup-wal",
        operation: "recover",
        enabled: false,
      });
      assert.deepEqual(again.cleanup, recovered.cleanup);
    },
  );
}

t(
  `old split Debug finish WAL remains recoverable before its separate confirmation`,
  () => {
    const f = fixture({ action: "init-first-zero" });
    for (const action of ["enroll-prepare", "enroll-bind", "enroll-publish"])
      assert.equal(run({ root: f.root, action, enabled: false }).ok, true);
    const setup = run({
      root: f.root,
      action: "debug-cleanup-wal",
      operation: "setup",
      enabled: false,
    });
    assert.equal(setup.ok, true, JSON.stringify(setup));
    const stopped = run({
      root: f.root,
      action: "debug-cleanup-wal",
      operation: "split-finish",
      cut: "witness-renamed",
      enabled: false,
    });
    assert.ok(stopped.error, JSON.stringify(stopped));
    const witness = run({
      root: f.root,
      action: "debug-cleanup-wal",
      operation: "witness",
      enabled: false,
    });
    assert.equal(witness.ok, true, JSON.stringify(witness));
    assert.equal(witness.cleanup.requestKind, "native-embedded-domain-command");
    const recovered = run({
      root: f.root,
      action: "debug-cleanup-wal",
      operation: "recover",
      enabled: false,
    });
    assert.equal(recovered.cleanup.activeHash, witness.cleanup.candidateHash);
    assert.equal(recovered.ok, true, JSON.stringify(recovered));
    assert.equal(recovered.cleanup.head.live[0].status, "completed");
    assert.equal(recovered.cleanup.proof, null);
    const confirmed = run({
      root: f.root,
      action: "debug-cleanup-wal",
      operation: "confirmation",
      enabled: false,
    });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
    assert.deepEqual(confirmed.cleanup.head, recovered.cleanup.head);
    assert.equal(
      confirmed.cleanup.proof.headRevision,
      recovered.cleanup.head.revision,
    );
  },
);
