/** Public SYNTHETIC reference only. Never run by a production provider. */
import { createCipheriv, createHash, createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const file = path.join(import.meta.dirname, "c05-inbox-bootstrap-v1.json");
const aes = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const auth = Buffer.from(Array.from({ length: 32 }, (_, i) => 160 + i));
const hash = (b) => createHash("sha256").update(b).digest("hex");
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const canonical = (o) =>
  Buffer.from(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    ),
  );
const texts = (a) =>
  Buffer.concat(
    a.flatMap((s) => {
      const b = Buffer.from(s, "ascii");
      return [u32(b.length), b];
    }),
  );
const positives = [];
for (const [i, appId] of [
  "com.foundation.synthetic.s2",
  "a",
  "A" + ".a".repeat(127) + "z",
  "com.foundation.synthetic.other",
].entries()) {
  const installation = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
  const descriptor = canonical({
    formatVersion: 1,
    purpose: "native-deep-link-inbox-bootstrap-v1",
    platform: "android",
    appId,
    inboxInstallation: installation,
    keyPolicyVersion: 1,
  });
  const plain = canonical({
    formatVersion: 1,
    purpose: "native-deep-link-ingress-v1",
    platform: "android",
    appId,
    inboxInstallation: installation,
    version: 1,
    nextIngressSeq: 1,
    timeFloor: 0,
    records: [],
    episodes: [],
  });
  const header = Buffer.concat([
    Buffer.from("FDIB"),
    Buffer.from([1, 1]),
    u32(plain.length + 28),
  ]);
  const aad = Buffer.concat([
    Buffer.from("foundation-deeplink-inbox-aead-v1\0"),
    header,
    texts([appId, installation, "android", "native-deep-link-inbox-active-v1"]),
  ]);
  const nonce = Buffer.from(Array.from({ length: 12 }, (_, n) => i * 16 + n));
  const c = createCipheriv("aes-256-gcm", aes, nonce);
  c.setAAD(aad);
  const frame = Buffer.concat([
    header,
    nonce,
    c.update(plain),
    c.final(),
    c.getAuthTag(),
  ]);
  const body = Buffer.concat([
    Buffer.from("FDII"),
    Buffer.from([1]),
    u32(descriptor.length),
    descriptor,
    u32(frame.length),
    frame,
  ]);
  const input = Buffer.concat([
    Buffer.from("foundation-deeplink-inbox-bootstrap-possession-v1\0"),
    body,
  ]);
  const tag = createHmac("sha256", auth).update(input).digest();
  const binding = Buffer.concat([body, tag]);
  const base = `foundation.c05.inbox.v1.${hash(Buffer.from(appId, "ascii"))}`;
  positives.push({
    name: `synthetic-${i}`,
    scope: { appId, inboxInstallation: installation, platform: "android" },
    descriptorUtf8: descriptor.toString(),
    descriptorSha256: hash(descriptor),
    emptyUtf8: plain.toString(),
    activeFrameBase64: frame.toString("base64"),
    possessionInputBase64: input.toString("base64"),
    tagHex: tag.toString("hex"),
    bindingBase64: binding.toString("base64"),
    bindingSha256: hash(binding),
    aliases: [
      `${base}.intent.${installation}.${hash(descriptor)}`,
      `${base}.aes.${installation}`,
      `${base}.auth.${installation}`,
      `${base}.bound.${hash(binding)}`,
      `${base}.complete.${hash(binding)}`,
    ],
  });
}
const first = positives[0];
const descriptor = first.descriptorUtf8;
const negatives = [
  [
    "duplicate-format",
    descriptor.replace(
      '"formatVersion":1',
      '"formatVersion":1,"formatVersion":1',
    ),
  ],
  [
    "fraction-lost",
    descriptor.replace(
      '"formatVersion":1',
      '"formatVersion":1.000000000000000000001',
    ),
  ],
  [
    "integral-noncanonical",
    descriptor.replace('"formatVersion":1', '"formatVersion":1.0'),
  ],
  ["boolean", descriptor.replace('"formatVersion":1', '"formatVersion":true')],
  [
    "negative-zero",
    descriptor.replace('"keyPolicyVersion":1', '"keyPolicyVersion":-0'),
  ],
  [
    "huge-exponent",
    descriptor.replace(
      '"keyPolicyVersion":1',
      '"keyPolicyVersion":1e999999999',
    ),
  ],
  ["unknown-key", descriptor.replace("{", '{"extra":1,')],
  ["missing-key", descriptor.replace(',"keyPolicyVersion":1', "")],
  [
    "duplicate-escaped",
    descriptor.replace(
      '"formatVersion":1',
      '"formatVersion":1,"format\\u0056ersion":1',
    ),
  ],
  ["leading-space", " " + descriptor],
  ["trailing-space", descriptor + " "],
  ["trailing-json", descriptor + "{}"],
  [
    "slash-escape",
    descriptor.replace("com.foundation", "com\\u002efoundation"),
  ],
  ["wrong-purpose", descriptor.replace("bootstrap-v1", "bootstrap-v2")],
  ["wrong-platform", descriptor.replace('"android"', '"ios"')],
  ["wrong-installation", descriptor.replace("000000000001", "000000000002")],
  ["nonascii-app", descriptor.replace("com.foundation.synthetic.s2", "中文")],
  [
    "invalid-surrogate",
    descriptor.replace("com.foundation.synthetic.s2", "\\ud800"),
  ],
  ["comment", descriptor.replace("{", "{/*x*/")],
].map(([name, raw]) => ({
  name,
  descriptorBase64: Buffer.from(raw).toString("base64"),
}));
negatives.push({
  name: "invalid-UTF8",
  descriptorBase64: Buffer.from([0xff, 0xc0, 0x80]).toString("base64"),
});
const object = {
  formatVersion: 1,
  note: "Public synthetic AES/auth keys and deterministic NONCES: reference/open only. Not production enrollment, key provenance or authority.",
  aesKeyHex: aes.toString("hex"),
  authKeyHex: auth.toString("hex"),
  positives,
  descriptorNegatives: negatives,
};
const raw = JSON.stringify(object, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(file, "utf8") !== raw) throw Error("fixture mismatch");
} else writeFileSync(file, raw);
process.stdout.write(
  JSON.stringify({
    positive: positives.length,
    descriptorNegative: negatives.length,
    fixtureSha256: hash(Buffer.from(raw)),
    syntheticOnly: true,
  }) + "\n",
);
