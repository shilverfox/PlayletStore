/** Isolated system probe: real public RN token view + native Boot/Session2/HUKS.
 * Credentials are explicit fixture inputs, never backend authentication or V3 authority. */
import "react-native-url-polyfill/auto";
import React, { useEffect, useState } from "react";
import {
  AppRegistry,
  SafeAreaView,
  Text,
  View,
  TurboModuleRegistry,
} from "react-native";
import { createScopedNativeImageLoader } from "@foundation/image/native";
import { FoundationImageTokenView } from "@foundation/image/FoundationImage";
import { createHarmonyNativeSession } from "./NativeSessionHost.js";
const config = globalThis.__HARMONY_IMAGE_PROBE__;
if (
  !config ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.endpoint) ||
  config.fixtureAuthentication !== true
)
  throw Error("E_PROBE_CONFIGURATION");
const ACCOUNTS = ["image-fixture-A", "image-fixture-B"];
const need = (value, code) => {
  if (!value) throw Error(code);
};
const SAFE_CODES = new Set([
  "E_PROBE_CONFIGURATION",
  "E_IMAGE_PROBE",
  "E_CANCELLED",
  "E_PROBE_HTTP",
  "E_VISUAL_BARRIER",
  "E_VISUAL_BARRIER_TIMEOUT",
  "E_NETWORK_BARRIER_TIMEOUT",
  "E_PROBE_PHASE",
  "E_BOOT_RECOVERY",
  "E_SESSION2_REQUIRED",
  "E_TOKEN_VIEW_REQUIRED",
  "E_FOREIGN_SESSION",
  "E_COLD_RESTORE",
  "E_SESSION2_NOT_READY",
  "E_LOCAL_QUERY",
  "E_PRIVATE_QUERY",
  "E_CANCEL_RACE",
  "E_RETIRED_LATE_TOKEN",
  "E_RETIRE_RACE",
  "E_FIXTURE_PNG",
  "E_OLD_IDENTITY_ACCEPTED",
  "E_CHECKPOINT",
  "E_COLD_RETIREMENT",
  "E_RAW_NOT_DRAINED",
  "E_IMAGE_IDENTITY_RETIRED",
  "E_IMAGE_IDENTITY_STALE",
  "E_IMAGE_IDENTITY_REQUIRED",
  "E_IMAGE_CANCELLED",
]);
const codeOf = (error) =>
  SAFE_CODES.has(error?.code)
    ? error.code
    : SAFE_CODES.has(error?.message)
      ? error.message
      : "E_IMAGE_PROBE";
const token = (accountId) => `fixture-image-token-${accountId}`;
const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
const COUNTERS = [
  "loaded",
  "released",
  "rawPending",
  "cancelled",
  "retiredRejected",
  "queries",
  "restored",
];
async function runProbe({ getNative, render, showStatus, lifetime }) {
  let ordinal = 0,
    rawSequence = 0,
    host;
  const counts = Object.fromEntries(COUNTERS.map((name) => [name, 0]));
  const owner = {
    moduleId: "image-probe",
    sessionId: "controlled-system-probe",
  };
  const guard = () => need(!lifetime.signal.aborted, "E_CANCELLED");
  const read = async (path) => {
    const response = await fetch(config.endpoint + path);
    need(response.ok, "E_PROBE_HTTP");
    return response.json();
  };
  const record = async (kind, value = {}) => {
    guard();
    const response = await fetch(config.endpoint + "/records", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ordinal: ++ordinal,
        kind,
        run: config.run,
        timestamp: Date.now(),
        value: { ...value, counts: { ...counts } },
      }),
    });
    need(response.ok, "E_PROBE_HTTP");
  };
  async function visual(name, patterns) {
    await record("visual-request", { name, patterns });
    // Only the host's actual screenshot/pixel observer can acknowledge this.
    // onLayout, a bound token, or a fulfilled load never means pixels displayed.
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      guard();
      const result = await read("/barrier/" + name);
      if (result.passed === true) return;
      if (result.failed === true) throw Error("E_VISUAL_BARRIER");
      await pause();
    }
    throw Error("E_VISUAL_BARRIER_TIMEOUT");
  }
  const native = getNative("FoundationImage");
  const rawLoads = new Set();
  function rawLoad(identity, source) {
    const requestId = `image-raw-${++rawSequence}`;
    const raw = native.load({
      protocolVersion: 1,
      ...owner,
      requestId,
      identity,
      appId: identity.appId,
      environment: identity.environment,
      accountId: identity.accountId,
      accountGeneration: identity.generation,
      privacy: "private",
      width: 160,
      height: 160,
      cachePolicy: "refresh",
      source,
    });
    counts.rawPending++;
    const settled = Promise.resolve(raw)
      .then(
        (value) => ({ value }),
        (error) => ({ error }),
      )
      .finally(() => {
        counts.rawPending--;
        rawLoads.delete(settled);
      });
    rawLoads.add(settled);
    return { requestId, settled };
  }
  async function waitRequest(name) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      guard();
      if ((await read("/network-state/" + name)).started === true) return;
      await pause();
    }
    throw Error("E_NETWORK_BARRIER_TIMEOUT");
  }
  async function releaseNetwork(name) {
    const response = await fetch(config.endpoint + "/release/" + name, {
      method: "POST",
    });
    need(response.ok, "E_PROBE_HTTP");
  }
  const source = (name, accountId) => ({
    kind: "remote",
    uri: config.endpoint + "/" + name + ".png",
    headers: { "X-Fixture-Account": accountId },
    authorizationIdentity: "fixture-image-" + accountId,
  });
  const request = (accountId, cachePolicy = "refresh") => ({
    source: source(
      accountId === ACCOUNTS[0] ? "pattern-a" : "pattern-b",
      accountId,
    ),
    privacy: "private",
    width: 160,
    height: 160,
    cachePolicy,
  });
  const makeLoader = async (identity) => {
    const loader = createScopedNativeImageLoader(owner);
    await loader.selectIdentity(identity);
    return loader;
  };
  try {
    const { phase } = await read("/control");
    need(["first", "cold"].includes(phase), "E_PROBE_PHASE");
    const boot = getNative("FoundationBoot"),
      state = await boot.getState();
    need(!state.recoveryRequired, "E_BOOT_RECOVERY");
    const session = getNative("FoundationSession");
    const caps = await session.getCapabilities({
      protocolVersion: 2,
    });
    need(
      caps.protocolVersion === 2 &&
        caps.atomicFence &&
        caps.secureTombstone &&
        caps.operationReceipts,
      "E_SESSION2_REQUIRED",
    );
    need(
      native.capabilities?.tokenView === true &&
        native.capabilities?.durableIdentityCleanup === 2,
      "E_TOKEN_VIEW_REQUIRED",
    );
    // Read the real public state through this same native owner before the host
    // composition performs restore/cleanup. A foreign or incomplete operation
    // is evidence to inspect, never permission to clear or replace its account.
    const before = await session.attach({
      protocolVersion: 2,
      bootId: state.bootId,
      environment: "production",
    });
    need(
      !before.cleanupPending &&
        ["anonymous", "authenticated"].includes(before.phase) &&
        (before.accountId === null || ACCOUNTS.includes(before.accountId)),
      "E_FOREIGN_SESSION",
    );
    host = await createHarmonyNativeSession({
      bootId: state.bootId,
      getNative,
      signal: lifetime.signal,
      configuration: {
        appId: config.appId,
        environment: "production",
        baseUrl: "https://example.com/",
        authProvider: {
          async validate(input) {
            need(
              ACCOUNTS.includes(input.accountId) &&
                input.credentials.accessToken === token(input.accountId),
              "E_FOREIGN_SESSION",
            );
            counts.restored++;
            return input.credentials;
          },
          async refresh() {
            return null;
          },
        },
      },
    });
    const initial = host.snapshot().session;
    need(
      !initial.cleanupPending &&
        (initial.accountId === null || ACCOUNTS.includes(initial.accountId)),
      "E_FOREIGN_SESSION",
    );
    if (phase === "cold")
      need(
        initial.phase === "authenticated" &&
          initial.accountId === ACCOUNTS[1] &&
          counts.restored > 0,
        "E_COLD_RESTORE",
      );
    await record("attached", {
      phase,
      fixtureAuthentication: true,
      restored: counts.restored,
    });
    const switchTo = async (accountId) => {
      await host.switchAccount(accountId, {
        accessToken: token(accountId),
        refreshToken: "fixture-image-refresh",
        expiresAt: Date.now() + 3600000,
      });
      guard();
      need(
        host.snapshot().session.phase === "authenticated" &&
          !host.snapshot().session.cleanupPending,
        "E_SESSION2_NOT_READY",
      );
      return host.resources().identity;
    };
    const files = getNative("FoundationFiles");
    const checkpointPath = "staging/image-system-checkpoint.json";
    if (phase === "first") {
      const identityA = await switchTo(ACCOUNTS[0]);
      const loaderA = await makeLoader(identityA);
      // A real PNG on the real app filesystem: no fake decoder or PixelMap.
      const pngPath = "staging/image-system-pattern.png";
      const fixtureExists = (await files.listChildren("staging")).some(
        (item) => item.name === "image-system-pattern.png",
      );
      if (fixtureExists)
        need(
          (await files.readBase64(pngPath)) === config.patternBase64,
          "E_FIXTURE_PNG",
        );
      else await files.writeBase64(pngPath, config.patternBase64);
      const localRequest = {
        source: { kind: "file", handle: pngPath },
        privacy: "public",
        width: 160,
        height: 160,
        cachePolicy: "default",
      };
      const local = await loaderA.load(localRequest).promise;
      counts.loaded++;
      render({ a: local.binding, b: null });
      await visual("public-visible", { a: 1, b: 0 });
      need(
        (await loaderA.query(localRequest)).cache === "none",
        "E_LOCAL_QUERY",
      );
      counts.queries++;
      await loaderA.release(local.token);
      counts.released++;
      // Keep exactly the old binding mounted. Native revocation must clear it.
      await visual("public-release-empty", { a: 0, b: 0 });
      const a = await loaderA.load(request(ACCOUNTS[0])).promise;
      counts.loaded++;
      render({ a: a.binding, b: { ...a.binding, moduleId: "wrong-owner" } });
      await visual("private-a-owner-isolation", { a: 1, b: 0 });
      need(
        (await loaderA.query(request(ACCOUNTS[0], "cache-only"))).cache ===
          "disk",
        "E_PRIVATE_QUERY",
      );
      counts.queries++;
      const cancel = rawLoad(identityA, source("slow-cancel", ACCOUNTS[0]));
      await waitRequest("slow-cancel");
      await native.cancel({ ...owner, requestId: cancel.requestId });
      await releaseNetwork("slow-cancel");
      const cancelled = await cancel.settled;
      need(cancelled.error?.code === "E_CANCELLED", "E_CANCEL_RACE");
      counts.cancelled++;
      await visual("cancel-keeps-existing-a", { a: 1, b: 0 });
      const retiring = rawLoad(identityA, source("slow-retire", ACCOUNTS[0]));
      await waitRequest("slow-retire");
      const identityB = await switchTo(ACCOUNTS[1]);
      await releaseNetwork("slow-retire");
      const late = await retiring.settled;
      if (late.value) {
        await native.release({ ...owner, token: late.value.token });
        throw Error("E_RETIRED_LATE_TOKEN");
      }
      need(
        [
          "E_CANCELLED",
          "E_IMAGE_IDENTITY_RETIRED",
          "E_IMAGE_IDENTITY_STALE",
        ].includes(late.error?.code),
        "E_RETIRE_RACE",
      );
      counts.retiredRejected++;
      const loaderB = await makeLoader(identityB);
      const b = await loaderB.load(request(ACCOUNTS[1])).promise;
      counts.loaded++;
      render({ a: a.binding, b: b.binding });
      await visual("retire-a-preserves-b", { a: 0, b: 1 });
      let oldRejected = false;
      try {
        const old = await loaderA.load(request(ACCOUNTS[0])).promise;
        await loaderA.release(old.token);
      } catch (error) {
        oldRejected = [
          "E_IMAGE_IDENTITY_RETIRED",
          "E_IMAGE_IDENTITY_STALE",
          "E_IMAGE_IDENTITY_REQUIRED",
          "E_IMAGE_CANCELLED",
        ].includes(codeOf(error));
      }
      need(oldRejected, "E_OLD_IDENTITY_ACCEPTED");
      counts.retiredRejected++;
      await files.writeTextAtomic(
        checkpointPath,
        JSON.stringify({ schemaVersion: 1, retired: identityA }),
      );
      await loaderB.release(b.token);
      counts.released++;
      await visual("release-b-empty", { a: 0, b: 0 });
    } else {
      const saved = JSON.parse(await files.readText(checkpointPath));
      need(
        saved.schemaVersion === 1 && saved.retired?.appId === config.appId,
        "E_CHECKPOINT",
      );
      let refused = false;
      try {
        await makeLoader(saved.retired);
      } catch (error) {
        refused = [
          "E_IMAGE_IDENTITY_RETIRED",
          "E_IMAGE_IDENTITY_STALE",
          "E_IMAGE_IDENTITY_REQUIRED",
        ].includes(codeOf(error));
      }
      need(refused, "E_COLD_RETIREMENT");
      counts.retiredRejected++;
      const current = host.resources().identity,
        loaderB = await makeLoader(current);
      const b = await loaderB.load(request(ACCOUNTS[1])).promise;
      counts.loaded++;
      render({ a: null, b: b.binding });
      await visual("cold-b-visible", { a: 0, b: 1 });
      await loaderB.release(b.token);
      counts.released++;
      await visual("cold-release-empty", { a: 0, b: 0 });
    }
    await Promise.all([...rawLoads]);
    need(counts.rawPending === 0, "E_RAW_NOT_DRAINED");
    await boot.markHostReady(state.bootId);
    await host.dispose();
    host = undefined;
    await record("complete", {
      phase,
      fixtureAuthentication: true,
      backendAuthenticationQualified: false,
      source3Qualified: false,
    });
    showStatus("PASS " + phase + " · actual visual barriers acknowledged");
  } catch (error) {
    showStatus("FAIL " + codeOf(error));
    await record("error", { code: codeOf(error) }).catch(() => {});
    throw error;
  } finally {
    await host?.dispose().catch(() => {});
  }
}
function Probe() {
  const [status, setStatus] = useState(
    "Real Session2 / HUKS / RN tokenView probe",
  );
  const [bindings, setBindings] = useState({ a: null, b: null });
  useEffect(() => {
    const lifetime = new AbortController();
    void runProbe({
      getNative: (name) => TurboModuleRegistry.getEnforcing(name),
      render: setBindings,
      showStatus: setStatus,
      lifetime,
    }).catch(() => {});
    return () => lifetime.abort();
  }, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#fff" }}>
      <Text accessibilityLabel="image-system-probe-root">
        IMAGE SYSTEM PROBE
      </Text>
      <Text>{status}</Text>
      <Text>
        Fixture account authorization only; not backend auth or schema3.
      </Text>
      <View style={{ flexDirection: "row", gap: 12, padding: 12 }}>
        <FoundationImageTokenView
          binding={bindings.a}
          resizeMode="stretch"
          style={{ width: 160, height: 160, backgroundColor: "#fff" }}
        />
        <FoundationImageTokenView
          binding={bindings.b}
          resizeMode="stretch"
          style={{ width: 160, height: 160, backgroundColor: "#fff" }}
        />
      </View>
    </SafeAreaView>
  );
}
AppRegistry.registerComponent(config.componentName, () => Probe);
