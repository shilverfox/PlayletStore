/* Test-only direct RN bridge probe. No Boot/Session implementation or native grants. */
const React = require("react");
const {
  AppRegistry,
  NativeModules,
  Text,
  ScrollView,
} = require("react-native");
const config = globalThis.__BOOT_TEST__;
const native = NativeModules.FoundationBoot;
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
const scope = "a".repeat(64),
  other = "b".repeat(64),
  blocked = "r-" + "1".repeat(64),
  healthy = "r-" + "2".repeat(64),
  cancelled = "r-" + "3".repeat(64);
let ordinal = 0,
  latest = "starting",
  update = () => {},
  state;
async function record(kind, value) {
  const row = {
    ordinal: ++ordinal,
    kind,
    value,
    identity: config.identity,
    implementation: config.implementation,
    timestamp: Date.now(),
  };
  latest = JSON.stringify(row);
  update(latest);
  const response = await fetch(config.endpoint + "/records", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(row),
  });
  if (!response.ok) throw Error("record transport " + response.status);
  return row;
}
function check(condition, message) {
  if (!condition) throw Error(message);
}
async function call(name, ...args) {
  const value = await native[name](...args);
  await record("call", { name, args, result: value });
  return value;
}
async function rejects(name, args, label) {
  try {
    await native[name](...args);
  } catch (e) {
    await record("expected-rejection", { name, label, message: String(e) });
    return;
  }
  throw Error("Expected rejection " + label);
}
async function action(command) {
  state = await call("getState");
  const boot = state.bootId;
  if (command.action === "old-first") {
    check(
      !state.recoveryRequired && state.hostFailures === 0,
      "fresh old state",
    );
    for (let n = 1; n <= 3; n++) {
      await call("beginRelease", boot, blocked, "failed-" + n, n);
      state = await call("markRelease", boot, blocked, "failed-" + n, n, false);
    }
    check(
      state.blockedReleaseIds.includes(blocked),
      "three failures not blocked",
    );
    await rejects(
      "beginRelease",
      [boot, blocked, "blocked", 4],
      "blocked release",
    );
  } else if (command.action === "old-journal") {
    check(
      state.hostFailures === 1 && state.hostPending,
      "real cold incomplete startup count",
    );
    check(
      state.blockedReleaseIds.includes(blocked),
      "old cold release failure history",
    );
    const release = config.journal === "health" ? healthy : cancelled;
    await call("beginReleaseScoped", boot, release, "old-pending", 7, scope);
    if (config.journal === "health")
      await call(
        "prepareReleaseHealth",
        boot,
        release,
        "old-pending",
        7,
        scope,
      );
    else await call("cancelRelease", boot, release, "old-pending", 7);
    const journal = await call(
      config.journal === "health"
        ? "getReleaseHealth"
        : "getPolicyCancellation",
      boot,
      scope,
    );
    check(
      journal.status === "pending" && journal.bootId === boot,
      "old pending journal",
    );
    await record("old-pending-journal", journal);
  } else if (command.action === "new-verify") {
    check(
      state.hostFailures === 0 && state.hostPending,
      "binary upgrade expected host failure reset",
    );
    check(
      state.blockedReleaseIds.includes(blocked),
      "upgrade lost release failures",
    );
    const getter =
      config.journal === "health"
        ? "getReleaseHealth"
        : "getPolicyCancellation";
    const ack =
      config.journal === "health"
        ? "ackReleaseHealth"
        : "ackPolicyCancellation";
    const journal = await call(getter, boot, scope);
    check(
      journal.status === "pending" && journal.bootId === command.oldBootId,
      "upgrade lost old journal",
    );
    await rejects(getter, [boot, other], "wrong journal scope");
    await rejects("markHostReady", [command.oldBootId], "old process boot id");
    await rejects(
      ack,
      [
        boot,
        scope,
        journal.releaseId,
        journal.id,
        journal.generation,
        "not-the-origin",
      ],
      "wrong origin proof",
    );
    state = await call(
      ack,
      boot,
      scope,
      journal.releaseId,
      journal.id,
      journal.generation,
      journal.bootId,
    );
    const repeated = await call(
      ack,
      boot,
      scope,
      journal.releaseId,
      journal.id,
      journal.generation,
      journal.bootId,
    );
    check(state.revision === repeated.revision, "ACK not idempotent");
    const acknowledged = await call(getter, boot, scope);
    check(acknowledged.status === "acknowledged", "ACK status");
    state = await call("markHostReady", boot);
    check(!state.hostPending && state.hostFailures === 0, "host ready");
    await record("upgraded-journal", acknowledged);
  } else if (command.action === "new-exercise") {
    // Clear only an acknowledged journal through the existing scoped-release protocol.
    await call("beginReleaseScoped", boot, healthy, "clear-prior", 10, scope);
    await call("markRelease", boot, healthy, "clear-prior", 10, true);
    await call("beginRelease", boot, healthy, "unscoped", 11);
    await call("markRelease", boot, healthy, "unscoped", 11, true);
    await call("beginReleaseScoped", boot, healthy, "new-health", 12, scope);
    await call("prepareReleaseHealth", boot, healthy, "new-health", 12, scope);
    const health = await call("getReleaseHealth", boot, scope);
    check(health.status === "pending", "new health pending");
    await call(
      "ackReleaseHealth",
      boot,
      scope,
      healthy,
      "new-health",
      12,
      boot,
    );
    await call("beginReleaseScoped", boot, cancelled, "new-cancel", 13, scope);
    await call("cancelRelease", boot, cancelled, "new-cancel", 13);
    const cancel = await call("getPolicyCancellation", boot, scope);
    check(cancel.status === "pending", "new cancellation pending");
    await call(
      "ackPolicyCancellation",
      boot,
      scope,
      cancelled,
      "new-cancel",
      13,
      boot,
    );
    await call("beginReleaseScoped", boot, healthy, "clear-final", 14, scope);
    await call("markRelease", boot, healthy, "clear-final", 14, true);
    state = await call("markHostReady", boot);
    await rejects(
      "beginReleaseScoped",
      [boot, healthy, "invalid-scope", 15, "bad"],
      "invalid scope",
    );
  } else if (command.action === "new-cold") {
    check(state.bootId !== command.previousBootId, "cold boot id unchanged");
    check(state.hostFailures === 0, "ready cold counted failure");
    check(
      state.blockedReleaseIds.includes(blocked),
      "ready cold lost release history",
    );
    check(
      (await call("getReleaseHealth", boot, scope)) === null,
      "health journal not cleared",
    );
    check(
      (await call("getPolicyCancellation", boot, scope)) === null,
      "cancel journal not cleared",
    );
    state = await call("markHostReady", boot);
  } else throw Error("Unknown action");
  await record("complete", {
    id: command.id,
    action: command.action,
    state: await call("getState"),
  });
}
async function run() {
  for (const name of methods)
    check(
      typeof native?.[name] === "function",
      "missing raw RN metadata " + name,
    );
  state = await call("getState");
  await record("ready", {
    state,
    methods,
    hermes: !!globalThis.HermesInternal,
  });
  let last;
  for (;;) {
    const r = await fetch(
      config.endpoint + "/control?identity=" + config.identity,
    );
    const cmd = await r.json();
    if (cmd.id && cmd.id !== last) {
      last = cmd.id;
      await action(cmd);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
function App() {
  const [text, setText] = React.useState(latest);
  React.useEffect(() => {
    update = setText;
    run().catch(async (e) => {
      latest = "ERROR " + String(e);
      setText(latest);
      try {
        await record("probe-error", { message: String(e), stack: e.stack });
      } catch {}
    });
    return () => {
      update = () => {};
    };
  }, []);
  return React.createElement(
    ScrollView,
    null,
    React.createElement(Text, { selectable: true }, text),
  );
}
AppRegistry.registerComponent(config.component, () => App);
