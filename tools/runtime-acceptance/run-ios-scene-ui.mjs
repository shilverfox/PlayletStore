import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  openSync,
  closeSync,
  readdirSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    device: { type: "string" },
    xctestrun: { type: "string" },
    output: { type: "string" },
    test: { type: "string" },
    "compiled-test-source": { type: "string" },
  },
});
for (const key of [
  "device",
  "xctestrun",
  "output",
  "test",
  "compiled-test-source",
])
  assert(values[key]);
assert(
  [
    "testNativeRecoveryRetry",
    "testBackgroundForegroundRetainsRN",
    "testPreparedReloadRetainsInstallation",
    "testConfirmPendingOpenURL",
    "testColdDeveloperURL",
  ].includes(values.test),
);
const output = path.resolve(values.output);
assert(!existsSync(output));
mkdirSync(output, { recursive: true });
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const fixture = "tools/runtime-acceptance/ios-scene-ui-tests.swift";
assert.equal(
  hash(fixture),
  hash(values["compiled-test-source"]),
  "UI runner compiled input differs from formal fixture",
);
const app = spawnSync(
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
assert.equal(app.status, 0, app.stderr);
const installed = app.stdout.trim();
const data = spawnSync(
  "xcrun",
  [
    "simctl",
    "get_app_container",
    values.device,
    "org.reactjs.native.example.Boilerplate",
    "data",
  ],
  { encoding: "utf8" },
);
assert.equal(data.status, 0, data.stderr);
const evidence = path.join(
  data.stdout.trim(),
  "Library/Application Support/foundation/staging/scene-probe",
);
const evidenceNames = () =>
  existsSync(evidence)
    ? readdirSync(evidence).filter((n) =>
        /^scene-probe-[a-f0-9]+\.json$/.test(n),
      )
    : [];
const beforeEvidence = Object.fromEntries(
  evidenceNames().map((n) => [n, hash(path.join(evidence, n))]),
);
const args = [
  "test-without-building",
  "-xctestrun",
  path.resolve(values.xctestrun),
  "-destination",
  `id=${values.device}`,
  "-only-testing:SceneUI/MainSceneUI/" + values.test,
  "-parallel-testing-enabled",
  "NO",
  "-resultBundlePath",
  path.join(output, "results.xcresult"),
];
const report = {
  startedAt: new Date().toISOString(),
  scope:
    "Actual XCTest UI automation against installed main host; no Boot/Session/Keychain file mutations.",
  device: values.device,
  command: ["xcodebuild", ...args],
  driverSHA256: hash(import.meta.filename),
  fixtureSHA256: hash(fixture),
  actualCompiledTestSourceSHA256: hash(values["compiled-test-source"]),
  xctestrunSHA256: hash(values.xctestrun),
  installedNativeSHA256: hash(path.join(installed, "Boilerplate")),
  installedBundleSHA256: hash(path.join(installed, "main.jsbundle")),
};
writeFileSync(
  path.join(output, "inputs-at-start.json"),
  JSON.stringify(report, null, 2) + "\n",
);
const fd = openSync(path.join(output, "xcode-test.log"), "w");
const test = spawnSync("xcodebuild", args, {
  stdio: ["ignore", fd, fd],
  timeout: 180000,
});
closeSync(fd);
report.exitCode = test.status;
report.status = test.status === 0 ? "PASSED" : "FAILED";
const changed = Object.fromEntries(
  evidenceNames()
    .filter((n) => hash(path.join(evidence, n)) !== beforeEvidence[n])
    .map((n) => [n, JSON.parse(readFileSync(path.join(evidence, n), "utf8"))]),
);
writeFileSync(
  path.join(output, "actual-rn-evidence-after-ui.json"),
  JSON.stringify(changed, null, 2) + "\n",
);
if (test.error) report.error = String(test.error);
report.finishedAt = new Date().toISOString();
writeFileSync(
  path.join(output, "verification.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    status: report.status,
    device: report.device,
    test: values.test,
  }),
);
process.exitCode = test.status === 0 ? 0 : 1;
