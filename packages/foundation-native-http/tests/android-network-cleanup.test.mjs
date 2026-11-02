import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_HTTP_ANDROID_TESTS === "1";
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
  work = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-http-contract-"));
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
  classpath = [
    jar(path.join(cache, "org.json/json/20180813")),
    compiler[1],
    compiler.at(-1),
    jar(path.join(cache, "com.squareup.okhttp3/okhttp/4.9.2")),
    jar(path.join(cache, "com.squareup.okio/okio/2.9.0")),
  ].join(":");
  java =
    process.env.FOUNDATION_NATIVE_TEST_JAVA ??
    (process.env.JAVA_HOME
      ? path.join(process.env.JAVA_HOME, "bin/java")
      : "java");
  classes = path.join(work, "classes");
  const http = path.join(
    root,
    "packages/foundation-native-http/android/src/main/java/org/foundation/http",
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
    ...[
      "FoundationNetworkFenceGuard.kt",
      "HttpHostConfiguration.kt",
      "NativeHttpSessionService.kt",
      "NativeHttpSessionServiceV3.kt",
      "FoundationNetworkLifecycleOwnerV3.kt",
    ].map((name) => path.join(http, name)),
    ...[
      "FoundationCommitAndroidFiles.kt",
      "FoundationFileTransactions.kt",
      "ResourceSessionAuthorityV3.kt",
      "FoundationResourceJsonV3.kt",
    ].map((name) => path.join(storage, name)),
    path.join(
      root,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionEmbeddedDomainReducerV3.kt",
    ),
    path.join(
      import.meta.dirname,
      "fixtures/android-runtime/src/main/java/org/foundation/network/v3probe/ReducerFixture.kt",
    ),
    path.join(import.meta.dirname, "network-cleanup/NetworkCleanupContract.kt"),
    ...fs
      .readdirSync(import.meta.dirname)
      .filter(
        (name) => name.endsWith(".kt") && name !== "AndroidHttpContract.kt",
      )
      .map((name) => path.join(import.meta.dirname, name)),
  ]);
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
test(
  "actual Network owner cleanup publishes equivalent finish plus confirmation once",
  { skip: !enabled },
  () => {
    prepare();
    const output = run(java, [
      "--add-modules",
      "jdk.httpserver",
      "-cp",
      classes + ":" + classpath,
      "org.foundation.http.NetworkCleanupContractKt",
      path.join(work, "network-cleanup"),
    ]);
    process.stdout.write(output + "\n");
    assert.match(output, /PASS scenarios=28 actual Network owner/);
  },
);
