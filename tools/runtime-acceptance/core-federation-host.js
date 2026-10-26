import React from "react";
import { AppRegistry, NativeModules, Platform, View, Text } from "react-native";
import { ModuleScope, ScopeError } from "@foundation/core";
import { ScriptManager } from "@callstack/repack/client";
import {
  loadRemote,
  registerPlugins,
} from "@module-federation/enhanced/runtime";

const runId = __CORE_FEDERATION_RUN_ID__;
const variant = __CORE_FEDERATION_VARIANT__;
const realm = `${runId}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
globalThis.__CORE_MF_REALM__ = realm;
globalThis.__CORE_MF_REMOTE_EVALUATIONS__ = [];
let ordinal = 0;
let writeTail = Promise.resolve();
const listeners = new Set();
const localRecords = [];
function record(kind, more = {}) {
  const value = {
    runId,
    variant,
    realm,
    platform: Platform.OS,
    hermes: !!globalThis.HermesInternal,
    kind,
    ordinal: ++ordinal,
    at: Date.now(),
    ...more,
  };
  console.warn("CORE_FEDERATION_RUNTIME " + JSON.stringify(value));
  if (
    Platform.OS === "ios" &&
    typeof globalThis.nativeLoggingHook === "function"
  ) {
    // Existing synchronous RN logger; no ErrorUtils interception or recovery.
    globalThis.nativeLoggingHook(
      "CORE_FEDERATION_RUNTIME " + JSON.stringify(value),
      3,
    );
  }
  localRecords.push(value);
  if (Platform.OS === "ios") {
    // Release can suppress JS console output. Each call enters the existing
    // native serial file queue before an expected MF error can stop callbacks.
    NativeModules.FoundationFiles.writeTextAtomic(
      `staging/core-federation/${runId}/${realm}.json`,
      JSON.stringify(localRecords),
    ).catch(() => {});
  }
  writeTail = writeTail
    .then(() =>
      fetch(__CORE_FEDERATION_SERVER__ + "/records", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(value),
      }),
    )
    .catch((error) =>
      console.warn("CORE_FEDERATION_RECORD_FAILURE " + String(error)),
    );
  if (
    [
      "mounted",
      "identity-confirmed",
      "lifetime-confirmed",
      "shared-rejected",
      "completed",
      "failed",
    ].includes(kind)
  ) {
    for (const listener of listeners) listener(kind);
  }
  return value;
}
function check(ok, description) {
  if (!ok) throw Error("Probe assertion: " + description);
}
function serializeError(error) {
  return {
    name: String(error?.name),
    message: String(error?.message ?? error),
    code: error?.code === undefined ? null : String(error.code),
  };
}
for (const event of ["resolving", "resolved", "loading", "loaded"]) {
  ScriptManager.shared.on(event, (value) =>
    record("script-" + event, {
      scriptId: value.scriptId,
      caller: value.caller,
      url: value.locator?.url ?? null,
    }),
  );
}
ScriptManager.shared.on("error", (error) =>
  record("script-error", { error: serializeError(error) }),
);
// Highest-priority test-only loopback locator prevents persistent script-cache reuse.
// It does not replace native loading: ScriptManager still invokes the real module.
ScriptManager.shared.addResolver(
  (scriptId, caller, referenceUrl) => {
    if (
      typeof referenceUrl === "string" &&
      referenceUrl.startsWith(__CORE_FEDERATION_SERVER__ + "/remote/")
    )
      return { url: referenceUrl, absolute: true, cache: false };
  },
  { key: "core-federation-owned-loopback", priority: 20000 },
);

const federationErrors = [];
const originalConsoleError = console.error.bind(console);
function observeFederationError(error, source) {
  const value = serializeError(error);
  if (/share|version|satisf|singleton|provided|consume/i.test(value.message)) {
    federationErrors.push({ ...value, source });
    record("federation-error", { error: value, source });
  }
}
// Observe the original errors without suppressing or replacing RN ErrorUtils.
console.error = (...arguments_) => {
  for (const argument of arguments_)
    observeFederationError(argument, "console.error");
  return originalConsoleError(...arguments_);
};
registerPlugins([
  {
    name: "core-federation-error-observer",
    errorLoadRemote({ error, id, lifecycle }) {
      observeFederationError(error, "errorLoadRemote:" + id + ":" + lifecycle);
      return undefined;
    },
  },
]);
async function expectRejectedRemote(id, reason) {
  const before = globalThis.__CORE_MF_REMOTE_EVALUATIONS__.length;
  const errorsBefore = federationErrors.length;
  let loaded, caught;
  try {
    loaded = await loadRemote(id + "/Probe");
  } catch (error) {
    caught = error;
    observeFederationError(error, "loadRemote-catch");
  }
  check(
    globalThis.__CORE_MF_REMOTE_EVALUATIONS__.length === before,
    reason + " remote body must not evaluate",
  );
  const errors = federationErrors.slice(errorsBefore).filter((value) => {
    if (!value.message.includes("@foundation/core")) return false;
    if (reason === "incompatible-version")
      return (
        value.message.includes("0.1.0-next.0") &&
        value.message.includes("0.2.0") &&
        /does not satisfy|unsatisfied/i.test(value.message)
      );
    return (
      value.message.includes("#RUNTIME-012") &&
      value.message.includes("shared.import: false") &&
      value.message.includes("host providing the corresponding lib")
    );
  });
  check(
    errors.length > 0,
    "actual MF sharing error must be observed, not inferred from undefined",
  );
  check(
    caught !== undefined ||
      loaded === undefined ||
      loaded === null ||
      typeof loaded.createScope !== "function",
    "failed load must not supply usable remote exports",
  );
  record("shared-rejected", {
    id,
    reason,
    result: caught
      ? "caught"
      : loaded == null
        ? "resolved-nullish"
        : "resolved-unusable-exports",
    actualFederationErrors: errors,
    remoteEvaluations: globalThis.__CORE_MF_REMOTE_EVALUATIONS__,
  });
}

async function run() {
  record("mounted", {
    nativeScriptManagerPresent:
      typeof NativeModules.ScriptManager?.loadScript === "function",
  });
  check(!!globalThis.HermesInternal, "actual Hermes runtime");
  check(
    typeof NativeModules.ScriptManager?.loadScript === "function",
    "real Native ScriptManager",
  );
  if (NativeModules.FoundationBoot?.getState) {
    const state = await NativeModules.FoundationBoot.getState();
    check(state.recoveryRequired === false, "existing native recovery gate");
    const acknowledged = await NativeModules.FoundationBoot.markHostReady(
      state.bootId,
    );
    record("host-ready", { bootId: state.bootId, acknowledged });
  }
  if (variant === "incompatible") {
    await expectRejectedRemote(
      "core_remote_incompatible",
      "incompatible-version",
    );
    record("completed", {
      outcome: "incompatible-version-rejected",
      remoteEvaluations: globalThis.__CORE_MF_REMOTE_EVALUATIONS__,
    });
    return;
  }
  if (variant === "no-provider") {
    await expectRejectedRemote("core_remote_good", "no-provider");
    record("completed", {
      outcome: "no-provider-rejected",
      remoteEvaluations: globalThis.__CORE_MF_REMOTE_EVALUATIONS__,
    });
    return;
  }
  const remote = await loadRemote("core_remote_good/Probe");
  check(
    remote &&
      remote.marker?.realm === realm &&
      remote.marker.hermes &&
      remote.marker.runId === runId,
    "same actual remote realm/run marker",
  );
  const remoteScope = remote.createScope({
    moduleId: "remote",
    sessionId: runId,
  });
  const hostScope = new ModuleScope({ moduleId: "host", sessionId: runId });
  check(
    ModuleScope === remote.ModuleScope && ScopeError === remote.ScopeError,
    "shared constructors",
  );
  check(
    remoteScope instanceof ModuleScope &&
      remoteScope.constructor === ModuleScope &&
      remote.isScope(hostScope),
    "bidirectional ModuleScope identity",
  );
  const hostError = new ScopeError("timeout");
  check(
    remote.isError(hostError, "timeout"),
    "remote recognizes host ScopeError",
  );
  let remoteError;
  try {
    await remote.disposedError();
  } catch (error) {
    remoteError = error;
  }
  check(
    remoteError instanceof ScopeError &&
      remoteError.constructor === ScopeError &&
      remoteError.code === "disposed",
    "host recognizes actual remote error",
  );
  record("identity-confirmed", {
    moduleScopeConstructorEqual: true,
    scopeErrorConstructorEqual: true,
    remoteInstanceOfHost: true,
    hostInstanceOfRemote: true,
    remoteRecognizesHostError: true,
    hostRecognizesRemoteError: true,
    remoteMarker: remote.marker,
  });
  let releases = 0,
    producerAborted = false,
    resolveLate,
    started;
  const began = new Promise((resolve) => {
    started = resolve;
  });
  remoteScope.add(() => {
    releases++;
  });
  const pending = remoteScope.run((signal) => {
    signal.addEventListener("abort", () => {
      producerAborted = true;
    });
    started();
    return new Promise((resolve) => {
      resolveLate = resolve;
    });
  });
  await began;
  const rejection = pending.then(
    () => {
      throw Error("Late success accepted");
    },
    (error) => error,
  );
  check(
    remoteScope.dispose().length === 0 && remoteScope.dispose().length === 0,
    "clean idempotent disposal",
  );
  const cancelled = await rejection;
  check(
    cancelled instanceof ScopeError &&
      remote.isError(cancelled, "cancelled") &&
      producerAborted &&
      releases === 1,
    "cross-boundary cancelled error and release once",
  );
  resolveLate("late");
  await Promise.resolve();
  let disposed;
  try {
    await remoteScope.run(() => "unreachable");
  } catch (error) {
    disposed = error;
  }
  check(remote.isError(disposed, "disposed"), "no later work after dispose");
  const controller = new AbortController();
  let externalProducerStarted = false;
  controller.abort();
  let externalCancelled;
  try {
    await hostScope.run(
      () => {
        externalProducerStarted = true;
      },
      { signal: controller.signal },
    );
  } catch (error) {
    externalCancelled = error;
  }
  check(
    !externalProducerStarted && remote.isError(externalCancelled, "cancelled"),
    "external pre-abort does not start producer",
  );
  hostScope.dispose();
  record("lifetime-confirmed", {
    releases,
    producerAborted,
    cancelledCode: cancelled.code,
    disposedCode: disposed.code,
    remoteRecognizesHostCancelled: true,
    externalProducerStarted,
    lateValueRejected: true,
  });
  record("completed", {
    outcome: "compatible-identity-and-lifetime",
    remoteEvaluations: globalThis.__CORE_MF_REMOTE_EVALUATIONS__,
  });
}

function App() {
  const [state, setState] = React.useState("starting");
  React.useEffect(() => {
    listeners.add(setState);
    run().catch((error) => {
      record("failed", {
        error: serializeError(error),
        remoteEvaluations: globalThis.__CORE_MF_REMOTE_EVALUATIONS__,
      });
    });
    return () => listeners.delete(setState);
  }, []);
  return React.createElement(
    View,
    {
      style: {
        flex: 1,
        paddingTop: 100,
        paddingHorizontal: 25,
        backgroundColor: "white",
      },
    },
    React.createElement(
      Text,
      { style: { color: "black", fontSize: 23 } },
      "Core Federation verification",
    ),
    React.createElement(
      Text,
      { style: { color: "black" }, testID: "core-federation-status" },
      state,
    ),
    React.createElement(Text, { style: { color: "black" } }, variant),
    React.createElement(
      Text,
      { style: { color: "black", fontSize: 10 } },
      realm,
    ),
  );
}
AppRegistry.registerComponent("Boilerplate", () => App);
