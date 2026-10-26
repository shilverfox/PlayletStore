import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import {
  hash,
  tree,
  validateContext,
  verifyPackageLock,
  validateRelative,
} from "./build-support.mjs";
import { selectedSource, stageSources, verifyAsset } from "./prepare.mjs";
import {
  jobPlan,
  reservation,
  verifyRegistryManifest,
  command,
  validateEvidence,
  executeJob,
  cleanupOwnedContainer,
} from "./ci.mjs";
const inputs = JSON.parse(
  fs.readFileSync(new URL("./inputs.json", import.meta.url), "utf8"),
);
const temp = (t) => {
  const p = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "ops-age-image-pure-")),
  );
  fs.chmodSync(p, 0o700);
  t.after(() => fs.rmSync(p, { recursive: true, force: true }));
  return p;
};
function sourceFixture(t) {
  const root = temp(t);
  for (const rel of inputs.sourceFiles) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(
      p,
      rel.endsWith("package-lock.json")
        ? JSON.stringify({ lockfileVersion: 3, packages: { "": {} } })
        : "// public source fixture\n",
      { mode: 0o600 },
    );
  }
  return root;
}
const nonce = "1".repeat(32),
  digest = "a".repeat(64),
  image = "sha256:" + "b".repeat(64),
  containerID = "c".repeat(64);
const plan = jobPlan("portable-ci-job", digest, nonce);
function evidence() {
  return {
    schemaVersion: 1,
    status: "passed",
    job: plan.id,
    ownerNonce: plan.ownerNonce,
    contextSHA256: plan.contextSHA256,
    sourceFiles: inputs.sourceFiles.length,
    platform: "linux",
    architecture: "arm64",
    node: inputs.nodeVersion,
    python: "Python 3.11.2",
    age: "v1.3.2",
    uid: 10001,
    doctor: {
      exclusivePublishSupported: true,
      ageBinaryDigestVerified: true,
      python39AndStrictArchive: true,
    },
    tests: {
      "default-ci": { pass: 5, fail: 0, skipped: 21 },
      "enabled-real": { pass: 21, fail: 0, skipped: 0 },
    },
    sigsumVerified: false,
    productionStateTouched: false,
  };
}
function state() {
  return {
    Id: containerID,
    Image: image,
    State: { Status: "exited", ExitCode: 0, OOMKilled: false, Running: false },
    Config: {
      User: "10001:10001",
      Labels: {
        "foundation.ops-age.job": plan.id,
        "foundation.ops-age.nonce": plan.ownerNonce,
      },
    },
    HostConfig: {
      ReadonlyRootfs: true,
      NetworkMode: "none",
      Memory: 768 * 1024 * 1024,
      PidsLimit: 128,
      NanoCpus: 2e9,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      Privileged: false,
      PidMode: "",
      PortBindings: {},
    },
    Mounts: [
      { Type: "volume", Name: plan.volume, Destination: "/private", RW: true },
    ],
  };
}
function volume(p = plan, date = "2026-10-18T00:00:00Z") {
  return {
    Name: p.volume,
    Driver: "local",
    CreatedAt: date,
    Labels: {
      "foundation.ops-age.job": p.id,
      "foundation.ops-age.nonce": p.ownerNonce,
    },
  };
}
test("mere CI invocation without explicit opt-in reaches no Docker, fetch or private output", async (t) => {
  const root = temp(t),
    output = path.join(root, "absent");
  const oldSpawn = cp.spawn,
    oldFetch = globalThis.fetch;
  let calls = 0;
  cp.spawn = () => {
    calls++;
    throw Error("unexpected-Docker");
  };
  globalThis.fetch = () => {
    calls++;
    throw Error("unexpected-network");
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      executeJob({ environment: {}, output }),
      /explicit-image-job-opt-in-required/,
    );
    assert.equal(calls, 0);
    assert.equal(fs.existsSync(output), false);
  } finally {
    cp.spawn = oldSpawn;
    globalThis.fetch = oldFetch;
    syncBuiltinESMExports();
  }
});
test("source context includes exact compiled runtime inputs; ignores credentials and node_modules outside allowlist", (t) => {
  const root = sourceFixture(t);
  fs.mkdirSync(path.join(root, "secrets"));
  fs.writeFileSync(
    path.join(root, "secrets/unrelated.key"),
    "must-stay-outside",
  );
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(
    path.join(root, "node_modules/unrelated.js"),
    "must-stay-outside",
  );
  const dst = path.join(temp(t), "staged");
  const actual = stageSources(root, dst);
  assert.equal(actual.length, inputs.sourceFiles.length);
  assert.deepEqual(
    actual.map((x) => x.path).sort(),
    inputs.sourceFiles.slice().sort(),
  );
  assert.equal(fs.existsSync(path.join(dst, "secrets")), false);
});
test("selected source rejects traversal and both file/ancestor symlinks", (t) => {
  const root = sourceFixture(t),
    rel = inputs.sourceFiles[0],
    file = path.join(root, rel);
  assert.throws(
    () => selectedSource(root, "../outside"),
    /unsafe-context-path/,
  );
  const other = path.join(root, "other");
  fs.renameSync(file, other);
  fs.symlinkSync(other, file);
  assert.throws(() => selectedSource(root, rel), /source-symlink/);
  fs.unlinkSync(file);
  fs.renameSync(other, file);
  const parent = path.dirname(file),
    moved = parent + "-moved";
  fs.renameSync(parent, moved);
  fs.symlinkSync(moved, parent);
  assert.throws(() => selectedSource(root, rel), /source-symlink/);
});
test("source with hardlink, oversized bytes or raw private key marker cannot enter image", (t) => {
  const root = sourceFixture(t),
    rel = inputs.sourceFiles[0],
    p = path.join(root, rel);
  fs.linkSync(p, path.join(root, "hardlink"));
  assert.throws(() => selectedSource(root, rel), /source-file-type-or-size/);
  fs.unlinkSync(path.join(root, "hardlink"));
  fs.writeFileSync(p, "-----BEGIN PRIVATE KEY-----\nnot-a-key");
  assert.throws(() => selectedSource(root, rel), /private-key-in-source-input/);
  fs.writeFileSync(p, Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.throws(() => selectedSource(root, rel), /source-file-type-or-size/);
});
test("existing staging target is preserved rather than merged or overwritten", (t) => {
  const root = sourceFixture(t),
    target = temp(t);
  fs.writeFileSync(path.join(target, "sentinel"), "original");
  assert.throws(() => stageSources(root, target), /source-stage-must-be-new/);
  assert.equal(
    fs.readFileSync(path.join(target, "sentinel"), "utf8"),
    "original",
  );
});
test("npm lock requires official HTTPS registry, sha512 and no install script or links", () => {
  const entry = {
    resolved: "https://registry.npmjs.org/example/-/example-1.0.0.tgz",
    integrity: "sha512-YWJjZA==",
  };
  const make = (v) =>
    Buffer.from(
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": {}, "node_modules/example": v },
      }),
    );
  verifyPackageLock(make(entry));
  for (const edit of [
    { resolved: "http://registry.npmjs.org/example" },
    { resolved: "https://attacker.invalid/archive" },
    { integrity: undefined },
    { hasInstallScript: true },
    { link: true },
  ])
    assert.throws(() => verifyPackageLock(make({ ...entry, ...edit })));
});
test("external context digest rejects coherent manifest rollback, extra files and byte tamper", (t) => {
  const root = temp(t);
  fs.writeFileSync(path.join(root, "a"), "original");
  const create = () =>
    fs.writeFileSync(
      path.join(root, "context-manifest.json"),
      JSON.stringify({
        schemaVersion: 1,
        files: tree(root).filter((x) => x.path !== "context-manifest.json"),
      }),
    );
  create();
  const expected = hash(
    fs.readFileSync(path.join(root, "context-manifest.json")),
  );
  validateContext(root, expected);
  fs.writeFileSync(path.join(root, "a"), "tampered");
  assert.throws(
    () => validateContext(root, expected),
    /context-file-digest-or-set-mismatch/,
  );
  create();
  assert.throws(
    () => validateContext(root, expected),
    /context-manifest-digest-mismatch/,
  );
  fs.writeFileSync(path.join(root, "b"), "unapproved");
  assert.throws(
    () => validateContext(root),
    /context-file-digest-or-set-mismatch/,
  );
});
test("context rejects symlink even if manifest can describe a matching regular file", (t) => {
  const root = temp(t);
  fs.writeFileSync(path.join(root, "a"), "bytes");
  fs.symlinkSync(path.join(root, "a"), path.join(root, "alias"));
  assert.throws(() => tree(root), /context-symlink/);
  for (const rel of ["/abs", "a/../escape", "a\\b", "a\u0000b"])
    assert.throws(() => validateRelative(rel));
});
test("upstream content pin rejects altered asset or size overflow", () => {
  const original = Buffer.from("official-pinned-test-content");
  assert.deepEqual(verifyAsset(original, hash(original)), original);
  assert.throws(
    () => verifyAsset(Buffer.from("tamper"), hash(original)),
    /upstream-asset-digest-mismatch/,
  );
  assert.throws(
    () => verifyAsset(Buffer.alloc(32 * 1024 * 1024 + 1), hash(original)),
    /upstream-asset-size/,
  );
});
test("attempt nonce changes image/container identity while same logical job shares reservation name", () => {
  const other = jobPlan(plan.id, digest, "2".repeat(32));
  assert.notEqual(other.imageTag, plan.imageTag);
  assert.notEqual(other.container, plan.container);
  assert.equal(other.volume, plan.volume);
  for (const id of ["../escape", "job;kill", "UPPERCASE", "tiny"])
    assert.throws(() => jobPlan(id, digest, nonce));
  assert.throws(
    () => jobPlan(plan.id, digest, ""),
    /random-owner-nonce-required/,
  );
});
test("idempotent volume-create concurrent loser and ABA replacement fail ownership instead of sharing", () => {
  const other = jobPlan(plan.id, digest, "2".repeat(32));
  const winner = volume(plan);
  assert.equal(reservation(winner, plan), winner.CreatedAt);
  assert.throws(
    () => reservation(winner, other),
    /reservation-owned-by-another-attempt/,
  );
  assert.throws(
    () => reservation(volume(other), plan, winner.CreatedAt),
    /reservation-owned-by-another-attempt/,
  );
  assert.throws(
    () =>
      reservation(volume(plan, "2026-10-18T00:00:01Z"), plan, winner.CreatedAt),
    /reservation-ABA/,
  );
});
test("result cannot claim pass without exact attempt/container/image/isolation and fresh source digest", () => {
  assert.equal(
    validateEvidence(evidence(), state(), plan, image, containerID),
    true,
  );
  const edits = [
    (r, s) => {
      r.contextSHA256 = "f".repeat(64);
    },
    (r, s) => {
      r.ownerNonce = "2".repeat(32);
    },
    (r, s) => {
      r.tests["enabled-real"].pass = 0;
    },
    (r, s) => {
      s.State.ExitCode = 1;
    },
    (r, s) => {
      s.State.Running = true;
    },
    (r, s) => {
      s.Config.Labels["foundation.ops-age.nonce"] = "2".repeat(32);
    },
    (r, s) => {
      s.Id = "d".repeat(64);
    },
    (r, s) => {
      s.Image = "sha256:" + "d".repeat(64);
    },
    (r, s) => {
      s.Mounts.push({ Type: "bind", Destination: "/host" });
    },
    (r, s) => {
      s.HostConfig.Privileged = true;
    },
    (r, s) => {
      s.HostConfig.NetworkMode = "host";
    },
    (r, s) => {
      s.HostConfig.PortBindings = { "80/tcp": [{}] };
    },
    (r, s) => {
      r.doctor.exclusivePublishSupported = false;
    },
  ];
  for (const edit of edits) {
    const r = evidence(),
      s = state();
    edit(r, s);
    assert.throws(() => validateEvidence(r, s, plan, image, containerID));
  }
});
test("registry token response is bounded before parse; 429 never falls back to tag or cached digest", async () => {
  let calls = 0;
  await assert.rejects(
    verifyRegistryManifest(async () => {
      calls++;
      return new Response("x".repeat(65537));
    }),
    /registry-response-size/,
  );
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(
    verifyRegistryManifest(async () => {
      calls++;
      return calls === 1
        ? new Response(JSON.stringify({ token: "synthetic-public-readonly" }))
        : new Response("{}", { status: 429 });
    }),
    /pinned-manifest-unavailable/,
  );
  assert.equal(calls, 2);
});
test("official primary manifest fixture verifies a pullable manifest digest independently of configID", async () => {
  const manifest = Buffer.from(
    "ewogICJzY2hlbWFWZXJzaW9uIjogMiwKICAibWVkaWFUeXBlIjogImFwcGxpY2F0aW9uL3ZuZC5vY2kuaW1hZ2UubWFuaWZlc3QudjEranNvbiIsCiAgImNvbmZpZyI6IHsKICAgICJtZWRpYVR5cGUiOiAiYXBwbGljYXRpb24vdm5kLm9jaS5pbWFnZS5jb25maWcudjEranNvbiIsCiAgICAiZGlnZXN0IjogInNoYTI1NjpiM2I4NDc5OGExZDk0YTdlMTU1ZjA1OWIzYTJmMTI1NzI1NTc4ZDA3MzhlNDA0ZmQ2ZDk3NmNmMmRjZDExOTEyIiwKICAgICJzaXplIjogNjczMAogIH0sCiAgImxheWVycyI6IFsKICAgIHsKICAgICAgIm1lZGlhVHlwZSI6ICJhcHBsaWNhdGlvbi92bmQub2NpLmltYWdlLmxheWVyLnYxLnRhcitnemlwIiwKICAgICAgImRpZ2VzdCI6ICJzaGEyNTY6Yzc1Zjk4OWEyMjlkMTJiMmQyNjEzYTU5OTdkZTlmZjM1NDZmNjY0YzIyZGE5MjQ4NzIwMDMzYTI0MTAyMjBmNiIsCiAgICAgICJzaXplIjogMjgxMzcxNzkKICAgIH0sCiAgICB7CiAgICAgICJtZWRpYVR5cGUiOiAiYXBwbGljYXRpb24vdm5kLm9jaS5pbWFnZS5sYXllci52MS50YXIrZ3ppcCIsCiAgICAgICJkaWdlc3QiOiAic2hhMjU2OmYzYjdmYTA3NmZlNjNiMTIxMThjODdlYzdjODQxMzNkYjc5MGM0OTQyMDgxMjczZmQ2ZjcxZjkxNTk4ZDI5N2QiLAogICAgICAic2l6ZSI6IDMzMTQKICAgIH0sCiAgICB7CiAgICAgICJtZWRpYVR5cGUiOiAiYXBwbGljYXRpb24vdm5kLm9jaS5pbWFnZS5sYXllci52MS50YXIrZ3ppcCIsCiAgICAgICJkaWdlc3QiOiAic2hhMjU2OjBjODQ3NjE1NTMxMDY1ZjY5ZWE2ZGRjNTU0YmI0MDA2NzQ1NWU0MmFhOTI3NGUyOWJmMTI0NWRjMDMxNDA4ODgiLAogICAgICAic2l6ZSI6IDUxMDIxNDg4CiAgICB9LAogICAgewogICAgICAibWVkaWFUeXBlIjogImFwcGxpY2F0aW9uL3ZuZC5vY2kuaW1hZ2UubGF5ZXIudjEudGFyK2d6aXAiLAogICAgICAiZGlnZXN0IjogInNoYTI1NjpmODk1MWU4NzFiMjU2OWJiZDkwYTA0NjFhYWRjOTUyNmJlYjdkYTUwMTc2OWYyNWUwMmEwYzkyMWVkODE5YzgwIiwKICAgICAgInNpemUiOiAxNzEyOTk0CiAgICB9LAogICAgewogICAgICAibWVkaWFUeXBlIjogImFwcGxpY2F0aW9uL3ZuZC5vY2kuaW1hZ2UubGF5ZXIudjEudGFyK2d6aXAiLAogICAgICAiZGlnZXN0IjogInNoYTI1Njo2NjA5NWQzMDY0ZDFiMTgzOTlkMDc2YjNiOTMxMDhkMTJhMGYzNTJhZGU2MzRjNTVjMTFmYzE3NzBkMTRkZDVkIiwKICAgICAgInNpemUiOiA0NDgKICAgIH0KICBdLAogICJhbm5vdGF0aW9ucyI6IHsKICAgICJjb20uZG9ja2VyLm9mZmljaWFsLWltYWdlcy5iYXNoYnJldy5hcmNoIjogImFybTY0djgiLAogICAgIm9yZy5vcGVuY29udGFpbmVycy5pbWFnZS5iYXNlLmRpZ2VzdCI6ICJzaGEyNTY6YTFiODZkYjUyY2UzZGFlZjA4OWU0NWFhYmUzNmRmZWM0MDkxZjgyNDY0YzI1YzFmZGNmMDNkZTE5N2NiZTgyYSIsCiAgICAib3JnLm9wZW5jb250YWluZXJzLmltYWdlLmJhc2UubmFtZSI6ICJkZWJpYW46Ym9va3dvcm0tc2xpbSIsCiAgICAib3JnLm9wZW5jb250YWluZXJzLmltYWdlLmNyZWF0ZWQiOiAiMjAyNi0xMC0xNFQxODoyOTo1NFoiLAogICAgIm9yZy5vcGVuY29udGFpbmVycy5pbWFnZS5yZXZpc2lvbiI6ICJmMjcxMjUyMzBiM2MzNjdkY2Y2MzA0M2VhM2ZlMjg2ZmIzZDA5MTRjIiwKICAgICJvcmcub3BlbmNvbnRhaW5lcnMuaW1hZ2Uuc291cmNlIjogImh0dHBzOi8vZ2l0aHViLmNvbS9ub2RlanMvZG9ja2VyLW5vZGUuZ2l0I2YyNzEyNTIzMGIzYzM2N2RjZjYzMDQzZWEzZmUyODZmYjNkMDkxNGM6MjQvYm9va3dvcm0tc2xpbSIsCiAgICAib3JnLm9wZW5jb250YWluZXJzLmltYWdlLnVybCI6ICJodHRwczovL2h1Yi5kb2NrZXIuY29tL18vbm9kZSIsCiAgICAib3JnLm9wZW5jb250YWluZXJzLmltYWdlLnZlcnNpb24iOiAiMjQtYm9va3dvcm0tc2xpbSIKICB9Cn0=",
    "base64",
  );
  let calls = 0;
  const result = await verifyRegistryManifest(async () =>
    ++calls === 1
      ? new Response(JSON.stringify({ token: "synthetic-public-readonly" }))
      : new Response(manifest),
  );
  assert.equal(result.manifestDigest, inputs.baseManifestDigest);
  assert.equal(result.configDigest, inputs.baseConfigDigest);
  assert.notEqual(result.manifestDigest, result.configDigest);
  assert.equal(calls, 2);
});
test("command UTF8 decoding preserves multibyte character across distinct stdout chunks", async (t) => {
  const root = temp(t);
  const result = await command(
    process.execPath,
    [
      "-e",
      "const b=Buffer.from('雪');process.stdout.write(b.subarray(0,1));setTimeout(()=>process.stdout.write(b.subarray(1)),25)",
    ],
    { log: path.join(root, "utf8.log") },
  );
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "雪");
});
test("cancel physically awaits exact child exit and keeps private raw bytes without exposing them in error", async (t) => {
  const root = temp(t),
    controller = new AbortController();
  let error;
  try {
    await command(
      process.execPath,
      [
        "-e",
        "process.stdout.write('READY synthetic-sensitive-bytes');setInterval(()=>{},1000)",
      ],
      {
        log: path.join(root, "cancel.log"),
        signal: controller.signal,
        onStdout: () => controller.abort(),
      },
    );
  } catch (e) {
    error = e;
  }
  assert.equal(error.message, "command-cancelled");
  assert.throws(() => process.kill(error.pid, 0), { code: "ESRCH" });
  assert.ok(
    fs.readFileSync(error.log, "utf8").includes("synthetic-sensitive-bytes"),
  );
  assert.equal(fs.statSync(error.log).mode & 0o777, 0o600);
  assert.ok(!error.message.includes("synthetic-sensitive-bytes"));
});
test("log EIO cannot escape data callback or leave actual child alive", async (t) => {
  const root = temp(t),
    original = fs.writeSync;
  let error;
  fs.writeSync = () => {
    throw Error("synthetic-EIO");
  };
  try {
    await command(
      process.execPath,
      ["-e", "process.stdout.write('READY');setInterval(()=>{},1000)"],
      { log: path.join(root, "eio.log") },
    );
  } catch (e) {
    error = e;
  } finally {
    fs.writeSync = original;
  }
  assert.equal(error.message, "command-log-write-failed");
  assert.throws(() => process.kill(error.pid, 0), { code: "ESRCH" });
});
test("log short writes are completed while output cap physically kills oversized producer", async (t) => {
  const root = temp(t),
    original = fs.writeSync;
  fs.writeSync = (fd, data, offset, length) =>
    original(fd, data, offset, Math.min(length, 2));
  try {
    const result = await command(
      process.execPath,
      ["-e", "process.stdout.write('whole bytes')"],
      { log: path.join(root, "short.log") },
    );
    assert.equal(result.stdout, "whole bytes");
    assert.equal(fs.readFileSync(result.log, "utf8"), "whole bytes");
  } finally {
    fs.writeSync = original;
  }
  let error;
  try {
    await command(
      process.execPath,
      [
        "-e",
        "process.stdout.write('x'.repeat(100000));setInterval(()=>{},1000)",
      ],
      { log: path.join(root, "cap.log"), maxBytes: 64 },
    );
  } catch (e) {
    error = e;
  }
  assert.equal(error.message, "command-output-limit");
  assert.throws(() => process.kill(error.pid, 0), { code: "ESRCH" });
  assert.ok(fs.statSync(error.log).size <= 64);
});

test("cleanup binds immutable created container ID and refuses ABA name/nonce replacement", async () => {
  const calls = [];
  const foreign = state();
  foreign.Id = "d".repeat(64);
  foreign.Config.Labels["foundation.ops-age.nonce"] = "2".repeat(32);
  foreign.State.Running = true;
  const oldDeleted = {
    inspect: async (ref) => {
      calls.push(["inspect", ref]);
      return ref === containerID ? null : foreign;
    },
    run: async (args) => {
      calls.push(args);
    },
  };
  const missing = await cleanupOwnedContainer(
    oldDeleted,
    plan,
    image,
    containerID,
  );
  assert.equal(missing.runtimeTerminated, false);
  assert.deepEqual(calls, [["inspect", containerID]]);
  calls.length = 0;
  await assert.rejects(
    cleanupOwnedContainer(oldDeleted, plan, image, undefined),
    /cleanup-owner-nonce/,
  );
  assert.equal(
    calls.some((x) => x[0] === "kill"),
    false,
  );
  const owned = state();
  owned.State.Status = "running";
  owned.State.Running = true;
  calls.length = 0;
  const api = {
    inspect: async (ref) => {
      calls.push(["inspect", ref]);
      return owned;
    },
    run: async (args) => {
      calls.push(args);
      if (args[0] === "kill") {
        owned.State.Running = false;
        owned.State.Status = "exited";
      }
    },
  };
  const complete = await cleanupOwnedContainer(api, plan, image, containerID);
  assert.equal(complete.runtimeTerminated, true);
  assert.deepEqual(
    calls.filter((x) => x[0] === "kill"),
    [["kill", "--signal", "KILL", containerID]],
  );
  assert.deepEqual(
    calls.filter((x) => x[0] === "wait"),
    [["wait", containerID]],
  );
});
test("close failure after actual child exit reports failure rather than claiming durable evidence", async (t) => {
  const root = temp(t),
    original = fs.closeSync;
  let error;
  fs.closeSync = (fd) => {
    original(fd);
    throw Error("synthetic-close-fault");
  };
  try {
    await command(
      process.execPath,
      ["-e", "process.stdout.write('complete bytes')"],
      { log: path.join(root, "close.log") },
    );
  } catch (e) {
    error = e;
  } finally {
    fs.closeSync = original;
  }
  assert.equal(error.message, "command-log-close-failed");
  assert.throws(() => process.kill(error.pid, 0), { code: "ESRCH" });
});
test("timeout physically closes exact child before returning and retains bounded private log", async (t) => {
  const root = temp(t);
  let error;
  try {
    await command(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      log: path.join(root, "timeout.log"),
      timeout: 200,
    });
  } catch (e) {
    error = e;
  }
  assert.equal(error.message, "command-timeout");
  assert.throws(() => process.kill(error.pid, 0), { code: "ESRCH" });
  assert.ok(fs.existsSync(error.log));
});

test("cleanup-only command can converge with bounded in-memory receipt when host evidence disk is unavailable", async (t) => {
  const root = temp(t);
  const unavailable = path.join(root, "nonexistent", "control.log");
  const result = await command(
    process.execPath,
    ["-e", "process.stdout.write(JSON.stringify({Stopped:true}))"],
    { log: unavailable, allowUnlogged: true },
  );
  assert.equal(result.code, 0);
  assert.equal(result.logUnavailable, true);
  assert.deepEqual(JSON.parse(result.stdout), { Stopped: true });
  assert.throws(() => process.kill(result.pid, 0), { code: "ESRCH" });
  const original = fs.writeSync;
  fs.writeSync = () => {
    throw Error("synthetic-cleanup-log-EIO");
  };
  try {
    const r = await command(
      process.execPath,
      ["-e", "process.stdout.write(JSON.stringify({Stopped:true}))"],
      { log: path.join(root, "control-eio.log"), allowUnlogged: true },
    );
    assert.equal(r.logUnavailable, true);
    assert.deepEqual(JSON.parse(r.stdout), { Stopped: true });
    assert.throws(() => process.kill(r.pid, 0), { code: "ESRCH" });
  } finally {
    fs.writeSync = original;
  }
});
