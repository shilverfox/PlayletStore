import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  checkSourceEquivalence,
  checkCandidateOwnership,
  root,
  android,
} from "./candidate-sources.mjs";
import { adaptHarness, harnesses } from "./run-native-harnesses.mjs";
const nativeEnabled = process.env.FOUNDATION_NATIVE_PRESERVATION_TESTS === "1";
test("candidate ownership and six immutable body hashes stay portable; evolved declarations are not reported passed", () => {
  const rows = checkCandidateOwnership();
  assert.equal(rows.length, 8);
  assert.equal(rows.filter((r) => r.completeBodyEqual).length, 6);
  assert.ok(
    rows
      .filter((r) => !r.completeBodyEqual)
      .every((r) => r.nativeDeclarationsValidated === false),
  );
});
test(
  "eight candidate owners retain original captures; six complete bodies and two declared payload preservation boundaries",
  { skip: !nativeEnabled },
  () => {
    const rows = checkSourceEquivalence();
    assert.equal(rows.length, 8);
    assert.equal(rows.filter((r) => r.completeBodyEqual).length, 6);
    for (const row of rows.filter((r) => !r.completeBodyEqual)) {
      assert.match(row.evolution.currentSourceSHA256, /^[a-f0-9]{64}$/);
      assert.match(row.evolution.behaviorStatus, /^not executed/);
      assert.ok(row.preservedDeclarations.length >= 24);
    }
  },
);
test(
  "a native helper behavior/constant change is rejected",
  { skip: !nativeEnabled },
  () => {
    const file = android + "/FoundationSessionCandidateKeyPossessionV1.kt";
    assert.throws(
      () =>
        checkSourceEquivalence((p) => {
          const bytes = fs.readFileSync(path.join(root, p));
          return p === file
            ? Buffer.from(bytes.toString().replace("906", "907"))
            : bytes;
        }),
      /Source differs beyond allowed package edge/,
    );
  },
);
for (const file of harnesses)
  test(
    "original harness assertions remain while candidate lookup edges are explicit: " +
      file,
    () => {
      const source = fs.readFileSync(
        path.join(root, "tests/native/mobile-host", file),
        "utf8",
      );
      const result = adaptHarness(source, "/tmp/candidate-record-child.mjs");
      assert.ok(
        result.edits.some((edit) => edit.before.startsWith("const ROOT")),
      );
      assert.ok(
        result.edits.some((edit) =>
          edit.after.includes("candidate-record-child.mjs"),
        ),
      );
      assert.equal(
        (result.source.match(/assert\./g) ?? []).length,
        (source.match(/assert\./g) ?? []).length,
      );
      assert.ok(
        !result.source.includes("String.raw`package com.boilerplate\n"),
      );
      assert.ok(!result.source.includes("com.boilerplate.PayloadRunnerKt"));
    },
  );
