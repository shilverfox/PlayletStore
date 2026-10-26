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
import { spawnSync, spawn } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_CANDIDATE_STAGE_TESTS === "1";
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
  work = mkdtempSync(path.join(tmpdir(), "foundation-candidate-stage-"));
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
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platform = readdirSync(path.join(sdk, "platforms"))
    .filter((p) => /^android-\d+$/u.test(p))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  assert.ok(platform);
  cp += ":" + path.join(sdk, "platforms", platform, "android.jar");
  const runner = path.join(work, "CompositeRunner.kt");
  writeFileSync(
    runner,
    readFileSync(
      path.join(
        ROOT,
        "tests/native/mobile-host/test-tools/CandidateCompositeStageRunner.kt",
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
      "FoundationSessionCandidateCompositeStageV1.kt",
      "FoundationSessionCandidateEnrollmentBudgetV1.kt",
      "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
      "FoundationSessionCandidateEnrollmentCodecV1.kt",
      "FoundationSessionCandidateKeyPossessionV1.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
    runner,
  ]);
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
      "FoundationNetworkLegacyComposite.kt",
      "FoundationNetworkFenceGuard.kt",
      "FoundationSessionCandidateCompositeStageV1.kt",
      "FoundationSessionCandidateEnrollmentBudgetV1.kt",
      "FoundationSessionCandidateEnrollmentSidecarsV1.kt",
      "FoundationSessionCandidateEnrollmentCodecV1.kt",
      "FoundationSessionCandidateKeyPossessionV1.kt",
    ].flatMap((n) => androidNativeCompileSources(native, n)),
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

function sealed() {
  const f = fixture();
  const r = call({ root: f.root, action: "seal" });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { ...f, sealed: r };
}
function staged() {
  const f = sealed();
  assert.equal(call({ root: f.root, action: "stage" }).ok, true);
  return f;
}
t(
  "inactive exact C is invisible to ordinary migration recover and never touches generic secure",
  () => {
    const f = staged();
    const st = call({ root: f.root, action: "stageStat" });
    assert.equal(st.STAGED.hash, f.sealed.rawHash);
    assert.equal(st.ACTIVE, undefined);
    assert.equal(st.TEMP, undefined);
    assert.equal(
      call({ root: f.root, action: "recover" }).status,
      "NO_PENDING",
    );
    assert.equal(
      call({ root: f.root, action: "pendingStage" }).pendingHash,
      f.sealed.rawHash,
    );
  },
);
t(
  "BOUND promotion renames the same actual C inode, preserves original nonce/raw, no second C",
  () => {
    const f = staged();
    const before = call({ root: f.root, action: "stageStat" }).STAGED;
    const r = call({ root: f.root, action: "promote" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const after = call({ root: f.root, action: "stageStat" });
    assert.equal(after.ACTIVE.inode, before.inode);
    assert.equal(after.ACTIVE.bytes, before.bytes);
    assert.equal(after.ACTIVE.hash, before.hash);
    assert.equal(after.STAGED, undefined);
    assert.equal(after.TEMP, undefined);
  },
);
for (const cut of ["stage-temp-synced", "stage-root-sync", "staged:rename"]) {
  t(`stage preserves exact sole C after ordinary exception ${cut}`, () => {
    const f = sealed();
    assert.ok(call({ root: f.root, action: "stage", cut }).error);
    assert.equal(
      call({ root: f.root, action: "pendingStage" }).pendingHash,
      f.sealed.rawHash,
    );
    const r = call({ root: f.root, action: "stage" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.rawHash, f.sealed.rawHash);
  });
}
for (const cut of [
  "promote-before",
  "promoted:rename",
  "promoted-root-sync",
  "promoted-active-sync",
]) {
  t(
    `promote unknown ${cut} retries exact raw and both durability barriers`,
    () => {
      const f = staged();
      assert.ok(call({ root: f.root, action: "promote", cut }).error);
      const r = call({ root: f.root, action: "promote" });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.rawHash, f.sealed.rawHash);
      assert.equal(
        call({ root: f.root, action: "stageStat" }).ACTIVE.hash,
        f.sealed.rawHash,
      );
    },
  );
}
t(
  "native source/phase budget denial before stage produces no private files",
  () => {
    for (const field of ["denySource", "denyBudget"]) {
      const f = sealed();
      const before = snap(f.root);
      assert.ok(call({ root: f.root, action: "stage", [field]: true }).error);
      assert.deepEqual(snap(f.root), before);
    }
  },
);
t(
  "BOUND denial before promotion preserves stage and creates no active directory",
  () => {
    const f = staged();
    const before = snap(f.root);
    assert.ok(call({ root: f.root, action: "promote", denyBound: true }).error);
    assert.deepEqual(snap(f.root), before);
  },
);
t(
  "short stage is preserved unknown evidence and never silently discarded/resealed",
  () => {
    const f = sealed();
    assert.ok(call({ root: f.root, action: "stage", shortStage: true }).error);
    const before = snap(f.root);
    assert.ok(call({ root: f.root, action: "stage" }).error);
    assert.deepEqual(snap(f.root), before);
  },
);
for (const what of ["other", "symlink", "dual"]) {
  t(`staging ${what} is blocked without overwriting files`, () => {
    const f = staged();
    call({ root: f.root, action: "stageMutate", what });
    const before = what == "symlink" ? null : snap(f.root);
    assert.ok(call({ root: f.root, action: "promote" }).error);
    if (before) assert.deepEqual(snap(f.root), before);
  });
}

function budgetInfo(f, extra = {}) {
  const r = call({ root: f.root, action: "budget", ...extra });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
}
function budgetBoundary(f, extra = 0) {
  const initial = budgetInfo(f);
  call({
    root: f.root,
    action: "budgetPad",
    bytes: 16 * 1024 * 1024 - initial.requiredBytes + extra,
  });
  return initial;
}
t(
  "actual full-root planner source phase accounts A+T separately from 2W and PR",
  () => {
    const f = sealed();
    const p = budgetInfo(f);
    const expected = p.otherBytes + 147456 + 4096 + Math.max(...p.phases);
    assert.equal(p.requiredBytes, expected);
    assert.equal(p.targetAlreadyActive, false);
    assert.equal(p.phases.length, 4);
    assert.equal(
      p.phases[2] - p.phases[3],
      f.first.sourceSize + 2 * 1024 * 1024,
    );
    assert.ok(p.requiredBytes < 16 * 1024 * 1024);
  },
);
t(
  "actual FS exact16MiB admission allows stage; +1 refuses before any C/temp/active writes",
  () => {
    const f = sealed();
    budgetBoundary(f);
    assert.equal(budgetInfo(f).requiredBytes, 16 * 1024 * 1024);
    assert.equal(call({ root: f.root, action: "stage" }).ok, true);
    const g = sealed();
    budgetBoundary(g, 1);
    const before = snap(g.root);
    assert.match(call({ root: g.root, action: "budget" }).error, /CAPACITY/u);
    assert.ok(call({ root: g.root, action: "stage" }).error);
    assert.deepEqual(snap(g.root), before);
  },
);
t(
  "large real encoded source/candidate/asset/C remains exact at phase boundary",
  () => {
    const f = fixture(12000, { maxSession: true });
    const seal = call({ root: f.root, action: "seal" });
    assert.equal(seal.ok, true, JSON.stringify(seal));
    budgetBoundary(f);
    assert.equal(budgetInfo(f).requiredBytes, 16 * 1024 * 1024);
    assert.equal(call({ root: f.root, action: "stage" }).ok, true);
    assert.equal(budgetInfo(f).requiredBytes, 16 * 1024 * 1024);
  },
);
t(
  "authenticated existing C is counted once by actual bytes, not reserved twice",
  () => {
    const f = sealed();
    const before = budgetInfo(f);
    call({ root: f.root, action: "stage" });
    const staged = budgetInfo(f);
    assert.equal(staged.requiredBytes, before.requiredBytes);
    call({ root: f.root, action: "promote" });
    assert.equal(budgetInfo(f).requiredBytes, before.requiredBytes);
  },
);
t("actual available bytes shortage rejects without publishing", () => {
  const f = sealed();
  const p = budgetInfo(f);
  const before = snap(f.root);
  assert.ok(
    call({
      root: f.root,
      action: "stage",
      budgetAvailable: p.requiredBytes - 1,
    }).error,
  );
  assert.deepEqual(snap(f.root), before);
});
for (const name of [
  "candidate-key-intent.enc",
  "candidate-key-binding.enc",
  ".candidate-key-binding.enc.part",
  "candidate-key-unknown.enc",
]) {
  t(
    `named private ${name} without native record proof is never discounted`,
    () => {
      const f = sealed();
      call({ root: f.root, action: "budgetOrphan", name });
      const before = snap(f.root);
      assert.match(call({ root: f.root, action: "budget" }).error, /BLOCKED/u);
      assert.deepEqual(snap(f.root), before);
    },
  );
}
t(
  "target already active reserves remaining retained phase, not vanished original active/temp phases",
  () => {
    const f = staged();
    call({ root: f.root, action: "promote" });
    const before = budgetInfo(f);
    assert.equal(call({ root: f.root, action: "retained" }).ok, true);
    const after = budgetInfo(f);
    assert.equal(after.targetAlreadyActive, true);
    assert.equal(after.phases.length, 1);
    assert.ok(after.requiredBytes < before.requiredBytes);
    assert.equal(
      after.requiredBytes,
      after.otherBytes + 147456 + 4096 + after.phases[0],
    );
  },
);

for (const parentMutation of ["source-replace", "target-replace"]) {
  for (const parentAt of [
    "captured",
    "before-rename",
    "after-rename",
    "source-synced",
    "target-synced",
  ]) {
    t(
      `actual same-name ${parentMutation} with original file inodes retained is rejected at ${parentAt}`,
      () => {
        const f = staged();
        const r = call({
          root: f.root,
          action: "promote",
          parentMutation,
          parentAt,
        });
        assert.equal(r.parentMutationApplied, true, JSON.stringify(r));
        assert.match(r.error, /E_CANDIDATE_COMPOSITE_BLOCKED/u);
        assert.equal(r.advances, 0);
        assert.equal(r.inner, false);
      },
    );
  }
}
for (const parentAt of [
  "captured",
  "after-rename",
  "source-synced",
  "target-synced",
]) {
  t(`actual same-name target symlink rejected at ${parentAt}`, () => {
    const f = staged();
    const r = call({
      root: f.root,
      action: "promote",
      parentMutation: "target-symlink",
      parentAt,
    });
    assert.equal(r.parentMutationApplied, true, JSON.stringify(r));
    assert.match(r.error, /E_CANDIDATE_COMPOSITE_BLOCKED/u);
    assert.equal(r.advances, 0);
    assert.equal(r.inner, false);
  });
}

for (const corruptBinding of [false, true]) {
  t(
    `complete C-temp + authenticated P/R composition, corrupt=${corruptBinding}`,
    () => {
      const f = sealed();
      assert.ok(
        call({ root: f.root, action: "stage", cut: "stage-temp-synced" }).error,
      );
      const before = call({ root: f.root, action: "stageStat" }).TEMP;
      const r = call({
        root: f.root,
        action: "recordsAndRecoverTemp",
        corruptBinding,
      });
      const after = call({ root: f.root, action: "stageStat" });
      assert.equal(r.advances, 0);
      assert.equal(r.inner, false);
      assert.equal(r.outer, false);
      if (corruptBinding) {
        assert.ok(r.error);
        assert.equal(after.TEMP.hash, before.hash);
        assert.equal(after.STAGED, undefined);
      } else {
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.recordsVerified, true);
        assert.equal(after.STAGED.hash, before.hash);
        assert.equal(after.STAGED.inode, before.inode);
        assert.equal(after.TEMP, undefined);
      }
    },
  );
}
