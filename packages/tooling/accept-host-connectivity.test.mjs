import assert from "node:assert/strict";
import test from "node:test";
import {
  parseArguments,
  validateReport,
  validateProgress,
  validateSettings,
  runAcceptance,
} from "./accept-host-connectivity.mjs";

function state(platform = "android", sequence = 1, connection = "connected") {
  return {
    schemaVersion: 1,
    realmId: "actual-realm-test",
    sequence,
    connection,
    type:
      connection === "connected"
        ? "wifi"
        : connection === "disconnected"
          ? "none"
          : "unknown",
    validated:
      platform === "ios" || connection === "unknown"
        ? "unknown"
        : connection === "connected"
          ? "yes"
          : "no",
    expensive:
      (platform === "ios" && sequence > 0) || connection === "connected"
        ? false
        : null,
    constrained: platform === "ios" && sequence > 0 ? false : null,
  };
}
function report(
  platform = "android",
  sequence = 1,
  connection = "connected",
  time = 100_000,
) {
  const s = state(platform, sequence, connection);
  return {
    completed: true,
    history: [{ observedAt: time, state: s }],
    observation: { kind: "state", state: s },
    observedAt: time,
    platform,
    schemaVersion: 1,
    serverReachabilityClaim: false,
  };
}
const options = {
  platform: "android",
  output: "artifacts/connectivity-unit",
  toggle: true,
  maxAgeMs: 90_000,
  timeoutMs: 500,
};
function model(extra = {}) {
  let time = 100_000,
    document = report(),
    settings = { airplane_mode_on: "0\n", wifi_on: "1\n", mobile_data: "1\n" };
  const commands = [],
    saves = [];
  const io = {
    platform: "android",
    now: () => time,
    wait: async (ms) => {
      time += ms;
    },
    readReport: async () => document,
    readSettings: async () => ({ ...settings }),
    save: async (e) => {
      saves.push(structuredClone(e));
    },
    setSetting: async (name, value) => {
      commands.push([name, value]);
      settings[name] = `${value}\n`;
      if (
        name === "mobile_data" &&
        value === 0 &&
        settings.airplane_mode_on === "1\n" &&
        settings.wifi_on === "0\n"
      )
        document = report("android", 2, "disconnected", time);
      if (
        name === "mobile_data" &&
        value === 1 &&
        settings.airplane_mode_on === "0\n" &&
        settings.wifi_on === "1\n"
      )
        document = report("android", 3, "connected", time);
    },
    ...extra,
  };
  return {
    io,
    commands,
    saves,
    settings: () => settings,
    replace: (value) => {
      document = value;
    },
  };
}
test("default flags are read-only; iOS toggle, unknown/duplicate args and unsafe output reject", () => {
  const a = parseArguments([
    "--platform",
    "android",
    "--output",
    "artifacts/result",
  ]);
  assert.equal(a.toggle, false);
  assert.equal(a.maxAgeMs, 90_000);
  for (const args of [
    [
      "--platform",
      "ios",
      "--output",
      "artifacts/a",
      "--android-toggle-network",
    ],
    ["--platform", "android", "--output", "artifacts/../a"],
    [
      "--platform",
      "android",
      "--output",
      "artifacts/a",
      "--output",
      "artifacts/b",
    ],
    [
      "--platform",
      "android",
      "--output",
      "artifacts/a",
      "--timeout-ms",
      "Infinity",
    ],
  ])
    assert.throws(() => parseArguments(args));
});
test("fresh actual state validates; future/stale/context/extra schema and fake server claim reject", () => {
  assert.equal(
    validateReport(report(), { platform: "android", now: 100_010 }).current
      .connection,
    "connected",
  );
  for (const patch of [
    { observedAt: 200_000 },
    { observedAt: 1 },
    { platform: "ios" },
    { token: "never-output" },
    { serverReachabilityClaim: true },
  ])
    assert.throws(() =>
      validateReport(
        { ...report(), ...patch },
        { platform: "android", now: 100_010 },
      ),
    );
});
test("same-realm sequence is strict in history, nondecreasing across reads and content cannot rewrite at same sequence", () => {
  const first = validateReport(report(), { platform: "android", now: 100_010 });
  validateProgress(first, first);
  const duplicate = {
    ...report(),
    history: [report().history[0], report().history[0]],
  };
  assert.throws(() =>
    validateReport(duplicate, { platform: "android", now: 100_010 }),
  );
  const changed = report("android", 1, "disconnected");
  assert.throws(() =>
    validateProgress(
      first,
      validateReport(changed, { platform: "android", now: 100_010 }),
    ),
  );
  const reset = report("android", 0);
  assert.throws(() =>
    validateProgress(
      first,
      validateReport(reset, { platform: "android", now: 100_010 }),
    ),
  );
  const realm = report();
  realm.history[0].state.realmId = "new-process";
  assert.throws(() =>
    validateProgress(
      first,
      validateReport(realm, { platform: "android", now: 100_010 }),
    ),
  );
});
test("object order is irrelevant but incompatible observation/history or overwritten old history fails", () => {
  const a = report();
  a.observation.state = Object.fromEntries(
    Object.entries(a.observation.state).reverse(),
  );
  const first = validateReport(a, { platform: "android", now: 100_010 });
  validateProgress(
    first,
    validateReport(report(), { platform: "android", now: 100_010 }),
  );
  const b = report("android", 2);
  b.history.unshift({
    observedAt: 99_999,
    state: state("android", 1, "disconnected"),
  });
  assert.throws(() =>
    validateProgress(
      first,
      validateReport(b, { platform: "android", now: 100_010 }),
    ),
  );
  const mismatch = report();
  mismatch.observation.state = state("android", 2);
  assert.throws(() =>
    validateReport(mismatch, { platform: "android", now: 100_010 }),
  );
});
test("real Android and iOS capability meanings are enforced without pretending iOS validation or VPN support", () => {
  validateReport(report("ios"), { platform: "ios", now: 100_010 });
  for (const [platform, patch] of [
    ["android", { constrained: false }],
    ["android", { connection: "disconnected", type: "none", validated: "yes" }],
    ["ios", { validated: "yes" }],
    ["ios", { type: "vpn" }],
    ["ios", { constrained: null }],
  ]) {
    const x = report(platform);
    Object.assign(x.observation.state, patch);
    assert.throws(() => validateReport(x, { platform, now: 100_010 }));
  }
  const closed = {
    ...report(),
    completed: false,
    history: [],
    observation: { kind: "closed", reason: "unavailable" },
  };
  assert.throws(
    () => validateReport(closed, { platform: "android", now: 100_010 }),
    /native-observer-closed-unavailable/,
  );
});
test("unknown/missing/nonboolean original settings reject before any mutation", async () => {
  assert.deepEqual(
    validateSettings({
      airplane_mode_on: "0\n",
      wifi_on: "1\n",
      mobile_data: "0\n",
    }),
    { airplane_mode_on: 0, wifi_on: 1, mobile_data: 0 },
  );
  const m = model({
    readSettings: async () => ({
      airplane_mode_on: "0\n",
      wifi_on: "2\n",
      mobile_data: "null\n",
    }),
  });
  const result = await runAcceptance(options, m.io);
  assert.equal(result.passed, false);
  assert.equal(m.commands.length, 0);
  assert.equal(result.errorCode, "unsupported-original-os-setting");
});
test("default read-only observes real input and never calls setting methods", async () => {
  const m = model();
  const result = await runAcceptance({ ...options, toggle: false }, m.io);
  assert.equal(result.passed, true);
  assert.equal(result.serverReachabilityClaim, false);
  assert.equal(m.commands.length, 0);
  assert.equal(result.restored, null);
  const unknown = model();
  unknown.replace(report("android", 1, "unknown"));
  const gap = await runAcceptance({ ...options, toggle: false }, unknown.io);
  assert.equal(gap.passed, false);
  assert.equal(gap.errorCode, "os-current-state-unknown");
});
test("toggle requires callback connected→disconnected→connected, increasing sequence, durable original settings and exact restored settings", async () => {
  const m = model();
  const result = await runAcceptance(options, m.io);
  assert.equal(result.passed, true);
  assert.deepEqual(
    result.transitions.map((x) => x.state.connection),
    ["connected", "disconnected", "connected"],
  );
  assert.deepEqual(
    result.transitions.map((x) => x.state.sequence),
    [1, 2, 3],
  );
  assert.equal(result.restored.settingsVerified, true);
  assert.deepEqual(m.settings(), {
    airplane_mode_on: "0\n",
    wifi_on: "1\n",
    mobile_data: "1\n",
  });
  assert.ok(m.saves.find((x) => x.originalSettings && !x.commands.length));
  assert.equal(m.commands.length, 6);
});
test("OS command noop/static report cannot pass; callback timeout still restores all original settings", async () => {
  const m = model({
    setSetting: async (name, value) => {
      m.commands.push([name, value]);
    },
  });
  const result = await runAcceptance(options, m.io);
  assert.equal(result.passed, false);
  assert.equal(result.errorCode, "os-disconnected-callback-not-observed");
  assert.equal(result.restored.settingsVerified, true);
  assert.equal(m.commands.length, 6);
});
test("partial OS failure restores independently and never hides unsupported command with injected state", async () => {
  const m = model(),
    original = m.io.setSetting;
  let calls = 0;
  m.io.setSetting = async (name, value) => {
    calls++;
    if (calls === 2) throw new Error("private provider text");
    return original(name, value);
  };
  const result = await runAcceptance(options, m.io);
  assert.equal(result.passed, false);
  assert.equal(result.errorCode, "os-command-failed");
  assert.equal(result.restored.settingsVerified, true);
  assert.equal(JSON.stringify(result).includes("private provider text"), false);
  assert.ok(result.commands.filter((x) => x.restoring).length === 3);
});
test("realm replacement mid-toggle fails and restores; no process restart pretends to be a callback sequence", async () => {
  const m = model(),
    original = m.io.setSetting;
  m.io.setSetting = async (name, value) => {
    await original(name, value);
    if (name === "mobile_data" && value === 0) {
      const changed = report("android", 2, "disconnected");
      changed.history[0].state.realmId = "restarted-realm";
      m.replace(changed);
    }
  };
  const result = await runAcceptance(options, m.io);
  assert.equal(result.passed, false);
  assert.equal(result.errorCode, "device-realm-replaced");
  assert.equal(result.restored.settingsVerified, true);
});
test("cooperative cancellation after mutation always restores; failed restore readback is an explicit unsafe outcome", async () => {
  const abort = new AbortController(),
    m = model({ signal: abort.signal }),
    original = m.io.setSetting;
  m.io.setSetting = async (name, value) => {
    await original(name, value);
    if (name === "wifi_on" && value === 0) abort.abort();
  };
  const result = await runAcceptance(options, m.io);
  assert.equal(result.passed, false);
  assert.equal(result.errorCode, "cancelled");
  assert.equal(result.restored.settingsVerified, true);
  const bad = model(),
    raw = bad.io.setSetting;
  bad.io.setSetting = async (name, value) => {
    if (name === "airplane_mode_on" && value === 0)
      throw new Error("restore refused");
    await raw(name, value);
  };
  const failure = await runAcceptance(options, bad.io);
  assert.equal(failure.passed, false);
  assert.equal(
    failure.restoreErrorCode,
    "original-os-settings-restoration-unconfirmed",
  );
  assert.equal(failure.restored.settingsVerified, false);
});
test("evidence disk failure during mutation does not skip physical OS restoration", async () => {
  const m = model(),
    save = m.io.save;
  m.io.save = async (value) => {
    if (value.commands.length) throw new Error("disk-full");
    return save(value);
  };
  await assert.rejects(runAcceptance(options, m.io));
  assert.equal(m.commands.length, 3); // initial command was fenced by evidence failure; restoration still executes all three.
  assert.deepEqual(m.settings(), {
    airplane_mode_on: "0\n",
    wifi_on: "1\n",
    mobile_data: "1\n",
  });
});
