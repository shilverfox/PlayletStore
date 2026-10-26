/** Public synthetic fixture authoring only; never loaded by application code. */
import { createHash, createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const output = fileURLToPath(
  new URL("../test-cases/key-possession-v1.json", import.meta.url),
);
const publicKeyHex = Array.from({ length: 32 }, (_, i) =>
  i.toString(16).padStart(2, "0"),
).join("");
const prefix = Buffer.from(
  "foundation-session-candidate-key-possession-v1\0",
  "ascii",
);
const base = {
  formatVersion: 1,
  purpose: "session-candidate-key-binding-v1",
  algorithm: "HMAC-SHA256",
  candidateCanonicalVersion: 1,
  appId: "com.boilerplate",
  installation: "synthetic-installation-a",
  keyId: "11111111-1111-4111-8111-111111111111",
  enrollmentTransactionId: "22222222-2222-4222-8222-222222222222",
  planCipherHash: "11".repeat(32),
  sourceSessionCipherHash: "22".repeat(32),
  compositePrepareCipherHash: "33".repeat(32),
  sessionTransactionId: "33333333-3333-4333-8333-333333333333",
  sessionCandidateCipherHash: "44".repeat(32),
  challenge: "55".repeat(32),
};
const keys = Object.keys(base);
const idFields = ["appId", "installation"];
const uuidFields = ["keyId", "enrollmentTransactionId", "sessionTransactionId"];
const hexFields = [
  "planCipherHash",
  "sourceSessionCipherHash",
  "compositePrepareCipherHash",
  "sessionCandidateCipherHash",
  "challenge",
];
const fail = () => {
  throw new Error("E_INVALID_REQUEST");
};
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function text(s) {
  const b = Buffer.from(s, "ascii");
  return Buffer.concat([u32(b.length), b]);
}
function canonical(v) {
  if (
    !v ||
    typeof v !== "object" ||
    Array.isArray(v) ||
    Object.keys(v).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(v, k))
  )
    fail();
  for (const k of [
    "formatVersion",
    "purpose",
    "algorithm",
    "candidateCanonicalVersion",
  ])
    if (v[k] !== base[k]) fail();
  for (const k of idFields)
    if (
      typeof v[k] !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(v[k])
    )
      fail();
  for (const k of uuidFields)
    if (
      typeof v[k] !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        v[k],
      )
    )
      fail();
  for (const k of hexFields)
    if (typeof v[k] !== "string" || !/^[0-9a-f]{64}$/.test(v[k])) fail();
  return Buffer.concat([
    prefix,
    u32(1),
    u32(1),
    text(v.purpose),
    text(v.algorithm),
    text(v.appId),
    text(v.installation),
    text(v.keyId),
    text(v.enrollmentTransactionId),
    Buffer.from(v.planCipherHash, "hex"),
    Buffer.from(v.sourceSessionCipherHash, "hex"),
    Buffer.from(v.compositePrepareCipherHash, "hex"),
    text(v.sessionTransactionId),
    Buffer.from(v.sessionCandidateCipherHash, "hex"),
    Buffer.from(v.challenge, "hex"),
  ]);
}
const positives = [];
function positive(name, change = () => {}) {
  const input = structuredClone(base);
  change(input);
  const message = canonical(input);
  positives.push({
    name,
    input,
    expected: {
      bytes: message.length,
      canonicalHex: message.toString("hex"),
      sha256: createHash("sha256").update(message).digest("hex"),
      hmacSha256: createHmac("sha256", Buffer.from(publicKeyHex, "hex"))
        .update(message)
        .digest("hex"),
    },
  });
}
positive("base");
for (const k of idFields)
  positive(`changed-${k}`, (v) => {
    v[k] += ".other";
  });
for (const k of uuidFields)
  positive(`changed-${k}`, (v) => {
    v[k] = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  });
for (const k of hexFields)
  positive(`changed-${k}`, (v) => {
    v[k] = "ab".repeat(32);
  });
positive("maximum-ids", (v) => {
  v.appId = "a".repeat(256);
  v.installation = "i".repeat(256);
});
positive("minimum-ids", (v) => {
  v.appId = "a";
  v.installation = "i";
});
positive("framing-ab-c", (v) => {
  v.appId = "ab";
  v.installation = "c";
});
positive("framing-a-bc", (v) => {
  v.appId = "a";
  v.installation = "bc";
});
positive("ascii-id-punctuation", (v) => {
  v.appId = "A0:._-z";
  v.installation = "Z9-_.:a";
});
const reversed = Object.fromEntries(Object.entries(base).reverse());
const bytes = canonical(reversed);
positives.push({
  name: "object-key-order-independent",
  input: reversed,
  expected: { ...positives[0].expected },
});
if (!bytes.equals(canonical(base)))
  throw new Error("key order changed message");
const negatives = [];
function negative(name, change) {
  const input = structuredClone(base);
  change(input);
  let rejected = false;
  try {
    canonical(input);
  } catch (e) {
    if (e.message !== "E_INVALID_REQUEST") throw e;
    rejected = true;
  }
  if (!rejected)
    throw new Error(`Invalid fixture unexpectedly accepted: ${name}`);
  negatives.push({ name, input, expectedError: "E_INVALID_REQUEST" });
}
for (const k of keys)
  negative(`missing-${k}`, (v) => {
    delete v[k];
  });
negative("unknown-key", (v) => {
  v.extra = true;
});
negative("tag-not-part-of-target", (v) => {
  v.possessionTag = "00".repeat(32);
});
for (const k of ["formatVersion", "candidateCanonicalVersion"]) {
  for (const [name, value] of [
    ["boolean", true],
    ["string", "1"],
    ["fractional", 1.5],
    ["zero", 0],
    ["null", null],
    ["future", 2],
  ])
    negative(`${name}-${k}`, (v) => {
      v[k] = value;
    });
}
negative("wrong-purpose", (v) => {
  v.purpose = "foundation-session-candidate-v3";
});
negative("wrong-algorithm", (v) => {
  v.algorithm = "HmacSHA256";
});
for (const k of idFields) {
  for (const [name, value] of [
    ["empty", ""],
    ["oversized", "a".repeat(257)],
    ["whitespace", " a"],
    ["unicode", "app\u4e2d"],
    ["surrogate", "app\ud800"],
    ["control", "app\n"],
    ["null", null],
  ])
    negative(`${name}-${k}`, (v) => {
      v[k] = value;
    });
}
for (const k of uuidFields) {
  for (const [name, value] of [
    ["uppercase", "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE"],
    ["unhyphenated", "a".repeat(32)],
    ["identifier-only", "valid-id"],
    ["null", null],
  ])
    negative(`${name}-${k}`, (v) => {
      v[k] = value;
    });
}
for (const k of hexFields) {
  for (const [name, value] of [
    ["uppercase", "AB".repeat(32)],
    ["short", "a".repeat(63)],
    ["long", "a".repeat(65)],
    ["nonhex", "g".repeat(64)],
    ["null", null],
  ])
    negative(`${name}-${k}`, (v) => {
      v[k] = value;
    });
}
const maxMessageBytes = positives.find((p) => p.name === "maximum-ids").expected
  .bytes;
const fixture = {
  formatVersion: 1,
  purpose: "public-synthetic-key-possession-v1-fixtures",
  publicSyntheticKeyHex: publicKeyHex,
  prefixHex: prefix.toString("hex"),
  maxMessageBytes,
  positives,
  negatives,
};
const result = JSON.stringify(fixture, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== result) throw new Error("Fixture drift");
} else writeFileSync(output, result);
console.log(
  JSON.stringify({
    positives: positives.length,
    negatives: negatives.length,
    maxMessageBytes,
    checked: process.argv.includes("--check"),
  }),
);
