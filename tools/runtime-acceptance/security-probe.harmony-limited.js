// H-only derived test copy of shared06ff43e...: one explicit OS fixture setup limit.
// Test-only RN entry. All storage/crypto operations call the actual native bridge.
// Node creates only a public P256 verification fixture; no private key enters JS.
import React, { useEffect, useState } from "react";
import { AppRegistry, NativeModules, ScrollView, Text } from "react-native";
import {
  createSecureStore,
  createNativeDigest,
  createNativeSignatureVerifier,
  createNativeFileInspector,
  createNativeIntegrity,
} from "@foundation/security";

const config = globalThis.__FOUNDATION_SECURITY_PROBE__;
if (
  !config?.componentName ||
  !["android", "ios", "harmony"].includes(config.platform) ||
  !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(config.endpoint) ||
  !["legacy-write", "final-read", "legacy-verify"].includes(config.phase)
)
  throw Error("Explicit owned Security probe configuration required");
const LEGACY = "legacy 🔐 中文\u0000record";
const NEW = "new 🔑 données\u0000record";
const SCOPE = config.scope;
// Independent test client of the additive native wire. SDK factories below also
// independently select executeEncoded, exercising the installed public SDK.
function safeBinding(raw) {
  if (typeof raw?.executeEncoded !== "function") return raw;
  const invoke = async (operation, args) => {
    const input = JSON.stringify({
      protocolVersion: 1,
      operation,
      arguments: args,
    }).replace(
      /[^\x20-\x7e]/g,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    );
    const output = await raw.executeEncoded(input);
    if (typeof output !== "string" || /[^\x20-\x7e]/.test(output))
      throw Error("non-ASCII-wire-response");
    const frame = JSON.parse(output);
    if (
      !frame ||
      Object.keys(frame).sort().join(",") !== "protocolVersion,value" ||
      frame.protocolVersion !== 1
    )
      throw Error("invalid-wire-response");
    return frame.value;
  };
  return {
    executeEncoded: (input) => raw.executeEncoded(input),
    claimReleaseRealm:
      typeof raw.claimReleaseRealm === "function"
        ? () => raw.claimReleaseRealm()
        : undefined,
    read: (namespace, key) => invoke("read", { namespace, key }),
    write: (namespace, key, value) =>
      invoke("write", { namespace, key, value }),
    delete: (namespace, key) => invoke("delete", { namespace, key }),
    sha256: (payload) => invoke("sha256", { payload }),
    verify: (input) => invoke("verify", input),
    inspectFile: (handle) => invoke("inspectFile", { handle }),
    seal: (scope, payload) => invoke("seal", { scope, payload }),
    verifySeal: (scope, payload, tag) =>
      invoke("verifySeal", { scope, payload, tag }),
  };
}
function App() {
  const [display, setDisplay] = useState({
    stage: "starting",
    phase: config.phase,
  });
  useEffect(() => {
    let ordinal = 0;
    async function record(kind, value = {}) {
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
      if (!response.ok) throw Error("record-http-" + response.status);
    }
    async function run() {
      const rawNative = NativeModules.FoundationSecurity;
      const native = safeBinding(rawNative);
      for (const name of [
        "read",
        "write",
        "delete",
        "sha256",
        "verify",
        "seal",
        "verifySeal",
        "inspectFile",
      ])
        if (typeof rawNative?.[name] !== "function")
          throw Error("missing-native-" + name);
      const store = createSecureStore(native, config.namespace);
      const assert = (value, label) => {
        if (!value) throw Error(label);
      };
      const reject = async (call, label) => {
        let caught;
        try {
          await call();
        } catch (error) {
          caught = error;
        }
        assert(!!caught, label);
        return caught?.code ?? "rejected";
      };
      await record("started", {
        hermes: !!globalThis.HermesInternal,
        bridgeMethods: [
          "read",
          "write",
          "delete",
          "sha256",
          "verify",
          "seal",
          "verifySeal",
          "inspectFile",
        ],
        mobileClaim: typeof native.claimReleaseRealm === "function",
        encodedTransport: typeof rawNative.executeEncoded === "function",
      });
      if (config.platform !== "harmony") {
        assert(
          typeof rawNative.claimReleaseRealm === "function",
          "mobile-claim-bridge-required",
        );
        const realm = await native.claimReleaseRealm();
        assert(typeof realm === "string" && realm.length > 10, "first-realm");
        const code = await reject(
          () => native.claimReleaseRealm(),
          "claim-twice",
        );
        assert(code === "E_REALM", "claim-error-code");
        await record("claim-once", { realm, secondCode: code });
      } else
        await record("platform-difference", {
          claimReleaseRealm: "not supported",
        });
      if (config.phase === "legacy-write") {
        assert(
          (await store.read("compat")) === null,
          "legacy-test-namespace-must-be-new",
        );
        await store.write("compat", config.legacyValue ?? LEGACY);
        assert(
          (await store.read("compat")) === (config.legacyValue ?? LEGACY),
          "legacy-read-after-write",
        );
        await store.write("empty", "");
        assert((await store.read("empty")) === "", "legacy-empty");
        const tag = await native.seal(
          SCOPE,
          config.legacyPayload ?? "legacy-state\u0000payload",
        );
        assert(
          (await native.verifySeal(
            SCOPE,
            config.legacyPayload ?? "legacy-state\u0000payload",
            tag,
          )) === true,
          "legacy-seal",
        );
        await record("complete", {
          legacyTag: tag,
          legacyValueMatches: true,
          emptyMatches: true,
        });
        return;
      }
      if (config.phase === "legacy-verify") {
        assert(
          (await store.read("compat")) === NEW,
          "old-native-reads-new-record",
        );
        assert(
          (await native.verifySeal(
            SCOPE,
            "new-state\u0000payload",
            config.newTag,
          )) === true,
          "old-native-verifies-new-tag",
        );
        await store.delete("compat");
        await store.delete("empty");
        assert((await store.read("compat")) === null, "compat-cleanup");
        await record("complete", {
          newRecordReadableByOldNative: true,
          newTagVerifiableByOldNative: true,
          dedicatedRecordsDeleted: true,
        });
        return;
      }
      assert(
        (await store.read("compat")) === (config.legacyValue ?? LEGACY),
        "new-native-reads-old-record",
      );
      assert((await store.read("empty")) === "", "new-native-reads-old-empty");
      assert(
        (await native.verifySeal(
          SCOPE,
          config.legacyPayload ?? "legacy-state\u0000payload",
          config.legacyTag,
        )) === true,
        "new-native-verifies-old-tag",
      );
      if (config.legacyNulKey) {
        assert(
          (await store.read(config.legacyNulKey)) ===
            config.legacyNulStoredPrefix,
          "old-truncated-record-actual-prefix",
        );
        await record("historical-input-loss", {
          storedPrefixObserved: true,
          originalSuffixRecoverable: false,
        });
      }
      await record("old-data-compatible", {
        record: true,
        empty: true,
        seal: true,
      });
      const key = "scratch";
      await store.delete(key);
      assert((await store.read(key)) === null, "absent-null");
      for (const value of [
        "",
        "Unicode 中文 🔐",
        "contains\u0000NUL",
        "control\u0001DEL\u007fUnicode🔐",
        "\ufeffprefix\u0000中文",
        "overwritten",
      ]) {
        await store.write(key, value);
        assert((await store.read(key)) === value, "secure-roundtrip");
      }
      const other = createSecureStore(native, config.namespace + "-other");
      assert((await other.read(key)) === null, "namespace-isolation");
      await store.delete(key);
      await store.delete(key);
      assert((await store.read(key)) === null, "idempotent-delete");
      await record("secure-store", {
        missingNull: true,
        emptyUnicodeNulOverwrite: true,
        namespaceIsolation: true,
        idempotentDelete: true,
      });
      const digest = createNativeDigest(native);
      assert((await digest("abc")) === config.fixture.sha256, "sdk-digest");
      assert(
        (await native.sha256("abc")) === config.fixture.sha256,
        "native-digest",
      );
      if (config.fixture.payloadSha256) {
        assert(
          (await digest(config.fixture.payload)) ===
            config.fixture.payloadSha256,
          "full-NUL-payload-sdk-digest",
        );
        assert(
          (await native.sha256(config.fixture.payload)) ===
            config.fixture.payloadSha256,
          "full-NUL-payload-native-digest",
        );
      }
      const verifier = createNativeSignatureVerifier(native, {
        runtime: config.fixture.publicKey,
      });
      const signed = {
        algorithm: "ecdsa-p256-sha256",
        payload: config.fixture.payload,
        publicKey: config.fixture.publicKey,
        signature: config.fixture.signature,
      };
      assert(
        (await verifier.verify({
          payload: signed.payload,
          signature: {
            algorithm: signed.algorithm,
            keyId: "runtime",
            value: signed.signature,
          },
        })) === true,
        "sdk-p256-valid",
      );
      assert(
        (await native.verify({ ...signed, payload: "tampered" })) === false,
        "native-p256-tampered",
      );
      await reject(
        () => native.verify({ ...signed, algorithm: "RSA" }),
        "algorithm-rejected",
      );
      await reject(
        () => native.verify({ ...signed, publicKey: "bad" }),
        "key-rejected",
      );
      assert(
        (await native.verify({
          ...signed,
          payload: signed.payload + "\u0000post-NUL-tamper",
        })) === false,
        "signature-post-NUL-tamper",
      );
      await record("crypto", {
        sha256: true,
        p256Valid: true,
        p256TamperedRejected: true,
        invalidAlgorithmRejected: true,
        malformedKeyRejected: true,
      });
      const inspector = createNativeFileInspector(native);
      const file = await inspector.inspectFile(config.fixture.handle);
      assert(
        file.size === config.fixture.size &&
          file.sha256 === config.fixture.sha256,
        "inspect-real-file",
      );
      await reject(
        () => native.inspectFile("../escape"),
        "inspect-traversal-rejected",
      );
      const symlinkRuntimeVerified =
        config.fixture.symlinkFixtureAvailable !== false;
      if (symlinkRuntimeVerified) {
        await reject(
          () => native.inspectFile(config.fixture.symlinkHandle),
          "inspect-symlink-rejected",
        );
      } else {
        assert(
          config.platform === "harmony" &&
            config.fixture.symlinkSetupErrorCode === 13900012,
          "explicit-native-symlink-setup-limit-required",
        );
        await record("platform-test-limit", {
          category: "PLATFORM_TEST_LIMIT",
          status: "NOT_VERIFIED",
          check: "inspect-symlink",
          stage: "native-fixture-setup",
          code: 13900012,
          actualSymlinkCreated: false,
          runtimeNegativeNotExecuted: true,
        });
      }
      await reject(
        () => native.inspectFile(config.fixture.directoryHandle),
        "inspect-directory-rejected",
      );
      await record("inspection", {
        realFile: file,
        traversalRejected: true,
        symlinkRejected: symlinkRuntimeVerified,
        symlinkRuntimeVerified,
        directoryRejected: true,
      });
      const integrity = createNativeIntegrity(native, SCOPE);
      const tag = await integrity.seal("final\u0000integrity");
      assert(
        (await integrity.verify("final\u0000integrity", tag)) === true,
        "sdk-seal",
      );
      assert(
        (await native.verifySeal(SCOPE, "final\u0000tampered", tag)) === false,
        "tampered-seal",
      );
      assert(
        (await native.verifySeal(
          config.otherScope,
          "final\u0000integrity",
          tag,
        )) === false,
        "cross-scope-seal",
      );
      assert(
        (await native.verifySeal(config.missingScope, "never-created", tag)) ===
          false,
        "missing-key-seal",
      );
      assert(
        (await native.verifySeal(SCOPE, "final integrity", "bad")) === false,
        "malformed-seal",
      );
      await record("integrity", {
        valid: true,
        tamperedFalse: true,
        crossScopeFalse: true,
        missingKeyFalse: true,
        malformedTagFalse: true,
        missingKeyObservation:
          "false result; no key enumeration API, no OS key-count claim",
      });
      const errors = [];
      if (config.platform === "harmony") {
        assert(
          (await native.read("session-v2-" + config.namespace, "key")) === null,
          "existing-harmony-no-denylist",
        );
        await record("platform-difference", {
          reservedNamespace:
            "existing Harmony generic store has no denylist; dedicated unused namespace returned null",
        });
      } else {
        errors.push(
          await reject(
            () => native.read("session-v2-" + config.namespace, "key"),
            "reserved-namespace",
          ),
        );
      }
      errors.push(
        await reject(
          () => native.write(config.namespace, "../bad", "plaintext"),
          "invalid-key",
        ),
      );
      errors.push(
        await reject(
          () => native.write(config.namespace, "oversized", "x".repeat(65537)),
          "oversized-value",
        ),
      );
      assert((await store.read("oversized")) === null, "no-plaintext-fallback");
      await record("errors", { codes: errors, noFallback: true });
      await store.write("compat", NEW);
      const newTag = await native.seal(SCOPE, "new-state\u0000payload");
      await record("complete", {
        newTag,
        oldDataCompatible: true,
        allCommonMethods: true,
      });
    }
    run().catch(async (error) => {
      const value = { message: String(error), code: error?.code ?? null };
      setDisplay({ kind: "probe-error", value });
      try {
        await record("probe-error", value);
      } catch {}
    });
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64 }}>
      <Text style={{ fontSize: 22 }}>Native Security runtime probe</Text>
      <Text selectable style={{ fontSize: 13 }}>
        {JSON.stringify(display, null, 2)}
      </Text>
    </ScrollView>
  );
}
AppRegistry.registerComponent(config.componentName, () => App);
