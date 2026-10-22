import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeSignatureVerifier,
  createSecureStore,
  SecurityError,
  type NativeSecurityBinding,
} from "./src/index.ts";
function binding() {
  const values = new Map<string, string>();
  let verificationCalls = 0;
  const native: NativeSecurityBinding = {
    read: async (ns, key) => values.get(`${ns}:${key}`) ?? null,
    write: async (ns, key, value) => {
      values.set(`${ns}:${key}`, value);
    },
    delete: async (ns, key) => {
      values.delete(`${ns}:${key}`);
    },
    sha256: async (payload) =>
      createHash("sha256").update(payload).digest("hex"),
    verify: async (input) => {
      verificationCalls++;
      return verify(
        "sha256",
        Buffer.from(input.payload),
        createPublicKey({
          key: Buffer.from(input.publicKey, "base64"),
          format: "der",
          type: "spki",
        }),
        Buffer.from(input.signature, "base64"),
      );
    },
    inspectFile: async () => ({
      size: 0,
      sha256: createHash("sha256").digest("hex"),
    }),
  };
  return { native, values, calls: () => verificationCalls };
}
test("secure namespace isolation, overwrite and idempotent deletion", async () => {
  const f = binding(),
    a = createSecureStore(f.native, "development-accountA"),
    b = createSecureStore(f.native, "production-accountA");
  assert.equal(await a.read("token"), null);
  await a.write("token", "secret");
  assert.equal(await a.read("token"), "secret");
  assert.equal(await b.read("token"), null);
  await a.write("token", "new-secret");
  assert.equal(await a.read("token"), "new-secret");
  await a.delete("token");
  await a.delete("token");
  assert.equal(await a.read("token"), null);
});
test("storage failure never falls back to previous plaintext or memory value", async () => {
  const f = binding(),
    store = createSecureStore(f.native, "auth");
  await store.write("token", "sensitive");
  f.native.read = async () => {
    throw { code: "E_STORAGE" };
  };
  await assert.rejects(
    store.read("token"),
    (error: unknown) =>
      error instanceof SecurityError && error.code === "storage",
  );
  f.native.write = async () => {
    throw { code: "E_STORAGE" };
  };
  await assert.rejects(store.write("token", "new"));
  assert.equal(f.values.get("auth:token"), "sensitive");
});
test("invalid namespace/key, byte overflow and lone surrogates are rejected before native write", async () => {
  const f = binding();
  for (const name of ["../auth", "auth/x", "", "auth space"])
    assert.throws(() => createSecureStore(f.native, name));
  const store = createSecureStore(f.native, "auth");
  await assert.rejects(store.write("../token", "x"));
  await assert.rejects(store.write("token", "😀".repeat(16385)));
  await assert.rejects(store.write("token", "\ud800"));
  assert.equal(f.values.size, 0);
});
test("Node P256 DER signatures and SPKI public keys match verifier wire format", async () => {
  const f = binding(),
    pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = pair.publicKey.export({ format: "der", type: "spki" });
  assert.equal(publicKey.length, 91);
  assert.equal(
    publicKey.subarray(0, 26).toString("hex"),
    "3059301306072a8648ce3d020106082a8648ce3d030107034200",
  );
  const payload = '{"moduleId":"模块","version":"1.0.0"}',
    signature = sign("sha256", Buffer.from(payload), pair.privateKey).toString(
      "base64",
    );
  const verifier = createNativeSignatureVerifier(f.native, {
    release: publicKey.toString("base64"),
  });
  assert.equal(
    await verifier.verify({
      payload,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "release",
        value: signature,
      },
    }),
    true,
  );
  assert.equal(
    await verifier.verify({
      payload: payload + " ",
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "release",
        value: signature,
      },
    }),
    false,
  );
});
test("untrusted keyId refuses native verification even when caller has a valid signature", async () => {
  const f = binding(),
    pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    pub = pair.publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64");
  const verifier = createNativeSignatureVerifier(f.native, { release: pub });
  const value = sign(
    "sha256",
    Buffer.from("payload"),
    pair.privateKey,
  ).toString("base64");
  assert.equal(
    await verifier.verify({
      payload: "payload",
      signature: { algorithm: "ecdsa-p256-sha256", keyId: "attacker", value },
    }),
    false,
  );
  assert.equal(f.calls(), 0);
});
test("trusted keyring is copied and malformed base64 is rejected before native verification", async () => {
  const f = binding(),
    pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    pub = pair.publicKey
      .export({ type: "spki", format: "der" })
      .toString("base64");
  const keys = { release: pub },
    verifier = createNativeSignatureVerifier(f.native, keys);
  keys.release = "attacker";
  const value = sign(
    "sha256",
    Buffer.from("payload"),
    pair.privateKey,
  ).toString("base64");
  assert(
    await verifier.verify({
      payload: "payload",
      signature: { algorithm: "ecdsa-p256-sha256", keyId: "release", value },
    }),
  );
  await assert.rejects(
    verifier.verify({
      payload: "payload",
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "release",
        value: "%%%",
      },
    }),
  );
  assert.equal(f.calls(), 1);
});
test("digest rejects malformed native results and hashes small canonical Unicode text", async () => {
  const f = binding(),
    digest = createNativeDigest(f.native);
  assert.equal(
    await digest("中文😀"),
    createHash("sha256").update("中文😀").digest("hex"),
  );
  f.native.sha256 = async () => "not-a-hash";
  await assert.rejects(digest("data"));
  await assert.rejects(digest("x".repeat(1048577)));
  await assert.rejects(digest("\ud800"));
});
test("file inspector only passes controlled handle and validates native streaming metadata", async () => {
  const f = binding();
  let last = "";
  f.native.inspectFile = async (handle) => {
    last = handle;
    return { size: 2 * 1024 * 1024, sha256: "a".repeat(64) };
  };
  const inspector = createNativeFileInspector(f.native);
  assert.equal(
    (await inspector.inspectFile("staging/module/chunk.bundle")).size,
    2 * 1024 * 1024,
  );
  assert.equal(last, "staging/module/chunk.bundle");
  for (const handle of ["../secret", "/absolute", "a//b", "a/../b"])
    await assert.rejects(inspector.inspectFile(handle));
  f.native.inspectFile = async () => ({ size: -1, sha256: "a".repeat(64) });
  await assert.rejects(inspector.inspectFile("staging/a"));
});
test("missing native capability and malformed secure records never appear as success", async () => {
  assert.throws(() => createSecureStore({} as NativeSecurityBinding, "auth"));
  const f = binding();
  f.native.read = async () => ({ token: "bad" }) as unknown as string;
  await assert.rejects(createSecureStore(f.native, "auth").read("token"));
  f.native.verify = async () => "true" as unknown as boolean;
  const pub = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ type: "spki", format: "der" })
    .toString("base64");
  await assert.rejects(
    createNativeSignatureVerifier(f.native, { key: pub }).verify({
      payload: "x",
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "key",
        value: "AAAA",
      },
    }),
  );
});
test("trusted keyring rejects a different EC curve before binding verification", () => {
  const f = binding(),
    other = generateKeyPairSync("ec", { namedCurve: "secp384r1" })
      .publicKey.export({ type: "spki", format: "der" })
      .toString("base64");
  assert.throws(
    () => createNativeSignatureVerifier(f.native, { release: other }),
    (error: unknown) =>
      error instanceof SecurityError && error.code === "invalid-p256-key",
  );
  assert.equal(f.calls(), 0);
});
test("file inspector accepts real Repack underscore chunks without relaxing secure namespace", async () => {
  const f = binding();
  let passed = "";
  f.native.inspectFile = async (handle) => {
    passed = handle;
    return { size: 1, sha256: "a".repeat(64) };
  };
  const handle = "staging/module/__federation_expose_App.chunk.bundle";
  await createNativeFileInspector(f.native).inspectFile(handle);
  assert.equal(passed, handle);
  assert.throws(() => createSecureStore(f.native, "_private"));
});
