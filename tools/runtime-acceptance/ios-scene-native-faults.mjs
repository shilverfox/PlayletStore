import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  existsSync,
  openSync,
  closeSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { inspectSignedIOSApp } from "../../packages/tooling/ios-candidate-key-signing-gate.mjs";

// Exercise only the existing trusted internal -FoundationBootFault gate.
// The driver never edits ledger/keychain/session/identity or reinstalls an app.
const { values } = parseArgs({
  options: { device: { type: "string" }, output: { type: "string" } },
});
assert(values.device && values.output);
const output = path.resolve(values.output);
assert(!existsSync(output));
mkdirSync(output, { recursive: true });
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const report = {
  startedAt: new Date().toISOString(),
  driverSHA256: hash(import.meta.filename),
  device: values.device,
  commands: [],
  scope:
    "Three native internal pre-scene fault exits -> normal launch into native recovery. No persistence manipulation. Read-only ledger payload is observational; native subsequent HMAC admission provides authority.",
};
function sim(args, required = true, timeout = 30000) {
  const p = spawnSync("xcrun", ["simctl", ...args], {
    encoding: "utf8",
    timeout,
  });
  report.commands.push({
    argv: ["xcrun", "simctl", ...args],
    status: p.status,
    signal: p.signal,
    stdout: p.stdout,
    stderr: p.stderr,
    error: p.error?.message,
  });
  if (required) assert.equal(p.status, 0, p.stderr);
  return p.stdout?.trim() || "";
}
try {
  const identifier = "org.reactjs.native.example.Boilerplate";
  const app = sim(["get_app_container", values.device, identifier, "app"]);
  const actual = inspectSignedIOSApp(app);
  assert.equal(actual.info.CFBundleIdentifier, identifier);
  assert.equal(
    actual.info.FoundationInternalHost,
    "YES",
    "Native fault testing is forbidden for Production",
  );
  assert.equal(actual.entitlementsSource, "simulator-embedded-der-and-xml");
  report.nativeSHA256 = hash(path.join(app, "Boilerplate"));
  report.bundleSHA256 = hash(path.join(app, "main.jsbundle"));
  report.nativeSourceSHA256AtStart = Object.fromEntries(
    [
      "AppDelegade.swift",
      "FoundationSceneDelegate.swift",
      "FoundationSceneHostState.swift",
    ].map((n) => [n, hash(path.join("apps/mobile/ios/Boilerplate", n))]),
  );
  const container = sim([
    "get_app_container",
    values.device,
    identifier,
    "data",
  ]);
  const evidence = path.join(
    container,
    "Library/Application Support/foundation/staging/scene-probe",
  );
  const prior = existsSync(evidence) ? readdirSync(evidence).sort() : [];
  const ledger = path.join(
    container,
    "Library/Application Support/foundation-boot/state.json",
  );
  const identity = path.join(
    container,
    "Library/Application Support/foundation-app-info/installation.id",
  );
  report.identitySHA256Before = hash(identity);
  const initialState = JSON.parse(
    JSON.parse(readFileSync(ledger, "utf8")).payload,
  );
  assert.equal(
    initialState.hostPending,
    false,
    "Begin only after actual probe markHostReady",
  );
  assert.equal(
    initialState.hostFailures,
    0,
    "Begin only from a healthy native host",
  );
  writeFileSync(
    path.join(output, "inputs-at-start.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  report.observedNativeCommittedStates = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    sim(["terminate", values.device, identifier], false);
    const stdout = sim(
      [
        "launch",
        "--console-pty",
        values.device,
        identifier,
        "-FoundationBootFault",
      ],
      false,
      10000,
    );
    writeFileSync(path.join(output, `fault-${attempt + 1}.log`), stdout);
    const envelope = JSON.parse(readFileSync(ledger, "utf8")),
      state = JSON.parse(envelope.payload);
    report.observedNativeCommittedStates.push({
      attempt: attempt + 1,
      ledgerSHA256: hash(ledger),
      bootId: state.bootId,
      hostFailures: state.hostFailures,
      hostPending: state.hostPending,
    });
    assert.equal(state.hostPending, true);
    assert.equal(state.hostFailures, attempt);
  }
  const log = path.join(output, "recovery-console.log"),
    fd = openSync(log, "w");
  const argv = ["simctl", "launch", "--console-pty", values.device, identifier];
  const child = spawn("xcrun", argv, { stdio: ["ignore", fd, fd] });
  closeSync(fd);
  child.unref();
  report.commands.push({ argv: ["xcrun", ...argv], hostProcessPID: child.pid });
  const deadline = Date.now() + 30000;
  while (
    Date.now() < deadline &&
    !readFileSync(log, "utf8").includes("presentation=recovery")
  )
    await delay(100);
  assert(readFileSync(log, "utf8").includes("presentation=recovery"));
  await delay(2000);
  assert(!readFileSync(log, "utf8").includes("presentation=rn-start"));
  assert.deepEqual(
    existsSync(evidence) ? readdirSync(evidence).sort() : [],
    prior,
    "Recovery must not mount a probe RN realm",
  );
  assert.equal(hash(identity), report.identitySHA256Before);
  sim([
    "io",
    values.device,
    "screenshot",
    path.join(output, "native-recovery.png"),
  ]);
  report.noNewReactRealmInRecovery = true;
  report.identityPreserved = true;
  report.status = "PASSED";
} catch (error) {
  report.status = "FAILED";
  report.error = String(error.stack || error);
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString();
writeFileSync(
  path.join(output, "verification.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify({ status: report.status, device: report.device }));
