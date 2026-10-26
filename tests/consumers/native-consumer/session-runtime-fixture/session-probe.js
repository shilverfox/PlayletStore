import React from "react";
import { AppRegistry, NativeModules, ScrollView, Text } from "react-native";
import { validatePublicSessionV2 } from "@foundation/session/fenced-v2";
const {
  FoundationSession: session,
  FoundationBoot: boot,
  FoundationImage: image,
  SessionRuntimeHost: host,
} = NativeModules;
const appId = "org.example.sessionruntimeconsumer";
const run = "SESSION_RUNTIME";
const rows = [];
let render = () => {};
function report(label, value) {
  const row = { sequence: rows.length + 1, label, value };
  rows.push(row);
  console.log(run, JSON.stringify(row));
  render();
  fetch("http://127.0.0.1:38145/event", {
    method: "POST",
    body: JSON.stringify(row),
    headers: { "Content-Type": "application/json" },
  }).catch(() => {});
}
function check(ok, label) {
  if (!ok) throw Error(label);
}
function id(state) {
  return {
    installation: state.fence.installation,
    appId,
    environment: state.fence.environment,
    accountId: state.accountId,
    generation: state.fence.generation,
  };
}
let state;
let counter = 0;
const operationPrefix = Date.now().toString(36);
async function execute(kind, extra = {}) {
  const request = {
    protocolVersion: 2,
    kind,
    operationId: `${operationPrefix}-${++counter}`,
    fence: state.fence,
    ...extra,
  };
  const reply = await observed("execute." + kind, () =>
    session.execute(request),
  );
  check(reply.receipt.code === "OK", JSON.stringify(reply));
  state = validatePublicSessionV2(reply.receipt.state);
  return { request, reply };
}
async function debug(method, identity, fence) {
  return observed("debug." + method, () =>
    host.debug(method, {
      protocolVersion: 2,
      identity,
      ...(fence ? { fence } : {}),
    }),
  );
}
async function observed(label, work) {
  report("call-start", { label });
  try {
    const value = await work();
    report("call-ok", { label, value });
    return value;
  } catch (error) {
    report("call-error", {
      label,
      code: error.code,
      nativeStackAndroid: error.nativeStackAndroid,
      message: String(error),
    });
    throw error;
  }
}
async function main() {
  for (const name of ["getCapabilities", "attach", "execute", "inspect"])
    check(
      typeof session?.[name] === "function",
      "actual Session metadata " + name,
    );
  const capabilities = await observed("getCapabilities", () =>
    session.getCapabilities({ protocolVersion: 2 }),
  );
  check(capabilities.protocolVersion === 2, "capabilities");
  const b = await observed("boot.getState", () => boot.getState());
  check(!b.recoveryRequired, "boot recovery");
  state = validatePublicSessionV2(
    await observed("attach", () =>
      session.attach({
        protocolVersion: 2,
        bootId: b.bootId,
        environment: "production",
      }),
    ),
  );
  report("attached", {
    boot: b,
    session: state,
    capabilities,
    engine: global.HermesInternal ? "Hermes" : "other",
  });
  await boot.markHostReady(b.bootId);
  report("host-ready-after-attach", { bootId: b.bootId });
  // A cold launch reattaches preserved current ledger. Complete every transaction
  // and leave anonymous so a second OS process can repeat this same path.
  check(state.phase === "anonymous", "initial/final anonymous expected");
  const original = id(state);
  check(
    (await debug("prepare", original, state.fence)).status === "prepared",
    "prepare debug",
  );
  const began = await execute("begin", {
    intent: "switch",
    nextEnvironment: "production",
  });
  const ticket = began.reply.receipt.ticket;
  check((await debug("begin", original)).status === "pending", "begin debug");
  check(
    (await debug("complete", original)).status === "completed",
    "complete actual empty Debug scope",
  );
  await execute("acknowledgeCleanup", {
    ticket,
    completed: ["network", "query", "images", "debug", "storage"],
  });
  const next = { ...id(state), accountId: "fixture-account" };
  check(
    (await debug("prepare", next, state.fence)).status === "prepared",
    "next Debug prepare",
  );
  check(
    (await image.prepareIdentity({ protocolVersion: 2, identity: next }))
      .status === "prepared",
    "Image prepare",
  );
  const committed = await execute("commit", {
    ticket,
    accountId: "fixture-account",
    credentials: {
      accessToken: "synthetic-harness-credential",
      expiresAt: Date.now() + 3600000,
    },
  });
  check(state.phase === "authenticated", "authenticated");
  check(
    (await image.selectIdentity({ protocolVersion: 2, identity: id(state) }))
      .status === "prepared",
    "Image select",
  );
  const inspected = await session.inspect({
    protocolVersion: 2,
    bootId: state.fence.bootId,
    environment: "production",
    operationId: committed.request.operationId,
  });
  check(inspected.status === "committed", "inspect receipt");
  const authenticated = id(state);
  const logout = await execute("begin", {
    intent: "logout",
    nextEnvironment: "production",
  });
  const logoutTicket = logout.reply.receipt.ticket;
  check(
    (
      await image.cleanupIdentity({
        protocolVersion: 2,
        identity: authenticated,
      })
    ).status === "completed",
    "Image durable cleanup",
  );
  check(
    (await debug("begin", authenticated)).status === "pending",
    "Debug logout begin",
  );
  check(
    (await debug("complete", authenticated)).status === "completed",
    "Debug logout completion",
  );
  await execute("acknowledgeCleanup", {
    ticket: logoutTicket,
    completed: ["network", "query", "images", "debug", "storage"],
  });
  await execute("commit", {
    ticket: logoutTicket,
    accountId: null,
    credentials: null,
  });
  check(state.phase === "anonymous", "logout anonymous");
  report("completed", {
    installation: state.fence.installation,
    realm: state.fence.realmId,
    bootId: state.fence.bootId,
    revision: state.fence.revision,
    state,
    actualImageCleanup: true,
    actualDebugEmptyCleanup: true,
    credentialScope: "synthetic test fixture; no real authentication",
    limits: [
      "No network request or query/storage-owned resource created; cleanup ACK for these domains proves protocol persistence, not their IO deletion",
      "Debug host adapter refuses nonempty ModuleStorage; full filesystem cleanup is covered separately by native ports",
    ],
  });
}
function App() {
  const [, set] = React.useState(0);
  React.useEffect(() => {
    render = () => set((v) => v + 1);
    (globalThis.__sessionRuntimeFlight ??= main()).catch((error) =>
      report("failed", { message: String(error), stack: error.stack }),
    );
    return () => {
      render = () => {};
    };
  }, []);
  return React.createElement(
    ScrollView,
    { style: { padding: 20 } },
    React.createElement(
      Text,
      { selectable: true },
      JSON.stringify(rows, null, 2),
    ),
  );
}
AppRegistry.registerComponent("NativeSessionRuntime", () => App);
