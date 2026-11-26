import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  existsSync,
  openSync,
  closeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { inspectSignedIOSApp } from "../../packages/tooling/ios-candidate-key-signing-gate.mjs";

// Test-only existing simulator driver. Never erases, uninstalls or writes native
// Boot/Session/Keychain files. Probe evidence uses the existing public Files API.
const { values } = parseArgs({
  options: {
    device: { type: "string" },
    app: { type: "string" },
    output: { type: "string" },
    bundle: { type: "string" },
    map: { type: "string" },
    expect: { type: "string", default: "ready" },
    "launch-arg": { type: "string", multiple: true },
    "cold-url": { type: "string" },
  },
});
for (const key of ["device", "app", "output"])
  assert(values[key], `Missing --${key}`);
assert(["ready", "recovery", "original"].includes(values.expect));
const root = process.cwd(),
  output = path.resolve(values.output),
  original = path.resolve(values.app);
assert(
  !existsSync(output),
  "Use a new output directory for each actual execution",
);
mkdirSync(output, { recursive: true });
const work = mkdtempSync(path.join(tmpdir(), "main-scene-run-"));
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const report = {
  startedAt: new Date().toISOString(),
  driverSHA256: hash(import.meta.filename),
  device: values.device,
  scope:
    "Actual main-host scene runtime; test-only JS substitution is separate from original Production entry acceptance.",
  commands: [],
};
let streamChild;
function run(argv, required = true) {
  const p = spawnSync(argv[0], argv.slice(1), {
    encoding: "utf8",
    timeout: 30000,
  });
  report.commands.push({
    argv,
    status: p.status,
    stdout: p.stdout,
    stderr: p.stderr,
  });
  if (required) assert.equal(p.status, 0, p.stderr);
  return p.stdout?.trim() || "";
}
function sim(...args) {
  return run(["xcrun", "simctl", ...args]);
}
function textHashes(binary) {
  const b = readFileSync(binary),
    slices = [];
  if (b.readUInt32BE(0) === 0xcafebabe) {
    for (let n = 0; n < b.readUInt32BE(4); n++)
      slices.push({
        cpu: b.readUInt32BE(8 + n * 20),
        base: b.readUInt32BE(16 + n * 20),
      });
  } else slices.push({ cpu: b.readUInt32LE(4), base: 0 });
  return slices.map(({ cpu, base }) => {
    assert.equal(b.readUInt32LE(base), 0xfeedfacf);
    let cmd = base + 32;
    for (let n = 0; n < b.readUInt32LE(base + 16); n++) {
      if (b.readUInt32LE(cmd) === 0x19)
        for (let i = 0; i < b.readUInt32LE(cmd + 64); i++) {
          const s = cmd + 72 + i * 80;
          if (
            b
              .subarray(s, s + 16)
              .toString()
              .replaceAll("\0", "") === "__text"
          ) {
            const size = Number(b.readBigUInt64LE(s + 40)),
              offset = base + b.readUInt32LE(s + 48);
            return {
              cpu,
              sha256: createHash("sha256")
                .update(b.subarray(offset, offset + size))
                .digest("hex"),
            };
          }
        }
      cmd += b.readUInt32LE(cmd + 4);
    }
    throw Error("Missing native __text section");
  });
}
function evidenceFiles(container) {
  const directory = path.join(
    container,
    "Library/Application Support/foundation/staging/scene-probe",
  );
  return existsSync(directory)
    ? readdirSync(directory)
        .filter((n) => /^scene-probe-[a-f0-9]+\.json$/.test(n))
        .map((n) => path.join(directory, n))
    : [];
}
try {
  const sourceFiles = [
    "apps/mobile/ios/Boilerplate/AppDelegate.swift",
    "apps/mobile/ios/Boilerplate/FoundationSceneDelegate.swift",
    "apps/mobile/ios/Boilerplate/FoundationSceneHostState.swift",
    "apps/mobile/ios/Boilerplate/Info.plist",
    "apps/mobile/ios/Boilerplate/Info.Production.plist",
    "tools/runtime-acceptance/ios-main-scene-probe.js",
    "tools/runtime-acceptance/rspack.main-scene.mjs",
  ];
  report.sourceSHA256AtStart = Object.fromEntries(
    sourceFiles.map((p) => [p, hash(path.join(root, p))]),
  );
  const before = inspectSignedIOSApp(original);
  assert.equal(
    before.info.CFBundleIdentifier,
    "org.reactjs.native.example.Boilerplate",
  );
  assert.equal(before.entitlementsSource, "simulator-embedded-der-and-xml");
  if (values["cold-url"]) {
    assert.equal(
      before.info.FoundationInternalHost,
      "YES",
      "Cold developer URL probe requires the internal host",
    );
    assert(values["cold-url"].startsWith("foundation-debug://"));
  }
  const executable = before.info.CFBundleExecutable;
  report.originalNativeSHA256 = hash(path.join(original, executable));
  report.originalBundleSHA256 = hash(path.join(original, "main.jsbundle"));
  if (values.map) report.actualMapSHA256 = hash(values.map);
  report.nativeTextSHA256 = textHashes(path.join(original, executable));
  const app = path.join(work, "Boilerplate.app");
  run(["cp", "-cR", original, app]);
  if (values.bundle) {
    writeFileSync(path.join(app, "main.jsbundle"), readFileSync(values.bundle));
    report.probeBundleSHA256 = hash(values.bundle);
    if (values.map) report.probeMapSHA256 = hash(values.map);
    // Xcode stores Simulator identity in __TEXT XML+DER. Its *outer* CodeSign
    // xcent is empty; adding Simulator identity again to outer metadata fails
    // macOS spawn policy, even if codesign --verify passes.
    const outer = run(["codesign", "-d", "--entitlements", ":-", original]);
    if (outer) {
      const p = spawnSync(
        "/usr/bin/plutil",
        ["-convert", "json", "-o", "-", "-"],
        { input: outer, encoding: "utf8" },
      );
      assert.equal(p.status, 0);
      assert.deepEqual(JSON.parse(p.stdout), {});
    }
    const ent = path.join(work, "outer-empty.plist");
    writeFileSync(
      ent,
      '<?xml version="1.0"?><plist version="1.0"><dict/></plist>',
    );
    run([
      "codesign",
      "--force",
      "--sign",
      "-",
      "--entitlements",
      ent,
      "--timestamp=none",
      "--generate-entitlement-der",
      app,
    ]);
    const after = inspectSignedIOSApp(app);
    assert.deepEqual(after.entitlements, before.entitlements);
    assert.deepEqual(
      textHashes(path.join(app, executable)),
      report.nativeTextSHA256,
    );
    report.sameNativeTextAndSimulatorIdentityAfterTestJSSubstitution = true;
  }
  report.actualNativeSHA256 = hash(path.join(app, executable));
  report.actualBundleSHA256 = hash(path.join(app, "main.jsbundle"));
  writeFileSync(
    path.join(output, "inputs-at-start.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  run(
    [
      "xcrun",
      "simctl",
      "terminate",
      values.device,
      before.info.CFBundleIdentifier,
    ],
    false,
  );
  sim("install", values.device, app);
  const container = sim(
    "get_app_container",
    values.device,
    before.info.CFBundleIdentifier,
    "data",
  );
  const priorFiles = new Set(evidenceFiles(container));
  const identity = path.join(
    container,
    "Library/Application Support/foundation-app-info/installation.id",
  );
  if (existsSync(identity)) report.identitySHA256BeforeLaunch = hash(identity);
  const log = path.join(output, "console.log"),
    fd = openSync(log, "w");
  if (values["cold-url"]) {
    const argv = [
      "simctl",
      "spawn",
      values.device,
      "log",
      "stream",
      "--style",
      "compact",
      "--predicate",
      'process == "Boilerplate"',
    ];
    streamChild = spawn("xcrun", argv, { stdio: ["ignore", fd, fd] });
    streamChild.unref();
    report.commands.push({
      argv: ["xcrun", ...argv],
      hostProcessPID: streamChild.pid,
    });
    closeSync(fd);
    await delay(500);
    sim("openurl", values.device, values["cold-url"]);
  } else {
    const argv = [
      "simctl",
      "launch",
      "--console-pty",
      values.device,
      before.info.CFBundleIdentifier,
      ...(values["launch-arg"] || []),
    ];
    const child = spawn("xcrun", argv, { stdio: ["ignore", fd, fd] });
    closeSync(fd);
    child.unref();
    report.commands.push({
      argv: ["xcrun", ...argv],
      hostProcessPID: child.pid,
    });
  }
  const deadline = Date.now() + 45000;
  let records;
  while (Date.now() < deadline) {
    if (
      values.expect === "recovery" &&
      existsSync(log) &&
      readFileSync(log, "utf8").includes("presentation=recovery")
    )
      break;
    if (values.expect === "original" && existsSync(log)) {
      const text = readFileSync(log, "utf8");
      if (
        text.includes("presentation=rn-start") &&
        text.includes("lifecycle=active")
      )
        break;
    }
    for (const f of evidenceFiles(container)) {
      if (priorFiles.has(f)) continue;
      try {
        const events = JSON.parse(readFileSync(f, "utf8"));
        if (events.some((e) => e.event === "host-ready")) {
          records = events;
          report.evidenceFile = f;
        }
      } catch {}
    }
    if (records) break;
    await delay(100);
  }
  if (values.expect === "ready") {
    assert(records, "No actual fresh RN host-ready evidence before deadline");
    writeFileSync(
      path.join(output, "rn-events.json"),
      JSON.stringify(records, null, 2) + "\n",
    );
    report.ready = records.find((e) => e.event === "ready");
    assert.equal(
      readFileSync(identity, "utf8"),
      report.ready.value.info.installationId,
    );
    if (report.identitySHA256BeforeLaunch)
      assert.equal(hash(identity), report.identitySHA256BeforeLaunch);
  } else if (values.expect === "original") {
    const text = readFileSync(log, "utf8");
    assert(
      text.includes("presentation=rn-start") &&
        text.includes("lifecycle=active"),
    );
    assert.equal((text.match(/presentation=rn-start/g) || []).length, 1);
    report.originalEntrySceneStartedOnce = true;
    report.businessReadinessClaim = false;
  } else assert(readFileSync(log, "utf8").includes("presentation=recovery"));
  sim("io", values.device, "screenshot", path.join(output, "runtime.png"));
  run([
    "tar",
    "-czf",
    path.join(output, "actual-installed.app.tgz"),
    "-C",
    work,
    "Boilerplate.app",
  ]);
  if (values.bundle)
    writeFileSync(
      path.join(output, "probe.jsbundle"),
      readFileSync(values.bundle),
    );
  if (values.map)
    writeFileSync(
      path.join(
        output,
        values.bundle ? "probe.jsbundle.map" : "original.jsbundle.map",
      ),
      readFileSync(values.map),
    );
  report.status = "PASSED";
  report.applicationLeftRunningForSubsequentUIAcceptance = true;
} catch (error) {
  report.status = "FAILED";
  report.error = String(error.stack || error);
  process.exitCode = 1;
} finally {
  streamChild?.kill("SIGTERM");
  rmSync(work, { recursive: true, force: true });
  report.temporaryEngineeringDirectoryRemoved = true;
  report.finishedAt = new Date().toISOString();
  writeFileSync(
    path.join(output, "verification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
console.log(
  JSON.stringify({
    status: report.status,
    device: report.device,
    ready: report.ready?.value?.info?.installationId,
  }),
);
