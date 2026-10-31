import "react-native-url-polyfill/auto";
import React, { useEffect, useState } from "react";
import {
  AppRegistry,
  NativeModules,
  ScrollView,
  Text,
  View,
  Pressable,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import BootHost from "../../../apps/mobile/src/foundation/BootHostRuntime";
import { bootstrapHostSession } from "../../../apps/mobile/src/foundation/host-session-bootstrap";
import { createHostControlServices } from "../../../apps/mobile/src/foundation/host-control-services";
import DebugHost from "../../../apps/mobile/src/foundation/DebugHost";
import { HostSiteProvider } from "../../../apps/mobile/src/foundation/HostSiteContext";
import { useHostServices } from "../../../apps/mobile/src/foundation/HostContext";
const fixture = __FOUNDATION_DEBUG_QUALIFICATION__;
const timing = {
  clock: "performance.now",
  events: [],
  dropped: 0,
  observerErrors: 0,
};
const timingMethods = new Set([
  "getConstants",
  "getCapabilities",
  "getIdentityCapabilities",
  "getDebugIdentityCapabilities",
  "attach",
  "execute",
  "inspect",
  "close",
  "closeRealm",
  "getLifecycleCapabilitiesV3",
  "ensureLifecycleV3",
  "prepareCandidateV3",
  "acknowledgeCleanupV3",
  "inspectLifecycleOperationV3",
  "inspectSessionOperationV3",
  "admitIdentityV3",
  "beginIdentityCleanupV3",
  "completeIdentityCleanupV3",
  "inspectRetiredIdentityV3",
  "compactIdentityMetadataV3",
  "sha256",
]);
const timingStatuses = new Set([
  "ready",
  "blocked",
  "pending",
  "completed",
  "restart-required",
  "acknowledged",
  "prepared",
  "admitted",
  "committed",
  "rejected",
  "recorded",
  "unknown",
]);
const timingCodes = new Set([
  "E_SESSION",
  "E_DISPOSED",
  "E_STALE_FENCE",
  "E_SESSION_UNAVAILABLE",
  "E_LIFECYCLE_NOT_READY",
  "E_RECOVERY_REQUIRED",
  "E_CLEANUP_REQUIRED",
  "E_INVALID_REQUEST",
  "E_CANDIDATE_MISMATCH",
  "E_AUTHENTICATION_UNAVAILABLE",
  "E_AUTHENTICATION_REJECTED",
  "timeout",
  "outcome-unknown",
  "disposed",
  "cancelled",
  "cleanup-failed",
  "invalid-protocol",
  "restart-required",
]);
let timingSequence = 0;
function ownValue(value, key) {
  if (!value || typeof value !== "object") return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}
function timingResult(value, error) {
  const status = ownValue(value, "status");
  const receipt = ownValue(ownValue(value, "receipt"), "status");
  const code = ownValue(error, "code");
  return {
    ...(timingStatuses.has(status) ? { status } : {}),
    ...(timingStatuses.has(receipt) ? { receiptStatus: receipt } : {}),
    ...(error ? { code: timingCodes.has(code) ? code : "other" } : {}),
  };
}
function timingEvent(value) {
  try {
    if (timing.events.length >= 512) {
      timing.dropped++;
      return;
    }
    timing.events.push(value);
    // No per-call file writes or use of the Session/Files gates for observation.
    console.log("qualification-native-timing", JSON.stringify(value));
  } catch {
    timing.observerErrors++;
  }
}
function timedCall(domain, method, work) {
  const start = globalThis.performance?.now();
  if (!Number.isFinite(start)) {
    timing.observerErrors++;
    return work();
  }
  const sequence = ++timingSequence;
  timingEvent({ sequence, domain, method, phase: "start", atMs: start });
  const end = (outcome, value, error) => {
    try {
      const atMs = globalThis.performance.now();
      timingEvent({
        sequence,
        domain,
        method,
        phase: "end",
        atMs,
        durationMs: atMs - start,
        outcome,
        ...timingResult(value, error),
      });
    } catch {
      timing.observerErrors++;
    }
  };
  let result;
  try {
    result = work();
  } catch (error) {
    end("threw", undefined, error);
    throw error;
  }
  try {
    if (result && typeof result.then === "function") {
      // Observe only. Return the original Promise, including its original rejection.
      result.then(
        (value) => end("resolved", value),
        (error) => end("rejected", undefined, error),
      );
    } else end("returned", result);
  } catch {
    timing.observerErrors++;
  }
  return result;
}
function timedBinding(binding, domain) {
  if (!binding || !["object", "function"].includes(typeof binding))
    return binding;
  const methods = new Map();
  const read = (key) => {
    const value = Reflect.get(binding, key, binding);
    if (typeof value !== "function") return value;
    const cached = methods.get(key);
    if (cached?.original === value) return cached.bound;
    const bound = (...args) =>
      timingMethods.has(key)
        ? timedCall(domain, key, () => Reflect.apply(value, binding, args))
        : Reflect.apply(value, binding, args);
    methods.set(key, { original: value, bound });
    return bound;
  };
  // Own accessors avoid invariants of frozen native data properties while all
  // getters and function receivers still use the original native binding.
  const facade = Object.create(Object.getPrototypeOf(binding));
  for (const key of Reflect.ownKeys(binding)) {
    Object.defineProperty(facade, key, {
      configurable: true,
      enumerable:
        Object.getOwnPropertyDescriptor(binding, key)?.enumerable ?? true,
      get: () => read(key),
    });
  }
  return new Proxy(facade, {
    get: (_target, key) => read(key),
    has: (_target, key) => Reflect.has(binding, key),
  });
}
function timedNative(native) {
  return Object.fromEntries(
    Object.entries(native).map(([key, value]) => [
      key,
      ["session", "debug", "images", "files", "network", "security"].includes(
        key,
      )
        ? timedBinding(
            value,
            key === "images" ? "image" : key === "files" ? "storage" : key,
          )
        : value,
    ]),
  );
}
const report = {
  formatVersion: 1,
  purpose: "isolated-compiled-debug-v3-qualification",
  appId: fixture.appId,
  runId: fixture.runId,
  events: [],
  ...(fixture.timingOnly ? { timing } : {}),
};
let tail = Promise.resolve();
function record(kind, value) {
  report.events.push({ kind, at: Date.now(), value });
  report.events = report.events.slice(-100);
  const bytes = JSON.stringify(report);
  tail = tail
    .catch(() => {})
    .then(async () => {
      await NativeModules.FoundationFiles.writeTextAtomic(
        "staging/qualification-debug3-result.json",
        bytes,
      );
    })
    .catch((error) =>
      console.log("qualification-record-error", error.code ?? error.message),
    );
}
NativeModules.FoundationBoot.getState().then(
  (value) =>
    record(
      "initial-native-boot",
      fixture.timingOnly ? { status: "observed" } : value,
    ),
  (error) =>
    record(
      "initial-native-boot-error",
      fixture.timingOnly
        ? timingResult(undefined, error)
        : { code: error.code },
    ),
);
function Probes() {
  const host = useHostServices();
  const [status, setStatus] = useState("ready");
  useEffect(() => {
    const snapshot = host.session?.snapshot();
    if (fixture.timingOnly) {
      record("host-ready", {
        profile: host.profile,
        resourceProtocol: host.session?.resourceProtocol,
        status: snapshot?.status,
        phase: snapshot?.session?.phase,
        cleanupPending: snapshot?.session?.cleanupPending,
      });
      return;
    }
    record("host-ready", {
      profile: host.profile,
      resourceProtocol: host.session?.resourceProtocol,
      session: snapshot?.session,
      configuration: host.configuration
        ? {
            status: host.configuration.snapshot?.().status,
            policy: host.configuration.policy.snapshot(),
          }
        : host.configurationError,
    });
    if (!fixture.sessionId || !fixture.artifactId || !fixture.entry) return;
    let closed = false;
    let active = false;
    const timer = setInterval(async () => {
      if (closed || active) return;
      active = true;
      try {
        const resources = host.session?.resources();
        if (resources?.resourceProtocol === 3) {
          const current = resources.captureCurrent();
          const pointer = await NativeModules.FoundationDebug.moduleFileV3({
            protocolVersion: 3,
            identity: current.identity,
            fence: current.fence,
            moduleLockToken: null,
            operation: "readText",
            path: `pointers/debug/${fixture.sessionId}/demo_a/active.json`,
          });
          if (pointer) {
            const value = JSON.parse(pointer);
            if (
              value.current === fixture.artifactId &&
              value.launching === null &&
              globalThis.demo_a
            ) {
              record("module-healthy", {
                pointer: value,
                current,
                remoteIdentity:
                  globalThis.demo_a?.foundationModuleIdentity ?? "executed",
              });
              clearInterval(timer);
              setStatus("module-healthy");
            }
          }
        }
      } catch (error) {
        if (!closed) setStatus("waiting-for-module");
      } finally {
        active = false;
      }
    }, 750);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [host]);
  const scan = async () => {
    const request = {
      moduleId: "debug-host",
      sessionId: `qualification-scan-${fixture.runId}`,
      requestId: `scan-${Date.now()}`,
    };
    let terminal;
    const pending = NativeModules.FoundationDebug.scan(request).then(
      (value) => {
        terminal = { kind: "decoded", length: value.length };
      },
      (error) => {
        terminal = { kind: "rejected", code: error.code };
      },
    );
    // Queue cancellation in the same JS turn. Scanner is a separate Activity,
    // so ordinary RN timers pause while the camera owns the foreground.
    const cancellation = NativeModules.FoundationDebug.cancel(request);
    const cancelled = await cancellation;
    await pending;
    record("scanner-cancel-drained", { cancelled, terminal });
    setStatus("scanner-cancel-drained");
  };
  const duplicate = async () => {
    const current = host.session.resources().captureCurrent();
    try {
      const accepted = NativeModules.FoundationDebug.evaluateScriptV3({
        protocolVersion: 3,
        identity: current.identity,
        fence: current.fence,
        namespace: `debug/${fixture.sessionId}/demo_a`,
        debugSessionId: fixture.sessionId,
        moduleId: "demo_a",
        artifactId: fixture.artifactId,
        relativePath: fixture.entry,
      });
      record("duplicate-script", { accepted });
    } catch (error) {
      record("duplicate-script", {
        rejected: true,
        code: error.code ?? error.message,
      });
      setStatus("duplicate-script-rejected");
    }
  };
  const retire = async () => {
    const current = host.session.resources().captureCurrent();
    const owner = {
      moduleId: "debug-host",
      sessionId: `qualification-late-${fixture.runId}`,
    };
    const taskId = `late-${Date.now()}`;
    const request = {
      ...owner,
      protocolVersion: 3,
      current,
      authentication: "none",
      requestId: taskId,
      taskId,
      url: fixture.slowUrl,
      headers: {},
      expectedSize: 16384,
      maxBytes: 16384,
    };
    let terminal;
    const late = NativeModules.FoundationNetwork.downloadV3(request).then(
      (value) => {
        terminal = { kind: "unexpected-success", size: value.size };
      },
      (error) => {
        terminal = { kind: "rejected", code: error.code };
      },
    );
    await new Promise((r) => setTimeout(r, 200));
    try {
      await host.session.logout();
      record("logout", { returned: true });
    } catch (error) {
      record("logout", { rejected: true, code: error.code ?? error.message });
    }
    await late;
    record("late-after-retirement", {
      terminal,
      session: host.session.snapshot().session,
    });
    setStatus("late-retired");
  };
  return (
    <View style={{ gap: 16 }}>
      <Text>Qualification probes: {status}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          void scan().catch((e) =>
            record("probe-error", { code: e.code ?? e.message }),
          )
        }
      >
        <Text>Probe scanner cancellation</Text>
      </Pressable>
      {fixture.sessionId &&
      fixture.artifactId &&
      fixture.entry &&
      fixture.slowUrl ? (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              void duplicate().catch((e) =>
                record("probe-error", { code: e.code ?? e.message }),
              )
            }
          >
            <Text>Probe duplicate native execution</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              void retire().catch((e) =>
                record("probe-error", { code: e.code ?? e.message }),
              )
            }
          >
            <Text>Probe identity retirement and late download</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}
function Root() {
  return (
    <SafeAreaProvider>
      <HostSiteProvider profile="internal-tools">
        <SafeAreaView style={{ flex: 1, backgroundColor: "white" }}>
          <ScrollView contentContainerStyle={{ padding: 24, gap: 20 }}>
            <Text style={{ fontSize: 20 }}>
              Debug V3 qualification · {fixture.runId}
            </Text>
            <BootHost
              runtimeId={fixture.runtimeId}
              onBootstrapFailure={(value) => {
                record("bootstrap-failure", value);
                console.log("qualification-bootstrap-failure", value);
              }}
              profile="internal-tools"
              pollConfiguration={fixture.controlPlane === "signed-config"}
              bootstrapSession={async (options) => {
                try {
                  const selected = await (fixture.timingOnly
                    ? timedCall("bootstrap", "hostSession", () =>
                        bootstrapHostSession({
                          ...options,
                          native: timedNative(options.native),
                        }),
                      )
                    : bootstrapHostSession(options));
                  const snapshot = selected.session?.snapshot();
                  const safe = {
                    status: snapshot?.status,
                    error:
                      fixture.timingOnly && snapshot?.error
                        ? timingCodes.has(snapshot.error)
                          ? snapshot.error
                          : "other"
                        : snapshot?.error,
                    phase: snapshot?.session?.phase,
                    cleanupPending: snapshot?.session?.cleanupPending,
                  };
                  record("host-bootstrap-return", safe);
                  console.log("qualification-session-result", safe);
                  return selected;
                } catch (error) {
                  if (fixture.timingOnly) {
                    const safe = timingResult(undefined, error);
                    record("host-bootstrap-error", safe);
                    console.log("qualification-session-error", safe.code);
                    throw error;
                  }
                  console.log(
                    "qualification-session-error",
                    error.code ?? error.message,
                  );
                  throw error;
                }
              }}
              createControls={async (options) => {
                const result = await createHostControlServices(options);
                console.log(
                  "qualification-controls",
                  result.configurationError ?? "configuration-ready",
                );
                return result;
              }}
            >
              <DebugHost>
                <Text>Qualification host ready for a received link</Text>
              </DebugHost>
              <Probes />
            </BootHost>
          </ScrollView>
        </SafeAreaView>
      </HostSiteProvider>
    </SafeAreaProvider>
  );
}
AppRegistry.registerComponent("Boilerplate", () => Root);
