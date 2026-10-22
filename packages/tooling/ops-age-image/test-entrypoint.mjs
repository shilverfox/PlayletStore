import fs from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { doctor } from "/opt/candidate/packages/tooling/ops-age-backup.mjs";
const inputs = JSON.parse(
  fs.readFileSync("/build-context/inputs.json", "utf8"),
);
const hash = (p) =>
  createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const call = (exe, args, { env = process.env, timeout = 180000 } = {}) =>
  spawnSync(exe, args, {
    env,
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
try {
  process.umask(0o077);
  assert.equal(process.platform, "linux");
  assert.equal(process.arch, "arm64");
  assert.equal(process.getuid(), 10001);
  assert.equal(process.versions.node, inputs.nodeVersion);
  const job = process.env.OPS_AGE_JOB_ID;
  assert.match(job ?? "", /^[a-z][a-z0-9-]{7,47}$/);
  for (const p of [
    "/private",
    "/private/bin",
    "/private/work",
    "/private/tests-private",
    "/private/identities",
    "/private/evidence",
  ]) {
    const s = fs.lstatSync(p);
    assert.ok(
      s.isDirectory() &&
        !s.isSymbolicLink() &&
        s.uid === 10001 &&
        (s.mode & 0o077) === 0,
    );
  }
  const ownerNonce = process.env.OPS_AGE_OWNER_NONCE;
  assert.match(ownerNonce ?? "", /^[0-9a-f]{32}$/);
  fs.writeFileSync(
    "/private/owner.json",
    JSON.stringify({ schemaVersion: 1, job, ownerNonce }),
    { flag: "wx", mode: 0o600 },
  );
  const contextSHA256 = hash("/build-context/context-manifest.json");
  assert.equal(
    contextSHA256,
    process.env.OPS_AGE_CONTEXT_SHA256,
    "expected-runtime-context-mismatch",
  );
  const manifest = JSON.parse(
    fs.readFileSync("/build-context/context-manifest.json", "utf8"),
  );
  for (const rel of inputs.sourceFiles) {
    const v = manifest.files.find((x) => x.path === "source/" + rel);
    assert.ok(v);
    assert.equal(
      hash("/opt/candidate/" + rel),
      v.sha256,
      "runtime-source-mismatch",
    );
  }
  for (const [name, digest] of Object.entries(inputs.age.binaries)) {
    assert.equal(hash("/opt/age/" + name), digest);
    fs.copyFileSync(
      "/opt/age/" + name,
      "/private/bin/" + name,
      fs.constants.COPYFILE_EXCL,
    );
    fs.chmodSync("/private/bin/" + name, 0o500);
  }
  for (const name of ["correct", "wrong"]) {
    const r = call("/private/bin/age-keygen", [
      "-o",
      "/private/identities/" + name + ".txt",
    ]);
    fs.writeFileSync("/private/evidence/keygen-" + name + ".stderr", r.stderr, {
      flag: "wx",
      mode: 0o600,
    });
    assert.equal(r.status, 0, "official-keygen-failed");
    fs.chmodSync("/private/identities/" + name + ".txt", 0o600);
  }
  const python = fs.realpathSync("/usr/bin/python3");
  const doc = await doctor({
    ageExecutable: "/private/bin/age",
    ageExecutableSHA256: inputs.age.binaries.age,
    pythonExecutable: python,
    workDirectory: "/private/work",
  });
  fs.writeFileSync(
    "/private/evidence/doctor.json",
    JSON.stringify(doc, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  const results = {};
  for (const enabled of [false, true]) {
    const env = { ...process.env, TMPDIR: "/private/tests-private" };
    delete env.NODE_TEST_CONTEXT;
    delete env.OPS_AGE_TEST_ROOT;
    delete env.FOUNDATION_OPS_AGE_TESTS;
    if (enabled) {
      env.FOUNDATION_OPS_AGE_TESTS = "1";
      env.OPS_AGE_TEST_ROOT = "/private";
      env.OPS_AGE_PYTHON_EXECUTABLE = python;
    }
    const names = [
      "ops-age-backup.test.mjs",
      ...(!enabled ? ["ops-age-optin.test.mjs"] : []),
    ];
    const r = call(
      process.execPath,
      [
        "--test",
        "--test-reporter=tap",
        ...names.map((x) => "/opt/candidate/packages/tooling/" + x),
      ],
      { env },
    );
    const label = enabled ? "enabled-real" : "default-ci";
    fs.writeFileSync(
      "/private/evidence/" + label + ".log",
      r.stdout + "\n" + r.stderr,
      { flag: "wx", mode: 0o600 },
    );
    assert.equal(r.status, 0, label + "-failed");
    const expected = {
      pass: enabled
        ? inputs.expectedTests.realPass
        : inputs.expectedTests.portablePass,
      fail: 0,
      skipped: enabled ? 0 : inputs.expectedTests.defaultRealSkip,
    };
    for (const [k, v] of Object.entries(expected))
      assert.match(
        r.stdout,
        new RegExp("^# " + k + " " + v + "$", "m"),
        label + "-counts",
      );
    results[label] = expected;
  }
  const result = {
    schemaVersion: 1,
    status: "passed",
    job,
    ownerNonce,
    contextSHA256,
    sourceFiles: inputs.sourceFiles.length,
    platform: process.platform,
    architecture: process.arch,
    node: process.versions.node,
    python: call(python, ["--version"]).stdout.trim(),
    age: call("/opt/age/age", ["--version"]).stdout.trim(),
    uid: process.getuid(),
    doctor: doc,
    tests: results,
    privateEvidence: "/private/evidence",
    sigsumVerified: false,
    productionStateTouched: false,
  };
  fs.writeFileSync(
    "/private/evidence/result.json",
    JSON.stringify(result, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(JSON.stringify(result));
} catch {
  console.error("ops-age-image-job-failed-private-evidence-retained");
  process.exitCode = 1;
}
