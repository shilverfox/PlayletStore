import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createSecureStore,
  SecurityError,
} from "../../packages/foundation-security/src/index.ts";

// These are actual public JS adapters with explicit bridge ports. Native reserved
// domains, secure-store persistence and OS upgrade are separate platform proofs.
test("generic secure-store preserves native namespace policy and caller identity", async () => {
  const seen = [];
  const binding = {
    async read(namespace, key) {
      seen.push([namespace, key]);
      if (namespace === "foundation-session-v2") throw Error("native-reserved");
      return null;
    },
    async write() {},
    async delete() {},
  };
  for (const namespace of [
    "Foundation-Session-v2",
    "session-v2-public",
    "foundation-session-v2",
  ]) {
    const result = createSecureStore(binding, namespace).read("Credential-Key");
    if (namespace === "foundation-session-v2") {
      await assert.rejects(
        result,
        (error) =>
          error instanceof SecurityError &&
          error.code === "storage" &&
          error.cause.message === "native-reserved",
      );
    } else assert.equal(await result, null);
  }
  assert.deepEqual(seen, [
    ["Foundation-Session-v2", "Credential-Key"],
    ["session-v2-public", "Credential-Key"],
    ["foundation-session-v2", "Credential-Key"],
  ]);
});

test("error behavior retains existing propagation and integrity redaction boundaries", async () => {
  const failure = new Error("native private diagnostic");
  const fail = async () => {
    throw failure;
  };
  const binding = {
    read: fail,
    write: fail,
    delete: fail,
    verify: fail,
    sha256: fail,
    inspectFile: fail,
  };
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");
  const sameFailure = (error) => error === failure;
  await assert.rejects(createNativeDigest(binding)("payload"), sameFailure);
  await assert.rejects(
    createNativeFileInspector(binding).inspectFile("staging/data"),
    sameFailure,
  );
  await assert.rejects(
    createNativeSignatureVerifier(binding, { release: key }).verify({
      payload: "payload",
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "release",
        value: "AAAA",
      },
    }),
    sameFailure,
  );
  await assert.rejects(
    createSecureStore(binding, "auth").read("token"),
    (error) => error instanceof SecurityError && error.cause === failure,
  );
  const integrity = createNativeIntegrity(
    { seal: fail, verifySeal: fail },
    "a".repeat(64),
  );
  for (const request of [
    integrity.seal("payload"),
    integrity.verify("payload", Buffer.alloc(32).toString("base64")),
  ])
    await assert.rejects(
      request,
      (error) =>
        error instanceof SecurityError &&
        error.code === "integrity-unavailable" &&
        error.cause === undefined &&
        !String(error).includes("private diagnostic"),
    );
});

test("in-flight bridge operations retain Promise completion without invented cancellation", async () => {
  let complete;
  const completion = new Promise((resolve) => {
    complete = resolve;
  });
  const binding = {
    read: () => completion,
    async write() {},
    async delete() {},
  };
  const store = createSecureStore(binding, "auth");
  const pending = store.read("token");
  assert.deepEqual(Object.keys(store).sort(), ["delete", "read", "write"]);
  assert.equal("dispose" in store, false);
  assert.equal("claimReleaseRealm" in store, false);
  complete("old-native-result");
  assert.equal(await pending, "old-native-result");
});

test("UTF-8 byte limits preserve NUL and astral content without dispatching overflow", async () => {
  const calls = [];
  const binding = {
    async read() {
      return null;
    },
    async write(namespace, key, value) {
      calls.push({ namespace, key, value });
    },
    async delete() {},
    async sha256(value) {
      calls.push(value);
      return createHash("sha256").update(value).digest("hex");
    },
  };
  const store = createSecureStore(binding, "auth");
  const credential = "\0😀" + "a".repeat(65531);
  assert.equal(Buffer.byteLength(credential), 65536);
  await store.write("token", credential);
  assert.equal(calls[0].value, credential);
  await assert.rejects(store.write("token", credential + "a"));
  await assert.rejects(store.write("token", "\ud800"));
  assert.equal(calls.length, 1);
  const value = "\0😀" + "a".repeat(1048571);
  assert.equal(Buffer.byteLength(value), 1048576);
  assert.equal(
    await createNativeDigest(binding)(value),
    createHash("sha256").update(value).digest("hex"),
  );
  await assert.rejects(createNativeDigest(binding)(value + "a"));
  assert.equal(calls.length, 2);
});
