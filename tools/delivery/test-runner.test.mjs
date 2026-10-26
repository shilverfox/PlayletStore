import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testFiles, runTests, pythonReportPath } from "./run-tests.mjs";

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

function mixedFixture(t, nodeExit = 0, pythonExit = 0) {
  const base = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-mixed-tests-"),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(base, "sample.test.mjs"),
    `process.exit(${nodeExit});`,
  );
  fs.writeFileSync(
    path.join(base, "sample_test.py"),
    `import sys\nprint("python <output> & evidence")\nsys.exit(${pythonExit})\n`,
  );
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  // CI can override its outer report; fixtures must not overwrite that report.
  delete env.FOUNDATION_TEST_JUNIT;
  const messages = [];
  return {
    base,
    env,
    messages,
    log: (message) => messages.push(message),
    nodeStdio: "pipe",
    registry: {
      schemaVersion: 1,
      patterns: ["*.test.mjs"],
      pythonPatterns: ["*_test.py"],
    },
  };
}

test("Python registry validates schema, rejects empty matches and retains Node-only compatibility", (t) => {
  const { base, registry } = mixedFixture(t);
  assert.deepEqual(testFiles(base, registry, "pythonPatterns"), [
    "sample_test.py",
  ]);
  assert.throws(
    () => testFiles(base, { ...registry, pythonPatterns: [] }),
    /Invalid SDK/,
  );
  assert.throws(
    () => testFiles(base, { ...registry, pythonPatterns: "*.py" }),
    /Invalid SDK/,
  );
  assert.throws(
    () =>
      runTests([], {
        base,
        registry: { ...registry, pythonPatterns: ["missing.py"] },
      }),
    /matched no files/,
  );
  assert.deepEqual(
    testFiles(
      base,
      { schemaVersion: 1, patterns: registry.patterns },
      "pythonPatterns",
    ),
    [],
  );
  assert.throws(
    () =>
      testFiles(
        base,
        { ...registry, pythonPatterns: ["../*.py"] },
        "pythonPatterns",
      ),
    /inside the repository/,
  );
});

for (const [nodeExit, pythonExit] of [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
]) {
  test(`both test segments determine final exit: Node=${nodeExit}, Python=${pythonExit}`, (t) => {
    const fixture = mixedFixture(t, nodeExit, pythonExit);
    const report = path.join(fixture.base, "reports", "tests.xml");
    assert.equal(
      runTests(["--junit", report], fixture),
      nodeExit || pythonExit ? 1 : 0,
    );
    assert.ok(fs.statSync(report).size > 0);
    assert.ok(
      fixture.messages.includes(
        `Python files 1 / pass ${pythonExit ? 0 : 1} / fail ${pythonExit ? 1 : 0}`,
      ),
    );
    assert.ok(
      fixture.messages.some((message) =>
        message.includes("python <output> & evidence"),
      ),
    );
    const python = fs.readFileSync(pythonReportPath(report), "utf8");
    assert.match(python, /tests="1"/);
    assert.ok(python.includes(`failures="${pythonExit ? 1 : 0}"`));
    assert.match(python, /python &lt;output&gt; &amp; evidence/);
  });
}

test("Python interpreter override failures propagate and are captured in JUnit", (t) => {
  const fixture = mixedFixture(t);
  const report = path.join(fixture.base, "junit.xml");
  assert.equal(
    runTests(["--junit", report], {
      ...fixture,
      env: {
        ...fixture.env,
        FOUNDATION_TEST_PYTHON: path.join(fixture.base, "missing-python"),
      },
    }),
    1,
  );
  assert.match(fs.readFileSync(pythonReportPath(report), "utf8"), /ENOENT/);
});

test("Python continues after a failed file and reports file counts independently", (t) => {
  const fixture = mixedFixture(t, 0, 1);
  fs.writeFileSync(
    path.join(fixture.base, "second_test.py"),
    'print("second ran")\n',
  );
  const report = path.join(fixture.base, "junit.xml");
  assert.equal(runTests(["--junit", report], fixture), 1);
  const python = fs.readFileSync(pythonReportPath(report), "utf8");
  assert.match(python, /tests="2" failures="1"/);
  assert.match(python, /second ran/);
  assert.ok(fixture.messages.includes("Python files 2 / pass 1 / fail 1"));
  assert.ok(fixture.messages.some((message) => message.includes("second ran")));
});
