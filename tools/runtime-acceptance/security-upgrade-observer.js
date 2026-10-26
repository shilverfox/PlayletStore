// Test-only published .0 transport observer. Uses actual raw native methods;
// known NUL truncation is recorded explicitly, never reported as fixed.
import React, { useEffect, useState } from "react";
import { AppRegistry, NativeModules, Text, ScrollView } from "react-native";
const c = globalThis.__FOUNDATION_SECURITY_PROBE__;
if (
  c?.componentName !== "SecurityConsumer" ||
  !["android", "ios"].includes(c.platform) ||
  !["legacy-write", "downgrade-read"].includes(c.phase) ||
  !/^http:\/\/localhost:\d+$/.test(c.endpoint)
)
  throw Error("Owned mobile upgrade observer configuration required");
function App() {
  const [display, setDisplay] = useState({ phase: c.phase });
  useEffect(() => {
    let ordinal = 0;
    const n = NativeModules.FoundationSecurity;
    async function record(kind, value = {}) {
      const row = {
        session: c.session,
        phase: c.phase,
        ordinal: ++ordinal,
        kind,
        value,
        timestamp: Date.now(),
      };
      setDisplay(row);
      const r = await fetch(c.endpoint + "/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(row),
      });
      if (!r.ok) throw Error("collector-http-" + r.status);
    }
    const assert = (v, label) => {
      if (!v) throw Error(label);
    };
    async function run() {
      for (const name of [
        "read",
        "write",
        "delete",
        "sha256",
        "verify",
        "seal",
        "verifySeal",
        "inspectFile",
        "claimReleaseRealm",
      ])
        assert(typeof n?.[name] === "function", "raw-method-" + name);
      assert(
        typeof n.executeEncoded !== "function",
        "published-zero-must-have-no-wire",
      );
      await record("started", {
        hermes: !!globalThis.HermesInternal,
        encodedTransport: false,
        scope:
          "Actual published native .0 raw bridge; known NUL transport defect",
      });
      if (c.phase === "legacy-write") {
        assert(
          (await n.read(c.namespace, "compat")) === null,
          "new-owned-test-namespace",
        );
        await n.write(c.namespace, "compat", c.legacyValue);
        assert(
          (await n.read(c.namespace, "compat")) === c.legacyValue,
          "nonNul-Unicode-compatible",
        );
        await n.write(c.namespace, "empty", "");
        assert((await n.read(c.namespace, "empty")) === "", "empty");
        await n.write(
          c.namespace,
          c.legacyNulKey,
          "old\u0000irrecoverable-tail",
        );
        assert(
          (await n.read(c.namespace, c.legacyNulKey)) ===
            c.legacyNulStoredPrefix,
          "old-stored-prefix",
        );
        const digest = await n.sha256("a\u0000b");
        assert(digest === c.fixture.prefixHash, "observed-prefix-hash");
        const aliasTag = await n.seal(c.scope, "alias\u0000first");
        assert(
          (await n.verifySeal(c.scope, "alias\u0000second", aliasTag)) === true,
          "known-post-Nul-alias",
        );
        const tag = await n.seal(c.scope, c.legacyPayload);
        assert(
          (await n.verifySeal(c.scope, c.legacyPayload, tag)) === true,
          "nonNul-tag",
        );
        await record("known-zero-transport", {
          inputNulHashMatchesPrefix: true,
          postNulMacAliasing: true,
          oldRecordTailRecoverable: false,
        });
        await record("complete", {
          legacyTag: tag,
          legacyValueMatches: true,
          emptyMatches: true,
          scope:
            "Known-bug observation and non-NUL legacy compatibility seed; no strict NUL acceptance",
        });
      } else {
        const actual = await n.read(c.namespace, "compat");
        const full = "new 🔑 données\u0000record";
        assert(
          actual === full || actual === c.newReadPrefix,
          "known-zero-read-value-observation",
        );
        await record("downgrade-read-observation", {
          fullValueReadable: actual === full,
          prefixOnly: actual === c.newReadPrefix,
          utf16Length: actual.length,
          codePoints: Array.from(actual, (x) => x.codePointAt(0)),
          scope:
            "Raw return transport observed independently from known NUL input loss",
        });
        assert(
          (await n.read(c.namespace, c.legacyNulKey)) ===
            c.legacyNulStoredPrefix,
          "old-prefix-still-present",
        );
        assert(
          (await n.verifySeal(c.scope, "new-state\u0000payload", c.newTag)) ===
            false,
          "known-zero-cannot-verify-full-new-Nul-tag",
        );
        await record("complete", {
          oldZeroReadFullValue: actual === full,
          oldZeroReadPrefixOnly: actual === c.newReadPrefix,
          knownZeroCannotVerifyFullNewTag: true,
          wroteCredentials: false,
          deletedCredentials: false,
          expectedRestoredValue: "new full NUL value in native1",
        });
      }
    }
    run().catch(async (e) => {
      try {
        await record("probe-error", {
          message: String(e),
          code: e?.code ?? null,
        });
      } catch {}
    });
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64 }}>
      <Text>Published Security .0 known-bug observation</Text>
      <Text selectable>{JSON.stringify(display, null, 2)}</Text>
    </ScrollView>
  );
}
AppRegistry.registerComponent(c.componentName, () => App);
