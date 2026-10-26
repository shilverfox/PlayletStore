import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_SECURITY_ANDROID_TESTS === "1";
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
    path.join(os.tmpdir(), "foundation-security-contract-"),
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
  const gson = jar(path.join(cache, "com.google.code.gson/gson/2.11.0"));
  assert.ok(gson, "Shared Gradle Gson test parser library required");
  classpath = [compiler[1], compiler.at(-1), gson].join(":");
  java =
    process.env.FOUNDATION_NATIVE_TEST_JAVA ??
    (process.env.JAVA_HOME
      ? path.join(process.env.JAVA_HOME, "bin/java")
      : "java");
  classes = path.join(work, "classes");
  fs.mkdirSync(classes);
  const sdkSources = path.join(
    process.env.ANDROID_HOME ?? path.join(os.homedir(), "Library/Android/sdk"),
    "sources/android-36.1/org/json",
  );
  assert.ok(
    fs.existsSync(sdkSources),
    "Installed Android platform JSON source is required; Maven JSON differs for Map values",
  );
  const annotations = {
    "android/annotation/SystemApi.java":
      "package android.annotation; public @interface SystemApi { Client client(); public enum Client { MODULE_LIBRARIES } }",
    "android/compat/annotation/UnsupportedAppUsage.java":
      "package android.compat.annotation; public @interface UnsupportedAppUsage {}",
    "libcore/util/NonNull.java":
      "package libcore.util; @java.lang.annotation.Target({java.lang.annotation.ElementType.TYPE_USE}) public @interface NonNull {}",
    "libcore/util/Nullable.java":
      "package libcore.util; @java.lang.annotation.Target({java.lang.annotation.ElementType.TYPE_USE}) public @interface Nullable {}",
  };
  const annotationFiles = Object.entries(annotations).map(([name, body]) => {
    const file = path.join(work, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  });
  run(java.endsWith("/java") ? java.slice(0, -4) + "javac" : "javac", [
    "-d",
    classes,
    ...annotationFiles,
    ...fs
      .readdirSync(sdkSources)
      .filter((name) => name.endsWith(".java"))
      .map((name) => path.join(sdkSources, name)),
  ]);
  classpath = classes + ":" + classpath;
  console.log(
    "Actual installed Android SDK org.json compiled without changing bodies; annotations are test-only ports",
  );
  const native = path.join(
    root,
    "packages/foundation-native-security/android/src/main/java/org/foundation/security",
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
    path.join(native, "FoundationSecurityPackage.kt"),
    path.join(native, "FoundationSecurityModule.kt"),
    ...["FoundationCommitAndroidFiles.kt"].map((name) =>
      path.join(storage, name),
    ),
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
  "claim",
  "digest-signature",
  "inspect",
  "namespace",
  "invalidate-queued",
  "wire-digest-signature",
  "wire-frame-errors",
  "wire-null-inspect",
  "wire-queue",
  "package",
]) {
  test(
    "actual Security Kotlin / modeled Android and RN (no OS Keystore crypto): " +
      scenario,
    { skip: !enabled },
    () => {
      prepare();
      const output = run(java, [
        "-cp",
        classes + ":" + classpath,
        "org.foundation.security.AndroidSecurityContractKt",
        scenario,
        path.join(work, scenario),
      ]);
      assert.match(output, /^PASS /);
    },
  );
}

test(
  "installed standard RN CLI recognizes Security native-only default ReactPackage",
  { skip: !enabled },
  () => {
    const require = createRequire(path.join(root, "apps/mobile/package.json"));
    const {
      dependencyConfig,
    } = require("@react-native-community/cli-config-android");
    const pkgRoot = path.join(root, "packages/foundation-native-security");
    const config = require(path.join(pkgRoot, "react-native.config.cjs"));
    const result = dependencyConfig(
      pkgRoot,
      config.dependency.platforms.android,
    );
    assert.ok(result);
    assert.equal(result.sourceDir, path.join(pkgRoot, "android"));
    assert.equal(
      result.packageImportPath,
      "import org.foundation.security.FoundationSecurityPackage;",
    );
    assert.equal(result.packageInstance, "new FoundationSecurityPackage()");
  },
);
