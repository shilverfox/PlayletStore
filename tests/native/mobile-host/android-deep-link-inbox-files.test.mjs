import { deepLinkKotlinClass } from "../../../packages/tooling/tests/deeplink-native-sources.mjs";
import {
  androidNativeSource,
  androidNativeCompileSources,
  androidNativeRelativeSource,
} from "../../../packages/tooling/tests/android-native-sources.mjs";
/** Complete candidate TU + explicit host backend. No device/Android Os execution,
 * crypto/bootstrap/Session/WAL or React capability. Two JVMs use real OS locks. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  chmodSync,
  existsSync,
} from "node:fs";
import { spawnSync, spawn } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_ANDROID_INBOX_FILES_TESTS === "1";
const work = mkdtempSync(path.join(tmpdir(), "c05-inbox-files-tests-"));
const native = [
  "FoundationDeepLinkInboxProcessOwnerV1.kt",
  "FoundationDeepLinkInboxFilesV1.kt",
  "FoundationSessionCandidateKeyProviderV1.kt",
  "FoundationSessionCandidateKeyPossessionV1.kt",
  "FoundationSessionCandidateCommitmentV3.kt",
  "FoundationCommitAndroidFiles.kt",
  "FoundationDeepLinkInboxCodecV1.kt",
  "FoundationDeepLinkInboxNamespaceV1.kt",
  "FoundationDeepLinkInboxCryptoV1.kt",
  "FoundationDeepLinkInboxBootstrapCodecV1.kt",
  "FoundationDeepLinkInboxKeyProviderV1.kt",
  "FoundationDeepLinkInboxBootstrapV1.kt",
  "FoundationDeepLinkInboxBootstrapKeysV1.kt",
  "FoundationDeepLinkInboxBootstrapFilesV1.kt",
  "FoundationDeepLinkInboxHeadBootstrapV1.kt",
  "FoundationDeepLinkInboxHeadProviderV1.kt",
  "FoundationDeepLinkInboxHeadWriterV1.kt",
  "FoundationDeepLinkInboxExistingLoaderV1.kt",
  "FoundationDeepLinkInboxPreparedCodecV1.kt",
  "FoundationDeepLinkInboxPreparedCryptoV1.kt",
  "FoundationDeepLinkInboxJournalV1.kt",
  "FoundationDeepLinkInboxStoreCodecV2.kt",
  "FoundationDeepLinkInboxStoreCryptoV2.kt",
  "FoundationDeepLinkInboxStorePreparedCodecV2.kt",
  "FoundationDeepLinkInboxStorePreparedCryptoV2.kt",
  "FoundationDeepLinkInboxStoreJournalV2.kt",
].map((x) => androidNativeRelativeSource(x));
const runner =
  "tests/native/mobile-host/test-tools/DeepLinkInboxFilesRunner.kt";
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const frozen = Object.fromEntries(
  [...native, runner].map((p) => [p, hash(path.join(ROOT, p))]),
);
after(() => {
  try {
    for (const [p, h] of Object.entries(frozen))
      assert.equal(hash(path.join(ROOT, p)), h, p);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  assert.equal(existsSync(work), false);
});
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
function run(args) {
  const r = spawnSync(java, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function jar(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && p.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const x = jar(p);
      if (x) return x;
    }
  }
}
let env;
function prepare() {
  if (env) return env;
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
  const names = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ];
  const jars = names.map((x) => jar(path.join(cache, x)));
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platform = readdirSync(path.join(sdk, "platforms"))
    .filter((x) => /^android-\d+$/u.test(x))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  assert.ok(platform);
  const android = path.join(sdk, "platforms", platform, "android.jar");
  const cp = [jars[1], jars.at(-1), json, android].join(":");
  const compiler = [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
  ];
  const classes = path.join(work, "classes");
  run([
    ...compiler,
    "-classpath",
    cp,
    "-d",
    classes,
    ...native.map((x) => path.join(ROOT, x)),
    path.join(ROOT, runner),
  ]);
  env = { cp, classes, compiler, jars, android, platform };
  return env;
}
function args(root, mode) {
  const e = prepare();
  return [
    "-cp",
    e.classes + ":" + e.cp,
    deepLinkKotlinClass("DeepLinkInboxFilesRunnerKt"),
    root,
    ...(mode ? [mode] : []),
  ];
}
test(
  "complete new Files TU actual host FS and explicit Context/Os/fd model contracts",
  { skip: !enabled },
  () => {
    const root = path.join(work, "cases");
    mkdirSync(root);
    const result = JSON.parse(run(args(root)));
    assert.equal(result.passed, result.cases.length);
    assert.equal(result.passed, 127);
    assert.equal(result.androidBackendExecuted, false);
    assert.equal(result.realHostFilesystemAndOSFileLocks, true);
    assert.equal(result.cryptoOrSessionAuthority, false);
    assert.equal(result.readOnlyPrepareOnlyEnforced, true);
    process.stdout.write(JSON.stringify(result) + "\n");
  },
);
test(
  "production Files with typed shared-owner dependency closure compile against public Android types",
  { skip: !enabled },
  () => {
    const e = prepare();
    run([
      ...e.compiler,
      "-classpath",
      [e.jars[1], e.jars.at(-1), e.android].join(":"),
      "-d",
      path.join(work, "sdk-classes"),
      ...native.map((x) => path.join(ROOT, x)),
    ]);
    process.stdout.write(
      JSON.stringify({
        actualProductionTUs: native.length,
        newProductionTUs: 1,
        platform: e.platform,
        androidJarSha256: hash(e.android),
        androidBackendExecuted: false,
      }) + "\n",
    );
  },
);
function setup(name) {
  const root = path.join(work, name);
  mkdirSync(root, { mode: 0o700 });
  const dir = path.join(root, "foundation-deeplink-inbox-v1");
  mkdirSync(dir, { mode: 0o700 });
  for (const [leaf, data] of [
    ["inbox.lock", Buffer.alloc(0)],
    ["installation.id", Buffer.from("11111111-1111-4111-8111-111111111111")],
    ["inbox.enc", Buffer.from([1, 2, 3])],
  ])
    writeFileSync(path.join(dir, leaf), data, { mode: 0o600 });
  chmodSync(root, 0o700);
  return root;
}
function processJvm(root, mode) {
  const child = spawn(java, args(root, mode), {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr || stdout || String(code)));
    });
  });
  return { child, done, text: () => stdout };
}
async function waitLocked(holder) {
  for (let i = 0; i < 150; i++) {
    if (holder.text().includes("locked")) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw Error("host JVM lock acquisition timeout");
}
test(
  "two new JVM processes contend on existing same-root OS lock",
  { skip: !enabled, timeout: 15000 },
  async () => {
    prepare();
    const root = setup("jvm-contention");
    const holder = processJvm(root, "hold");
    let contender;
    try {
      await waitLocked(holder);
      const started = Date.now();
      contender = processJvm(root, "acquire");
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(contender.text().includes("acquired"), false);
      const [a, b] = await Promise.all([holder.done, contender.done]);
      assert.ok(Date.now() - started >= 300);
      assert.match(a.stdout, /locked/u);
      assert.match(b.stdout, /acquired/u);
      assert.equal(
        readFileSync(path.join(root, "foundation-deeplink-inbox-v1/inbox.lock"))
          .length,
        0,
      );
      process.stdout.write(
        JSON.stringify({
          realHostJvmProcesses: 2,
          holderPid: holder.child.pid,
          contenderPid: contender.child.pid,
          acquisitionWaitObservedMs: Date.now() - started,
          holderOutput: a.stdout.trim(),
          contenderOutput: b.stdout.trim(),
          androidBackendExecuted: false,
        }) + "\n",
      );
    } finally {
      if (holder.child.exitCode === null) holder.child.kill("SIGTERM");
      if (contender?.child.exitCode === null) contender.child.kill("SIGTERM");
    }
  },
);
