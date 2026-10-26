import assert from "node:assert/strict";
import {
  createHash,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { test } from "node:test";
import {
  createNativeDigest,
  createNativeFileInspector,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createSecureStore,
  SecurityError,
  type NativeIntegrityBinding,
  type NativeSecurityBinding,
} from "./src/index.ts";

const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicKey = pair.publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const scope = "a".repeat(64);
const maxWire = 6 * 1048576 + 4096;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const asciiJson = (value: unknown) =>
  JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
const cutNul = (value: string) => value.split("\0")[0]!;
const signature = (payload: string) =>
  sign("sha256", Buffer.from(payload), pair.privateKey).toString("base64");

function port(encoded = true) {
  const records = new Map<string, string>(),
    legacyCalls: string[] = [];
  const wireRequests: {
    operation: string;
    arguments: Record<string, string>;
  }[] = [];
  const mac = (s: string, payload: string) =>
    createHmac("sha256", Buffer.alloc(32, 7))
      .update("foundation-release-state-v1\0owned.app\0" + s + "\0" + payload)
      .digest("base64");
  const checkSignature = (input: {
    payload: string;
    publicKey: string;
    signature: string;
  }) =>
    verify(
      "sha256",
      Buffer.from(input.payload),
      createPublicKey({
        key: Buffer.from(input.publicKey, "base64"),
        format: "der",
        type: "spki",
      }),
      Buffer.from(input.signature, "base64"),
    );
  const native: NativeSecurityBinding &
    NativeIntegrityBinding & {
      executeEncoded?: (input: string) => Promise<string>;
    } = {
    async read(ns, key) {
      legacyCalls.push("read");
      const value = records.get(ns + "/" + key);
      // Model confirmed old INPUT loss only. Android's actual .0 RETURN path
      // preserved a full NUL-bearing record written by .1 during downgrade.
      return value === undefined ? null : value;
    },
    async write(ns, key, value) {
      legacyCalls.push("write");
      records.set(ns + "/" + key, cutNul(value));
    },
    async delete(ns, key) {
      legacyCalls.push("delete");
      records.delete(ns + "/" + key);
    },
    async sha256(value) {
      legacyCalls.push("sha256");
      return hash(cutNul(value));
    },
    async verify(input) {
      legacyCalls.push("verify");
      return checkSignature({ ...input, payload: cutNul(input.payload) });
    },
    async seal(s, value) {
      legacyCalls.push("seal");
      return mac(s, cutNul(value));
    },
    async verifySeal(s, value, tag) {
      legacyCalls.push("verifySeal");
      return mac(s, cutNul(value)) === tag;
    },
    async inspectFile() {
      legacyCalls.push("inspectFile");
      return { size: 3, sha256: hash("abc") };
    },
  };
  if (encoded)
    native.executeEncoded = async function (input) {
      assert.strictEqual(
        this,
        native,
        "native method receiver must be retained",
      );
      assert(
        /^[\x20-\x7e]*$/.test(input),
        "wire must be ASCII JSON, never raw Unicode/NUL",
      );
      assert(input.length <= maxWire);
      const request = JSON.parse(input) as {
        protocolVersion: number;
        operation: string;
        arguments: Record<string, string>;
      };
      assert.deepEqual(Object.keys(request).sort(), [
        "arguments",
        "operation",
        "protocolVersion",
      ]);
      assert.equal(request.protocolVersion, 1);
      const fields: Record<string, string[]> = {
        read: ["namespace", "key"],
        write: ["namespace", "key", "value"],
        delete: ["namespace", "key"],
        sha256: ["payload"],
        verify: ["algorithm", "payload", "signature", "publicKey"],
        seal: ["scope", "payload"],
        verifySeal: ["scope", "payload", "tag"],
        inspectFile: ["handle"],
      };
      assert(
        Object.hasOwn(fields, request.operation),
        "only eight common operations",
      );
      const args = request.arguments;
      assert.deepEqual(
        Object.keys(args).sort(),
        fields[request.operation]!.slice().sort(),
      );
      assert(Object.values(args).every((value) => typeof value === "string"));
      wireRequests.push(request);
      let value: unknown;
      switch (request.operation) {
        case "read":
          value = records.get(args.namespace + "/" + args.key) ?? null;
          break;
        case "write":
          records.set(args.namespace + "/" + args.key, args.value!);
          value = null;
          break;
        case "delete":
          records.delete(args.namespace + "/" + args.key);
          value = null;
          break;
        case "sha256":
          value = hash(args.payload!);
          break;
        case "verify":
          value = checkSignature(
            args as { payload: string; publicKey: string; signature: string },
          );
          break;
        case "seal":
          value = mac(args.scope!, args.payload!);
          break;
        case "verifySeal":
          value = mac(args.scope!, args.payload!) === args.tag;
          break;
        case "inspectFile":
          value = { size: 3, sha256: hash("abc") };
          break;
      }
      return asciiJson({ protocolVersion: 1, value });
    };
  return { native, records, legacyCalls, wireRequests };
}

// Deliberately model the confirmed old direct/map JNI input loss. This proves
// the regression fixture detects cryptographic prefix aliasing; it is not an
// acceptance of the old native bridge for arbitrary Unicode/NUL input.
test("legacy bridge port reproduces NUL credential loss and digest/signature/MAC prefix aliasing", async () => {
  const f = port(false),
    value = "prefix\0suffix";
  const store = createSecureStore(f.native, "auth");
  await store.write("token", value);
  assert.equal(await store.read("token"), "prefix");
  assert.equal(await createNativeDigest(f.native)(value), hash("prefix"));
  const verifier = createNativeSignatureVerifier(f.native, {
    release: publicKey,
  });
  const signed = (body: string) => ({
    payload: value,
    signature: {
      algorithm: "ecdsa-p256-sha256" as const,
      keyId: "release",
      value: signature(body),
    },
  });
  assert.equal(await verifier.verify(signed(value)), false);
  assert.equal(await verifier.verify(signed("prefix")), true);
  const integrity = createNativeIntegrity(f.native, scope),
    tag = await integrity.seal(value);
  assert.equal(await integrity.verify("prefix\0DIFFERENT", tag), true);
});

test("optional encoded transport preserves all eight operations and NUL/astral/control cryptographic inputs", async () => {
  const f = port(),
    value = "préfixe 🔐\0中文\0suffix\x01\t\r\n\x1f\x7f";
  const store = createSecureStore(f.native, "auth");
  assert.equal(await store.read("absent"), null);
  await store.write("token", value);
  assert.equal(await store.read("token"), value);
  await store.write("empty", "");
  assert.equal(await store.read("empty"), "");
  await store.delete("token");
  assert.equal(await store.read("token"), null);
  assert.equal(await createNativeDigest(f.native)(value), hash(value));
  const verifier = createNativeSignatureVerifier(f.native, {
    release: publicKey,
  });
  const signed = (body: string) => ({
    payload: value,
    signature: {
      algorithm: "ecdsa-p256-sha256" as const,
      keyId: "release",
      value: signature(body),
    },
  });
  assert.equal(await verifier.verify(signed(value)), true);
  assert.equal(await verifier.verify(signed(cutNul(value))), false);
  const integrity = createNativeIntegrity(f.native, scope),
    tag = await integrity.seal(value);
  assert.equal(await integrity.verify(value, tag), true);
  assert.equal(await integrity.verify(value + "after-NUL-change", tag), false);
  assert.equal(await integrity.verify(cutNul(value), tag), false);
  assert.deepEqual(
    await createNativeFileInspector(f.native).inspectFile("staging/file"),
    { size: 3, sha256: hash("abc") },
  );
  assert.deepEqual(
    new Set(f.wireRequests.map((request) => request.operation)),
    new Set([
      "read",
      "write",
      "delete",
      "sha256",
      "verify",
      "seal",
      "verifySeal",
      "inspectFile",
    ]),
  );
  assert.equal(
    f.legacyCalls.length,
    0,
    "never fall back after negotiating encoded transport",
  );
});

test("encoded malformed responses fail closed without retrying lossy legacy methods", async () => {
  const responses: unknown[] = [
    "not-json",
    "[]",
    "null",
    asciiJson({ protocolVersion: true, value: hash("x") }),
    asciiJson({ protocolVersion: 2, value: hash("x") }),
    asciiJson({ protocolVersion: 1 }),
    asciiJson({ protocolVersion: 1, value: hash("x"), extra: true }),
    '{"protocolVersion":1,"value":"中文"}',
    '{"protocolVersion":1,"value":"\x7f"}',
    '{"protocolVersion":1,"value":"\x01"}',
    { protocolVersion: 1, value: hash("x") },
    " ".repeat(maxWire + 1),
  ];
  for (const response of responses) {
    const f = port();
    f.native.executeEncoded = async () => response as string;
    await assert.rejects(createNativeDigest(f.native)("x"));
    assert.equal(f.legacyCalls.length, 0);
  }
});

test("encoded native rejection keeps existing cause/propagation/redaction contracts without fallback", async () => {
  const f = port(),
    failure = new Error("sensitive native diagnostic");
  f.native.executeEncoded = async () => {
    throw failure;
  };
  await assert.rejects(
    createSecureStore(f.native, "auth").read("token"),
    (error) =>
      error instanceof SecurityError &&
      error.code === "storage" &&
      error.cause === failure,
  );
  await assert.rejects(
    createNativeDigest(f.native)("x"),
    (error) => error === failure,
  );
  await assert.rejects(
    createNativeFileInspector(f.native).inspectFile("staging/file"),
    (error) => error === failure,
  );
  await assert.rejects(
    createNativeSignatureVerifier(f.native, { release: publicKey }).verify({
      payload: "x",
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "release",
        value: signature("x"),
      },
    }),
    (error) => error === failure,
  );
  await assert.rejects(
    createNativeIntegrity(f.native, scope).seal("x"),
    (error) =>
      error instanceof SecurityError &&
      error.code === "integrity-unavailable" &&
      error.cause === undefined &&
      !String(error).includes("sensitive"),
  );
  assert.equal(f.legacyCalls.length, 0);
});

test("encoded void acknowledgements require null and method result validators remain active", async () => {
  const f = port();
  f.native.executeEncoded = async () =>
    asciiJson({ protocolVersion: 1, value: true });
  await assert.rejects(
    createSecureStore(f.native, "auth").write("token", "value"),
  );
  await assert.rejects(createSecureStore(f.native, "auth").delete("token"));
  f.native.executeEncoded = async () =>
    asciiJson({ protocolVersion: 1, value: "true" });
  await assert.rejects(
    createNativeSignatureVerifier(f.native, { release: publicKey }).verify({
      payload: "x",
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "release",
        value: signature("x"),
      },
    }),
  );
  f.native.executeEncoded = async () =>
    asciiJson({ protocolVersion: 1, value: { size: -1, sha256: hash("abc") } });
  await assert.rejects(
    createNativeFileInspector(f.native).inspectFile("staging/file"),
  );
  f.native.executeEncoded = async () =>
    asciiJson({ protocolVersion: 1, value: "not-a-tag" });
  await assert.rejects(createNativeIntegrity(f.native, scope).seal("x"));
  assert.equal(f.legacyCalls.length, 0);
});

test("present but noncallable encoded capability is a failure, never a legacy downgrade", async () => {
  for (const method of [null, false, 1, "not-a-function"]) {
    const f = port();
    Object.assign(f.native, { executeEncoded: method });
    await assert.rejects(createNativeDigest(f.native)("x"));
    assert.equal(f.legacyCalls.length, 0);
  }
});
