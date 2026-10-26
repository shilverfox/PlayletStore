import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  canonicalCandidateV1,
  syntheticGoldenV1,
  MAX_MESSAGE_BYTES,
  SYNTHETIC_KEY_HEX,
} from "./test-tools/candidate-commitment-reference.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("./test-cases/candidate-commitment-v1.json", import.meta.url),
    "utf8",
  ),
);
const fixedPrefix = Buffer.from("foundation-session-candidate-v3\0", "utf8");
/** Independent reader checks framing, field order, presence and trailing data.
 * No call into the reference writer; not a production/native decoder. */
function readMessage(bytes) {
  assert.equal(
    bytes.subarray(0, fixedPrefix.length).toString("hex"),
    fixedPrefix.toString("hex"),
  );
  let offset = fixedPrefix.length;
  const byte = () => {
    assert.ok(offset < bytes.length);
    return bytes[offset++];
  };
  const text = () => {
    assert.ok(offset + 4 <= bytes.length);
    const length = bytes.readUInt32BE(offset);
    offset += 4;
    assert.ok(offset + length <= bytes.length);
    const value = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(offset, offset + length),
    );
    offset += length;
    return value;
  };
  const uint = () => {
    assert.ok(offset + 8 <= bytes.length);
    const value = bytes.readBigUInt64BE(offset);
    offset += 8;
    assert.ok(value <= BigInt(Number.MAX_SAFE_INTEGER));
    return Number(value);
  };
  const identity = {
    installation: text(),
    appId: text(),
    environment: text(),
  };
  const accountPresence = byte();
  assert.ok(accountPresence === 0 || accountPresence === 1);
  identity.accountId = accountPresence === 0 ? null : text();
  identity.generation = uint();
  const transitionTicket = text();
  const credentialPresence = byte();
  assert.ok(credentialPresence === 0 || credentialPresence === 1);
  let credentials = null;
  if (credentialPresence === 1) {
    credentials = { accessToken: text(), expiresAt: uint() };
    const refreshPresence = byte();
    assert.ok(refreshPresence === 0 || refreshPresence === 1);
    if (refreshPresence === 1) credentials.refreshToken = text();
  }
  assert.equal(offset, bytes.length, "trailing data is not canonical-v1");
  return { identity, transitionTicket, credentials };
}

test("fixture declares the approved version, public synthetic 32B key and full 33882B maximum", () => {
  assert.equal(fixture.formatVersion, 1);
  assert.equal(fixture.canonicalVersion, 1);
  assert.equal(fixture.syntheticKeyHex, SYNTHETIC_KEY_HEX);
  assert.equal(Buffer.from(SYNTHETIC_KEY_HEX, "hex").length, 32);
  assert.equal(fixture.maxMessageBytes, 33882);
  assert.equal(MAX_MESSAGE_BYTES, 33882);
  // The approved textual prefix is 31 bytes, followed by one NUL byte.
  assert.equal(fixedPrefix.length, 32);
  assert.equal(fixedPrefix.at(-1), 0);
});

for (const vector of fixture.positives)
  test(`real Node HMAC + exact bytes + independent frame reader: ${vector.name}`, () => {
    const actual = syntheticGoldenV1(vector.input);
    assert.deepEqual(actual, vector.expected);
    const frozenBytes = Buffer.from(vector.expected.messageHex, "hex");
    assert.equal(frozenBytes.length, vector.expected.messageBytes);
    assert.deepEqual(canonicalCandidateV1(vector.input), frozenBytes);
    assert.deepEqual(readMessage(frozenBytes), vector.input);
    assert.equal(
      createHmac("sha256", Buffer.from(fixture.syntheticKeyHex, "hex"))
        .update(frozenBytes)
        .digest("hex"),
      vector.expected.hmacSha256,
    );
  });

for (const vector of fixture.negatives)
  test(`reject invalid target without minting synthetic HMAC: ${vector.name}`, () => {
    assert.throws(
      () => syntheticGoldenV1(vector.input),
      (error) => error.code === vector.expectedError,
    );
  });

test("presence and all scope/ticket/credential target changes alter commitment", () => {
  const hashes = fixture.positives.map((vector) => vector.expected.hmacSha256);
  assert.equal(new Set(hashes).size, hashes.length);
  const absent = fixture.positives.find(
    (v) => v.name === "authenticated-refresh-absent",
  );
  const present = fixture.positives.find(
    (v) => v.name === "authenticated-refresh-present",
  );
  assert.equal(
    Object.hasOwn(
      readMessage(Buffer.from(absent.expected.messageHex, "hex")).credentials,
      "refreshToken",
    ),
    false,
  );
  assert.equal(
    Object.hasOwn(
      readMessage(Buffer.from(present.expected.messageHex, "hex")).credentials,
      "refreshToken",
    ),
    true,
  );
});

test("maximum charges every actual frame/marker/byte; +1 byte target is rejected", () => {
  const maximum = fixture.positives.find(
    (v) => v.name === "maximum-message-33882-bytes",
  );
  assert.equal(canonicalCandidateV1(maximum.input).length, 33882);
  // prefix+NUL, 5 TEXT headers and their actual ASCII bytes, account marker,
  // generation, credentials marker, 2 token TEXT headers/data, expiry, refresh marker.
  assert.equal(
    32 + 5 * 4 + (4 * 256 + 11) + 1 + 8 + 1 + 2 * 4 + 2 * 16384 + 8 + 1,
    33882,
  );
  const plusOne = structuredClone(maximum.input);
  plusOne.credentials.accessToken += "A";
  assert.throws(() => canonicalCandidateV1(plusOne), {
    code: "E_REFERENCE_INVALID_INPUT",
  });
  const extraByte = Buffer.concat([
    canonicalCandidateV1(maximum.input),
    Buffer.from([0]),
  ]);
  assert.throws(() => readMessage(extraByte), /trailing data/);
});

test("safe integer maximum is encoded as U64BE, not rounded 32-bit or decimal text", () => {
  const vector = fixture.positives.find(
    (v) => v.name === "safe-integer-maximum",
  );
  const bytes = canonicalCandidateV1(vector.input);
  const expected = Buffer.from("001fffffffffffff", "hex");
  assert.notEqual(bytes.indexOf(expected), -1);
  assert.notEqual(bytes.indexOf(expected, bytes.indexOf(expected) + 1), -1);
  assert.deepEqual(readMessage(bytes), vector.input);
});

test("key iteration order cannot change canonical bytes", () => {
  const original = fixture.positives[1].input;
  const reordered = {
    credentials: {
      refreshToken: original.credentials.refreshToken,
      expiresAt: original.credentials.expiresAt,
      accessToken: original.credentials.accessToken,
    },
    transitionTicket: original.transitionTicket,
    identity: Object.fromEntries(Object.entries(original.identity).reverse()),
  };
  assert.deepEqual(
    canonicalCandidateV1(reordered),
    canonicalCandidateV1(original),
  );
});

test("JS-only invalid numeric/presence/accessor values cannot be coerced or lose presence", () => {
  const base = fixture.positives[0].input;
  const invalid = [
    (v) => {
      v.credentials.refreshToken = undefined;
    },
    (v) => {
      v.identity.generation = NaN;
    },
    (v) => {
      v.identity.generation = Infinity;
    },
    (v) => {
      v.identity.generation = 7n;
    },
    (v) => {
      v.credentials.expiresAt = undefined;
    },
    (v) => {
      v.credentials = [];
    },
    (v) => {
      v.identity.accountId = new String("synthetic-account");
    },
    (v) => {
      v[Symbol("unknown")] = true;
    },
    (v) => {
      Object.defineProperty(v.credentials, "refreshToken", {
        get() {
          throw Error("must not evaluate getter");
        },
      });
    },
  ];
  for (const mutate of invalid) {
    const value = structuredClone(base);
    mutate(value);
    assert.throws(() => canonicalCandidateV1(value), {
      code: "E_REFERENCE_INVALID_INPUT",
    });
  }
});
