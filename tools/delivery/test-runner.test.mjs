import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testFiles } from "./run-tests.mjs";

test("regression registry rejects disappeared suites and escaped inputs, and deduplicates overlapping globs", (t) => {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-test-registry-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(base, "one.test.mjs"), "// fixture");
  const registry = (patterns) => ({ schemaVersion: 1, patterns });
  assert.deepEqual(testFiles(base, registry(["*.test.mjs", "one.test.mjs"])), [
    "one.test.mjs",
  ]);
  assert.throws(
    () => testFiles(base, registry(["missing/*.test.mjs"])),
    /matched no files/,
  );
  assert.throws(
    () => testFiles(base, registry(["../*.test.mjs"])),
    /inside the repository/,
  );
  fs.symlinkSync(
    path.join(base, "one.test.mjs"),
    path.join(base, "link.test.mjs"),
  );
  assert.throws(
    () => testFiles(base, registry(["link.test.mjs"])),
    /regular repository file/,
  );
});

test("local and CI registry includes new runtime, native Session and six public SDK suites", () => {
  const actual = testFiles();
  for (const required of [
    "packages/foundation-core/core.test.ts",
    "packages/foundation-sdk/sdk.test.ts",
    "packages/foundation-network/network.test.ts",
    "packages/foundation-release-runtime/runtime.test.ts",
    "packages/foundation-module-runtime/repair.test.ts",
    "packages/foundation-debug/debug-controller.test.ts",
    "packages/foundation-native-debug/debug.test.ts",
    "packages/foundation-module-policy/gate.test.ts",
    "packages/foundation-observability/observability.test.ts",
    "packages/foundation-routing/deep-link-inbox.test.ts",
    "packages/foundation-ui/resources.test.mjs",
  ])
    assert.ok(actual.includes(required), "missing regression: " + required);
  assert.ok(
    actual.some(
      (file) =>
        file.startsWith("packages/foundation-native-session/tests/") &&
        file.endsWith(".test.mjs"),
    ),
  );
});
