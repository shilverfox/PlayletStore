import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { describeRuntime } from "../../../packages/tooling/runtime-baseline.mjs";
import { validateNativeBuildSettings } from "../../../packages/tooling/runtime-production-inputs.mjs";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";
import {
  qualificationResourcePlan,
  copyQualificationResources,
} from "../../../apps/mobile/ios/scripts/qualification-resources.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "ios-qualification-input-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (p, v) => {
    const f = path.join(root, p);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(v));
    return f;
  };
  const policy = {
    formatVersion: 1,
    protocolVersion: 1,
    platform: "ios-simulator",
    appId: "com.playlet.foundation.debugqualification.r1",
    appIdentifierPrefix: "LOCALTEST",
    accessGroup: "LOCALTEST.com.playlet.foundation.debugqualification.r1",
    teamIdentifier: null,
  };
  write("tests/fixtures/debug-v3-qualification-policy.json", { ios: policy });
  const scope = path.join(
    root,
    "artifacts/foundation-v2/revalidation-20261031T2345/debug-v3-qualification/ios-r1",
  );
  const inputs = path.join(scope, "ios-build-inputs");
  fs.mkdirSync(inputs, { recursive: true });
  fs.mkdirSync(path.join(scope, "policy"));
  const names = [
    "native-host-manifest.json",
    "host-modules.json",
    "module-host-acceptance.json",
    "installationFixture.json",
    "configFixture.json",
    "upgradeFixture.json",
  ];
  for (const n of names) {
    write(path.relative(root, path.join(scope, "policy", n)), {
      scope: "qualification",
    });
    write(
      n.endsWith("Fixture.json")
        ? "apps/mobile/src/foundation/" + n
        : "apps/mobile/" + n,
      { scope: "default" },
    );
  }
  const base = {
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    FoundationInternalHost: "$(FOUNDATION_INTERNAL_HOST)",
  };
  const info = {
    ...base,
    FoundationCandidateKeyProviderEnabled: true,
    FoundationCandidateKeyAccessGroup: policy.accessGroup,
    FoundationCandidateKeyAppIdentifierPrefix: policy.appIdentifierPrefix,
    FoundationCandidateKeySigningPolicyHash: candidateSigningPolicyHash(policy),
  };
  const ent = {
    "application-identifier": policy.appIdentifierPrefix + "." + policy.appId,
    "keychain-access-groups": [policy.accessGroup],
    "get-task-allow": true,
  };
  const env = {
    CONFIGURATION: "Debug",
    PLATFORM_NAME: "iphonesimulator",
    FOUNDATION_INTERNAL_HOST: "YES",
    CODE_SIGNING_ALLOWED: "YES",
    CODE_SIGN_IDENTITY: "-",
    PRODUCT_BUNDLE_IDENTIFIER: policy.appId,
    FOUNDATION_QUALIFICATION_POLICY_DIRECTORY: path.join(scope, "policy"),
    FOUNDATION_QUALIFICATION_PINNED_POLICY: path.join(
      inputs,
      "pinned-ios-policy.json",
    ),
    INFOPLIST_FILE: path.join(inputs, "Info.plist"),
    CODE_SIGN_ENTITLEMENTS: path.join(inputs, "qualification.entitlements"),
    TARGET_BUILD_DIR: path.join(root, "build"),
    UNLOCALIZED_RESOURCES_FOLDER_PATH: "Fixture.app",
  };
  write(
    path.relative(root, env.FOUNDATION_QUALIFICATION_PINNED_POLICY),
    policy,
  );
  const plists = () => {
    const r = spawnSync(
      "python3",
      [
        "-c",
        `import json,sys,plistlib,os
v=json.load(sys.stdin)
for name,value in v.items():
 os.makedirs(os.path.dirname(name),exist_ok=True)
 with open(name,'wb') as f: plistlib.dump(value,f)
`,
      ],
      {
        input: JSON.stringify({
          [path.join(root, "apps/mobile/ios/Boilerplate/Info.plist")]: base,
          [env.INFOPLIST_FILE]: info,
          [env.CODE_SIGN_ENTITLEMENTS]: ent,
        }),
        encoding: "utf8",
      },
    );
    assert.equal(r.status, 0, r.stderr);
  };
  plists();
  return { root, env, policy, info, ent, plists };
}
test("default source paths remain default; Production gets only the original three native resources", (t) => {
  const f = fixture(t);
  const env = { ...f.env };
  delete env.FOUNDATION_QUALIFICATION_POLICY_DIRECTORY;
  delete env.FOUNDATION_QUALIFICATION_PINNED_POLICY;
  const normal = copyQualificationResources({ root: f.root, env });
  assert.equal(normal.qualified, false);
  assert.equal(normal.files.length, 6);
  assert.equal(
    JSON.parse(
      fs.readFileSync(
        path.join(env.TARGET_BUILD_DIR, "Fixture.app/configFixture.json"),
      ),
    ).scope,
    "default",
  );
  const prod = qualificationResourcePlan({
    root: f.root,
    env: {
      ...env,
      CONFIGURATION: "Production",
      FOUNDATION_INTERNAL_HOST: "NO",
    },
  });
  assert.equal(prod.jobs.length, 3);
});
test("Debug simulator opt-in consumes exactly six prepared policy resources", (t) => {
  const f = fixture(t);
  const plan = copyQualificationResources(f);
  assert.equal(plan.qualified, true);
  assert.equal(plan.files.length, 6);
  assert.equal(plan.policyHash, candidateSigningPolicyHash(f.policy));
  assert.equal(
    JSON.parse(
      fs.readFileSync(
        path.join(f.env.TARGET_BUILD_DIR, "Fixture.app/configFixture.json"),
      ),
    ).scope,
    "qualification",
  );
});
test("qualification rejects Release Production device and partial override without fallback", (t) => {
  for (const edit of [
    { CONFIGURATION: "Release" },
    {
      FOUNDATION_QUALIFICATION_POLICY_DIRECTORY: "",
      FOUNDATION_QUALIFICATION_PINNED_POLICY: "",
    },
    { CONFIGURATION: "Production" },
    { PLATFORM_NAME: "iphoneos" },
    { FOUNDATION_INTERNAL_HOST: "NO" },
    { FOUNDATION_QUALIFICATION_PINNED_POLICY: undefined },
    { FOUNDATION_QUALIFICATION_POLICY_DIRECTORY: undefined },
    { PRODUCT_BUNDLE_IDENTIFIER: "other.app" },
  ]) {
    const f = fixture(t);
    assert.throws(
      () =>
        copyQualificationResources({
          root: f.root,
          env: { ...f.env, ...edit },
        }),
      /E_IOS_QUALIFICATION_INPUT/,
    );
    assert.equal(fs.existsSync(f.env.TARGET_BUILD_DIR), false);
  }
});
test("Info flags prefix and extra entitlement groups cannot differ from the pinned source", (t) => {
  for (const change of ["enabled", "prefix", "group", "hash", "entitlements"]) {
    const f = fixture(t);
    if (change === "enabled")
      f.info.FoundationCandidateKeyProviderEnabled = false;
    if (change === "prefix")
      f.info.FoundationCandidateKeyAppIdentifierPrefix = "OTHER";
    if (change === "group")
      f.info.FoundationCandidateKeyAccessGroup = "OTHER.app";
    if (change === "hash")
      f.info.FoundationCandidateKeySigningPolicyHash = "f".repeat(64);
    if (change === "entitlements")
      f.ent["keychain-access-groups"].push("OTHER.app");
    f.plists();
    assert.throws(
      () => qualificationResourcePlan(f),
      /E_IOS_QUALIFICATION_INPUT/,
    );
  }
});
test("qualified inputs reject policy substitution and symbolic resources", (t) => {
  const f = fixture(t);
  const source = path.join(
    f.env.FOUNDATION_QUALIFICATION_POLICY_DIRECTORY,
    "configFixture.json",
  );
  fs.renameSync(source, source + ".actual");
  fs.symlinkSync(source + ".actual", source);
  assert.throws(
    () => qualificationResourcePlan(f),
    /E_IOS_QUALIFICATION_INPUT/,
  );
  const g = fixture(t);
  fs.writeFileSync(
    g.env.FOUNDATION_QUALIFICATION_PINNED_POLICY,
    JSON.stringify({ ...g.policy, accessGroup: "OTHER.app" }),
  );
  assert.throws(
    () => qualificationResourcePlan(g),
    /E_(IOS_QUALIFICATION_INPUT|SIGNING_POLICY_LOCATOR)/,
  );
});
test("PBX uses the guarded copy and prepare advertises Debug simulator settings", () => {
  const pbx = fs.readFileSync(
    "apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj",
    "utf8",
  );
  assert.match(pbx, /native-runtime-compatibility\.sh/);
  const producer = fs.readFileSync(
    "packages/tooling/native-runtime-xcode.mjs",
    "utf8",
  );
  assert.match(producer, /qualificationResourcePlan/);
  assert.match(producer, /copyQualificationResources/);
  assert.match(
    producer,
    /expectedInputsHash: qualification.qualificationInputsHash/,
  );
  assert.doesNotMatch(
    pbx,
    /\/bin\/cp \\"\$SRCROOT\/\.\.\/native-host-manifest/,
  );
  const prepare = fs.readFileSync(
    "tools/runtime-acceptance/debug-v3/prepare-ios.mjs",
    "utf8",
  );
  assert.match(prepare, /CONFIGURATION: "Debug"/);
  assert.match(prepare, /PLATFORM_NAME: "iphonesimulator"/);
});

test("qualification binding is directory independent and each actual resource changes the runtime fingerprint", (t) => {
  const a = fixture(t),
    b = fixture(t);
  const first = qualificationResourcePlan(a),
    relocated = qualificationResourcePlan(b);
  assert.equal(
    first.qualificationInputsHash,
    relocated.qualificationInputsHash,
  );
  assert.equal(first.inputs.length, 8);
  assert.equal(
    first.inputs.some((input) => input.name.includes(a.root)),
    false,
  );
  const settings = (plan) => ({
    configuration: "Debug",
    internalHost: true,
    platformName: "iphonesimulator",
    hermesEnabled: true,
    applicationId: a.policy.appId,
    candidateEnabled: true,
    candidateSigningPolicyHash: plan.policyHash,
    qualificationInputsHash: plan.qualificationInputsHash,
  });
  const before = describeRuntime("ios", process.cwd(), {
    profile: "module-acceptance",
    buildSettings: settings(first),
  });
  const same = describeRuntime("ios", process.cwd(), {
    profile: "module-acceptance",
    buildSettings: settings(relocated),
  });
  assert.equal(before.runtimeId, same.runtimeId);
  fs.writeFileSync(
    path.join(
      b.env.FOUNDATION_QUALIFICATION_POLICY_DIRECTORY,
      "configFixture.json",
    ),
    JSON.stringify({ scope: "different-actual-policy" }),
  );
  const changed = qualificationResourcePlan(b);
  assert.notEqual(
    changed.qualificationInputsHash,
    first.qualificationInputsHash,
  );
  const after = describeRuntime("ios", process.cwd(), {
    profile: "module-acceptance",
    buildSettings: settings(changed),
  });
  assert.notEqual(after.runtimeId, before.runtimeId);
  assert.notEqual(
    after.components.configuration,
    before.components.configuration,
  );
  assert.throws(
    () =>
      copyQualificationResources({
        ...b,
        expectedInputsHash: first.qualificationInputsHash,
      }),
    /E_IOS_QUALIFICATION_INPUT/,
  );
  for (const qualificationInputsHash of [
    "x".repeat(64),
    "a".repeat(63),
    "/absolute/scope",
  ])
    assert.throws(
      () =>
        validateNativeBuildSettings({
          ...settings(first),
          qualificationInputsHash,
        }),
      /qualification native build binding/,
    );
  assert.throws(
    () =>
      validateNativeBuildSettings({
        ...settings(first),
        candidateEnabled: false,
      }),
    /qualification native build binding/,
  );
  const normal = {
    configuration: "Debug",
    internalHost: true,
    platformName: "iphonesimulator",
    hermesEnabled: true,
  };
  assert.deepEqual(validateNativeBuildSettings(normal), normal);
});
