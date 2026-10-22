import { validatePublicSessionV2 } from "../foundation-session/src/fenced-v2.ts";

export const SESSION_NETWORK_CHECKS = Object.freeze([
  "nativeCapabilities",
  "anonymousExactFence",
  "anonymousCannotInjectCredentials",
  "anonymousRetirement",
  "nativeCredentialsA",
  "jsAuthorizationRejected",
  "oldRevisionRejected",
  "nativeRefreshedCredentials",
  "physicalHeldRequestStarted",
  "retirementCancelsOrFencesHeldResult",
  "oldGenerationRejected",
  "nativeCredentialsB",
  "oldRetirementPreservesB",
  "logoutPreventsOldNativeAuth",
  "finalAnonymousExactFence",
]);
const ensure = (value, code) => {
  if (!value) throw Object.assign(Error(code), { code });
};
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/** Offline acceptance only. These public facts never replace the native producers or claim real five-domain cleanup. */
export function validateSessionNetworkReport(
  report,
  { platform, startedAt, now = Date.now() },
) {
  ensure(object(report), "session-network-report-required");
  const allowed = new Set([
    "completed",
    "diagnosticPhase",
    "errorCode",
    "jsBearerSent",
    "nativeRequestFence",
    "observedAt",
    "operatorACK",
    "platform",
    "productionFiveDomainCleanup",
    "publicStates",
    "rows",
    "run",
    "syntheticAuthentication",
  ]);
  ensure(
    Object.keys(report).every((key) => allowed.has(key)),
    "session-network-unexpected-report-field",
  );
  ensure(
    report.completed === true &&
      report.diagnosticPhase === "completed" &&
      report.errorCode === undefined,
    "session-network-success-required",
  );
  ensure(
    report.platform === platform &&
      Number.isSafeInteger(report.observedAt) &&
      report.observedAt >= startedAt &&
      report.observedAt <= now + 5000,
    "session-network-fresh-platform-required",
  );
  ensure(
    /^session-network-[0-9]+$/.test(report.run) &&
      Number.isSafeInteger(
        Number(report.run.slice("session-network-".length)),
      ) &&
      Number(report.run.slice("session-network-".length)) >= startedAt &&
      Number(report.run.slice("session-network-".length)) <= report.observedAt,
    "session-network-fresh-run-required",
  );
  ensure(
    report.nativeRequestFence === true &&
      report.jsBearerSent === false &&
      report.syntheticAuthentication === true &&
      report.operatorACK === true &&
      report.productionFiveDomainCleanup === false,
    "session-network-evidence-scope-required",
  );
  ensure(
    object(report.rows) &&
      SESSION_NETWORK_CHECKS.every((name) => report.rows[name] === true) &&
      Object.values(report.rows).every((value) => value === true),
    "session-network-all-checks-required",
  );
  ensure(
    Array.isArray(report.publicStates) && report.publicStates.length === 12,
    "session-network-complete-state-timeline-required",
  );
  let states;
  try {
    states = report.publicStates.map(validatePublicSessionV2);
  } catch {
    ensure(false, "session-network-invalid-public-state");
  }
  const first = states[0],
    base = first.fence;
  ensure(
    first.phase === "anonymous" &&
      first.accountId === null &&
      first.cleanupPending === false,
    "session-network-anonymous-baseline-required",
  );
  const expected = [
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
  for (let index = 0; index < states.length; index++) {
    const current = states[index],
      f = current.fence,
      [phase, account, cleanupPending, generation] = expected[index];
    ensure(
      current.phase === phase &&
        current.accountId === account &&
        current.cleanupPending === cleanupPending,
      "session-network-state-phase-or-account-mismatch",
    );
    ensure(
      ["installation", "bootId", "realmId", "environment"].every(
        (key) => f[key] === base[key],
      ) && f.environment === "development",
      "session-network-state-scope-changed",
    );
    ensure(
      f.generation === base.generation + generation &&
        f.revision === base.revision + index,
      "session-network-state-fence-mismatch",
    );
  }
  ensure(
    states[4].expiresAt === states[3].expiresAt &&
      states[5].expiresAt >= states[3].expiresAt,
    "session-network-refresh-public-state-mismatch",
  );
  return {
    checks: SESSION_NETWORK_CHECKS.length,
    publicStates: states.length,
    syntheticAuthentication: true,
    productionFiveDomainCleanup: false,
  };
}
