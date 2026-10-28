import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { root } from "./catalog.mjs";
import {
  validateManifest,
  parseArguments,
  probeRequirement,
  runNativeSuites,
} from "./run-native-suites.mjs";

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "native-runner-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(base, "suite.test.mjs"),
    "process.env.FOUNDATION_TEST_GATE;\n",
  );
  const manifest = {
    schemaVersion: 1,
    suites: [
      {
        file: "suite.test.mjs",
        kind: "native-host",
        clearEnvironment: ["OLD_OUTPUT"],
        runs: [
          {
            platforms: ["ios"],
            environment: { FOUNDATION_TEST_GATE: "1" },
            requirements: ["xcode"],
          },
        ],
      },
    ],
  };
  return { base, manifest, report: "result.json", log: () => {} };
}
const available = () => ({ available: true, detail: "injected Xcode" });
const tap = (pass, skipped = 0, fail = 0) => ({
  status: fail ? 1 : 0,
  stdout: `# tests ${pass + skipped + fail}\n# pass ${pass}\n# fail ${fail}\n# skipped ${skipped}\n`,
});

test("native manifest: 63 files and every declared gate exists in source", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  assert.equal(manifest.suites.length, 63);
  assert.equal(
    manifest.suites.reduce((n, s) => n + s.runs.length, 0),
    68,
  );
  assert.equal(manifest.suites.filter((s) => s.kind === "host").length, 2);
});
for (const [label, change] of [
  ["missing file", (m) => (m.suites[0].file = "missing.test.mjs")],
  ["empty gate", (m) => (m.suites[0].runs[0].environment = {})],
  [
    "unread gate",
    (m) => (m.suites[0].runs[0].environment = { MISSING_GATE: "1" }),
  ],
  ["invalid platform", (m) => (m.suites[0].runs[0].platforms = ["macos"])],
  ["path traversal", (m) => (m.suites[0].file = "../suite.test.mjs")],
  [
    "unknown prerequisite",
    (m) => (m.suites[0].runs[0].requirements = ["magic"]),
  ],
])
  test("native manifest rejects " + label, (t) => {
    const f = fixture(t);
    change(f.manifest);
    assert.throws(() => validateManifest(f.manifest, f.base));
  });

test("native runner maps missing prerequisites to not-run without invoking tests", async (t) => {
  const f = fixture(t),
    logs = [];
  const result = await runNativeSuites({
    ...f,
    probe: () => ({ available: false, detail: "SDK absent" }),
    spawn: () => assert.fail("must not spawn"),
    log: (l) => logs.push(l),
  });
  assert.equal(result.summary["not-run"], 1);
  assert.equal(result.summary.pass, 0);
  assert.equal(result.exitCode, 0);
  assert.match(logs.join("\n"), /ATTENTION.*NOT verified/);
  assert.equal(result.results[0].prerequisites[0].detail, "SDK absent");
});
test("native runner pass, fail and all-skipped remain distinct", async (t) => {
  const f = fixture(t);
  for (const [name, output, expectedExit] of [
    ["pass", tap(2, 1), 0],
    ["fail", tap(1, 0, 1), 1],
    ["all-skipped", tap(0, 3), 0],
  ]) {
    const result = await runNativeSuites({
      ...f,
      report: name + ".json",
      probe: available,
      spawn: () => output,
    });
    assert.equal(result.summary[name], 1);
    assert.equal(result.exitCode, expectedExit);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(f.base, name + ".json"))).summary[
        name
      ],
      1,
    );
  }
});
test("native runner process errors and missing TAP summaries fail", async (t) => {
  const f = fixture(t);
  for (const [i, output] of [
    { ...tap(1), error: { code: "ETIMEDOUT" } },
    { status: 0, stdout: "no TAP" },
    { ...tap(1), status: 7 },
  ].entries()) {
    const result = await runNativeSuites({
      ...f,
      report: i + ".json",
      probe: available,
      spawn: () => output,
    });
    assert.equal(result.summary.fail, 1);
    assert.equal(result.exitCode, 1);
  }
});
test("native runner report is exclusive and existing evidence is unchanged", async (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.base, f.report), "original");
  await assert.rejects(
    runNativeSuites({
      ...f,
      probe: () => assert.fail("probe after collision"),
      spawn: () => assert.fail("spawn after collision"),
    }),
    { code: "EEXIST" },
  );
  assert.equal(
    fs.readFileSync(path.join(f.base, f.report), "utf8"),
    "original",
  );
});
test("native runner list only probes, platform filtering and host deduplication", async (t) => {
  const f = fixture(t);
  f.manifest.suites[0].kind = "host";
  f.manifest.suites[0].runs[0].platforms = ["android", "ios", "harmony"];
  const result = await runNativeSuites({
    ...f,
    platform: "harmony",
    list: true,
    probe: available,
    spawn: () => assert.fail("list cannot spawn"),
  });
  assert.equal(result.summary.files, 1);
  assert.equal(result.summary.runs, 1);
  assert.equal(result.summary.ready, 1);
  assert.equal(result.summary.pass, 0);
});
test("native runner sanitizes gates and output overrides and passes platform selector", async (t) => {
  const f = fixture(t);
  f.manifest.suites[0].runs[0].testNamePattern = "ios only";
  await runNativeSuites({
    ...f,
    env: {
      OLD_OUTPUT: "existing-artifact",
      FOUNDATION_TEST_GATE: "wrong",
      PATH: "/bin",
    },
    probe: () => ({ ...available(), environment: { TOOL_HOME: "/tool" } }),
    spawn: (program, args, options) => {
      assert.equal(program, process.execPath);
      assert.ok(args.includes("--test-name-pattern=ios only"));
      assert.equal(options.env.OLD_OUTPUT, undefined);
      assert.equal(options.env.FOUNDATION_TEST_GATE, "1");
      assert.equal(options.env.TOOL_HOME, "/tool");
      assert.equal(options.cwd, f.base);
      return tap(1);
    },
  });
});
test("native CLI validates platform and duplicate or missing flags", () => {
  assert.deepEqual(
    parseArguments(["--platform", "ios", "--list", "--report", "report.json"]),
    { platform: "ios", list: true, report: "report.json" },
  );
  for (const args of [
    ["--platform", "bad"],
    ["--report"],
    ["--list", "--list"],
    ["--unknown"],
  ])
    assert.throws(() => parseArguments(args));
});
test("native probes missing dependencies without installing or starting devices", () => {
  const calls = [];
  const result = probeRequirement("jdk", {
    env: { FOUNDATION_NATIVE_TEST_JDK: "/missing" },
    spawn: (program, args) => {
      calls.push([program, args]);
      return { status: 1 };
    },
  });
  assert.equal(result.available, false);
  assert.deepEqual(calls, [["/missing/bin/java", ["-version"]]]);
  const jreCalls = [];
  const jre = probeRequirement("jdk", {
    env: { FOUNDATION_NATIVE_TEST_JDK: "/jre" },
    spawn: (program, args) => {
      jreCalls.push([program, args]);
      return program.endsWith("/java")
        ? { status: 0, stderr: 'openjdk version "17.0.20.1"' }
        : { status: null, error: { code: "ENOENT" } };
    },
  });
  assert.equal(jre.available, false);
  assert.deepEqual(jreCalls, [
    ["/jre/bin/java", ["-version"]],
    ["/jre/bin/javac", ["-version"]],
  ]);
  assert.match(jre.detail, /java.*17\.0\.20\.1.*javac: unavailable/);
  assert.equal(probeRequirement("isolated-response-cache").available, false);
});
