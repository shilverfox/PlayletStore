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
import { spawnSync, spawn } from "node:child_process";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_RETAINED_COMPOSITE_TESTS === "1";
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
  work = mkdtempSync(path.join(tmpdir(), "foundation-retained-composite-"));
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
  const runner = path.join(work, "CompositeRunner.kt");
  writeFileSync(
    runner,
    readFileSync(
      path.join(
        ROOT,
        "tests/native/mobile-host/test-tools/RetainedCompositeRunner.kt",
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
      "FoundationNetworkLegacyComposite.kt",
      "FoundationNetworkFenceGuard.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
    runner,
  ]);
}
function call(input, killed = false) {
  prepare();
  const f = path.join(work, `input-${++seq}.json`);
  writeFileSync(f, JSON.stringify(input));
  const r = spawnSync(
    java,
    ["-cp", `${classes}:${cp}`, "org.foundation.session.CompositeRunnerKt", f],
    { cwd: ROOT, encoding: "utf8", timeout: 120000 },
  );
  if (killed) {
    assert.equal(r.status, 137, r.stderr || r.stdout);
    return;
  }
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}
function fixture(count = 3, extra = {}) {
  prepare();
  const root = mkdtempSync(path.join(work, "fs-"));
  const first = call({ root, action: "init", count, ...extra });
  assert.equal(first.ok, true, JSON.stringify(first));
  return { root, first };
}
function snap(root) {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => {
        const p = path.join(f.parentPath, f.name);
        return [path.relative(root, p), readFileSync(p).toString("base64")];
      })
      .sort((a, b) => a[0].localeCompare(b[0])),
  );
}
function rejected(f, action = "recover", extra = {}) {
  const before = snap(f.root);
  const r = call({ root: f.root, action, ...extra });
  assert.ok(r.error, JSON.stringify(r));
  assert.equal(r.advances, 0);
  assert.equal(r.syncs, 0);
  assert.deepEqual(snap(f.root), before);
  return r;
}
function t(name, fn) {
  test(name, { skip: !enabled }, fn);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
function retainedFixture() {
  const f = fixture();
  const seal = call({ root: f.root, action: "seal" });
  assert.equal(seal.ok, true, JSON.stringify(seal));
  assert.equal(call({ root: f.root, action: "publishTestExact" }).ok, true);
  return { ...f, seal };
}
t(
  "pure exact C seal publishes no active C/inner/floor and preserves immutable facts",
  () => {
    const f = fixture();
    const before = snap(f.root);
    const seal = call({ root: f.root, action: "seal" });
    assert.equal(seal.ok, true, JSON.stringify(seal));
    assert.deepEqual(snap(f.root), before);
    const inspect = call({ root: f.root, action: "inspectPrepared" });
    assert.equal(inspect.rawHash, seal.rawHash);
    assert.equal(seal.candidateHash, f.first.candidateHash);
  },
);
t(
  "actual engine+WAL retains both exact C and inner through verified target",
  () => {
    const f = retainedFixture();
    const done = call({ root: f.root, action: "retained" });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.inner, true);
    assert.equal(done.outer, true);
    assert.equal(done.activeHash, f.first.candidateHash);
    assert.equal(done.rawHash, f.seal.rawHash);
    const before = snap(f.root);
    const inspect = call({ root: f.root, action: "inspectRetained" });
    assert.equal(inspect.ok, true, JSON.stringify(inspect));
    assert.deepEqual(snap(f.root), before);
    const replay = call({ root: f.root, action: "retained" });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.inner, true);
    assert.equal(replay.outer, true);
    assert.equal(replay.innerHash, done.innerHash);
  },
);
for (const cut of [
  "asset:temp",
  "negative.enc:rename",
  "asset:durable",
  "wal:prepared",
  "wal:floor:commit",
  "wal:candidate",
  "wal:verified",
]) {
  t(`retained engine thrown cut ${cut} restores exact transaction`, () => {
    const f = retainedFixture();
    const first = call({ root: f.root, action: "retained", cut });
    assert.match(first.error, /cut:/u);
    const next = call({ root: f.root, action: "retained" });
    assert.equal(next.ok, true, JSON.stringify(next));
    assert.equal(next.rawHash, f.seal.rawHash);
    assert.equal(next.inner, true);
    assert.equal(next.outer, true);
    assert.equal(next.candidateHash, f.first.candidateHash);
  });
}
t("BOUND or budget denial happens before asset/WAL/floor changes", () => {
  for (const field of ["denyBound", "denyBudget"]) {
    const f = retainedFixture();
    const before = snap(f.root);
    const r = call({ root: f.root, action: "retained", [field]: true });
    assert.ok(r.error);
    assert.equal(r.advances, 0);
    assert.equal(r.syncs, 0);
    assert.deepEqual(snap(f.root), before);
  }
});
t("target missing inner remains blocked with retained exact outer", () => {
  const f = retainedFixture();
  call({ root: f.root, action: "retained" });
  call({ root: f.root, action: "mutate", what: "inner-delete" });
  const before = snap(f.root);
  const r = call({ root: f.root, action: "retained" });
  assert.match(r.error, /lineage missing/u);
  assert.deepEqual(snap(f.root), before);
});
t(
  "missing FINAL never deletes C/inner; exact synthetic native FINAL cleans both",
  () => {
    const f = retainedFixture();
    call({ root: f.root, action: "retained" });
    const before = snap(f.root);
    const denied = call({ root: f.root, action: "releaseRetained" });
    assert.match(denied.error, /FINAL missing/u);
    assert.deepEqual(snap(f.root), before);
    assert.equal(call({ root: f.root, action: "final" }).ok, true);
    const done = call({ root: f.root, action: "releaseRetained" });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(done.inner, false);
    assert.equal(done.outer, false);
    assert.equal(done.asset, true);
    const replay = call({ root: f.root, action: "releaseRetained" });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    // FINAL retry durably confirms both already absent parent entries.
    assert.equal(replay.syncs, 2);
  },
);
t(
  "FINAL cleanup interruption with C still durable resumes without re-executing commit",
  () => {
    const f = retainedFixture();
    call({ root: f.root, action: "retained" });
    call({ root: f.root, action: "final" });
    const first = call({
      root: f.root,
      action: "releaseRetained",
      cut: "wal:retained-journal-removed",
    });
    assert.ok(first.error);
    assert.equal(first.inner, false);
    assert.equal(first.outer, true);
    const next = call({ root: f.root, action: "releaseRetained" });
    assert.equal(next.ok, true, JSON.stringify(next));
    assert.equal(next.inner, false);
    assert.equal(next.outer, false);
    assert.equal(next.advances, 0);
  },
);
