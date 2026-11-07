import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";

const enabled = process.env.FOUNDATION_NATIVE_SESSION_LITE_P2_TESTS === "1";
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
  cp = [
    classes,
    jars[1],
    jars.at(-1),
    jar(path.join(cache, "com.squareup.okhttp3/okhttp/4.9.2")),
    jar(path.join(cache, "com.squareup.okio/okio/2.9.0")),
  ].join(path.delimiter);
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
    path.join(
      root,
      "packages/foundation-native-http/android/src/main/java/org/foundation/http/lite/LiteNetworkDomain.kt",
    ),
    path.join(
      root,
      "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/lite/LiteStorageDomain.kt",
    ),
    path.join(
      root,
      "tests/native/mobile-host/test-tools/SessionLiteP2Runner.kt",
    ),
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
      "org.foundation.session.lite.SessionLiteP2RunnerKt",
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
    env: { ...process.env, LITE_P2_CUT: point },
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

for (const mode of ["scoped", "port", "authority", "refresh", "runtime", "authentication"]) {
  test("Lite P2 real core " + mode, { skip: !enabled }, () =>
    assert.match(ok(mode, directory()), /PASS:/),
  );
}
test(
  "Lite P2 real HTTP/transfer cancellation, drain, encrypted storage and identity cleanup",
  { skip: !enabled },
  async () => {
    prepare();
    const http = await import("node:http");
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      if (req.url === "/slow" || req.url === "/cancel") {
        res.write("first");
        const timer = setTimeout(() => res.end("last"), 15000);
        res.on("close", () => clearTimeout(timer));
      } else
        res.end(
          req.url === "/text"
            ? (req.headers.authorization ?? "no-auth")
            : "actual-download",
        );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = "http://127.0.0.1:" + server.address().port;
      const [bin, args] = command("domains", directory());
      const r = await new Promise((resolve, reject) => {
        const child = spawn(bin, [...args, origin], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "",
          err = "";
        const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
        child.stdout.on("data", (b) => (out += b));
        child.stderr.on("data", (b) => (err += b));
        child.on("error", reject);
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, out, err });
        });
      });
      assert.equal(r.code, 0, r.err + r.out);
      assert.match(r.out, /PASS:domains/);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
for (const point of [
  "identity-commit",
  "cleanup-after:network",
  "before-cleanup-clear",
]) {
  test(
    "Lite P2 real domains SIGKILL " + point,
    { skip: !enabled },
    async () => {
      const dir = directory();
      ok("seed", dir);
      await kill("change", dir, point);
      assert.match(ok("verify", dir), /PASS:verify/);
    },
  );
}
test(
  "Lite P2 bridge and adapters compile against real RN0.84 and Android36",
  { skip: !enabled },
  () => {
    prepare();
    const cache =
      process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
      path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
    function find(folder, suffix) {
      for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
        const f = path.join(folder, e.name);
        if (e.isFile() && f.endsWith(suffix)) return f;
        if (e.isDirectory()) {
          const r = find(f, suffix);
          if (r) return r;
        }
      }
    }
    const aar = find(
      path.join(cache, "com.facebook.react/react-android/0.84.0"),
      "-debug.aar",
    );
    assert.ok(aar);
    const rn = path.join(work, "react.jar");
    const extract = spawnSync(
      "python3",
      [
        "-c",
        "import zipfile,sys;open(sys.argv[2],'wb').write(zipfile.ZipFile(sys.argv[1]).read('classes.jar'))",
        aar,
        rn,
      ],
      { encoding: "utf8" },
    );
    assert.equal(extract.status, 0, extract.stderr);
    const android = path.join(
      process.env.ANDROID_HOME ??
        path.join(os.homedir(), "Library/Android/sdk"),
      "platforms/android-36/android.jar",
    );
    const all = fs
      .readdirSync(source, { recursive: true })
      .filter((n) => n.endsWith(".kt"))
      .map((n) => path.join(source, n));
    const result = spawnSync(
      path.join(jdk, "bin/java"),
      [
        "-cp",
        compilerJars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        [cp, rn, android].join(path.delimiter),
        "-d",
        path.join(work, "bridge"),
        ...all,
        path.join(
          root,
          "packages/foundation-native-http/android/src/main/java/org/foundation/http/lite/LiteNetworkDomain.kt",
        ),
        path.join(
          root,
          "packages/foundation-native-storage/android/src/main/java/org/foundation/storage/lite/LiteStorageDomain.kt",
        ),
      ],
      { encoding: "utf8", timeout: 120000 },
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
  },
);
