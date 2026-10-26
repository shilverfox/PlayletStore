// Independent test-only raw bridge diagnostic. Does not relax shared acceptance.
import React, { useEffect, useState } from "react";
import { AppRegistry, NativeModules, ScrollView, Text } from "react-native";
const config = globalThis.__FOUNDATION_SECURITY_PROBE__;
function App() {
  const [last, setLast] = useState({ kind: "starting" });
  useEffect(() => {
    let ordinal = 0;
    async function record(kind, value) {
      const row = {
        session: config.session,
        phase: config.phase,
        ordinal: ++ordinal,
        kind,
        value,
        timestamp: Date.now(),
      };
      setLast(row);
      const r = await fetch(config.endpoint + "/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(row),
      });
      if (!r.ok) throw Error("http-" + r.status);
    }
    const points = (s) => ({
      utf16Length: s.length,
      codePoints: Array.from(s).map((c) => c.codePointAt(0)),
    });
    async function run() {
      const n = NativeModules.FoundationSecurity;
      await record("started", {
        hermes: !!globalThis.HermesInternal,
        scope: "Original raw string bridge; no new-library acceptance",
      });
      for (const c of config.fixture.diagnosticCases) {
        await n.write(config.namespace, c.name, c.value);
        const actual = await n.read(config.namespace, c.name),
          digest = await n.sha256(c.value);
        await record("string-case", {
          name: c.name,
          input: points(c.value),
          output: points(actual),
          equal: actual === c.value,
          nativeSha256: digest,
          expectedHashes: c.hashes,
          shaMatches: {
            full: digest === c.hashes.full,
            prefix: digest === c.hashes.prefix,
            space: digest === c.hashes.space,
          },
          inputUtf8Bytes: c.byteLength,
        });
      }
      const a = "a\u0000b",
        b = "a\u0000c",
        tag = await n.seal(config.scope, a);
      await record("nul-integrity", {
        valid: await n.verifySeal(config.scope, a, tag),
        nulSuffixTamperAccepted: await n.verifySeal(config.scope, b, tag),
        prefixAccepted: await n.verifySeal(config.scope, "a", tag),
        spaceAccepted: await n.verifySeal(config.scope, "a b", tag),
      });
      const f = config.fixture,
        base = {
          algorithm: "ecdsa-p256-sha256",
          publicKey: f.publicKey,
          payload: f.payload,
        };
      const result = {};
      for (const key of ["signature", "prefixSignature", "spaceSignature"])
        try {
          result[key] = await n.verify({ ...base, signature: f[key] });
        } catch (error) {
          result[key] = { code: error.code, message: String(error) };
        }
      await record("nul-p256", { payload: points(f.payload), results: result });
      await record("complete", { legacyTag: tag, diagnosticOnly: true });
    }
    run().catch(async (error) => {
      try {
        await record("probe-error", {
          message: String(error),
          code: error.code ?? null,
        });
      } catch {}
    });
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64 }}>
      <Text style={{ fontSize: 22 }}>Security raw string diagnostic</Text>
      <Text selectable>{JSON.stringify(last, null, 2)}</Text>
    </ScrollView>
  );
}
AppRegistry.registerComponent(config.componentName, () => App);
