// Test-only actual final-native wire + OS secure-store string diagnostic.
import React, { useEffect, useState } from "react";
import { AppRegistry, NativeModules, ScrollView, Text } from "react-native";
const c = globalThis.__FOUNDATION_SECURITY_PROBE__;
if (
  c?.componentName !== "SecurityConsumer" ||
  !["android", "ios"].includes(c.platform) ||
  !/^http:\/\/localhost:\d+$/.test(c.endpoint)
)
  throw Error("Explicit owned store diagnostic configuration required");
function App() {
  const [display, setDisplay] = useState({ phase: c.phase });
  useEffect(() => {
    let ordinal = 0;
    const n = NativeModules.FoundationSecurity;
    const codes = (s) => Array.from(s, (x) => x.codePointAt(0));
    const ascii = (s) =>
      s.replace(
        /[^\x20-\x7e]/g,
        (x) => "\\u" + x.charCodeAt(0).toString(16).padStart(4, "0"),
      );
    async function call(operation, args) {
      return JSON.parse(
        await n.executeEncoded(
          ascii(
            JSON.stringify({ protocolVersion: 1, operation, arguments: args }),
          ),
        ),
      ).value;
    }
    async function record(kind, value = {}) {
      const r = {
        session: c.session,
        phase: c.phase,
        ordinal: ++ordinal,
        kind,
        value,
        timestamp: Date.now(),
      };
      setDisplay(r);
      const response = await fetch(c.endpoint + "/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(r),
      });
      if (!response.ok) throw Error("collector");
    }
    async function run() {
      if (typeof n.executeEncoded !== "function")
        throw Error("native1-wire-required");
      await record("started", {
        hermes: !!globalThis.HermesInternal,
        scope:
          "Actual native1 wire and OS secure store; diagnostic not strict acceptance",
      });
      for (const [name, value] of [
        ["empty", ""],
        ["unicode", "Unicode 中文 🔐"],
        ["nul", "contains\u0000NUL"],
        ["overwrite", "overwritten"],
        ["controls", "control\u0001DEL\u007fUnicode🔐"],
        ["bom", "\ufeffprefix\u0000中文"],
      ]) {
        await call("write", {
          namespace: c.namespace,
          key: "diagnostic",
          value,
        });
        const read = await call("read", {
          namespace: c.namespace,
          key: "diagnostic",
        });
        await record("store-codepoints", {
          name,
          inputCodes: codes(value),
          readCodes: codes(read),
          inputLength: value.length,
          readLength: read.length,
          equal: read === value,
          inputNativeSha256: await call("sha256", { payload: value }),
          readNativeSha256: await call("sha256", { payload: read }),
        });
        await call("delete", { namespace: c.namespace, key: "diagnostic" });
      }
      await record("complete", {
        observationsOnly: true,
        strictAcceptance: false,
        dedicatedDiagnosticRecordDeleted: true,
      });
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
      <Text>Native1 OS store byte diagnostic</Text>
      <Text selectable>{JSON.stringify(display, null, 2)}</Text>
    </ScrollView>
  );
}
AppRegistry.registerComponent(c.componentName, () => App);
