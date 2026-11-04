import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";

const enabled = process.env.FOUNDATION_NATIVE_SESSION_LITE_TESTS === "1";
const root = process.cwd();
const source = path.join(
  root,
  "packages/foundation-native-session/android/src/main/java/org/foundation/session/lite",
);
const jdk =
  process.env.FOUNDATION_NATIVE_TEST_JDK ?? "/opt/homebrew/opt/openjdk@17";
let work,
  cp,
  classes,
  compilerJars,
  serial = 0;
function jar(folder) {
  for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, e.name);
    if (e.isFile() && e.name.endsWith(".jar")) return at;
    if (e.isDirectory()) {
      const found = jar(at);
      if (found) return found;
    }
  }
}
function prepare() {
  if (work) return;
  work = fs.mkdtempSync(path.join(os.tmpdir(), "session-lite-"));
  classes = path.join(work, "classes");
  fs.mkdirSync(classes);
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
  const jars = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((p) => {
    const f = jar(path.join(cache, p));
    assert.ok(f, p);
    return f;
  });
  compilerJars = jars;
  cp = [classes, jars[1], jars.at(-1)].join(path.delimiter);
  const args = [
    "-cp",
    jars.join(path.delimiter),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    cp,
    "-d",
    classes,
    ...fs
      .readdirSync(source)
      .filter((n) => n.endsWith(".kt") && n !== "AndroidLiteKeys.kt")
      .map((n) => path.join(source, n)),
    path.join(root, "tests/native/mobile-host/test-tools/SessionLiteRunner.kt"),
  ];
  const r = spawnSync(path.join(jdk, "bin/java"), args, {
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
}
function directory() {
  prepare();
  const d = path.join(work, "case-" + ++serial);
  fs.mkdirSync(d);
  return d;
}
function command(mode, dir) {
  prepare();
  return [
    path.join(jdk, "bin/java"),
    [
      "-cp",
      cp,
      "org.foundation.session.lite.SessionLiteRunnerKt",
      mode,
      dir ?? "",
    ],
  ];
}
function run(mode, dir) {
  const [bin, args] = command(mode, dir);
  return spawnSync(bin, args, { encoding: "utf8", timeout: 30000 });
}
function ok(mode, dir) {
  const r = run(mode, dir);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
async function kill(mode, dir, point) {
  const [bin, args] = command(mode, dir);
  const child = spawn(bin, args, {
    env: { ...process.env, LITE_CUT: point },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "",
    killed = false;
  const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
  try {
    const result = await new Promise((resolve, reject) => {
      child.stdout.on("data", (b) => {
        stdout += b;
        if (stdout.includes("CUT:" + point) && !killed) {
          killed = true;
          child.kill("SIGKILL");
        }
      });
      child.stderr.on("data", (b) => {
        stderr += b;
      });
      child.on("error", reject);
      child.on("close", (code, signal) => resolve({ code, signal }));
    });
    assert.equal(killed, true, stderr || stdout || "cut was not reached");
    assert.equal(result.signal, "SIGKILL");
    return result;
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  }
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const mode of [
  "codec",
  "roundtrip",
  "first",
  "blocked",
  "failures",
  "concurrency",
]) {
  test("Session Lite actual JVM " + mode, { skip: !enabled }, () => {
    assert.match(ok(mode, directory()), new RegExp('"ok":"' + mode + '"'));
  });
}
for (const point of [
  "before-write",
  "half-temp",
  "temp-fsync",
  "rename",
  "directory-fsync",
]) {
  test(
    "Session Lite real SIGKILL atomic write: " + point,
    { skip: !enabled },
    async () => {
      const dir = directory();
      ok("seed", dir);
      await kill("write", dir, point);
      const result = JSON.parse(ok("verify", dir));
      assert.equal(result.generation, 1);
      assert.equal(result.account, "account");
      assert.equal(result.cleanupCalls, 0);
      assert.equal(
        result.tokenVersion,
        ["rename", "directory-fsync"].includes(point) ? "new" : "old",
      );
    },
  );
}
for (const point of [
  "identity-commit",
  ...["storage", "debug", "image", "network"].map((n) => "during-cleanup:" + n),
  "before-cleanup-clear",
]) {
  test(
    "Session Lite real SIGKILL cleanup: " + point,
    { skip: !enabled },
    async () => {
      const dir = directory();
      ok("seed", dir);
      for (const domain of ["storage", "debug", "image", "network"]) {
        fs.mkdirSync(path.join(dir, "resources", domain, "1"), {
          recursive: true,
        });
        fs.mkdirSync(path.join(dir, "resources", domain, "2"), {
          recursive: true,
        });
      }
      await kill("identity", dir, point);
      const result = JSON.parse(ok("verify", dir));
      assert.equal(result.generation, 2);
      assert.equal(result.account, null);
      assert.equal(result.cleanupCalls, 4);
      for (const domain of ["storage", "debug", "image", "network"]) {
        assert.equal(
          fs.existsSync(path.join(dir, "resources", domain, "1")),
          false,
        );
        assert.equal(
          fs.existsSync(path.join(dir, "resources", domain, "2")),
          true,
        );
      }
    },
  );
}
for (let i = 1; i <= 5; i++) {
  test(
    "Session Lite new JVM performance sample " + i,
    { skip: !enabled },
    () => {
      const dir = directory();
      ok("seed-perf", dir);
      const result = run("perf", dir);
      const match = /PERF ([\d.,]+)/.exec(result.stdout);
      assert.ok(match, result.stderr);
      console.log(
        "SessionLitePerformance " +
          JSON.stringify({
            sample: i,
            coldMs: +match[1].split(",")[0],
            readsMs: +match[1].split(",")[1],
            writesMs: +match[1].split(",")[2],
            totalMs: +match[1].split(",")[3],
          }),
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
    },
  );
}

test(
  "Session Lite Android adapter compiles against actual Android 36 API",
  { skip: !enabled },
  () => {
    prepare();
    const androidJar = path.join(
      process.env.ANDROID_HOME ??
        path.join(os.homedir(), "Library/Android/sdk"),
      "platforms/android-36/android.jar",
    );
    assert.equal(
      fs.existsSync(androidJar),
      true,
      "actual SDK required, no Android stubs",
    );
    const result = spawnSync(
      path.join(jdk, "bin/java"),
      [
        "-cp",
        compilerJars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp + path.delimiter + androidJar,
        "-d",
        path.join(work, "android-classes"),
        ...fs
          .readdirSync(source)
          .filter((n) => n.endsWith(".kt"))
          .map((n) => path.join(source, n)),
      ],
      { encoding: "utf8", timeout: 120000 },
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
  },
);
