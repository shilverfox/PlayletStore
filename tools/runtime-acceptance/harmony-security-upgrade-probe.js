// Versioned Harmony NUL defect observations. Strict common-method acceptance
// remains in the separately frozen shared security-probe.js.
import React, { useEffect, useState } from "react";
import { AppRegistry, NativeModules, ScrollView, Text } from "react-native";
import { createSecureStore } from "@foundation/security";
const config = globalThis.__FOUNDATION_SECURITY_PROBE__;
if (
  config?.platform !== "harmony" ||
  !["baseline0", "upgrade-read", "downgrade0"].includes(config.phase) ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(config.endpoint)
)
  throw Error("Explicit owned Harmony upgrade config required");
const LEGACY = "legacy 🔐 中文\u0000record";
const NEW = "new 🔑 données\u0000record";
const codes = (value) =>
  Array.from({ length: value.length }, (_, i) => value.charCodeAt(i));
function App() {
  const [display, setDisplay] = useState({ starting: true });
  useEffect(() => {
    let ordinal = 0;
    const record = async (kind, value) => {
      const row = {
        session: config.session,
        phase: config.phase,
        ordinal: ++ordinal,
        kind,
        value,
        timestamp: Date.now(),
      };
      setDisplay(row);
      const response = await fetch(config.endpoint + "/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(row),
      });
      if (!response.ok) throw Error("HTTP receipt failed");
    };
    (async () => {
      const native = NativeModules.FoundationSecurity,
        store = createSecureStore(native, config.namespace);
      const assert = (value, label) => {
        if (!value) throw Error(label);
      };
      await record("started", {
        hermes: !!globalThis.HermesInternal,
        mobileClaim: typeof native.claimReleaseRealm === "function",
      });
      let tag;
      if (config.phase === "baseline0") {
        assert((await store.read("compat")) === null, "new-baseline-namespace");
        await store.write("compat", LEGACY);
        await store.write("empty", "");
        tag = await native.seal(config.scope, "legacy-state\u0000payload");
      }
      const expected = config.phase === "downgrade0" ? NEW : LEGACY;
      const actual = await store.read("compat");
      assert(typeof actual === "string", "persisted-record");
      assert((await store.read("empty")) === "", "persisted-empty");
      const expectedTag =
        config.phase === "baseline0"
          ? tag
          : config.phase === "downgrade0"
            ? config.newTag
            : config.legacyTag;
      const payload =
        config.phase === "downgrade0"
          ? "new-state\u0000payload"
          : "legacy-state\u0000payload";
      assert(
        (await native.verifySeal(config.scope, payload, expectedTag)) === true,
        "existing-seal",
      );
      const observation = {
        matchesFullExpected: actual === expected,
        expectedCodes: codes(expected),
        actualCodes: codes(actual),
        knownOldNulBecomesSpace: actual === expected.replaceAll("\u0000", " "),
        emptyReadable: true,
        sealValid: true,
        nativeInputDigest: await native.sha256(expected),
      };
      await record("credential-observation", observation);
      if (config.phase === "upgrade-read")
        assert(
          observation.matchesFullExpected,
          "fixed-version-reads-complete-old-record",
        );
      else
        assert(
          !observation.matchesFullExpected &&
            observation.knownOldNulBecomesSpace,
          "old-version-defect-control",
        );
      await record("complete", {
        ...observation,
        legacyTag: tag ?? config.legacyTag,
        readOnly: config.phase !== "baseline0",
        oldVersionKnownFailure: config.phase !== "upgrade-read",
      });
    })().catch(async (error) => {
      await record("probe-error", {
        message: String(error),
        code: error.code ?? null,
      });
    });
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64 }}>
      <Text>Versioned native Security upgrade observation</Text>
      <Text selectable>{JSON.stringify(display, null, 2)}</Text>
    </ScrollView>
  );
}
AppRegistry.registerComponent(config.componentName, () => App);
