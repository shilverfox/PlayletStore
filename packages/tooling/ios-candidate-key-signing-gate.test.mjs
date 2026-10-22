import test from "node:test";
import assert from "node:assert/strict";
import {
  signingPolicyHash,
  verifyCandidateSigningEvidence,
} from "./ios-candidate-key-signing-gate.mjs";

const base = {
  formatVersion: 1,
  protocolVersion: 1,
  platform: "ios-simulator",
  appId: "org.foundation.CandidateTest",
  appIdentifierPrefix: "LOCALTEST",
  accessGroup: "LOCALTEST.org.foundation.CandidateTest",
  teamIdentifier: null,
};
function facts(p = base) {
  return {
    signatureVerified: true,
    signatureScope: "codesign-strict-deep",
    entitlementsSource:
      p.platform === "ios-device"
        ? "code-signature-all-architectures"
        : "simulator-embedded-der-and-xml",
    adHoc: true,
    teamIdentifier: null,
    architectureSignatures: [
      { arch: "arm64", adHoc: true, teamIdentifier: null },
    ],
    executableSha256: "11".repeat(32),
    infoSha256: "22".repeat(32),
    signedEntitlementsSha256: "33".repeat(32),
    info: {
      CFBundleIdentifier: p.appId,
      CFBundleSupportedPlatforms: [
        p.platform === "ios-device" ? "iPhoneOS" : "iPhoneSimulator",
      ],
      FoundationCandidateKeyProviderEnabled: true,
      FoundationCandidateKeyAccessGroup: p.accessGroup,
      FoundationCandidateKeyAppIdentifierPrefix: p.appIdentifierPrefix,
      FoundationCandidateKeySigningPolicyHash: signingPolicyHash(p),
    },
    entitlements: {
      "application-identifier": p.appIdentifierPrefix + "." + p.appId,
      "keychain-access-groups": [p.accessGroup],
    },
  };
}
test("signed simulator policy evidence requires actual signature, platform, explicit compiled policy and exact entitlements", () => {
  const f = facts(),
    snapshot = structuredClone(f),
    accepted = verifyCandidateSigningEvidence(base, base, f);
  assert.match(accepted.artifactEvidenceHash, /^[a-f0-9]{64}$/);
  assert.equal(accepted.productionEnrollmentOrDeviceAccepted, false);
  assert.deepEqual(f, snapshot);
  const cases = [
    [
      "signature",
      (v) => {
        v.signatureVerified = false;
      },
    ],
    [
      "unsigned-policy-hash-only",
      (v) => {
        delete v.signatureScope;
      },
    ],
    [
      "empty-code-signature-is-not-simulator-entitlements",
      (v) => {
        v.entitlementsSource = "code-signature-all-architectures";
      },
    ],
    [
      "wrong-app",
      (v) => {
        v.info.CFBundleIdentifier += ".other";
      },
    ],
    [
      "wrong-platform",
      (v) => {
        v.info.CFBundleSupportedPlatforms = ["iPhoneOS"];
      },
    ],
    [
      "disabled",
      (v) => {
        v.info.FoundationCandidateKeyProviderEnabled = false;
      },
    ],
    [
      "string-true",
      (v) => {
        v.info.FoundationCandidateKeyProviderEnabled = "true";
      },
    ],
    [
      "default-group-fallback",
      (v) => {
        delete v.info.FoundationCandidateKeyAccessGroup;
      },
    ],
    [
      "compiled-group",
      (v) => {
        v.info.FoundationCandidateKeyAccessGroup += ".other";
      },
    ],
    [
      "compiled-prefix",
      (v) => {
        v.info.FoundationCandidateKeyAppIdentifierPrefix = "OTHER";
      },
    ],
    [
      "compiled-policy-hash",
      (v) => {
        v.info.FoundationCandidateKeySigningPolicyHash = "ff".repeat(32);
      },
    ],
    [
      "actual-app-prefix",
      (v) => {
        v.entitlements["application-identifier"] = "OTHER." + base.appId;
      },
    ],
    [
      "actual-missing-group",
      (v) => {
        v.entitlements["keychain-access-groups"] = [
          base.accessGroup + ".other",
        ];
      },
    ],
    [
      "duplicate-group",
      (v) => {
        v.entitlements["keychain-access-groups"].push(base.accessGroup);
      },
    ],
    [
      "unsigned-artifact-hash",
      (v) => {
        delete v.executableSha256;
      },
    ],
  ];
  for (const [name, mutate] of cases) {
    const v = facts();
    mutate(v);
    assert.throws(
      () => verifyCandidateSigningEvidence(base, base, v),
      /^Error: E_SIGNING_/,
      name,
    );
  }
});
test("a newly entitled G2 cannot replace the pinned historical group even with an otherwise valid signature", () => {
  for (const key of [
    "appId",
    "accessGroup",
    "appIdentifierPrefix",
    "platform",
    "teamIdentifier",
  ]) {
    const next = { ...base };
    if (key === "appId") next.appId += ".other";
    if (key === "accessGroup") next.accessGroup += ".other";
    if (key === "appIdentifierPrefix") {
      next.appIdentifierPrefix = "OTHER";
      next.accessGroup = "OTHER.org.foundation.CandidateTest";
    }
    if (key === "platform" || key === "teamIdentifier") {
      next.platform = "ios-device";
      next.teamIdentifier = "TEAM123456";
    }
    assert.throws(
      () => verifyCandidateSigningEvidence(next, base, facts(next)),
      /E_SIGNING_POLICY_HISTORY_CHANGED/,
      key,
    );
  }
});
test("device signature policy keeps actual App ID prefix distinct from actual signing team", () => {
  const p = {
      ...base,
      platform: "ios-device",
      teamIdentifier: "TEAM123456",
      appIdentifierPrefix: "OLDPREFIX1",
      accessGroup: "OLDPREFIX1.org.foundation.CandidateTest",
    },
    v = facts(p);
  v.adHoc = false;
  v.teamIdentifier = p.teamIdentifier;
  v.architectureSignatures = [
    { arch: "arm64", adHoc: false, teamIdentifier: p.teamIdentifier },
  ];
  v.entitlements["com.apple.developer.team-identifier"] = p.teamIdentifier;
  assert.equal(
    verifyCandidateSigningEvidence(p, p, v).policyHash,
    signingPolicyHash(p),
  );
  for (const mutate of [
    (x) => {
      x.adHoc = true;
    },
    (x) => {
      x.teamIdentifier = "OTHERTEAM";
    },
    (x) => {
      delete x.entitlements["com.apple.developer.team-identifier"];
    },
    (x) => {
      x.architectureSignatures.push({
        arch: "arm64e",
        adHoc: true,
        teamIdentifier: p.teamIdentifier,
      });
    },
    (x) => {
      x.architectureSignatures.push({
        arch: "arm64e",
        adHoc: false,
        teamIdentifier: "OTHERTEAM",
      });
    },
  ]) {
    const bad = structuredClone(v);
    mutate(bad);
    assert.throws(
      () => verifyCandidateSigningEvidence(p, p, bad),
      /E_SIGNING_DEVICE_TEAM/,
    );
  }
});
test("policy version, exact keys and canonical hash are strict and independent of JS key insertion order", () => {
  assert.equal(
    signingPolicyHash(base),
    signingPolicyHash(Object.fromEntries(Object.entries(base).reverse())),
  );
  for (const bad of [
    { ...base, extra: true },
    { ...base, protocolVersion: true },
    { ...base, appIdentifierPrefix: "A.B" },
    { ...base, accessGroup: "OTHER.group" },
  ])
    assert.throws(() => signingPolicyHash(bad), /^Error: E_SIGNING_POLICY_/);
});
