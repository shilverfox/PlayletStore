import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { inspectSignedIOSApp } from "../../packages/tooling/ios-candidate-key-signing-gate.mjs";

const { values } = parseArgs({
  options: {
    device: { type: "string" },
    url: { type: "string" },
    output: { type: "string" },
    expect: { type: "string" },
  },
});
assert(
  values.device &&
    values.url &&
    values.output &&
    ["confirmation", "rejection"].includes(values.expect),
);
assert(values.url.startsWith("foundation-debug://scene-probe-"));
const output = path.resolve(values.output);
assert(!existsSync(output));
mkdirSync(output, { recursive: true });
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const location = spawnSync(
  "xcrun",
  [
    "simctl",
    "get_app_container",
    values.device,
    "org.reactjs.native.example.Boilerplate",
    "app",
  ],
  { encoding: "utf8" },
);
assert.equal(location.status, 0, location.stderr);
const app = location.stdout.trim(),
  info = inspectSignedIOSApp(app);
assert.equal(
  info.info.CFBundleIdentifier,
  "org.reactjs.native.example.Boilerplate",
);
assert.equal(
  info.info.FoundationInternalHost,
  values.expect === "confirmation" ? "YES" : "NO",
);
const command = ["xcrun", "simctl", "openurl", values.device, values.url];
const report = {
  startedAt: new Date().toISOString(),
  driverSHA256: hash(import.meta.filename),
  device: values.device,
  command,
  installedNativeSHA256: hash(path.join(app, "Boilerplate")),
  installedBundleSHA256: hash(path.join(app, "main.jsbundle")),
  scope:
    "OS URL request only. Accepted requests may require an actual system Open confirmation; this tool alone does not establish RN delivery.",
};
writeFileSync(
  path.join(output, "inputs-at-start.json"),
  JSON.stringify(report, null, 2) + "\n",
);
const result = spawnSync(command[0], command.slice(1), {
  encoding: "utf8",
  timeout: 30000,
});
Object.assign(report, {
  exitCode: result.status,
  stdout: result.stdout,
  stderr: result.stderr,
});
const expected =
  values.expect === "confirmation" ? result.status === 0 : result.status !== 0;
report.status = expected
  ? values.expect === "confirmation"
    ? "OS_REQUEST_ACCEPTED_PENDING_UI"
    : "OS_REJECTED"
  : "FAILED";
writeFileSync(
  path.join(output, "verification.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify({ status: report.status }));
process.exitCode = expected ? 0 : 1;
