import test from "node:test";
import { observationClockSample } from "./accept-managed-host.mjs";
import { createHash } from "node:crypto";
import { canonicalJson } from "../foundation-module-runtime/src/index.ts";
import assert from "node:assert/strict";
import {
  parseArguments,
  decodeState,
  validateUpgradeReport,
  validateMandatory,
  validateCompatible,
  androidModules,
  runAcceptance,
} from "./accept-host-upgrade.mjs";
const scope = {
    appId: "foundation-diagnostic",
    environment: "development",
    channel: "internal",
  },
  releaseId = "r-" + "a".repeat(64),
  runtimeId = "android:sha256:" + "b".repeat(64);
const options = {
  scope,
  runtimeId,
  platform: "android",
  mode: "mandatory",
  launch: "upgrade",
  stopBefore: "yes",
  output: "artifacts/synthetic-protocol-only",
  expectedAction: "any",
  timeoutMs: 2000,
};
const copy = structuredClone;
function fixture() {
  const record = {
    ...scope,
    releaseId,
    platform: "android",
    runtimeId,
    generation: 7,
    artifacts: ["demo_a", "demo_b"].map((moduleId) => ({
      manifest: { moduleId, platform: "android", runtimeId },
    })),
  };
  const baseline = {
    boot: {
      schemaVersion: 1,
      revision: 10,
      binaryId: "binary-stable",
      bootId: "before-boot",
      hostPending: false,
      hostFailures: 0,
      releasePending: null,
      policyCancellation: null,
      releaseFailures: {},
    },
    combo: {
      schemaVersion: 1,
      revision: 20,
      maxGeneration: 7,
      current: releaseId,
      previous: null,
      candidate: null,
      launching: null,
      records: { [releaseId]: record },
    },
  };
  const mandatory = copy(baseline);
  mandatory.boot.revision += 2;
  mandatory.boot.bootId = "mandatory-boot";
  const compatible = copy(baseline);
  compatible.boot.revision += 4;
  compatible.boot.bootId = "compatible-boot";
  compatible.combo.revision += 2;
  const report = {
    schemaVersion: 1,
    completed: true,
    observedAt: 120,
    platform: "android",
    actualBinaryVersion: "1.0",
    actualBinaryBuild: "1",
    installedUpgradeClaim: false,
    dispatchedWork: 0,
    rejectedEntries: 1,
    snapshot: {
      phase: "mandatory",
      canEnterModules: false,
      action: "idle",
      revision: 1,
    },
  };
  const healthy = (n) => ({
    health: [
      {
        release: releaseId,
        platform: "android",
        generation: 7,
        outcome: "healthy",
        launches: n,
      },
    ],
  });
  return { baseline, mandatory, compatible, report, healthy };
}
const raw = (state) => [
  JSON.stringify({
    payload: JSON.stringify(state.boot),
    tag: Buffer.alloc(32).toString("base64"),
  }),
  state.combo === null
    ? null
    : JSON.stringify({
        state: state.combo,
        seal: "explicit-synthetic-test-seal",
      }),
];
const none = '<hierarchy><node text="需要升级应用" /></hierarchy>',
  both =
    '<hierarchy><node content-desc="module-a"/><node text="Module B · independent bundle · v1"/></hierarchy>';
test("requires explicit OS effects, contained output, read-only observe and fresh since", () => {
  assert.equal(
    parseArguments([
      "--platform",
      "android",
      "--mode",
      "mandatory",
      "--output",
      "artifacts/ok",
      "--launch",
      "upgrade",
      "--stop-before",
      "yes",
    ]).mode,
    "mandatory",
  );
  assert.equal(
    parseArguments([
      "--platform",
      "ios",
      "--mode",
      "observe",
      "--output",
      "artifacts/observe",
      "--launch",
      "none",
      "--stop-before",
      "no",
      "--since",
      "100",
      "--expected-action",
      "opened",
    ]).since,
    100,
  );
  for (const tail of [
    ["--launch", "none", "--stop-before", "no"],
    ["--launch", "upgrade", "--stop-before", "no"],
    [
      "--launch",
      "upgrade",
      "--stop-before",
      "yes",
      "--output",
      "artifacts/again",
    ],
  ])
    assert.throws(() =>
      parseArguments([
        "--platform",
        "android",
        "--mode",
        "mandatory",
        "--output",
        "artifacts/ok",
        ...tail,
      ]),
    );
  assert.throws(() =>
    parseArguments([
      "--platform",
      "ios",
      "--mode",
      "observe",
      "--output",
      "artifacts/../escape",
      "--launch",
      "none",
      "--stop-before",
      "no",
      "--since",
      "100",
    ]),
  );
});
test("mandatory uses real-schema unchanged shared bytes + exactly coldboot/hostReady native writes and no new service outcome", () => {
  const f = fixture();
  validateUpgradeReport(f.report, options, 100);
  const before = raw(f.baseline),
    after = raw(f.mandatory);
  const checks = validateMandatory(
    f.report,
    decodeState(before),
    decodeState(after),
    before,
    after,
    f.healthy(1),
    f.healthy(1),
    options,
  );
  assert.equal(checks.admissionProbeIsBundleExecution, false);
  const absent = copy(f.baseline);
  absent.combo = null;
  const absentAfter = copy(f.mandatory);
  absentAfter.combo = null;
  validateMandatory(
    f.report,
    decodeState(raw(absent)),
    decodeState(raw(absentAfter)),
    raw(absent),
    raw(absentAfter),
    f.healthy(0),
    f.healthy(0),
    options,
  );
});
test("mandatory rejects transient native launch/outcome writes even if pending has since cleared, changed shared bytes and false counters", () => {
  const f = fixture(),
    before = raw(f.baseline);
  for (const mutate of [
    (v) => v.boot.revision++,
    (v) => (v.boot.releasePending = { launchId: "new" }),
    (v) => (v.boot.binaryId = "new-binary"),
    (v) => v.combo.revision++,
    (v) => (v.boot.releaseFailures[releaseId] = { count: 1, updatedAt: 120 }),
  ]) {
    const bad = copy(f.mandatory);
    mutate(bad);
    assert.throws(() =>
      validateMandatory(
        f.report,
        f.baseline,
        bad,
        before,
        raw(bad),
        f.healthy(1),
        f.healthy(1),
        options,
      ),
    );
  }
  assert.throws(() =>
    validateMandatory(
      { ...f.report, dispatchedWork: 1 },
      f.baseline,
      f.mandatory,
      before,
      raw(f.mandatory),
      f.healthy(1),
      f.healthy(1),
      options,
    ),
  );
  assert.throws(() =>
    validateMandatory(
      f.report,
      f.baseline,
      f.mandatory,
      before,
      raw(f.mandatory),
      f.healthy(1),
      f.healthy(2),
      options,
    ),
  );
});
test("compatible requires actual whole current A+B at expected runtime plus native health and fresh server healthy", () => {
  const f = fixture(),
    report = {
      ...f.report,
      dispatchedWork: 1,
      rejectedEntries: 0,
      snapshot: {
        ...f.report.snapshot,
        phase: "optional",
        canEnterModules: true,
      },
    };
  const checks = validateCompatible(
    report,
    f.baseline,
    f.compatible,
    f.healthy(1),
    f.healthy(2),
    options,
  );
  assert.deepEqual(checks.modules, ["demo_a", "demo_b"]);
  for (const mutate of [
    (v) => v.combo.records[releaseId].artifacts.pop(),
    (v) => (v.combo.records[releaseId].runtimeId = "wrong"),
    (v) => (v.combo.records[releaseId].environment = "production"),
    (v) => (v.combo.launching = { id: "pending" }),
    (v) => v.boot.revision--,
    (v) => (v.combo.maxGeneration = 6),
  ]) {
    const bad = copy(f.compatible);
    mutate(bad);
    assert.throws(() =>
      validateCompatible(
        report,
        f.baseline,
        bad,
        f.healthy(1),
        f.healthy(2),
        options,
      ),
    );
  }
  assert.throws(() =>
    validateCompatible(
      report,
      f.baseline,
      f.compatible,
      f.healthy(2),
      f.healthy(2),
      options,
    ),
  );
});
test("native view classifier distinguishes actual demo components from textual config mentions and requires XML hierarchy", () => {
  assert.deepEqual(androidModules(none), { a: false, b: false });
  assert.deepEqual(androidModules(both), { a: true, b: true });
  assert.deepEqual(
    androidModules(
      '<hierarchy><node text="disabledModules: demo_a demo_b"/></hierarchy>',
    ),
    { a: false, b: false },
  );
  assert.throws(() => androidModules("Module A"));
});
test("OS-open observation requires fresh actual action, never claims installation or bundle execution", () => {
  const f = fixture();
  assert.throws(() =>
    validateUpgradeReport(
      { ...f.report, observedAt: 10000 },
      options,
      100,
      150,
    ),
  );
  assert.throws(() =>
    validateUpgradeReport({ ...f.report, observedAt: 99 }, options, 100),
  );
  assert.throws(() =>
    validateUpgradeReport(
      { ...f.report, installedUpgradeClaim: true },
      options,
      100,
    ),
  );
  assert.throws(() =>
    validateUpgradeReport(
      f.report,
      { ...options, expectedAction: "opened" },
      100,
    ),
  );
  assert.equal(
    validateUpgradeReport(
      { ...f.report, snapshot: { ...f.report.snapshot, action: "opened" } },
      { ...options, expectedAction: "opened" },
      100,
    ).installedUpgradeClaim,
    false,
  );
});
function ioFixture(f, mode) {
  let stage = "before",
    now = 100;
  const events = [],
    exports = new Map();
  return {
    events,
    exports,
    io: {
      now: () => now,
      sampleObservationClock: async () =>
        observationClockSample("android", now, now, now),
      sleep: async (ms) => {
        now += ms;
      },
      readLedgers: async () =>
        raw(
          stage === "before"
            ? f.baseline
            : mode === "mandatory"
              ? f.mandatory
              : f.compatible,
        ),
      health: async () =>
        f.healthy(stage === "before" || mode === "mandatory" ? 1 : 2),
      report: async () =>
        mode === "mandatory"
          ? f.report
          : {
              ...f.report,
              dispatchedWork: 1,
              rejectedEntries: 0,
              snapshot: {
                ...f.report.snapshot,
                phase: "current",
                canEnterModules: true,
              },
            },
      save: async (name, value) => {
        events.push("save:" + name);
        exports.set(name, value);
      },
      saveRaw: async (name, value) => {
        events.push("raw:" + name);
        exports.set(name, value);
      },
      stop: async () => {
        events.push("stop");
      },
      launch: async () => {
        events.push("launch");
        stage = "after";
        now = 120;
      },
      capture: async () => {
        events.push("capture");
        return mode === "mandatory" ? none : both;
      },
    },
  };
}
test("cold orchestrator reads baseline before explicit stop/launch and accepts exact native/shared/service/view evidence", async () => {
  for (const mode of ["mandatory", "compatible"]) {
    const f = fixture(),
      m = ioFixture(f, mode);
    const result = await runAcceptance({ ...options, mode }, m.io);
    assert.equal(result.passed, true);
    assert.ok(
      m.events.indexOf("raw:baseline-boot.raw.json") < m.events.indexOf("stop"),
    );
    assert.ok(m.events.indexOf("stop") < m.events.indexOf("launch"));
    assert.equal(result.downloadHttpCountVerified, false);
    assert.equal(result.externalMacVerification, false);
    assert.equal(result.checks.actualAndroidView, true);
  }
});
test("read-only observe exports fresh OS action without launching/killing and visible wrong module is a terminal evidence failure", async () => {
  const f = fixture(),
    m = ioFixture(f, "mandatory");
  m.io.report = async () => ({
    ...f.report,
    snapshot: { ...f.report.snapshot, action: "opened" },
  });
  const result = await runAcceptance(
    {
      ...options,
      mode: "observe",
      since: 100,
      launch: "none",
      stopBefore: "no",
      expectedAction: "opened",
    },
    m.io,
  );
  assert.equal(result.osOpenedNotInstalled, true);
  assert.ok(!m.events.includes("stop") && !m.events.includes("launch"));
  const bad = ioFixture(f, "mandatory");
  bad.io.capture = async () => both;
  await assert.rejects(
    runAcceptance(options, bad.io),
    /actual-module-view-visible-under-mandatory/,
  );
});

test("read-only observation still exports actual action while service is offline, without claiming health evidence", async () => {
  const f = fixture(),
    m = ioFixture(f, "mandatory");
  m.io.health = async () => {
    throw Error("offline");
  };
  const result = await runAcceptance(
    {
      ...options,
      mode: "observe",
      since: 100,
      launch: "none",
      stopBefore: "no",
    },
    m.io,
  );
  assert.equal(result.passed, true);
  assert.equal(result.checks.serviceHealthObserved, false);
  assert.deepEqual(m.exports.get("final-health"), {
    unavailable: true,
    errorCode: "service-health-unavailable",
  });
  assert.ok(!m.events.includes("stop") && !m.events.includes("launch"));
});

function withHealth(f) {
  const scopeKey = createHash("sha256")
    .update(canonicalJson(scope))
    .digest("hex");
  const proof = (bootId, id = "historical-healthy") => ({
    kind: "healthy",
    scopeKey,
    releaseId,
    id,
    generation: 7,
    bootId,
    status: "acknowledged",
  });
  f.baseline.boot.healthCommit = proof("old-boot");
  f.baseline.combo.healthCommit = null;
  f.mandatory.boot.healthCommit = copy(f.baseline.boot.healthCommit);
  f.mandatory.combo.healthCommit = null;
  f.compatible.boot.revision = f.baseline.boot.revision + 5;
  f.compatible.boot.healthCommit = proof(
    f.compatible.boot.bootId,
    "cold-healthy",
  );
  f.compatible.combo.healthCommit = null;
  return f;
}
test("B13 compatible uses exactly five native writes and requires exact current-boot acknowledged healthy proof", () => {
  const f = withHealth(fixture()),
    report = {
      ...f.report,
      dispatchedWork: 1,
      snapshot: {
        ...f.report.snapshot,
        phase: "optional",
        canEnterModules: true,
      },
    };
  validateCompatible(
    report,
    decodeState(raw(f.baseline)),
    decodeState(raw(f.compatible)),
    f.healthy(1),
    f.healthy(2),
    options,
  );
  for (const mutation of [
    (v) => v.boot.revision++,
    (v) => v.boot.revision--,
    (v) => (v.boot.healthCommit = null),
    (v) => delete v.boot.healthCommit,
    (v) => (v.boot.healthCommit.kind = "cancelled"),
    (v) => (v.boot.healthCommit.status = "pending"),
    (v) => (v.boot.healthCommit.scopeKey = "c".repeat(64)),
    (v) => (v.boot.healthCommit.releaseId = "r-" + "c".repeat(64)),
    (v) => (v.boot.healthCommit.generation = 8),
    (v) => (v.boot.healthCommit.bootId = "old-boot"),
    (v) =>
      (v.combo.healthCommit = { ...v.boot.healthCommit, status: "pending" }),
  ]) {
    const bad = copy(f.compatible);
    mutation(bad);
    assert.throws(() =>
      validateCompatible(
        report,
        f.baseline,
        bad,
        f.healthy(1),
        f.healthy(2),
        options,
      ),
    );
  }
});
test("B13 mandatory preserves all prior acknowledged health facts byte-for-fact without clearing or rewriting origin", () => {
  const f = withHealth(fixture());
  validateMandatory(
    f.report,
    f.baseline,
    f.mandatory,
    raw(f.baseline),
    raw(f.mandatory),
    f.healthy(1),
    f.healthy(1),
    options,
  );
  for (const mutation of [
    (v) => (v.boot.healthCommit = null),
    (v) => delete v.boot.healthCommit,
    (v) => (v.boot.healthCommit.bootId = v.boot.bootId),
    (v) => (v.boot.healthCommit.id = "rewritten-id"),
    (v) => (v.boot.healthCommit.status = "pending"),
    (v) =>
      (v.combo.healthCommit = { ...v.boot.healthCommit, status: "pending" }),
  ]) {
    const bad = copy(f.mandatory);
    mutation(bad);
    assert.throws(() =>
      validateMandatory(
        f.report,
        f.baseline,
        bad,
        raw(f.baseline),
        raw(bad),
        f.healthy(1),
        f.healthy(1),
        options,
      ),
    );
  }
});

test("Android device 676ms slower than host uses sampled native report threshold and records both domains", async () => {
  const f = fixture(),
    m = ioFixture(f, "compatible"),
    nativeNow = m.io.now;
  m.io.now = () => nativeNow() + 676;
  m.io.sampleObservationClock = async () =>
    observationClockSample("android", nativeNow(), m.io.now(), m.io.now());
  const result = await runAcceptance({ ...options, mode: "compatible" }, m.io);
  assert.equal(result.passed, true);
  assert.equal(result.startedAtHost, 776);
  assert.equal(result.observationStartedAtNative, 100);
  assert.equal(result.clockEvidence.samples[0].offsetWindow.lower, -676);
  assert.equal(result.clockEvidence.samples.at(-1).nativeEpoch, 120);
  assert.equal(result.checks.actualAndroidView, true);
});
test("native clock correction cannot admit an old report, future host-domain report or regressing clock", async () => {
  for (const fault of ["old", "host-domain", "regression"]) {
    const f = fixture(),
      m = ioFixture(f, "mandatory"),
      nativeNow = m.io.now;
    m.io.now = () => nativeNow() + 676;
    let samples = 0;
    m.io.sampleObservationClock = async () =>
      observationClockSample(
        "android",
        fault === "regression" && ++samples > 1
          ? 99
          : fault === "host-domain"
            ? Math.min(nativeNow(), 120)
            : nativeNow(),
        m.io.now(),
        m.io.now(),
      );
    if (fault !== "regression")
      m.io.report = async () => ({
        ...f.report,
        observedAt: fault === "old" ? 99 : 796,
      });
    await assert.rejects(runAcceptance(options, m.io), (error) =>
      fault === "regression"
        ? error.code === "native-clock-regressed"
        : error.code === "fresh-upgrade-report-required",
    );
    assert.equal(m.exports.has("upgrade-report"), false);
  }
  const f = fixture();
  assert.throws(() =>
    validateUpgradeReport({ ...f.report, observedAt: 121 }, options, 100, 120),
  );
});
test("capture revalidation rejects changed report, changed native ledger and capture-time clock regression", async () => {
  for (const fault of ["report", "ledger", "clock"]) {
    const f = fixture(),
      m = ioFixture(f, "mandatory"),
      originalCapture = m.io.capture,
      originalReport = m.io.report,
      originalRead = m.io.readLedgers;
    let captured = false;
    m.io.capture = async () => {
      const result = await originalCapture();
      captured = true;
      return result;
    };
    if (fault === "report")
      m.io.report = async () => {
        const report = await originalReport();
        return captured
          ? { ...report, snapshot: { ...report.snapshot, revision: 2 } }
          : report;
      };
    if (fault === "ledger")
      m.io.readLedgers = async () => {
        const bytes = await originalRead();
        return captured ? [bytes[0] + " ", bytes[1]] : bytes;
      };
    if (fault === "clock")
      m.io.sampleObservationClock = async () =>
        observationClockSample(
          "android",
          captured ? 99 : m.io.now(),
          m.io.now(),
          m.io.now(),
        );
    await assert.rejects(
      runAcceptance(options, m.io),
      (error) =>
        error.code ===
        (fault === "report"
          ? "upgrade-report-changed-during-capture"
          : fault === "ledger"
            ? "upgrade-ledgers-changed-during-capture"
            : "native-clock-regressed"),
    );
    assert.equal(m.exports.has("upgrade-report"), false);
  }
});
test("observe since is explicitly native epoch and remains read only despite a host clock offset", async () => {
  const f = fixture(),
    m = ioFixture(f, "mandatory"),
    nativeNow = m.io.now;
  m.io.now = () => nativeNow() + 676;
  m.io.sampleObservationClock = async () =>
    observationClockSample("android", nativeNow(), m.io.now(), m.io.now());
  const result = await runAcceptance(
    {
      ...options,
      mode: "observe",
      since: 100,
      launch: "none",
      stopBefore: "no",
    },
    m.io,
  );
  assert.equal(result.observationStartedAtNative, 100);
  assert.equal(result.startedAtHost, 776);
  assert.equal(result.sinceDomain, "android-device-epoch");
  assert.equal(m.events.includes("stop"), false);
  assert.equal(m.events.includes("launch"), false);
});
test("timeout follows injected monotonic clock even when host epoch does not advance", async () => {
  const f = fixture(),
    m = ioFixture(f, "mandatory");
  let monotonic = 0;
  m.io.monotonicNow = () => monotonic;
  m.io.sleep = async (ms) => {
    monotonic += ms;
  };
  m.io.report = async () => ({ ...f.report, observedAt: 99 });
  await assert.rejects(
    runAcceptance(options, m.io),
    (error) => error.code === "fresh-upgrade-report-required",
  );
  assert.equal(monotonic, options.timeoutMs);
});
