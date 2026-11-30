#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { directInvocation, readCatalog } from "../../tools/delivery/catalog.mjs";
import { verifyAndroidKotlinCompile } from "./verify-android-kotlin.mjs";
import { verifyHarmonyArktsCompile } from "./verify-harmony-arkts.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");

export const RELEASE_BUDGETS = Object.freeze({
  androidReleaseApkMaxBytes: 45 * 1024 * 1024, // 45 MB
  demoMp4MaxBytes: 500 * 1024, // 500 KB
  androidColdStartRedlineMs: 600,
  iosColdStartRedlineMs: 600,
  harmonyColdStartRedlineMs: 1000,
  videoTtffRedlineMs: 300,
});

const FOUNDATION_AND_NATIVE_TEST_FILES = Object.freeze([
  "tests/playlet-store/foundation-upgrades.test.mjs",
  "tests/playlet-store/foundation-video.test.mjs",
  "tests/playlet-store/foundation-payment.test.mjs",
  "tests/playlet-store/foundation-privacy.test.mjs",
  "tests/playlet-store/foundation-analytics.test.mjs",
  "tests/playlet-store/foundation-push.test.mjs",
  "tests/playlet-store/foundation-crash-apm.test.mjs",
  "tests/playlet-store/foundation-webview.test.mjs",
  "tests/playlet-store/foundation-ring-logger.test.mjs",
  "tests/playlet-store/foundation-experiments.test.mjs",
  "tests/playlet-store/foundation-share.test.mjs",
  "tests/playlet-store/foundation-i18n.test.mjs",
  "tests/playlet-store/foundation-offline-media.test.mjs",
  "tests/playlet-store/foundation-realtime.test.mjs",
  "tests/playlet-store/foundation-biometrics.test.mjs",
  "tests/playlet-store/foundation-media-picker.test.mjs",
  "tests/playlet-store/foundation-background-tasks.test.mjs",
  "tests/native/mobile-host/android-playlet-host.test.mjs",
  "tests/native/mobile-host/ios-playlet-host.test.mjs",
  "tests/native/mobile-host/ios-session-lite.test.mjs",
  "apps/harmony/tooling/playlet-host.test.cjs",
  "apps/harmony/tooling/harmony-lite-host.test.cjs",
  "apps/harmony/tooling/native-session-lite.test.cjs",
]);

const E2E_AND_MOCK_TEST_FILES = Object.freeze([
  "tests/playlet-store/e2e-integration.test.mjs",
  "apps/playlet-mock-server/server.test.mjs",
]);

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function formatDuration(ms) {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms)}ms`;
}

function summarizeCommandOutput(stdout, stderr) {
  const combined = `${stdout ?? ""}\n${stderr ?? ""}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (combined.length === 0) return "";
  return combined.slice(-12).join("\n");
}

function runSubcommand(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
    env: process.env,
  });
  if (result.error) {
    return {
      ok: false,
      exitCode: -1,
      summary: result.error.message,
    };
  }
  const ok = result.status === 0;
  return {
    ok,
    exitCode: result.status ?? -1,
    summary: summarizeCommandOutput(result.stdout, result.stderr),
  };
}

/**
 * Evaluates artifact size and performance telemetry metrics against RELEASE_BUDGETS.
 *
 * Supported metric keys:
 * - demoMp4Bytes: number | null (null marks a missing required asset)
 * - androidReleaseApkBytes: number | null | undefined (optional when APK is not built)
 * - androidColdStartMs: number | undefined
 * - iosColdStartMs: number | undefined
 * - harmonyColdStartMs: number | undefined
 * - videoTtffMs: number | undefined
 */
export function evaluateArtifactBudgets(
  metrics = {},
  budgets = RELEASE_BUDGETS,
) {
  const checks = [];
  const violations = [];

  const checkNumericLimit = ({
    key,
    label,
    actual,
    limit,
    unit,
    required = false,
  }) => {
    if (actual === undefined) {
      if (required) {
        const message = `${label} is missing (required <= ${unit === "bytes" ? formatBytes(limit) : `${limit} ${unit}`})`;
        violations.push(message);
        checks.push({
          key,
          label,
          actual: null,
          limit,
          unit,
          status: "fail",
          message,
        });
      }
      return;
    }

    if (actual === null) {
      if (required) {
        const message = `${label} is missing (required <= ${unit === "bytes" ? formatBytes(limit) : `${limit} ${unit}`})`;
        violations.push(message);
        checks.push({
          key,
          label,
          actual: null,
          limit,
          unit,
          status: "fail",
          message,
        });
      } else {
        checks.push({
          key,
          label,
          actual: null,
          limit,
          unit,
          status: "skipped",
          message: `${label} not present (optional)`,
        });
      }
      return;
    }

    if (typeof actual !== "number" || !Number.isFinite(actual) || actual < 0) {
      const message = `${label} has invalid metric value: ${String(actual)}`;
      violations.push(message);
      checks.push({
        key,
        label,
        actual,
        limit,
        unit,
        status: "fail",
        message,
      });
      return;
    }

    const actualStr = unit === "bytes" ? formatBytes(actual) : `${actual} ${unit}`;
    const limitStr = unit === "bytes" ? formatBytes(limit) : `${limit} ${unit}`;

    if (actual > limit) {
      const message = `${label} ${actualStr} exceeds budget redline ${limitStr}`;
      violations.push(message);
      checks.push({
        key,
        label,
        actual,
        limit,
        unit,
        status: "fail",
        message,
      });
    } else {
      checks.push({
        key,
        label,
        actual,
        limit,
        unit,
        status: "pass",
        message: `${label} ${actualStr} <= ${limitStr}`,
      });
    }
  };

  checkNumericLimit({
    key: "demoMp4Bytes",
    label: "Demo MP4",
    actual: metrics.demoMp4Bytes,
    limit: budgets.demoMp4MaxBytes,
    unit: "bytes",
    required: metrics.demoMp4Bytes === null || metrics.requireDemoMp4 === true,
  });

  checkNumericLimit({
    key: "androidReleaseApkBytes",
    label: "Android Release APK",
    actual: metrics.androidReleaseApkBytes,
    limit: budgets.androidReleaseApkMaxBytes,
    unit: "bytes",
    required: false,
  });

  checkNumericLimit({
    key: "androidColdStartMs",
    label: "Android Cold Start TTI",
    actual: metrics.androidColdStartMs,
    limit: budgets.androidColdStartRedlineMs,
    unit: "ms",
    required: false,
  });

  checkNumericLimit({
    key: "iosColdStartMs",
    label: "iOS Cold Start TTI",
    actual: metrics.iosColdStartMs,
    limit: budgets.iosColdStartRedlineMs,
    unit: "ms",
    required: false,
  });

  checkNumericLimit({
    key: "harmonyColdStartMs",
    label: "Harmony Cold Start TTI",
    actual: metrics.harmonyColdStartMs,
    limit: budgets.harmonyColdStartRedlineMs,
    unit: "ms",
    required: false,
  });

  checkNumericLimit({
    key: "videoTtffMs",
    label: "Video TTFF",
    actual: metrics.videoTtffMs,
    limit: budgets.videoTtffRedlineMs,
    unit: "ms",
    required: false,
  });

  return {
    passed: violations.length === 0,
    violations,
    checks,
  };
}

/**
 * Builds a structured Release Gate Scorecard and crisp Markdown report.
 */
export function buildReleaseScorecard({
  gates = [],
  budgets = RELEASE_BUDGETS,
  generatedAt = new Date().toISOString(),
} = {}) {
  let passedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let totalDurationMs = 0;

  for (const gate of gates) {
    totalDurationMs += Number(gate.durationMs) || 0;
    if (gate.status === "pass") {
      passedCount += 1;
    } else if (gate.status === "skipped") {
      skippedCount += 1;
    } else {
      failedCount += 1;
    }
  }

  const passed = failedCount === 0;
  const status = passed ? "PASS" : "FAIL";

  const lines = [
    "# PlayletStore Release Quality Gate Scorecard",
    "",
    `- **Overall Status**: **${status}**`,
    `- **Gates**: ${passedCount} passed, ${failedCount} failed, ${skippedCount} skipped (${gates.length} total)`,
    `- **Total Duration**: ${formatDuration(totalDurationMs)}`,
    `- **Generated At**: ${generatedAt}`,
    "",
    "| # | Gate | Status | Duration | Details |",
    "| - | ---- | ------ | -------- | ------- |",
  ];

  gates.forEach((gate, index) => {
    const badge =
      gate.status === "pass"
        ? "PASS"
        : gate.status === "skipped"
          ? "SKIPPED"
          : "FAIL";
    const details = String(gate.details ?? "")
      .replace(/\|/g, "\\|")
      .replace(/\r?\n/g, " ");
    lines.push(
      `| ${index + 1} | \`${gate.id}\` | **${badge}** | ${formatDuration(gate.durationMs || 0)} | ${details} |`,
    );
  });

  lines.push(
    "",
    "## Release Budget Redlines",
    "",
    `- Android Release APK: <= ${formatBytes(budgets.androidReleaseApkMaxBytes)}`,
    `- Demo Playlet MP4: <= ${formatBytes(budgets.demoMp4MaxBytes)}`,
    `- Android Cold Start TTI: <= ${budgets.androidColdStartRedlineMs} ms`,
    `- iOS Cold Start TTI: <= ${budgets.iosColdStartRedlineMs} ms`,
    `- HarmonyOS Cold Start TTI: <= ${budgets.harmonyColdStartRedlineMs} ms`,
    `- Video TTFF: <= ${budgets.videoTtffRedlineMs} ms`,
  );

  const failedGates = gates.filter((gate) => gate.status === "fail");
  if (failedGates.length > 0) {
    lines.push("", "## Failure Details");
    for (const gate of failedGates) {
      lines.push("", `### \`${gate.id}\``);
      if (gate.error) {
        lines.push("```text", gate.error, "```");
      } else {
        lines.push(gate.details || "Gate failed without additional output.");
      }
    }
  }

  const markdown = lines.join("\n") + "\n";

  return {
    status,
    passed,
    generatedAt,
    summary: {
      total: gates.length,
      passed: passedCount,
      failed: failedCount,
      skipped: skippedCount,
      totalDurationMs,
    },
    budgets,
    gates,
    markdown,
  };
}

function executeGate(id, fn) {
  const start = performance.now();
  try {
    const result = fn();
    const durationMs = Math.round(performance.now() - start);
    const status = result.status ?? (result.passed ? "pass" : "fail");
    return {
      id,
      status,
      passed: status === "pass" || status === "skipped",
      durationMs,
      details: result.details ?? "",
      ...(result.error ? { error: result.error } : {}),
    };
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    const message = err instanceof Error ? err.message : String(err);
    return {
      id,
      status: "fail",
      passed: false,
      durationMs,
      details: message,
      error: message,
    };
  }
}

/**
 * Executes all 7 PlayletStore release quality gates sequentially and returns the scorecard.
 */
export function runReleaseGate(options = {}) {
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : REPO_ROOT;
  const skipLoopback = options.skipLoopback === true;
  const hapPath = options.hapPath ? String(options.hapPath) : null;
  const budgets = options.budgets ?? RELEASE_BUDGETS;

  const gates = [];

  // 1. catalog-integrity
  gates.push(
    executeGate("catalog-integrity", () => {
      const catalog = readCatalog(rootDir);
      const packageNames = new Set(catalog.packages.map((pkg) => pkg.name));
      const requiredPackages = [
        "@foundation/video",
        "@foundation/payment",
        "@foundation/privacy",
        "@foundation/analytics",
        "@foundation/push",
        "@foundation/webview",
        "@foundation/experiments",
        "@foundation/share",
        "@foundation/i18n",
        "@foundation/offline-media",
        "@foundation/realtime",
        "@foundation/biometrics",
        "@foundation/media-picker",
        "@foundation/background-tasks",
      ];
      const missing = requiredPackages.filter((name) => !packageNames.has(name));
      if (catalog.packages.length < 57) {
        return {
          passed: false,
          details: `Expected >= 57 packages in foundation.packages.json, found ${catalog.packages.length}`,
        };
      }
      if (missing.length > 0) {
        return {
          passed: false,
          details: `Missing required catalog packages: ${missing.join(", ")}`,
        };
      }
      return {
        passed: true,
        details: `${catalog.packages.length} packages validated (includes Wave 1-3 commercial foundation packages)`,
      };
    }),
  );

  // 2. mobile-typecheck
  gates.push(
    executeGate("mobile-typecheck", () => {
      const res = runSubcommand(
        "npm",
        ["--prefix", "apps/mobile", "run", "lint:type-check"],
        rootDir,
      );
      return res.ok
        ? { passed: true, details: "apps/mobile TypeScript check passed" }
        : {
            passed: false,
            details: `Typecheck failed (exit ${res.exitCode})`,
            error: res.summary,
          };
    }),
  );

  // 3. mobile-jest
  gates.push(
    executeGate("mobile-jest", () => {
      const res = runSubcommand(
        "npm",
        ["--prefix", "apps/mobile", "test", "--", "--watchAll=false"],
        rootDir,
      );
      return res.ok
        ? { passed: true, details: "apps/mobile Jest suite passed" }
        : {
            passed: false,
            details: `Jest suite failed (exit ${res.exitCode})`,
            error: res.summary,
          };
    }),
  );

  // 4. foundation-and-native-tests
  gates.push(
    executeGate("foundation-and-native-tests", () => {
      const res = runSubcommand(
        process.execPath,
        ["--test", ...FOUNDATION_AND_NATIVE_TEST_FILES],
        rootDir,
      );
      return res.ok
        ? {
            passed: true,
            details: `${FOUNDATION_AND_NATIVE_TEST_FILES.length} foundation & native host test suites passed`,
          }
        : {
            passed: false,
            details: `Foundation/native tests failed (exit ${res.exitCode})`,
            error: res.summary,
          };
    }),
  );

  // 5. e2e-and-mock-server
  gates.push(
    executeGate("e2e-and-mock-server", () => {
      if (skipLoopback) {
        return {
          status: "skipped",
          passed: true,
          details: "Skipped via --skip-loopback flag",
        };
      }
      const res = runSubcommand(
        process.execPath,
        ["--test", ...E2E_AND_MOCK_TEST_FILES],
        rootDir,
      );
      return res.ok
        ? {
            passed: true,
            details: "E2E integration & mock server suites passed",
          }
        : {
            passed: false,
            details: `E2E/mock server tests failed (exit ${res.exitCode})`,
            error: res.summary,
          };
    }),
  );

  // 6. harmony-hap-zip-stored-guard
  gates.push(
    executeGate("harmony-hap-zip-stored-guard", () => {
      const verifierPath = path.join(
        rootDir,
        "apps/harmony/tooling/verify-rnoh-hap.cjs",
      );
      if (!fs.existsSync(verifierPath)) {
        return {
          passed: false,
          details: `Missing Harmony HAP verifier at ${verifierPath}`,
        };
      }
      const req = createRequire(import.meta.url);
      const verifier = req(verifierPath);
      if (typeof verifier.inspectHapBundleCompression !== "function") {
        return {
          passed: false,
          details:
            "verify-rnoh-hap.cjs does not export inspectHapBundleCompression",
        };
      }
      if (hapPath) {
        const resolvedHap = path.isAbsolute(hapPath)
          ? hapPath
          : path.resolve(rootDir, hapPath);
        const report = verifier.inspectHapBundleCompression(resolvedHap);
        const bundleNames = (report.entries ?? []).map((e) => e.name).join(", ");
        return {
          passed: report.ok === true,
          details: `HAP verified ZIP_STORED (${bundleNames})`,
        };
      }
      return {
        passed: true,
        details:
          "verify-rnoh-hap.cjs present and loadable (pass --hap <path> to inspect a built .hap)",
      };
    }),
  );

  // 7. artifact-size-budgets
  gates.push(
    executeGate("artifact-size-budgets", () => {
      const demoMp4Path = path.join(
        rootDir,
        "apps/playlet-mock-server/assets/demo-playlet.mp4",
      );
      const apkPath = path.join(
        rootDir,
        "apps/mobile/android/app/build/outputs/apk/release/app-release.apk",
      );

      const demoMp4Bytes = fs.existsSync(demoMp4Path)
        ? fs.statSync(demoMp4Path).size
        : null;
      const androidReleaseApkBytes = fs.existsSync(apkPath)
        ? fs.statSync(apkPath).size
        : null;

      const evaluation = evaluateArtifactBudgets(
        {
          demoMp4Bytes,
          androidReleaseApkBytes,
          requireDemoMp4: true,
        },
        budgets,
      );

      const summaryParts = evaluation.checks.map((c) => c.message);
      if (!evaluation.passed) {
        return {
          passed: false,
          details: evaluation.violations.join("; "),
          error: summaryParts.join("\n"),
        };
      }
      return {
        passed: true,
        details: summaryParts.join("; "),
      };
    }),
  );

  // 8. android-kotlin-compile (real Kotlin 2.1.20 + android.jar bytecode compilation)
  gates.push(
    executeGate("android-kotlin-compile", () => {
      const res = verifyAndroidKotlinCompile({ rootDir });
      return {
        status: res.status,
        passed: res.status === "pass" || res.status === "skipped",
        details: res.details,
        ...(res.error ? { error: res.error } : {}),
      };
    }),
  );

  // 9. harmony-arkts-compile (real TypeScript strict type-check against HarmonyOS SDK signatures)
  gates.push(
    executeGate("harmony-arkts-compile", () => {
      const res = verifyHarmonyArktsCompile({ rootDir });
      return {
        status: res.status,
        passed: res.status === "pass",
        details: res.details,
        ...(res.error ? { error: res.error } : {}),
      };
    }),
  );

  return buildReleaseScorecard({ gates, budgets });
}

export function parseCliArgs(argv) {
  const options = {
    skipLoopback: false,
    hapPath: null,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-loopback") {
      options.skipLoopback = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--hap") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("Missing value for --hap <path>");
      }
      options.hapPath = next;
      i += 1;
    } else if (arg.startsWith("--hap=")) {
      const value = arg.slice("--hap=".length).trim();
      if (!value) {
        throw new Error("Missing value for --hap=<path>");
      }
      options.hapPath = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

export function formatCliHelp() {
  return [
    "PlayletStore Unified CI Release Quality Gate",
    "",
    "Usage:",
    "  node scripts/ci/playlet-release-gate.mjs [options]",
    "",
    "Options:",
    "  --skip-loopback   Skip loopback HTTP E2E and mock server tests",
    "  --hap <path>      Inspect a built HarmonyOS .hap for ZIP_STORED RNOH bundles",
    "  --json            Output machine-readable JSON scorecard instead of Markdown",
    "  -h, --help        Show this help message",
  ].join("\n");
}

if (directInvocation(import.meta.url)) {
  let cliOptions;
  try {
    cliOptions = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(
      `[playlet-release-gate] ${err instanceof Error ? err.message : String(err)}`,
    );
    console.error(formatCliHelp());
    process.exit(1);
  }

  if (cliOptions.help) {
    console.log(formatCliHelp());
    process.exit(0);
  }

  const scorecard = runReleaseGate({
    skipLoopback: cliOptions.skipLoopback,
    hapPath: cliOptions.hapPath,
  });

  if (cliOptions.json) {
    process.stdout.write(`${JSON.stringify(scorecard, null, 2)}\n`);
  } else {
    process.stdout.write(scorecard.markdown);
  }

  process.exit(scorecard.passed ? 0 : 1);
}
