import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { androidNames, androidSource, androidRoot } from "./sources.mjs";

const enabled = process.env.FOUNDATION_NATIVE_DEEPLINK_ANDROID_TESTS === "1";
const root = path.resolve(import.meta.dirname, "../../..");
const cache = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
function find(directory, suffix) {
  assert.ok(
    fs.existsSync(directory),
    "Required cached dependency missing: " + directory,
  );
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const name = path.join(directory, entry.name);
    if (entry.isFile() && name.endsWith(suffix)) return name;
    if (entry.isDirectory()) {
      const nested = find(name, suffix);
      if (nested) return nested;
    }
  }
}
function dependency(relative, suffix = ".jar") {
  const directory = path.join(cache, relative);
  const file = find(directory, suffix);
  assert.ok(
    file,
    "Required cached dependency missing: " + directory + "/*" + suffix,
  );
  return file;
}
const digest = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");

test(
  "candidate Android DeepLink compiles as a separate module and rejects external internal/private access",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-deeplink-module-"),
    );
    const commands = [];
    try {
      const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((item) => dependency(item));
      const sdk = path.join(
        process.env.ANDROID_HOME ??
          path.join(os.homedir(), "Library/Android/sdk"),
        "platforms/android-36/android.jar",
      );
      assert.ok(fs.existsSync(sdk), "Android SDK 36 is required: " + sdk);
      const reactAar = dependency(
        "com.facebook.react/react-android/0.84.0",
        "-debug.aar",
      );
      const react = path.join(work, "react-android.jar");
      const unpack = spawnSync(
        "/usr/bin/unzip",
        ["-p", reactAar, "classes.jar"],
        { maxBuffer: 32 * 1024 * 1024 },
      );
      assert.equal(unpack.status, 0, unpack.stderr?.toString());
      fs.writeFileSync(react, unpack.stdout);
      const common = [
        sdk,
        jars[1],
        jars.at(-1),
        react,
        dependency("com.squareup.okhttp3/okhttp/4.9.2"),
        dependency("com.squareup.okio/okio/2.9.0"),
      ];
      function compile(name, sources, libraries, succeeds = true) {
        const output = path.join(work, name);
        const args = [
          "-cp",
          jars.join(path.delimiter),
          "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
          "-no-stdlib",
          "-no-reflect",
          "-module-name",
          name,
          "-classpath",
          [...common, ...libraries].join(path.delimiter),
          "-d",
          output,
          ...sources,
        ];
        const result = spawnSync(java, args, {
          cwd: root,
          encoding: "utf8",
          timeout: 180000,
          maxBuffer: 16 * 1024 * 1024,
        });
        commands.push({
          name,
          sourceFiles: sources.map((file) => ({
            path: path.relative(root, file),
            sha256: digest(file),
          })),
          classpath: [...common, ...libraries],
          exit: result.status,
          stderr: result.stderr,
          error: result.error?.code,
        });
        assert.equal(result.error, undefined, result.error?.message);
        if (succeeds) assert.equal(result.status, 0, result.stderr);
        else {
          assert.notEqual(
            result.status,
            0,
            "Negative consumer unexpectedly compiled",
          );
          assert.doesNotMatch(result.stderr, /unresolved reference/i);
        }
        return { output, stderr: result.stderr };
      }
      function library(name, libraries) {
        const dir = path.join(
          root,
          `packages/foundation-native-${name}/android/src/main/java/org/foundation/${name}`,
        );
        return compile(
          `foundation_${name}`,
          fs
            .readdirSync(dir)
            .filter((file) => file.endsWith(".kt"))
            .map((file) => path.join(dir, file)),
          libraries,
        ).output;
      }
      const storage = library("storage", []);
      const boot = library("boot", [storage]);
      const http = library("http", [storage]);
      const files = library("files", [storage]);
      const session = library("session", [storage, boot, http, files]);
      const candidate = compile(
        "foundation_deeplink",
        [
          ...androidNames.map(androidSource),
          path.join(androidRoot, "NativeInbox.kt"),
        ],
        [storage, session],
      ).output;
      const libraries = [storage, session, candidate];
      const positive = path.join(work, "ExternalConsumer.kt");
      fs.writeFileSync(
        positive,
        `package independent.consumer
import android.app.Application
import org.foundation.deeplink.NativeInbox
fun consume(application: Application) {
 val inbox = NativeInbox.forApplication(application)
 inbox.initializeOrResume()
 inbox.seedInitialHeadOrResume()
 inbox.loadExisting()
 inbox.recoverExistingV1()
 inbox.migrateExistingV2()
 inbox.recoverExistingV2()
}
`,
      );
      compile("external_consumer", [positive], libraries);
      const internal = path.join(work, "InternalProbe.kt");
      fs.writeFileSync(
        internal,
        `package org.foundation.deeplink
fun probe(application: android.app.Application) = FoundationDeepLinkInboxBootstrapV1.forNativeContext(application)
`,
      );
      const internalResult = compile(
        "external_internal_probe",
        [internal],
        libraries,
        false,
      );
      assert.match(internalResult.stderr, /internal/);
      assert.match(internalResult.stderr, /FoundationDeepLinkInboxBootstrapV1/);
      const privateProbe = path.join(work, "PrivateProbe.kt");
      fs.writeFileSync(
        privateProbe,
        `package org.foundation.deeplink
fun probe() { FoundationDeepLinkInboxProcessOwnerV1.SharedOwner("x"); FoundationDeepLinkInboxBootstrapFilesV1.JournalOwner(null!!, null!!) }
`,
      );
      const privateResult = compile(
        "external_private_probe",
        [privateProbe],
        libraries,
        false,
      );
      assert.match(privateResult.stderr, /private/);
      assert.match(privateResult.stderr, /SharedOwner/);
      assert.match(privateResult.stderr, /JournalOwner/);
      console.log(
        JSON.stringify({
          actualSeparateModules: [
            "storage",
            "boot",
            "http",
            "files",
            "session",
            "deeplink",
            "external_consumer",
          ],
          noFriendPaths: true,
          actualDependencySources: true,
          sdkOnlyCompilationNotAndroidRuntime: true,
          commands,
        }),
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
