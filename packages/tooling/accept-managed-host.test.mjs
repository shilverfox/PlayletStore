import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, rm, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  MANAGED_HOST_CHECKS,
  createOutputDirectory,
  launchArguments,
  iosStopSucceeded,
  nativeBootEvidence,
  observationName,
  observationClockSample,
  parseArguments,
  resolveTarget,
  runAcceptance,
  sessionCipherEvidence,
  validateManagedSessionReport,
} from "./accept-managed-host.mjs";
const clone = (value) => structuredClone(value);
function report(platform = "android", accountId = null) {
  const appId =
    platform === "android"
      ? "com.boilerplate"
      : "org.reactjs.native.example.Boilerplate";
  const fence = {
    installation:
      platform === "android"
        ? "768895ca-475b-4bcf-b0d8-82a78a644c17"
        : "a".repeat(64),
    bootId: "boot-new",
    realmId: "realm-new",
    environment: "development",
    generation: 0,
    revision: 4,
  };
  return {
    schemaVersion: 1,
    protocol: "managed-session-readonly-v1",
    profile: "internal-tools",
    platform,
    sequence: 1,
    observedAt: 10001,
    completed: true,
    phase: "completed",
    observerScope: { bootId: fence.bootId, realmId: fence.realmId },
    boundaries: {
      nativeCAS: false,
      nativeSessionMutation: false,
      readonly: true,
      uniqueSnapshot: true,
    },
    checks: MANAGED_HOST_CHECKS.map((id) => ({ id, passed: true })),
    resources: {
      fenceCurrent: true,
      identityMatches: true,
      live: true,
      networkBound: true,
      queryBound: true,
    },
    snapshot: {
      identityKey: JSON.stringify([
        fence.installation,
        appId,
        fence.environment,
        accountId,
        fence.generation,
      ]),
      status: "ready",
      session: {
        fence,
        phase: accountId === null ? "anonymous" : "authenticated",
        accountId,
        expiresAt: accountId === null ? null : 900000,
        cleanupPending: false,
      },
    },
  };
}
function expected(value) {
  return {
    platform: value.platform,
    startedAt: 10000,
    now: 11000,
    filename: observationName(value),
    nativeBootId: "boot-new",
    nativeBootStartedAt: 10000,
  };
}
function valid(value, override = {}) {
  return validateManagedSessionReport(value, {
    ...expected(value),
    ...override,
  });
}
function reject(value, code, override = {}) {
  assert.throws(
    () => valid(value, override),
    (error) => error.code === code,
  );
}
const boot = (bootId = "boot-new", startedAt = 10000) =>
  Buffer.from(
    JSON.stringify({
      payload: JSON.stringify({
        schemaVersion: 1,
        revision: 3,
        bootId,
        binaryId: "private-binary-description",
        startedAt,
        hostPending: false,
        hostFailures: 0,
        healthCommit: { private: "must-not-export" },
        releaseFailures: {},
      }),
      tag: Buffer.alloc(32).toString("base64"),
    }),
  );
const cipher = Buffer.concat([Buffer.from([2]), Buffer.alloc(40, 7)]);
function fixtureIO(value = report()) {
  let time = 10000,
    launched = false,
    reads = 0,
    captures = 0;
  const files = new Map(),
    saved = new Map(),
    old = report();
  old.observerScope.bootId = "boot-old";
  old.snapshot.session.fence.bootId = "boot-old";
  old.observedAt = 9000;
  files.set(observationName(old), Buffer.from(JSON.stringify(old)));
  const io = {
    now: () => time,
    sampleObservationClock: async () =>
      observationClockSample("android", time, time, time),
    sleep: async () => {
      time += 500;
    },
    stop: async () => {},
    launch: async () => {
      launched = true;
      files.set(observationName(value), Buffer.from(JSON.stringify(value)));
      time = 10002;
    },
    listReports: async () => [...files.keys()],
    readReport: async (name) => files.get(name),
    readBoot: async () => {
      reads++;
      return launched ? boot() : boot("boot-old", 8000);
    },
    readSessionEvidence: async () => cipher,
    capture: async () => {
      captures++;
      return { view: "view.xml", screen: "screen.png" };
    },
    save: async (name, bytes) => saved.set(name, bytes),
  };
  return {
    io,
    files,
    saved,
    get captures() {
      return captures;
    },
    get reads() {
      return reads;
    },
    advance: () => (time += 120000),
  };
}
test("arguments require explicit platform/output, refuse traversal and unsupported options", () => {
  assert.deepEqual(
    parseArguments(["--platform", "android", "--output", "artifacts/newdir"]),
    { platform: "android", output: "artifacts/newdir" },
  );
  for (const args of [
    [],
    ["--platform", "harmony", "--output", "artifacts/x"],
    ["--platform", "ios", "--output", "artifacts/../x"],
    ["--platform", "ios", "--output", "artifacts/x", "--install", "true"],
    ["--platform", "ios", "--output", "artifacts/x", "--platform", "android"],
  ])
    assert.throws(() => parseArguments(args));
});
test("target env precedence and launch args select only explicit internal-tools/all without probes or installs", () => {
  assert.equal(
    resolveTarget("android", { ANDROID_SERIAL: "serial-second" }),
    "serial-second",
  );
  assert.equal(
    resolveTarget("android", {
      FOUNDATION_ANDROID_SERIAL: "serial-first",
      ANDROID_SERIAL: "serial-second",
    }),
    "serial-first",
  );
  assert.equal(
    resolveTarget("ios", { FOUNDATION_IOS_SIMULATOR: "1234-ABCD" }),
    "1234-ABCD",
  );
  assert.throws(() => resolveTarget("ios", {}));
  assert.throws(() =>
    resolveTarget("android", { ANDROID_SERIAL: "bad;echo token" }),
  );
  assert.deepEqual(launchArguments("android", "emulator-5554"), [
    "-s",
    "emulator-5554",
    "shell",
    "am",
    "start",
    "-W",
    "-n",
    "com.boilerplate/.MainActivity",
    "--es",
    "foundation.hostProfile",
    "internal-tools",
    "--es",
    "foundation.diagnostic",
    "all",
  ]);
  assert.deepEqual(launchArguments("ios", "sim"), [
    "simctl",
    "launch",
    "sim",
    "org.reactjs.native.example.Boilerplate",
    "-FoundationHostProfile",
    "internal-tools",
    "-FoundationDiagnostic",
    "all",
  ]);
});
test("iOS already-stopped acceptance requires exact POSIX ESRCH status, domain and target bundle", () => {
  const stderr =
    "An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=3):\nSimulator device failed to terminate org.reactjs.native.example.Boilerplate.\nfound nothing to terminate\nUnderlying error (domain=NSPOSIXErrorDomain, code=3):\nfound nothing to terminate\n";
  const stopped = { status: 3, stderr };
  assert.equal(iosStopSucceeded(stopped), true);
  assert.equal(iosStopSucceeded({ status: 0, stderr: "" }), true);
  for (const result of [
    { ...stopped, status: 1 },
    { ...stopped, error: Error("spawn failed") },
    {
      ...stopped,
      stderr: stderr.replaceAll("NSPOSIXErrorDomain", "UnknownErrorDomain"),
    },
    {
      ...stopped,
      stderr: stderr.replace(
        "Underlying error (domain=NSPOSIXErrorDomain",
        "Underlying error (domain=UnknownErrorDomain",
      ),
    },
    { ...stopped, stderr: stderr.replaceAll("code=3", "code=4") },
    {
      ...stopped,
      stderr: stderr.replace(
        "org.reactjs.native.example.Boilerplate",
        "org.unknown.Application",
      ),
    },
    {
      ...stopped,
      stderr: stderr.replaceAll(
        "found nothing to terminate",
        "could not contact simulator",
      ),
    },
    { ...stopped, stderr: "not running" },
    { ...stopped, stderr: "No such process" },
  ])
    assert.equal(iosStopSucceeded(result), false);
});
test("strict validator accepts only the full public anonymous or unexpired authenticated managed snapshot", () => {
  for (const platform of ["android", "ios"])
    for (const account of [null, "A"]) {
      const value = report(platform, account),
        result = valid(value);
      assert.equal(result.bootId, "boot-new");
      assert.equal(result.realmId, "realm-new");
      assert.equal(result.sequence, 1);
    }
});
test("stale, future, invalid file digest/sequence, boot/realm and wrong identity domains are rejected", () => {
  const value = report();
  for (const observedAt of [9999, 11001, NaN, true]) {
    const v = clone(value);
    v.observedAt = observedAt;
    reject(v, "managed-report-stale");
  }
  reject(value, "managed-report-name", {
    filename: "managed-session-" + "b".repeat(64) + "-1.json",
  });
  reject(value, "managed-report-name", {
    filename: observationName(value).replace("-1.json", "-01.json"),
  });
  reject(value, "managed-report-native-boot", { nativeBootId: "other" });
  reject(value, "managed-report-before-native-boot", {
    nativeBootStartedAt: 10002,
  });
  const realm = clone(value);
  realm.snapshot.session.fence.realmId = "wrong";
  reject(realm, "managed-report-session-scope");
  const key = clone(value);
  key.snapshot.identityKey = "other-account";
  reject(key, "managed-report-identity-key");
});
test("all nine checks must be unique exact true and all five resource claims must be exact true", () => {
  for (const id of MANAGED_HOST_CHECKS) {
    const value = report();
    value.checks.find((row) => row.id === id).passed = false;
    reject(value, "managed-report-checks");
  }
  for (const key of Object.keys(report().resources)) {
    const value = report();
    value.resources[key] = false;
    reject(value, "managed-report-resources");
  }
  const duplicate = report();
  duplicate.checks[1] = clone(duplicate.checks[0]);
  reject(duplicate, "managed-report-checks");
  const extra = report();
  extra.checks.push({ id: "extra", passed: true });
  reject(extra, "managed-report-checks");
});
test("mutating/credential/extra fields, blocked state, invalid fence and expired authentication fail closed", () => {
  const secret = report();
  secret.accessToken = "must-not-be-exported";
  reject(secret, "managed-object-invalid");
  for (const flag of ["nativeCAS", "nativeSessionMutation"]) {
    const v = report();
    v.boundaries[flag] = true;
    reject(v, "managed-report-boundaries");
  }
  const blocked = report();
  blocked.completed = false;
  blocked.phase = "blocked";
  reject(blocked, "managed-report-not-completed");
  const zero = report();
  zero.snapshot.session.fence.generation = -1;
  reject(zero, "managed-report-public-state");
  const zeroRevision = report();
  zeroRevision.snapshot.session.fence.revision = 0;
  reject(zeroRevision, "managed-report-session-scope");
  const unknownEnvironment = report();
  unknownEnvironment.snapshot.session.fence.environment = "unknown";
  reject(unknownEnvironment, "managed-report-session-scope");
  const expired = report("android", "A");
  expired.snapshot.session.expiresAt = 10500;
  reject(expired, "managed-report-auth-expired");
  const cleanup = report();
  cleanup.snapshot.session.cleanupPending = true;
  assert.throws(() => valid(cleanup));
});
test("duplicate semantic observation states cannot masquerade as a fresh higher sequence", () => {
  const seenStates = new Set(),
    a = report();
  valid(a, { seenStates });
  const b = clone(a);
  b.sequence = 2;
  b.observedAt++;
  b.checks.reverse();
  reject(b, "managed-report-duplicate-state", { seenStates });
});
test("native input evidence stores only envelope/cipher hashes and public boot ID, never raw private payload", () => {
  const value = nativeBootEvidence(boot(), {
    startedAt: 10000,
    previousBootId: "boot-old",
  });
  assert.match(value.sha256, /^[a-f0-9]{64}$/);
  assert.equal(value.publicBootId, "boot-new");
  assert.equal(value.externalMacVerification, false);
  assert.equal(JSON.stringify(value).includes("private-binary"), false);
  assert.equal(JSON.stringify(value).includes("must-not-export"), false);
  assert.throws(() =>
    nativeBootEvidence(boot("boot-old", 8000), {
      startedAt: 10000,
      previousBootId: "boot-old",
    }),
  );
  const raw = sessionCipherEvidence("android", cipher, report());
  assert.equal(raw.decrypted, false);
  assert.equal(raw.size, 41);
  assert.equal("raw" in raw, false);
  assert.throws(() =>
    sessionCipherEvidence("android", Buffer.from("not-cipher"), report()),
  );
});
test("iOS anchor is bound to public installation/revision while raw Keychain cipher stays explicitly unavailable", () => {
  const value = report("ios"),
    anchor = {
      payload: {
        formatVersion: 2,
        installation: value.snapshot.session.fence.installation,
        revision: 4,
        digest: "b".repeat(64),
        phase: "committed",
      },
      tag: Buffer.alloc(32).toString("base64"),
    };
  const result = sessionCipherEvidence(
    "ios",
    Buffer.from(JSON.stringify(anchor)),
    value,
  );
  assert.equal(result.rawCipherAvailable, false);
  assert.equal(result.externalMacVerification, false);
  assert.equal(result.claimedCipherDigest, "b".repeat(64));
  anchor.payload.revision = 3;
  assert.throws(() =>
    sessionCipherEvidence("ios", Buffer.from(JSON.stringify(anchor)), value),
  );
});
test("executable acceptance reads a fresh native-paired report and actual adapter captures before saving success", async () => {
  const f = fixtureIO();
  const result = await runAcceptance(
    { platform: "android", output: "artifacts/synthetic-fixture" },
    f.io,
  );
  assert.equal(result.passed, true);
  assert.equal(result.checks, 9);
  assert.equal(f.captures, 1);
  assert.equal(f.saved.has("report.json"), true);
  assert.equal(result.boundaries.nativeLedgerModifiedByCLI, false);
  assert.equal(result.boundaries.productionAuthenticationVerified, false);
  assert.equal(result.nativeServiceOperationsIndependentlyVerified, false);
  assert.equal(result.sessionEvidence.decrypted, false);
});
test("old-only reports time out without accepting an old completed state", async () => {
  const f = fixtureIO();
  f.io.launch = async () => {};
  f.io.sleep = async () => f.advance();
  await assert.rejects(
    runAcceptance(
      { platform: "android", output: "artifacts/synthetic-timeout" },
      f.io,
    ),
    (error) => error.code === "native-boot-not-fresh-ready",
  );
  assert.equal(f.saved.has("report.json"), false);
  assert.equal(f.captures, 1);
});
test("post-capture overwrite or later blocked observation refuses success", async () => {
  for (const fault of ["overwrite", "blocked"]) {
    const f = fixtureIO(),
      original = f.io.capture;
    f.io.capture = async () => {
      await original();
      const next = report();
      if (fault === "blocked") {
        next.sequence = 2;
        next.completed = false;
        next.phase = "blocked";
        next.checks[1].passed = false;
        next.observedAt = 10002;
        f.files.set(observationName(next), Buffer.from(JSON.stringify(next)));
      } else {
        next.observedAt = 10002;
        f.files.set(observationName(next), Buffer.from(JSON.stringify(next)));
      }
      f.advance();
    };
    await assert.rejects(
      runAcceptance(
        { platform: "android", output: "artifacts/synthetic-race" },
        f.io,
      ),
    );
    assert.equal(f.saved.has("report.json"), false);
  }
});
test("authentication expiring while actual capture runs cannot pass from the earlier snapshot", async () => {
  const value = report("android", "A");
  value.snapshot.session.expiresAt = 11000;
  const f = fixtureIO(value);
  f.io.capture = async () => {
    f.advance();
    return { screen: "screen.png", view: "view.xml" };
  };
  await assert.rejects(
    runAcceptance(
      { platform: "android", output: "artifacts/synthetic-expiry" },
      f.io,
    ),
    (error) => error.code === "managed-report-auth-expired",
  );
  assert.equal(f.saved.has("report.json"), false);
});
test("clock sampling records actual Android millisecond domain and rejects unsupported date output", () => {
  const sample = observationClockSample(
    "android",
    "1792055628795\n",
    1792055629463,
    1792055629480,
  );
  assert.equal(sample.nativeEpoch, 1792055628795);
  assert.equal(sample.roundTripMilliseconds, 17);
  assert.deepEqual(sample.offsetWindow, { lower: -685, upper: -668 });
  assert.equal(sample.domain, "android-device-epoch");
  for (const raw of [
    "1792055628",
    "1792055628%3N",
    "not supported",
    "1792055628795000000",
    "1792055628795\n1792055628796",
  ])
    assert.throws(() => observationClockSample("android", raw, 10000, 10001));
  assert.throws(() =>
    observationClockSample("android", "1792055628795", 10001, 10000),
  );
  assert.equal(
    observationClockSample("ios", 10000, 10000, 10000).domain,
    "ios-simulator-host-epoch",
  );
});
function offsetClockFixture(value, offset) {
  const f = fixtureIO(value);
  f.io.sampleObservationClock = async () =>
    observationClockSample(
      "android",
      f.io.now() + offset,
      f.io.now(),
      f.io.now(),
    );
  let reads = 0;
  f.io.readBoot = async () =>
    ++reads === 1 ? boot("boot-old", 8000) : boot("boot-new", 10000 + offset);
  return f;
}
test("slow Android wall clock is sampled directly; host expiry and boot times are never substituted", async () => {
  const value = report("android", "A");
  value.observedAt = 9433;
  value.snapshot.session.expiresAt = 9600;
  const f = offsetClockFixture(value, -568);
  const result = await runAcceptance(
    { platform: "android", output: "artifacts/synthetic-clock" },
    f.io,
  );
  assert.equal(result.passed, true);
  assert.equal(result.startedAtHost, 10000);
  assert.equal(result.observationStartedAtNative, 9432);
  assert.equal(result.clockEvidence.samples[1].nativeEpoch, 9434);
  assert.equal(result.clockEvidence.samples[0].offsetWindow.lower, -568);
});
test("new sampled native domain still rejects old boot, old report, host-domain report and native-expired auth", async () => {
  for (const fault of [
    "old-boot",
    "old-report",
    "host-domain",
    "native-expired",
    "clock-regressed",
  ]) {
    const value = report("android", fault === "native-expired" ? "A" : null);
    const offset = fault === "native-expired" ? 568 : -568;
    value.observedAt =
      fault === "old-report"
        ? 9431
        : fault === "host-domain"
          ? 10001
          : 10001 + offset;
    if (fault === "native-expired") value.snapshot.session.expiresAt = 10569;
    const f = offsetClockFixture(value, offset);
    f.io.sleep = async () => f.advance();
    if (fault === "old-boot")
      f.io.readBoot = async () => boot("boot-old", 10000 + offset);
    if (fault === "clock-regressed") {
      let samples = 0;
      f.io.sampleObservationClock = async () =>
        observationClockSample(
          "android",
          ++samples === 1 ? 9432 : 9431,
          f.io.now(),
          f.io.now(),
        );
    }
    await assert.rejects(
      runAcceptance(
        { platform: "android", output: "artifacts/synthetic-clock-negative" },
        f.io,
      ),
    );
    assert.equal(f.saved.has("report.json"), false, fault);
  }
});
test("artifact output is a new private directory, refuses old paths and symlink parents", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "managed-cli-artifacts-"));
  try {
    const folder = await createOutputDirectory(root, "artifacts/newdir");
    assert.equal(folder, path.join(root, "artifacts/newdir"));
    assert.equal((await stat(folder)).mode & 0o077, 0);
    await assert.rejects(
      createOutputDirectory(root, "artifacts/newdir"),
      (error) => error.code === "artifact-output-already-exists",
    );
    await mkdir(path.join(root, "outside"));
    await symlink(
      path.join(root, "outside"),
      path.join(root, "artifacts/link"),
    );
    await assert.rejects(
      createOutputDirectory(root, "artifacts/link/new"),
      (error) => error.code === "artifact-path-rejected",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
