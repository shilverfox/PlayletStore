import test from "node:test";
import assert from "node:assert/strict";
import {
  simulatorBuildPlan,
  simulatorXcodeArguments,
} from "./sign-ios-simulator.mjs";

test("local Simulator plan retains the prior Release identity and pins Production closed", () => {
  const legacy = simulatorBuildPlan();
  assert.equal(legacy.scheme, "Boilerplate");
  assert.equal(legacy.configuration, "Release");
  assert.equal(legacy.internalHost, "YES");
  assert.equal(
    legacy.entitlements["application-identifier"],
    "LOCALTEST.org.reactjs.native.example.Boilerplate",
  );
  assert.deepEqual(legacy.entitlements["keychain-access-groups"], [
    "LOCALTEST.org.reactjs.native.example.Boilerplate",
  ]);
  const production = simulatorBuildPlan({ configuration: "Production" });
  assert.equal(production.scheme, "Boilerplate-Production");
  assert.equal(production.internalHost, "NO");
  const args = simulatorXcodeArguments(
    production,
    "/tmp/local.plist",
    "/workspace",
  );
  assert(args.includes("iphonesimulator"));
  assert(args.includes("generic/platform=iOS Simulator"));
  assert(args.includes("/workspace/artifacts/ios-derived"));
  assert(args.includes("CODE_SIGN_IDENTITY=-"));
  assert(args.includes("FOUNDATION_INTERNAL_HOST=NO"));
  assert(args.includes("CODE_SIGN_ENTITLEMENTS=/tmp/local.plist"));
});

test("inconsistent configuration, real identity or mutated local policy cannot reach Xcode arguments", () => {
  assert.throws(
    () => simulatorBuildPlan({ configuration: "Distribution" }),
    /configuration/,
  );
  assert.throws(
    () =>
      simulatorBuildPlan({
        configuration: "Production",
        scheme: "Boilerplate",
      }),
    /mismatch/,
  );
  assert.throws(
    () =>
      simulatorBuildPlan({
        configuration: "Release",
        scheme: "Boilerplate-Production",
      }),
    /mismatch/,
  );
  for (const change of [
    (p) => (p.internalHost = "YES"),
    (p) => (p.appId = "other.app"),
    (p) => p.entitlements["keychain-access-groups"].push("OTHER.group"),
  ]) {
    const p = simulatorBuildPlan({ configuration: "Production" });
    change(p);
    assert.throws(() => simulatorXcodeArguments(p, "/tmp/ent.plist"));
  }
});
