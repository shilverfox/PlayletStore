import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rmdir,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateConnectivity } from "../foundation-connectivity/src/index.ts";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const REPORT = "staging/connectivity-diagnostic-report.json";
const ANDROID_PATH = `/data/user/0/com.boilerplate/files/foundation/${REPORT}`;
const SETTING_NAMES = ["airplane_mode_on", "wifi_on", "mobile_data"];
const fail = (code) => {
  throw Object.assign(new Error(code), { code });
};
const ensure = (test, code) => {
  if (!test) fail(code);
};
const exact = (value, keys, code) => {
  ensure(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join("|") === [...keys].sort().join("|"),
    code,
  );
};
const integer = (value, min, max, code) => {
  ensure(Number.isSafeInteger(value) && value >= min && value <= max, code);
  return value;
};
const sha = (value) => createHash("sha256").update(value).digest("hex");
const stateText = (value) =>
  JSON.stringify(
    Object.keys(value)
      .sort()
      .map((key) => value[key]),
  );

export function parseArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    ensure(
      [
        "--platform",
        "--output",
        "--android-toggle-network",
        "--max-age-ms",
        "--timeout-ms",
      ].includes(name) && !Object.hasOwn(values, name),
      "invalid-arguments",
    );
    if (name === "--android-toggle-network") values[name] = true;
    else {
      ensure(
        typeof args[i + 1] === "string" && !args[i + 1].startsWith("--"),
        "missing-argument-value",
      );
      values[name] = args[++i];
    }
  }
  ensure(
    ["android", "ios"].includes(values["--platform"]),
    "platform-required",
  );
  artifactName(values["--output"]);
  ensure(
    !(values["--android-toggle-network"] && values["--platform"] !== "android"),
    "ios-network-mutation-forbidden",
  );
  const number = (key, fallback, maximum) => {
    ensure(
      values[key] === undefined || /^[0-9]+$/.test(values[key]),
      "invalid-duration",
    );
    return integer(
      values[key] === undefined ? fallback : Number(values[key]),
      1,
      maximum,
      "invalid-duration",
    );
  };
  return {
    platform: values["--platform"],
    output: values["--output"],
    toggle: values["--android-toggle-network"] === true,
    maxAgeMs: number("--max-age-ms", 90_000, 300_000),
    timeoutMs: number("--timeout-ms", 15_000, 60_000),
  };
}
function artifactName(value) {
  ensure(
    typeof value === "string" &&
      /^artifacts\/[a-z0-9._/-]+$/.test(value) &&
      value.split("/").every((p) => p && p !== "." && p !== ".."),
    "invalid-output-path",
  );
}
function state(value, platform) {
  let parsed;
  try {
    parsed = validateConnectivity(value);
  } catch {
    fail("invalid-connectivity-state");
  }
  if (platform === "android") {
    ensure(parsed.constrained === null, "android-constrained-not-implemented");
    if (parsed.connection === "unknown")
      ensure(
        parsed.type === "unknown" &&
          parsed.validated === "unknown" &&
          parsed.expensive === null,
        "android-unknown-definition-mismatch",
      );
    else if (parsed.connection === "disconnected")
      ensure(
        parsed.type === "none" &&
          parsed.validated === "no" &&
          parsed.expensive === null,
        "android-disconnected-definition-mismatch",
      );
    else
      ensure(
        !["none", "unknown"].includes(parsed.type) &&
          ["yes", "no"].includes(parsed.validated) &&
          typeof parsed.expensive === "boolean",
        "android-connected-definition-mismatch",
      );
  } else {
    ensure(
      parsed.validated === "unknown" && parsed.type !== "vpn",
      "ios-path-definition-mismatch",
    );
    if (parsed.sequence === 0)
      ensure(
        parsed.connection === "unknown" &&
          parsed.type === "unknown" &&
          parsed.expensive === null &&
          parsed.constrained === null,
        "ios-initial-definition-mismatch",
      );
    else {
      ensure(
        typeof parsed.expensive === "boolean" &&
          typeof parsed.constrained === "boolean",
        "ios-path-flags-missing",
      );
      ensure(
        parsed.connection === "unknown"
          ? parsed.type === "unknown"
          : parsed.connection === "disconnected"
            ? parsed.type === "none"
            : !["none", "unknown"].includes(parsed.type),
        "ios-path-type-mismatch",
      );
    }
  }
  return parsed;
}

/** Exact native schema, not a transport reachability or a synthesized UI claim. */
export function validateReport(
  value,
  { platform, now = Date.now(), maxAgeMs = 90_000 },
) {
  exact(
    value,
    [
      "completed",
      "history",
      "observation",
      "observedAt",
      "platform",
      "schemaVersion",
      "serverReachabilityClaim",
    ],
    "invalid-native-report",
  );
  ensure(
    value.platform === platform &&
      value.schemaVersion === 1 &&
      value.serverReachabilityClaim === false &&
      typeof value.completed === "boolean",
    "native-report-target-mismatch",
  );
  integer(value.observedAt, 1, Number.MAX_SAFE_INTEGER, "invalid-observed-at");
  ensure(value.observedAt <= now + 5000, "future-native-report");
  ensure(now - value.observedAt <= maxAgeMs, "stale-native-report");
  ensure(
    Array.isArray(value.history) && value.history.length <= 128,
    "invalid-native-history",
  );
  let realm,
    priorSequence = -1,
    priorTime = 0;
  for (const row of value.history) {
    exact(row, ["observedAt", "state"], "invalid-native-history-row");
    integer(row.observedAt, 1, value.observedAt, "invalid-history-time");
    ensure(row.observedAt >= priorTime, "history-time-regression");
    const s = state(row.state, platform);
    realm ??= s.realmId;
    ensure(
      s.realmId === realm && s.sequence > priorSequence,
      "native-realm-or-sequence-regression",
    );
    priorSequence = s.sequence;
    priorTime = row.observedAt;
  }
  if (value.observation?.kind === "closed") {
    exact(value.observation, ["kind", "reason"], "invalid-observation");
    ensure(
      value.completed === false &&
        ["disposed", "unavailable", "invalid"].includes(
          value.observation.reason,
        ),
      "invalid-closed-observation",
    );
    fail(`native-observer-closed-${value.observation.reason}`);
  }
  exact(value.observation, ["kind", "state"], "invalid-observation");
  ensure(value.history.length > 0, "state-history-required");
  ensure(
    value.completed === true && value.observation.kind === "state",
    "incomplete-native-report",
  );
  const current = state(value.observation.state, platform),
    last = value.history.at(-1);
  ensure(
    stateText(current) === stateText(state(last.state, platform)),
    "observation-history-mismatch",
  );
  // State parser freezes a copy; retain exact original report for device evidence.
  return { report: value, current };
}

/** Duplicate reads are allowed; same-sequence changed content and any reset reject. */
export function validateProgress(previous, next) {
  ensure(
    next.current.realmId === previous.current.realmId,
    "device-realm-replaced",
  );
  ensure(
    next.current.sequence >= previous.current.sequence,
    "device-sequence-regressed",
  );
  if (next.current.sequence === previous.current.sequence)
    ensure(
      stateText(next.current) === stateText(previous.current),
      "same-sequence-state-changed",
    );
  const seen = new Map(
    previous.report.history.map((row) => [
      row.state.sequence,
      stateText(row.state),
    ]),
  );
  for (const row of next.report.history)
    if (seen.has(row.state.sequence))
      ensure(
        seen.get(row.state.sequence) === stateText(row.state),
        "history-state-rewritten",
      );
}
export function validateSettings(raw) {
  exact(raw, SETTING_NAMES, "invalid-os-settings");
  const normalized = {};
  for (const name of SETTING_NAMES) {
    ensure(
      typeof raw[name] === "string" && /^[01]\r?\n?$/.test(raw[name]),
      "unsupported-original-os-setting",
    );
    normalized[name] = Number(raw[name].trim());
  }
  return normalized;
}

export async function runAcceptance(options, io) {
  ensure(
    options.platform === io.platform &&
      (!options.toggle || io.platform === "android"),
    "adapter-target-mismatch",
  );
  const now = io.now ?? Date.now,
    wait =
      io.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const evidence = {
    schemaVersion: 1,
    platform: options.platform,
    mode: options.toggle ? "android-os-toggle" : "observe-only",
    startedAt: now(),
    completed: false,
    passed: false,
    serverReachabilityClaim: false,
    transitions: [],
    commands: [],
    restored: null,
  };
  const save = async () => {
    await io.save?.(evidence);
  };
  let latest,
    original,
    mutationAttempted = false,
    restored = false;
  const check = () => {
    if (io.signal?.aborted) fail("cancelled");
  };
  const read = async () => {
    check();
    const next = validateReport(await io.readReport(), {
      platform: options.platform,
      now: now(),
      maxAgeMs: options.maxAgeMs,
    });
    if (latest) validateProgress(latest, next);
    latest = next;
    return next;
  };
  const waitFor = async (connection, afterSequence, afterTime) => {
    const deadline = now() + options.timeoutMs;
    while (now() <= deadline) {
      const next = await read();
      if (
        next.current.connection === connection &&
        next.current.sequence > afterSequence &&
        next.report.observedAt >= afterTime
      )
        return next;
      await wait(250);
    }
    fail(`os-${connection}-callback-not-observed`);
  };
  const command = async (name, value, restoring = false) => {
    if (!restoring) check();
    const record = {
      name,
      value,
      restoring,
      observedAt: now(),
      completed: false,
    };
    evidence.commands.push(record);
    if (restoring) {
      try {
        await save();
      } catch {
        /* Evidence failure cannot prevent OS restoration. */
      }
    } else await save();
    try {
      await io.setSetting(name, value);
      record.completed = true;
    } catch {
      record.errorCode = "os-command-failed";
      fail("os-command-failed");
    } finally {
      if (restoring) {
        try {
          await save();
        } catch {
          /* Continue independent restores. */
        }
      } else await save();
    }
  };
  const restore = async () => {
    const errors = [];
    for (const name of SETTING_NAMES) {
      try {
        await command(name, original.normalized[name], true);
      } catch {
        errors.push(name);
      }
    }
    let actual;
    try {
      const raw = await io.readSettings();
      actual = { raw, normalized: validateSettings(raw) };
      for (const name of SETTING_NAMES)
        if (actual.normalized[name] !== original.normalized[name])
          errors.push(name);
    } catch {
      errors.push("readback");
    }
    restored = errors.length === 0;
    evidence.restored = {
      settingsVerified: restored,
      failed: [...new Set(errors)],
      actual,
    };
    await save();
    if (!restored) fail("original-os-settings-restoration-unconfirmed");
  };
  try {
    await save();
    const first = await read();
    evidence.initialReport = first.report;
    ensure(first.current.connection !== "unknown", "os-current-state-unknown");
    evidence.transitions.push({
      phase: "initial",
      state: first.current,
      observedAt: first.report.observedAt,
    });
    await save();
    if (options.toggle) {
      ensure(
        first.current.connection === "connected",
        "initial-os-connected-required",
      );
      const raw = await io.readSettings();
      original = { raw, normalized: validateSettings(raw) };
      evidence.originalSettings = original;
      await save(); // Durable before ANY mutation.
      await io.checkToggleSupport?.();
      const offlineStartedAt = now();
      mutationAttempted = true;
      await command("airplane_mode_on", 1);
      await command("wifi_on", 0);
      await command("mobile_data", 0);
      const disconnected = await waitFor(
        "disconnected",
        first.current.sequence,
        offlineStartedAt,
      );
      evidence.disconnectedReport = disconnected.report;
      evidence.transitions.push({
        phase: "disconnected",
        state: disconnected.current,
        observedAt: disconnected.report.observedAt,
      });
      await save();
      const restorationAt = now();
      await restore();
      const connected = await waitFor(
        "connected",
        disconnected.current.sequence,
        restorationAt,
      );
      evidence.restoredReport = connected.report;
      evidence.transitions.push({
        phase: "restored-connected",
        state: connected.current,
        observedAt: connected.report.observedAt,
      });
    }
    evidence.finalReport = latest.report;
    evidence.completed = true;
    evidence.passed = true;
  } catch (error) {
    evidence.errorCode =
      typeof error?.code === "string" && /^[a-z][a-z0-9-]+$/.test(error.code)
        ? error.code
        : "acceptance-failed";
  } finally {
    // Partial command failure is still a mutation attempt. Restore independently
    // even after timeout, realm reset, malformed callback or cancellation.
    if (mutationAttempted && !restored) {
      try {
        await restore();
      } catch {
        evidence.restoreErrorCode =
          "original-os-settings-restoration-unconfirmed";
        evidence.passed = false;
      }
    }
    evidence.finishedAt = now();
    await save();
  }
  return evidence;
}

function osCommand(program, args) {
  const result = spawnSync(program, args, {
    encoding: "utf8",
    timeout: 20_000,
    maxBuffer: 524_288,
  });
  ensure(
    !result.error &&
      !result.signal &&
      result.status === 0 &&
      !result.stderr.trim(),
    "os-command-failed",
  );
  return result.stdout;
}
async function createDeviceIO(platform) {
  if (platform === "ios") {
    const simulator = process.env.FOUNDATION_IOS_SIMULATOR ?? "booted";
    ensure(
      simulator === "booted" || /^[a-fA-F0-9-]{36}$/.test(simulator),
      "invalid-ios-simulator",
    );
    const container = osCommand("xcrun", [
      "simctl",
      "get_app_container",
      simulator,
      "org.reactjs.native.example.Boilerplate",
      "data",
    ]).trim();
    ensure(path.isAbsolute(container), "invalid-ios-container");
    const file = path.join(
      container,
      "Library/Application Support/foundation",
      REPORT,
    );
    return {
      platform,
      device: simulator,
      async readReport() {
        const info = await lstat(file);
        ensure(
          info.isFile() && !info.isSymbolicLink() && info.size <= 524_288,
          "native-report-file-invalid",
        );
        return JSON.parse(await readFile(file, "utf8"));
      },
    };
  }
  const adb =
    process.env.FOUNDATION_ADB ??
    "/Users/lee/Library/Android/sdk/platform-tools/adb";
  ensure(path.isAbsolute(adb), "invalid-adb-path");
  let serial = process.env.FOUNDATION_ANDROID_SERIAL;
  if (!serial) {
    const devices = osCommand(adb, ["devices"])
      .split("\n")
      .slice(1)
      .map((row) => row.trim().split(/\s+/))
      .filter((parts) => parts[1] === "device");
    ensure(devices.length === 1, "single-android-device-required");
    serial = devices[0][0];
  }
  ensure(/^[A-Za-z0-9._:-]{1,128}$/.test(serial), "invalid-android-serial");
  const shell = (...args) =>
    osCommand(adb, ["-s", serial, "shell", "-T", ...args]);
  return {
    platform,
    device: serial,
    async readReport() {
      shell(
        `test ! -L '${ANDROID_PATH}' && test -f '${ANDROID_PATH}' && test -r '${ANDROID_PATH}'`,
      );
      // adb exec-out cat may return exit0 for missing-file stderr. shell -T +
      // reliable typed existence probe + strict JSON are deliberately required.
      return JSON.parse(shell("cat", ANDROID_PATH));
    },
    async readSettings() {
      return Object.fromEntries(
        SETTING_NAMES.map((name) => [
          name,
          shell("settings", "get", "global", name),
        ]),
      );
    },
    async checkToggleSupport() {
      const current = shell("cmd", "connectivity", "airplane-mode").trim();
      ensure(
        ["enabled", "disabled"].includes(current),
        "android-airplane-command-unsupported",
      );
      const currentRaw = await this.readSettings();
      ensure(
        (current === "enabled" ? 1 : 0) ===
          validateSettings(currentRaw).airplane_mode_on,
        "android-airplane-query-mismatch",
      );
    },
    async setSetting(name, value) {
      ensure(
        SETTING_NAMES.includes(name) && [0, 1].includes(value),
        "invalid-setting-command",
      );
      const result =
        name === "airplane_mode_on"
          ? shell(
              "cmd",
              "connectivity",
              "airplane-mode",
              value ? "enable" : "disable",
            )
          : shell(
              "svc",
              name === "wifi_on" ? "wifi" : "data",
              value ? "enable" : "disable",
            );
      ensure(
        !result.trim() || /^(Success|OK|true)$/i.test(result.trim()),
        "android-setting-command-unrecognized",
      );
    },
  };
}
async function directory(relative) {
  artifactName(relative);
  let current = root;
  for (const segment of relative.split("/")) {
    current = path.join(current, segment);
    try {
      const info = await lstat(current);
      ensure(
        info.isDirectory() && !info.isSymbolicLink(),
        "artifact-directory-type-rejected",
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await mkdir(current, { mode: 0o700 });
    }
  }
  return current;
}
async function main() {
  const options = parseArguments(process.argv.slice(2));
  const parent = await directory(options.output);
  const runName = `run-${Date.now()}-${randomUUID()}`,
    destination = path.join(parent, runName);
  await mkdir(destination, { mode: 0o700 });
  let originalSaved = false;
  const save = async (value) => {
    if (value.originalSettings && !originalSaved) {
      await writeFile(
        path.join(destination, "original-settings.json"),
        JSON.stringify(value.originalSettings, null, 2) + "\n",
        { mode: 0o600, flag: "wx" },
      );
      originalSaved = true;
    }
    const temporary = path.join(destination, `report-${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    await rename(temporary, path.join(destination, "report.json"));
  };
  const abort = new AbortController(),
    onSignal = () => abort.abort();
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let evidence, lockPath;
  try {
    const io = await createDeviceIO(options.platform);
    if (options.toggle) {
      lockPath = path.join(
        await directory("artifacts/connectivity-locks"),
        `android-${sha(io.device).slice(0, 24)}`,
      );
      try {
        await mkdir(lockPath, { mode: 0o700 });
      } catch {
        lockPath = null;
        fail("android-network-acceptance-already-running-or-stale-lock");
      }
    }
    io.save = save;
    io.signal = abort.signal;
    evidence = await runAcceptance(options, io);
  } catch (error) {
    evidence = {
      schemaVersion: 1,
      platform: options.platform,
      mode: options.toggle ? "android-os-toggle" : "observe-only",
      completed: false,
      passed: false,
      serverReachabilityClaim: false,
      errorCode: /^[a-z][a-z0-9-]+$/.test(error?.code ?? "")
        ? error.code
        : "acceptance-startup-failed",
    };
    await save(evidence);
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    if (lockPath) await rmdir(lockPath);
  }
  console.log(
    JSON.stringify({
      platform: options.platform,
      mode: evidence.mode,
      passed: evidence.passed,
      serverReachabilityClaim: false,
      errorCode: evidence.errorCode,
      restoreErrorCode: evidence.restoreErrorCode,
      output: `${options.output}/${runName}`,
    }),
  );
  process.exitCode = evidence.passed ? 0 : 1;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(
      JSON.stringify({
        passed: false,
        errorCode: /^[a-z][a-z0-9-]+$/.test(error?.code ?? "")
          ? error.code
          : "acceptance-startup-failed",
        serverReachabilityClaim: false,
      }),
    );
    process.exitCode = 1;
  });
