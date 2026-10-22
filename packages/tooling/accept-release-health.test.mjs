import test from "node:test";
import assert from "node:assert/strict";
import { createReleaseHealthProbe } from "../../apps/mobile/src/foundation/release-health-probe.ts";
import {
  decodeLedgers,
  parseArguments,
  runAcceptance,
  validateBaseline,
  validateCut,
  validateRecovered,
} from "./accept-release-health.mjs";
const releaseId = "r-" + "a".repeat(64),
  scopeKey = "b".repeat(64);
const expected = {
  platform: "android",
  mode: "native-first",
  scope: {
    appId: "foundation-diagnostic",
    environment: "development",
    channel: "internal",
  },
  scopeKey,
  runtimeId: "android:sha256:" + "c".repeat(64),
  output: "artifacts/health-fixture",
};
const clone = (x) => structuredClone(x);
function fixture(mode = "native-first") {
  const record = {
    ...expected.scope,
    releaseId,
    platform: expected.platform,
    runtimeId: expected.runtimeId,
    generation: 7,
    artifacts: ["demo_a", "demo_b"].map((moduleId) => ({
      manifest: {
        moduleId,
        platform: expected.platform,
        runtimeId: expected.runtimeId,
      },
    })),
  };
  const baseline = {
    boot: {
      schemaVersion: 1,
      revision: 10,
      bootId: "before",
      binaryId: "B13-fixture",
      hostPending: false,
      hostFailures: 0,
      releasePending: null,
      healthCommit: null,
      policyCancellation: null,
      releaseFailures: {},
    },
    combo: {
      schemaVersion: 1,
      revision: 20,
      maxGeneration: 7,
      current: releaseId,
      candidate: null,
      previous: null,
      launching: null,
      healthCommit: null,
      records: { [releaseId]: record },
    },
  };
  const proof = {
    kind: "healthy",
    scopeKey,
    releaseId,
    id: "launch-cut",
    generation: 7,
    bootId: "boot-cut",
    status: mode === "native-ack" ? "acknowledged" : "pending",
  };
  const ticket = {
    id: proof.id,
    releaseId,
    generation: 7,
    revision: 21,
    realmId: "realm-cut",
    moduleIds: ["demo_a", "demo_b"],
  };
  const cut = clone(baseline);
  Object.assign(cut.boot, {
    revision: 14,
    bootId: proof.bootId,
    healthCommit: proof,
  });
  cut.combo.revision = mode === "native-first" ? 21 : 22;
  if (mode === "native-first") cut.combo.launching = ticket;
  else cut.combo.healthCommit = { ...proof, status: "pending" };
  const report = {
    schemaVersion: 1,
    protocol: "health-commit-v1",
    platform: "android",
    mode,
    phase: mode,
    completed: false,
    observedAt: 110,
    windowMs: 20000,
    proof,
    ticket,
    actualNativeAuthority: true,
    syntheticArtifact: false,
  };
  const final = clone(baseline);
  Object.assign(final.boot, {
    revision: 20,
    bootId: "boot-cold",
    healthCommit: {
      ...proof,
      status: "acknowledged",
      id: "launch-cold",
      bootId: "boot-cold",
    },
  });
  final.combo.revision = 25;
  return { baseline, cut, report, final, options: { ...expected, mode } };
}
const raw = (value) => [
  JSON.stringify({
    payload: JSON.stringify(value.boot),
    tag: Buffer.alloc(32).toString("base64"),
  }),
  JSON.stringify({ state: value.combo, seal: "fixture-not-native-MAC-proof" }),
];
test("three cut positions validate genuine-shaped separate health domain and fresh cold ACK", () => {
  for (const mode of ["native-first", "shared-marker", "native-ack"]) {
    const f = fixture(mode);
    validateBaseline(decodeLedgers(...raw(f.baseline)), f.options);
    validateCut(
      f.report,
      decodeLedgers(...raw(f.cut)),
      f.baseline,
      f.options,
      100,
      120,
    );
    assert.equal(
      validateRecovered(
        decodeLedgers(...raw(f.final)),
        f.baseline,
        f.cut,
        f.options,
      ).releaseId,
      releaseId,
    );
  }
});
test("old B12 native schema and cancellation-domain proofs never pass health acceptance", () => {
  const f = fixture();
  delete f.baseline.boot.healthCommit;
  assert.throws(() => decodeLedgers(...raw(f.baseline)), /invalid-boot-state/);
  const g = fixture();
  delete g.cut.boot.healthCommit.kind;
  assert.throws(() => decodeLedgers(...raw(g.cut)), /invalid-health-proof/);
});
test("stale/mismatched ACK, loss of watermark, failures and pending markers fail closed", () => {
  const f = fixture("shared-marker");
  const changes = [
    (x) => (x.boot.healthCommit = f.cut.boot.healthCommit),
    (x) => (x.boot.healthCommit.id = "launch-cut"),
    (x) => (x.boot.healthCommit.bootId = "wrong"),
    (x) => (x.combo.maxGeneration = 6),
    (x) => (x.combo.healthCommit = f.report.proof),
    (x) => (x.boot.releaseFailures[releaseId] = { count: 1, updatedAt: 200 }),
    (x) => (x.boot.hostFailures = 1),
    (x) => x.combo.records[releaseId].artifacts.pop(),
  ];
  for (const change of changes) {
    const value = clone(f.final);
    change(value);
    assert.throws(() => validateRecovered(value, f.baseline, f.cut, f.options));
  }
  assert.throws(
    () => validateCut(f.report, f.cut, f.baseline, f.options, 111, 120),
    /fresh-live/,
  );
  assert.throws(
    () => validateCut(f.report, f.cut, f.baseline, f.options, 100, 20110),
    /fresh-live/,
  );
});
test("orchestrator saves raw cut then immediately kills and launches without health probe", async () => {
  for (const mode of ["native-first", "shared-marker", "native-ack"]) {
    const f = fixture(mode),
      events = [];
    let stage = "before",
      now = 100;
    const result = await runAcceptance(f.options, {
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      readLedgers: async () =>
        raw(
          stage === "before" ? f.baseline : stage === "cut" ? f.cut : f.final,
        ),
      health: async () => ({
        health: [
          {
            release: releaseId,
            platform: "android",
            generation: 7,
            outcome: "healthy",
            launches: stage === "cold" ? 2 : 1,
          },
        ],
      }),
      save: async (name) => events.push("save:" + name),
      saveRaw: async (name) => events.push("raw:" + name),
      stop: async (required) => events.push("stop:" + required),
      launch: async (mode) => {
        events.push("launch:" + (mode ?? "none"));
        stage = mode ? "cut" : "cold";
        now = 120;
      },
      report: async () => f.report,
      capture: async () => {},
    });
    assert.equal(result.passed, true);
    assert(
      events.indexOf("raw:cut-combo.raw.json") < events.indexOf("stop:true"),
    );
    assert(events.indexOf("stop:true") < events.indexOf("launch:none"));
    assert.equal(result.metadataReset, false);
  }
});
test("fresh local native ACK alone cannot replace actual service health increment", async () => {
  const f = fixture();
  let stage = "before",
    now = 100;
  const exported = [];
  await assert.rejects(
    runAcceptance(f.options, {
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      readLedgers: async () =>
        raw(
          stage === "before" ? f.baseline : stage === "cut" ? f.cut : f.final,
        ),
      health: async () => ({ health: [] }),
      save: async () => {},
      saveRaw: async (name) => exported.push(name),
      stop: async () => {},
      launch: async (mode) => {
        stage = mode ? "cut" : "cold";
      },
      report: async () => f.report,
      capture: async () => {},
    }),
    (e) => e.code === "fresh-server-health-required",
  );
  assert(exported.includes("cold-last-boot.raw.json"));
  assert.throws(() =>
    parseArguments([
      "--platform",
      "android",
      "--mode",
      "native-first",
      "--output",
      "artifacts/x",
      "--reset",
      "true",
    ]),
  );
});
async function probeFixture(mode) {
  const f = fixture(mode),
    controller = new AbortController(),
    writes = [],
    calls = [];
  let journal = null,
    notify;
  const written = new Promise((r) => {
    notify = r;
  });
  const authority = {
    scopeKey,
    prepare: async (ticket) => {
      calls.push("prepare");
      journal = { ...f.report.proof, status: "pending" };
    },
    read: async () => journal,
    ack: async (proof) => {
      calls.push("ack");
      assert.equal(proof.kind, "healthy");
      journal = { ...proof, status: "acknowledged" };
    },
  };
  const probe = createReleaseHealthProbe({
    authority,
    internalHost: true,
    mode,
    platform: "android",
    signal: controller.signal,
    write: async (file, value) => {
      writes.push({ file, value: JSON.parse(value) });
      notify();
    },
  });
  let pending;
  if (mode === "native-first")
    pending = probe.authority.prepare(f.report.ticket);
  else {
    await probe.authority.prepare(f.report.ticket);
    pending = probe.authority.ack(await probe.authority.read());
  }
  const settled = pending.catch((e) => e);
  await written;
  return { controller, writes, calls, settled, probe };
}
for (const mode of ["native-first", "shared-marker", "native-ack"])
  test(
    "probe delegates real authority and pauses exact " + mode + " boundary",
    async () => {
      const f = await probeFixture(mode);
      assert.deepEqual(
        f.calls,
        mode === "native-ack" ? ["prepare", "ack"] : ["prepare"],
      );
      assert.equal(
        f.writes[0].file,
        "staging/release-health-diagnostic-report.json",
      );
      assert.equal(
        f.writes[0].value.proof.status,
        mode === "native-ack" ? "acknowledged" : "pending",
      );
      assert.equal(f.writes[0].value.phase, mode);
      assert.equal(f.writes[0].value.windowMs, 20000);
      f.controller.abort();
      assert.match((await f.settled).message, /health-probe-cancelled/);
    },
  );
test("probe rejects public host and a mismatched real authority response", async () => {
  const f = fixture(),
    controller = new AbortController();
  const base = {
    authority: {
      scopeKey,
      prepare: async () => {},
      read: async () => ({ ...f.report.proof, id: "wrong-ticket" }),
      ack: async () => {},
    },
    internalHost: false,
    mode: "native-first",
    platform: "android",
    signal: controller.signal,
    write: async () => {
      throw Error("must-not-write");
    },
  };
  assert.throws(() => createReleaseHealthProbe(base), /not-internal/);
  const p = createReleaseHealthProbe({ ...base, internalHost: true });
  await assert.rejects(p.authority.prepare(f.report.ticket), /proof-mismatch/);
});
