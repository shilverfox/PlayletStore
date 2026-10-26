import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { checkSourceEquivalence, root, android } from "./candidate-sources.mjs";
import { adaptHarness, harnesses } from "./run-native-harnesses.mjs";
test("eight candidate implementations retain exact bodies, only Android package changes", () =>
  assert.equal(checkSourceEquivalence().length, 8));
test("a native helper behavior/constant change is rejected", () => {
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
});
for (const file of harnesses)
  test(
    "original harness assertions remain while candidate lookup edges are explicit: " +
      file,
    () => {
      const source = fs.readFileSync(
        path.join(root, "packages/foundation-native-debug", file),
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
