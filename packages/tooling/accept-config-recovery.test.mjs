import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  parseArguments,
  verifyRecoveryEvidence,
  androidStatArguments,
  checkedAndroidStat,
  androidFileProbeArguments,
  checkedAndroidProbe,
  readAndroidFile,
  androidIdentityArguments,
  checkedAndroidIdentity,
  prepareAndroidReplacement,
} from "./accept-config-recovery.mjs";
const native =
  "/data/user/0/com.boilerplate/files/foundation/staging/probe.json";
function proof() {
  const key = "a".repeat(64);
  return {
    now: 1000,
    before: {
      scopeKey: key,
      snapshot: {
        status: "fresh",
        aEnabled: true,
        bEnabled: true,
        recoveryEnabled: true,
        expiresAt: 2000,
      },
    },
    rejected: {
      scopeKey: key,
      cacheInitial: "storage-error",
      recoveryAttempts: 0,
      recoveryCompleted: false,
      snapshot: {
        status: "storage-error",
        aEnabled: false,
        bEnabled: false,
        recoveryEnabled: true,
      },
    },
    recovered: {
      scopeKey: key,
      cacheInitial: "storage-error",
      recoveryAttempts: 1,
      recoveryCompleted: true,
      rows: {
        initialized: true,
        nativeCacheReadable: true,
        protectedRecoveryEnabled: true,
        latestPolicyAccepted: true,
        recoverTrusted: true,
      },
      codes: {},
      snapshot: {
        status: "fresh",
        revision: 4,
        expiresAt: 2000,
        aEnabled: true,
        bEnabled: true,
        recoveryEnabled: true,
      },
    },
    current: { maxRevision: 4, version: 20 },
    recoveredBody: {
      scopeKey: key,
      maxRevision: 4,
      version: 21,
      kills: [],
      last: { payload: { expiresAt: 2000 } },
    },
  };
}
test("valid evidence gates require the full observed transition", () =>
  assert.equal(
    Object.values(verifyRecoveryEvidence(proof())).every(Boolean),
    true,
  ));
const cases = [
  [
    "expired baseline",
    "healthyBaseline",
    (p) => {
      p.before.snapshot.expiresAt = 999;
    },
  ],
  [
    "completed failed recovery",
    "explicitRecoveryCompleted",
    (p) => {
      p.recovered.rows.recoverTrusted = false;
    },
  ],
  [
    "recovery not completed",
    "explicitRecoveryCompleted",
    (p) => {
      p.recovered.recoveryCompleted = false;
    },
  ],
  [
    "ordinary startup auto-repaired",
    "automaticRepairAbsent",
    (p) => {
      p.rejected.recoveryAttempts = 1;
    },
  ],
  [
    "ordinary startup already fresh",
    "initialStorageError",
    (p) => {
      p.rejected.snapshot.status = "fresh";
    },
  ],
  [
    "wrong account scope",
    "sameScope",
    (p) => {
      p.recovered.scopeKey = "b".repeat(64);
    },
  ],
  [
    "expired recovery report",
    "freshPolicy",
    (p) => {
      p.recovered.snapshot.expiresAt = 999;
    },
  ],
  [
    "module B remains blocked",
    "publicModulesRecovered",
    (p) => {
      p.recovered.snapshot.bEnabled = false;
    },
  ],
  [
    "file version not advanced",
    "secureVersionAdvanced",
    (p) => {
      p.recoveredBody.version = 20;
    },
  ],
  [
    "file policy revision lowered",
    "secureVersionAdvanced",
    (p) => {
      p.recoveredBody.maxRevision = 3;
    },
  ],
  [
    "empty native rows",
    "nativeRowsPassed",
    (p) => {
      p.recovered.rows = {};
    },
  ],
];
for (const [name, gate, mutate] of cases)
  test(`false-success rejected: ${name}`, () => {
    const p = proof();
    mutate(p);
    assert.equal(verifyRecoveryEvidence(p)[gate], false);
  });
test("CLI rejects traversal, duplicate arguments, incomplete replay and unused old-cache", () => {
  const valid = [
    "--platform",
    "android",
    "--fault",
    "missing",
    "--output",
    "artifacts/test",
  ];
  assert.equal(parseArguments(valid).fault, "missing");
  for (const args of [
    [],
    [...valid, "--platform", "ios"],
    [...valid, "--unknown", "x"],
    [
      "--platform",
      "android",
      "--fault",
      "missing",
      "--output",
      "artifacts/../secret",
    ],
    [
      "--platform",
      "android",
      "--fault",
      "replay",
      "--output",
      "artifacts/test",
    ],
    [...valid, "--old-cache", "artifacts/unused.json"],
  ])
    assert.throws(() => parseArguments(args));
});
test("ADB argv joining actually executes unquoted pipes; quoted constant reaches stat as one format argument", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "adb-shell-join-"));
  try {
    await mkdir(path.join(directory, "bin"));
    await writeFile(
      path.join(directory, "bin/stat"),
      '#!/bin/sh\nprintf "%s\\n" "$@"\n',
      { mode: 0o700 },
    );
    const env = {
      ...process.env,
      PATH: path.join(directory, "bin") + ":" + process.env.PATH,
    };
    const broken = spawnSync(
      "sh",
      ["-c", ["stat", "-c", "%s|%a|%U|%G|%Y", native].join(" ")],
      { encoding: "utf8", env },
    );
    assert.notEqual(broken.status, 0);
    const fixed = spawnSync(
      "sh",
      ["-c", androidStatArguments(native).slice(1).join(" ")],
      { encoding: "utf8", env },
    );
    assert.equal(fixed.status, 0);
    assert.deepEqual(fixed.stdout.trim().split("\n"), [
      "-c",
      "%s|%a|%U|%G|%Y",
      native,
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("stat output cannot pass with wrong size, missing fields, invalid mode or a noninteger timestamp", () => {
  assert.equal(
    checkedAndroidStat("32|600|u0_a142|u0_a142|1791919557\n", 32),
    "32|600|u0_a142|u0_a142|1791919557",
  );
  for (const raw of [
    "31|600|u0_a142|u0_a142|1791919557",
    "32|600|u0_a142|u0_a142",
    "32|999|u0_a142|u0_a142|1791919557",
    "32|600|u0_a142|u0_a142|NaN",
    "cat: file missing",
  ])
    assert.throws(() => checkedAndroidStat(raw, 32));
});
test("untrusted paths cannot escape the app sandbox or become adb shell expressions", () => {
  for (const raw of [
    native + "; touch /tmp/side-effect",
    native + "$(id)",
    "/data/user/0/other.app/files/foundation/file",
    "/data/user/0/com.boilerplate/no_backup/../secret",
  ]) {
    assert.throws(() => androidStatArguments(raw));
    assert.throws(() => androidFileProbeArguments(raw));
  }
});
test("only explicit clean missing probe is optional; exec-out cat error text at exit zero is not proof of bytes", () => {
  assert.equal(
    checkedAndroidProbe({ status: 44, stdout: "", stderr: "" }),
    "missing",
  );
  assert.equal(
    checkedAndroidProbe({ status: 0, stdout: "", stderr: "" }),
    "file",
  );
  for (const result of [
    { status: 0, stdout: "cat: No such file or directory", stderr: "" },
    { status: 44, stdout: "", stderr: "Permission denied" },
    ...[1, 45, 46, 47, 127, null].map((status) => ({
      status,
      stdout: "",
      stderr: "",
    })),
    { status: 0, stdout: "", stderr: "adb: device offline" },
    { status: null, stdout: "", stderr: "", signal: "SIGTERM" },
  ])
    assert.throws(() => checkedAndroidProbe(result));
});
test("bad/replay fault identity rejects root ownership, malformed permissions or missing SELinux labels", () => {
  const expected = {
    uid: 10142,
    gid: 10142,
    mode: "600",
    selinux: "u:object_r:app_data_file:s0:c142,c256,c512,c768",
  };
  assert.deepEqual(
    checkedAndroidIdentity("10142|10142|600|" + expected.selinux),
    expected,
  );
  for (const raw of [
    "0|0|600|" + expected.selinux,
    "10142|10142|999|" + expected.selinux,
    "10142|10142|600|?",
    "10142|10142|600",
    "10142|10142|600|" + expected.selinux + ";id",
  ])
    assert.throws(() => checkedAndroidIdentity(raw));
});
// Separately opt in on an already running internal Android host. No force-stop,
// current pointer/secure state mutations, fixture/service launch, or recovery call.
test(
  "actual ADB missing/read/identity proof using independent temporary app file",
  { skip: process.env.FOUNDATION_ACCEPT_CONFIG_ADB_TESTS !== "1" },
  async () => {
    const adb = "/Users/lee/Library/Android/sdk/platform-tools/adb",
      base = "/data/user/0/com.boilerplate/files/foundation/staging";
    const run = (args, optional = false) => {
      const r = spawnSync(adb, args, {
        encoding: "utf8",
        timeout: 20000,
        maxBuffer: 1048576,
      });
      if (!optional)
        assert.equal(r.status, 0, "Independent temporary ADB command failed");
      return r;
    };
    const identity = checkedAndroidIdentity(
        run(androidIdentityArguments(base + "/config-diagnostic-report.json"))
          .stdout,
      ),
      temp = base + "/read-proof.accept-" + randomUUID() + ".tmp",
      link = temp + ".link",
      dir = temp + ".directory",
      payload = "Independent B10 public file byte proof\n";
    try {
      const bad = run(["exec-out", "cat", temp], true);
      assert.equal(bad.status, 0);
      assert.match(bad.stdout, /No such file/);
      assert.equal(readAndroidFile(temp, true), null);
      assert.throws(() => readAndroidFile(temp), /native-file-missing/);
      assert.deepEqual(
        prepareAndroidReplacement(temp, payload, identity),
        identity,
      );
      assert.equal(readAndroidFile(temp).toString("utf8"), payload);
      assert.equal(
        run(["shell", "su", String(identity.uid), "cat", temp]).stdout,
        payload,
      );
      run(["shell", "ln", "-s", temp, link]);
      assert.throws(
        () => readAndroidFile(link, true),
        /native-file-symlink-rejected/,
      );
      run(["shell", "mkdir", dir]);
      assert.throws(
        () => readAndroidFile(dir, true),
        /native-file-type-rejected/,
      );
    } finally {
      run(["shell", "rm", "-f", link, temp]);
      run(["shell", "rmdir", dir], true);
    }
  },
);
