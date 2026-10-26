import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  bootDeliveryEnabled,
  captureBootFixtures,
  rewriteBootFixture,
  stageBootFixtures,
  verifyBootFixturesUnchanged,
  bootDeclarationFixture,
} from "./boot-fixtures.mjs";

test("Boot activates only with both new packages and preserves old graph support", () => {
  assert.equal(
    bootDeliveryEnabled([{ name: "@foundation/native-boot" }]),
    false,
  );
  assert.equal(
    bootDeliveryEnabled([
      { name: "@foundation/boot" },
      { name: "@foundation/release-contracts" },
    ]),
    true,
  );
  for (const name of ["@foundation/boot", "@foundation/release-contracts"])
    assert.throws(() => bootDeliveryEnabled([{ name }]), /both public/);
});
test("Boot fixture rewrites parser-selected imports only", () => {
  const original =
    'import {createNativeBoot} from "./src/index.ts";\nconst unchanged="./src/index.ts";';
  const result = rewriteBootFixture(original, "boot");
  assert.equal(
    result.source,
    'import {createNativeBoot} from "@foundation/boot";\nconst unchanged="./src/index.ts";',
  );
  assert.equal(result.edits.length, 1);
  assert.match(result.unchangedOutsideImportsSHA256, /^[a-f0-9]{64}$/);
  const source =
    'import {ReleaseError} from "@foundation/release-contracts";\nassert.ok(true);';
  assert.equal(rewriteBootFixture(source, "contracts").source, source);
});
test("Boot fixtures reject source fallback, arbitrary dependencies and computed imports", () => {
  for (const bad of [
    'import "../private.ts";',
    'import "@foundation/boot/src/index.ts";',
    "import(name);",
    'import "react-native";',
  ])
    assert.throws(() =>
      rewriteBootFixture('import "./src/index.ts";' + bad, "boot"),
    );
  assert.throws(
    () => rewriteBootFixture('import "node:test";', "boot"),
    /no original/,
  );
  assert.throws(() => rewriteBootFixture("", "unknown"), /Unknown/);
});
test("actual Boot fixtures capture original UTF8 and stage every assertion against public entries", () => {
  const fixtures = captureBootFixtures();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "boot-fixtures-"));
  try {
    assert.equal(fixtures.length, 2);
    const staged = stageBootFixtures(work, fixtures);
    assert.equal(staged.regressionFiles.length, 2);
    for (const fixture of fixtures) {
      const result = rewriteBootFixture(fixture.source, fixture.family);
      assert.equal(
        fs.readFileSync(path.join(work, fixture.destination), "utf8"),
        result.source,
      );
      assert.equal(
        staged.transformations[fixture.sourcePath].originalUTF8,
        fixture.source,
      );
      assert.equal(
        staged.transformations[fixture.sourcePath].originalSHA256,
        fixture.sha256,
      );
    }
    assert.equal(verifyBootFixturesUnchanged(fixtures), true);
    assert.throws(
      () =>
        stageBootFixtures(work, [
          { ...fixtures[0], source: fixtures[0].source + " " },
        ]),
      /integrity/,
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
test("postflight refuses modified or deleted authored fixtures", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "boot-postflight-"));
  try {
    for (const fixture of captureBootFixtures()) {
      const file = path.join(work, fixture.sourcePath);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, fixture.source);
    }
    const fixtures = captureBootFixtures(work);
    assert.equal(verifyBootFixturesUnchanged(fixtures, work), true);
    const first = path.join(work, fixtures[0].sourcePath);
    fs.appendFileSync(first, " ");
    assert.throws(
      () => verifyBootFixturesUnchanged(fixtures, work),
      /source changed/,
    );
    fs.rmSync(first);
    assert.throws(() => verifyBootFixturesUnchanged(fixtures, work), /ENOENT/);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
test("installed declarations exercise all factory entries and the full native binding", () => {
  for (const name of [
    "getState",
    "markHostReady",
    "beginRelease",
    "markRelease",
    "beginReleaseScoped",
    "cancelRelease",
    "getPolicyCancellation",
    "ackPolicyCancellation",
    "prepareReleaseHealth",
    "getReleaseHealth",
    "ackReleaseHealth",
  ])
    assert.ok(bootDeclarationFixture.includes("binding." + name));
  assert.match(bootDeclarationFixture, /@ts-expect-error/);
  assert.doesNotMatch(bootDeclarationFixture, /src\/|release-runtime/);
});
