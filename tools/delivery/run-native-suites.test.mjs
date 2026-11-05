import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { root } from "./catalog.mjs";
import { testFiles } from "./run-tests.mjs";
import {
  validateManifest,
  parseArguments,
  probeRequirement,
  runNativeSuites,
  kotlinCoordinates,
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

test("native manifest retains original suites and every declared gate exists in source", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  // Original suites plus explicit component/policy/copy/progress/parser/HTTP and Lite regressions.
  assert.equal(manifest.suites.length, 86);
  assert.equal(
    manifest.suites.reduce((n, s) => n + s.runs.length, 0),
    91,
  );
  assert.equal(manifest.suites.filter((s) => s.kind === "host").length, 2);
});
test("Android debug execute regression remains an explicit component-port opt-in", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  const suite = manifest.suites.find(
    (s) =>
      s.file ===
      "packages/foundation-native-session/tests/android-debug-execute.test.mjs",
  );
  assert.ok(suite);
  assert.equal(suite.kind, "native-host");
  assert.deepEqual(suite.runs, [
    {
      platforms: ["android"],
      environment: { FOUNDATION_NATIVE_BUSINESS_V3_TESTS: "1" },
      requirements: ["fixed-jdk", "fixed-kotlin", "json-jar"],
    },
  ]);
  assert.match(suite.notes, /explicit host component ports/);
  assert.match(suite.notes, /No downloads, encrypted-WAL, Boot\/key authority/);
});
test("iOS progress behavior remains an explicit native opt-in", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  const suite = manifest.suites.find(
    (entry) =>
      entry.file ===
      "packages/foundation-native-http/tests/ios-progress.test.mjs",
  );
  assert.equal(suite?.kind, "native-host");
  assert.deepEqual(suite.runs, [
    {
      platforms: ["ios"],
      environment: { FOUNDATION_HTTP_IOS_PROGRESS_TESTS: "1" },
      requirements: ["xcode"],
    },
  ]);
});
test("native copy probe registry builds only and never inherits a device selection", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  const file =
    "packages/foundation-native-files/tests/android-copy-build.test.mjs";
  const suite = manifest.suites.find((entry) => entry.file === file);
  assert.equal(suite?.kind, "native-host");
  assert.deepEqual(suite.runs, [
    {
      platforms: ["android"],
      environment: { FOUNDATION_NATIVE_FILES_COPY_BUILD_TESTS: "1" },
      requirements: ["jdk", "android-sdk"],
    },
  ]);
  assert.deepEqual(suite.clearEnvironment, [
    "ANDROID_SERIAL",
    "FOUNDATION_FILES_COPY_DEVICE_SERIAL",
  ]);
});
test("actual installed-policy fixture suites have explicit native gates and remain in default discovery", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  const defaults = testFiles();
  for (const [file, platform, requirements] of [
    [
      "packages/foundation-native-session/tests/android-installed-module-policy.test.mjs",
      "android",
      ["fixed-jdk", "fixed-kotlin", "android-36", "json-jar"],
    ],
    [
      "packages/foundation-native-session/tests/installed-module-policy-fixture-ios.test.mjs",
      "ios",
      ["xcode"],
    ],
  ]) {
    const suite = manifest.suites.find((entry) => entry.file === file);
    assert.equal(suite?.kind, "native-host");
    assert.deepEqual(suite.runs, [
      {
        platforms: [platform],
        environment: { FOUNDATION_NATIVE_INSTALLED_POLICY_TESTS: "1" },
        requirements,
      },
    ]);
    assert.ok(defaults.includes(file), file);
  }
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
});

function derivedFixture(t) {
  const f = fixture(t);
  const run = f.manifest.suites[0].runs[0];
  run.platforms = ["android"];
  run.requirements = [
    "deps:FOUNDATION_TEST_DEPS",
    "types:FOUNDATION_TEST_TYPES",
  ];
  run.derivedInputs = {
    FOUNDATION_TEST_DEPS: "kotlin-deps",
    FOUNDATION_TEST_TYPES: "android-types",
  };
  run.workDirectories = ["FOUNDATION_TEST_WORK"];
  f.manifest.suites[0].clearEnvironment.push(
    "FOUNDATION_TEST_WORK",
    "FOUNDATION_TEST_DEPS",
  );
  fs.appendFileSync(
    path.join(f.base, "suite.test.mjs"),
    "process.env.FOUNDATION_TEST_DEPS;process.env.FOUNDATION_TEST_TYPES;process.env.FOUNDATION_TEST_WORK;\n",
  );
  const cache = path.join(f.base, "read-only-cache"),
    sdk = path.join(f.base, "read-only-sdk");
  const files = new Map(
    kotlinCoordinates.map((c) => {
      const [, artifact, version] = c.split("/");
      return [
        path.join(cache, c, "hash", artifact + "-" + version + ".jar"),
        Buffer.from("fixture " + c),
      ];
    }),
  );
  files.set(
    path.join(sdk, "platforms/android-36/android.jar"),
    Buffer.from("fixture Android types"),
  );
  const fileSystem = {
    ...fs,
    globSync: (pattern, { cwd }) =>
      [...files.keys()]
        .filter((file) =>
          file.startsWith(path.join(cwd, pattern.split("/*/")[0]) + path.sep),
        )
        .map((file) => path.relative(cwd, file)),
    readFileSync: (file, ...args) =>
      files.has(file) ? files.get(file) : fs.readFileSync(file, ...args),
  };
  const probe = (name) => {
    assert.equal(name, "jdk");
    return {
      available: true,
      detail: "injected Java 17",
      environment: { FOUNDATION_NATIVE_TEST_JAVA: "/fake-jdk/bin/java" },
    };
  };
  return {
    ...f,
    env: { FOUNDATION_KOTLIN_MAVEN_CACHE: cache, ANDROID_HOME: sdk },
    fileSystem,
    probe,
    files,
  };
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
test("native derived inputs hash the complete compiler/runtime closure and SDK types before spawning", async (t) => {
  const f = derivedFixture(t);
  const result = await runNativeSuites({
    ...f,
    spawn: (program, args, { env }) => {
      const deps = JSON.parse(fs.readFileSync(env.FOUNDATION_TEST_DEPS));
      assert.deepEqual(Object.keys(deps), [
        "java",
        "jars",
        "stdlib",
        "annotations",
        "json",
      ]);
      assert.equal(deps.java, "/fake-jdk/bin/java");
      assert.equal(deps.jars.length, 8);
      for (const jar of deps.jars)
        assert.equal(jar.sha256, digest(f.files.get(jar.path)));
      assert.equal(deps.stdlib, deps.jars[1].path);
      assert.equal(deps.annotations, deps.jars[6].path);
      assert.equal(deps.json, deps.jars[7].path);
      const types = JSON.parse(fs.readFileSync(env.FOUNDATION_TEST_TYPES));
      assert.equal(types.sha256, digest(f.files.get(types.path)));
      for (const key of [
        "FOUNDATION_TEST_DEPS",
        "FOUNDATION_TEST_TYPES",
        "FOUNDATION_TEST_WORK",
      ])
        assert.equal(path.dirname(env[key]), f.base);
      assert.equal(fs.statSync(env.FOUNDATION_TEST_WORK).mode & 0o777, 0o700);
      assert.deepEqual(fs.readdirSync(env.FOUNDATION_TEST_WORK), []);
      return tap(1);
    },
  });
  assert.equal(result.summary.pass, 1);
  assert.equal(Object.keys(result.results[0].derivedInputs).length, 2);
});
test("native derived inputs missing one compiler jar remain not-run and create no inputs or work", async (t) => {
  const f = derivedFixture(t);
  const missing = [...f.files.keys()].find((p) => p.includes("kotlin-reflect"));
  f.files.delete(missing);
  const result = await runNativeSuites({
    ...f,
    spawn: () => assert.fail("missing jar cannot execute"),
  });
  assert.equal(result.summary["not-run"], 1);
  assert.match(
    result.results[0].prerequisites[0].detail,
    /Missing jar:.*kotlin-reflect/,
  );
  assert.deepEqual(fs.readdirSync(f.base).sort(), [
    "result.json",
    "suite.test.mjs",
  ]);
});
test("native explicit deps, types and fresh work directory override derivation and output sanitization", async (t) => {
  const f = derivedFixture(t);
  const supplied = {
    FOUNDATION_TEST_DEPS: "/caller/deps.json",
    FOUNDATION_TEST_TYPES: "/caller/types.json",
    FOUNDATION_TEST_WORK: path.join(f.base, "caller-work"),
  };
  const calls = [];
  const result = await runNativeSuites({
    ...f,
    env: { ...f.env, ...supplied },
    probe: (name) => {
      calls.push(name);
      return { available: true, detail: "injected supplied manifest" };
    },
    fileSystem: {
      ...f.fileSystem,
      globSync: () => assert.fail("explicit manifests cannot derive"),
    },
    spawn: (program, args, { env }) => {
      for (const [key, value] of Object.entries(supplied))
        assert.equal(env[key], value);
      assert.ok(fs.statSync(env.FOUNDATION_TEST_WORK).isDirectory());
      return tap(1);
    },
  });
  assert.equal(result.summary.pass, 1);
  assert.deepEqual(calls, [
    "deps:FOUNDATION_TEST_DEPS",
    "types:FOUNDATION_TEST_TYPES",
  ]);
  assert.deepEqual(fs.readdirSync(f.base).sort(), [
    "caller-work",
    "result.json",
    "suite.test.mjs",
  ]);
});
test("native derived JSON collision never overwrites existing evidence or starts a suite", async (t) => {
  const f = derivedFixture(t),
    existing = path.join(f.base, "001-FOUNDATION_TEST_TYPES.json");
  fs.writeFileSync(existing, "original evidence");
  await assert.rejects(
    runNativeSuites({
      ...f,
      spawn: () => assert.fail("collision cannot execute"),
    }),
    /already exists/,
  );
  assert.equal(fs.readFileSync(existing, "utf8"), "original evidence");
  assert.equal(
    fs.existsSync(path.join(f.base, "001-FOUNDATION_TEST_DEPS.json")),
    false,
  );
  assert.equal(
    fs.existsSync(path.join(f.base, "001-FOUNDATION_TEST_WORK")),
    false,
  );
});
test("native explicit existing work directory is rejected without generated inputs", async (t) => {
  const f = derivedFixture(t),
    existing = path.join(f.base, "caller-work");
  fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, "keep.log"), "keep");
  await assert.rejects(
    runNativeSuites({
      ...f,
      env: { ...f.env, FOUNDATION_TEST_WORK: existing },
      spawn: () => assert.fail("existing work cannot execute"),
    }),
    /already exists/,
  );
  assert.equal(
    fs.readFileSync(path.join(existing, "keep.log"), "utf8"),
    "keep",
  );
  assert.equal(
    fs.existsSync(path.join(f.base, "001-FOUNDATION_TEST_DEPS.json")),
    false,
  );
});
test("native manifest rejects unknown derived input types", (t) => {
  const f = derivedFixture(t);
  f.manifest.suites[0].runs[0].derivedInputs.FOUNDATION_TEST_DEPS =
    "download-jars";
  assert.throws(
    () => validateManifest(f.manifest, f.base, f.fileSystem),
    /Invalid derived input/,
  );
});
test("native derived list probes inputs without creating JSON or work directories", async (t) => {
  const f = derivedFixture(t);
  const result = await runNativeSuites({
    ...f,
    list: true,
    spawn: () => assert.fail("list cannot execute"),
  });
  assert.equal(result.summary.ready, 1);
  assert.deepEqual(fs.readdirSync(f.base).sort(), [
    "result.json",
    "suite.test.mjs",
  ]);
});

test("native diagnostics entry points are registered with platform gates and real inputs", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(
        path.join(root, "tools/delivery/native-suites.json"),
        "utf8",
      ),
    ),
  );
  const ios = manifest.suites.find((s) =>
    s.file.endsWith("ios/tests/diagnostics-contracts.test.mjs"),
  );
  const android = manifest.suites.find((s) =>
    s.file.endsWith("android/tests/diagnostics.test.mjs"),
  );
  assert.deepEqual(ios.runs[0].environment, {
    FOUNDATION_IOS_DIAGNOSTICS_TESTS: "1",
  });
  assert.deepEqual(ios.runs[0].requirements, ["xcode"]);
  assert.deepEqual(android.runs[0].environment, {
    FOUNDATION_ANDROID_DIAGNOSTICS_TESTS: "1",
  });
  for (const input of [
    "jdk",
    "fixed-kotlin",
    "android-sdk",
    "android-36",
    "json-jar",
    "android-diagnostics-inputs",
  ])
    assert.ok(android.runs[0].requirements.includes(input));
  const registered = testFiles(root);
  for (const file of [
    ios.file,
    android.file,
    "packages/foundation-native-observability/harmony/src/test/diagnostics.test.mjs",
  ])
    assert.ok(registered.includes(file));
});

test("diagnostics prerequisites reject missing or wrong protobuf and absent RN classes without compiling", (t) => {
  const f = fixture(t),
    cache = path.join(f.base, ".gradle/caches/modules-2/files-2.1");
  fs.mkdirSync(cache, { recursive: true });
  const calls = [];
  const options = {
    homeDirectory: f.base,
    env: {},
    spawn: (program, args) => {
      calls.push([program, args]);
      return { status: 0, stdout: "  123 classes.jar\n" };
    },
  };
  const missing = probeRequirement("android-diagnostics-inputs", options);
  assert.equal(missing.available, false);
  assert.match(missing.detail, /protobuf.*missing or digest mismatch/);
  assert.match(missing.detail, /AAR\/classes.jar unavailable/);
  assert.equal(calls.length, 0);
  const json = path.join(cache, "org.json/json/20180813/hash/json.jar");
  const aar = path.join(
    cache,
    "com.facebook.react/react-android/0.84.0/hash/react.aar",
  );
  for (const p of [json, aar]) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "fixture");
  }
  const protobuf = path.join(f.base, "wrong-protobuf.jar");
  fs.writeFileSync(protobuf, "wrong version");
  const wrong = probeRequirement("android-diagnostics-inputs", {
    ...options,
    env: { FOUNDATION_PROTOBUF_JAR: protobuf },
  });
  assert.equal(wrong.available, false);
  assert.match(wrong.detail, /digest mismatch/);
  assert.deepEqual(calls, [["/usr/bin/unzip", ["-l", aar, "classes.jar"]]]);
});

test("native diagnostics missing real artifacts is not-run, not a product compile failure", async (t) => {
  const f = fixture(t);
  f.manifest.suites[0].runs[0].requirements = ["android-diagnostics-inputs"];
  const result = await runNativeSuites({
    ...f,
    probe: () => ({
      available: false,
      detail: "missing pinned protobuf or RN AAR",
    }),
    spawn: () => assert.fail("missing artifact must not execute native suite"),
  });
  assert.equal(result.summary["not-run"], 1);
  assert.equal(result.summary.fail, 0);
});

test("native diagnostics published whitelist excludes all regression and OS probe files", () => {
  const directory = path.join(root, "packages/foundation-native-observability");
  const manifest = JSON.parse(
    fs.readFileSync(path.join(directory, "package.json"), "utf8"),
  );
  assert.ok(manifest.files.length > 0);
  for (const file of manifest.files) {
    assert.doesNotMatch(file, /(^|\/)(tests?|__tests__)(\/|$)|\.test\./);
    // Explicit files prevent a future test added under ios/android/harmony from
    // silently entering a published package via a directory whitelist.
    assert.equal(fs.statSync(path.join(directory, file)).isFile(), true, file);
  }
  const item = JSON.parse(
    fs.readFileSync(path.join(root, "foundation.packages.json"), "utf8"),
  ).packages.find((p) => p.name === manifest.name);
  assert.ok(item);
  for (const file of item.nativeFiles) {
    assert.ok(manifest.files.includes(file));
    assert.doesNotMatch(file, /(^|\/)(tests?|__tests__)(\/|$)|\.test\./);
  }
});

test("both Android HTTP runners are registered and discovered with the original host-model gate", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(path.join(root, "tools/delivery/native-suites.json")),
    ),
  );
  const discovered = testFiles(root);
  for (const file of [
    "packages/foundation-native-http/tests/android-http.test.mjs",
    "packages/foundation-native-http/tests/android-network-cleanup.test.mjs",
  ]) {
    const suite = manifest.suites.find((entry) => entry.file === file);
    assert.equal(suite?.kind, "native-host");
    assert.deepEqual(suite.runs, [
      {
        platforms: ["android"],
        environment: { FOUNDATION_NATIVE_HTTP_ANDROID_TESTS: "1" },
        requirements: ["jdk", "kotlin", "json-jar", "http-jvm-inputs"],
      },
    ]);
    assert.ok(discovered.includes(file), file);
    assert.match(suite.notes, /host models/);
    assert.match(
      suite.notes,
      /No downloads, Android SDK\/device\/OS authority/,
    );
  }
});

test("HTTP transport prerequisites use the actual overridden cache and require both pinned jars without spawning", (t) => {
  const f = fixture(t);
  const cache = path.join(f.base, "actual-maven-cache");
  const homeDirectory = path.join(f.base, "home");
  const spawn = () =>
    assert.fail("HTTP jar probing must never compile or download");
  const coordinates = [
    "com.squareup.okhttp3/okhttp/4.9.2",
    "com.squareup.okio/okio/2.9.0",
  ];
  const writeJar = (base, coordinate) => {
    const file = path.join(base, coordinate, "hash/input.jar");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "fixture jar, existence probe only");
    return file;
  };
  const defaults = path.join(
    homeDirectory,
    ".gradle/caches/modules-2/files-2.1",
  );
  for (const coordinate of coordinates) writeJar(defaults, coordinate);
  assert.equal(
    probeRequirement("http-jvm-inputs", { homeDirectory, env: {}, spawn })
      .available,
    true,
  );
  const options = {
    homeDirectory,
    env: { FOUNDATION_KOTLIN_MAVEN_CACHE: cache },
    spawn,
  };
  const missing = probeRequirement("http-jvm-inputs", options);
  assert.equal(missing.available, false);
  assert.match(missing.detail, /okhttp\/4\.9\.2/);
  assert.match(missing.detail, /okio\/2\.9\.0/);
  writeJar(cache, "com.squareup.okhttp3/okhttp/4.12.0");
  writeJar(cache, "com.squareup.okio/okio/3.0.0");
  assert.equal(probeRequirement("http-jvm-inputs", options).available, false);
  const okhttp = writeJar(cache, coordinates[0]);
  const onlyHttp = probeRequirement("http-jvm-inputs", options);
  assert.equal(onlyHttp.available, false);
  assert.doesNotMatch(onlyHttp.detail, /missing com\.squareup\.okhttp3/);
  const okio = writeJar(cache, coordinates[1]);
  assert.equal(probeRequirement("http-jvm-inputs", options).available, true);
  fs.unlinkSync(okhttp);
  assert.equal(probeRequirement("http-jvm-inputs", options).available, false);
  fs.unlinkSync(okio);
});

test("missing HTTP transport dependencies report not-run without executing or failing the product", async (t) => {
  const f = fixture(t);
  f.manifest.suites[0].runs[0].requirements = ["http-jvm-inputs"];
  const result = await runNativeSuites({
    ...f,
    probe: () => ({
      available: false,
      detail: "missing OkHttp4.9.2 or Okio2.9.0",
    }),
    spawn: () =>
      assert.fail("missing transport jar must not execute the suite"),
  });
  assert.equal(result.summary["not-run"], 1);
  assert.equal(result.summary.fail, 0);
});

test("native suite exact selection is repeatable, listable and rejects unknown/duplicate names after manifest validation", async (t) => {
  assert.deepEqual(
    parseArguments([
      "--suite",
      "a.test.mjs",
      "--suite",
      "b.test.mjs",
      "--list",
    ]),
    { suites: ["a.test.mjs", "b.test.mjs"], list: true },
  );
  for (const args of [["--suite"], ["--suite", "a", "--suite", "a"]])
    assert.throws(() => parseArguments(args));
  const f = fixture(t);
  fs.writeFileSync(
    path.join(f.base, "other.test.mjs"),
    "process.env.FOUNDATION_OTHER_GATE;",
  );
  f.manifest.suites.push({
    ...f.manifest.suites[0],
    file: "other.test.mjs",
    runs: [
      {
        platforms: ["ios"],
        environment: { FOUNDATION_OTHER_GATE: "1" },
        requirements: ["xcode"],
      },
    ],
  });
  const list = await runNativeSuites({
    ...f,
    suites: ["other.test.mjs"],
    list: true,
    probe: available,
    spawn: () => assert.fail("list must not execute"),
  });
  assert.equal(list.summary.runs, 1);
  assert.equal(list.summary.ready, 1);
  assert.equal(list.results[0].file, "other.test.mjs");
  for (const suites of [
    ["missing.test.mjs"],
    ["suite.test.mjs", "suite.test.mjs"],
    [],
  ])
    await assert.rejects(
      runNativeSuites({ ...f, report: "bad.json", suites }),
      /Unknown or duplicate/,
    );
  assert.equal(fs.existsSync(path.join(f.base, "bad.json")), false);
  // Full manifest validation happens even if the invalid entry is not selected.
  f.manifest.suites[0].runs[0].environment = { MISSING_GATE: "1" };
  await assert.rejects(
    runNativeSuites({ ...f, report: "bad.json", suites: ["other.test.mjs"] }),
    /Gate not read/,
  );
});

test("actual native input and preservation files remain explicitly gated and default-discovered", () => {
  const manifest = validateManifest(
    JSON.parse(
      fs.readFileSync(
        path.join(root, "tools/delivery/native-suites.json"),
        "utf8",
      ),
    ),
  );
  const files = testFiles(root);
  for (const [file, gate, requirement] of [
    [
      "packages/tooling/native-runtime-compatibility.test.mjs",
      "FOUNDATION_MOBILE_RUNTIME_INPUT_TESTS",
      "mobile-runtime-inputs",
    ],
    [
      "packages/tooling/runtime-baseline.test.mjs",
      "FOUNDATION_MOBILE_RUNTIME_INPUT_TESTS",
      "mobile-runtime-inputs",
    ],
    [
      "apps/harmony/tooling/runtime-baseline.test.cjs",
      "FOUNDATION_HARMONY_RUNTIME_INPUT_TESTS",
      "harmony-runtime-inputs",
    ],
    ...[
      "tools/native-format/preservation.test.mjs",
      "packages/foundation-native-boot/tests/mobile-preservation.test.mjs",
      "packages/foundation-native-deeplink/tests/parity.test.mjs",
      "packages/foundation-native-session/tests/mobile-preservation.test.mjs",
      "packages/foundation-native-session/tests/source-equivalence.test.mjs",
    ].map((file) => [
      file,
      "FOUNDATION_NATIVE_PRESERVATION_TESTS",
      "native-preservation-tools",
    ]),
  ]) {
    const entry = manifest.suites.find((s) => s.file === file);
    assert.ok(entry, file);
    assert.deepEqual(entry.runs[0].environment, { [gate]: "1" });
    assert.deepEqual(entry.runs[0].requirements, [requirement]);
    assert.ok(files.includes(file), file);
    if (requirement === "mobile-runtime-inputs")
      assert.match(entry.notes, /Android and iOS inputs together/);
    if (requirement === "native-preservation-tools")
      assert.match(entry.notes, /Missing tools are not-run/);
  }
});

function writeInput(base, relative) {
  const file = path.join(base, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    "intentionally invalid contents: probe verifies presence, actual test verifies schema",
  );
  return file;
}

test("mobile prerequisite probes require both platforms but never swallow schema drift as missing", async (t) => {
  const f = fixture(t),
    opts = {
      base: f.base,
      env: {},
      spawn: () => assert.fail("presence probe cannot compile"),
    };
  assert.equal(
    probeRequirement("mobile-runtime-inputs", opts).available,
    false,
  );
  const paths = [
    "apps/mobile/node_modules/react-native/package.json",
    "apps/mobile/node_modules/react-native/sdks/hermes-engine/version.properties",
    "apps/mobile/android/app/build/generated/source/buildConfig/production/fixture/BuildConfig.java",
    "apps/mobile/android/app/build/generated/autolinking/Fixture.java",
    "apps/mobile/ios/build/generated/ios/Fixture.h",
    "apps/mobile/ios/Pods/Manifest.lock",
    "apps/mobile/ios/Podfile.lock",
  ];
  for (const p of paths.slice(0, 4)) writeInput(f.base, p);
  const androidOnly = probeRequirement("mobile-runtime-inputs", opts);
  assert.equal(androidOnly.available, false);
  assert.match(androidOnly.detail, /Android and iOS inputs together/);
  for (const p of paths.slice(4)) writeInput(f.base, p);
  assert.equal(probeRequirement("mobile-runtime-inputs", opts).available, true);
  f.manifest.suites[0].runs[0].requirements = ["mobile-runtime-inputs"];
  const result = await runNativeSuites({
    ...f,
    probe: (name) => probeRequirement(name, opts),
    spawn: () => tap(0, 0, 1),
  });
  assert.equal(result.summary.fail, 1);
  assert.equal(
    result.summary["not-run"],
    0,
    "invalid contents must reach the real test failure, not be hidden by preflight",
  );
});

test("Harmony prerequisite probes honor SDK environment and require actual HAR/CMake/Metro paths without building", (t) => {
  const f = fixture(t),
    sdk = path.join(f.base, "sdk"),
    opts = {
      base: f.base,
      env: { DEVECO_SDK_HOME: sdk },
      spawn: () => assert.fail("probe cannot build"),
    };
  assert.equal(
    probeRequirement("harmony-runtime-inputs", opts).available,
    false,
  );
  for (const p of [
    "apps/harmony/node_modules/react-native/package.json",
    "apps/harmony/node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
    "apps/harmony/harmony/oh_modules/.ohpm/@rnoh+react-native-openharmony@0.84.4/oh_modules/@rnoh/react-native-openharmony/src/main/cpp/RNOH/CMakeLists.txt",
    "apps/harmony/harmony/entry/.cxx/default/default/debug/arm64-v8a/build.ninja",
    "apps/harmony/.module-build/base.json",
    "apps/harmony/.release-build/base.graph.json",
  ])
    writeInput(f.base, p);
  for (const p of [
    "default/sdk-pkg.json",
    "default/openharmony/native/oh-uni-package.json",
    "default/openharmony/ets/oh-uni-package.json",
    "default/openharmony/toolchains/oh-uni-package.json",
    ...[
      "@ohos.file.fs.d.ts",
      "@ohos.net.http.d.ts",
      "@ohos.security.huks.d.ts",
      "@ohos.security.cryptoFramework.d.ts",
      "@ohos.multimedia.image.d.ts",
      "@ohos.multimedia.camera.d.ts",
      "@ohos.systemDateTime.d.ts",
      "@ohos.window.d.ts",
    ].map((n) => "default/openharmony/ets/api/" + n),
  ])
    writeInput(sdk, p);
  assert.equal(
    probeRequirement("harmony-runtime-inputs", opts).available,
    true,
  );
  fs.rmSync(path.join(f.base, "apps/harmony/.module-build/base.json"));
  assert.equal(
    probeRequirement("harmony-runtime-inputs", opts).available,
    false,
  );
});

test("missing actual native inputs and preservation tools are not-run and never execute a suite", async (t) => {
  for (const requirement of [
    "mobile-runtime-inputs",
    "harmony-runtime-inputs",
    "native-preservation-tools",
  ]) {
    const f = fixture(t);
    f.manifest.suites[0].runs[0].requirements = [requirement];
    const result = await runNativeSuites({
      ...f,
      probe: () => ({
        available: false,
        detail: "missing actual native prerequisites",
      }),
      spawn: () => assert.fail("missing inputs must not execute"),
    });
    assert.equal(result.summary["not-run"], 1);
    assert.equal(result.summary.fail, 0);
  }
  const f = fixture(t),
    calls = [];
  const result = probeRequirement("native-preservation-tools", {
    base: f.base,
    homeDirectory: f.base,
    env: {
      KTFMT_JAR: path.join(f.base, "missing.jar"),
      NATIVE_FORMAT_XCODE_BIN: path.join(f.base, "missing-xcode"),
      FOUNDATION_NATIVE_TEST_JDK: path.join(f.base, "missing-jdk"),
    },
    spawn: (p, args) => {
      calls.push([p, args]);
      return { status: 1, stderr: "missing" };
    },
  });
  assert.equal(result.available, false);
  assert.match(result.detail, /missing\/wrong pinned ktfmt0.64/);
  assert.ok(
    calls.every(
      ([, args]) =>
        args.length === 1 && ["-version", "--version"].includes(args[0]),
    ),
  );
});
