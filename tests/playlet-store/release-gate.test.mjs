import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  RELEASE_BUDGETS,
  evaluateArtifactBudgets,
  buildReleaseScorecard,
  parseCliArgs,
} from "../../scripts/ci/playlet-release-gate.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const GATE_SCRIPT = path.join(REPO_ROOT, "scripts/ci/playlet-release-gate.mjs");

test("RELEASE_BUDGETS defines expected PlayletStore redlines", () => {
  assert.equal(RELEASE_BUDGETS.androidReleaseApkMaxBytes, 45 * 1024 * 1024);
  assert.equal(RELEASE_BUDGETS.demoMp4MaxBytes, 500 * 1024);
  assert.equal(RELEASE_BUDGETS.androidColdStartRedlineMs, 600);
  assert.equal(RELEASE_BUDGETS.iosColdStartRedlineMs, 600);
  assert.equal(RELEASE_BUDGETS.harmonyColdStartRedlineMs, 1000);
  assert.equal(RELEASE_BUDGETS.videoTtffRedlineMs, 300);
});

test("evaluateArtifactBudgets passes when all artifact sizes and perf metrics are within budget", () => {
  const result = evaluateArtifactBudgets({
    demoMp4Bytes: 144_402,
    androidReleaseApkBytes: 33_829_847,
    androidColdStartMs: 520,
    iosColdStartMs: 490,
    harmonyColdStartMs: 880,
    videoTtffMs: 240,
  });

  assert.equal(result.passed, true);
  assert.deepEqual(result.violations, []);
  assert.equal(result.checks.length, 6);
  assert.ok(result.checks.every((check) => check.status === "pass"));
});

test("evaluateArtifactBudgets passes at exact redline boundaries and when optional APK is absent", () => {
  const result = evaluateArtifactBudgets({
    demoMp4Bytes: RELEASE_BUDGETS.demoMp4MaxBytes,
    androidReleaseApkBytes: null,
    androidColdStartMs: RELEASE_BUDGETS.androidColdStartRedlineMs,
    iosColdStartMs: RELEASE_BUDGETS.iosColdStartRedlineMs,
    harmonyColdStartMs: RELEASE_BUDGETS.harmonyColdStartRedlineMs,
    videoTtffMs: RELEASE_BUDGETS.videoTtffRedlineMs,
  });

  assert.equal(result.passed, true);
  assert.deepEqual(result.violations, []);
  const apkCheck = result.checks.find(
    (check) => check.key === "androidReleaseApkBytes",
  );
  assert.equal(apkCheck?.status, "skipped");
});

test("evaluateArtifactBudgets fails when APK exceeds 45 MB or MP4 exceeds 500 KB", () => {
  const apkOver = evaluateArtifactBudgets({
    demoMp4Bytes: 100_000,
    androidReleaseApkBytes: RELEASE_BUDGETS.androidReleaseApkMaxBytes + 1,
  });
  assert.equal(apkOver.passed, false);
  assert.equal(apkOver.violations.length, 1);
  assert.match(apkOver.violations[0], /Android Release APK/i);

  const mp4Over = evaluateArtifactBudgets({
    demoMp4Bytes: RELEASE_BUDGETS.demoMp4MaxBytes + 1024,
  });
  assert.equal(mp4Over.passed, false);
  assert.equal(mp4Over.violations.length, 1);
  assert.match(mp4Over.violations[0], /Demo MP4/i);

  const mp4Missing = evaluateArtifactBudgets({
    demoMp4Bytes: null,
  });
  assert.equal(mp4Missing.passed, false);
  assert.match(mp4Missing.violations[0], /missing/i);
});

test("evaluateArtifactBudgets fails when TTI or video TTFF exceeds redlines", () => {
  const result = evaluateArtifactBudgets({
    androidColdStartMs: 650,
    iosColdStartMs: 601,
    harmonyColdStartMs: 1200,
    videoTtffMs: 350,
  });

  assert.equal(result.passed, false);
  assert.equal(result.violations.length, 4);
  assert.ok(result.violations.some((v) => /Android Cold Start/i.test(v)));
  assert.ok(result.violations.some((v) => /iOS Cold Start/i.test(v)));
  assert.ok(result.violations.some((v) => /Harmony Cold Start/i.test(v)));
  assert.ok(result.violations.some((v) => /Video TTFF/i.test(v)));
});

test("buildReleaseScorecard renders PASS Markdown table and summary counts", () => {
  const scorecard = buildReleaseScorecard({
    generatedAt: "2026-11-26T00:00:00.000Z",
    gates: [
      {
        id: "catalog-integrity",
        status: "pass",
        passed: true,
        durationMs: 42,
        details: "46 packages validated",
      },
      {
        id: "e2e-and-mock-server",
        status: "skipped",
        passed: true,
        durationMs: 1,
        details: "Skipped via --skip-loopback flag",
      },
    ],
  });

  assert.equal(scorecard.status, "PASS");
  assert.equal(scorecard.passed, true);
  assert.deepEqual(scorecard.summary, {
    total: 2,
    passed: 1,
    failed: 0,
    skipped: 1,
    totalDurationMs: 43,
  });
  assert.match(scorecard.markdown, /# PlayletStore Release Quality Gate Scorecard/);
  assert.match(scorecard.markdown, /\*\*Overall Status\*\*: \*\*PASS\*\*/);
  assert.match(scorecard.markdown, /\| 1 \| `catalog-integrity` \| \*\*PASS\*\* \| 42ms \| 46 packages validated \|/);
  assert.match(scorecard.markdown, /\| 2 \| `e2e-and-mock-server` \| \*\*SKIPPED\*\* \| 1ms \| Skipped via --skip-loopback flag \|/);
  assert.match(scorecard.markdown, /## Release Budget Redlines/);
});

test("buildReleaseScorecard marks FAIL and includes failure details when a gate fails", () => {
  const scorecard = buildReleaseScorecard({
    generatedAt: "2026-11-26T00:00:00.000Z",
    gates: [
      {
        id: "catalog-integrity",
        status: "pass",
        passed: true,
        durationMs: 10,
        details: "ok",
      },
      {
        id: "artifact-size-budgets",
        status: "fail",
        passed: false,
        durationMs: 5,
        details: "Demo MP4 600.0 KB exceeds budget redline 500.0 KB",
        error: "Demo MP4 600.0 KB exceeds budget redline 500.0 KB",
      },
    ],
  });

  assert.equal(scorecard.status, "FAIL");
  assert.equal(scorecard.passed, false);
  assert.equal(scorecard.summary.failed, 1);
  assert.match(scorecard.markdown, /\*\*Overall Status\*\*: \*\*FAIL\*\*/);
  assert.match(scorecard.markdown, /## Failure Details/);
  assert.match(scorecard.markdown, /### `artifact-size-budgets`/);
});

test("CLI --help, argument parsing, and --json contract work as expected", () => {
  assert.deepEqual(parseCliArgs(["--skip-loopback", "--json", "--hap", "foo.hap"]), {
    skipLoopback: true,
    hapPath: "foo.hap",
    json: true,
    help: false,
  });
  assert.deepEqual(parseCliArgs(["--hap=bar.hap"]), {
    skipLoopback: false,
    hapPath: "bar.hap",
    json: false,
    help: false,
  });
  assert.throws(() => parseCliArgs(["--unknown-flag"]), /Unknown option/);
  assert.throws(() => parseCliArgs(["--hap"]), /Missing value for --hap/);

  const helpRun = spawnSync(process.execPath, [GATE_SCRIPT, "--help"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.equal(helpRun.status, 0);
  assert.match(helpRun.stdout, /--skip-loopback/);
  assert.match(helpRun.stdout, /--hap <path>/);
  assert.match(helpRun.stdout, /--json/);

  const invalidRun = spawnSync(process.execPath, [GATE_SCRIPT, "--bogus"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.equal(invalidRun.status, 1);
  assert.match(invalidRun.stderr, /Unknown option: --bogus/);

  // Verify JSON serialization contract of buildReleaseScorecard
  const scorecard = buildReleaseScorecard({
    generatedAt: "2026-11-26T00:00:00.000Z",
    gates: [
      {
        id: "catalog-integrity",
        status: "pass",
        passed: true,
        durationMs: 12,
        details: "ok",
      },
    ],
  });
  const parsed = JSON.parse(JSON.stringify(scorecard));
  assert.equal(parsed.status, "PASS");
  assert.equal(parsed.passed, true);
  assert.equal(parsed.summary.total, 1);
  assert.equal(parsed.budgets.androidReleaseApkMaxBytes, 45 * 1024 * 1024);
  assert.equal(Array.isArray(parsed.gates), true);
});
