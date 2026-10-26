// Test-only actual RN bridge client. It neither implements nor edits a ledger.
const React = require("react");
const {
  AppRegistry,
  NativeModules,
  ScrollView,
  Text,
} = require("react-native");
const config = globalThis.__FOUNDATION_BOOT_PROBE__;
if (
  !config ||
  !/^[a-z0-9-]+$/.test(config.runId) ||
  !["android", "ios"].includes(config.platform) ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.endpoint)
)
  throw Error("Explicit owned Boot probe configuration required");
const methods = [
  "getState",
  "markHostReady",
  "beginRelease",
  "markRelease",
  "beginReleaseScoped",
  "cancelRelease",
  "getPolicyCancellation",
  "ackPolicyCancellation",
  "prepareReleaseHealth",
  "getReleaseHealth",
  "ackReleaseHealth",
];
const scope = "a".repeat(64);
const otherScope = "b".repeat(64);
const blocked = "r-" + "1".repeat(64);
const release = "r-" + "2".repeat(64);
const realm =
  Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
let latest = { kind: "starting", realm };
let update = () => {};
let started = false;
let ordinal = 0;
let control;
const invoked = new Set();
function check(value, label) {
  if (!value) throw Error(label);
}
async function record(kind, value) {
  const row = {
    runId: config.runId,
    platform: config.platform,
    phase: control?.phase ?? "unconfigured",
    stageToken: control?.stageToken ?? null,
    realm,
    ordinal: ++ordinal,
    hermes: !!globalThis.HermesInternal,
    kind,
    value,
  };
  latest = row;
  update(row);
  console.log("BOOT_NATIVE_RUNTIME " + JSON.stringify(row));
  const response = await fetch(config.endpoint + "/records", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(row),
  });
  check(response.ok, "collector-response-" + response.status);
}
async function call(name, ...args) {
  invoked.add(name);
  const value = await NativeModules.FoundationBoot[name](...args);
  await record("native-call", { name, args, result: value });
  return value;
}
async function rejects(name, args, label) {
  invoked.add(name);
  let error;
  try {
    await NativeModules.FoundationBoot[name](...args);
  } catch (caught) {
    error = caught;
  }
  check(error?.code === "E_BOOT", label + "-must-reject-E_BOOT");
  await record("expected-rejection", { name, label, code: error.code });
}
function snapshot(state) {
  check(
    state?.schemaVersion === 1 &&
      Number.isSafeInteger(state.revision) &&
      state.revision > 0 &&
      typeof state.bootId === "string" &&
      state.bootId !== "unavailable" &&
      state.recoveryRequired === false &&
      Array.isArray(state.blockedReleaseIds),
    "actual-healthy-native-snapshot",
  );
  return state;
}
async function acknowledge(boot, kind, journal) {
  const getter =
    kind === "cancel" ? "getPolicyCancellation" : "getReleaseHealth";
  const ack = kind === "cancel" ? "ackPolicyCancellation" : "ackReleaseHealth";
  check(journal?.status === "pending", "actual-pending-" + kind);
  await rejects(getter, [boot, otherScope], "wrong-journal-scope");
  await rejects(
    ack,
    [
      boot,
      scope,
      journal.releaseId,
      journal.id,
      journal.generation,
      "wrong-origin",
    ],
    "wrong-journal-origin",
  );
  const args = [
    boot,
    scope,
    journal.releaseId,
    journal.id,
    journal.generation,
    journal.bootId,
  ];
  const first = await call(ack, ...args);
  const second = await call(ack, ...args);
  check(first.revision === second.revision, kind + "-ack-idempotent");
  const after = await call(getter, boot, scope);
  check(after.status === "acknowledged", kind + "-ack-status");
  return after;
}
async function leaveJournal(boot, kind, launch, generation) {
  await call("beginReleaseScoped", boot, release, launch, generation, scope);
  if (kind === "cancel") {
    const first = await call(
      "cancelRelease",
      boot,
      release,
      launch,
      generation,
    );
    const second = await call(
      "cancelRelease",
      boot,
      release,
      launch,
      generation,
    );
    check(first.revision === second.revision, "cancel-idempotent");
  } else {
    const first = await call(
      "prepareReleaseHealth",
      boot,
      release,
      launch,
      generation,
      scope,
    );
    const second = await call(
      "prepareReleaseHealth",
      boot,
      release,
      launch,
      generation,
      scope,
    );
    check(first.revision === second.revision, "prepare-health-idempotent");
  }
  const journal = await call(
    kind === "cancel" ? "getPolicyCancellation" : "getReleaseHealth",
    boot,
    scope,
  );
  check(
    journal?.status === "pending" &&
      journal.bootId === boot &&
      journal.scopeKey === scope &&
      journal.releaseId === release &&
      journal.id === launch &&
      journal.generation === generation,
    "created-native-" + kind + "-tuple",
  );
  return journal;
}
async function clearAcknowledged(boot, launch, generation) {
  // Only the original scoped-release transition clears acknowledged journals.
  await call("beginReleaseScoped", boot, release, launch, generation, scope);
  await call("markRelease", boot, release, launch, generation, true);
}
async function makeBlocked(boot) {
  for (let generation = 1; generation <= 3; generation++) {
    const launch = "owned-failure-" + generation;
    await call("beginRelease", boot, blocked, launch, generation);
    const state = await call(
      "markRelease",
      boot,
      blocked,
      launch,
      generation,
      false,
    );
    if (generation === 3)
      check(
        state.blockedReleaseIds.includes(blocked),
        "three-native-failures-block-release",
      );
  }
  await rejects(
    "beginRelease",
    [boot, blocked, "blocked-attempt", 4],
    "blocked-release",
  );
}
async function run() {
  const response = await fetch(config.endpoint + "/control");
  check(response.ok, "control-response");
  control = await response.json();
  check(
    control.runId === config.runId &&
      typeof control.stageToken === "string" &&
      [
        "external-first",
        "external-cold",
        "main-old-write",
        "main-new-read",
        "main-old-read",
        "main-new-restore",
        "main-new-cold",
      ].includes(control.phase),
    "exact-run-control",
  );
  for (const name of methods)
    check(
      typeof NativeModules.FoundationBoot?.[name] === "function",
      "raw-native-metadata-" + name,
    );
  const initial = snapshot(await call("getState"));
  const boot = initial.bootId;
  await record("started", { methods, initial });
  if (control.previousBootId) {
    check(
      boot !== control.previousBootId,
      "native-boot-id-changes-on-process-cold",
    );
    check(
      initial.revision >= control.previousRevision,
      "revision-not-reset-on-new-process-or-binary",
    );
  }
  check(initial.hostFailures === 0, "previously-ready-host-not-failed");
  await rejects("markHostReady", ["not-this-boot"], "stale-boot-id");
  const repeated = await call("getState");
  check(
    repeated.bootId === boot && repeated.revision === initial.revision,
    "same-realm-snapshot-stable",
  );
  if (
    control.phase === "external-first" ||
    control.phase === "main-old-write"
  ) {
    check(initial.blockedReleaseIds.length === 0, "new-owned-install-required");
    check(
      (await call("getPolicyCancellation", boot, scope)) === null,
      "new-cancel-null",
    );
    check(
      (await call("getReleaseHealth", boot, scope)) === null,
      "new-health-null",
    );
    await call("markHostReady", boot);
    await makeBlocked(boot);
    if (control.phase === "main-old-write") {
      const journal = await leaveJournal(
        boot,
        "cancel",
        "old-native-pending",
        10,
      );
      const state = snapshot(await call("markHostReady", boot));
      await record("completed", {
        state,
        journal,
        invoked: [...invoked],
        scope:
          "Old whole binary created real pending native journal through original bridge",
      });
      return;
    }
    const cancellation = await leaveJournal(
      boot,
      "cancel",
      "external-cancel",
      10,
    );
    await acknowledge(boot, "cancel", cancellation);
    const health = await leaveJournal(boot, "health", "external-health", 11);
    await acknowledge(boot, "health", health);
    await clearAcknowledged(boot, "external-clear", 12);
    await rejects(
      "beginReleaseScoped",
      [boot, release, "invalid-scope", 13, "bad"],
      "invalid-scope",
    );
    check(
      methods.every((name) => invoked.has(name)),
      "all-eleven-real-methods-called",
    );
  } else {
    check(
      initial.blockedReleaseIds.includes(blocked),
      "retained-test-release-history",
    );
    if (
      control.phase === "external-cold" ||
      control.phase === "main-new-cold"
    ) {
      check(
        (await call("getPolicyCancellation", boot, scope)) === null,
        "cold-cancel-cleared",
      );
      check(
        (await call("getReleaseHealth", boot, scope)) === null,
        "cold-health-cleared",
      );
    } else {
      const kind = control.phase === "main-new-read" ? "cancel" : "health";
      const journal = await call(
        kind === "cancel" ? "getPolicyCancellation" : "getReleaseHealth",
        boot,
        scope,
      );
      check(
        journal &&
          control.expectedJournal &&
          Object.keys(journal).sort().join(",") ===
            Object.keys(control.expectedJournal).sort().join(",") &&
          Object.keys(journal).every(
            (key) => journal[key] === control.expectedJournal[key],
          ),
        "same-install-retained-real-journal",
      );
      await record("retained-journal", { journal, binaryPhase: control.phase });
      if (control.phase === "main-new-read") {
        await acknowledge(boot, "cancel", journal);
        const newJournal = await leaveJournal(
          boot,
          "health",
          "new-native-pending",
          20,
        );
        const state = snapshot(await call("markHostReady", boot));
        await record("completed", {
          state,
          journal: newJournal,
          invoked: [...invoked],
        });
        return;
      }
      if (control.phase === "main-old-read") {
        const acknowledged = await acknowledge(boot, "health", journal);
        const state = snapshot(await call("markHostReady", boot));
        await record("completed", {
          state,
          journal: acknowledged,
          invoked: [...invoked],
        });
        return;
      }
      check(
        journal.status === "acknowledged",
        "old-native-ack-retained-after-restore",
      );
      await clearAcknowledged(boot, "restore-clear", 21);
    }
  }
  const state = snapshot(await call("markHostReady", boot));
  check(
    !state.hostPending &&
      state.hostFailures === 0 &&
      state.blockedReleaseIds.includes(blocked),
    "completed-ready-and-retained-release-history",
  );
  await record("completed", { state, invoked: [...invoked] });
}
function App() {
  const [row, setRow] = React.useState(latest);
  React.useEffect(() => {
    update = setRow;
    if (!started) {
      started = true;
      run().catch(async (error) => {
        try {
          await record("failed", {
            message: String(error),
            stack: error.stack,
          });
        } catch {
          setRow({
            kind: "failed",
            message: String(error),
            collectorFailed: true,
          });
        }
      });
    }
    return () => {
      update = () => {};
    };
  }, []);
  return React.createElement(
    ScrollView,
    null,
    React.createElement(Text, null, "Native Boot eleven-method probe"),
    React.createElement(Text, { selectable: true }, JSON.stringify(row)),
  );
}
AppRegistry.registerComponent("NativeBootConsumer", () => App);
AppRegistry.registerComponent("Boilerplate", () => App);
