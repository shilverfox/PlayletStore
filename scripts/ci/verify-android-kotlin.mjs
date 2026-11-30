#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");

export const ANDROID_KOTLIN_SOURCES = Object.freeze([
  "packages/foundation-video/android/src/main/java/org/foundation/video/FoundationVideoBridge.kt",
  "packages/foundation-payment/android/src/main/java/org/foundation/payment/FoundationPaymentAdapter.kt",
  "packages/foundation-privacy/android/src/main/java/org/foundation/privacy/FoundationConsentGate.kt",
  "packages/foundation-push/android/src/main/java/org/foundation/push/FoundationPushBridge.kt",
  "packages/foundation-push/android/src/main/java/org/foundation/push/GeTuiPushProvider.kt",
  "packages/foundation-webview/android/src/main/java/org/foundation/webview/FoundationWebViewGuard.kt",
  "packages/foundation-share/android/src/main/java/org/foundation/share/FoundationShareBridge.kt",
  "packages/foundation-offline-media/android/src/main/java/org/foundation/offlinemedia/FoundationOfflineMediaStore.kt",
  "packages/foundation-realtime/android/src/main/java/org/foundation/realtime/FoundationRealtimeSocket.kt",
  "packages/foundation-biometrics/android/src/main/java/org/foundation/biometrics/FoundationBiometricsBridge.kt",
  "packages/foundation-media-picker/android/src/main/java/org/foundation/mediapicker/FoundationMediaPickerBridge.kt",
  "packages/foundation-background-tasks/android/src/main/java/org/foundation/backgroundtasks/FoundationBackgroundScheduler.kt",
  "packages/foundation-native-observability/android/src/main/java/org/foundation/observability/FoundationCrashAnrHook.kt",
]);

function compareVersionsDesc(a, b) {
  const partsA = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const partsB = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i += 1) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA !== numB) {
      return numB - numA;
    }
  }
  return b.localeCompare(a);
}

function isExecutableFile(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function discoverJavaToolchain() {
  const candidates = [];
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, "bin", "java"));
  }
  candidates.push(
    "/opt/homebrew/opt/openjdk@17/bin/java",
    "/opt/homebrew/opt/openjdk@21/bin/java",
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java",
    "/opt/homebrew/opt/openjdk/bin/java",
    "/usr/local/opt/openjdk@17/bin/java",
    "/usr/local/opt/openjdk/bin/java",
    "java",
  );

  for (const javaBin of candidates) {
    if (javaBin !== "java" && !isExecutableFile(javaBin)) {
      continue;
    }
    const probe = spawnSync(javaBin, ["-version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (probe.status === 0) {
      const binDir = javaBin === "java" ? null : path.dirname(javaBin);
      const jarBin =
        binDir && isExecutableFile(path.join(binDir, "jar"))
          ? path.join(binDir, "jar")
          : "jar";
      const versionLine = `${probe.stderr ?? ""}\n${probe.stdout ?? ""}`
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean) ?? "unknown";
      return { javaBin, jarBin, versionLine };
    }
  }
  return null;
}

function discoverAndroidJar() {
  const sdkRoot =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    path.join(os.homedir(), "Library", "Android", "sdk");
  const platformsDir = path.join(sdkRoot, "platforms");
  if (!fs.existsSync(platformsDir)) {
    return null;
  }
  const entries = fs
    .readdirSync(platformsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name.startsWith("android-") &&
        !entry.name.includes("incomplete"),
    )
    .map((entry) => entry.name)
    .sort(compareVersionsDesc);

  for (const dirName of entries) {
    const candidate = path.join(platformsDir, dirName, "android.jar");
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { path: candidate, platform: dirName };
    }
  }
  return null;
}

function findGradleArtifact(gradleFilesRoot, group, artifact, ext, options = {}) {
  const { versionPrefix = "", preferredVersion = null } = options;
  const artifactDir = path.join(gradleFilesRoot, group, artifact);
  if (!fs.existsSync(artifactDir)) {
    return null;
  }

  let versions = fs
    .readdirSync(artifactDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((ver) => !versionPrefix || ver.startsWith(versionPrefix))
    .sort(compareVersionsDesc);

  if (preferredVersion && versions.includes(preferredVersion)) {
    versions = [preferredVersion, ...versions.filter((v) => v !== preferredVersion)];
  }

  for (const version of versions) {
    const versionDir = path.join(artifactDir, version);
    const hashDirs = fs
      .readdirSync(versionDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    for (const hash of hashDirs) {
      const filePath = path.join(versionDir, hash, `${artifact}-${version}.${ext}`);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        return { path: filePath, version };
      }
    }
  }
  return null;
}

function extractClassesJarFromAar(aarPath, destJarPath, jarBin, tmpDir) {
  const workDir = fs.mkdtempSync(path.join(tmpDir, "aar-"));
  const jarRes = spawnSync(jarBin, ["xf", aarPath, "classes.jar"], {
    cwd: workDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const extracted = path.join(workDir, "classes.jar");
  if (jarRes.status === 0 && fs.existsSync(extracted)) {
    fs.copyFileSync(extracted, destJarPath);
    return true;
  }

  const unzipRes = spawnSync("unzip", ["-o", "-j", aarPath, "classes.jar", "-d", workDir], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (unzipRes.status === 0 && fs.existsSync(extracted)) {
    fs.copyFileSync(extracted, destJarPath);
    return true;
  }

  return false;
}

function generateAndroidxWorkStubs() {
  return `package androidx.work

import android.content.Context
import java.util.concurrent.TimeUnit

enum class NetworkType {
  NOT_REQUIRED,
  CONNECTED,
  UNMETERED,
  NOT_ROAMING,
  METERED,
  TEMPORARILY_UNMETERED,
}

enum class ExistingWorkPolicy {
  REPLACE,
  KEEP,
  APPEND,
  APPEND_OR_REPLACE,
}

enum class ExistingPeriodicWorkPolicy {
  REPLACE,
  KEEP,
  UPDATE,
  CANCEL_AND_REENQUEUE,
}

class Constraints private constructor() {
  class Builder {
    fun setRequiredNetworkType(networkType: NetworkType): Builder = this
    fun setRequiresCharging(requiresCharging: Boolean): Builder = this
    fun setRequiresBatteryNotLow(requiresBatteryNotLow: Boolean): Builder = this
    fun setRequiresStorageNotLow(requiresStorageNotLow: Boolean): Builder = this
    fun build(): Constraints = Constraints()
  }
}

class Data private constructor() {
  class Builder {
    fun putString(key: String, value: String?): Builder = this
    fun putLong(key: String, value: Long): Builder = this
    fun putInt(key: String, value: Int): Builder = this
    fun putBoolean(key: String, value: Boolean): Builder = this
    fun build(): Data = Data()
  }
}

class WorkerParameters

abstract class ListenableWorker(
  val applicationContext: Context,
  val workerParams: WorkerParameters,
)

abstract class Worker(
  context: Context,
  workerParams: WorkerParameters,
) : ListenableWorker(context, workerParams)

abstract class WorkRequest

class OneTimeWorkRequest private constructor() : WorkRequest() {
  class Builder(workerClass: Class<out ListenableWorker>) {
    fun setConstraints(constraints: Constraints): Builder = this
    fun setInputData(inputData: Data): Builder = this
    fun addTag(tag: String): Builder = this
    fun build(): OneTimeWorkRequest = OneTimeWorkRequest()
  }
}

class PeriodicWorkRequest private constructor() : WorkRequest() {
  class Builder(
    workerClass: Class<out ListenableWorker>,
    repeatInterval: Long,
    repeatIntervalTimeUnit: TimeUnit,
  ) {
    fun setConstraints(constraints: Constraints): Builder = this
    fun setInputData(inputData: Data): Builder = this
    fun addTag(tag: String): Builder = this
    fun build(): PeriodicWorkRequest = PeriodicWorkRequest()
  }
}

abstract class WorkManager {
  companion object {
    @JvmStatic
    fun getInstance(context: Context): WorkManager {
      throw UnsupportedOperationException("Compile-only AndroidX WorkManager stub")
    }
  }

  abstract fun enqueueUniqueWork(
    uniqueWorkName: String,
    existingWorkPolicy: ExistingWorkPolicy,
    work: OneTimeWorkRequest,
  ): Any

  abstract fun enqueueUniquePeriodicWork(
    uniqueWorkName: String,
    existingPeriodicWorkPolicy: ExistingPeriodicWorkPolicy,
    work: PeriodicWorkRequest,
  ): Any

  abstract fun cancelUniqueWork(uniqueWorkName: String): Any

  abstract fun cancelAllWorkByTag(tag: String): Any
}
`;
}

function generateAndroidxBiometricStubs() {
  return `package androidx.biometric

import android.content.Context
import androidx.fragment.app.FragmentActivity
import java.util.concurrent.Executor

class BiometricManager private constructor() {
  companion object {
    const val BIOMETRIC_SUCCESS: Int = 0
    const val BIOMETRIC_ERROR_HW_UNAVAILABLE: Int = 1
    const val BIOMETRIC_ERROR_NONE_ENROLLED: Int = 11
    const val BIOMETRIC_ERROR_NO_HARDWARE: Int = 12
    const val BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED: Int = 15

    @JvmStatic
    fun from(context: Context): BiometricManager = BiometricManager()
  }

  object Authenticators {
    const val BIOMETRIC_STRONG: Int = 15
    const val BIOMETRIC_WEAK: Int = 255
    const val DEVICE_CREDENTIAL: Int = 32768
  }

  fun canAuthenticate(authenticators: Int): Int = BIOMETRIC_SUCCESS
}

class BiometricPrompt(
  activity: FragmentActivity,
  executor: Executor,
  callback: AuthenticationCallback,
) {
  companion object {
    const val ERROR_HW_UNAVAILABLE: Int = 1
    const val ERROR_UNABLE_TO_PROCESS: Int = 2
    const val ERROR_TIMEOUT: Int = 3
    const val ERROR_NO_SPACE: Int = 4
    const val ERROR_CANCELED: Int = 5
    const val ERROR_LOCKOUT: Int = 7
    const val ERROR_VENDOR: Int = 8
    const val ERROR_LOCKOUT_PERMANENT: Int = 9
    const val ERROR_USER_CANCELED: Int = 10
    const val ERROR_NO_BIOMETRICS: Int = 11
    const val ERROR_HW_NOT_PRESENT: Int = 12
    const val ERROR_NEGATIVE_BUTTON: Int = 13
    const val ERROR_NO_DEVICE_CREDENTIAL: Int = 14
  }

  class AuthenticationResult

  abstract class AuthenticationCallback {
    open fun onAuthenticationError(errorCode: Int, errString: CharSequence) {}
    open fun onAuthenticationSucceeded(result: AuthenticationResult) {}
    open fun onAuthenticationFailed() {}
  }

  class PromptInfo private constructor() {
    class Builder {
      fun setTitle(title: CharSequence): Builder = this
      fun setSubtitle(subtitle: CharSequence?): Builder = this
      fun setDescription(description: CharSequence?): Builder = this
      fun setNegativeButtonText(negativeButtonText: CharSequence): Builder = this
      fun setAllowedAuthenticators(authenticators: Int): Builder = this
      fun setConfirmationRequired(confirmationRequired: Boolean): Builder = this
      fun build(): PromptInfo = PromptInfo()
    }
  }

  fun authenticate(info: PromptInfo) {}

  fun cancelAuthentication() {}
}
`;
}

export function verifyAndroidKotlinCompile({
  rootDir = REPO_ROOT,
  requireSdk = false,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const missingSources = ANDROID_KOTLIN_SOURCES.filter(
    (relPath) => !fs.existsSync(path.join(resolvedRoot, relPath)),
  );
  if (missingSources.length > 0) {
    return {
      status: "fail",
      compiledCount: 0,
      jarBytes: 0,
      details: `Missing ${missingSources.length} Kotlin source file(s): ${missingSources.join(", ")}`,
      error: `Missing source files: ${missingSources.join(", ")}`,
    };
  }

  const javaToolchain = discoverJavaToolchain();
  if (!javaToolchain) {
    const msg = "No working Java runtime found (checked JAVA_HOME, Homebrew OpenJDK, Android Studio JBR, PATH)";
    return {
      status: requireSdk ? "fail" : "skipped",
      compiledCount: 0,
      jarBytes: 0,
      details: msg,
      error: msg,
    };
  }

  const androidJar = discoverAndroidJar();
  if (!androidJar) {
    const msg = "Android SDK android.jar not found (checked ANDROID_HOME, ANDROID_SDK_ROOT, ~/Library/Android/sdk)";
    return {
      status: requireSdk ? "fail" : "skipped",
      compiledCount: 0,
      jarBytes: 0,
      details: msg,
      error: msg,
    };
  }

  const gradleUserHome =
    process.env.GRADLE_USER_HOME || path.join(os.homedir(), ".gradle");
  const gradleFilesRoot = path.join(gradleUserHome, "caches", "modules-2", "files-2.1");

  const compilerJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains.kotlin",
    "kotlin-compiler-embeddable",
    "jar",
    { versionPrefix: "2.1." },
  );
  const kotlinVersion = compilerJar?.version ?? null;
  const stdlibJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains.kotlin",
    "kotlin-stdlib",
    "jar",
    { versionPrefix: "2.1.", preferredVersion: kotlinVersion },
  );
  const reflectJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains.kotlin",
    "kotlin-reflect",
    "jar",
    { preferredVersion: kotlinVersion },
  );
  const scriptRuntimeJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains.kotlin",
    "kotlin-script-runtime",
    "jar",
    { preferredVersion: kotlinVersion },
  );
  const coroutinesJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains.kotlinx",
    "kotlinx-coroutines-core-jvm",
    "jar",
  );
  const trove4jJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains.intellij.deps",
    "trove4j",
    "jar",
  );
  const annotationsJar = findGradleArtifact(
    gradleFilesRoot,
    "org.jetbrains",
    "annotations",
    "jar",
  );
  const okhttpJar = findGradleArtifact(
    gradleFilesRoot,
    "com.squareup.okhttp3",
    "okhttp",
    "jar",
    { versionPrefix: "4." },
  );
  const okioJar = findGradleArtifact(
    gradleFilesRoot,
    "com.squareup.okio",
    "okio-jvm",
    "jar",
    { versionPrefix: "3." },
  );
  const androidxCoreAar = findGradleArtifact(
    gradleFilesRoot,
    "androidx.core",
    "core",
    "aar",
    { preferredVersion: "1.16.0" },
  );
  const androidxActivityAar = findGradleArtifact(
    gradleFilesRoot,
    "androidx.activity",
    "activity",
    "aar",
    { preferredVersion: "1.8.1" },
  );
  const androidxFragmentAar = findGradleArtifact(
    gradleFilesRoot,
    "androidx.fragment",
    "fragment",
    "aar",
    { preferredVersion: "1.6.1" },
  );

  const missingArtifacts = [
    ["kotlin-compiler-embeddable-2.1.*", compilerJar],
    ["kotlin-stdlib-2.1.*", stdlibJar],
    ["kotlin-reflect", reflectJar],
    ["kotlin-script-runtime", scriptRuntimeJar],
    ["kotlinx-coroutines-core-jvm", coroutinesJar],
    ["trove4j", trove4jJar],
    ["org.jetbrains:annotations", annotationsJar],
    ["okhttp-4.*", okhttpJar],
    ["okio-jvm-3.*", okioJar],
    ["androidx.core:core", androidxCoreAar],
    ["androidx.activity:activity", androidxActivityAar],
    ["androidx.fragment:fragment", androidxFragmentAar],
  ]
    .filter(([, found]) => !found)
    .map(([label]) => label);

  if (missingArtifacts.length > 0) {
    const msg = `Missing cached Gradle artifacts in ${gradleFilesRoot}: ${missingArtifacts.join(", ")}`;
    return {
      status: requireSdk ? "fail" : "skipped",
      compiledCount: 0,
      jarBytes: 0,
      details: msg,
      error: msg,
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "playlet-kotlin-verify-"));
  try {
    const coreClassesJar = path.join(tmpDir, "androidx-core-classes.jar");
    const activityClassesJar = path.join(tmpDir, "androidx-activity-classes.jar");
    const fragmentClassesJar = path.join(tmpDir, "androidx-fragment-classes.jar");

    const extractions = [
      ["androidx.core:core", androidxCoreAar.path, coreClassesJar],
      ["androidx.activity:activity", androidxActivityAar.path, activityClassesJar],
      ["androidx.fragment:fragment", androidxFragmentAar.path, fragmentClassesJar],
    ];
    for (const [label, aarPath, destJar] of extractions) {
      if (!extractClassesJarFromAar(aarPath, destJar, javaToolchain.jarBin, tmpDir)) {
        const msg = `Failed to extract classes.jar from ${label} (${aarPath})`;
        return {
          status: "fail",
          compiledCount: 0,
          jarBytes: 0,
          details: msg,
          error: msg,
        };
      }
    }

    const workStubPath = path.join(tmpDir, "AndroidxWorkStubs.kt");
    const biometricStubPath = path.join(tmpDir, "AndroidxBiometricStubs.kt");
    fs.writeFileSync(workStubPath, generateAndroidxWorkStubs(), "utf8");
    fs.writeFileSync(biometricStubPath, generateAndroidxBiometricStubs(), "utf8");

    const compilerClasspath = [
      compilerJar.path,
      stdlibJar.path,
      reflectJar.path,
      scriptRuntimeJar.path,
      coroutinesJar.path,
      trove4jJar.path,
      annotationsJar.path,
    ].join(path.delimiter);

    const compileClasspath = [
      stdlibJar.path,
      annotationsJar.path,
      androidJar.path,
      okhttpJar.path,
      okioJar.path,
      coreClassesJar,
      activityClassesJar,
      fragmentClassesJar,
    ].join(path.delimiter);

    const outputJar = path.join(tmpDir, "foundation-commercial-kt.jar");
    const sourcePaths = ANDROID_KOTLIN_SOURCES.map((rel) =>
      path.join(resolvedRoot, rel),
    );

    const kotlincArgs = [
      "-cp",
      compilerClasspath,
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
      "-no-stdlib",
      "-jvm-target",
      "17",
      "-cp",
      compileClasspath,
      "-d",
      outputJar,
      workStubPath,
      biometricStubPath,
      ...sourcePaths,
    ];

    const compileResult = spawnSync(javaToolchain.javaBin, kotlincArgs, {
      cwd: resolvedRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });

    const combinedOutput = `${compileResult.stdout ?? ""}\n${compileResult.stderr ?? ""}`.trim();

    if (compileResult.status !== 0 || !fs.existsSync(outputJar)) {
      return {
        status: "fail",
        compiledCount: 0,
        jarBytes: 0,
        details: `Kotlin ${kotlinVersion} compilation failed against ${androidJar.platform}`,
        error: combinedOutput || `K2JVMCompiler exited with code ${compileResult.status}`,
      };
    }

    const jarBytes = fs.statSync(outputJar).size;
    return {
      status: "pass",
      compiledCount: ANDROID_KOTLIN_SOURCES.length,
      jarBytes,
      details: `Compiled ${ANDROID_KOTLIN_SOURCES.length} Kotlin files with Kotlin ${kotlinVersion} (${androidJar.platform}, core:${androidxCoreAar.version}, activity:${androidxActivityAar.version}, fragment:${androidxFragmentAar.version}, okhttp:${okhttpJar.version}) -> ${jarBytes} bytes`,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isDirectInvocation()) {
  const args = new Set(process.argv.slice(2));
  const requireSdk = args.has("--require-sdk");
  const jsonOutput = args.has("--json");
  const result = verifyAndroidKotlinCompile({ rootDir: REPO_ROOT, requireSdk });

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const tag = result.status.toUpperCase();
    console.log(`[verify-android-kotlin] ${tag}: ${result.details}`);
    if (result.error) {
      console.error(result.error);
    }
  }

  process.exit(result.status === "fail" ? 1 : 0);
}
