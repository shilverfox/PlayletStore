import {
  androidNativeSource,
  androidNativeCompileSources,
  androidNativeRelativeSource,
} from "../../../packages/tooling/tests/android-native-sources.mjs";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_RETAINED_COMMIT_TESTS === "1";
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
let work,
  classes,
  cp,
  seq = 0;
function jar(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, item.name);
    if (item.isFile() && name.endsWith(".jar")) return name;
    if (item.isDirectory()) {
      const value = jar(name);
      if (value) return value;
    }
  }
}
function execute(cmd, args, timeout = 120000) {
  const r = spawnSync(cmd, args, { encoding: "utf8", cwd: ROOT, timeout });
  assert.equal(r.status, 0, r.stderr || r.stdout || String(r.error));
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = mkdtempSync(path.join(tmpdir(), "foundation-retained-commit-"));
  classes = path.join(work, "classes");
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
  const jars = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((p) => jar(path.join(cache, p)));
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  cp = [jars[1], jars.at(-1), json].join(":");
  const runner = path.join(work, "PreparedRunner.kt");
  writeFileSync(
    runner,
    readFileSync(
      path.join(
        ROOT,
        "tests/native/mobile-host/test-tools/RetainedCommitRunner.kt",
      ),
      "utf8",
    ),
  );
  const native = path.join(
    ROOT,
    "apps/mobile/android/app/src/main/java/com/boilerplate",
  );
  execute(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    cp,
    "-d",
    classes,
    ...[
      "FoundationRecoverableCommit.kt",
      "FoundationMetadataCommitPolicy.kt",
      "FoundationNetworkFenceGuard.kt",
      "FoundationDebugIdentityRegistry.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
    runner,
  ]);
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platform = readdirSync(path.join(sdk, "platforms"))
    .filter((p) => /^android-\d+$/u.test(p))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  assert.ok(platform);
  execute(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    [
      jars[1],
      jars.at(-1),
      path.join(sdk, "platforms", platform, "android.jar"),
    ].join(":"),
    "-d",
    path.join(work, "sdk-classes"),
    ...[
      "FoundationRecoverableCommit.kt",
      "FoundationMetadataCommitPolicy.kt",
      "FoundationNetworkFenceGuard.kt",
      "FoundationDebugIdentityRegistry.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
  ]);
}
function call(input) {
  prepare();
  const file = path.join(work, `input-${++seq}.json`);
  writeFileSync(file, JSON.stringify(input));
  return JSON.parse(
    execute(java, [
      "-cp",
      `${classes}:${cp}`,
      "org.foundation.session.PreparedRunnerKt",
      file,
    ]),
  );
}
function fixture() {
  prepare();
  const root = mkdtempSync(path.join(work, "fs-"));
  const first = call({ root, action: "init" });
  assert.equal(first.ok, true, JSON.stringify(first));
  return { root, first, plan: call({ root, action: "describe" }).plan };
}
function snapshot(root) {
  return Object.fromEntries(
    readdirSync(root)
      .sort()
      .map((n) => [n, readFileSync(path.join(root, n)).toString("base64")]),
  );
}
function unchanged(f, input) {
  const before = snapshot(f.root);
  const r = call({ root: f.root, action: "prepared", retain: true, ...input });
  assert.ok(r.error, JSON.stringify(r));
  assert.equal(r.advances, 0);
  assert.equal(r.syncs, 0);
  assert.deepEqual(snapshot(f.root), before);
  return r;
}
function t(name, fn) {
  test(name, { skip: !enabled }, fn);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

t(
  "explicit retain preserves actual inner after verified and exact replay",
  () => {
    const f = fixture();
    const c = call({ root: f.root, action: "prepared", retain: true });
    assert.equal(c.status, "COMMITTED");
    assert.equal(c.innerExists, true);
    const snapshot1 = snapshot(f.root);
    const i = call({ root: f.root, action: "inspectRetained" });
    assert.equal(i.ok, true);
    assert.equal(i.transactionId, f.plan.transactionId);
    assert.equal(i.candidateCipherHash, f.plan.candidateHash);
    assert.match(i.journalCipherHash, /^[a-f0-9]{64}$/u);
    assert.deepEqual(snapshot(f.root), snapshot1);
    const r = call({ root: f.root, action: "prepared", retain: true });
    assert.equal(r.status, "RECOVERED");
    assert.equal(r.innerExists, true);
    assert.deepEqual(snapshot(f.root), snapshot1);
  },
);
for (const cut of [
  "prepared",
  "floor:network",
  "floor:debug",
  "floor:commit",
  "candidate",
  "verified",
]) {
  t(`explicit retain cut ${cut} recovers exact body/tx/cipher`, () => {
    const f = fixture();
    const cutResult = call({
      root: f.root,
      action: "prepared",
      retain: true,
      cut,
    });
    assert.match(cutResult.error, /cut:/u);
    assert.equal(cutResult.innerExists, true);
    const before = call({ root: f.root, action: "describe" }).inner;
    const replay = call({ root: f.root, action: "prepared", retain: true });
    assert.equal(replay.ok, true);
    assert.equal(replay.innerExists, true);
    const after = call({ root: f.root, action: "describe" }).inner;
    assert.deepEqual(after, before);
    assert.equal(
      call({ root: f.root, action: "inspectRetained" }).candidateCipherHash,
      f.plan.candidateHash,
    );
  });
}
t(
  "active-after missing lineage rejects without writes while old ALREADY remains zero IO",
  () => {
    const f = fixture();
    assert.equal(
      call({ root: f.root, action: "prepared", retain: true }).ok,
      true,
    );
    call({ root: f.root, action: "deleteInner" });
    unchanged(f, {});
    const before = snapshot(f.root);
    const old = call({ root: f.root, action: "prepared" });
    assert.equal(old.status, "ALREADY_COMMITTED");
    assert.equal(old.syncs, 0);
    assert.deepEqual(snapshot(f.root), before);
  },
);
t(
  "active-before legal prefix missing inner restores same logical plan with fresh allowed seal",
  () => {
    const f = fixture();
    const cut = call({
      root: f.root,
      action: "prepared",
      retain: true,
      cut: "floor:debug",
    });
    assert.ok(cut.error);
    call({ root: f.root, action: "deleteInner" });
    const r = call({ root: f.root, action: "prepared", retain: true });
    assert.equal(r.ok, true);
    const body = call({ root: f.root, action: "describe" }).inner;
    assert.deepEqual(body, f.plan);
    assert.equal(
      call({ root: f.root, action: "inspectRetained" }).candidateCipherHash,
      f.plan.candidateHash,
    );
  },
);
t("missing FINAL cannot GC any retained evidence", () => {
  const f = fixture();
  call({ root: f.root, action: "prepared", retain: true });
  const before = snapshot(f.root);
  const r = call({ root: f.root, action: "releaseRetained" });
  assert.match(r.error, /FINAL missing/u);
  assert.equal(r.syncs, 0);
  assert.deepEqual(snapshot(f.root), before);
});
t(
  "native exact FINAL permits cleanup and repeated cleanup is zero write",
  () => {
    const f = fixture();
    call({ root: f.root, action: "prepared", retain: true });
    assert.equal(call({ root: f.root, action: "final" }).ok, true);
    const done = call({ root: f.root, action: "releaseRetained" });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.innerExists, false);
    const before = snapshot(f.root);
    const replay = call({ root: f.root, action: "releaseRetained" });
    assert.equal(replay.ok, true);
    // FINAL-only absent-inner retry must re-sync its authenticated parent.
    assert.equal(replay.syncs, 1);
    assert.deepEqual(snapshot(f.root), before);
  },
);
t(
  "FINAL GC cut after inner removal resumes cleanup without recreating lineage",
  () => {
    const f = fixture();
    call({ root: f.root, action: "prepared", retain: true });
    call({ root: f.root, action: "final" });
    const cut = call({
      root: f.root,
      action: "releaseRetained",
      cut: "retained-journal-removed",
    });
    assert.ok(cut.error);
    assert.equal(cut.innerExists, false, JSON.stringify(cut));
    const replay = call({ root: f.root, action: "releaseRetained" });
    assert.equal(replay.ok, true);
    assert.equal(replay.innerExists, false);
  },
);
t(
  "bad source/full floors or foreign authority never touch retained records",
  () => {
    const f = fixture();
    call({ root: f.root, action: "prepared", retain: true });
    call({ root: f.root, action: "tamperAuthenticatedSource" });
    unchanged(f, {});
  },
);

for (const value of ["1.000000000000000000001", "0.999999999999999999999"]) {
  t(
    `retained native original fractional ${value} rejects before clone/proof/writes`,
    () => {
      const f = fixture();
      const before = snapshot(f.root);
      const r = call({ root: f.root, action: "preparedExactPrecision", value });
      assert.match(r.error, /Retained precise integer/u);
      assert.equal(r.authorityChecks, 0);
      assert.equal(r.advances, 0);
      assert.equal(r.syncs, 0);
      assert.deepEqual(snapshot(f.root), before);
    },
  );
}

t("FINAL exact cleanup does not sweep unrelated ordinary temp", () => {
  const f = fixture();
  call({ root: f.root, action: "prepared", retain: true });
  call({ root: f.root, action: "final" });
  const foreign = path.join(
    f.root,
    ".foundation-commit-ffffffff-ffff-4fff-8fff-ffffffffffff.part",
  );
  writeFileSync(foreign, "synthetic-unrelated-preserved");
  const r = call({ root: f.root, action: "releaseRetained" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(readFileSync(foreign, "utf8"), "synthetic-unrelated-preserved");
});
