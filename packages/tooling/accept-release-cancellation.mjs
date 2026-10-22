import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../foundation-module-runtime/src/index.ts";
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
const modes = ["native-first", "shared-marker", "native-ack"];
const id = /^r-[a-f0-9]{64}$/;
const hash = /^[a-f0-9]{64}$/;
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
export function parseArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    ensure(
      ["--platform", "--mode", "--output"].includes(args[i]) &&
        typeof args[i + 1] === "string" &&
        !Object.hasOwn(values, args[i]),
      "invalid-arguments",
    );
    values[args[i]] = args[i + 1];
  }
  ensure(
    Object.keys(values).length === 3 &&
      ["android", "ios"].includes(values["--platform"]) &&
      modes.includes(values["--mode"]),
    "platform-and-mode-required",
  );
  const output = values["--output"];
  ensure(
    /^artifacts\/[a-z0-9._/-]+$/.test(output) &&
      output.split("/").every((part) => part && part !== "." && part !== ".."),
    "invalid-artifact-path",
  );
  return { platform: values["--platform"], mode: values["--mode"], output };
}
function proof(value) {
  const p = object(value);
  ensure(
    Object.keys(p).sort().join(",") ===
      "bootId,generation,id,releaseId,scopeKey,status" &&
      hash.test(p.scopeKey) &&
      id.test(p.releaseId) &&
      typeof p.id === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(p.id) &&
      typeof p.bootId === "string" &&
      p.bootId.length > 0 &&
      integer(p.generation) &&
      p.generation > 0 &&
      ["pending", "acknowledged"].includes(p.status),
    "invalid-cancellation-proof",
  );
  return p;
}
export function healthProof(value) {
  const p = object(value);
  ensure(
    Object.keys(p).sort().join(",") ===
      "bootId,generation,id,kind,releaseId,scopeKey,status" &&
      p.kind === "healthy" &&
      typeof p.bootId === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(p.bootId),
    "invalid-health-proof",
  );
  const { kind: _kind, ...common } = p;
  try {
    proof(common);
  } catch {
    ensure(false, "invalid-health-proof");
  }
  return p;
}
export const hasNativeHealth = (boot) => Object.hasOwn(boot, "healthCommit");
export function sameHealthProtocol(before, after) {
  ensure(
    hasNativeHealth(before) === hasNativeHealth(after),
    "native-health-protocol-changed",
  );
}
export function validateQuiescentHealth(
  boot,
  combo,
  expected,
  requireCurrentBoot = false,
) {
  ensure(combo?.healthCommit == null, "shared-health-journal-unfinished");
  if (!hasNativeHealth(boot)) return;
  if (boot.healthCommit === null) {
    ensure(!requireCurrentBoot, "native-health-ack-required");
    return;
  }
  const p = healthProof(boot.healthCommit);
  const expectedScope =
    expected.scopeKey ??
    createHash("sha256").update(canonicalJson(expected.scope)).digest("hex");
  const record = combo?.records?.[combo.current];
  ensure(
    p.status === "acknowledged" &&
      p.scopeKey === expectedScope &&
      p.releaseId === combo?.current &&
      record?.generation === p.generation,
    "native-health-journal-unfinished",
  );
  if (requireCurrentBoot)
    ensure(p.bootId === boot.bootId, "native-health-origin-boot-mismatch");
}
export function decodeLedgers(bootRaw, comboRaw) {
  const envelope = object(JSON.parse(String(bootRaw))),
    sealed = object(JSON.parse(String(comboRaw)));
  ensure(
    Object.keys(envelope).sort().join(",") === "payload,tag" &&
      typeof envelope.payload === "string" &&
      typeof envelope.tag === "string" &&
      /^[A-Za-z0-9+/]{43}=$/.test(envelope.tag),
    "invalid-boot-envelope",
  );
  const boot = object(JSON.parse(envelope.payload)),
    combo = object(sealed.state);
  ensure(
    typeof sealed.seal === "string" &&
      sealed.seal.length > 0 &&
      boot.schemaVersion === 1 &&
      integer(boot.revision) &&
      typeof boot.bootId === "string" &&
      typeof boot.binaryId === "string" &&
      typeof boot.hostPending === "boolean" &&
      integer(boot.hostFailures) &&
      boot.hostFailures < 3 &&
      Object.hasOwn(boot, "releasePending") &&
      Object.hasOwn(boot, "policyCancellation"),
    "invalid-boot-state",
  );
  for (const [releaseId, entry] of Object.entries(object(boot.releaseFailures)))
    ensure(
      id.test(releaseId) &&
        integer(object(entry).count) &&
        integer(entry.updatedAt),
      "invalid-failure-history",
    );
  if (boot.policyCancellation !== null) proof(boot.policyCancellation);
  if (hasNativeHealth(boot) && boot.healthCommit !== null) {
    healthProof(boot.healthCommit);
    ensure(
      boot.releasePending === null && boot.policyCancellation === null,
      "native-health-journal-conflict",
    );
  }
  ensure(
    combo.schemaVersion === 1 &&
      integer(combo.revision) &&
      integer(combo.maxGeneration) &&
      Object.hasOwn(combo, "launching") &&
      Object.hasOwn(combo, "current") &&
      Object.hasOwn(combo, "candidate") &&
      object(combo.records),
    "invalid-combo-state",
  );
  if (combo.policyCancellation != null) proof(combo.policyCancellation);
  if (combo.healthCommit != null) {
    const p = healthProof(combo.healthCommit);
    ensure(
      combo.launching === null &&
        combo.policyCancellation == null &&
        combo.current === p.releaseId &&
        combo.records[p.releaseId]?.generation === p.generation,
      "shared-health-journal-conflict",
    );
  }
  return { boot, combo };
}
function noIncreasedFailures(before, after) {
  ensure(after.hostFailures <= before.hostFailures, "host-failure-increased");
  for (const [release, value] of Object.entries(after.releaseFailures))
    ensure(
      value.count <= (before.releaseFailures[release]?.count ?? 0),
      "release-failure-increased",
    );
}
function fullCombo(combo, releaseId, expected) {
  const record = object(combo.records[releaseId]);
  ensure(
    record.releaseId === releaseId &&
      record.appId === expected.scope.appId &&
      record.environment === expected.scope.environment &&
      record.channel === expected.scope.channel &&
      record.platform === expected.platform &&
      record.runtimeId === expected.runtimeId &&
      integer(record.generation) &&
      record.generation > 0 &&
      Array.isArray(record.artifacts),
    "combo-scope-or-runtime-mismatch",
  );
  ensure(
    equal(record.artifacts.map((a) => a.manifest.moduleId).sort(), [
      "demo_a",
      "demo_b",
    ]) &&
      record.artifacts.every(
        (a) =>
          a.manifest.platform === expected.platform &&
          a.manifest.runtimeId === expected.runtimeId,
      ),
    "complete-a-b-combo-required",
  );
  return record;
}
export function validateBaseline(value, expected) {
  const { boot, combo } = value;
  validateQuiescentHealth(boot, combo, expected);
  ensure(
    boot.hostPending === false &&
      boot.releasePending === null &&
      combo.launching === null &&
      combo.policyCancellation == null,
    "baseline-not-quiescent",
  );
  ensure(
    combo.current && id.test(combo.current),
    "healthy-baseline-combo-required",
  );
  fullCombo(combo, combo.current, expected);
  ensure(
    boot.policyCancellation === null ||
      (boot.policyCancellation.status === "acknowledged" &&
        boot.policyCancellation.scopeKey === expected.scopeKey),
    "baseline-native-journal-unfinished",
  );
}
export function validateCut(report, cut, baseline, expected, startedAt, now) {
  object(report);
  ensure(
    report.schemaVersion === 1 &&
      report.platform === expected.platform &&
      report.mode === expected.mode &&
      report.phase === expected.mode &&
      report.completed === false &&
      report.actualNativeAuthority === true &&
      report.syntheticArtifact === false &&
      report.windowMs === 20000 &&
      integer(report.observedAt) &&
      report.observedAt >= startedAt &&
      now < report.observedAt + report.windowMs - 1000,
    "fresh-live-cut-window-required",
  );
  const p = proof(report.proof),
    { boot, combo } = cut;
  sameHealthProtocol(baseline.boot, boot);
  ensure(
    (!hasNativeHealth(boot) || boot.healthCommit === null) &&
      combo.healthCommit == null,
    "health-journal-present-at-cancellation-cut",
  );
  ensure(
    p.scopeKey === expected.scopeKey &&
      p.bootId === boot.bootId &&
      boot.bootId !== baseline.boot.bootId &&
      boot.binaryId === baseline.boot.binaryId &&
      boot.revision > baseline.boot.revision &&
      boot.hostPending === false &&
      boot.releasePending === null &&
      equal(boot.policyCancellation, p),
    "native-cut-proof-mismatch",
  );
  ensure(
    combo.maxGeneration >= baseline.combo.maxGeneration &&
      combo.maxGeneration >= p.generation,
    "generation-regressed",
  );
  ensure(
    fullCombo(combo, p.releaseId, expected).generation === p.generation,
    "cut-record-generation-mismatch",
  );
  noIncreasedFailures(baseline.boot, boot);
  if (expected.mode === "native-first") {
    const ticket = object(report.ticket);
    ensure(
      p.status === "pending" &&
        combo.policyCancellation == null &&
        equal(ticket, combo.launching) &&
        ticket.id === p.id &&
        ticket.releaseId === p.releaseId &&
        ticket.generation === p.generation &&
        equal([...ticket.moduleIds].sort(), ["demo_a", "demo_b"]),
      "native-first-cut-mismatch",
    );
  } else {
    const marker = proof(combo.policyCancellation);
    ensure(
      combo.launching === null &&
        marker.status === "pending" &&
        equal({ ...marker, status: p.status }, p) &&
        p.status ===
          (expected.mode === "native-ack" ? "acknowledged" : "pending"),
      "shared-cut-mismatch",
    );
  }
  return p;
}
export function validateRecovered(final, baseline, cut, expected) {
  const { boot, combo } = final;
  sameHealthProtocol(baseline.boot, cut.boot);
  sameHealthProtocol(cut.boot, boot);
  validateQuiescentHealth(boot, combo, expected, hasNativeHealth(boot));
  const recoveryWrites =
    (hasNativeHealth(boot) ? 5 : 4) +
    (cut.boot.policyCancellation.status === "pending" ? 1 : 0);
  ensure(
    boot.revision === cut.boot.revision + recoveryWrites,
    "unexpected-cancellation-recovery-writes",
  );
  ensure(
    boot.binaryId === baseline.boot.binaryId &&
      boot.bootId !== cut.boot.bootId &&
      boot.revision > cut.boot.revision &&
      boot.hostPending === false &&
      boot.releasePending === null &&
      boot.policyCancellation === null &&
      combo.launching === null &&
      combo.policyCancellation == null,
    "cancellation-not-fully-recovered",
  );
  ensure(
    combo.maxGeneration >= cut.combo.maxGeneration &&
      combo.maxGeneration >= baseline.combo.maxGeneration &&
      combo.revision > cut.combo.revision,
    "recovered-generation-regressed",
  );
  ensure(
    combo.current === cut.boot.policyCancellation.releaseId &&
      combo.candidate === null,
    "cancelled-combo-not-healthy-current",
  );
  const record = fullCombo(combo, combo.current, expected);
  ensure(
    record.generation === cut.boot.policyCancellation.generation,
    "recovered-release-generation-mismatch",
  );
  noIncreasedFailures(baseline.boot, boot);
  noIncreasedFailures(cut.boot, boot);
  return record;
}
export function healthyCount(response, expected, releaseId, generation) {
  ensure(Array.isArray(object(response).health), "invalid-server-health");
  return response.health
    .filter(
      (row) =>
        row.release === releaseId &&
        row.platform === expected.platform &&
        row.generation === generation &&
        row.outcome === "healthy",
    )
    .reduce((n, row) => {
      ensure(integer(row.launches), "invalid-health-count");
      return n + row.launches;
    }, 0);
}
/** Injectable boundary for host protocol tests; production uses only actual OS/service reads. */
export async function runAcceptance(options, io) {
  const baselineRaw = await io.readLedgers();
  const baseline = decodeLedgers(...baselineRaw);
  validateBaseline(baseline, options);
  await io.saveRaw("baseline-boot.raw.json", baselineRaw[0]);
  await io.saveRaw("baseline-combo.raw.json", baselineRaw[1]);
  await io.save("baseline", baseline);
  const beforeHealth = await io.health();
  await io.save("baseline-health", beforeHealth);
  await io.stop(false);
  const startedAt = io.now();
  await io.launch(options.mode);
  let cut, report;
  const deadline = startedAt + 120000;
  while (io.now() < deadline) {
    const candidate = await io.report();
    if (
      candidate &&
      candidate.observedAt >= startedAt &&
      candidate.mode === options.mode &&
      candidate.phase === options.mode
    ) {
      const raw = await io.readLedgers();
      const snapshot = decodeLedgers(...raw);
      validateCut(candidate, snapshot, baseline, options, startedAt, io.now());
      await io.save("cut-report", candidate);
      await io.saveRaw("cut-boot.raw.json", raw[0]);
      await io.saveRaw("cut-combo.raw.json", raw[1]);
      // Recheck the same report/window AFTER evidence writes, before immediate kill.
      const still = await io.report();
      ensure(
        still && equal(still, candidate),
        "cut-window-changed-before-kill",
      );
      validateCut(still, snapshot, baseline, options, startedAt, io.now());
      await io.stop(true);
      ensure(
        io.now() < candidate.observedAt + candidate.windowMs,
        "kill-outside-cut-window",
      );
      cut = snapshot;
      report = candidate;
      await io.save("killed", {
        killedAt: io.now(),
        reportObservedAt: report.observedAt,
        mode: options.mode,
      });
      break;
    }
    if (
      candidate &&
      candidate.observedAt >= startedAt &&
      candidate.phase === "completed"
    )
      throw Error("missed-cut-window");
    await io.sleep(200);
  }
  ensure(cut, "cut-report-timeout");
  await io.launch(undefined);
  const coldDeadline = io.now() + 120000;
  let lastError = "cold-recovery-timeout",
    lastRaw;
  while (io.now() < coldDeadline) {
    try {
      const raw = await io.readLedgers();
      lastRaw = raw;
      const final = decodeLedgers(...raw);
      const record = validateRecovered(final, baseline, cut, options);
      const afterHealth = await io.health();
      ensure(
        healthyCount(
          afterHealth,
          options,
          record.releaseId,
          record.generation,
        ) >
          healthyCount(
            beforeHealth,
            options,
            record.releaseId,
            record.generation,
          ),
        "fresh-server-health-required",
      );
      await io.saveRaw("cold-boot.raw.json", raw[0]);
      await io.saveRaw("cold-combo.raw.json", raw[1]);
      await io.save("cold-health", afterHealth);
      let captureCompleted = true;
      try {
        await io.capture();
      } catch {
        captureCompleted = false;
      }
      return {
        passed: true,
        captureCompleted,
        platform: options.platform,
        mode: options.mode,
        releaseId: record.releaseId,
        generation: record.generation,
        scopeKey: options.scopeKey,
        evidence: options.output,
        freshServerHealthy: true,
        modules: ["demo_a", "demo_b"],
        checks: {
          nativePendingCleared: true,
          sharedLaunchingCleared: true,
          sharedMarkerCleared: true,
          nativeJournalClearedByNewScopedLaunch: true,
          noFailureIncrease: true,
          maxGenerationRetained: true,
          freshColdBoot: true,
        },
        metadataReset: false,
        externalMacVerification: false,
      };
    } catch (error) {
      lastError = error.code ?? error.message;
    }
    await io.sleep(500);
  }
  if (lastRaw) {
    await io.saveRaw("cold-last-boot.raw.json", lastRaw[0]);
    await io.saveRaw("cold-last-combo.raw.json", lastRaw[1]);
  }
  await io.capture().catch(() => {});
  throw Object.assign(Error("cold-recovery-failed"), { code: lastError });
}
function command(program, args, optional = false, binary = false) {
  const result = spawnSync(program, args, {
    encoding: binary ? undefined : "utf8",
    timeout: 10000,
    maxBuffer: 8_388_608,
  });
  if (!optional)
    ensure(!result.error && result.status === 0, "os-command-failed");
  return result;
}
async function safeDirectory(relative) {
  let current = root;
  for (const piece of relative.split("/")) {
    current = path.join(current, piece);
    try {
      const stat = await lstat(current);
      ensure(
        stat.isDirectory() && !stat.isSymbolicLink(),
        "artifact-directory-type",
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
  const destination = await safeDirectory(options.output);
  // Refuse to overwrite an old acceptance directory, including an interrupted run.
  const ownership = path.join(destination, ".owner");
  await writeFile(ownership, String(process.pid), { flag: "wx", mode: 0o600 });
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
      "compiled-fixture-not-enabled",
    );
    const scopeKey = createHash("sha256")
      .update(canonicalJson(fixture.scope))
      .digest("hex");
    Object.assign(options, {
      scope: fixture.scope,
      scopeKey,
      runtimeId: fixture.hosts[options.platform].runtimeId,
    });
    const access = JSON.parse(
      await readFile(
        path.join(root, "artifacts/release-diagnostic/access.json"),
        "utf8",
      ),
    );
    ensure(
      access.appId === fixture.scope.appId &&
        access.environment === fixture.scope.environment &&
        typeof access.token === "string",
      "service-access-scope-mismatch",
    );
    const adb =
      process.env.FOUNDATION_ADB ??
      "/Users/lee/Library/Android/sdk/platform-tools/adb";
    const serial = process.env.FOUNDATION_ANDROID_SERIAL ?? "emulator-5554";
    const simulator =
      process.env.FOUNDATION_IOS_SIMULATOR ??
      "05D8F673-B180-4630-9618-635756962500";
    const android = options.platform === "android";
    const adbRun = (args, optional = false, binary = false) =>
      command(adb, ["-s", serial, ...args], optional, binary);
    const simRun = (args, optional = false, binary = false) =>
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
        );
    const sharedRoot = android
      ? "/data/user/0/com.boilerplate/files/foundation"
      : path.join(container, "Library/Application Support/foundation");
    const comboPath = `${sharedRoot}/pointers/release-combos/${scopeKey}.json`,
      reportPath = `${sharedRoot}/staging/release-cancel-diagnostic-report.json`;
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
        return bytes;
      }
      try {
        const stat = await lstat(file);
        ensure(
          stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1_048_576,
          "invalid-ios-ledger-file",
        );
        return await readFile(file);
      } catch (error) {
        if (optional && error.code === "ENOENT") return null;
        throw error;
      }
    };
    const saveRaw = (name, data) =>
      writeFile(path.join(destination, name), data, {
        flag: "wx",
        mode: 0o600,
      });
    const io = {
      now: Date.now,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      readLedgers: async () => [
        await nativeRead(bootPath),
        await nativeRead(comboPath),
      ],
      report: async () => {
        const raw = await nativeRead(reportPath, true);
        return raw ? JSON.parse(String(raw)) : null;
      },
      saveRaw,
      save: (name, data) =>
        saveRaw(`${name}.json`, JSON.stringify(data, null, 2) + "\n"),
      health: async () => {
        const response = await fetch(
          `${fixture.origin}/v1/apps/${fixture.scope.appId}/environments/${fixture.scope.environment}/channels/${fixture.scope.channel}/health`,
          {
            headers: { authorization: `Bearer ${access.token}` },
            signal: AbortSignal.timeout(5000),
            redirect: "error",
          },
        );
        ensure(response.ok, "service-health-read-failed");
        return await response.json();
      },
      stop: async (required) => {
        if (android) adbRun(["shell", "am", "force-stop", "com.boilerplate"]);
        else {
          const response = simRun(
            ["terminate", simulator, "org.reactjs.native.example.Boilerplate"],
            !required,
          );
          if (!required && response.status !== 0)
            ensure(
              !response.error &&
                /not running|No such process/i.test(String(response.stderr)),
              "simulator-stop-failed",
            );
        }
      },
      launch: async (mode) => {
        if (android) {
          for (const port of [9500, 9501, 9800, 9801])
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
            "release",
            ...(mode ? ["--es", "foundation.releaseCancellation", mode] : []),
          ]);
        } else
          simRun([
            "launch",
            simulator,
            "org.reactjs.native.example.Boilerplate",
            "-FoundationDiagnostic",
            "release",
            ...(mode ? ["-FoundationReleaseCancellation", mode] : []),
          ]);
      },
      capture: async () => {
        if (android) {
          adbRun([
            "shell",
            "uiautomator",
            "dump",
            "/sdcard/foundation-release-cancel.xml",
          ]);
          await saveRaw(
            "cold-view.xml",
            adbRun(
              ["shell", "-T", "cat", "/sdcard/foundation-release-cancel.xml"],
              false,
              true,
            ).stdout,
          );
          await saveRaw(
            "cold-screen.png",
            adbRun(["exec-out", "screencap", "-p"], false, true).stdout,
          );
        } else
          simRun([
            "io",
            simulator,
            "screenshot",
            path.join(destination, "cold-screen.png"),
          ]);
      },
    };
    result = await runAcceptance(options, io);
  } catch (error) {
    result = {
      passed: false,
      platform: options.platform,
      mode: options.mode,
      errorCode: /^[A-Za-z0-9._-]{1,128}$/.test(error.code ?? error.message)
        ? (error.code ?? error.message)
        : "acceptance-failed",
      evidence: options.output,
      metadataReset: false,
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
      "Release cancellation acceptance failed before completion; inspect the owned evidence directory.",
    );
    process.exitCode = 1;
  });
