/** Test-only RN probe. Uses current product Host composition/public SDK/native
 * bridges. The authentication backend is an explicit fixture, never production. */
import React, { useEffect, useState } from "react";
import { AppRegistry, Text, View, TurboModuleRegistry } from "react-native";
import { createHarmonyNativeSession } from "./NativeSessionHost.js";
const config = globalThis.__HARMONY_SESSION_PROBE__;
if (!config || !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.endpoint))
  throw Error("probe loopback required");
let ordinal = 0;
async function record(kind, value) {
  const row = {
    ordinal: ++ordinal,
    kind,
    value,
    timestamp: Date.now(),
    run: config.run,
  };
  await fetch(config.endpoint + "/records", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(row),
  });
  return row;
}
const need = (ok, message) => {
  if (!ok) throw Error(message);
};
async function rejected(work, code) {
  try {
    await work();
    throw Error("expected rejection " + code);
  } catch (error) {
    need(error.code === code, "wrong rejection " + code + ":" + error.code);
  }
}
function Probe() {
  const [status, setStatus] = useState("Preparing real Session probe");
  useEffect(() => {
    let host;
    const bridges = new Map(),
      calls = [];
    const getNative = (name) => {
      if (bridges.has(name)) return bridges.get(name);
      const raw = TurboModuleRegistry.getEnforcing(name);
      const module = new Proxy(raw, {
        get(target, key) {
          const value = target[key];
          if (typeof value !== "function") return value;
          return (...args) => {
            calls.push(name + "." + String(key));
            return value.apply(target, args);
          };
        },
      });
      bridges.set(name, module);
      return module;
    };
    (async () => {
      const control = await (await fetch(config.endpoint + "/control")).json(),
        phase = control.phase;
      need(["first", "cold"].includes(phase), "unknown phase");
      const boot = getNative("FoundationBoot"),
        state = await boot.getState();
      need(!state.recoveryRequired, "Boot recovery");
      const session = getNative("FoundationSession"),
        image = getNative("FoundationImage"),
        debug = getNative("FoundationDebug");
      const caps = await session.getCapabilities({ protocolVersion: 2 });
      need(
        caps.protocolVersion === 2 &&
          caps.atomicFence &&
          caps.secureTombstone &&
          caps.operationReceipts,
        "Session caps",
      );
      need(image.capabilities?.durableIdentityCleanup === 2, "Image v2");
      const debugCaps = await debug.getIdentityCapabilities({
        protocolVersion: 2,
      });
      need(
        debugCaps.sessionFence && debugCaps.durableIdentityCleanup,
        "Debug v2",
      );
      let restored = 0;
      host = await createHarmonyNativeSession({
        configuration: {
          appId: config.appId,
          environment: "production",
          baseUrl: "https://example.com/",
          authProvider: {
            async validate(input) {
              need(
                input.accountId === "runtime-account-A" &&
                  input.credentials.accessToken ===
                    "fixture-token-" + config.run,
                "fixture restore credentials",
              );
              restored++;
              return input.credentials;
            },
            async refresh() {
              return null;
            },
          },
        },
        bootId: state.bootId,
        getNative,
        signal: new AbortController().signal,
      });
      const initial = host.snapshot();
      if (phase === "first")
        need(
          initial.session.phase === "anonymous",
          "owned identity must begin fresh",
        );
      else
        need(
          initial.session.phase === "authenticated" &&
            initial.session.accountId === "runtime-account-A" &&
            restored === 1,
          "cold HUKS credentials restore",
        );
      await record("attached", {
        phase,
        state: initial.session,
        bootId: state.bootId,
        fixtureAuthentication: true,
        restored,
      });
      if (phase === "first")
        await host.switchAccount("runtime-account-A", {
          accessToken: "fixture-token-" + config.run,
          refreshToken: "fixture-refresh-" + config.run,
          expiresAt: Date.now() + 3600000,
        });
      const authenticated = host.snapshot(),
        identity = host.resources().identity,
        fence = authenticated.session.fence;
      need(
        authenticated.session.phase === "authenticated",
        "authenticated fixture",
      );
      const network = getNative("FoundationNetwork");
      await rejected(
        () =>
          network.requestFenced({
            protocolVersion: 2,
            requestId: "wrong-" + phase,
            taskId: "probe",
            moduleId: "probe",
            sessionId: "probe",
            url: "https://example.com/",
            method: "GET",
            headers: {},
            maxResponseBytes: 65536,
            identity,
            fence: { ...fence, revision: 0 },
            authentication: "native-session",
          }),
        "E_STALE_FENCE",
      );
      await rejected(
        () =>
          network.requestFenced({
            protocolVersion: 2,
            requestId: "header-" + phase,
            taskId: "probe",
            moduleId: "probe",
            sessionId: "probe",
            url: "https://example.com/",
            method: "GET",
            headers: { Authorization: "fixture-forbidden" },
            maxResponseBytes: 65536,
            identity,
            fence,
            authentication: "native-session",
          }),
        "E_INVALID_REQUEST",
      );
      const rawStale = {
        protocolVersion: 2,
        kind: "beginRefresh",
        operationId: "probe-receipt-" + phase + "-" + config.run,
        fence: { ...fence, revision: 0 },
      };
      const receipt = await session.execute(rawStale);
      need(receipt.receipt.code === "STALE_FENCE", "stale native receipt");
      const replay = await session.execute(rawStale);
      need(
        JSON.stringify(receipt.receipt) === JSON.stringify(replay.receipt),
        "durable receipt replay",
      );
      need(
        (
          await session.inspect({
            protocolVersion: 2,
            bootId: state.bootId,
            environment: "production",
            operationId: rawStale.operationId,
          })
        ).code === "STALE_FENCE",
        "inspect actual receipt",
      );
      await record("native-contracts", {
        phase,
        networkWrongFenceRejected: true,
        jsAuthorizationRejected: true,
        receiptReplay: true,
        inspect: true,
      });
      const owned = {
        protocolVersion: 2,
        identity,
        fence,
        debugSessionId: "probe-session",
        moduleId: "probe-module",
        namespace: "debug/probe-session/probe-module",
      };
      const owner = { moduleId: "probe-module", sessionId: "probe-owner" };
      const productionMethods = {
        registerIdentitySession: { ...owned, owner },
        registerIdentityStage: {
          ...owned,
          stage: "staging/modules-debug-v2-probe",
        },
        registerIdentityRepair: {
          ...owned,
          journal: "journals/debug-v2-probe.json",
          stage: "staging/modules-debug-v2-probe",
          target: "installed/" + owned.namespace + "/" + "a".repeat(64),
          quarantine: "quarantine/debug-v2-probe",
        },
        registerIdentityHandoff: {
          ...owned,
          owner,
          digest: "a".repeat(64),
          link: "foundation-debug://session?url=https://example.com/",
          expiresAt: Date.now() + 60000,
        },
        consumeIdentityHandoff: { protocolVersion: 2, identity, fence, owner },
        clearIdentityHandoff: { ...owned, owner, digest: "a".repeat(64) },
        markIdentityExecuting: owned,
      };
      for (const [name, input] of Object.entries(productionMethods))
        await rejected(
          () => debug[name](input),
          "E_DEBUG_IDENTITY_UNAVAILABLE",
        );
      await record("production-debug", {
        phase,
        methods: Object.keys(productionMethods),
        registrationDenied: true,
        internalHost: false,
      });
      const old = host.resources();
      old.query.setQueryData(["private-probe"], { value: "fixture" });
      await host.logout();
      need(
        old.signal.aborted &&
          old.query.getQueryData(["private-probe"]) === undefined,
        "Query release",
      );
      need(
        host.snapshot().session.phase === "anonymous" &&
          !host.snapshot().session.cleanupPending,
        "five-domain logout",
      );
      try {
        old.captureFence();
        throw Error("old resource unexpectedly current");
      } catch (error) {
        need(/stale|cancelled/.test(error.message), "late resource rejection");
      }
      for (const method of [
        "FoundationImage.cleanupIdentity",
        "FoundationDebug.completeIdentityCleanup",
        "FoundationNetwork.retireIdentity",
        "FoundationFiles.writeTextAtomic",
      ])
        need(calls.includes(method), "missing actual cleanup bridge " + method);
      await record("five-domain-cleanup", {
        phase,
        state: host.snapshot().session,
        queryCleared: true,
        imageCleanup: calls.includes("FoundationImage.cleanupIdentity"),
        debugCleanup: calls.includes("FoundationDebug.completeIdentityCleanup"),
        networkRetirement: calls.includes("FoundationNetwork.retireIdentity"),
        storageWrites: calls.includes("FoundationFiles.writeTextAtomic"),
      });
      await host.switchAccount("runtime-account-A", {
        accessToken: "fixture-token-" + config.run,
        refreshToken: "fixture-refresh-" + config.run,
        expiresAt: Date.now() + 3600000,
      });
      await boot.markHostReady(state.bootId);
      const final = host.snapshot().session;
      await host.dispose();
      await record("complete", {
        phase,
        initial: initial.session,
        final,
        calls: [...new Set(calls)],
        fixtureAuthentication: true,
        externalTransportNotExercised: true,
        privateImageDecoderNotExercised: true,
      });
      setStatus(
        "PASS " +
          phase +
          " " +
          JSON.stringify({
            installation: final.fence.installation,
            generation: final.fence.generation,
            realm: final.fence.realmId,
          }),
      );
    })().catch(async (error) => {
      setStatus("FAIL " + error.code + " " + error.message);
      await record("error", {
        code: error.code ?? null,
        message: error.message,
      }).catch(() => {});
      await host?.dispose().catch(() => {});
    });
    return () => {
      void host?.dispose().catch(() => {});
    };
  }, []);
  return (
    <View>
      <Text>{status}</Text>
    </View>
  );
}
AppRegistry.registerComponent(config.componentName, () => Probe);
