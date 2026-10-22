/** Actual local signed synthetic artifacts, not installed apps or Keychain use. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  renameSync,
} from "node:fs";
import childProcess, { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  inspectSignedIOSApp,
  signingPolicyHash,
  verifyCandidateSigningEvidence,
} from "./ios-candidate-key-signing-gate.mjs";

const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_IOS_CANDIDATE_SIGNING_TESTS === "1";
const native = (name, fn) => test(name, { skip: !enabled }, fn);
let work,
  serial = 0;
const policy = {
  formatVersion: 1,
  protocolVersion: 1,
  platform: "ios-simulator",
  appId: "org.foundation.CandidateSigningGateTest",
  appIdentifierPrefix: "LOCALTEST",
  accessGroup: "LOCALTEST.org.foundation.CandidateSigningGateTest",
  teamIdentifier: null,
};
function run(command, args, input) {
  const r = spawnSync(command, args, {
    input,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout;
}
function plist(file, value) {
  const xml = run(
    "/usr/bin/plutil",
    ["-convert", "xml1", "-o", "-", "-"],
    JSON.stringify(value),
  );
  writeFileSync(file, xml);
}
function fixture(
  p = policy,
  xmlGroup = p.accessGroup,
  derGroup = xmlGroup,
  arch = "arm64",
) {
  if (!work)
    work = mkdtempSync(path.join(tmpdir(), "candidate-signing-native-test-"));
  const dir = path.join(work, `case-${++serial}`),
    app = path.join(dir, "Gate.app");
  mkdirSync(app, { recursive: true });
  const source = path.join(dir, "main.c"),
    xml = path.join(dir, "ent.xml"),
    derInput = path.join(dir, "der.xml"),
    der = path.join(dir, "ent.der");
  writeFileSync(source, "int main(void) { return 0; }\n");
  const ent = (group) => ({
    "application-identifier": p.appIdentifierPrefix + "." + p.appId,
    "keychain-access-groups": [group],
  });
  plist(xml, ent(xmlGroup));
  plist(derInput, ent(derGroup));
  run("/usr/bin/derq", [
    "query",
    "--format",
    "xml",
    "--raw",
    "--input",
    derInput,
    "--output",
    der,
  ]);
  const info = {
    CFBundleIdentifier: p.appId,
    CFBundleExecutable: "Gate",
    CFBundlePackageType: "APPL",
    CFBundleSupportedPlatforms: ["iPhoneSimulator"],
    FoundationCandidateKeyProviderEnabled: true,
    FoundationCandidateKeyAccessGroup: p.accessGroup,
    FoundationCandidateKeyAppIdentifierPrefix: p.appIdentifierPrefix,
    FoundationCandidateKeySigningPolicyHash: signingPolicyHash(p),
  };
  plist(path.join(app, "Info.plist"), info);
  const sdk = run("/usr/bin/xcrun", [
    "--sdk",
    "iphonesimulator",
    "--show-sdk-path",
  ]).trim();
  run("/usr/bin/xcrun", [
    "clang",
    "-target",
    `${arch}-apple-ios15.1-simulator`,
    "-isysroot",
    sdk,
    source,
    "-Xlinker",
    "-sectcreate",
    "-Xlinker",
    "__TEXT",
    "-Xlinker",
    "__entitlements",
    "-Xlinker",
    xml,
    "-Xlinker",
    "-sectcreate",
    "-Xlinker",
    "__TEXT",
    "-Xlinker",
    "__ents_der",
    "-Xlinker",
    der,
    "-o",
    path.join(app, "Gate"),
  ]);
  run("/usr/bin/codesign", ["--force", "--sign", "-", "--timestamp=none", app]);
  return { app, info };
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
native(
  "actual signed simulator artifact admits exact compiled/pinned policy using embedded DER/XML rather than signature dictionary",
  () => {
    const f = fixture(),
      bytes = readFileSync(path.join(f.app, "Gate")),
      actual = inspectSignedIOSApp(f.app);
    assert.equal(actual.entitlementsSource, "simulator-embedded-der-and-xml");
    assert.match(
      verifyCandidateSigningEvidence(policy, policy, actual)
        .artifactEvidenceHash,
      /^[a-f0-9]{64}$/,
    );
    assert.deepEqual(readFileSync(path.join(f.app, "Gate")), bytes);
  },
);
native(
  "actual correctly signed binary with wrong embedded group is refused",
  () => {
    const f = fixture(policy, policy.accessGroup + ".other");
    assert.throws(
      () =>
        verifyCandidateSigningEvidence(
          policy,
          policy,
          inspectSignedIOSApp(f.app),
        ),
      /E_SIGNING_ACCESS_GROUP/,
    );
  },
);
native(
  "actual signed binary with inconsistent XML and DER entitlements is refused before policy admission",
  () => {
    const f = fixture(
      policy,
      policy.accessGroup,
      policy.accessGroup + ".other",
    );
    assert.throws(
      () => inspectSignedIOSApp(f.app),
      /E_SIGNING_SIMULATOR_DER_XML_MISMATCH/,
    );
  },
);
native(
  "actual signed universal binary cannot hide a different group in its second architecture",
  () => {
    const arm = fixture(),
      intel = fixture(
        policy,
        policy.accessGroup + ".other",
        policy.accessGroup + ".other",
        "x86_64",
      );
    const merged = path.join(work, "merged-universal");
    run("/usr/bin/lipo", [
      "-create",
      path.join(arm.app, "Gate"),
      path.join(intel.app, "Gate"),
      "-output",
      merged,
    ]);
    renameSync(merged, path.join(arm.app, "Gate"));
    run("/usr/bin/codesign", [
      "--force",
      "--sign",
      "-",
      "--timestamp=none",
      arm.app,
    ]);
    assert.throws(
      () => inspectSignedIOSApp(arm.app),
      /E_SIGNING_ARCH_ENTITLEMENTS_MISMATCH/,
    );
  },
);
native(
  "actual post-signing Info mutation is refused by code signature verification",
  () => {
    const f = fixture();
    plist(path.join(f.app, "Info.plist"), {
      ...f.info,
      FoundationCandidateKeyAccessGroup: policy.accessGroup + ".changed",
    });
    assert.throws(
      () => inspectSignedIOSApp(f.app),
      /E_SIGNING_ARTIFACT_INSPECTION/,
    );
  },
);
native(
  "newly signed and entitled G2 remains refused against the trusted pinned historical G1",
  () => {
    const next = { ...policy, accessGroup: policy.accessGroup + ".next" },
      f = fixture(next);
    const actual = inspectSignedIOSApp(f.app);
    assert.match(
      verifyCandidateSigningEvidence(next, next, actual).artifactEvidenceHash,
      /^[a-f0-9]{64}$/,
    );
    assert.throws(
      () => verifyCandidateSigningEvidence(next, policy, actual),
      /E_SIGNING_POLICY_HISTORY_CHANGED/,
    );
  },
);
native(
  "a concurrent signed build replacement cannot mix parsed Info with a later artifact hash",
  () => {
    const f = fixture(),
      infoPath = path.join(f.app, "Info.plist"),
      captured = readFileSync(infoPath);
    const original = childProcess.spawnSync;
    let replaced = false;
    childProcess.spawnSync = function (program, args, options) {
      const result = original(program, args, options);
      const parsedThisInfo =
        program === "/usr/bin/plutil" &&
        args.includes("json") &&
        (args.includes(infoPath) ||
          (options?.input && Buffer.from(options.input).equals(captured)));
      if (!replaced && parsedThisInfo) {
        replaced = true;
        plist(infoPath, {
          ...f.info,
          FoundationCandidateKeyProviderEnabled: false,
        });
        const signed = original(
          "/usr/bin/codesign",
          ["--force", "--sign", "-", "--timestamp=none", f.app],
          { encoding: "utf8" },
        );
        assert.equal(signed.status, 0);
      }
      return result;
    };
    syncBuiltinESMExports();
    try {
      assert.throws(
        () => inspectSignedIOSApp(f.app),
        /E_SIGNING_ARTIFACT_CHANGED/,
      );
      assert.equal(replaced, true);
    } finally {
      childProcess.spawnSync = original;
      syncBuiltinESMExports();
    }
    const final = inspectSignedIOSApp(f.app);
    assert.equal(final.info.FoundationCandidateKeyProviderEnabled, false);
    assert.throws(
      () => verifyCandidateSigningEvidence(policy, policy, final),
      /E_SIGNING_CONFIGURATION_DISABLED/,
    );
  },
);
