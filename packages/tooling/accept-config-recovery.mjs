import { spawn, spawnSync } from "node:child_process";
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  canonical,
  declaration,
  envelope,
  integer,
  record,
  scope,
} from "../foundation-config/src/schema.ts";

// Explicit internal-host fault acceptance. ONLY the public pointer may be mutated.
// Never restore the previous file after recovery: its version is now below secure floor.
const repository = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const adb = "/Users/lee/Library/Android/sdk/platform-tools/adb";
const androidId = "com.boilerplate",
  iosId = "org.reactjs.native.example.Boilerplate";
const hex = /^[a-f0-9]{64}$/;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const failure = (code) => Object.assign(new Error(code), { code });
const ensure = (value, code) => {
  if (!value) throw failure(code);
};
function artifactName(value) {
  ensure(
    typeof value === "string" &&
      /^artifacts\/[a-z0-9._/-]+$/.test(value) &&
      value.split("/").every((x) => x && x !== "." && x !== ".."),
    "invalid-artifact-path",
  );
  return value;
}
export function parseArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    ensure(
      ["--platform", "--fault", "--old-cache", "--output"].includes(args[i]) &&
        typeof args[i + 1] === "string" &&
        !Object.hasOwn(values, args[i]),
      "invalid-arguments",
    );
    values[args[i]] = args[i + 1];
  }
  ensure(
    ["android", "ios"].includes(values["--platform"]) &&
      ["missing", "bad", "replay"].includes(values["--fault"]),
    "platform-and-fault-required",
  );
  const output = artifactName(values["--output"]);
  ensure(
    values["--fault"] === "replay"
      ? typeof values["--old-cache"] === "string"
      : values["--old-cache"] === undefined,
    "replay-requires-old-cache-only",
  );
  return {
    platform: values["--platform"],
    fault: values["--fault"],
    output,
    ...(values["--old-cache"]
      ? { oldCache: artifactName(values["--old-cache"]) }
      : {}),
  };
}
async function artifactPath(relative, directory = false) {
  artifactName(relative);
  let current = repository;
  for (const [index, piece] of relative.split("/").entries()) {
    current = path.join(current, piece);
    const last = index === relative.split("/").length - 1;
    try {
      const stat = await lstat(current);
      ensure(
        !stat.isSymbolicLink() &&
          (last && !directory ? stat.isFile() : stat.isDirectory()),
        "artifact-symlink-or-type-rejected",
      );
    } catch (e) {
      if (e.code !== "ENOENT" || !directory) throw e;
      await mkdir(current, { mode: 0o700 });
    }
  }
  return current;
}
function command(
  program,
  args,
  { input, binary = false, optional = false, timeout = 20000 } = {},
) {
  const result = spawnSync(program, args, {
    input,
    encoding: binary ? undefined : "utf8",
    timeout,
    maxBuffer: 8388608,
  });
  if (!optional) ensure(result.status === 0, "os-command-failed");
  // Do not expose command stderr/stdout: secure file bytes and native errors stay private.
  return result;
}
/** adb shell joins argv before remote shell parsing; the constant format MUST stay quoted. */
export function androidStatArguments(file) {
  ensure(
    typeof file === "string" &&
      /^\/data\/user\/0\/com\.boilerplate\/(?:files\/foundation|no_backup)\/[A-Za-z0-9._/-]+$/.test(
        file,
      ) &&
      file.split("/").every((part) => part !== "." && part !== ".."),
    "invalid-android-stat-path",
  );
  return ["shell", "stat", "-c", "'%s|%a|%U|%G|%Y'", file];
}
export function checkedAndroidStat(raw, expectedBytes) {
  const value = raw.trim(),
    parts = value.split("|");
  ensure(
    parts.length === 5 &&
      /^\d+$/.test(parts[0]) &&
      /^[0-7]{3,4}$/.test(parts[1]) &&
      /^[A-Za-z0-9_-]+$/.test(parts[2]) &&
      /^[A-Za-z0-9_-]+$/.test(parts[3]) &&
      /^\d+$/.test(parts[4]) &&
      Number.isSafeInteger(Number(parts[0])) &&
      Number(parts[0]) === expectedBytes &&
      Number.isSafeInteger(Number(parts[4])),
    "invalid-android-stat-output",
  );
  return value;
}
/** Reliable adb-shell probe; only the explicit missing code permits an optional null. */
export function androidFileProbeArguments(file) {
  androidStatArguments(file);
  const parent = path.posix.dirname(file);
  return [
    "shell",
    `if [ -L '${file}' ]; then exit 46; elif [ ! -d '${parent}' ] || [ ! -x '${parent}' ]; then exit 47; elif [ -f '${file}' ]; then if [ -r '${file}' ]; then exit 0; else exit 47; fi; elif [ -e '${file}' ]; then exit 45; else exit 44; fi`,
  ];
}
export function checkedAndroidProbe(result) {
  ensure(
    !result.error &&
      !result.signal &&
      !String(result.stdout ?? "").trim() &&
      !String(result.stderr ?? "").trim(),
    "native-file-probe-failed",
  );
  if (result.status === 0) return "file";
  if (result.status === 44) return "missing";
  throw failure(
    result.status === 46
      ? "native-file-symlink-rejected"
      : result.status === 45
        ? "native-file-type-rejected"
        : "native-file-probe-failed",
  );
}
export function readAndroidFile(file, optional = false) {
  const kind = checkedAndroidProbe(
    command(adb, androidFileProbeArguments(file), { optional: true }),
  );
  if (kind === "missing") {
    ensure(optional, "native-file-missing");
    return null;
  }
  // exec-out may return zero and put cat's error text on stdout. shell -T preserves
  // remote exit status and binary bytes; a read race/error is NEVER optional missing.
  const bytes = command(adb, ["shell", "-T", "cat", file], {
    binary: true,
  }).stdout;
  checkedAndroidStat(
    command(adb, androidStatArguments(file)).stdout,
    bytes.length,
  );
  return bytes;
}
export function androidIdentityArguments(file) {
  androidStatArguments(file);
  return ["shell", "stat", "-c", "'%u|%g|%a|%C'", file];
}
export function checkedAndroidIdentity(raw) {
  const p = raw.trim().split("|");
  ensure(
    p.length === 4 &&
      /^\d+$/.test(p[0]) &&
      /^\d+$/.test(p[1]) &&
      Number.isSafeInteger(Number(p[0])) &&
      Number(p[0]) >= 10000 &&
      Number.isSafeInteger(Number(p[1])) &&
      /^[0-7]{3,4}$/.test(p[2]) &&
      /^u:object_r:[A-Za-z0-9_]+:s[0-9]+(?::[A-Za-z0-9_,.-]+)?$/.test(p[3]),
    "invalid-app-file-identity",
  );
  return { uid: Number(p[0]), gid: Number(p[1]), mode: p[2], selinux: p[3] };
}
const androidIdentity = (file) =>
  checkedAndroidIdentity(command(adb, androidIdentityArguments(file)).stdout);
/** Temporary public file only; callers still enforce the exact pointer target. */
export function prepareAndroidReplacement(temporary, text, identity) {
  androidStatArguments(temporary);
  checkedAndroidIdentity(
    `${identity.uid}|${identity.gid}|${identity.mode}|${identity.selinux}`,
  );
  ensure(
    /\.accept-[a-f0-9-]{36}\.tmp$/.test(temporary),
    "invalid-replacement-temp",
  );
  command(adb, ["shell", `cat > '${temporary}'`], { input: text });
  command(adb, [
    "shell",
    "chown",
    `${identity.uid}:${identity.gid}`,
    temporary,
  ]);
  command(adb, ["shell", "chmod", identity.mode, temporary]);
  command(adb, ["shell", "chcon", identity.selinux, temporary]);
  ensure(
    canonical(androidIdentity(temporary)) === canonical(identity),
    "replacement-identity-mismatch",
  );
  const asApp = command(
    adb,
    ["shell", "su", String(identity.uid), "cat", temporary],
    { binary: true },
  ).stdout;
  ensure(digest(asApp) === digest(text), "replacement-not-readable-as-app");
  return androidIdentity(temporary);
}
async function lockPlatform(platform, device) {
  const directory = await artifactPath("artifacts/config-recovery-locks", true);
  const file = path.join(
    directory,
    `${platform}-${digest(device).slice(0, 24)}.lock`,
  );
  const script =
    "import fcntl,sys,time\nf=open(sys.argv[1],'a+')\nend=time.monotonic()+5\nwhile True:\n try:\n  fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB);break\n except BlockingIOError:\n  if time.monotonic()>end:sys.exit(2)\n  time.sleep(.05)\nprint('LOCKED',flush=True)\nsys.stdin.buffer.read()\n";
  try {
    const existing = await lstat(file);
    ensure(
      existing.isFile() && !existing.isSymbolicLink(),
      "acceptance-lock-symlink-rejected",
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const child = spawn("python3", ["-u", "-c", script, file], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const ended = new Promise((resolve) => child.once("close", resolve));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(failure("acceptance-lock-timeout"));
    }, 7000);
    child.once("error", () => {
      clearTimeout(timer);
      reject(failure("acceptance-lock-unavailable"));
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(failure("acceptance-lock-unavailable"));
    });
    child.stdout.on("data", (b) => {
      if (String(b).includes("LOCKED")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return async () => {
    child.stdin.end();
    await ended;
  };
}
function safeReport(raw, platform) {
  const value = JSON.parse(raw);
  ensure(
    value &&
      value.platform === platform &&
      value.producerOnly === true &&
      value.completed === true &&
      hex.test(value.scopeKey) &&
      Number.isSafeInteger(value.observedAt) &&
      value.snapshot &&
      typeof value.rows === "object",
    "invalid-native-report",
  );
  ensure(
    value.rows &&
      !Array.isArray(value.rows) &&
      Object.values(value.rows).every((v) => typeof v === "boolean"),
    "invalid-native-rows",
  );
  ensure(
    [
      "defaults",
      "fresh",
      "cached",
      "expired",
      "rejected",
      "storage-error",
    ].includes(value.snapshot.status) &&
      Number.isSafeInteger(value.snapshot.revision) &&
      value.snapshot.revision >= 0 &&
      (value.snapshot.expiresAt === null ||
        Number.isSafeInteger(value.snapshot.expiresAt)) &&
      ["aEnabled", "bEnabled", "recoveryEnabled"].every(
        (name) => typeof value.snapshot[name] === "boolean",
      ),
    "invalid-native-snapshot",
  );
  return value;
}
function sealedRecord(raw, expected, fixture, allowExpired) {
  ensure(Buffer.byteLength(raw, "utf8") <= 262144, "cache-byte-limit");
  const outer = record(JSON.parse(raw), ["body", "seal"]);
  ensure(
    typeof outer.body === "string" &&
      Buffer.byteLength(outer.body, "utf8") <= 65536 &&
      typeof outer.seal === "string" &&
      /^[A-Za-z0-9+/]{43}=$/.test(outer.seal),
    "invalid-cache-record",
  );
  const body = record(JSON.parse(outer.body), [
    "schemaVersion",
    "scopeKey",
    "version",
    "maxRevision",
    "last",
    "kills",
  ]);
  ensure(
    body.schemaVersion === 1 && body.scopeKey === expected.scopeKey,
    "cache-scope-mismatch",
  );
  integer(body.version, 1);
  integer(body.maxRevision, 1);
  const fixed = scope({
    ...fixture.scope,
    platform: expected.platform,
    runtimeId: fixture.runtimeIds[expected.platform],
    audienceId: fixture.audienceId,
  });
  const declared = declaration(fixture.declaration);
  const signed = envelope(
    body.last,
    declared,
    fixed,
    digest(canonical(declared)),
    86400000,
    Date.now(),
    allowExpired,
  );
  const publicKey = fixture.publicKeys[signed.signature.keyId];
  ensure(
    typeof publicKey === "string" &&
      verify(
        "sha256",
        Buffer.from(canonical(signed.payload)),
        createPublicKey({
          key: Buffer.from(publicKey, "base64"),
          format: "der",
          type: "spki",
        }),
        Buffer.from(signed.signature.value, "base64"),
      ),
    "config-origin-signature-rejected",
  );
  ensure(
    body.maxRevision === signed.payload.revision &&
      canonical(body.kills) ===
        canonical(signed.payload.config.disabledModules),
    "invalid-cache-watermark",
  );
  return { ...body, last: signed };
}
/** Evidence gates are pure and independently testable. True values come from real reports/bytes. */
export function verifyRecoveryEvidence({
  before,
  rejected,
  recovered,
  current,
  recoveredBody,
  now = Date.now(),
}) {
  const checks = {
    healthyBaseline:
      ["fresh", "cached"].includes(before.snapshot.status) &&
      before.snapshot.aEnabled === true &&
      before.snapshot.bEnabled === true &&
      before.snapshot.recoveryEnabled === true &&
      before.snapshot.expiresAt > now,
    initialStorageError:
      rejected.cacheInitial === "storage-error" &&
      rejected.snapshot.status === "storage-error",
    automaticRepairAbsent:
      (rejected.recoveryAttempts ?? 0) === 0 &&
      rejected.recoveryCompleted !== true &&
      rejected.snapshot.aEnabled === false &&
      rejected.snapshot.bEnabled === false &&
      rejected.snapshot.recoveryEnabled === true,
    sameScope:
      before.scopeKey === rejected.scopeKey &&
      before.scopeKey === recovered.scopeKey &&
      before.scopeKey === recoveredBody.scopeKey,
    explicitRecoveryCompleted:
      recovered.cacheInitial === "storage-error" &&
      recovered.recoveryCompleted === true &&
      Number.isSafeInteger(recovered.recoveryAttempts) &&
      recovered.recoveryAttempts >= 1 &&
      recovered.rows.recoverTrusted === true &&
      !Object.hasOwn(recovered.codes ?? {}, "recovery"),
    freshPolicy:
      recovered.snapshot.status === "fresh" &&
      recovered.snapshot.revision >= current.maxRevision &&
      recovered.snapshot.revision === recoveredBody.maxRevision &&
      recovered.snapshot.expiresAt > now &&
      recoveredBody.last.payload.expiresAt > now,
    publicModulesRecovered:
      recovered.snapshot.aEnabled === true &&
      recovered.snapshot.bEnabled === true &&
      recovered.snapshot.recoveryEnabled === true &&
      recoveredBody.kills.length === 0,
    secureVersionAdvanced:
      recoveredBody.version > current.version &&
      recoveredBody.maxRevision >= current.maxRevision,
    nativeRowsPassed:
      [
        "initialized",
        "nativeCacheReadable",
        "protectedRecoveryEnabled",
        "latestPolicyAccepted",
        "recoverTrusted",
      ].every((name) => recovered.rows[name] === true) &&
      Object.values(recovered.rows).every((v) => v === true),
  };
  return checks;
}
async function deviceIO(platform) {
  const simulator =
    process.env.FOUNDATION_IOS_SIMULATOR ??
    "05D8F673-B180-4630-9618-635756962500";
  let container = null,
    device;
  if (platform === "ios") {
    ensure(
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(simulator),
      "invalid-simulator",
    );
    container = command("xcrun", [
      "simctl",
      "get_app_container",
      simulator,
      iosId,
      "data",
    ]).stdout.trim();
    ensure(
      path.isAbsolute(container) &&
        (await lstat(container)).isDirectory() &&
        !(await lstat(container)).isSymbolicLink(),
      "invalid-container",
    );
    device = simulator;
  } else device = command(adb, ["get-serialno"]).stdout.trim();
  ensure(device && device !== "unknown", "device-unavailable");
  const base =
    platform === "android"
      ? `/data/user/0/${androidId}/files/foundation`
      : path.join(container, "Library/Application Support/foundation");
  const operations = [];
  const stop = async () => {
    if (platform === "android")
      command(adb, ["shell", "am", "force-stop", androidId]);
    else
      command("xcrun", ["simctl", "terminate", simulator, iosId], {
        optional: true,
      });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (platform === "android") {
        const stopped = command(adb, ["shell", "pidof", androidId], {
          optional: true,
        });
        if (stopped.status === 1 && !stopped.stdout.trim()) return;
      } else {
        const jobs = command("xcrun", [
          "simctl",
          "spawn",
          simulator,
          "launchctl",
          "list",
        ]).stdout;
        if (
          !jobs
            .split("\n")
            .some(
              (line) => line.includes(iosId) && /^\s*[1-9][0-9]*\s/.test(line),
            )
        )
          return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw failure("process-stop-unconfirmed");
  };
  const read = async (relative, optional = false) => {
    if (platform === "android")
      return readAndroidFile(base + "/" + relative, optional);
    try {
      return await readFile(path.join(base, relative));
    } catch (e) {
      if (optional && e.code === "ENOENT") return null;
      throw e;
    }
  };
  const metadata = async (relative) => {
    const bytes = await read(relative, true);
    if (bytes === null) return { exists: false };
    if (platform === "android") {
      const stat = checkedAndroidStat(
        command(adb, androidStatArguments(base + "/" + relative)).stdout,
        bytes.length,
      );
      return {
        exists: true,
        size: bytes.length,
        sha256: digest(bytes),
        stat,
        identity: androidIdentity(base + "/" + relative),
      };
    }
    const stat = await lstat(path.join(base, relative));
    ensure(
      stat.isFile() && !stat.isSymbolicLink(),
      "native-pointer-symlink-rejected",
    );
    return {
      exists: true,
      size: stat.size,
      sha256: digest(bytes),
      mode: stat.mode & 0o777,
      mtimeMs: stat.mtimeMs,
    };
  };
  const remove = async (relative) => {
    ensure(
      /^pointers\/configs\/[a-f0-9]{64}\.json$/.test(relative),
      "mutation-outside-public-pointer",
    );
    if (platform === "android")
      command(adb, ["shell", "rm", "-f", base + "/" + relative]);
    else
      await unlink(path.join(base, relative)).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    operations.push({ kind: "remove", target: relative, at: Date.now() });
  };
  const write = async (relative, text) => {
    ensure(
      /^pointers\/configs\/[a-f0-9]{64}\.json$/.test(relative),
      "mutation-outside-public-pointer",
    );
    const temporary =
      base + "/" + relative + ".accept-" + randomUUID() + ".tmp";
    if (platform === "android") {
      ensure(
        checkedAndroidProbe(
          command(adb, androidFileProbeArguments(base + "/" + relative), {
            optional: true,
          }),
        ) === "file",
        "replacement-original-missing",
      );
      const identity = androidIdentity(base + "/" + relative);
      try {
        prepareAndroidReplacement(temporary, text, identity);
        command(adb, ["shell", "mv", temporary, base + "/" + relative]);
        operations.push({
          kind: "write",
          target: relative,
          sha256: digest(text),
          at: Date.now(),
          identity,
        });
        ensure(
          canonical(androidIdentity(base + "/" + relative)) ===
            canonical(identity),
          "replacement-identity-mismatch",
        );
        const visible = command(
          adb,
          ["shell", "su", String(identity.uid), "cat", base + "/" + relative],
          { binary: true },
        ).stdout;
        ensure(
          digest(visible) === digest(text),
          "replacement-not-readable-as-app",
        );
      } finally {
        command(adb, ["shell", "rm", "-f", temporary]);
      }
    } else {
      await writeFile(temporary, text, { flag: "wx", mode: 0o600 });
      await rename(temporary, path.join(base, relative));
    }
    if (platform !== "android")
      operations.push({
        kind: "write",
        target: relative,
        sha256: digest(text),
        at: Date.now(),
      });
  };
  const installationPath =
    platform === "android"
      ? `/data/user/0/${androidId}/no_backup/foundation-app-info/installation.id`
      : path.join(
          container,
          "Library/Application Support/foundation-app-info/installation.id",
        );
  const installationId = (
    platform === "android"
      ? readAndroidFile(installationPath).toString("utf8")
      : await readFile(installationPath, "utf8")
  ).trim();
  ensure(/^[a-f0-9]{32}$/.test(installationId), "invalid-installation-id");
  async function secureMetadata(scopeKey) {
    const result = {
      installationSha256: digest(installationId),
      kind:
        platform === "android"
          ? "targeted-encrypted-native-files"
          : "keychain-api-inference",
      keychainReadableByTool: false,
    };
    if (platform === "android") {
      for (const [name, namespace, domain] of [
        [
          "enrollment",
          "config-enrollment-v1",
          "foundation-config-enrollment-v1",
        ],
        ["floor", "config-watermark-v1", "foundation-config-watermark-v1"],
      ]) {
        const key = digest(canonical({ domain, installationId, scopeKey }));
        const file = digest(namespace + "\0" + key) + ".enc";
        const nativePath = `/data/user/0/${androidId}/no_backup/foundation-secure/${file}`;
        const bytes = readAndroidFile(nativePath);
        ensure(bytes.length > 16, "secure-state-file-missing");
        result[name] = {
          exists: true,
          size: bytes.length,
          sha256: digest(bytes),
          stat: checkedAndroidStat(
            command(adb, androidStatArguments(nativePath)).stdout,
            bytes.length,
          ),
        };
      }
    }
    return result;
  }
  const os =
    platform === "android"
      ? {
          serial: device,
          model: command(adb, [
            "shell",
            "getprop",
            "ro.product.model",
          ]).stdout.trim(),
          api: command(adb, [
            "shell",
            "getprop",
            "ro.build.version.sdk",
          ]).stdout.trim(),
        }
      : { simulator, container };
  return {
    base,
    device,
    operations,
    stop,
    read,
    write,
    remove,
    metadata,
    secureMetadata,
    os,
  };
}
async function invokeDiagnostic(platform, relative, recover) {
  const destination = await artifactPath(relative, true);
  const startedAt = Date.now();
  const result = command(
    process.execPath,
    [
      path.join(repository, "packages/tooling/accept-mobile-diagnostics.mjs"),
      "--platform",
      platform,
      "--mode",
      "config",
      "--output",
      relative,
      ...(recover ? ["--recover-config"] : []),
    ],
    { optional: true, timeout: 180000 },
  );
  let report = null;
  try {
    report = safeReport(
      await readFile(path.join(destination, "report.json"), "utf8"),
      platform,
    );
    ensure(report.observedAt >= startedAt, "stale-native-report");
  } catch {
    throw failure("diagnostic-report-missing-or-stale");
  }
  return {
    report,
    exitCode: result.status,
    signal: result.signal,
    startedAt,
    finishedAt: Date.now(),
  };
}
async function acceptRecovery(options) {
  const destination = await artifactPath(options.output, true);
  const runName = `run-${Date.now()}-${randomUUID().slice(0, 8)}`,
    relative = options.output + "/" + runName;
  const runDirectory = await artifactPath(relative, true);
  const evidence = {
    schemaVersion: 1,
    platform: options.platform,
    fault: options.fault,
    startedAt: Date.now(),
    completed: false,
    passed: false,
    producerOnly: true,
    evidence: relative,
    phase: "preflight",
    checks: {},
  };
  const save = async () => {
    const text = JSON.stringify(evidence, null, 2) + "\n";
    await writeFile(path.join(runDirectory, "report.json"), text);
    await writeFile(path.join(destination, "report.json"), text);
  };
  await save();
  let io,
    unlock,
    pointer,
    faultInjected = false,
    verified = false;
  try {
    const fixture = JSON.parse(
      await readFile(
        path.join(repository, "apps/mobile/src/foundation/configFixture.json"),
        "utf8",
      ),
    );
    ensure(
      fixture.enabled === true &&
        fixture.scope?.appId === "foundation-diagnostic" &&
        fixture.scope.environment === "development" &&
        fixture.scope.channel === "internal",
      "explicit-internal-fixture-required",
    );
    io = await deviceIO(options.platform);
    unlock = await lockPlatform(options.platform, io.device);
    evidence.os = io.os;
    const before = safeReport(
      (await io.read("staging/config-diagnostic-report.json")).toString("utf8"),
      options.platform,
    );
    ensure(
      Date.now() - before.observedAt >= 0 &&
        Date.now() - before.observedAt <= 30000,
      "fresh-current-report-required",
    );
    ensure(
      ["cached", "fresh"].includes(before.snapshot.status) &&
        before.snapshot.aEnabled === true &&
        before.snapshot.bEnabled === true &&
        before.snapshot.recoveryEnabled === true &&
        before.snapshot.expiresAt > Date.now(),
      "healthy-current-policy-required",
    );
    await io.stop();
    pointer = `pointers/configs/${before.scopeKey}.json`;
    const original = (await io.read(pointer)).toString("utf8");
    const current = sealedRecord(
      original,
      { scopeKey: before.scopeKey, platform: options.platform },
      fixture,
      false,
    );
    ensure(
      current.maxRevision === before.snapshot.revision &&
        current.kills.length === 0,
      "healthy-file-report-mismatch",
    );
    evidence.scopeKey = before.scopeKey;
    evidence.current = {
      version: current.version,
      revision: current.maxRevision,
    };
    evidence.before = before;
    evidence.pointer = {
      relative: pointer,
      before: await io.metadata(pointer),
    };
    evidence.secure = { beforeFault: await io.secureMetadata(before.scopeKey) };
    await writeFile(path.join(runDirectory, "original-cache.json"), original, {
      mode: 0o600,
    });
    evidence.phase = "injecting";
    await save();
    if (options.fault === "replay") {
      const source = await artifactPath(options.oldCache);
      const oldText = await readFile(source, "utf8");
      const old = sealedRecord(
        oldText,
        { scopeKey: before.scopeKey, platform: options.platform },
        fixture,
        true,
      );
      ensure(
        old.version < current.version && old.maxRevision <= current.maxRevision,
        "older-authentic-source-required",
      );
      evidence.replay = {
        source: options.oldCache,
        sha256: digest(oldText),
        version: old.version,
        revision: old.maxRevision,
        originSignatureVerified: true,
        sealProvenance:
          "operator-supplied-whole-prior-cache; MAC is verified only by native",
      };
      await writeFile(path.join(runDirectory, "fault-cache.json"), oldText, {
        mode: 0o600,
      });
      await io.write(pointer, oldText);
    } else if (options.fault === "missing") await io.remove(pointer);
    else {
      const bad = '{"b10ControlledFault":"invalid-public-config-record"}\n';
      await writeFile(path.join(runDirectory, "fault-cache.json"), bad, {
        mode: 0o600,
      });
      await io.write(pointer, bad);
    }
    faultInjected = true;
    evidence.phase = "fault-injected";
    evidence.pointer.injected = await io.metadata(pointer);
    evidence.secure.afterFault = await io.secureMetadata(before.scopeKey);
    await save();
    const rejectedRun = await invokeDiagnostic(
      options.platform,
      relative + "/rejected",
      false,
    );
    const rejected = rejectedRun.report;
    await io.stop();
    evidence.rejected = rejectedRun;
    evidence.secure.afterOrdinaryStartup = await io.secureMetadata(
      before.scopeKey,
    );
    ensure(
      rejected.scopeKey === before.scopeKey &&
        rejected.cacheInitial === "storage-error" &&
        rejected.snapshot.status === "storage-error" &&
        rejected.snapshot.aEnabled === false &&
        rejected.snapshot.bEnabled === false &&
        rejected.snapshot.recoveryEnabled === true &&
        (rejected.recoveryAttempts ?? 0) === 0 &&
        rejected.recoveryCompleted !== true,
      "ordinary-startup-did-not-fail-closed",
    );
    if (options.platform === "android")
      for (const name of ["enrollment", "floor"])
        ensure(
          evidence.secure.beforeFault[name].sha256 ===
            evidence.secure.afterFault[name].sha256 &&
            evidence.secure.beforeFault[name].sha256 ===
              evidence.secure.afterOrdinaryStartup[name].sha256,
          "secure-state-mutated-during-fault",
        );
    evidence.phase = "explicit-recovery";
    await save();
    const recoveryRun = await invokeDiagnostic(
      options.platform,
      relative + "/recovered",
      true,
    );
    const recovered = recoveryRun.report;
    await io.stop();
    evidence.recovered = recoveryRun;
    const recoveredText = (await io.read(pointer)).toString("utf8");
    const recoveredBody = sealedRecord(
      recoveredText,
      { scopeKey: before.scopeKey, platform: options.platform },
      fixture,
      false,
    );
    await writeFile(
      path.join(runDirectory, "recovered-cache.json"),
      recoveredText,
      { mode: 0o600 },
    );
    evidence.pointer.recovered = await io.metadata(pointer);
    evidence.secure.afterRecovery = await io.secureMetadata(before.scopeKey);
    evidence.recoveredFile = {
      version: recoveredBody.version,
      revision: recoveredBody.maxRevision,
      expiresAt: recoveredBody.last.payload.expiresAt,
    };
    evidence.checks = verifyRecoveryEvidence({
      before,
      rejected,
      recovered,
      current,
      recoveredBody,
    });
    evidence.checks.acceptanceRunnerPassed = recoveryRun.exitCode === 0;
    evidence.checks.onlyPublicPointerMutated = io.operations.every(
      (op) => op.target === pointer,
    );
    evidence.checks.secureEnrollmentRetained =
      options.platform === "android"
        ? evidence.secure.beforeFault.enrollment.sha256 ===
          evidence.secure.afterRecovery.enrollment.sha256
        : recovered.rows.recoverTrusted === true;
    evidence.checks.secureFloorRetained =
      options.platform === "android"
        ? evidence.secure.afterRecovery.floor.exists === true &&
          evidence.secure.beforeFault.floor.sha256 !==
            evidence.secure.afterRecovery.floor.sha256
        : recovered.rows.recoverTrusted === true &&
          recoveredBody.version > current.version;
    evidence.secure.proof =
      options.platform === "android"
        ? "target encrypted enrollment/floor hashes unchanged through injection+ordinary startup; enrollment retained and floor advanced by native recovery"
        : "Keychain not dumped; successful strict native recovery requires existing enrollment/floor, signed file version advanced; no Keychain command issued";
    verified = Object.values(evidence.checks).every((v) => v === true);
    ensure(verified, "recovery-evidence-gate-failed");
    evidence.passed = verified;
    evidence.phase = "verified";
  } catch (e) {
    evidence.errorCode =
      typeof e.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(e.code)
        ? e.code
        : "acceptance-failed";
    evidence.phase = "failed-or-unknown";
  } finally {
    if (
      io &&
      (faultInjected || io.operations.some((op) => op.target === pointer)) &&
      !verified
    ) {
      try {
        await io.stop();
        const bytes = await io.read(pointer, true);
        if (bytes !== null)
          await writeFile(
            path.join(runDirectory, "failure-observed-cache.json"),
            bytes,
            { mode: 0o600 },
          );
        // A partial/unknown native recovery may have committed: block by removing only its
        // public pointer, not by replaying the original or erasing secure metadata.
        await io.remove(pointer);
        evidence.failurePointer = await io.metadata(pointer);
        evidence.failureBlocked = evidence.failurePointer.exists === false;
      } catch {
        evidence.failureBlocked = false;
        evidence.cleanupErrorCode = "failure-blocking-unconfirmed";
      }
    }
    evidence.mutations = io?.operations ?? [];
    evidence.completed = true;
    evidence.finishedAt = Date.now();
    try {
      await save();
    } finally {
      if (unlock) await unlock();
    }
  }
  return evidence;
}
async function main() {
  const options = parseArguments(process.argv.slice(2));
  const evidence = await acceptRecovery(options);
  console.log(
    JSON.stringify({
      platform: options.platform,
      fault: options.fault,
      passed: evidence.passed,
      errorCode: evidence.errorCode,
      evidence: evidence.evidence,
      secureMetadataRetained:
        evidence.checks.secureEnrollmentRetained === true &&
        evidence.checks.secureFloorRetained === true,
      oldFileNotRestored: evidence.pointer?.before?.sha256
        ? evidence.mutations.every(
            (op) =>
              op.kind !== "write" ||
              op.sha256 !== evidence.pointer.before.sha256,
          )
        : undefined,
    }),
  );
  process.exitCode = evidence.passed ? 0 : 1;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch(() => {
    console.error(
      "Config recovery acceptance failed before completion; inspect evidence and use explicit trusted recovery.",
    );
    process.exitCode = 1;
  });
