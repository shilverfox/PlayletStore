import React from "react";
import { AppRegistry, NativeModules, ScrollView, Text } from "react-native";
import { validatePublicSessionV2 } from "@foundation/session/fenced-v2";
const {
  FoundationSession: session,
  FoundationBoot: boot,
  SessionRuntimeHost: host,
} = NativeModules;
const APP = "org.example.sessionruntimeconsumer";
const rows = [];
let update = () => {};
let state;
let ordinal = 0;
let phase;
const prefix = Date.now().toString(36);
function check(value, label) {
  if (!value) throw Error(label);
}
async function record(label, value) {
  const row = { sequence: rows.length + 1, phase, label, value };
  rows.push(row);
  update();
  console.log("SESSION_AUTH_RESTORATION", JSON.stringify(row));
  const response = await fetch("http://127.0.0.1:38145/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(row),
  });
  check(response.ok, "collector unavailable");
}
function identity(value = state) {
  return {
    installation: value.fence.installation,
    appId: APP,
    environment: value.fence.environment,
    accountId: value.accountId,
    generation: value.fence.generation,
  };
}
async function execute(kind, extra = {}) {
  const reply = await session.execute({
    protocolVersion: 2,
    kind,
    operationId: `auth-${prefix}-${++ordinal}`,
    fence: state.fence,
    ...extra,
  });
  check(reply.receipt.code === "OK", "native operation " + kind);
  state = validatePublicSessionV2(reply.receipt.state);
  return reply.receipt;
}
async function debug(method, target, fence) {
  const value = await host.debug(method, {
    protocolVersion: 2,
    identity: target,
    ...(fence ? { fence } : {}),
  });
  check(
    value.status ===
      { prepare: "prepared", begin: "pending", complete: "completed" }[method],
    "empty Debug " + method,
  );
}
async function cleanup(target) {
  await debug("begin", target);
  await debug("complete", target);
}
async function matched() {
  const result = await host.checkFixtureAuthorization({
    protocolVersion: 2,
    identity: identity(),
    fence: state.fence,
  });
  check(
    result.matched === true && result.tokenReturnedToJavaScript === false,
    "native persisted credential comparison",
  );
  return result;
}
async function main() {
  const response = await fetch("http://127.0.0.1:38145/phase");
  check(response.ok, "phase source");
  const control = await response.json();
  phase = control.phase;
  check(["login", "cold"].includes(phase), "phase");
  check(
    typeof host.checkFixtureAuthorization === "function",
    "actual native comparison bridge",
  );
  const capabilities = await session.getCapabilities({ protocolVersion: 2 });
  check(capabilities.atomicFence === true, "capabilities");
  const b = await boot.getState();
  check(!b.recoveryRequired, "native Boot gate");
  state = validatePublicSessionV2(
    await session.attach({
      protocolVersion: 2,
      bootId: b.bootId,
      environment: "production",
    }),
  );
  check(
    state.fence.installation === control.expectedInstallation,
    "previous owned installation must be retained",
  );
  await boot.markHostReady(b.bootId);
  await record("attached", {
    session: state,
    boot: b,
    engine: global.HermesInternal ? "Hermes" : "other",
  });
  if (phase === "login") {
    check(
      state.phase === "anonymous",
      "owned app must initially be anonymous; never reset unexpected state",
    );
    const old = identity();
    await debug("prepare", old, state.fence);
    const began = await execute("begin", {
      intent: "switch",
      nextEnvironment: "production",
    });
    await cleanup(old);
    await execute("acknowledgeCleanup", {
      ticket: began.ticket,
      completed: ["network", "query", "images", "debug", "storage"],
    });
    const next = {
      ...identity(),
      accountId: "auth-restoration-fixture-account",
    };
    await debug("prepare", next, state.fence);
    // The fixed synthetic value is passed only to the actual native execute. It
    // is never recorded or returned by the native authorization comparison.
    await execute("commit", {
      ticket: began.ticket,
      accountId: "auth-restoration-fixture-account",
      credentials: {
        accessToken: "foundation-auth-restoration-fixture",
        expiresAt: Date.now() + 3600000,
      },
    });
    check(state.phase === "authenticated", "authenticated state");
    const comparison = await matched();
    await record("authenticated", {
      session: state,
      boot: b,
      comparison,
      engine: global.HermesInternal ? "Hermes" : "other",
      scope:
        "Synthetic fixture only; no business authentication backend or network request",
    });
  } else {
    const previous = control.expected;
    check(
      previous && state.phase === "authenticated",
      "authenticated record restored",
    );
    check(
      state.accountId === previous.accountId &&
        state.fence.installation === previous.fence.installation &&
        state.fence.generation === previous.fence.generation,
      "retained authenticated identity",
    );
    check(
      state.fence.bootId !== previous.fence.bootId &&
        state.fence.realmId !== previous.fence.realmId &&
        state.fence.revision > previous.fence.revision,
      "new process fence",
    );
    const restored = state;
    const comparison = await matched();
    await record("restored-authenticated", { session: restored, comparison });
    const target = identity();
    const began = await execute("begin", {
      intent: "logout",
      nextEnvironment: "production",
    });
    await cleanup(target);
    await execute("acknowledgeCleanup", {
      ticket: began.ticket,
      completed: ["network", "query", "images", "debug", "storage"],
    });
    await execute("commit", {
      ticket: began.ticket,
      accountId: null,
      credentials: null,
    });
    check(state.phase === "anonymous", "final logout");
    await record("restored-and-logged-out", {
      restored,
      final: state,
      boot: b,
      comparison,
      engine: global.HermesInternal ? "Hermes" : "other",
      scope:
        "Native-only credential equality result; no token returned to JS or external request",
    });
  }
}
function App() {
  const [, set] = React.useState(0);
  React.useEffect(() => {
    update = () => set((v) => v + 1);
    (globalThis.__sessionAuthRestorationFlight ??= main()).catch((error) =>
      record("failed", {
        message: String(error),
        code: error.code,
        nativeStackAndroid: error.nativeStackAndroid,
      }),
    );
    return () => {
      update = () => {};
    };
  }, []);
  const latest = rows.at(-1);
  return React.createElement(
    ScrollView,
    { style: { padding: 20 } },
    React.createElement(
      Text,
      { selectable: true },
      JSON.stringify({ latest, history: rows }, null, 2),
    ),
  );
}
AppRegistry.registerComponent("NativeSessionRuntime", () => App);
