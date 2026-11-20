import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const root = path.resolve(import.meta.dirname, "../../..");
function find(directory, suffix = ".jar") {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && file.endsWith(suffix)) return file;
    if (entry.isDirectory()) {
      const found = find(file, suffix);
      if (found) return found;
    }
  }
}
function sources(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory()
      ? sources(file)
      : entry.name.endsWith(".kt")
        ? [file]
        : [];
  });
}
/** Standalone compilation of actual package modules. Android/RN are cached inputs,
 * not permissive declarations replacing production classes. No Gradle/App build. */
export function compileAndroidLite(work, consumer) {
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
  const dependency = (relative, suffix = ".jar") => {
    const file = find(path.join(cache, relative), suffix);
    assert.ok(file, `Missing cached dependency ${relative}`);
    return file;
  };
  const jars = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((item) => dependency(item));
  const react = path.join(work, "react.jar");
  const extracted = spawnSync(
    "/usr/bin/unzip",
    [
      "-p",
      dependency("com.facebook.react/react-android/0.84.0", "-debug.aar"),
      "classes.jar",
    ],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  assert.equal(extracted.status, 0, extracted.stderr?.toString());
  fs.writeFileSync(react, extracted.stdout);
  const sdk = path.join(
    process.env.ANDROID_HOME ?? path.join(os.homedir(), "Library/Android/sdk"),
    "platforms/android-36/android.jar",
  );
  assert.ok(fs.existsSync(sdk), `Missing Android SDK ${sdk}`);
  const common = [
    sdk,
    jars[1],
    jars.at(-1),
    react,
    dependency("com.squareup.okhttp3/okhttp/4.9.2"),
    dependency("com.squareup.okio/okio/2.9.0"),
  ];
  const java = path.join(
    process.env.FOUNDATION_NATIVE_TEST_JDK ?? "/opt/homebrew/opt/openjdk@17",
    "bin/java",
  );
  const commands = [];
  function compile(name, files, dependencies) {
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
      [...common, ...dependencies].join(path.delimiter),
      "-d",
      output,
      ...files,
    ];
    const result = spawnSync(java, args, {
      cwd: root,
      encoding: "utf8",
      timeout: 180000,
      maxBuffer: 16 * 1024 * 1024,
    });
    commands.push({ name, files, exit: result.status, stderr: result.stderr });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return output;
  }
  const library = (name, dependencies) =>
    compile(
      name,
      sources(
        path.join(
          root,
          `packages/foundation-native-${name}/android/src/main/java/org/foundation/${name}`,
        ),
      ),
      dependencies,
    );
  const storage = library("storage", []),
    boot = library("boot", [storage]),
    http = library("http", [storage]),
    files = library("files", [storage]);
  const session = library("session", [storage, boot, http, files]);
  const consumerClasses = compile(
    "consumer",
    [consumer],
    [storage, boot, http, files, session],
  );
  return {
    java,
    compilerJars: jars,
    classpath: [
      ...common,
      storage,
      boot,
      http,
      files,
      session,
      consumerClasses,
    ].join(path.delimiter),
    commands,
  };
}
