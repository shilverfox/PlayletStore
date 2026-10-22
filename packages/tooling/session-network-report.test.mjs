import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_NETWORK_CHECKS,
  validateSessionNetworkReport,
} from "./session-network-report.mjs";
const copy = structuredClone;
function fixture(platform = "android") {
  const startedAt = 1000,
    base = {
      installation:
        platform === "android" ? "installation-uuid" : "a".repeat(64),
      bootId: "native-boot",
      realmId: "native-realm",
      environment: "development",
      generation: 0,
      revision: platform === "android" ? 0 : 1,
    };
  const timeline = [
    ["anonymous", null, false, 0],
    ["transitioning", null, true, 1],
    ["transitioning", null, false, 1],
    ["authenticated", "session-network-fixture-a", false, 1],
    ["authenticated", "session-network-fixture-a", false, 1],
    ["authenticated", "session-network-fixture-a", false, 1],
    ["transitioning", null, true, 2],
    ["transitioning", null, false, 2],
    ["authenticated", "session-network-fixture-b", false, 2],
    ["transitioning", null, true, 3],
    ["transitioning", null, false, 3],
    ["anonymous", null, false, 3],
  ];
  const report = {
    completed: true,
    diagnosticPhase: "completed",
    jsBearerSent: false,
    nativeRequestFence: true,
    observedAt: 1500,
    operatorACK: true,
    platform,
    productionFiveDomainCleanup: false,
    run: "session-network-1100",
    syntheticAuthentication: true,
    rows: Object.fromEntries(
      SESSION_NETWORK_CHECKS.map((name) => [name, true]),
    ),
    publicStates: timeline.map(
      ([phase, accountId, cleanupPending, generation], index) => ({
        fence: {
          ...base,
          generation: base.generation + generation,
          revision: base.revision + index,
        },
        phase,
        accountId,
        cleanupPending,
        expiresAt:
          phase === "authenticated" ? (index >= 5 ? 300000 : 200000) : null,
      }),
    ),
  };
  return { report, options: { platform, startedAt, now: 1600 } };
}
test("accepts complete Android anonymous generation zero and iOS revision-one timelines; restart generations are relative", () => {
  for (const platform of ["android", "ios"]) {
    const f = fixture(platform);
    assert.equal(validateSessionNetworkReport(f.report, f.options).checks, 15);
    for (const state of f.report.publicStates) {
      state.fence.generation += 97;
      state.fence.revision += 123;
    }
    assert.equal(
      validateSessionNetworkReport(f.report, f.options).publicStates,
      12,
    );
  }
});
test("rejects empty/partial/false rows, failed completion, stale platform/run and expanded evidence claims", () => {
  const f = fixture();
  const edits = [
    (r) => (r.rows = {}),
    (r) => delete r.rows.nativeCredentialsB,
    (r) => (r.rows.oldRevisionRejected = false),
    (r) => (r.diagnosticPhase = "failed"),
    (r) => (r.errorCode = "native-error"),
    (r) => (r.completed = false),
    (r) => (r.platform = "ios"),
    (r) => (r.observedAt = 999),
    (r) => (r.observedAt = 999999),
    (r) => (r.run = "session-network-900"),
    (r) => (r.productionFiveDomainCleanup = true),
    (r) => (r.syntheticAuthentication = false),
    (r) => (r.operatorACK = false),
    (r) => (r.jsBearerSent = true),
    (r) => (r.accessToken = "forbidden-report-field"),
  ];
  for (const edit of edits) {
    const report = copy(f.report);
    edit(report);
    assert.throws(() => validateSessionNetworkReport(report, f.options));
  }
});
test("rejects counter-only success with wrong fence revision/generation, mixed realm/account, missing or blocked public states", () => {
  const f = fixture();
  const edits = [
    (r) => r.publicStates.pop(),
    (r) => (r.publicStates[0].phase = "blocked"),
    (r) => r.publicStates[4].fence.generation++,
    (r) => r.publicStates[5].fence.revision--,
    (r) => (r.publicStates[8].accountId = "session-network-fixture-a"),
    (r) => (r.publicStates[6].fence.realmId = "other-realm"),
    (r) => (r.publicStates[11].fence.environment = "production"),
    (r) => (r.publicStates[11].cleanupPending = true),
    (r) => (r.publicStates[3].credentials = { accessToken: "forbidden" }),
    (r) => (r.publicStates[5].expiresAt = 1),
  ];
  for (const edit of edits) {
    const report = copy(f.report);
    edit(report);
    assert.throws(() => validateSessionNetworkReport(report, f.options));
  }
});
