import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const target = new URL("./ops-age-backup.test.mjs", import.meta.url).href;
function environment(enabled, root) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.OPS_AGE_TEST_ROOT;
  delete env.OPS_AGE_PYTHON_EXECUTABLE;
  delete env.FOUNDATION_OPS_AGE_TESTS;
  if (enabled) env.FOUNDATION_OPS_AGE_TESTS = "1";
  if (root) env.OPS_AGE_TEST_ROOT = root;
  return env;
}
function run(env, guard = "", moduleURL = target) {
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      guard + "\nawait import(" + JSON.stringify(moduleURL) + ");",
    ],
    { env, encoding: "utf8", timeout: 10000 },
  );
}
test("default age suite explicitly skips 21 with every public FS/child initializer guarded", () => {
  const guard = `import fs from 'node:fs';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';let calls=0;const deny=()=>{calls++;throw Error('unexpected-real-dependency-initialization');};for(const key of ['readFileSync','lstatSync','statSync','realpathSync','existsSync','readdirSync','openSync','mkdirSync','mkdtempSync','writeFileSync','rmSync'])fs[key]=deny;for(const key of ['readFile','lstat','stat','realpath','readdir','open','mkdir','mkdtemp','writeFile','rm'])fs.promises[key]=deny;for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=deny;syncBuiltinESMExports();process.on('exit',()=>{if(calls!==0)process.exitCode=9;});`;
  // Load the exact source before installing guards, excluding Node module-loader IO.
  // The imported module body, including any accidental eager dependency, is guarded.
  const source = fs.readFileSync(new URL(target));
  const moduleURL = "data:text/javascript;base64," + source.toString("base64");
  const x = run(environment(false), guard, moduleURL);
  assert.equal(
    x.status,
    0,
    JSON.stringify({
      stderr: x.stderr.slice(0, 2048),
      stdout: x.stdout.slice(0, 1024),
      error: x.error?.message,
      signal: x.signal,
    }),
  );
  assert.match(x.stdout, /skipped 21/);
  assert.doesNotMatch(x.stdout, /unexpected-real-dependency-initialization/);
});
test("explicitly enabled age suite without a private root fails rather than silently skipping", () => {
  const x = run(environment(true));
  assert.notEqual(x.status, 0);
  assert.match(x.stderr, /private-test-root-required/);
});
test("enabled private empty root fails missing tools before invoking an external tool", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "ops-age-missing-tools-")),
  );
  fs.chmodSync(root, 0o700);
  try {
    const x = run(environment(true, root));
    assert.notEqual(x.status, 0);
    assert.match(x.stderr, /private-test-tools-required/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function privateDummyTools() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "ops-age-preflight-")),
  );
  fs.chmodSync(root, 0o700);
  for (const name of ["bin", "work", "tests-private", "identities"])
    fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  for (const name of [
    "bin/age",
    "bin/age-keygen",
    "identities/correct.txt",
    "identities/wrong.txt",
  ])
    fs.writeFileSync(path.join(root, name), "not-a-real-tool-or-identity", {
      mode: 0o600,
    });
  return root;
}
const denyChild = `import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[key]=()=>{throw Error('must-not-start-real-child-before-preflight');};syncBuiltinESMExports();`;
test("enabled missing evidence fails before keygen, fixture import or services", () => {
  const root = privateDummyTools();
  try {
    const env = environment(true, root);
    env.TMPDIR = path.join(root, "tests-private");
    const result = run(env, denyChild);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /private-test-evidence-required/);
    assert.doesNotMatch(
      result.stderr,
      /must-not-start-real-child-before-preflight/,
    );
    assert.deepEqual(fs.readdirSync(path.join(root, "tests-private")), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("enabled unset or noncanonical TMPDIR fails before creating fixture data", () => {
  const root = privateDummyTools();
  fs.mkdirSync(path.join(root, "evidence"), { mode: 0o700 });
  fs.symlinkSync(
    path.join(root, "tests-private"),
    path.join(root, "tmp-alias"),
  );
  try {
    for (const value of [undefined, path.join(root, "tmp-alias")]) {
      const env = environment(true, root);
      delete env.TMPDIR;
      if (value !== undefined) env.TMPDIR = value;
      const result = run(env, denyChild);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /private-test-tmpdir-required/);
      assert.doesNotMatch(
        result.stderr,
        /must-not-start-real-child-before-preflight/,
      );
      assert.deepEqual(fs.readdirSync(path.join(root, "tests-private")), []);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
