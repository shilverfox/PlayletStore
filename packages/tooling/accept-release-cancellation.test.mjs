import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeLedgers,
  healthyCount,
  parseArguments,
  runAcceptance,
  validateBaseline,
  validateCut,
  validateRecovered,
} from "./accept-release-cancellation.mjs";
const releaseId = `r-${"a".repeat(64)}`,
  scopeKey = "b".repeat(64);
const expected = {
  platform: "android",
  mode: "native-first",
  scope: {
    appId: "foundation-diagnostic",
    environment: "development",
    channel: "internal",
  },
  runtimeId: "android:sha256:fixture",
  scopeKey,
  output: "artifacts/test-only",
};
const clone = (value) => structuredClone(value);
function fixture(mode = "native-first") {
  const record = {
    ...expected.scope,
    releaseId,
    platform: "android",
    runtimeId: expected.runtimeId,
    generation: 7,
    artifacts: ["demo_a", "demo_b"].map((moduleId) => ({
      manifest: {
        moduleId,
        platform: "android",
        runtimeId: expected.runtimeId,
      },
    })),
  };
  const baseline = {
    boot: {
      schemaVersion: 1,
      revision: 10,
      bootId: "boot-before",
      binaryId: "binary-one",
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
      candidate: null,
      previous: null,
      launching: null,
      records: { [releaseId]: record },
    },
  };
  const proof = {
    scopeKey,
    releaseId,
    id: "launch-real",
    generation: 7,
    bootId: "boot-probe",
    status: mode === "native-ack" ? "acknowledged" : "pending",
  };
  const ticket = {
    id: proof.id,
    releaseId,
    generation: 7,
    revision: 21,
    realmId: "realm-probe",
    moduleIds: ["demo_a", "demo_b"],
  };
  const cut = clone(baseline);
  cut.boot.revision = 14;
  cut.boot.bootId = proof.bootId;
  cut.boot.policyCancellation = proof;
  cut.combo.revision = mode === "native-first" ? 21 : 22;
  if (mode === "native-first") cut.combo.launching = ticket;
  else cut.combo.policyCancellation = { ...proof, status: "pending" };
  const report = {
    schemaVersion: 1,
    platform: "android",
    mode,
    phase: mode,
    completed: false,
    observedAt: 110,
    windowMs: 20000,
    proof,
    actualNativeAuthority: true,
    syntheticArtifact: false,
    ...(mode === "native-first" ? { ticket } : {}),
  };
  const final = clone(baseline);
  final.boot.bootId = "boot-cold";
  final.boot.revision = cut.boot.revision + (mode === "native-ack" ? 4 : 5);
  final.combo.revision = 25;
  return { baseline, cut, report, final, options: { ...expected, mode } };
}
const raw = (value) => [
  JSON.stringify({
    payload: JSON.stringify(value.boot),
    tag: Buffer.alloc(32).toString("base64"),
  }),
  JSON.stringify({
    state: value.combo,
    seal: "fixture-seal-not-native-authority",
  }),
];
test("all three real-schema cut validators and recovered exact A+B current state", () => {
  for (const mode of ["native-first", "shared-marker", "native-ack"]) {
    const f = fixture(mode);
    validateBaseline(decodeLedgers(...raw(f.baseline)), f.options);
    assert.equal(
      validateCut(
        f.report,
        decodeLedgers(...raw(f.cut)),
        f.baseline,
        f.options,
        100,
        120,
      ).status,
      mode === "native-ack" ? "acknowledged" : "pending",
    );
    assert.equal(
      validateRecovered(f.final, f.baseline, f.cut, f.options).releaseId,
      releaseId,
    );
    const wrong = clone(f.cut);
    wrong.boot.policyCancellation.id = "different-ticket";
    assert.throws(() =>
      validateCut(f.report, wrong, f.baseline, f.options, 100, 120),
    );
    assert.throws(() =>
      validateCut(f.report, f.cut, f.baseline, f.options, 111, 120),
    );
    assert.throws(() =>
      validateCut(f.report, f.cut, f.baseline, f.options, 100, 20110),
    );
  }
});
test("failure increases, watermarks, stale boot, incomplete modules and unfinished markers fail closed", () => {
  const f = fixture();
  const mutations = [
    (value) => {
      value.boot.releaseFailures[releaseId] = { count: 1, updatedAt: 200 };
    },
    (value) => {
      value.boot.hostFailures = 1;
    },
    (value) => {
      value.boot.bootId = f.cut.boot.bootId;
    },
    (value) => {
      value.combo.maxGeneration = 6;
    },
    (value) => {
      value.combo.launching = f.cut.combo.launching;
    },
    (value) => {
      value.combo.policyCancellation = f.report.proof;
    },
    (value) => {
      value.boot.policyCancellation = f.report.proof;
    },
    (value) => {
      value.combo.records[releaseId].artifacts.pop();
    },
    (value) => {
      value.combo.records[releaseId].runtimeId = "old-runtime";
    },
  ];
  for (const mutation of mutations) {
    const value = clone(f.final);
    mutation(value);
    assert.throws(() => validateRecovered(value, f.baseline, f.cut, f.options));
  }
});
test("orchestrator exports cut evidence before kill and cold launches without a probe", async () => {
  for (const mode of ["native-first", "shared-marker", "native-ack"]) {
    const f = fixture(mode),
      events = [],
      exports = new Map();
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
      save: async (name, value) => {
        events.push(`save:${name}`);
        exports.set(name, value);
      },
      saveRaw: async (name, value) => {
        events.push(`raw:${name}`);
        exports.set(name, value);
      },
      stop: async (required) => {
        events.push(`stop:${required}`);
      },
      launch: async (probe) => {
        events.push(`launch:${probe ?? "none"}`);
        stage = probe ? "cut" : "cold";
        now = 120;
      },
      report: async () => f.report,
      capture: async () => {
        events.push("capture");
      },
    });
    assert.equal(result.passed, true);
    assert(
      events.indexOf("raw:cut-combo.raw.json") < events.indexOf("stop:true"),
    );
    assert(events.indexOf("save:cut-report") < events.indexOf("stop:true"));
    assert(events.indexOf("stop:true") < events.indexOf("launch:none"));
    assert(exports.has("cold-boot.raw.json"));
  }
});
test("orchestrator refuses an expired window before killing; parser and health never broaden scope", async () => {
  const f = fixture(),
    events = [];
  let launched = false;
  await assert.rejects(
    runAcceptance(f.options, {
      now: () => (launched ? 20110 : 100),
      sleep: async () => {},
      readLedgers: async () => raw(launched ? f.cut : f.baseline),
      save: async () => {},
      saveRaw: async () => {},
      health: async () => ({ health: [] }),
      stop: async (required) => events.push(required),
      launch: async () => {
        launched = true;
      },
      report: async () => f.report,
    }),
    /fresh-live-cut-window-required/,
  );
  assert.deepEqual(events, [false]);
  assert.equal(
    healthyCount(
      {
        health: [
          {
            release: releaseId,
            platform: "ios",
            generation: 7,
            outcome: "healthy",
            launches: 99,
          },
        ],
      },
      expected,
      releaseId,
      7,
    ),
    0,
  );
  assert.throws(() =>
    parseArguments([
      "--platform",
      "android",
      "--mode",
      "native-first",
      "--output",
      "artifacts/../unsafe",
    ]),
  );
  assert.throws(() =>
    parseArguments([
      "--platform",
      "android",
      "--mode",
      "native-first",
      "--output",
      "artifacts/safe",
      "--reset",
      "true",
    ]),
  );
});

test("cold recovery without a new actual server healthy launch cannot pass", async () => {
  const f = fixture("shared-marker");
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
      save: async (name) => {
        exported.push(name);
      },
      saveRaw: async (name) => {
        exported.push(name);
      },
      stop: async () => {},
      launch: async (mode) => {
        stage = mode ? "cut" : "cold";
      },
      report: async () => f.report,
      capture: async () => {},
    }),
    (error) => error.code === "fresh-server-health-required",
  );
  assert(exported.includes("cold-last-boot.raw.json"));
  assert(exported.includes("cold-last-combo.raw.json"));
});

function withHealth(f) {
  const health = (bootId, launchId = "prior-healthy") => ({
    kind: "healthy",
    scopeKey,
    releaseId,
    id: launchId,
    generation: 7,
    bootId,
    status: "acknowledged",
  });
  f.baseline.boot.healthCommit = health("historical-origin");
  f.baseline.combo.healthCommit = null;
  f.cut.boot.healthCommit = null;
  f.cut.combo.healthCommit = null;
  f.final.boot.healthCommit = health(f.final.boot.bootId, "cold-healthy");
  f.final.combo.healthCommit = null;
  f.final.boot.revision =
    f.cut.boot.revision + (f.options.mode === "native-ack" ? 5 : 6);
  return f;
}
test("B13 cancellation cuts and cold recovery require exact retained healthy ACK with precise native write counts", () => {
  for (const mode of ["native-first", "shared-marker", "native-ack"]) {
    const f = withHealth(fixture(mode));
    validateBaseline(decodeLedgers(...raw(f.baseline)), f.options);
    validateCut(
      f.report,
      decodeLedgers(...raw(f.cut)),
      f.baseline,
      f.options,
      100,
      120,
    );
    validateRecovered(
      decodeLedgers(...raw(f.final)),
      f.baseline,
      f.cut,
      f.options,
    );
    for (const mutation of [
      (v) => v.boot.revision++,
      (v) => v.boot.revision--,
      (v) => (v.boot.healthCommit = null),
      (v) => (v.boot.healthCommit.status = "pending"),
      (v) => (v.boot.healthCommit.kind = "cancelled"),
      (v) => (v.boot.healthCommit.scopeKey = "c".repeat(64)),
      (v) => (v.boot.healthCommit.generation = 8),
      (v) => (v.boot.healthCommit.releaseId = "r-" + "c".repeat(64)),
      (v) => (v.boot.healthCommit.bootId = "previous-boot"),
      (v) =>
        (v.combo.healthCommit = { ...v.boot.healthCommit, status: "pending" }),
      (v) => delete v.boot.healthCommit,
    ]) {
      const bad = clone(f.final);
      mutation(bad);
      assert.throws(() => validateRecovered(bad, f.baseline, f.cut, f.options));
    }
    for (const mutation of [
      (v) => (v.boot.healthCommit = clone(f.baseline.boot.healthCommit)),
      (v) => (v.combo.healthCommit = clone(f.baseline.boot.healthCommit)),
      (v) => delete v.boot.healthCommit,
    ]) {
      const bad = clone(f.cut);
      mutation(bad);
      assert.throws(() =>
        validateCut(f.report, bad, f.baseline, f.options, 100, 120),
      );
    }
  }
});
test("B13 baseline permits null or matching retained ACK, rejects pending/foreign/shared health facts and malformed native shape", () => {
  const f = withHealth(fixture());
  for (const mutation of [
    (v) => (v.boot.healthCommit.status = "pending"),
    (v) => (v.boot.healthCommit.scopeKey = "c".repeat(64)),
    (v) => (v.boot.healthCommit.releaseId = "r-" + "c".repeat(64)),
    (v) => (v.boot.healthCommit.generation = 8),
    (v) =>
      (v.combo.healthCommit = { ...v.boot.healthCommit, status: "pending" }),
  ]) {
    const bad = clone(f.baseline);
    mutation(bad);
    assert.throws(() => validateBaseline(bad, f.options));
  }
  const absent = clone(f.baseline);
  absent.boot.healthCommit = null;
  validateBaseline(decodeLedgers(...raw(absent)), f.options);
  for (const patch of [
    { kind: "cancelled" },
    { generation: true },
    { generation: 0 },
    { bootId: "private?url" },
    { extra: "value" },
  ]) {
    const bad = clone(f.baseline);
    Object.assign(bad.boot.healthCommit, patch);
    assert.throws(() => decodeLedgers(...raw(bad)));
  }
});
