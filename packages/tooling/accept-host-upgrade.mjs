import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { observationClockSample } from "./accept-managed-host.mjs";
import { canonicalJson } from "../foundation-module-runtime/src/index.ts";
import {
  decodeLedgers,
  healthyCount,
  hasNativeHealth,
  sameHealthProtocol,
  validateQuiescentHealth,
} from "./accept-release-cancellation.mjs";
import {
  androidFileProbeArguments,
  androidStatArguments,
  checkedAndroidProbe,
  checkedAndroidStat,
} from "./accept-config-recovery.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const ensure = (value, code) => {
  if (!value) throw Object.assign(Error(code), { code });
};
const object = (value) => {
  ensure(
    value && typeof value === "object" && !Array.isArray(value),
    "invalid-object",
  );
  return value;
};
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const equal = (a, b) => canonicalJson(a) === canonicalJson(b);
const emptyCombo = JSON.stringify({
  state: {
    schemaVersion: 1,
    revision: 0,
    maxGeneration: 0,
    current: null,
    previous: null,
    candidate: null,
    launching: null,
    records: {},
  },
  seal: "absent-not-a-native-seal",
});
export function parseArguments(args) {
  const allowed = [
    "--platform",
    "--mode",
    "--output",
    "--launch",
    "--stop-before",
    "--since",
    "--expected-action",
    "--timeout-ms",
  ];
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    ensure(
      allowed.includes(args[i]) &&
        typeof args[i + 1] === "string" &&
        !Object.hasOwn(values, args[i]),
      "invalid-arguments",
    );
    values[args[i]] = args[i + 1];
  }
  const platform = values["--platform"],
    mode = values["--mode"],
    output = values["--output"],
    launch = values["--launch"],
    stopBefore = values["--stop-before"];
  ensure(
    ["android", "ios"].includes(platform) &&
      ["observe", "mandatory", "compatible"].includes(mode),
    "platform-and-mode-required",
  );
  ensure(
    ["none", "upgrade"].includes(launch) && ["yes", "no"].includes(stopBefore),
    "explicit-launch-and-stop-required",
  );
  ensure(
    /^artifacts\/[a-z0-9._/-]+$/.test(output ?? "") &&
      output.split("/").every((p) => p && p !== "." && p !== ".."),
    "invalid-artifact-path",
  );
  const since =
      values["--since"] === undefined ? undefined : Number(values["--since"]),
    timeoutMs = Number(values["--timeout-ms"] ?? 120000),
    expectedAction = values["--expected-action"] ?? "any";
  ensure(
    (since === undefined || integer(since)) &&
      integer(timeoutMs) &&
      timeoutMs >= 1000 &&
      timeoutMs <= 120000 &&
      ["any", "opened", "cancelled", "failed", "unsupported", "idle"].includes(
        expectedAction,
      ),
    "invalid-observation-options",
  );
  if (mode !== "observe")
    ensure(
      launch === "upgrade" &&
        stopBefore === "yes" &&
        since === undefined &&
        expectedAction === "any",
      "cold-acceptance-requires-explicit-stop-and-upgrade-launch",
    );
  else
    ensure(
      launch === "none" && stopBefore === "no" && since !== undefined,
      "observe-is-read-only-and-requires-since",
    );
  return {
    platform,
    mode,
    output,
    launch,
    stopBefore,
    since,
    timeoutMs,
    expectedAction,
  };
}
export function decodeState(raw) {
  ensure(
    Array.isArray(raw) && raw.length === 2 && raw[0] != null,
    "native-boot-baseline-required",
  );
  const parsed = decodeLedgers(raw[0], raw[1] ?? emptyCombo);
  return { boot: parsed.boot, combo: raw[1] === null ? null : parsed.combo };
}
export function validateUpgradeReport(
  report,
  options,
  startedAt,
  now = Date.now(),
) {
  const r = object(report),
    s = object(r.snapshot);
  ensure(
    r.schemaVersion === 1 &&
      r.platform === options.platform &&
      r.completed === true &&
      integer(r.observedAt) &&
      r.observedAt >= startedAt &&
      r.observedAt <= now &&
      r.installedUpgradeClaim === false &&
      integer(r.dispatchedWork) &&
      integer(r.rejectedEntries) &&
      typeof r.actualBinaryBuild === "string" &&
      typeof r.actualBinaryVersion === "string",
    "fresh-upgrade-report-required",
  );
  ensure(
    [
      "current",
      "optional",
      "mandatory",
      "unavailable",
      "disposed",
      "checking",
    ].includes(s.phase) &&
      [
        "idle",
        "opening",
        "opened",
        "unsupported",
        "failed",
        "cancelled",
      ].includes(s.action) &&
      typeof s.canEnterModules === "boolean" &&
      integer(s.revision),
    "invalid-upgrade-snapshot",
  );
  if (options.expectedAction && options.expectedAction !== "any")
    ensure(
      s.action === options.expectedAction,
      "expected-os-action-not-observed",
    );
  return r;
}
export function validateBaseline(state, expected) {
  validateQuiescentHealth(state.boot, state.combo, expected);
  const b = state.boot;
  ensure(
    b.hostPending === false &&
      b.releasePending === null &&
      b.policyCancellation === null,
    "quiescent-native-baseline-required",
  );
  if (state.combo)
    ensure(
      state.combo.launching === null && state.combo.policyCancellation == null,
      "quiescent-shared-baseline-required",
    );
}
function noFailureIncrease(before, after) {
  ensure(after.hostFailures <= before.hostFailures, "host-failures-increased");
  for (const [release, entry] of Object.entries(object(after.releaseFailures)))
    ensure(
      entry.count <= (before.releaseFailures[release]?.count ?? 0),
      "release-failures-increased",
    );
}
function coldBoot(before, after, revisionDelta) {
  sameHealthProtocol(before, after);
  ensure(
    after.bootId !== before.bootId &&
      after.binaryId === before.binaryId &&
      after.revision === before.revision + revisionDelta &&
      after.hostPending === false &&
      after.releasePending === null &&
      after.policyCancellation === null,
    "unexpected-native-cold-boot-writes",
  );
  noFailureIncrease(before, after);
}
function platformHealth(response, platform) {
  ensure(Array.isArray(object(response).health), "invalid-service-health");
  return response.health
    .filter((row) => row.platform === platform)
    .reduce((n, row) => {
      ensure(
        integer(row.launches) && ["healthy", "failed"].includes(row.outcome),
        "invalid-service-health-row",
      );
      return n + row.launches;
    }, 0);
}
export function androidModules(xml) {
  ensure(
    typeof xml === "string" && xml.includes("<hierarchy"),
    "actual-android-view-required",
  );
  return Object.fromEntries(
    ["a", "b"].map((id) => [
      id,
      xml.includes(`content-desc="module-${id}"`) ||
        xml.includes(
          `text="Module ${id.toUpperCase()} · independent bundle · v1"`,
        ),
    ]),
  );
}
export function validateMandatory(
  report,
  before,
  after,
  rawBefore,
  rawAfter,
  healthBefore,
  healthAfter,
  options,
) {
  ensure(
    report.snapshot.phase === "mandatory" &&
      report.snapshot.canEnterModules === false &&
      report.rejectedEntries > 0 &&
      report.dispatchedWork === 0,
    "mandatory-entry-not-blocked",
  );
  coldBoot(before.boot, after.boot, 2);
  ensure(
    equal(before.boot.healthCommit ?? null, after.boot.healthCommit ?? null),
    "health-fact-changed-under-mandatory",
  );
  validateQuiescentHealth(after.boot, after.combo, options);
  ensure(rawBefore[1] === rawAfter[1], "shared-combo-changed-under-mandatory");
  ensure(
    equal(before.boot.releaseFailures, after.boot.releaseFailures),
    "release-history-changed-under-mandatory",
  );
  ensure(
    platformHealth(healthBefore, options.platform) ===
      platformHealth(healthAfter, options.platform),
    "service-health-changed-under-mandatory",
  );
  return {
    nativeOnlyColdBootAndHostReady: true,
    sharedBytesUnchanged: true,
    noNewServiceOutcome: true,
    admissionProbeRejected: true,
    admissionProbeIsBundleExecution: false,
  };
}
export function validateCompatible(
  report,
  before,
  after,
  healthBefore,
  healthAfter,
  options,
) {
  ensure(
    ["current", "optional"].includes(report.snapshot.phase) &&
      report.snapshot.canEnterModules === true &&
      report.dispatchedWork > 0,
    "compatible-policy-not-admitted",
  );
  coldBoot(before.boot, after.boot, hasNativeHealth(before.boot) ? 5 : 4);
  validateQuiescentHealth(
    after.boot,
    after.combo,
    options,
    hasNativeHealth(after.boot),
  );
  const combo = object(after.combo);
  ensure(
    combo.current &&
      combo.launching === null &&
      combo.candidate === null &&
      combo.policyCancellation == null,
    "healthy-current-combo-required",
  );
  ensure(
    combo.revision > (before.combo?.revision ?? 0) &&
      combo.maxGeneration >= (before.combo?.maxGeneration ?? 0),
    "shared-history-not-advanced",
  );
  const record = object(combo.records[combo.current]);
  ensure(
    record.releaseId === combo.current &&
      record.appId === options.scope.appId &&
      record.environment === options.scope.environment &&
      record.channel === options.scope.channel &&
      record.platform === options.platform &&
      record.runtimeId === options.runtimeId &&
      integer(record.generation) &&
      record.generation > 0 &&
      Array.isArray(record.artifacts),
    "current-combo-scope-mismatch",
  );
  ensure(
    equal(record.artifacts.map((a) => a.manifest.moduleId).sort(), [
      "demo_a",
      "demo_b",
    ]) &&
      record.artifacts.every(
        (a) =>
          a.manifest.platform === options.platform &&
          a.manifest.runtimeId === options.runtimeId,
      ),
    "complete-a-b-combo-required",
  );
  ensure(
    healthyCount(healthAfter, options, record.releaseId, record.generation) >
      healthyCount(healthBefore, options, record.releaseId, record.generation),
    "fresh-service-healthy-required",
  );
  return {
    releaseId: record.releaseId,
    generation: record.generation,
    modules: ["demo_a", "demo_b"],
    nativeColdBootBeginAndHealthy: true,
    sharedHealthyCurrent: true,
    freshServiceHealthy: true,
    admissionProbeIsBundleExecution: false,
  };
}
/** Actual implementation supplies OS reads only. Tests inject explicit synthetic producer IO. */
export async function runAcceptance(options, io) {
  const rawBefore = await io.readLedgers(),
    before = decodeState(rawBefore);
  if (options.mode !== "observe") validateBaseline(before, options);
  await io.saveRaw("baseline-boot.raw.json", rawBefore[0]);
  if (rawBefore[1] !== null)
    await io.saveRaw("baseline-combo.raw.json", rawBefore[1]);
  const readHealth = async () => {
    try {
      return await io.health();
    } catch (error) {
      if (options.mode === "observe")
        return { unavailable: true, errorCode: "service-health-unavailable" };
      throw error;
    }
  };
  const healthBefore = await readHealth();
  await io.save("baseline-health", healthBefore);
  if (options.stopBefore === "yes") await io.stop();
  const startedAtHost = io.now();
  const deadlineNow = io.monotonicNow ?? io.now;
  const deadline = deadlineNow() + options.timeoutMs;
  const clockSamples = [];
  const sampleClock = async () => {
    const sample = await io.sampleObservationClock();
    const checked = observationClockSample(
      options.platform,
      sample.nativeEpoch,
      sample.hostBefore,
      sample.hostAfter,
    );
    ensure(sample.domain === checked.domain, "clock-domain-mismatch");
    const previous = clockSamples.at(-1);
    ensure(
      !previous || checked.nativeEpoch >= previous.nativeEpoch,
      "native-clock-regressed",
    );
    clockSamples.push(checked);
    return checked.nativeEpoch;
  };
  const initialNativeEpoch = await sampleClock();
  // --since is explicitly an epoch millisecond threshold in the observation/native domain.
  const observationStartedAtNative =
    options.mode === "observe" ? options.since : initialNativeEpoch;
  if (options.launch === "upgrade") await io.launch();
  let lastError = "fresh-upgrade-report-timeout";
  while (deadlineNow() < deadline) {
    let finalizing = false;
    try {
      const candidateReport = await io.report();
      const report = validateUpgradeReport(
        candidateReport,
        options,
        observationStartedAtNative,
        await sampleClock(),
      );
      const rawAfter = await io.readLedgers(),
        after = decodeState(rawAfter),
        healthAfter = await readHealth();
      let checks;
      if (options.mode === "mandatory")
        checks = validateMandatory(
          report,
          before,
          after,
          rawBefore,
          rawAfter,
          healthBefore,
          healthAfter,
          options,
        );
      else if (options.mode === "compatible")
        checks = validateCompatible(
          report,
          before,
          after,
          healthBefore,
          healthAfter,
          options,
        );
      else
        checks = {
          observationOnly: true,
          observedAction: report.snapshot.action,
          serviceHealthObserved: healthAfter.unavailable !== true,
          installedUpgradeClaim: false,
          admissionProbeIsBundleExecution: false,
        };
      finalizing = true;
      const view = await io.capture();
      if (options.platform === "android" && options.mode !== "observe") {
        const modules = androidModules(view);
        if (options.mode === "mandatory")
          ensure(
            !modules.a && !modules.b,
            "actual-module-view-visible-under-mandatory",
          );
        else
          ensure(modules.a && modules.b, "actual-complete-a-b-view-required");
        checks.actualAndroidView = true;
      }
      const capturedReport = validateUpgradeReport(
        await io.report(),
        options,
        observationStartedAtNative,
        await sampleClock(),
      );
      ensure(
        equal(capturedReport, report),
        "upgrade-report-changed-during-capture",
      );
      const capturedRaw = await io.readLedgers();
      ensure(
        equal(capturedRaw, rawAfter),
        "upgrade-ledgers-changed-during-capture",
      );
      const capturedHealth = await readHealth();
      if (options.mode === "mandatory")
        validateMandatory(
          capturedReport,
          before,
          decodeState(capturedRaw),
          rawBefore,
          capturedRaw,
          healthBefore,
          capturedHealth,
          options,
        );
      else if (options.mode === "compatible")
        validateCompatible(
          capturedReport,
          before,
          decodeState(capturedRaw),
          healthBefore,
          capturedHealth,
          options,
        );
      await io.save("upgrade-report", capturedReport);
      await io.saveRaw("final-boot.raw.json", capturedRaw[0]);
      if (capturedRaw[1] !== null)
        await io.saveRaw("final-combo.raw.json", capturedRaw[1]);
      await io.save("final-health", capturedHealth);
      return {
        passed: true,
        platform: options.platform,
        mode: options.mode,
        checks,
        startedAt: startedAtHost,
        startedAtHost,
        observationStartedAtNative,
        sinceDomain: options.mode === "observe" ? clockSamples[0].domain : null,
        clockEvidence: {
          deadlineDomain: io.monotonicNow ? "host-monotonic" : "host-epoch",
          samples: clockSamples,
          driftWindows: clockSamples.map((sample) => ({
            lower:
              sample.offsetWindow.lower - clockSamples[0].offsetWindow.upper,
            upper:
              sample.offsetWindow.upper - clockSamples[0].offsetWindow.lower,
          })),
        },
        observedAt: report.observedAt,
        evidence: options.output,
        externalMacVerification: false,
        metadataReset: false,
        downloadHttpCountVerified: false,
        actualIosViewTreeVerified: false,
        osOpenedNotInstalled: report.snapshot.action === "opened",
      };
    } catch (error) {
      if (
        finalizing ||
        error.code === "native-clock-regressed" ||
        error.code === "clock-domain-mismatch"
      )
        throw Object.assign(error, {
          startedAtHost,
          observationStartedAtNative,
          clockEvidence: { samples: clockSamples },
        });
      lastError = error.code ?? "observation-invalid";
    }
    await io.sleep(500);
  }
  throw Object.assign(Error("host-upgrade-acceptance-failed"), {
    code: lastError,
    startedAtHost,
    observationStartedAtNative,
    clockEvidence: {
      deadlineDomain: io.monotonicNow ? "host-monotonic" : "host-epoch",
      samples: clockSamples,
    },
  });
}
function command(program, args, optional = false, binary = false) {
  const r = spawnSync(program, args, {
    encoding: binary ? undefined : "utf8",
    timeout: 10000,
    maxBuffer: 8388608,
  });
  if (!optional) ensure(!r.error && r.status === 0, "os-command-failed");
  return r;
}
async function safeDirectory(relative) {
  let current = root;
  for (const part of relative.split("/")) {
    current = path.join(current, part);
    try {
      const stat = await lstat(current);
      ensure(
        stat.isDirectory() && !stat.isSymbolicLink(),
        "artifact-directory-rejected",
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      await mkdir(current, { mode: 0o700 });
    }
  }
  return current;
}
async function main() {
  const options = parseArguments(process.argv.slice(2)),
    destination = await safeDirectory(options.output);
  await writeFile(path.join(destination, ".owner"), String(process.pid), {
    flag: "wx",
    mode: 0o600,
  });
  const lock = path.join(
    root,
    "artifacts",
    `.release-cancellation-${options.platform}.lock`,
  );
  await mkdir(lock, { mode: 0o700 });
  let result;
  try {
    const fixture = JSON.parse(
      await readFile(
        path.join(root, "apps/mobile/src/foundation/releaseFixture.json"),
        "utf8",
      ),
    );
    ensure(
      fixture.enabled === true &&
        fixture.origin === "http://127.0.0.1:9500" &&
        equal(Object.keys(fixture.expectedIdentities).sort(), [
          "demo_a",
          "demo_b",
        ]),
      "release-fixture-required",
    );
    const upgrade = JSON.parse(
      await readFile(
        path.join(root, "apps/mobile/src/foundation/upgradeFixture.json"),
        "utf8",
      ),
    );
    ensure(
      upgrade.enabled === true &&
        equal(upgrade.scope, fixture.scope) &&
        upgrade.runtimeIds[options.platform] ===
          fixture.hosts[options.platform].runtimeId,
      "upgrade-fixture-scope-required",
    );
    const scopeKey = createHash("sha256")
      .update(canonicalJson(fixture.scope))
      .digest("hex");
    Object.assign(options, {
      scope: fixture.scope,
      scopeKey,
      runtimeId: fixture.hosts[options.platform].runtimeId,
    });
    const accessPath = path.join(
        root,
        "artifacts/release-diagnostic/access.json",
      ),
      s = await lstat(accessPath);
    ensure(
      s.isFile() && !s.isSymbolicLink() && !(s.mode & 0o077) && s.size <= 65536,
      "private-service-access-required",
    );
    const access = JSON.parse(await readFile(accessPath, "utf8"));
    ensure(
      access.appId === fixture.scope.appId &&
        access.environment === fixture.scope.environment &&
        typeof access.token === "string",
      "service-access-scope-mismatch",
    );
    const android = options.platform === "android",
      adb =
        process.env.FOUNDATION_ADB ??
        "/Users/lee/Library/Android/sdk/platform-tools/adb",
      serial = process.env.FOUNDATION_ANDROID_SERIAL ?? "emulator-5554",
      simulator =
        process.env.FOUNDATION_IOS_SIMULATOR ??
        "05D8F673-B180-4630-9618-635756962500";
    const adbRun = (args, optional = false, binary = false) =>
        command(adb, ["-s", serial, ...args], optional, binary),
      simRun = (args, optional = false, binary = false) =>
        command("xcrun", ["simctl", ...args], optional, binary);
    const container = android
      ? undefined
      : simRun([
          "get_app_container",
          simulator,
          "org.reactjs.native.example.Boilerplate",
          "data",
        ]).stdout.trim();
    const bootPath = android
        ? "/data/user/0/com.boilerplate/no_backup/foundation-boot/state.json"
        : path.join(
            container,
            "Library/Application Support/foundation-boot/state.json",
          ),
      sharedRoot = android
        ? "/data/user/0/com.boilerplate/files/foundation"
        : path.join(container, "Library/Application Support/foundation"),
      comboPath = `${sharedRoot}/pointers/release-combos/${scopeKey}.json`,
      reportPath = `${sharedRoot}/staging/upgrade-diagnostic-report.json`;
    const nativeRead = async (file, optional = false) => {
      if (android) {
        const type = checkedAndroidProbe(
          adbRun(androidFileProbeArguments(file), true),
        );
        if (type === "missing") {
          ensure(optional, "native-file-missing");
          return null;
        }
        const bytes = adbRun(["shell", "-T", "cat", file], false, true).stdout;
        checkedAndroidStat(
          adbRun(androidStatArguments(file)).stdout,
          bytes.length,
        );
        return String(bytes);
      }
      try {
        const stat = await lstat(file);
        ensure(
          stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1048576,
          "native-ledger-file-rejected",
        );
        return await readFile(file, "utf8");
      } catch (e) {
        if (optional && e.code === "ENOENT") return null;
        throw e;
      }
    };
    const saveRaw = (name, data) =>
      writeFile(path.join(destination, name), data, {
        flag: "wx",
        mode: 0o600,
      });
    const health = async () => {
      const r = await fetch(
        `${fixture.origin}/v1/apps/${fixture.scope.appId}/environments/${fixture.scope.environment}/channels/${fixture.scope.channel}/health`,
        {
          headers: { authorization: `Bearer ${access.token}` },
          signal: AbortSignal.timeout(5000),
          redirect: "error",
        },
      );
      ensure(r.ok, "service-health-read-failed");
      return await r.json();
    };
    result = await runAcceptance(options, {
      now: Date.now,
      monotonicNow: () => performance.now(),
      sampleObservationClock: async () => {
        const hostBefore = Date.now();
        const epoch = android
          ? adbRun(["shell", "date", "+%s%3N"]).stdout
          : String(Date.now());
        return observationClockSample(
          options.platform,
          epoch,
          hostBefore,
          Date.now(),
        );
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      readLedgers: async () => [
        await nativeRead(bootPath),
        await nativeRead(comboPath, true),
      ],
      report: async () => {
        const raw = await nativeRead(reportPath, true);
        return raw ? JSON.parse(raw) : null;
      },
      health,
      saveRaw,
      save: (name, data) =>
        saveRaw(name + ".json", JSON.stringify(data, null, 2) + "\n"),
      stop: async () => {
        if (android) adbRun(["shell", "am", "force-stop", "com.boilerplate"]);
        else {
          const r = simRun(
            ["terminate", simulator, "org.reactjs.native.example.Boilerplate"],
            true,
          );
          if (r.status !== 0)
            ensure(
              !r.error && /not running|No such process/i.test(String(r.stderr)),
              "simulator-stop-failed",
            );
        }
      },
      launch: async () => {
        if (android) {
          for (const port of [9500, 9501, 9800, 9801, 9900, 9901])
            adbRun(["reverse", `tcp:${port}`, `tcp:${port}`]);
          adbRun([
            "shell",
            "am",
            "start",
            "-W",
            "-n",
            "com.boilerplate/.MainActivity",
            "--es",
            "foundation.diagnostic",
            "upgrade",
          ]);
        } else
          simRun([
            "launch",
            simulator,
            "org.reactjs.native.example.Boilerplate",
            "-FoundationDiagnostic",
            "upgrade",
          ]);
      },
      capture: async () => {
        if (android) {
          adbRun([
            "shell",
            "uiautomator",
            "dump",
            "/sdcard/foundation-upgrade-acceptance.xml",
          ]);
          const xml = adbRun([
            "shell",
            "-T",
            "cat",
            "/sdcard/foundation-upgrade-acceptance.xml",
          ]).stdout;
          await saveRaw("view.xml", xml);
          await saveRaw(
            "screen.png",
            adbRun(["exec-out", "screencap", "-p"], false, true).stdout,
          );
          return xml;
        }
        simRun([
          "io",
          simulator,
          "screenshot",
          path.join(destination, "screen.png"),
        ]);
        return null;
      },
    });
  } catch (error) {
    result = {
      passed: false,
      platform: options.platform,
      mode: options.mode,
      errorCode: /^[A-Za-z0-9._-]{1,128}$/.test(error.code ?? "")
        ? error.code
        : "acceptance-failed",
      evidence: options.output,
      metadataReset: false,
      startedAtHost: error.startedAtHost,
      observationStartedAtNative: error.observationStartedAtNative,
      clockEvidence: error.clockEvidence,
    };
  } finally {
    await rm(lock, { recursive: true });
  }
  await writeFile(
    path.join(destination, "report.json"),
    JSON.stringify(result, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(JSON.stringify(result));
  process.exitCode = result.passed ? 0 : 1;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch(() => {
    console.error(
      "Host upgrade acceptance did not complete; inspect the owned evidence directory.",
    );
    process.exitCode = 1;
  });
