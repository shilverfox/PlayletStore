import test, { before, after } from "node:test";
const enabled = process.env.FOUNDATION_OPS_AGE_TESTS === "1";
const cases = [
  "doctor actually checks pinned age, Python and no-clobber directory publication on this filesystem",
  "real age encrypted five-service SQLite snapshot restores through original digest gate; restart HTTP reads survive",
  "separate actual CLI export and restore are usable without inline identity or secret output",
  "actual age rejects corrupt-final-byte before archive parsing or formal target creation",
  "actual age rejects truncated before archive parsing or formal target creation",
  "actual age rejects wrong-identity before archive parsing or formal target creation",
  "valid age authentication never substitutes for independent trusted snapshot digest",
  "authenticated ciphertext with modified snapshot bytes still fails original inventory gate",
  "real age authenticated unsafe tar traversal cannot escape private staging or publish",
  "real age authenticated unsafe tar absolute cannot escape private staging or publish",
  "real age authenticated unsafe tar symlink cannot escape private staging or publish",
  "real age authenticated unsafe tar duplicate cannot escape private staging or publish",
  "real age authenticated unsafe tar oversized-pax cannot escape private staging or publish",
  "existing file, empty directory and symlink targets are never overwritten",
  "concurrent publishers to one fresh target produce one winner and preserve it on losing commit uncertainty",
  "timeout physically kills and awaits exact child before rejecting; private partial retained",
  "cancel while child is running physically kills it; no late target publication",
  "ciphertext output size cap kills the actual child, never emits a final oversized export",
  "native identity permissions and pinned executable hashes fail closed",
  "post-rename parent fsync fault is unknown, preserves committed complete target and failure evidence",
  "CLI never forwards an actual private identity intentionally emitted by failing child stderr",
];
if (!enabled) {
  for (const name of cases)
    test(
      name,
      {
        skip: "Requires explicit FOUNDATION_OPS_AGE_TESTS=1 and operator-provisioned private tools",
      },
      () => {},
    );
} else {
  const { default: assert } = await import("node:assert/strict");
  const { default: fs } = await import("node:fs");
  const { default: path } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { createHash, verify } = await import("node:crypto");
  const { fileURLToPath } = await import("node:url");
  const base = process.env.OPS_AGE_TEST_ROOT;
  assert.ok(base && path.isAbsolute(base), "private-test-root-required");
  const rootStat = fs.lstatSync(base);
  assert.ok(
    rootStat.isDirectory() &&
      !rootStat.isSymbolicLink() &&
      (rootStat.mode & 0o077) === 0 &&
      rootStat.uid === process.getuid() &&
      fs.realpathSync(base) === base,
    "private-test-root-required",
  );
  const requiredFiles = [
    "bin/age",
    "bin/age-keygen",
    "identities/correct.txt",
    "identities/wrong.txt",
  ];
  assert.ok(
    requiredFiles.every(
      (name) =>
        fs.existsSync(path.join(base, name)) &&
        fs.lstatSync(path.join(base, name)).isFile() &&
        !fs.lstatSync(path.join(base, name)).isSymbolicLink(),
    ),
    "private-test-tools-required",
  );
  for (const name of ["work", "tests-private", "identities"]) {
    const s = fs.lstatSync(path.join(base, name));
    assert.ok(
      s.isDirectory() &&
        !s.isSymbolicLink() &&
        (s.mode & 0o077) === 0 &&
        s.uid === process.getuid(),
      "private-test-root-required",
    );
  }
  const evidence = path.join(base, "evidence");
  assert.ok(fs.existsSync(evidence), "private-test-evidence-required");
  const evidenceStat = fs.lstatSync(evidence);
  assert.ok(
    evidenceStat.isDirectory() &&
      !evidenceStat.isSymbolicLink() &&
      evidenceStat.uid === process.getuid() &&
      (evidenceStat.mode & 0o077) === 0,
    "private-test-evidence-required",
  );
  const testTmp = process.env.TMPDIR;
  assert.ok(
    testTmp === path.join(base, "tests-private") &&
      path.isAbsolute(testTmp) &&
      fs.realpathSync(testTmp) === testTmp,
    "private-test-tmpdir-required",
  );
  const python = fs.realpathSync(
    process.env.OPS_AGE_PYTHON_EXECUTABLE ?? "/usr/bin/python3",
  );
  const { fixture, seed, client, host, runtimeId } =
    await import("./ops-age-fixture.mjs");
  const { createManagedDeployment, inventory, checkDatabases, digest } =
    await import("./ops-deployment.mjs");
  const { canonicalJson } =
    await import("../module-contracts/artifact-manifest.mjs");
  const { doctor, exportEncryptedSnapshot, restoreEncryptedSnapshot } =
    await import("./ops-age-backup.mjs");
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  const age = path.join(base, "bin/age"),
    identity = path.join(base, "identities/correct.txt"),
    wrongIdentity = path.join(base, "identities/wrong.txt"),
    work = path.join(base, "work");
  const recipient = spawnSync(
    path.join(base, "bin/age-keygen"),
    ["-y", identity],
    { encoding: "utf8" },
  ).stdout.trim();
  const opt = {
    ageExecutable: age,
    ageExecutableSHA256: sha(fs.readFileSync(age)),
    pythonExecutable: python,
    workDirectory: work,
    maxBytes: 32 * 1024 * 1024,
    maxFileBytes: 16 * 1024 * 1024,
    maxFiles: 5000,
    timeoutMs: 20000,
    identityFile: identity,
    recipient,
  };
  let f,
    managed,
    snapshot,
    original,
    cipher,
    sourceInventory,
    sourceManifestSHA;
  const testRun = fs.mkdtempSync(path.join(base, "tests-private/age-tests-"));
  fs.chmodSync(testRun, 0o700);
  let count = 0;
  const target = (n) => path.join(testRun, n + "-" + ++count);
  function command(exe, args) {
    const x = spawnSync(exe, args, { encoding: "utf8", timeout: 30000 });
    assert.equal(x.status, 0, "independent-command-failed");
    return x.stdout;
  }
  async function rejected(promise, destination, pattern) {
    let caught;
    try {
      await promise;
      assert.fail("must reject");
    } catch (e) {
      caught = e;
      assert.match(e.message, pattern);
      assert.equal(e.commitState, "not-started");
      assert.ok(
        e.privateWorkspace &&
          fs.existsSync(path.join(e.privateWorkspace, "failure.json")),
      );
      assert.equal(fs.statSync(e.privateWorkspace).mode & 0o777, 0o700);
      assert.equal(fs.existsSync(destination), false);
    }
    return caught;
  }
  function encryptRaw(tar, out) {
    assert.equal(fs.existsSync(out), false);
    command(age, ["--encrypt", "--recipient", recipient, "-o", out, tar]);
    fs.chmodSync(out, 0o600);
  }
  before(async () => {
    f = fixture({ after() {} });
    managed = await createManagedDeployment(f.root);
    await managed.start();
    original = await seed(managed, f);
    await managed.quiesce();
    snapshot = await managed.backup(path.join(f.directory, "snapshot"));
    opt.expectedDigest = snapshot.digest;
    sourceInventory = inventory(snapshot.destination);
    sourceManifestSHA = sha(
      fs.readFileSync(path.join(snapshot.destination, "snapshot.json")),
    );
    cipher = target("baseline.tar.age");
    const exported = await exportEncryptedSnapshot(
      snapshot.destination,
      cipher,
      opt,
    );
    assert.equal(exported.commitState, "committed");
  });
  after(async () => {
    await managed?.close();
    assert.deepEqual(inventory(snapshot.destination), sourceInventory);
    assert.equal(
      sha(fs.readFileSync(path.join(snapshot.destination, "snapshot.json"))),
      sourceManifestSHA,
    );
    fs.writeFileSync(
      path.join(
        base,
        "evidence/retained-roundtrip-fixture-" +
          path.basename(testRun) +
          ".json",
      ),
      JSON.stringify(
        {
          source: f.root,
          snapshot: snapshot.destination,
          digest: snapshot.digest,
          ciphertext: cipher,
          sourceFiles: sourceInventory.length,
          fixtureOnly: true,
          productionStateTouched: false,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600 },
    );
  });
  test("doctor actually checks pinned age, Python and no-clobber directory publication on this filesystem", async () => {
    const d = await doctor(opt);
    assert.equal(d.exclusivePublishSupported, true);
    assert.equal(d.serviceImageContainsDependencies, false);
  });
  test("real age encrypted five-service SQLite snapshot restores through original digest gate; restart HTTP reads survive", async () => {
    const auditTar = target("direct-age-audit.tar");
    command(age, ["--decrypt", "--identity", identity, "-o", auditTar, cipher]);
    const archivedNames = JSON.parse(
      command(python, [
        "-c",
        'import tarfile,json,sys;print(json.dumps(sorted(m.name for m in tarfile.open(sys.argv[1],"r:") if m.isfile())))',
        auditTar,
      ]),
    );
    assert.deepEqual(
      archivedNames,
      [...sourceInventory.map((f) => f.path), "snapshot.json"].sort(),
    );
    const identityLine = fs
      .readFileSync(identity, "utf8")
      .split(/\r?\n/)
      .find((x) => x.startsWith("AGE-SECRET-KEY-"));
    assert.equal(
      fs.readFileSync(auditTar).includes(Buffer.from(identityLine)),
      false,
    );
    const dest = target("restored"),
      r = await restoreEncryptedSnapshot(cipher, dest, opt);
    assert.equal(r.commitState, "committed");
    assert.equal(r.originalRestoreSnapshotGate, true);
    assert.deepEqual(inventory(dest), sourceInventory);
    assert.equal(Object.keys(checkDatabases(dest)).length, 5);
    const second = await createManagedDeployment(dest);
    try {
      await second.start();
      const req = client(second, f.tokens),
        scope = "/v1/apps/app/environments/development",
        channel = scope + "/channels/internal";
      const resolved = await req(
        "release",
        scope + "/resolve",
        "POST",
        {
          channel: "internal",
          installationId: "age-restore-installation",
          host,
          minimumGeneration: 1,
        },
        original.clientToken,
      );
      const a = resolved.payload.artifacts[0],
        file = a.manifest.files[0];
      const body = await req(
        "release",
        new URL(a.baseUrl).pathname + "?path=" + encodeURIComponent(file.path),
        "GET",
        undefined,
        a.headers.Authorization.slice(7),
      );
      assert.equal(digest(body), file.sha256);
      assert.equal(
        digest(await req("release", scope + "/source-maps/" + original.mapId)),
        original.mapSha,
      );
      const cfg = await req(
        "config",
        channel + "/configs/current?platform=android&runtimeId=" + runtimeId,
        "GET",
        undefined,
        original.configToken,
      );
      assert.equal(cfg.payload.config.features.enabled, true);
      const upgrade = await req(
        "upgrade",
        channel + "/upgrades/current?platform=android&runtimeId=" + runtimeId,
        "GET",
        undefined,
        original.upgradeToken,
      );
      assert.equal(upgrade.payload.revision, 1);
      for (const [domain, envelope] of [
        ["release", resolved],
        ["config", cfg],
        ["upgrade", upgrade],
      ])
        assert.equal(
          verify(
            "sha256",
            Buffer.from(canonicalJson(envelope.payload)),
            fs.readFileSync(path.join(dest, "config/" + domain + ".pub.pem")),
            Buffer.from(envelope.signature.value, "base64"),
          ),
          true,
        );
      assert.equal(
        (
          await req(
            "debug",
            new URL(original.debugUrl).pathname +
              new URL(original.debugUrl).search,
          )
        ).moduleId,
        "demo_a",
      );
      const events = await req(
        "telemetry",
        "/v1/events/read",
        "POST",
        { batchId: "ops-batch" },
        undefined,
        original.telemetryHeaders,
      );
      assert.equal(events.entries[0].event, "restore");
      const crash = await req(
        "telemetry",
        "/v1/artifacts/read",
        "POST",
        {
          moduleId: "demo_a",
          buildId: "ops-module-build",
          platform: "android",
          assetId: "crash-1",
          kind: "native-crash",
        },
        undefined,
        original.telemetryHeaders,
      );
      assert.equal(
        Buffer.from(crash.contentBase64, "base64").toString(),
        "fixture native crash bytes",
      );
      await second.quiesce();
    } finally {
      await second.close();
    }
  });
  test("separate actual CLI export and restore are usable without inline identity or secret output", () => {
    const cli = fileURLToPath(new URL("./ops-age-backup.mjs", import.meta.url)),
      out = target("cli.tar.age"),
      dest = target("cli-restored");
    const args = [
      "--expected-digest",
      snapshot.digest,
      "--age-bin",
      age,
      "--age-sha256",
      opt.ageExecutableSHA256,
      "--python-bin",
      python,
      "--work-root",
      work,
    ];
    const encrypted = JSON.parse(
      command(process.execPath, [
        cli,
        "export",
        snapshot.destination,
        out,
        ...args,
        "--recipient",
        recipient,
      ]),
    );
    assert.equal(encrypted.encrypted, true);
    const restored = JSON.parse(
      command(process.execPath, [
        cli,
        "restore",
        out,
        dest,
        ...args,
        "--identity-file",
        identity,
      ]),
    );
    assert.equal(restored.commitState, "committed");
    assert.deepEqual(inventory(dest), sourceInventory);
    assert.equal(
      JSON.stringify({ encrypted, restored }).includes("AGE-SECRET-KEY-1"),
      false,
    );
  });
  for (const fault of ["corrupt-final-byte", "truncated", "wrong-identity"])
    test(
      "actual age rejects " +
        fault +
        " before archive parsing or formal target creation",
      async () => {
        let input = cipher,
          o = opt;
        if (fault === "wrong-identity")
          o = { ...opt, identityFile: wrongIdentity };
        else {
          const raw = fs.readFileSync(cipher);
          input = target(fault + ".age");
          if (fault === "truncated")
            fs.writeFileSync(input, raw.subarray(0, raw.length - 20), {
              mode: 0o600,
            });
          else {
            raw[raw.length - 1] ^= 1;
            fs.writeFileSync(input, raw, { mode: 0o600 });
          }
        }
        const dest = target("rejected");
        const error = await rejected(
          restoreEncryptedSnapshot(input, dest, o),
          dest,
          /child-operation-failed/,
        );
        assert.equal(
          fs.existsSync(path.join(error.privateWorkspace, "snapshot")),
          false,
        );
        if (fault !== "wrong-identity")
          assert.ok(
            fs.statSync(path.join(error.privateWorkspace, "snapshot.tar.part"))
              .size > 0,
          );
      },
    );
  test("valid age authentication never substitutes for independent trusted snapshot digest", async () => {
    const dest = target("wrong-digest");
    await rejected(
      restoreEncryptedSnapshot(cipher, dest, {
        ...opt,
        expectedDigest: "0".repeat(64),
      }),
      dest,
      /snapshot-manifest-rejected/,
    );
  });
  test("authenticated ciphertext with modified snapshot bytes still fails original inventory gate", async () => {
    const mutated = target("mutated");
    fs.cpSync(snapshot.destination, mutated, { recursive: true });
    fs.chmodSync(mutated, 0o700);
    for (const p of fs.readdirSync(mutated, { recursive: true })) {
      const q = path.join(mutated, p);
      if (fs.statSync(q).isDirectory()) fs.chmodSync(q, 0o700);
    }
    const chosen = sourceInventory.find(
      (x) => x.path.startsWith("data/") && !x.path.includes(".sqlite"),
    );
    assert.ok(chosen);
    fs.appendFileSync(path.join(mutated, chosen.path), "corruption");
    const tar = target("mutated.tar"),
      ageFile = target("mutated.age");
    command(python, [
      fileURLToPath(new URL("./ops-age-archive.py", import.meta.url)),
      "pack",
      mutated,
      tar,
      String(opt.maxBytes),
      String(opt.maxFileBytes),
      String(opt.maxFiles),
    ]);
    encryptRaw(tar, ageFile);
    const dest = target("mutated-target");
    await rejected(
      restoreEncryptedSnapshot(ageFile, dest, opt),
      dest,
      /snapshot-inventory-mismatch/,
    );
  });
  for (const kind of [
    "traversal",
    "absolute",
    "symlink",
    "duplicate",
    "oversized-pax",
  ])
    test(
      "real age authenticated unsafe tar " +
        kind +
        " cannot escape private staging or publish",
      async () => {
        const tar = target(kind + ".tar"),
          ageFile = target(kind + ".age"),
          sentinel = target("outside-sentinel");
        fs.writeFileSync(sentinel, "retained", { mode: 0o600 });
        const script = `import tarfile,io,sys\np,k,s=sys.argv[1:]\nwith tarfile.open(p,'w',format=tarfile.PAX_FORMAT) as t:\n m=tarfile.TarInfo({'traversal':'../escape','absolute':s,'symlink':'config','duplicate':'snapshot.json','oversized-pax':'pax'}[k])\n if k=='symlink':m.type=tarfile.SYMTYPE;m.linkname=s;t.addfile(m)\n elif k=='oversized-pax':m.type=tarfile.XHDTYPE;m.size=2*1024*1024;t.addfile(m,io.BytesIO(b'x'*m.size))\n else:\n  m.size=4;t.addfile(m,io.BytesIO(b'evil'))\n  if k=='duplicate':t.addfile(m,io.BytesIO(b'evil'))\n`;
        command(python, ["-c", script, tar, kind, sentinel]);
        encryptRaw(tar, ageFile);
        const dest = target("unsafe-target");
        await rejected(
          restoreEncryptedSnapshot(ageFile, dest, opt),
          dest,
          /child-operation-failed/,
        );
        assert.equal(fs.readFileSync(sentinel, "utf8"), "retained");
      },
    );
  test("existing file, empty directory and symlink targets are never overwritten", async () => {
    for (const kind of ["file", "directory", "symlink"]) {
      const dest = target("existing");
      if (kind === "file") fs.writeFileSync(dest, "original", { mode: 0o600 });
      if (kind === "directory") fs.mkdirSync(dest, { mode: 0o700 });
      if (kind === "symlink") fs.symlinkSync(cipher, dest);
      const before = fs.lstatSync(dest);
      await assert.rejects(
        restoreEncryptedSnapshot(cipher, dest, opt),
        /destination-must-be-new/,
      );
      assert.equal(fs.lstatSync(dest).ino, before.ino);
      if (kind === "file")
        assert.equal(fs.readFileSync(dest, "utf8"), "original");
    }
    await assert.rejects(
      exportEncryptedSnapshot(snapshot.destination, cipher, opt),
      /destination-must-be-new/,
    );
  });
  test("concurrent publishers to one fresh target produce one winner and preserve it on losing commit uncertainty", async () => {
    const dest = target("race");
    const results = await Promise.allSettled([
      restoreEncryptedSnapshot(cipher, dest, opt),
      restoreEncryptedSnapshot(cipher, dest, opt),
    ]);
    assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
    const loser = results.find((x) => x.status === "rejected").reason;
    assert.equal(loser.commitState, "unknown");
    assert.ok(fs.existsSync(loser.privateWorkspace));
    assert.deepEqual(inventory(dest), sourceInventory);
  });
  async function hangingChild(label, cancel) {
    const pidfile = target(label + ".pid"),
      stub = target(label) + ".mjs";
    fs.writeFileSync(
      stub,
      "#!" +
        process.execPath +
        '\nimport fs from "node:fs";fs.writeFileSync(' +
        JSON.stringify(pidfile) +
        ',String(process.pid));process.stdout.write("partial");setInterval(()=>{},1000);\n',
      { mode: 0o700 },
    );
    const ctrl = new AbortController(),
      dest = target(label + "-target"),
      promise = exportEncryptedSnapshot(snapshot.destination, dest, {
        ...opt,
        ageExecutable: stub,
        ageExecutableSHA256: sha(fs.readFileSync(stub)),
        timeoutMs: cancel ? 20000 : 3000,
        signal: ctrl.signal,
      });
    promise.catch(() => {});
    for (let i = 0; i < 400 && !fs.existsSync(pidfile); i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.ok(fs.existsSync(pidfile));
    if (cancel) ctrl.abort();
    await rejected(
      promise,
      dest,
      cancel ? /operation-cancelled/ : /child-timeout/,
    );
    assert.throws(
      () => process.kill(Number(fs.readFileSync(pidfile, "utf8")), 0),
      { code: "ESRCH" },
    );
  }
  test("timeout physically kills and awaits exact child before rejecting; private partial retained", () =>
    hangingChild("timeout", false));
  test("cancel while child is running physically kills it; no late target publication", () =>
    hangingChild("cancel", true));
  test("ciphertext output size cap kills the actual child, never emits a final oversized export", async () => {
    const stub = target("oversize.mjs");
    fs.writeFileSync(
      stub,
      "#!" +
        process.execPath +
        "\nprocess.stdout.write(Buffer.alloc(4*1024*1024));setInterval(()=>{},1000);\n",
      { mode: 0o700 },
    );
    const dest = target("oversize-target");
    await rejected(
      exportEncryptedSnapshot(snapshot.destination, dest, {
        ...opt,
        ageExecutable: stub,
        ageExecutableSHA256: sha(fs.readFileSync(stub)),
        maxBytes: 1024 * 1024,
      }),
      dest,
      /child-output-limit/,
    );
  });
  test("native identity permissions and pinned executable hashes fail closed", async () => {
    const bad = target("bad-key-directory");
    fs.mkdirSync(bad, { mode: 0o700 });
    const key = path.join(bad, "identity");
    fs.copyFileSync(identity, key);
    fs.chmodSync(key, 0o644);
    const dest = target("bad-permission");
    await rejected(
      restoreEncryptedSnapshot(cipher, dest, { ...opt, identityFile: key }),
      dest,
      /private-identity-required/,
    );
    await assert.rejects(
      restoreEncryptedSnapshot(cipher, target("bad-binary"), {
        ...opt,
        ageExecutableSHA256: "0".repeat(64),
      }),
      /age-binary-digest-mismatch/,
    );
  });
  test("post-rename parent fsync fault is unknown, preserves committed complete target and failure evidence", async () => {
    const dest = target("postcommit-fault"),
      originalSync = fs.fsyncSync;
    fs.fsyncSync = (fd) => {
      if (
        fs.existsSync(dest) &&
        fs.fstatSync(fd).isDirectory() &&
        fs.fstatSync(fd).ino === fs.statSync(path.dirname(dest)).ino
      )
        throw Error("injected-parent-fsync-failed");
      return originalSync(fd);
    };
    try {
      let error;
      try {
        await restoreEncryptedSnapshot(cipher, dest, opt);
      } catch (e) {
        error = e;
      }
      assert.ok(error);
      assert.equal(error.commitState, "unknown");
      assert.deepEqual(inventory(dest), sourceInventory);
      const proof = JSON.parse(
        fs.readFileSync(
          path.join(error.privateWorkspace, "failure.json"),
          "utf8",
        ),
      );
      assert.equal(proof.formalTargetMayExist, true);
      assert.equal(proof.commitState, "unknown");
    } finally {
      fs.fsyncSync = originalSync;
    }
  });
  test("CLI never forwards an actual private identity intentionally emitted by failing child stderr", () => {
    const stub = target("stderr-secret") + ".mjs";
    fs.writeFileSync(
      stub,
      "#!" +
        process.execPath +
        '\nimport fs from "node:fs";process.stderr.write(fs.readFileSync(' +
        JSON.stringify(identity) +
        "));process.exit(1);\n",
      { mode: 0o700 },
    );
    const cli = fileURLToPath(new URL("./ops-age-backup.mjs", import.meta.url)),
      dest = target("secret-child-output");
    const x = spawnSync(
      process.execPath,
      [
        cli,
        "export",
        snapshot.destination,
        dest,
        "--recipient",
        recipient,
        "--expected-digest",
        snapshot.digest,
        "--age-bin",
        stub,
        "--age-sha256",
        sha(fs.readFileSync(stub)),
        "--python-bin",
        python,
        "--work-root",
        work,
      ],
      { encoding: "utf8", timeout: 30000 },
    );
    assert.equal(x.status, 1);
    assert.match(x.stderr, /child-operation-failed/);
    assert.equal(x.stdout.includes("AGE-SECRET-KEY-"), false);
    assert.equal(x.stderr.includes("AGE-SECRET-KEY-"), false);
    assert.equal(fs.existsSync(dest), false);
  });
}
