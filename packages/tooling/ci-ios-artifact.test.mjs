import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import {
  extractIPA,
  candidatePolicyForCI,
  verifyIOSArchive,
} from "./ci-ios-artifact.mjs";
import { signingPolicyHash } from "./ios-candidate-key-signing-gate.mjs";
const crc = (b) => {
  let x = 0xffffffff;
  for (const v of b) {
    x ^= v;
    for (let i = 0; i < 8; i++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
  }
  return (x ^ 0xffffffff) >>> 0;
};
function zip(entries) {
  const local = [],
    central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name),
      data = Buffer.from(entry.data ?? ""),
      packed = entry.deflate ? deflateRawSync(data) : data,
      h = Buffer.alloc(30),
      c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(entry.flags ?? 0, 6);
    h.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    h.writeUInt32LE(crc(data), 14);
    h.writeUInt32LE(packed.length, 18);
    h.writeUInt32LE(entry.size ?? data.length, 22);
    h.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(0x314, 4);
    c.writeUInt16LE(20, 6);
    h.copy(c, 8, 6, 26);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((entry.mode ?? 0o100600) << 16) >>> 0, 38);
    c.writeUInt32LE(offset, 42);
    local.push(h, name, packed);
    central.push(c, name);
    offset += h.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
function work(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-ipa-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const entries = [
  { name: "Payload/Gate.app/Info.plist", data: "123456789" },
  {
    name: "Payload/Gate.app/Gate",
    data: "executable",
    deflate: true,
    mode: 0o100755,
  },
];
test("classic stored/deflated IPA captures exact bytes into a new private root", (t) => {
  const dest = path.join(work(t), "extract"),
    app = extractIPA(zip(entries), dest);
  assert.equal(
    fs.readFileSync(path.join(app, "Info.plist"), "utf8"),
    "123456789",
  );
  assert.equal(fs.readFileSync(path.join(app, "Gate"), "utf8"), "executable");
  assert.equal(fs.statSync(dest).mode & 0o077, 0);
  assert.throws(() => extractIPA(zip(entries), dest), /must be new/);
});
for (const [name, extra, expected] of [
  ["parent escape", { name: "Payload/Gate.app/../escape" }, /Unsafe/],
  ["absolute path", { name: "/Payload/Gate.app/escape" }, /Unsafe/],
  ["backslash", { name: "Payload/Gate.app/evil\\path" }, /Unsafe/],
  ["case duplicate", { name: "Payload/Gate.app/info.plist" }, /duplicate/],
  ["second app", { name: "Payload/Other.app/Info.plist" }, /single app/],
  ["auxiliary root", { name: "SwiftSupport/lib.dylib" }, /one Payload/],
  [
    "symlink",
    { name: "Payload/Gate.app/link", mode: 0o120777 },
    /special types/,
  ],
  ["FIFO", { name: "Payload/Gate.app/fifo", mode: 0o010600 }, /special types/],
  [
    "encrypted flag",
    { name: "Payload/Gate.app/encrypted", flags: 1 },
    /Unsupported/,
  ],
  [
    "entry budget",
    { name: "Payload/Gate.app/large", size: 128 * 1024 * 1024 + 1 },
    /Unsupported/,
  ],
  [
    "actual deflate length",
    {
      name: "Payload/Gate.app/bomb",
      data: "lots".repeat(1000),
      deflate: true,
      size: 1,
    },
    /larger|bytes|length|buffer/i,
  ],
])
  test("IPA rejects " + name, (t) => {
    assert.throws(
      () => extractIPA(zip([...entries, extra]), path.join(work(t), "extract")),
      expected,
    );
  });
test("IPA rejects central/local mismatch, corrupt CRC, truncated ZIP and excessive entries", (t) => {
  const dir = work(t);
  for (const [name, mutate] of [
    [
      "local",
      (b) => {
        b[30] ^= 1;
      },
    ],
    [
      "crc",
      (b) => {
        b[30 + Buffer.byteLength(entries[0].name)] ^= 1;
      },
    ],
    [
      "count",
      (b) => {
        b.writeUInt16LE(20001, b.length - 12);
      },
    ],
    [
      "central bounds",
      (b) => {
        b.writeUInt32LE(0xfffffffe, b.length - 6);
      },
    ],
  ]) {
    const b = zip(entries);
    mutate(b);
    assert.throws(() => extractIPA(b, path.join(dir, name)), /IPA/);
  }
  assert.throws(
    () => extractIPA(zip(entries).subarray(0, -1), path.join(dir, "truncated")),
    /IPA/,
  );
});
test("IPA aggregate declared budget rejects before inflating any large entries", (t) => {
  const oversized = Array.from({ length: 9 }, (_, i) => ({
    name: `Payload/Gate.app/large-${i}`,
    size: 128 * 1024 * 1024,
  }));
  assert.throws(
    () => extractIPA(zip(oversized), path.join(work(t), "extract")),
    /total size/,
  );
});

const devicePolicy = {
  formatVersion: 1,
  protocolVersion: 1,
  platform: "ios-device",
  appId: "org.foundation.CIGateTest",
  appIdentifierPrefix: "OLDPREFIX1",
  accessGroup: "OLDPREFIX1.org.foundation.CIGateTest",
  teamIdentifier: "TEAM123456",
};
const history = {
  historicallyEnabled: true,
  policy: devicePolicy,
  pinnedPolicy: devicePolicy,
};
function deviceModel(flag) {
  return {
    info: {
      CFBundleIdentifier: devicePolicy.appId,
      CFBundleSupportedPlatforms: ["iPhoneOS"],
      ...(flag === undefined
        ? {}
        : { FoundationCandidateKeyProviderEnabled: flag }),
    },
    signatureVerified: true,
    signatureScope: "codesign-strict-deep",
    adHoc: false,
    teamIdentifier: "TEAM123456",
    architectureSignatures: [
      { arch: "arm64", adHoc: false, teamIdentifier: "TEAM123456" },
    ],
  };
}
test("pure policy model preserves legacy disabled while refusing hidden enabled, malformed flag and pinned downgrade", () => {
  for (const flag of [undefined, false]) {
    assert.equal(
      candidatePolicyForCI(undefined, deviceModel(flag), devicePolicy.appId)
        .enabled,
      false,
    );
    assert.throws(
      () =>
        candidatePolicyForCI(history, deviceModel(flag), devicePolicy.appId),
      /downgrade/,
    );
  }
  for (const flag of ["true", 1, null])
    assert.throws(
      () =>
        candidatePolicyForCI(undefined, deviceModel(flag), devicePolicy.appId),
      /enabled flag/,
    );
  assert.throws(
    () =>
      candidatePolicyForCI(undefined, deviceModel(true), devicePolicy.appId),
    /historical pin/,
  );
  for (const bad of [
    null,
    {},
    { historicallyEnabled: false, policy: devicePolicy, pinnedPolicy: null },
    { ...history, pinnedPolicy: { ...devicePolicy, unknown: true } },
    {
      ...history,
      policy: {
        ...devicePolicy,
        platform: "ios-simulator",
        teamIdentifier: null,
      },
    },
  ])
    assert.throws(
      () => candidatePolicyForCI(bad, deviceModel(false), devicePolicy.appId),
      /policy|pin|POLICY/,
    );
});
test("pure policy model rejects simulator, device-labelled x86 and ad hoc on disabled path", () => {
  for (const mutate of [
    (v) => {
      v.info.CFBundleSupportedPlatforms = ["iPhoneSimulator"];
    },
    (v) => {
      v.architectureSignatures[0].arch = "x86_64";
    },
    (v) => {
      v.adHoc = true;
    },
    (v) => {
      v.signatureVerified = false;
    },
  ]) {
    const v = deviceModel(false);
    mutate(v);
    assert.throws(
      () => candidatePolicyForCI(undefined, v, devicePolicy.appId),
      /simulator forbidden/,
    );
  }
});
test("disabled and missing enabled reject every partial/stale compiled policy field including null", () => {
  for (const flag of [undefined, false])
    for (const key of [
      "FoundationCandidateKeyAccessGroup",
      "FoundationCandidateKeyAppIdentifierPrefix",
      "FoundationCandidateKeySigningPolicyHash",
    ])
      for (const value of [null, "", "stale", true, 42]) {
        const actual = deviceModel(flag);
        actual.info[key] = value;
        assert.throws(
          () => candidatePolicyForCI(undefined, actual, devicePolicy.appId),
          /partial\/stale/,
        );
      }
});
test("pure device policy model invokes exact compiled/pinned policy gate and refuses group rotation", () => {
  const actual = deviceModel(true);
  Object.assign(actual.info, {
    FoundationCandidateKeyAccessGroup: devicePolicy.accessGroup,
    FoundationCandidateKeyAppIdentifierPrefix: devicePolicy.appIdentifierPrefix,
    FoundationCandidateKeySigningPolicyHash: signingPolicyHash(devicePolicy),
  });
  Object.assign(actual, {
    entitlementsSource: "code-signature-all-architectures",
    executableSha256: "1".repeat(64),
    infoSha256: "2".repeat(64),
    signedEntitlementsSha256: "3".repeat(64),
    entitlements: {
      "application-identifier":
        devicePolicy.appIdentifierPrefix + "." + devicePolicy.appId,
      "keychain-access-groups": [devicePolicy.accessGroup],
      "com.apple.developer.team-identifier": devicePolicy.teamIdentifier,
    },
  });
  const result = candidatePolicyForCI(history, actual, devicePolicy.appId);
  assert.equal(result.enabled, true);
  assert.equal(
    result.candidateEvidence.productionEnrollmentOrDeviceAccepted,
    false,
  );
  const rotated = {
    ...devicePolicy,
    accessGroup: devicePolicy.accessGroup + ".new",
  };
  assert.throws(
    () =>
      candidatePolicyForCI(
        { ...history, policy: rotated },
        actual,
        devicePolicy.appId,
      ),
    /HISTORY_CHANGED/,
  );
});
test("final binary comes only from native archived binary role, never an extra app path", (t) => {
  const dir = work(t),
    native = {
      platform: "ios",
      binaryAppId: devicePolicy.appId,
      appPath: "some-passing.app",
      files: [],
    },
    target = { binaryAppId: devicePolicy.appId };
  assert.throws(() => verifyIOSArchive(dir, native, target), /Single final/);
  fs.writeFileSync(path.join(dir, "artifact.ipa"), zip(entries));
  native.files = [
    { role: "binary", path: "artifact.ipa", size: 1, sha256: "a".repeat(64) },
  ];
  assert.throws(() => verifyIOSArchive(dir, native, target), /bytes changed/);
  fs.symlinkSync(path.join(dir, "artifact.ipa"), path.join(dir, "linked.ipa"));
  native.files[0].path = "linked.ipa";
  assert.throws(() => verifyIOSArchive(dir, native, target), /symlink/);
});
