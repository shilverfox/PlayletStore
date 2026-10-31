import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_APP_INFO_ANDROID_TESTS === "1";
let work, classes, classpath, java;
function jar(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && file.endsWith(".jar")) return file;
    if (entry.isDirectory()) {
      const found = jar(file);
      if (found) return found;
    }
  }
  return undefined;
}
function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(
    result.status,
    0,
    result.stdout + result.stderr + String(result.error ?? ""),
  );
  return result.stdout.trim();
}
function prepare() {
  if (work) return;
  work = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-app-info-contract-"),
  );
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
  const compiler = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((name) => jar(path.join(cache, name)));
  assert.ok(compiler.every(Boolean), "Prepared Kotlin compiler cache required");
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(json, "Prepared org.json cache required");
  classpath = [compiler[1], compiler.at(-1), json].join(":");
  java =
    process.env.FOUNDATION_NATIVE_TEST_JAVA ??
    (process.env.JAVA_HOME
      ? path.join(process.env.JAVA_HOME, "bin/java")
      : "java");
  classes = path.join(work, "classes");
  const native = path.join(
    root,
    "packages/foundation-native-app-info/android/src/main/java/org/foundation/appinfo",
  );
  const storage = path.join(
    root,
    "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
  );
  run(java, [
    "-cp",
    compiler.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    classpath,
    "-d",
    classes,
    path.join(native, "FoundationAppInfoPackage.kt"),
    ...[
      "FoundationCommitAndroidFiles.kt",
      "FoundationResourceJsonV3.kt",
      "ResourceSessionAuthorityV3.kt",
    ].map((name) => path.join(storage, name)),
    ...fs
      .readdirSync(path.join(import.meta.dirname, "android-models"))
      .filter((name) => name.endsWith(".kt"))
      .map((name) => path.join(import.meta.dirname, "android-models", name)),
  ]);
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const scenario of [
  "output",
  "legacy-build-id",
  "create-persist",
  "existing",
  "protocol",
  "input-exception",
  "metadata-errors",
  "invalid-id",
  "id-fifo",
  "id-directory",
  "symlink-root",
  "symlink-lock",
  "symlink-id",
  "root-file",
  "rename-error",
  "sync-error",
  "lock-timeout",
  "cross-process",
  "package",
  "runtime-descriptor",
  "runtime-missing",
  "runtime-protocol",
  "runtime-invalid",
]) {
  test(
    "actual AppInfo module JVM / modeled Android metadata/directory sync and RN: " +
      scenario,
    { skip: !enabled },
    () => {
      prepare();
      const output = run(java, [
        "-cp",
        classes + ":" + classpath,
        "org.foundation.appinfo.AndroidAppInfoContractKt",
        scenario,
        path.join(work, scenario),
      ]);
      assert.match(output, /^PASS /);
    },
  );
}

// Exercise the installed RN CLI parser, not a copied regex or a fake discovery result.
test(
  "actual installed RN CLI discovers the native-only AppInfo ReactPackage",
  { skip: !enabled },
  () => {
    const require = createRequire(path.join(root, "apps/mobile/package.json"));
    const {
      dependencyConfig,
    } = require("@react-native-community/cli-config-android");
    const pkgRoot = path.join(root, "packages/foundation-native-app-info");
    const config = require(path.join(pkgRoot, "react-native.config.cjs"));
    const result = dependencyConfig(
      pkgRoot,
      config.dependency.platforms.android,
    );
    assert.ok(
      result,
      "AppInfo must not silently disappear from Android autolinking",
    );
    assert.equal(result.sourceDir, path.join(pkgRoot, "android"));
    assert.equal(
      result.packageImportPath,
      "import org.foundation.appinfo.FoundationAppInfoPackage;",
    );
    assert.equal(result.packageInstance, "new FoundationAppInfoPackage()");
  },
);
