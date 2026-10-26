import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const enabled = process.env.FOUNDATION_PERMISSIONS_ANDROID_TESTS === "1";
const root = path.resolve(import.meta.dirname, "../../..");
let work, classpath, java;
function jar(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && p.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const found = jar(p);
      if (found) return found;
    }
  }
}
function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function prepare() {
  if (work) return;
  work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-permissions-ports-"),
  );
  const cache = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
  const compiler = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((x) => jar(path.join(cache, x)));
  assert.ok(compiler.every(Boolean));
  java = path.join(
    process.env.JAVA_HOME ??
      "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
    "bin/java",
  );
  const classes = path.join(work, "classes");
  classpath = [classes, compiler[1], compiler.at(-1)].join(":");
  const source = path.join(
    root,
    "packages/foundation-native-permissions/android/src/main/java/org/foundation/permissions",
  );
  const ports = path.join(import.meta.dirname, "android-ports");
  run(java, [
    "-cp",
    compiler.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    [compiler[1], compiler.at(-1)].join(":"),
    "-d",
    classes,
    ...fs
      .readdirSync(source)
      .filter((x) => x.endsWith(".kt"))
      .map((x) => path.join(source, x)),
    ...fs
      .readdirSync(ports)
      .filter((x) => x.endsWith(".kt"))
      .map((x) => path.join(ports, x)),
  ]);
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const scenario of [
  "default-frozen",
  "config-freeze",
  "config-during-busy",
  "scanner-rn-cancel-owner",
  "native-activity-path",
  "state-history",
  "foreground-duplicate",
  "destroy-late",
  "invalidate-fence",
  "settings-gate",
  "request-failure",
  "request-code-exhaustion",
  "autolink-inherits-native-policy",
  "autolink-freezes-default",
  "package",
]) {
  test(
    "actual Permissions Kotlin / controlled Android+RN ports: " + scenario,
    { skip: !enabled },
    () => {
      prepare();
      assert.match(
        run(java, [
          "-cp",
          classpath,
          "org.foundation.permissions.ContractKt",
          scenario,
        ]),
        /^PASS /,
      );
    },
  );
}
