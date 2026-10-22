import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../foundation-module-runtime/src/index.ts";
import { validatePublicSessionV2 } from "../foundation-session/src/fenced-v2.ts";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const MAX_BYTES = 1_048_576;
const APP = {
  android: "com.boilerplate",
  ios: "org.reactjs.native.example.Boilerplate",
};
const HASH = /^[a-f0-9]{64}$/;
const NAME = /^managed-session-([a-f0-9]{64})-([1-9][0-9]*)\.json$/;
export const MANAGED_HOST_CHECKS = Object.freeze([
  "native-internal-tools",
  "observer-active",
  "managed-admission-current",
  "public-snapshot-ready",
  "fenceCurrent",
  "identityMatches",
  "live",
  "networkBound",
  "queryBound",
]);
const RESOURCE_KEYS = [
  "fenceCurrent",
  "identityMatches",
  "live",
  "networkBound",
  "queryBound",
];
const ensure = (ok, code) => {
  if (!ok) throw Object.assign(Error(code), { code });
};
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const id = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 256 &&
  !/[\x00-\x1f\x7f]/.test(value);
const hash = (value) => createHash("sha256").update(value).digest("hex");
function exact(value, keys, code = "managed-object-invalid") {
  ensure(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join(",") === [...keys].sort().join(","),
    code,
  );
  return value;
}
export function parseArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    ensure(
      ["--platform", "--output"].includes(args[i]) &&
        typeof args[i + 1] === "string" &&
        !Object.hasOwn(values, args[i]),
      "invalid-arguments",
    );
    values[args[i]] = args[i + 1];
  }
  ensure(
    Object.keys(values).length === 2 &&
      ["android", "ios"].includes(values["--platform"]),
    "platform-required",
  );
  const output = values["--output"];
  ensure(
    typeof output === "string" &&
      /^artifacts\/[a-z0-9._/-]+$/.test(output) &&
      output.split("/").every((x) => x && x !== "." && x !== ".."),
    "invalid-artifact-path",
  );
  return { platform: values["--platform"], output };
}
export function resolveTarget(platform, env = process.env) {
  ensure(["android", "ios"].includes(platform), "platform-required");
  const value =
    platform === "android"
      ? (env.FOUNDATION_ANDROID_SERIAL ?? env.ANDROID_SERIAL ?? "emulator-5554")
      : env.FOUNDATION_IOS_SIMULATOR;
  ensure(
    typeof value === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value),
    "explicit-native-target-required",
  );
  return value;
}
export function launchArguments(platform, target) {
  ensure(["android", "ios"].includes(platform), "platform-required");
  ensure(
    id(target) && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(target),
    "invalid-native-target",
  );
  return platform === "android"
    ? [
        "-s",
        target,
        "shell",
        "am",
        "start",
        "-W",
        "-n",
        APP.android + "/.MainActivity",
        "--es",
        "foundation.hostProfile",
        "internal-tools",
        "--es",
        "foundation.diagnostic",
        "all",
      ]
    : [
        "simctl",
        "launch",
        target,
        APP.ios,
        "-FoundationHostProfile",
        "internal-tools",
        "-FoundationDiagnostic",
        "all",
      ];
}
/** simctl returns POSIX ESRCH (3) when the exact installed bundle is already stopped. */
export function iosStopSucceeded(result) {
  if (result.error) return false;
  if (result.status === 0) return true;
  if (result.status !== 3 || typeof result.stderr !== "string") return false;
  const domains = [
    ...result.stderr.matchAll(/\(domain=([^,()]+),\s*code=([0-9]+)\)/g),
  ];
  const bundles = [
    ...result.stderr.matchAll(
      /Simulator device failed to terminate ([A-Za-z0-9_.-]+)\./g,
    ),
  ];
  return (
    domains.length > 0 &&
    domains.every(
      (match) => match[1] === "NSPOSIXErrorDomain" && match[2] === "3",
    ) &&
    bundles.length === 1 &&
    bundles[0][1] === APP.ios &&
    /(?:^|[\r\n])(?:\s*)found nothing to terminate(?:[.\s]*)(?:$|[\r\n])/i.test(
      result.stderr,
    )
  );
}
export function observationName(report) {
  return (
    "managed-session-" +
    hash(canonicalJson(report.observerScope)) +
    "-" +
    String(report.sequence) +
    ".json"
  );
}
/** Strict public observation validation; this cannot verify native MAC or decrypt Session credentials. */
export function validateManagedSessionReport(
  report,
  {
    platform,
    startedAt,
    now = Date.now(),
    filename,
    nativeBootId,
    nativeBootStartedAt,
    seenStates,
  } = {},
) {
  exact(report, [
    "boundaries",
    "checks",
    "completed",
    "observedAt",
    "observerScope",
    "phase",
    "platform",
    "profile",
    "protocol",
    "resources",
    "schemaVersion",
    "sequence",
    "snapshot",
  ]);
  ensure(
    report.schemaVersion === 1 &&
      report.protocol === "managed-session-readonly-v1" &&
      report.profile === "internal-tools" &&
      report.platform === platform,
    "managed-report-scope",
  );
  ensure(
    integer(startedAt) &&
      integer(now) &&
      integer(report.observedAt) &&
      report.observedAt >= startedAt &&
      report.observedAt <= now,
    "managed-report-stale",
  );
  ensure(
    integer(report.sequence) &&
      report.sequence > 0 &&
      typeof filename === "string" &&
      NAME.test(filename) &&
      observationName(report) === filename,
    "managed-report-name",
  );
  exact(report.observerScope, ["bootId", "realmId"]);
  ensure(
    id(report.observerScope.bootId) &&
      id(report.observerScope.realmId) &&
      report.observerScope.bootId === nativeBootId,
    "managed-report-native-boot",
  );
  exact(report.boundaries, [
    "nativeCAS",
    "nativeSessionMutation",
    "readonly",
    "uniqueSnapshot",
  ]);
  ensure(
    report.boundaries.nativeCAS === false &&
      report.boundaries.nativeSessionMutation === false &&
      report.boundaries.readonly === true &&
      report.boundaries.uniqueSnapshot === true,
    "managed-report-boundaries",
  );
  if (nativeBootStartedAt !== undefined)
    ensure(
      report.observedAt >= nativeBootStartedAt,
      "managed-report-before-native-boot",
    );
  ensure(
    report.completed === true && report.phase === "completed",
    "managed-report-not-completed",
  );
  ensure(
    Array.isArray(report.checks) &&
      report.checks.length === MANAGED_HOST_CHECKS.length,
    "managed-report-checks",
  );
  const names = new Set();
  for (const row of report.checks) {
    exact(row, ["id", "passed"]);
    ensure(
      MANAGED_HOST_CHECKS.includes(row.id) &&
        row.passed === true &&
        !names.has(row.id),
      "managed-report-checks",
    );
    names.add(row.id);
  }
  exact(report.resources, RESOURCE_KEYS);
  ensure(
    RESOURCE_KEYS.every((k) => report.resources[k] === true),
    "managed-report-resources",
  );
  exact(report.snapshot, ["identityKey", "session", "status"]);
  ensure(
    report.snapshot.status === "ready",
    "managed-report-session-not-ready",
  );
  let state;
  try {
    state = validatePublicSessionV2(report.snapshot.session);
  } catch {
    ensure(false, "managed-report-public-state");
  }
  ensure(
    state.cleanupPending === false &&
      ["anonymous", "authenticated"].includes(state.phase) &&
      state.fence.revision >= 1 &&
      ["development", "staging", "production"].includes(
        state.fence.environment,
      ) &&
      state.fence.bootId === report.observerScope.bootId &&
      state.fence.realmId === report.observerScope.realmId,
    "managed-report-session-scope",
  );
  ensure(
    state.phase === "anonymous"
      ? state.accountId === null && state.expiresAt === null
      : id(state.accountId) &&
          integer(state.expiresAt) &&
          state.expiresAt > now,
    "managed-report-auth-expired",
  );
  const key = JSON.stringify([
    state.fence.installation,
    APP[platform],
    state.fence.environment,
    state.accountId,
    state.fence.generation,
  ]);
  ensure(report.snapshot.identityKey === key, "managed-report-identity-key");
  const stateKey = hash(
    canonicalJson({
      checks: [...report.checks].sort((a, b) => a.id.localeCompare(b.id)),
      completed: report.completed,
      phase: report.phase,
      resources: report.resources,
      snapshot: report.snapshot,
    }),
  );
  if (seenStates) {
    ensure(!seenStates.has(stateKey), "managed-report-duplicate-state");
    seenStates.add(stateKey);
  }
  return {
    reportSha256: hash(canonicalJson(report)),
    stateKey,
    bootId: state.fence.bootId,
    realmId: state.fence.realmId,
    sequence: report.sequence,
    identityKey: key,
    phase: state.phase,
  };
}
export function nativeBootEvidence(raw, { startedAt, previousBootId } = {}) {
  ensure(
    Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= MAX_BYTES,
    "native-boot-size",
  );
  let state;
  try {
    const outer = exact(JSON.parse(String(raw)), ["payload", "tag"]);
    ensure(
      typeof outer.payload === "string" &&
        typeof outer.tag === "string" &&
        /^[A-Za-z0-9+/]{43}=$/.test(outer.tag),
      "native-boot-envelope",
    );
    state = JSON.parse(outer.payload);
  } catch (error) {
    ensure(false, error.code ?? "native-boot-envelope");
  }
  ensure(
    state.schemaVersion === 1 &&
      id(state.bootId) &&
      integer(state.startedAt) &&
      integer(state.revision) &&
      typeof state.hostPending === "boolean" &&
      integer(state.hostFailures),
    "native-boot-state",
  );
  if (startedAt !== undefined)
    ensure(
      state.startedAt >= startedAt &&
        state.bootId !== previousBootId &&
        state.hostPending === false &&
        state.hostFailures < 3,
      "native-boot-not-fresh-ready",
    );
  return {
    kind: "native-boot-envelope-hash",
    sha256: hash(raw),
    size: raw.length,
    publicBootId: state.bootId,
    publicStartedAt: state.startedAt,
    externalMacVerification: false,
  };
}
export function sessionCipherEvidence(platform, raw, report) {
  ensure(
    Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= MAX_BYTES,
    "session-evidence-size",
  );
  if (platform === "android") {
    ensure(raw.length >= 29 && raw[0] === 2, "session-cipher-format");
    return {
      kind: "raw-session-cipher-sha256",
      sha256: hash(raw),
      size: raw.length,
      decrypted: false,
      externalMacVerification: false,
    };
  }
  let anchor;
  try {
    const outer = exact(JSON.parse(String(raw)), ["payload", "tag"]);
    anchor = exact(outer.payload, [
      "formatVersion",
      "installation",
      "revision",
      "digest",
      "phase",
    ]);
    ensure(
      typeof outer.tag === "string" && /^[A-Za-z0-9+/]{43}=$/.test(outer.tag),
      "session-anchor-envelope",
    );
  } catch (error) {
    ensure(false, error.code ?? "session-anchor-envelope");
  }
  const fence = report.snapshot.session.fence;
  ensure(
    anchor.formatVersion === 2 &&
      anchor.phase === "committed" &&
      integer(anchor.revision) &&
      anchor.revision === fence.revision &&
      anchor.installation === fence.installation &&
      HASH.test(anchor.digest),
    "session-anchor-scope",
  );
  return {
    kind: "session-anchor-sha256",
    sha256: hash(raw),
    size: raw.length,
    claimedCipherDigest: anchor.digest,
    rawCipherAvailable: false,
    rawCipherReason:
      "iOS Session cipher is in Keychain; no independent Keychain read was performed",
    decrypted: false,
    externalMacVerification: false,
  };
}
/** Epoch samples are never interchanged with the host deadline clock. */
export function observationClockSample(
  platform,
  rawEpoch,
  hostBefore,
  hostAfter,
) {
  ensure(["android", "ios"].includes(platform), "clock-platform");
  ensure(
    integer(hostBefore) && integer(hostAfter) && hostAfter >= hostBefore,
    "host-clock-invalid",
  );
  const text = String(rawEpoch).trim();
  ensure(
    typeof rawEpoch === "number"
      ? integer(rawEpoch)
      : platform === "android"
        ? /^[0-9]{13}$/.test(text)
        : /^[0-9]+$/.test(text),
    "native-clock-milliseconds-unsupported",
  );
  const nativeEpoch = Number(text);
  ensure(integer(nativeEpoch), "native-clock-invalid");
  return {
    domain:
      platform === "android"
        ? "android-device-epoch"
        : "ios-simulator-host-epoch",
    source:
      platform === "android"
        ? "adb shell date +%s%3N"
        : "host Date.now for iOS Simulator",
    nativeEpoch,
    hostBefore,
    hostAfter,
    roundTripMilliseconds: hostAfter - hostBefore,
    offsetWindow: {
      lower: nativeEpoch - hostAfter,
      upper: nativeEpoch - hostBefore,
    },
  };
}
/** Executable orchestration boundary. Tests inject OS reads; production uses actual OS only. */
export async function runAcceptance(options, io) {
  const baseline = new Set(await io.listReports());
  let previousBootId;
  try {
    previousBootId = nativeBootEvidence(await io.readBoot()).publicBootId;
  } catch {
    /* A blocked legacy source is still launched without resetting it. */
  }
  await io.stop();
  const startedAt = io.now();
  const deadlineNow = io.monotonicNow ?? io.now;
  const startedAtMonotonic = deadlineNow();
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
  const observationStartedAtNative = await sampleClock();
  await io.launch();
  const deadline = startedAtMonotonic + 120000,
    seenFiles = new Map();
  let lastCode = "managed-report-timeout",
    selected;
  while (deadlineNow() < deadline) {
    const names = await io.listReports();
    ensure(names.length <= 4096, "managed-report-inventory-capacity");
    const candidates = [];
    let boot;
    try {
      boot = nativeBootEvidence(await io.readBoot(), {
        startedAt: observationStartedAtNative,
        previousBootId,
      });
    } catch (error) {
      lastCode = error.code ?? "native-boot-unavailable";
      await io.sleep(500);
      continue;
    }
    for (const filename of names) {
      if (baseline.has(filename)) continue;
      const bytes = await io.readReport(filename);
      const digest = hash(bytes);
      ensure(
        !seenFiles.has(filename) || seenFiles.get(filename) === digest,
        "managed-report-overwritten",
      );
      seenFiles.set(filename, digest);
      let report;
      try {
        report = JSON.parse(String(bytes));
      } catch {
        lastCode = "managed-report-json";
        continue;
      }
      if (
        report.observedAt < observationStartedAtNative ||
        report.observerScope?.bootId !== boot.publicBootId
      )
        continue;
      candidates.push({ filename, bytes, report });
    }
    candidates.sort(
      (a, b) => (a.report.sequence ?? 0) - (b.report.sequence ?? 0),
    );
    if (candidates.length) {
      const latest = candidates.at(-1);
      try {
        const observationNowNative = await sampleClock();
        const seenStates = new Set();
        for (const candidate of candidates.filter(
          (x) => x.report.completed === true,
        ))
          validateManagedSessionReport(candidate.report, {
            ...options,
            startedAt: observationStartedAtNative,
            now: observationNowNative,
            filename: candidate.filename,
            nativeBootId: boot.publicBootId,
            nativeBootStartedAt: boot.publicStartedAt,
            seenStates,
          });
        const facts = validateManagedSessionReport(latest.report, {
          ...options,
          startedAt: observationStartedAtNative,
          now: observationNowNative,
          filename: latest.filename,
          nativeBootId: boot.publicBootId,
          nativeBootStartedAt: boot.publicStartedAt,
        });
        const cipher = sessionCipherEvidence(
          options.platform,
          await io.readSessionEvidence(),
          latest.report,
        );
        ensure(
          candidates.every(
            (candidate) =>
              candidate.report.observerScope?.realmId === facts.realmId,
          ),
          "managed-report-mixed-realms",
        );
        selected = { ...latest, facts, boot, cipher };
        const capture = await io.capture();
        // Reject late blocked observations, a new boot/realm, and overwrites after capture.
        const afterNames = [];
        for (const name of (await io.listReports()).filter(
          (name) => !baseline.has(name),
        )) {
          const bytes = await io.readReport(name);
          let value;
          try {
            value = JSON.parse(String(bytes));
          } catch {
            ensure(false, "managed-report-changed-after-capture");
          }
          if (
            value.observedAt >= observationStartedAtNative &&
            value.observerScope?.bootId === boot.publicBootId
          )
            afterNames.push(name);
          if (seenFiles.has(name))
            ensure(
              hash(bytes) === seenFiles.get(name),
              "managed-report-overwritten",
            );
        }
        ensure(
          afterNames.length === candidates.length &&
            afterNames.every((name) => seenFiles.has(name)),
          "managed-report-changed-after-capture",
        );
        ensure(
          hash(await io.readReport(latest.filename)) === hash(latest.bytes),
          "managed-report-changed-after-capture",
        );
        const afterBoot = nativeBootEvidence(await io.readBoot(), {
          startedAt: observationStartedAtNative,
          previousBootId,
        });
        ensure(
          afterBoot.publicBootId === boot.publicBootId,
          "native-boot-changed-after-capture",
        );
        const afterObservationNowNative = await sampleClock();
        validateManagedSessionReport(latest.report, {
          ...options,
          startedAt: observationStartedAtNative,
          now: afterObservationNowNative,
          filename: latest.filename,
          nativeBootId: afterBoot.publicBootId,
          nativeBootStartedAt: afterBoot.publicStartedAt,
        });
        const finalCipher = sessionCipherEvidence(
          options.platform,
          await io.readSessionEvidence(),
          latest.report,
        );
        await io.save("report.json", latest.bytes);
        return {
          schemaVersion: 1,
          passed: true,
          platform: options.platform,
          profile: "internal-tools",
          protocol: "managed-session-readonly-v1",
          startedAt,
          startedAtHost: startedAt,
          observationStartedAtNative,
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
          completedAt: io.now(),
          report: latest.filename,
          reportSha256: hash(latest.bytes),
          checks: 9,
          nativeServiceBindingsObserved: true,
          nativeServiceOperationsIndependentlyVerified: false,
          evidence: options.output,
          capture,
          nativeBoot: afterBoot,
          sessionEvidence: finalCipher,
          scope: {
            bootId: facts.bootId,
            realmId: facts.realmId,
            identityKey: facts.identityKey,
          },
          boundaries: {
            jsObservation: true,
            nativeLedgerModifiedByCLI: false,
            metadataReset: false,
            installedByCLI: false,
            rawDiagnosticLaunched: false,
            syntheticUI: false,
            cameraVerified: false,
            accountRestoreVerified: false,
            productionAuthenticationVerified: false,
            independentKeychainVerification: false,
            externalMacVerification: false,
          },
        };
      } catch (error) {
        lastCode = error.code ?? "managed-report-rejected";
      }
    }
    await io.sleep(500);
  }
  await io.capture().catch(() => {});
  if (selected) await io.save("last-public-report.json", selected.bytes);
  throw Object.assign(Error("managed-host-acceptance-failed"), {
    code: lastCode,
    startedAt,
    startedAtHost: startedAt,
    observationStartedAtNative,
    clockEvidence: {
      deadlineDomain: io.monotonicNow ? "host-monotonic" : "host-epoch",
      samples: clockSamples,
    },
  });
}
function command(program, args, { optional = false, binary = false } = {}) {
  const result = spawnSync(program, args, {
    encoding: binary ? undefined : "utf8",
    timeout: 15000,
    maxBuffer: 8_388_608,
  });
  if (!optional)
    ensure(!result.error && result.status === 0, "os-command-failed");
  return result;
}
export async function createOutputDirectory(repository, relative) {
  parseArguments(["--platform", "android", "--output", relative]);
  let current = repository;
  const pieces = relative.split("/");
  for (let i = 0; i < pieces.length; i++) {
    current = path.join(current, pieces[i]);
    try {
      const st = await lstat(current);
      ensure(
        !st.isSymbolicLink() && st.isDirectory(),
        "artifact-path-rejected",
      );
      ensure(i !== pieces.length - 1, "artifact-output-already-exists");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await mkdir(current, { mode: 0o700 });
    }
  }
  return current;
}
async function main() {
  const options = parseArguments(process.argv.slice(2)),
    target = resolveTarget(options.platform),
    destination = await createOutputDirectory(ROOT, options.output),
    android = options.platform === "android";
  const adb =
    process.env.FOUNDATION_ADB ??
    (process.env.ANDROID_HOME
      ? path.join(process.env.ANDROID_HOME, "platform-tools/adb")
      : path.join(os.homedir(), "Library/Android/sdk/platform-tools/adb"));
  const adbRun = (args, opts) => command(adb, ["-s", target, ...args], opts),
    simRun = (args, opts) => command("xcrun", ["simctl", ...args], opts);
  let container;
  if (!android) {
    container = simRun([
      "get_app_container",
      target,
      APP.ios,
      "data",
    ]).stdout.trim();
    ensure(path.isAbsolute(container), "invalid-ios-container");
  }
  const base = android
    ? "/data/user/0/" + APP.android
    : path.join(container, "Library/Application Support");
  const storage = android
    ? base + "/files/foundation"
    : path.join(base, "foundation");
  const bootFile = android
    ? base + "/no_backup/foundation-boot/state.json"
    : path.join(base, "foundation-boot/state.json");
  const cipherFile = android
    ? base + "/no_backup/foundation-session-v2/state.enc"
    : path.join(base, "foundation-session-v2/anchor.json");
  async function readNative(file) {
    if (android) {
      ensure(
        /^\/data\/user\/0\/com\.boilerplate\/[A-Za-z0-9._/-]+$/.test(file) &&
          !file.includes(".."),
        "native-path-invalid",
      );
      const parts = file.split("/").filter(Boolean),
        parents = parts
          .map((_part, index) => "/" + parts.slice(0, index + 1).join("/"))
          .filter((parent) =>
            parent.startsWith("/data/user/0/com.boilerplate"),
          );
      const guards = parents
        .map((parent) => `if [ -L '${parent}' ]; then exit 46; fi;`)
        .join(" ");
      const probe = adbRun([
        "shell",
        `${guards} if [ ! -f '${file}' ] || [ ! -r '${file}' ]; then exit 44; fi; stat -c '%s' '${file}'`,
      ]);
      const size = Number(probe.stdout.trim());
      ensure(
        integer(size) && size > 0 && size <= MAX_BYTES,
        "native-file-size",
      );
      const raw = adbRun(["shell", "-T", "cat", file], { binary: true }).stdout;
      ensure(raw.length === size, "native-file-read-race");
      return raw;
    }
    let current = container;
    for (const part of path.relative(container, file).split(path.sep)) {
      ensure(part && part !== "." && part !== "..", "native-path-invalid");
      current = path.join(current, part);
      const st = await lstat(current);
      ensure(
        !st.isSymbolicLink() &&
          (current === file ? st.isFile() : st.isDirectory()),
        "native-file-type",
      );
      if (current === file)
        ensure(st.size > 0 && st.size <= MAX_BYTES, "native-file-size");
    }
    return readFile(file);
  }
  const save = (name, data) =>
    writeFile(path.join(destination, name), data, { flag: "wx", mode: 0o600 });
  let captureSequence = 0;
  const io = {
    now: Date.now,
    monotonicNow: () => performance.now(),
    sampleObservationClock: async () => {
      const hostBefore = Date.now();
      const rawEpoch = android
        ? adbRun(["shell", "date", "+%s%3N"]).stdout
        : String(Date.now());
      return observationClockSample(
        options.platform,
        rawEpoch,
        hostBefore,
        Date.now(),
      );
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    readBoot: () => readNative(bootFile),
    readSessionEvidence: () => readNative(cipherFile),
    readReport: (name) => {
      ensure(NAME.test(name), "managed-report-name");
      return readNative(path.join(storage, "staging", name));
    },
    listReports: async () => {
      let names;
      if (android) {
        const result = adbRun([
          "shell",
          `if [ -L '${storage}/staging' ]; then exit 46; elif [ ! -e '${storage}/staging' ]; then exit 0; elif [ -d '${storage}/staging' ] && [ -r '${storage}/staging' ]; then ls -1 '${storage}/staging'; else exit 47; fi`,
        ]);
        names = result.stdout.trim() ? result.stdout.trim().split(/\r?\n/) : [];
      } else {
        try {
          const st = await lstat(path.join(storage, "staging"));
          ensure(st.isDirectory() && !st.isSymbolicLink(), "native-stage-type");
          names = await readdir(path.join(storage, "staging"));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          names = [];
        }
      }
      ensure(
        names
          .filter((name) => name.startsWith("managed-session-"))
          .every((name) => NAME.test(name)),
        "managed-report-inventory-name",
      );
      return names.filter((name) => NAME.test(name));
    },
    stop: async () => {
      if (android) adbRun(["shell", "am", "force-stop", APP.android]);
      else {
        const result = simRun(["terminate", target, APP.ios], {
          optional: true,
        });
        ensure(iosStopSucceeded(result), "ios-stop-failed");
      }
    },
    launch: async () => {
      command(
        android ? adb : "xcrun",
        launchArguments(options.platform, target),
      );
    },
    save,
    capture: async () => {
      const attempt = ++captureSequence,
        screen = "screen-" + attempt + ".png";
      if (android) {
        const remote =
            "/sdcard/foundation-managed-host-" + process.pid + ".xml",
          view = "view-" + attempt + ".xml";
        adbRun(["shell", "uiautomator", "dump", remote]);
        await save(
          view,
          adbRun(["shell", "-T", "cat", remote], { binary: true }).stdout,
        );
        await save(
          screen,
          adbRun(["exec-out", "screencap", "-p"], { binary: true }).stdout,
        );
        return { screen, view };
      }
      simRun(["io", target, "screenshot", path.join(destination, screen)]);
      return { screen };
    },
  };
  let summary;
  try {
    summary = await runAcceptance(options, io);
  } catch (error) {
    await io.capture().catch(() => {});
    const fingerprints = {};
    for (const [name, file] of [
      ["boot", bootFile],
      ["session", cipherFile],
    ]) {
      try {
        const raw = await readNative(file);
        fingerprints[name] = {
          sha256: hash(raw),
          size: raw.length,
          decrypted: false,
        };
      } catch {
        fingerprints[name] = { unavailable: true };
      }
    }
    summary = {
      schemaVersion: 1,
      passed: false,
      platform: options.platform,
      profile: "internal-tools",
      code: /^[a-z0-9-]+$/.test(error.code ?? "")
        ? error.code
        : "managed-host-acceptance-failed",
      startedAt: error.startedAt,
      startedAtHost: error.startedAtHost,
      observationStartedAtNative: error.observationStartedAtNative,
      clockEvidence: error.clockEvidence,
      finishedAt: Date.now(),
      evidence: options.output,
      nativeInputHashes: fingerprints,
      metadataReset: false,
      installedByCLI: false,
      rawDiagnosticLaunched: false,
      syntheticUI: false,
    };
  }
  await save("summary.json", JSON.stringify(summary, null, 2) + "\n");
  console.log(
    JSON.stringify({
      passed: summary.passed,
      platform: options.platform,
      profile: "internal-tools",
      code: summary.code,
      evidence: options.output,
    }),
  );
  if (!summary.passed) process.exitCode = 1;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(
      JSON.stringify({
        passed: false,
        code: /^[a-z0-9-]+$/.test(error.code ?? "")
          ? error.code
          : "managed-host-cli-failed",
      }),
    );
    process.exitCode = 1;
  });
