import { isOwnedScopeDirectory } from "./scope.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const directory = fs.realpathSync(process.argv[2] ?? "");
if (
  !isOwnedScopeDirectory(root, directory) ||
  !/^ios-r[1-9][0-9]*$/.test(path.basename(directory))
)
  throw Error("Owned qualification directory required");
const pinnedFile = path.join(
  root,
  "tests/fixtures/debug-v3-qualification-policy.json",
);
const pinned = JSON.parse(fs.readFileSync(pinnedFile, "utf8"));
const supplied = JSON.parse(
  fs.readFileSync(path.join(directory, "pinned-policy.json"), "utf8"),
);
const policy = pinned.ios;
const hash = candidateSigningPolicyHash(policy);
if (
  JSON.stringify(supplied.ios) !== JSON.stringify(policy) ||
  policy.platform !== "ios-simulator" ||
  policy.appId !== "com.playlet.foundation.debugqualification.r1"
)
  throw Error("Pre-pinned simulator identity differs");
const policyDirectory = path.join(directory, "policy");
for (const name of [
  "native-host-manifest.json",
  "host-modules.json",
  "module-host-acceptance.json",
  "installationFixture.json",
  "configFixture.json",
  "upgradeFixture.json",
]) {
  const stat = fs.lstatSync(path.join(policyDirectory, name));
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1048576)
    throw Error("Bounded regular qualification policy required");
}
const output = path.join(directory, "ios-build-inputs");
if (fs.existsSync(output))
  throw Error(
    "Fresh pre-build inputs required; never overwrite an enrollment baseline",
  );
fs.mkdirSync(output, { mode: 0o700 });
fs.writeFileSync(
  path.join(output, "ios-policy.json"),
  JSON.stringify(policy, null, 2) + "\n",
  { flag: "wx" },
);
fs.writeFileSync(
  path.join(output, "pinned-ios-policy.json"),
  JSON.stringify(policy, null, 2) + "\n",
  { flag: "wx" },
);
const args = {
  source: path.join(root, "apps/mobile/ios/Boilerplate/Info.plist"),
  info: path.join(output, "Info.plist"),
  seedInfo: path.join(output, "Info-v2-seed.plist"),
  entitlements: path.join(output, "qualification.entitlements"),
  policy,
  hash,
};
const result = spawnSync(
  "python3",
  [
    "-c",
    `import json,sys,plistlib
v=json.loads(sys.stdin.read())
with open(v['source'],'rb') as f: info=plistlib.load(f)
seed=dict(info)
for key in ['FoundationCandidateKeyProviderEnabled','FoundationCandidateKeyAccessGroup','FoundationCandidateKeyAppIdentifierPrefix','FoundationCandidateKeySigningPolicyHash']: seed.pop(key,None)
with open(v['seedInfo'],'xb') as f: plistlib.dump(seed,f,sort_keys=False)
info.update({'FoundationCandidateKeyProviderEnabled':True,'FoundationCandidateKeyAccessGroup':v['policy']['accessGroup'],'FoundationCandidateKeyAppIdentifierPrefix':v['policy']['appIdentifierPrefix'],'FoundationCandidateKeySigningPolicyHash':v['hash']})
with open(v['info'],'xb') as f: plistlib.dump(info,f,sort_keys=False)
ent={'application-identifier':v['policy']['appIdentifierPrefix']+'.'+v['policy']['appId'],'keychain-access-groups':[v['policy']['accessGroup']],'get-task-allow':True}
with open(v['entitlements'],'xb') as f: plistlib.dump(ent,f,sort_keys=True)
`,
  ],
  { input: JSON.stringify(args), encoding: "utf8" },
);
if (result.error || result.status !== 0)
  throw Error("Pre-build plist preparation failed");
const settings = {
  CONFIGURATION: "Debug",
  PLATFORM_NAME: "iphonesimulator",
  PRODUCT_BUNDLE_IDENTIFIER: policy.appId,
  FOUNDATION_INTERNAL_HOST: "YES",
  INFOPLIST_FILE: args.info,
  CODE_SIGN_ENTITLEMENTS: args.entitlements,
  CODE_SIGN_IDENTITY: "-",
  CODE_SIGNING_ALLOWED: "YES",
  FOUNDATION_QUALIFICATION_POLICY_DIRECTORY: policyDirectory,
  FOUNDATION_QUALIFICATION_PINNED_POLICY: path.join(
    output,
    "pinned-ios-policy.json",
  ),
};
const seedSettings = {
  CONFIGURATION: "Debug",
  PLATFORM_NAME: "iphonesimulator",
  PRODUCT_BUNDLE_IDENTIFIER: policy.appId,
  FOUNDATION_INTERNAL_HOST: "YES",
  INFOPLIST_FILE: args.seedInfo,
  CODE_SIGN_ENTITLEMENTS: args.entitlements,
  CODE_SIGN_IDENTITY: "-",
  CODE_SIGNING_ALLOWED: "YES",
};
fs.writeFileSync(
  path.join(output, "v2-seed-build-inputs.json"),
  JSON.stringify(
    {
      formatVersion: 1,
      purpose:
        "Normal V2 seed under same pinned app/signature; no Candidate grant and no qualifier policy override",
      settings: seedSettings,
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
const sha = (p) =>
  createHash("sha256").update(fs.readFileSync(p)).digest("hex");
fs.writeFileSync(
  path.join(output, "pre-build-inputs.json"),
  JSON.stringify(
    {
      formatVersion: 1,
      purpose:
        "development-only pre-build inputs; no build, signature, install or device qualification claim",
      signingPolicyHash: hash,
      pinnedSourceSHA256: sha(pinnedFile),
      infoSourceSHA256: sha(args.source),
      qualificationInfoSHA256: sha(args.info),
      v2SeedInfoSHA256: sha(args.seedInfo),
      entitlementsSHA256: sha(args.entitlements),
      settings,
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(path.join(output, "pre-build-inputs.json"));
