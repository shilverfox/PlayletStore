import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { generate } from "../../../tools/native-consumer/generate.mjs";

const enabled = process.env.FOUNDATION_BOOT_CONSUMER_PORTS === "1";
const fixture = path.join(import.meta.dirname, "module-storage-fixture");
let work, compiled;
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
function run(executable, args) {
  const r = spawnSync(executable, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4e6,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function jar(base) {
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const p = path.join(base, entry.name);
    if (entry.isFile() && p.endsWith(".jar")) return p;
    if (entry.isDirectory()) {
      const found = jar(p);
      if (found) return found;
    }
  }
}
function prepare() {
  if (compiled) return compiled;
  work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-generated-module-port-"),
  );
  const destination = path.join(work, "app");
  generate({
    base: "foundation",
    name: "ModulePort",
    "application-id": "org.example.moduleport",
    destination,
    platforms: "android",
    registry: "https://packages.example.test",
  });
  const source = path.join(
    destination,
    "android/app/src/main/java/org/example/moduleport/FoundationModuleStoragePort.kt",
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
  ].map((p) => jar(path.join(cache, p)));
  assert.ok(compiler.every(Boolean));
  const home =
    process.env.FOUNDATION_NATIVE_TEST_JDK ??
    process.env.JAVA_HOME ??
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home";
  const java = path.join(home, "bin/java");
  const androidJar = path.join(
    process.env.ANDROID_HOME ?? path.join(os.homedir(), "Library/Android/sdk"),
    "platforms/android-36/android.jar",
  );
  assert.ok(fs.statSync(androidJar).isFile());
  const compile = (name, cp, inputs) =>
    run(java, [
      "-cp",
      compiler.join(path.delimiter),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      "-no-stdlib",
      "-no-reflect",
      "-classpath",
      [compiler[1], compiler.at(-1), ...cp].join(path.delimiter),
      "-d",
      path.join(work, name),
      source,
      ...inputs,
    ]);
  // No Android type/OS ports here: reject nonexistent public Android APIs.
  compile(
    "sdk",
    [androidJar],
    [path.join(fixture, "SessionModuleStoragePort.kt")],
  );
  compile(
    "host",
    [],
    fs
      .readdirSync(fixture)
      .filter((n) => n.endsWith(".kt"))
      .map((n) => path.join(fixture, n)),
  );
  const library = path.join(
    work,
    process.platform === "darwin" ? "stat.dylib" : "stat.so",
  );
  run(process.platform === "darwin" ? "xcrun" : "cc", [
    ...(process.platform === "darwin" ? ["clang"] : []),
    "-shared",
    "-fPIC",
    "-I" + path.join(home, "include"),
    "-I" +
      path.join(
        home,
        "include",
        process.platform === "darwin" ? "darwin" : "linux",
      ),
    path.join(fixture, "stat.c"),
    "-o",
    library,
  ]);
  return (compiled = {
    java,
    library,
    cp: [path.join(work, "host"), compiler[1], compiler.at(-1)].join(
      path.delimiter,
    ),
  });
}
for (const scenario of [
  "os-alias",
  "root-symlink",
  "locks-symlink",
  "inventory-symlink",
  "secure-symlink",
  "base-final-symlink",
  "root-replaced",
  "locks-replaced",
  "base-replaced",
  "alias-retargeted",
  "lock-replaced",
  "nonempty-inventory",
  "inventory-file",
  "real-lock-and-release",
])
  test(
    "generated Android ModuleStorage native IO port: " + scenario,
    { skip: !enabled },
    () => {
      const { java, library, cp } = prepare();
      assert.match(
        run(java, [
          "-Dfoundation.stat.library=" + library,
          "-cp",
          cp,
          "org.example.moduleport.ContractKt",
          scenario,
        ]),
        /^PASS actual generated Kotlin/,
      );
    },
  );
