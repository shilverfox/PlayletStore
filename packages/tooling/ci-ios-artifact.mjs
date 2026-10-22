/** Final IPA reader for self-hosted CI. No external extractor, no install or signing. */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import {
  inspectSignedIOSApp,
  signingPolicyHash,
  verifyCandidateSigningEvidence,
} from "./ios-candidate-key-signing-gate.mjs";

const need = (ok, message) => {
  if (!ok) throw Error(message);
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
const limits = {
  archive: 512 * 1024 * 1024,
  total: 1024 * 1024 * 1024,
  entry: 128 * 1024 * 1024,
  count: 20000,
};
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (b) => {
  let n = 0xffffffff;
  for (const v of b) n = crcTable[(n ^ v) & 255] ^ (n >>> 8);
  return (n ^ 0xffffffff) >>> 0;
};
function captureIPAFile(file) {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const st = fs.fstatSync(fd);
    need(
      st.isFile() && st.size >= 22 && st.size <= limits.archive,
      "Invalid final IPA file",
    );
    const bytes = Buffer.alloc(st.size);
    let read = 0;
    while (read < bytes.length) {
      const n = fs.readSync(fd, bytes, read, bytes.length - read, null);
      need(n > 0, "IPA changed while capturing");
      read += n;
    }
    const extra = Buffer.alloc(1),
      current = fs.lstatSync(file);
    need(
      fs.readSync(fd, extra, 0, 1, null) === 0 &&
        current.isFile() &&
        !current.isSymbolicLink() &&
        current.dev === st.dev &&
        current.ino === st.ino &&
        current.size === st.size,
      "IPA changed while capturing",
    );
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

// Deliberately limited IPA subset: classic ZIP, stored/deflate, one Payload/*.app,
// no links, auxiliary roots or ZIP64. Unsupported packaging fails closed.
export function extractIPA(bytes, destination) {
  need(
    Buffer.isBuffer(bytes) &&
      bytes.length >= 22 &&
      bytes.length <= limits.archive,
    "Invalid IPA archive size",
  );
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (
      bytes.readUInt32LE(i) === 0x06054b50 &&
      i + 22 + bytes.readUInt16LE(i + 20) === bytes.length
    ) {
      end = i;
      break;
    }
  need(end >= 0, "IPA ZIP end required");
  const count = bytes.readUInt16LE(end + 10),
    start = bytes.readUInt32LE(end + 16);
  need(
    bytes.readUInt16LE(end + 4) === 0 &&
      bytes.readUInt16LE(end + 6) === 0 &&
      bytes.readUInt16LE(end + 8) === count &&
      count > 0 &&
      count <= limits.count &&
      count !== 65535 &&
      start + bytes.readUInt32LE(end + 12) === end,
    "Unsupported IPA ZIP layout",
  );
  const names = new Set(),
    entries = [],
    ranges = [],
    apps = new Set();
  let at = start,
    total = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < count; i++) {
    need(
      at + 46 <= end && bytes.readUInt32LE(at) === 0x02014b50,
      "Invalid IPA central entry",
    );
    const flags = bytes.readUInt16LE(at + 8),
      method = bytes.readUInt16LE(at + 10),
      compressed = bytes.readUInt32LE(at + 20),
      size = bytes.readUInt32LE(at + 24),
      nameLen = bytes.readUInt16LE(at + 28),
      extraLen = bytes.readUInt16LE(at + 30),
      commentLen = bytes.readUInt16LE(at + 32),
      local = bytes.readUInt32LE(at + 42),
      mode = bytes.readUInt32LE(at + 38) >>> 16;
    need(
      at + 46 + nameLen + extraLen + commentLen <= end &&
        bytes.readUInt16LE(at + 34) === 0 &&
        (flags & ~0x808) === 0 &&
        [0, 8].includes(method) &&
        compressed <= limits.archive &&
        size <= limits.entry &&
        size !== 0xffffffff &&
        compressed !== 0xffffffff &&
        local !== 0xffffffff,
      "Unsupported IPA entry",
    );
    const nameBytes = bytes.subarray(at + 46, at + 46 + nameLen),
      name = decoder.decode(nameBytes),
      directory = name.endsWith("/"),
      clean = directory ? name.slice(0, -1) : name,
      parts = clean.split("/");
    need(
      name === name.normalize("NFC") &&
        name.length <= 1024 &&
        !/[\\\x00-\x1f\x7f:]/.test(name) &&
        parts.every((v) => v && v !== "." && v !== "..") &&
        !names.has(clean.toLowerCase()),
      "Unsafe or duplicate IPA path",
    );
    names.add(clean.toLowerCase());
    need(
      parts[0] === "Payload" &&
        (parts.length === 1 ? directory : /^[^/]+\.app$/.test(parts[1])),
      "IPA must contain one Payload app only",
    );
    if (parts.length >= 2) apps.add(parts[1]);
    need(
      (mode & 0xf000) === 0 ||
        (mode & 0xf000) === (directory ? 0x4000 : 0x8000),
      "IPA links or special types forbidden",
    );
    need(
      !directory || (size === 0 && compressed === 0),
      "Invalid IPA directory",
    );
    total += size;
    need(
      total <= limits.total &&
        local + 30 <= start &&
        bytes.readUInt32LE(local) === 0x04034b50 &&
        bytes.readUInt16LE(local + 6) === flags &&
        bytes.readUInt16LE(local + 8) === method,
      "Invalid IPA local entry or total size",
    );
    const localNameLen = bytes.readUInt16LE(local + 26),
      dataStart = local + 30 + localNameLen + bytes.readUInt16LE(local + 28),
      dataEnd = dataStart + compressed;
    need(
      localNameLen === nameLen &&
        bytes
          .subarray(local + 30, local + 30 + localNameLen)
          .equals(nameBytes) &&
        dataStart <= start &&
        dataEnd <= start,
      "IPA local/central mismatch",
    );
    if (!(flags & 8))
      need(
        bytes.readUInt32LE(local + 14) === bytes.readUInt32LE(at + 16) &&
          bytes.readUInt32LE(local + 18) === compressed &&
          bytes.readUInt32LE(local + 22) === size,
        "IPA local size mismatch",
      );
    ranges.push([local, dataEnd]);
    entries.push({
      name,
      directory,
      mode,
      size,
      compressed,
      dataStart,
      crc: bytes.readUInt32LE(at + 16),
      method,
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  need(at === end && apps.size === 1, "IPA single app required");
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++)
    need(ranges[i - 1][1] <= ranges[i][0], "Overlapping IPA entries");
  need(!fs.existsSync(destination), "IPA extraction destination must be new");
  fs.mkdirSync(destination, { mode: 0o700 });
  let actualTotal = 0;
  for (const entry of entries) {
    const target = path.join(destination, entry.name);
    if (entry.directory) {
      fs.mkdirSync(target, { recursive: true, mode: 0o700 });
      continue;
    }
    const compressedBytes = bytes.subarray(
        entry.dataStart,
        entry.dataStart + entry.compressed,
      ),
      data =
        entry.method === 0
          ? compressedBytes
          : inflateRawSync(compressedBytes, {
              maxOutputLength: Math.min(limits.entry, entry.size + 1),
            });
    actualTotal += data.length;
    need(
      data.length === entry.size &&
        actualTotal <= limits.total &&
        crc32(data) === entry.crc,
      "IPA actual bytes or CRC mismatch",
    );
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, data, {
      flag: "wx",
      mode: entry.mode & 0o111 ? 0o700 : 0o600,
    });
  }
  return path.join(destination, "Payload", [...apps][0]);
}

export function candidatePolicyForCI(setting, actual, binaryAppId) {
  if (setting !== undefined) {
    need(
      setting &&
        typeof setting === "object" &&
        !Array.isArray(setting) &&
        Object.keys(setting).sort().join(",") ===
          "historicallyEnabled,pinnedPolicy,policy" &&
        typeof setting.historicallyEnabled === "boolean",
      "Invalid iOS candidate site policy",
    );
    if (setting.historicallyEnabled) {
      signingPolicyHash(setting.policy);
      signingPolicyHash(setting.pinnedPolicy);
      need(
        setting.policy.platform === "ios-device" &&
          setting.pinnedPolicy.platform === "ios-device" &&
          setting.policy.appId === binaryAppId &&
          setting.pinnedPolicy.appId === binaryAppId,
        "iOS candidate device/app policy required",
      );
    } else
      need(
        setting.policy === null && setting.pinnedPolicy === null,
        "Unexpected iOS candidate pin",
      );
  }
  const info = actual.info,
    flag = info.FoundationCandidateKeyProviderEnabled;
  need(
    flag === undefined || typeof flag === "boolean",
    "Invalid actual iOS candidate enabled flag",
  );
  let evidence = null;
  if (flag === true) {
    need(
      setting?.historicallyEnabled === true,
      "Enabled iOS candidate requires trusted historical pin",
    );
    evidence = verifyCandidateSigningEvidence(
      setting.policy,
      setting.pinnedPolicy,
      actual,
    );
  } else {
    need(
      [
        "FoundationCandidateKeyAccessGroup",
        "FoundationCandidateKeyAppIdentifierPrefix",
        "FoundationCandidateKeySigningPolicyHash",
      ].every((k) => !Object.hasOwn(info, k)),
      "Disabled iOS candidate partial/stale compiled policy forbidden",
    );
    need(
      setting?.historicallyEnabled !== true,
      "iOS candidate historical enabled downgrade forbidden",
    );
  }
  need(
    info.CFBundleIdentifier === binaryAppId &&
      Array.isArray(info.CFBundleSupportedPlatforms) &&
      info.CFBundleSupportedPlatforms.length === 1 &&
      info.CFBundleSupportedPlatforms[0] === "iPhoneOS" &&
      actual.signatureVerified === true &&
      actual.signatureScope === "codesign-strict-deep" &&
      actual.adHoc === false &&
      typeof actual.teamIdentifier === "string" &&
      actual.architectureSignatures?.length > 0 &&
      actual.architectureSignatures.every(
        (v) =>
          ["arm64", "arm64e"].includes(v.arch) &&
          v.adHoc === false &&
          v.teamIdentifier === actual.teamIdentifier,
      ),
    "iOS release requires actual device app; simulator forbidden",
  );
  return { enabled: flag === true, candidateEvidence: evidence };
}

export function captureFrozenIPA(out, native) {
  const binary = native.files?.filter((f) => f.role === "binary");
  need(
    binary?.length === 1 &&
      typeof binary[0].path === "string" &&
      binary[0].path.endsWith(".ipa"),
    "Single final iOS IPA binary required",
  );
  const relative = binary[0].path;
  need(
    !path.isAbsolute(relative) &&
      !relative.includes("\\") &&
      relative.split("/").every((p) => p && p !== "." && p !== ".."),
    "Unsafe IPA path",
  );
  let file = out;
  for (const component of relative.split("/")) {
    file = path.join(file, component);
    need(!fs.lstatSync(file).isSymbolicLink(), "IPA symlink forbidden");
  }
  const bytes = captureIPAFile(file),
    digest = sha(bytes);
  need(
    binary[0].size === bytes.length && binary[0].sha256 === digest,
    "Final IPA bytes changed",
  );
  return { bytes, file, binary: binary[0], digest };
}

export function verifyIOSArchive(out, native, target) {
  need(
    native?.platform === "ios" && target?.binaryAppId === native.binaryAppId,
    "iOS site/native app mismatch",
  );
  const { bytes, file, binary, digest } = captureFrozenIPA(out, native);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-ci-ipa-"));
  try {
    const app = extractIPA(bytes, path.join(work, "extracted")),
      actual = inspectSignedIOSApp(app),
      candidate = candidatePolicyForCI(
        target.candidateEnrollment,
        actual,
        target.binaryAppId,
      );
    need(
      sha(captureIPAFile(file)) === digest,
      "Final IPA changed during inspection",
    );
    return {
      schemaVersion: 1,
      scope: "final-ipa-candidate-policy",
      binary: { ...binary },
      ...candidate,
      executableSha256: actual.executableSha256,
      infoSha256: actual.infoSha256,
      signedEntitlementsSha256: actual.signedEntitlementsSha256,
      productionCertificateProfileOrDeviceAccepted: false,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
