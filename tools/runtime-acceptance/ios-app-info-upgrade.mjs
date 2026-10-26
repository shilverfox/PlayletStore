import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  lstatSync,
  existsSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

// Explicit existing simulator only. Never erase, uninstall or alter Boot state.
const { values } = parseArgs({
  options: {
    device: { type: "string" },
    "old-app": { type: "string" },
    "new-app": { type: "string" },
    output: { type: "string" },
    "bundle-id": {
      type: "string",
      default: "org.foundation.appinfo.native-upgrade",
    },
  },
});
for (const key of ["device", "old-app", "new-app", "output"])
  assert(values[key], `Missing --${key}`);
const output = path.resolve(values.output);
mkdirSync(output, { recursive: true });
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const oldApp = path.resolve(values["old-app"]),
  newApp = path.resolve(values["new-app"]);
const bundleID = values["bundle-id"];
for (const app of [oldApp, newApp]) {
  const converted = spawnSync(
    "/usr/bin/plutil",
    ["-convert", "json", "-o", "-", path.join(app, "Info.plist")],
    { encoding: "utf8" },
  );
  assert.equal(converted.status, 0, converted.stderr);
  const info = JSON.parse(converted.stdout);
  assert.equal(
    info.CFBundleIdentifier,
    bundleID,
    "Probe app CFBundleIdentifier must match --bundle-id",
  );
  assert.equal(
    info.CFBundleExecutable,
    "AppInfoProbe",
    "Unexpected probe executable",
  );
}
assert.equal(
  hash(path.join(oldApp, "main.jsbundle")),
  hash(path.join(newApp, "main.jsbundle")),
);
const events = [],
  processes = [];
let activeBackup;
function sim(...args) {
  const p = spawnSync("xcrun", ["simctl", ...args], {
    encoding: "utf8",
    timeout: 30000,
  });
  events.push({
    command: ["xcrun", "simctl", ...args],
    status: p.status,
    stdout: p.stdout,
    stderr: p.stderr,
  });
  assert.equal(p.status, 0, p.stderr);
  return p.stdout.trim();
}
function terminate() {
  const p = spawnSync(
    "xcrun",
    ["simctl", "terminate", values.device, bundleID],
    { encoding: "utf8", timeout: 15000 },
  );
  events.push({
    command: ["xcrun", "simctl", "terminate", values.device, bundleID],
    status: p.status,
    stdout: p.stdout,
    stderr: p.stderr,
  });
}
function launch(label) {
  const state = { text: "", records: [] };
  const argv = ["simctl", "launch", "--console-pty", values.device, bundleID];
  const child = spawn("xcrun", argv);
  const lifecycle = {
    command: ["xcrun", ...argv],
    hostChildPID: child.pid,
    label,
    startedAt: new Date().toISOString(),
  };
  events.push(lifecycle);
  child.on("exit", (status, signal) => {
    lifecycle.status = status;
    lifecycle.signal = signal;
  });
  processes.push(child);
  const log = path.join(output, `${label}-console.log`);
  function receive(chunk) {
    state.text += chunk.toString();
    writeFileSync(log, state.text);
    state.records = state.text.split(/\r?\n/).flatMap((line) => {
      const at = line.indexOf("FOUNDATION_APP_INFO_PROBE ");
      if (at < 0) return [];
      try {
        return [
          JSON.parse(
            line.slice(at + "FOUNDATION_APP_INFO_PROBE ".length).trim(),
          ),
        ];
      } catch {
        return [];
      }
    });
  }
  child.stdout.on("data", receive);
  child.stderr.on("data", receive);
  return state;
}
async function waitRecord(state, predicate, timeout = 30000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const record = state.records.find(predicate);
    if (record) return record;
    await delay(100);
  }
  throw new Error("Timed out waiting for actual RN probe record");
}
function identityPath() {
  return path.join(
    sim("get_app_container", values.device, bundleID, "data"),
    "Library",
    "Application Support",
    "foundation-app-info",
    "installation.id",
  );
}
function replaceWithFIFO(file) {
  assert(lstatSync(file).isFile());
  const original = {
    file,
    sha256: hash(file),
    mode: lstatSync(file).mode & 0o777,
    backup: `${file}.acceptance-${process.pid}.preserved`,
  };
  assert(!existsSync(original.backup));
  renameSync(file, original.backup);
  activeBackup = original;
  const mk = spawnSync("mkfifo", ["-m", "600", file], { encoding: "utf8" });
  assert.equal(mk.status, 0, mk.stderr);
  assert(lstatSync(file).isFIFO());
  original.fifoInode = lstatSync(file).ino;
  return original;
}
function restore() {
  if (!activeBackup) return;
  const b = activeBackup;
  if (existsSync(b.file)) {
    assert(lstatSync(b.file).isFIFO());
    unlinkSync(b.file);
  }
  assert.equal(hash(b.backup), b.sha256);
  renameSync(b.backup, b.file);
  assert.equal(hash(b.file), b.sha256);
  assert.equal(lstatSync(b.file).mode & 0o777, b.mode);
  activeBackup = undefined;
}
const report = {
  scope:
    "Actual RN JS -> native exported method on a dedicated existing iOS simulator. Controlled HEAD old implementation versus final installed npm Pod library; not a published package version-to-version upgrade.",
  device: values.device,
  bundleID,
  oldNativeSHA256: hash(path.join(oldApp, "AppInfoProbe")),
  newNativeSHA256: hash(path.join(newApp, "AppInfoProbe")),
  frozenProbeSHA256: hash(path.join(oldApp, "main.jsbundle")),
};
try {
  assert.notEqual(report.oldNativeSHA256, report.newNativeSHA256);
  terminate();
  sim("install", values.device, oldApp);
  const old = launch("old");
  report.oldValid = await waitRecord(old, (r) => r.status === "resolved");
  const oldFile = identityPath();
  assert.equal(readFileSync(oldFile, "utf8"), report.oldValid.installationId);
  const preserved = replaceWithFIFO(oldFile);
  report.originalIdentitySHA256 = preserved.sha256;
  report.originalFileMode = preserved.mode;
  report.oldContainerIdentityPath = oldFile;
  report.oldFIFO = await waitRecord(
    old,
    (r) => r.sequence > report.oldValid.sequence && r.code === "PROBE_TIMEOUT",
  );
  assert(report.oldFIFO.elapsedMs >= 1400);
  assert.equal(lstatSync(oldFile).ino, preserved.fifoInode);
  report.oldFIFOInodeRetained = true;
  sim(
    "io",
    values.device,
    "screenshot",
    path.join(output, "old-fifo-timeout.png"),
  );
  terminate();
  restore();
  sim("install", values.device, newApp);
  const newFile = identityPath();
  report.newContainerIdentityPath = newFile;
  assert.equal(hash(newFile), preserved.sha256);
  const current = launch("new");
  report.newValid = await waitRecord(current, (r) => r.status === "resolved");
  assert.equal(report.newValid.installationId, report.oldValid.installationId);
  const beforeFIFO = replaceWithFIFO(newFile);
  report.newFIFO = await waitRecord(
    current,
    (r) => r.sequence > report.newValid.sequence && r.code === "E_APP_INFO",
  );
  assert(report.newFIFO.elapsedMs < 1200);
  assert.equal(lstatSync(newFile).ino, beforeFIFO.fifoInode);
  report.newFIFOInodeRetained = true;
  sim(
    "io",
    values.device,
    "screenshot",
    path.join(output, "new-fifo-rejected.png"),
  );
  restore();
  report.newRestored = await waitRecord(
    current,
    (r) => r.sequence > report.newFIFO.sequence && r.status === "resolved",
  );
  assert.equal(
    report.newRestored.installationId,
    report.oldValid.installationId,
  );
  assert.equal(hash(newFile), preserved.sha256);
  sim(
    "io",
    values.device,
    "screenshot",
    path.join(output, "new-original-identity-restored.png"),
  );
  report.originalIdentityRestored = true;
  report.noUninstallEraseOrBootStateMutation = true;
  report.status = "PASSED";
} catch (error) {
  report.status = "FAILED";
  report.error = String(error.stack || error);
  process.exitCode = 1;
} finally {
  terminate();
  try {
    restore();
    report.cleanupIdentityRestored = true;
  } catch (error) {
    report.cleanupError = String(error);
    process.exitCode = 1;
  }
  for (const child of processes) child.kill("SIGTERM");
  writeFileSync(
    path.join(output, "commands.json"),
    JSON.stringify(events, null, 2) + "\n",
  );
  writeFileSync(
    path.join(output, "verification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
console.log(
  JSON.stringify({
    status: report.status,
    oldFIFO: report.oldFIFO,
    newFIFO: report.newFIFO,
    originalIdentityRestored: report.originalIdentityRestored,
  }),
);
