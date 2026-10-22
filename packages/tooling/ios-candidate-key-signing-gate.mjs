/** Read-only FINAL signed artifact gate. The caller supplies the trusted pinned
 * CI policy. A policy hash embedded before signing is not an artifact attestation.
 * This module never enables the feature, modifies/re-signs an app or adopts a new
 * group as a baseline. Runtime providers cannot use a hash string as this proof.
 */
import { createHash } from "node:crypto";
import {
  lstatSync,
  readFileSync,
  realpathSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const fields = [
  "formatVersion",
  "protocolVersion",
  "platform",
  "appId",
  "appIdentifierPrefix",
  "accessGroup",
  "teamIdentifier",
];
const id = (v) =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(v);
const hash = (v) => createHash("sha256").update(v).digest("hex");
const fail = (code) => {
  throw new Error(code);
};
function requireGate(ok, code) {
  if (!ok) fail(code);
}
function canonical(v) {
  function sorted(x) {
    return Array.isArray(x)
      ? x.map(sorted)
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, sorted(x[k])]),
          )
        : x;
  }
  return JSON.stringify(sorted(v));
}
export function signingPolicyHash(policy) {
  validatePolicy(policy);
  return hash(canonical(policy));
}
function validatePolicy(p) {
  requireGate(
    p &&
      typeof p === "object" &&
      !Array.isArray(p) &&
      Object.keys(p).length === fields.length &&
      fields.every((k) => Object.hasOwn(p, k)),
    "E_SIGNING_POLICY_SHAPE",
  );
  requireGate(
    p.formatVersion === 1 &&
      p.protocolVersion === 1 &&
      ["ios-simulator", "ios-device"].includes(p.platform),
    "E_SIGNING_POLICY_VERSION",
  );
  requireGate(
    id(p.appId) &&
      id(p.accessGroup) &&
      typeof p.appIdentifierPrefix === "string" &&
      /^[A-Za-z0-9]{1,64}$/.test(p.appIdentifierPrefix) &&
      p.accessGroup.startsWith(p.appIdentifierPrefix + "."),
    "E_SIGNING_POLICY_LOCATOR",
  );
  requireGate(
    p.platform === "ios-device"
      ? id(p.teamIdentifier)
      : p.teamIdentifier === null,
    "E_SIGNING_POLICY_TEAM",
  );
}
export function verifyCandidateSigningEvidence(policy, pinnedPolicy, actual) {
  validatePolicy(policy);
  validatePolicy(pinnedPolicy);
  requireGate(
    canonical(policy) === canonical(pinnedPolicy),
    "E_SIGNING_POLICY_HISTORY_CHANGED",
  );
  const policyHash = signingPolicyHash(policy),
    info = actual?.info,
    ent = actual?.entitlements;
  requireGate(
    actual?.signatureVerified === true &&
      actual?.signatureScope === "codesign-strict-deep",
    "E_SIGNING_SIGNATURE_UNVERIFIED",
  );
  requireGate(
    info?.CFBundleIdentifier === policy.appId,
    "E_SIGNING_BINARY_APP",
  );
  const expectedPlatform =
    policy.platform === "ios-simulator" ? "iPhoneSimulator" : "iPhoneOS";
  requireGate(
    Array.isArray(info.CFBundleSupportedPlatforms) &&
      info.CFBundleSupportedPlatforms.length === 1 &&
      info.CFBundleSupportedPlatforms[0] === expectedPlatform,
    "E_SIGNING_PLATFORM",
  );
  requireGate(
    actual.entitlementsSource ===
      (policy.platform === "ios-simulator"
        ? "simulator-embedded-der-and-xml"
        : "code-signature-all-architectures"),
    "E_SIGNING_ENTITLEMENTS_SOURCE",
  );
  requireGate(
    info.FoundationCandidateKeyProviderEnabled === true,
    "E_SIGNING_CONFIGURATION_DISABLED",
  );
  requireGate(
    info.FoundationCandidateKeyAccessGroup === policy.accessGroup &&
      info.FoundationCandidateKeyAppIdentifierPrefix ===
        policy.appIdentifierPrefix &&
      info.FoundationCandidateKeySigningPolicyHash === policyHash,
    "E_SIGNING_COMPILED_POLICY",
  );
  requireGate(
    ent &&
      ent["application-identifier"] ===
        policy.appIdentifierPrefix + "." + policy.appId,
    "E_SIGNING_APPLICATION_IDENTIFIER",
  );
  const groups = ent["keychain-access-groups"];
  requireGate(
    Array.isArray(groups) &&
      groups.length > 0 &&
      groups.every(id) &&
      new Set(groups).size === groups.length &&
      groups.includes(policy.accessGroup),
    "E_SIGNING_ACCESS_GROUP",
  );
  if (policy.platform === "ios-device") {
    requireGate(
      actual.adHoc === false &&
        actual.teamIdentifier === policy.teamIdentifier &&
        Array.isArray(actual.architectureSignatures) &&
        actual.architectureSignatures.length > 0 &&
        actual.architectureSignatures.length <= 2 &&
        actual.architectureSignatures.every(
          (v) =>
            ["arm64", "arm64e"].includes(v.arch) &&
            v.adHoc === false &&
            v.teamIdentifier === policy.teamIdentifier,
        ) &&
        ent["com.apple.developer.team-identifier"] === policy.teamIdentifier,
      "E_SIGNING_DEVICE_TEAM",
    );
  }
  const digestFields = [
    "executableSha256",
    "infoSha256",
    "signedEntitlementsSha256",
  ];
  requireGate(
    digestFields.every(
      (k) => typeof actual[k] === "string" && /^[a-f0-9]{64}$/.test(actual[k]),
    ),
    "E_SIGNING_ARTIFACT_DIGEST",
  );
  requireGate(
    typeof actual.adHoc === "boolean" &&
      (actual.teamIdentifier === null || id(actual.teamIdentifier)),
    "E_SIGNING_SIGNATURE_METADATA",
  );
  const evidence = {
    formatVersion: 1,
    scope: "final-signed-ios-candidate-key-policy",
    policyHash,
    policy,
    signatureScope: actual.signatureScope,
    entitlementsSource: actual.entitlementsSource,
    adHoc: actual.adHoc,
    teamIdentifier: actual.teamIdentifier,
    architectureSignatures: actual.architectureSignatures,
    ...Object.fromEntries(digestFields.map((k) => [k, actual[k]])),
  };
  return {
    ...evidence,
    artifactEvidenceHash: hash(canonical(evidence)),
    productionEnrollmentOrDeviceAccepted: false,
  };
}
function run(program, args, input) {
  const r = spawnSync(program, args, {
    input,
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  });
  requireGate(!r.error && r.status === 0, "E_SIGNING_ARTIFACT_INSPECTION");
  return r;
}
function plistJSON(xml) {
  return JSON.parse(
    run("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], xml).stdout,
  );
}
function finalEntitlements(app, executable, simulator) {
  const archs = run("/usr/bin/lipo", ["-archs", executable])
    .stdout.trim()
    .split(/\s+/);
  requireGate(
    archs.length > 0 &&
      archs.length <= 2 &&
      new Set(archs).size === archs.length &&
      archs.every((a) =>
        (simulator ? ["arm64", "x86_64"] : ["arm64", "arm64e"]).includes(a),
      ),
    "E_SIGNING_ARCHITECTURES",
  );
  const work = mkdtempSync(path.join(tmpdir(), "candidate-signed-inspection-"));
  try {
    const witnesses = [],
      values = [],
      signatures = [];
    for (const arch of archs) {
      const signatureDetails = run("/usr/bin/codesign", [
        "--display",
        "--arch",
        arch,
        "--verbose=4",
        app,
      ]).stderr;
      const team = /^TeamIdentifier=(.+)$/m.exec(signatureDetails)?.[1];
      signatures.push({
        arch,
        adHoc: /^Signature=adhoc$/m.test(signatureDetails),
        teamIdentifier: team && team !== "not set" ? team : null,
      });
      const commands = run("/usr/bin/otool", [
        "-arch",
        arch,
        "-l",
        executable,
      ]).stdout;
      const platforms = [
        ...commands.matchAll(
          /cmd LC_BUILD_VERSION\s+cmdsize \d+\s+platform (\d+)/g,
        ),
      ].map((m) => Number(m[1]));
      requireGate(
        platforms.length === 1 && platforms[0] === (simulator ? 7 : 2),
        "E_SIGNING_MACHO_PLATFORM",
      );
      if (simulator) {
        // Current Xcode puts simulator entitlements in each signed Mach-O
        // __TEXT slice; codesign's own entitlement dictionary can be empty.
        const thin = path.join(work, arch);
        if (archs.length > 1)
          run("/usr/bin/lipo", [executable, "-thin", arch, "-output", thin]);
        const binary = archs.length > 1 ? thin : executable;
        const xmlFile = path.join(work, arch + ".xml"),
          derFile = path.join(work, arch + ".der");
        run("/usr/bin/xcrun", [
          "segedit",
          binary,
          "-extract",
          "__TEXT",
          "__entitlements",
          xmlFile,
          "-extract",
          "__TEXT",
          "__ents_der",
          derFile,
        ]);
        const xml = readFileSync(xmlFile),
          der = readFileSync(derFile);
        requireGate(
          xml.length > 0 &&
            xml.length <= 65536 &&
            der.length > 0 &&
            der.length <= 65536,
          "E_SIGNING_ENTITLEMENTS_SIZE",
        );
        const decoded = run("/usr/bin/derq", [
          "query",
          "--xml",
          "--input",
          derFile,
        ]).stdout;
        const x = plistJSON(xml),
          d = plistJSON(decoded);
        requireGate(
          canonical(x) === canonical(d),
          "E_SIGNING_SIMULATOR_DER_XML_MISMATCH",
        );
        values.push(d);
        witnesses.push({
          arch,
          xmlSha256: hash(xml),
          derSha256: hash(der),
          decoded: d,
        });
      } else {
        const signed = run("/usr/bin/codesign", [
          "--display",
          "--arch",
          arch,
          "--entitlements",
          ":-",
          "--xml",
          app,
        ]).stdout;
        const d = plistJSON(signed);
        values.push(d);
        witnesses.push({ arch, signedSha256: hash(signed), decoded: d });
      }
    }
    requireGate(
      values.every((v) => canonical(v) === canonical(values[0])),
      "E_SIGNING_ARCH_ENTITLEMENTS_MISMATCH",
    );
    return {
      entitlements: values[0],
      digest: hash(canonical({ witnesses, signatures })),
      signatures,
      source: simulator
        ? "simulator-embedded-der-and-xml"
        : "code-signature-all-architectures",
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
export function inspectSignedIOSApp(appPath) {
  requireGate(process.platform === "darwin", "E_SIGNING_TOOL_UNAVAILABLE");
  const app = realpathSync(appPath);
  requireGate(
    lstatSync(app).isDirectory() && app.endsWith(".app"),
    "E_SIGNING_APP_PATH",
  );
  const infoPath = path.join(app, "Info.plist");
  requireGate(
    lstatSync(infoPath).isFile() && !lstatSync(infoPath).isSymbolicLink(),
    "E_SIGNING_INFO_PATH",
  );
  // Parse and hash the SAME captured bytes. A concurrent build must not supply
  // parsed Info A followed by a stable hash/signature from replacement Info B.
  const infoBytes = readFileSync(infoPath),
    infoSha256 = hash(infoBytes);
  requireGate(
    infoBytes.length > 0 && infoBytes.length <= 1024 * 1024,
    "E_SIGNING_INFO_SIZE",
  );
  const info = plistJSON(infoBytes);
  requireGate(
    typeof info.CFBundleExecutable === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(info.CFBundleExecutable),
    "E_SIGNING_EXECUTABLE_NAME",
  );
  const executable = path.join(app, info.CFBundleExecutable);
  requireGate(
    lstatSync(executable).isFile() && !lstatSync(executable).isSymbolicLink(),
    "E_SIGNING_EXECUTABLE_PATH",
  );
  const executableSha256 = hash(readFileSync(executable));
  run("/usr/bin/codesign", [
    "--verify",
    "--strict",
    "--deep",
    "--all-architectures",
    app,
  ]);
  requireGate(
    Array.isArray(info.CFBundleSupportedPlatforms) &&
      info.CFBundleSupportedPlatforms.length === 1 &&
      ["iPhoneSimulator", "iPhoneOS"].includes(
        info.CFBundleSupportedPlatforms[0],
      ),
    "E_SIGNING_PLATFORM",
  );
  const ent = finalEntitlements(
    app,
    executable,
    info.CFBundleSupportedPlatforms[0] === "iPhoneSimulator",
  );
  run("/usr/bin/codesign", [
    "--verify",
    "--strict",
    "--deep",
    "--all-architectures",
    app,
  ]);
  requireGate(
    hash(readFileSync(executable)) === executableSha256 &&
      hash(readFileSync(infoPath)) === infoSha256,
    "E_SIGNING_ARTIFACT_CHANGED",
  );
  return {
    info,
    entitlements: ent.entitlements,
    entitlementsSource: ent.source,
    signatureVerified: true,
    signatureScope: "codesign-strict-deep",
    adHoc: ent.signatures[0].adHoc,
    teamIdentifier: ent.signatures[0].teamIdentifier,
    architectureSignatures: ent.signatures,
    executableSha256,
    infoSha256,
    signedEntitlementsSha256: ent.digest,
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [appPath, policyPath, pinnedPath] = process.argv.slice(2);
    requireGate(
      appPath && policyPath && pinnedPath && process.argv.length === 5,
      "E_SIGNING_GATE_ARGUMENTS",
    );
    const report = verifyCandidateSigningEvidence(
      JSON.parse(readFileSync(policyPath, "utf8")),
      JSON.parse(readFileSync(pinnedPath, "utf8")),
      inspectSignedIOSApp(appPath),
    );
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } catch (e) {
    process.stderr.write(
      /^E_SIGNING_[A-Z_]+$/.test(e.message)
        ? e.message + "\n"
        : "E_SIGNING_GATE_FAILED\n",
    );
    process.exitCode = 1;
  }
}
