import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { compileAndroidLite } from "../../../packages/foundation-native-session/tests/android-lite-compilation.mjs";

const enabled =
  process.env.FOUNDATION_NATIVE_SESSION_LITE_RELEASE_TESTS === "1";
let work, compilation, compilationFailure;
function prepare() {
  if (compilation) return compilation;
  if (compilationFailure) throw compilationFailure;
  work ??= fs.mkdtempSync(path.join(os.tmpdir(), "session-lite-release-"));
  try {
    return (compilation = compileAndroidLite(
      work,
      path.resolve(
        import.meta.dirname,
        "test-tools/SessionLiteReleaseRunner.kt",
      ),
    ));
  } catch (error) {
    compilationFailure = error;
    throw error;
  }
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
for (const [mode, title] of [
  [
    "drain",
    "native Lite Release close cancels and waits for the actual operation scope and rejects reuse",
  ],
  [
    "realm",
    "native Lite Release rejects an old realm without disk writes or cache cleanup on reload",
  ],
  [
    "identity",
    "native Lite Release identity cleanup drains old work idempotently without retiring the next generation",
  ],
])
  test(title, { skip: !enabled }, () => {
    const { java, classpath } = prepare();
    const directory = fs.mkdtempSync(path.join(work, mode + "-"));
    const result = spawnSync(
      java,
      [
        "-cp",
        classpath,
        "org.foundation.session.lite.SessionLiteReleaseRunnerKt",
        mode,
        directory,
      ],
      { encoding: "utf8", timeout: 15000 },
    );
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout.trim(), "PASS " + mode);
  });
