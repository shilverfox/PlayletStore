/** Public synthetic reference only. Never imported by production or minting authority. */
import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const DEST = path.join(import.meta.dirname, "c05-inbox-crypto-v1.json");
const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const S = {
  appId: "com.foundation.crypto.synthetic",
  inboxInstallation: "11111111-1111-4111-8111-111111111111",
  platform: "android",
};
const MAX = 9007199254740991;
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
function quote(s) {
  return (
    '"' +
    s.replace(/["\\\u0000-\u001f]/gu, (c) =>
      c === '"'
        ? '\\"'
        : c === "\\"
          ? "\\\\"
          : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    ) +
    '"'
  );
}
function canonical(v) {
  if (v === null) return "null";
  if (typeof v === "string") return quote(v);
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v) || v < 0) throw Error("not safe");
    return String(v);
  }
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .sort()
        .map((k) => quote(k) + ":" + canonical(v[k]))
        .join(",") +
      "}"
    );
  throw Error("unsupported");
}
const clone = (v) => structuredClone(v);
function empty(s = S) {
  return {
    formatVersion: 1,
    purpose: "native-deep-link-ingress-v1",
    ...s,
    version: 1,
    nextIngressSeq: 1,
    timeFloor: 2000,
    records: [],
    episodes: [],
  };
}
function record(l, index = 1, target = "https://example.com/test") {
  const r = {
    deliveryToken: uuid(index),
    ingressSeq: index,
    receivedAt: 1000,
    expiresAt: 60000,
    captureBootId: "synthetic-boot",
    source: { kind: "fresh-unbound" },
    episodeId: uuid(index + 1000),
    link: "foundation-debug://session?url=" + encodeURIComponent(target),
    state: { kind: "pending" },
  };
  l.records.push(r);
  l.episodes.push({
    episodeId: r.episodeId,
    taskId: 1,
    deliveryToken: r.deliveryToken,
    ingressSeq: index,
    expiresAt: r.expiresAt,
  });
  l.nextIngressSeq = index + 1;
  return r;
}
function padded(target) {
  const l = empty();
  for (let i = 1; i <= 32; i++) record(l, i);
  let left = target - Buffer.byteLength(canonical(l));
  if (left < 0) throw Error("baseline");
  for (const r of l.records) {
    const n = Math.min(left, 16384 - Buffer.byteLength(r.link));
    r.link += "a".repeat(n);
    left -= n;
  }
  if (
    left !== 0 ||
    Buffer.byteLength(canonical(l)) !== target ||
    l.records.some((r) => Buffer.byteLength(r.link) > 16384)
  )
    throw Error("padding");
  return l;
}
function frame(plain, scope, ordinal) {
  const h = Buffer.alloc(10);
  h.write("FDIB");
  h[4] = 1;
  h[5] = 1;
  h.writeUInt32BE(plain.length + 28, 6);
  const words = [
    scope.appId,
    scope.inboxInstallation,
    scope.platform,
    "native-deep-link-inbox-active-v1",
  ];
  const aad = Buffer.concat([
    Buffer.from("foundation-deeplink-inbox-aead-v1\0", "ascii"),
    h,
    ...words.flatMap((s) => {
      const b = Buffer.from(s, "ascii"),
        n = Buffer.alloc(4);
      n.writeUInt32BE(b.length);
      return [n, b];
    }),
  ]);
  const nonce = Buffer.alloc(12);
  nonce.writeUInt32BE(ordinal, 8);
  const c = createCipheriv("aes-256-gcm", KEY, nonce);
  c.setAAD(aad);
  const cipher = Buffer.concat([c.update(plain), c.final()]);
  const sealed = Buffer.concat([h, nonce, cipher, c.getAuthTag()]);
  const d = createDecipheriv("aes-256-gcm", KEY, nonce);
  d.setAAD(aad);
  d.setAuthTag(sealed.subarray(-16));
  const opened = Buffer.concat([d.update(cipher), d.final()]);
  if (!opened.equals(plain)) throw Error("reference");
  return {
    frameBase64: sealed.toString("base64"),
    aadHex: aad.toString("hex"),
    nonceHex: nonce.toString("hex"),
    frameSha256: createHash("sha256").update(sealed).digest("hex"),
  };
}
const positives = [];
const negatives = [];
const negativeDefinitions = [];
let ordinal = 1;
function positive(id, l, scope = S) {
  const raw = Buffer.from(canonical(l));
  positives.push({
    id,
    scope,
    plainBase64: raw.toString("base64"),
    plainBytes: raw.length,
    ...frame(raw, scope, ordinal++),
  });
}
function negative(id, raw, error = "E_INVALID_REQUEST", scope = S) {
  const b = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  negativeDefinitions.push({ id, raw: b, error, scope });
  negatives.push({
    id,
    scope,
    plainBytes: b.length,
    error,
    ...frame(b, scope, ordinal++),
  });
}
positive("empty", empty());
{
  const l = empty();
  record(l);
  positive("fresh-pending", l);
}
{
  const l = empty();
  const r = record(l);
  r.source = {
    kind: "identity",
    identity: {
      installation: "session-synthetic-install",
      appId: S.appId,
      environment: "production",
      accountId: null,
      generation: 0,
    },
  };
  positive("anonymous-identity", l);
}
{
  const l = empty();
  const r = record(l);
  r.source = {
    kind: "identity",
    identity: {
      installation: "session-synthetic-install",
      appId: S.appId,
      environment: "staging",
      accountId: "synthetic-account",
      generation: 2,
    },
  };
  positive("account-identity", l);
}
{
  const l = empty();
  const r = record(l);
  r.source = {
    kind: "restore-pending",
    sourceIdentity: {
      installation: "session-synthetic-install",
      appId: S.appId,
      environment: "development",
      accountId: "synthetic-account",
      generation: 2,
    },
    ticket: "synthetic-ticket",
    targetGeneration: 3,
    ownerBootId: r.captureBootId,
    ownerRealmId: "synthetic-realm",
  };
  positive("restore-pending-structure-only", l);
}
for (const kind of ["retired", "rejected", "expired"]) {
  const l = empty();
  const r = record(l);
  l.timeFloor = 60000;
  r.state = { kind, at: 60000 };
  positive("terminal-" + kind, l);
}
{
  const l = empty();
  record(l, 1, "https://EXAMPLE.com/路径/é");
  positive("unicode-url", l);
}
{
  const s = { ...S, appId: "a".repeat(256) };
  positive("maximum-app-id", empty(s), s);
}
{
  const l = empty();
  const r = record(l);
  l.version = MAX;
  l.nextIngressSeq = MAX;
  l.timeFloor = MAX;
  r.ingressSeq = MAX - 1;
  r.receivedAt = MAX - 1000;
  r.expiresAt = MAX;
  l.episodes[0].ingressSeq = r.ingressSeq;
  l.episodes[0].expiresAt = MAX;
  l.episodes[0].taskId = 2147483647;
  positive("safe-integer-maxima", l);
}
positive("exact-canonical-512KiB", padded(524288));
const raw = canonical(empty());
negative("authenticated-leading-whitespace", " " + raw);
negative("authenticated-trailing-whitespace", raw + "\n");
negative("authenticated-noncanonical-key-order", JSON.stringify(empty()));
negative(
  "authenticated-valid-noncanonical-number",
  raw.replace('"version":1', '"version":1.000000000000000000000'),
);
negative(
  "authenticated-duplicate-key",
  raw.replace('"version":1', '"version":1,"version":1'),
);
negative(
  "authenticated-precision-fraction",
  raw.replace('"version":1', '"version":1.000000000000000000001'),
);
negative("authenticated-unknown-field", raw.replace("{", '{"unexpected":0,'));
negative("authenticated-invalid-utf8", Buffer.from([0xc0, 0xaf]));
negative("authenticated-trailing-json", raw + "{}");
negative(
  "authenticated-wrong-ledger-purpose",
  raw.replace(
    "native-deep-link-ingress-v1",
    "native-deep-link-inbox-active-v1",
  ),
);
negative(
  "authenticated-wrong-ledger-app",
  raw.replace(S.appId, "com.wrong.synthetic"),
);
negative(
  "authenticated-wrong-ledger-install",
  raw.replace(S.inboxInstallation, "22222222-2222-4222-8222-222222222222"),
);
{
  const l = empty();
  record(l, 1, "https://user:secret@example.com");
  negative("authenticated-invalid-url", canonical(l));
}
{
  const l = empty();
  const r = record(l);
  r.expiresAt = r.receivedAt + 900001;
  l.episodes[0].expiresAt = r.expiresAt;
  negative("authenticated-ttl-overflow", canonical(l));
}
negative(
  "full-valid-structure-canonical-512KiB-plus1",
  Buffer.from(canonical(padded(524289))),
  "E_INBOX_CAPACITY",
);
// Same byte contract for the future iOS implementation. Current Android must
// reject these scopes before JCA, not pretend an iOS provider was exercised.
function toIos(l) {
  l.platform = "ios";
  for (const e of l.episodes) delete e.taskId;
  return l;
}
function repad(l, target) {
  let left = target - Buffer.byteLength(canonical(l));
  for (const r of l.records) {
    const n = Math.min(left, 16384 - Buffer.byteLength(r.link));
    r.link += "a".repeat(n);
    left -= n;
  }
  if (left !== 0 || Buffer.byteLength(canonical(l)) !== target)
    throw Error("ios padding");
  return l;
}
for (const x of [...positives]) {
  const l = toIos(JSON.parse(Buffer.from(x.plainBase64, "base64")));
  if (x.id === "exact-canonical-512KiB") repad(l, 524288);
  positive("ios-" + x.id, l, { ...x.scope, platform: "ios" });
}
for (const x of [...negativeDefinitions]) {
  let raw;
  if (x.id === "authenticated-invalid-utf8") raw = x.raw;
  else if (x.id === "full-valid-structure-canonical-512KiB-plus1")
    raw = Buffer.from(canonical(repad(toIos(JSON.parse(x.raw)), 524289)));
  else
    raw = Buffer.from(
      x.raw
        .toString("utf8")
        .replaceAll('"platform":"android"', '"platform":"ios"')
        .replace(/,"taskId":1/gu, ""),
    );
  negative("ios-" + x.id, raw, x.error, { ...x.scope, platform: "ios" });
}
const result = {
  formatVersion: 1,
  scope:
    "public synthetic reference/open only; no production key or nonce injection",
  keyHex: KEY.toString("hex"),
  frame: {
    magic: "FDIB",
    format: 1,
    role: 1,
    headerBytes: 10,
    maxFrameBytes: 524326,
    prefix: "foundation-deeplink-inbox-aead-v1",
    purpose: "native-deep-link-inbox-active-v1",
  },
  positives,
  negatives,
};
const bytes = JSON.stringify(result, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(DEST, "utf8") !== bytes) throw Error("golden mismatch");
} else writeFileSync(DEST, bytes);
process.stdout.write(
  JSON.stringify({
    positive: positives.length,
    negative: negatives.length,
    exactMaximumPlainBytes: 524288,
    maximumFrameBytes: 524326,
    goldenSha256: createHash("sha256").update(bytes).digest("hex"),
  }) + "\n",
);
