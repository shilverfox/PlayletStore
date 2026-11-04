import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  iosSessionHarnessClosure,
  iosHostModuleStorageFixture,
} from "./ios-native-closure.mjs";

test("iOS host closure leaves unrelated translation units untouched", () => {
  assert.deepEqual(iosSessionHarnessClosure("// primitive"), {
    source: "// primitive",
    sources: [],
  });
});
test("iOS Session harness derives real Boot/Session declarations and existing dependency units", () => {
  const input =
    'static const NSUInteger FSLimit = 1;\n#import "FoundationSessionResourceAuthorityV3Internal.h"';
  const result = iosSessionHarnessClosure(input);
  assert.ok(result.source.includes("+ (id)withReleaseLaunchGate:"));
  assert.ok(result.source.includes("@implementation FoundationBootLedger"));
  assert.ok(result.source.includes("@implementation FoundationSession {"));
  assert.ok(result.source.includes("FoundationSessionDebugCheckCallerRealm"));
  assert.ok(
    result.sources.some((file) =>
      file.endsWith("FoundationSessionReleaseV3.mm"),
    ),
  );
  assert.ok(result.sources.every((file) => fs.statSync(file).isFile()));
  const again = iosSessionHarnessClosure(result.source);
  assert.equal(
    (again.source.match(/@implementation FoundationSession \{/g) ?? []).length,
    1,
  );
});

test("real ModuleStorage harness is opt-in and requires isolated directory lookup", () => {
  assert.equal(iosHostModuleStorageFixture("// persistence only"), null);
  assert.throws(
    () =>
      iosHostModuleStorageFixture(
        "#define FOUNDATION_TEST_REAL_MODULE_STORAGE 1",
      ),
    /per-case TestSearch isolation/,
  );
  const fixture = iosHostModuleStorageFixture(
    '#define FOUNDATION_TEST_REAL_MODULE_STORAGE 1\n#define NSSearchPathForDirectoriesInDomains TestSearch\ngetenv("METADATA_ROOT")',
  );
  const host = fs.readFileSync(
    new URL(
      "../../../apps/mobile/ios/Boilerplate/FoundationSessionHostAdapter.mm",
      import.meta.url,
    ),
    "utf8",
  );
  const adapter = host.slice(
    host.indexOf("@interface FoundationExistingSessionModuleStorage"),
    host.indexOf("@implementation FoundationSessionHostAdapter"),
  );
  assert.ok(fixture.includes(adapter));
  assert.ok(fixture.includes("FoundationDebugIdentityRegistry.h"));
  assert.ok(fixture.includes("[FoundationExistingSessionModuleStorage new]"));
  assert.equal(fixture.includes("UnexercisedModuleStoragePort"), false);
});
