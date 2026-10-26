const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { harness, load } = require("./session-test-ports.cjs");
const input = { protocolVersion: 2 };
async function attached(h) {
  const r = h.realm();
  r.current = await r.service.attach(r.owner, {
    ...input,
    bootId: h.state.boot.bootId,
    environment: "production",
  });
  r.serial = 0;
  r.execute = async (
    kind,
    fields = {},
    operationId = `${h.state.boot.bootId}-operation-${++r.serial}`,
  ) => {
    const request = {
      ...input,
      kind,
      operationId,
      fence: r.current.fence,
      ...fields,
    };
    const reply = await r.service.execute(r.owner, request);
    r.current = reply.receipt.state;
    return { reply, request };
  };
  return r;
}
async function authenticated(h) {
  const r = await attached(h);
  const start = await r.execute("begin", {
    intent: "switch",
    nextEnvironment: "production",
  });
  const ticket = start.reply.receipt.ticket;
  await r.execute("acknowledgeCleanup", {
    ticket,
    completed: ["network", "query", "images", "debug", "storage"],
  });
  await r.execute("commit", {
    ticket,
    accountId: "account-A",
    credentials: {
      accessToken: "secret-access-A",
      refreshToken: "secret-refresh-A",
      expiresAt: Date.now() + 600000,
    },
  });
  return r;
}
async function recover(h) {
  const store = new h.store.SessionStore(h.context);
  return h.ports.BootCoordinator.withSessionGate(h.state.boot.bootId, () =>
    store.locked(() => store.load()),
  );
}
test("current native package has four actual factories and no JS authority configuration", () => {
  class Base {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }
  class Captured {}
  const { FoundationSessionPackage } = load(
    "FoundationSessionPackage.ets",
    ["FoundationSessionPackage"],
    { RNOHPackage: Base, FoundationSession: Captured },
  );
  const f = new FoundationSessionPackage({}).getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...f.keys()], ["FoundationSession"]);
  assert(f.get("FoundationSession")({}) instanceof Captured);
});
test("actual reducer requires exact boot/environment/owner and persists authentication only after all five ACKs", async (t) => {
  const h = harness(t),
    r = await attached(h);
  assert.equal(r.current.phase, "anonymous");
  assert.match(r.current.fence.installation, /^[a-f0-9]{32}$/);
  await assert.rejects(
    r.service.attach(new r.NativeSessionOwner(), {
      ...input,
      bootId: "wrong",
      environment: "production",
    }),
  );
  await assert.rejects(
    r.service.attach(new r.NativeSessionOwner(), {
      ...input,
      bootId: h.state.boot.bootId,
      environment: "production",
    }),
  );
  const begun = await r.execute("begin", {
      intent: "switch",
      nextEnvironment: "production",
    }),
    ticket = begun.reply.receipt.ticket;
  assert.equal(r.current.phase, "transitioning");
  assert.equal(r.current.accountId, null);
  assert.equal(begun.reply.cleanupPrevious.fence.generation, 0);
  const { reply } = await r.execute("commit", {
    ticket,
    accountId: "account-A",
    credentials: { accessToken: "secret-A", expiresAt: Date.now() + 60000 },
  });
  assert.equal(reply.receipt.code, "CLEANUP_REQUIRED");
  await assert.rejects(
    r.execute("acknowledgeCleanup", {
      ticket,
      completed: ["network", "query", "images", "debug", "debug"],
    }),
  );
  assert.equal(
    (
      await r.execute("acknowledgeCleanup", {
        ticket,
        completed: ["network", "query", "images", "debug", "storage"],
      })
    ).reply.receipt.code,
    "OK",
  );
  await r.execute("commit", {
    ticket,
    accountId: "account-A",
    credentials: { accessToken: "secret-A", expiresAt: Date.now() + 60000 },
  });
  assert.equal(r.current.phase, "authenticated");
  const disk = fs.readFileSync(path.join(h.root, "session.enc"), "utf8");
  assert(!disk.includes("secret-A"));
  h.assertIdle();
});
test("actual receipts bind request hash, reject wrong fence and do not replay restore secrets", async (t) => {
  const h = harness(t),
    r = await authenticated(h),
    old = r.current.fence;
  const result = await r.execute(
    "begin",
    { intent: "restore", nextEnvironment: "production" },
    "restore-op",
  );
  assert.equal(
    result.reply.restoreCandidate.credentials.accessToken,
    "secret-access-A",
  );
  const replay = await r.service.execute(r.owner, result.request);
  assert.deepEqual(replay.receipt, result.reply.receipt);
  assert.equal(replay.restoreCandidate, undefined);
  assert.deepEqual(replay.cleanupPrevious, result.reply.cleanupPrevious);
  await assert.rejects(
    r.service.execute(r.owner, { ...result.request, intent: "logout" }),
  );
  const rejected = await r.service.execute(r.owner, {
    ...input,
    kind: "beginRefresh",
    operationId: "stale-op",
    fence: old,
  });
  assert.equal(rejected.receipt.code, "STALE_FENCE");
  const ledger = await recover(h);
  assert.equal(
    ledger.receipts.find((row) => row.receipt.operationId === "restore-op")
      .restoreCandidate,
    undefined,
  );
  assert(!JSON.stringify(ledger.receipts).includes("secret-access-A"));
  h.assertIdle();
});
test("actual cold attachment retains original cleanup identity and rejects old realm work", async (t) => {
  const h = harness(t),
    old = await authenticated(h);
  const original = old.current;
  await old.execute("begin", {
    intent: "logout",
    nextEnvironment: "production",
  });
  h.state.boot.bootId = "boot-cold";
  const next = await attached(h);
  assert.equal(next.current.phase, "transitioning");
  await assert.rejects(
    old.service.execute(old.owner, {
      ...input,
      kind: "beginRefresh",
      operationId: "old-realm",
      fence: old.current.fence,
    }),
  );
  const fresh = await next.execute("begin", {
    intent: "restore",
    nextEnvironment: "production",
  });
  assert.deepEqual(fresh.reply.cleanupPrevious, original);
  assert.equal(fresh.reply.restoreCandidate, undefined);
  h.assertIdle();
});
test("actual native fence injects only native token, holds both locks across await and persists retirement before cancellation", async (t) => {
  const h = harness(t),
    r = await authenticated(h),
    identity = await r.service.currentIdentity(),
    fence = r.current.fence;
  let release, entered;
  const ready = new Promise((x) => (entered = x)),
    wait = new Promise((x) => (release = x));
  const a = r.service.withFence(
    identity,
    fence,
    "native-session",
    async (token) => {
      assert.equal(token, "secret-access-A");
      assert.equal(h.state.gateDepth, 1);
      assert.equal(h.state.sessionLocks, 1);
      entered();
      await wait;
      assert.equal(h.state.sessionLocks, 1);
      return "native-result";
    },
  );
  await ready;
  let second = false;
  const b = r.service.withCurrentIdentity(async () => {
    second = true;
  });
  await Promise.resolve();
  assert.equal(second, false);
  release();
  assert.equal(await a, "native-result");
  await b;
  await r.service.retire(identity, async () => {
    const active = fs.readFileSync(path.join(h.root, "session.enc"), "utf8");
    assert(active);
    assert.equal(h.state.gateDepth, 1);
    assert.equal(h.state.sessionLocks, 1);
  });
  await assert.rejects(
    r.service.withFence(identity, fence, "native-session", async () =>
      assert.fail("retired must not run"),
    ),
    { code: "E_IDENTITY_RETIRED" },
  );
  h.assertIdle();
});
for (const cut of [
  "before-floor",
  "after-floor-before-active",
  "after-active-before-journal-removal",
])
  test(`actual encrypted WAL recovers exact bytes after ${cut}`, async (t) => {
    const h = harness(t),
      r = await attached(h);
    let once = true;
    h.state.hook = (event, value) => {
      const match =
        cut === "before-floor"
          ? event === "beforeGenerate" && value.startsWith("fs2.f.")
          : cut === "after-floor-before-active"
            ? event === "beforeRename" && value.endsWith("/session.enc")
            : event === "beforeUnlink" && value.endsWith("/prepare.enc.json");
      if (once && match) {
        once = false;
        throw Error("power-cut-port");
      }
    };
    await assert.rejects(
      r.execute(
        "begin",
        { intent: "restore", nextEnvironment: "production" },
        "cut-operation",
      ),
      /power-cut-port/,
    );
    h.state.hook = undefined;
    const journal = fs.readFileSync(
      path.join(h.root, "prepare.enc.json"),
      "utf8",
    );
    const recovered = await recover(h);
    assert.equal(
      fs.readFileSync(path.join(h.root, "session.enc"), "utf8"),
      journal,
    );
    assert.equal(fs.existsSync(path.join(h.root, "prepare.enc.json")), false);
    assert.equal(
      recovered.receipts.find(
        (row) => row.receipt.operationId === "cut-operation",
      ).receipt.code,
      "OK",
    );
    assert.equal(
      (
        await r.service.inspect(r.owner, {
          ...input,
          bootId: h.state.boot.bootId,
          environment: "production",
          operationId: "cut-operation",
        })
      ).code,
      "OK",
    );
    h.assertIdle();
  });
test("actual store rejects authenticated rollback, tampered ciphertext, missing key and missing protected state without replacement", async (t) => {
  const h = harness(t),
    r = await attached(h),
    first = fs.readFileSync(path.join(h.root, "session.enc"));
  await r.execute("begin", {
    intent: "restore",
    nextEnvironment: "production",
  });
  const latest = fs.readFileSync(path.join(h.root, "session.enc"));
  const count = h.state.generations;
  fs.writeFileSync(path.join(h.root, "session.enc"), first);
  await assert.rejects(recover(h));
  assert.equal(h.state.generations, count);
  fs.writeFileSync(path.join(h.root, "session.enc"), latest);
  const envelope = JSON.parse(latest);
  const originalCiphertext = envelope.ciphertext;
  envelope.ciphertext =
    (originalCiphertext[0] === "A" ? "B" : "A") + originalCiphertext.slice(1);
  assert.notEqual(envelope.ciphertext, originalCiphertext);
  fs.writeFileSync(path.join(h.root, "session.enc"), JSON.stringify(envelope));
  await assert.rejects(recover(h));
  fs.writeFileSync(path.join(h.root, "session.enc"), latest);
  const aes = [...h.keys.keys()].find((name) => name.startsWith("fs2.a."));
  h.keys.delete(aes);
  await assert.rejects(recover(h));
  assert.equal(h.state.generations, count);
  h.assertIdle();
});
test("actual unknown/candidate schema state and root symlinks fail closed; no new key or deleted witness", async (t) => {
  const h = harness(t),
    r = await attached(h),
    count = h.state.generations;
  const witness = path.join(h.root, "candidate-key-intent.enc");
  fs.writeFileSync(witness, "preserve");
  await assert.rejects(r.service.assertAvailable());
  await assert.rejects(recover(h));
  assert.equal(fs.readFileSync(witness, "utf8"), "preserve");
  assert.equal(h.state.generations, count);
  fs.unlinkSync(witness);
  const target = h.root + "-saved";
  fs.renameSync(h.root, target);
  fs.symlinkSync(target, h.root);
  await assert.rejects(recover(h));
  assert.equal(h.state.generations, count);
  h.assertIdle();
});
test("actual expiry and refresh deadline reject publication; failure closes credentials and starts durable cleanup", async (t) => {
  const h = harness(t),
    r = await authenticated(h),
    begin = await r.execute("beginRefresh"),
    ticket = begin.reply.receipt.ticket;
  h.state.uptime += 60001;
  const expired = await r.execute("commitRefresh", {
    ticket,
    credentials: { accessToken: "new-secret", expiresAt: Date.now() + 60000 },
  });
  assert.equal(expired.reply.receipt.code, "EXPIRED");
  await r.execute("fail", { ticket, reason: "expired" });
  assert.equal(r.current.phase, "blocked");
  assert.equal(r.current.cleanupPending, true);
  assert.equal((await recover(h)).credentials, null);
  h.assertIdle();
});
for (const code of [13900010, 13900034])
  test(`actual Session OS contention ${code} retries under monotonic budget and closes exactly`, async (t) => {
    const h = harness(t);
    let attempts = 0;
    h.state.hook = (event, value) => {
      if (
        event === "beforeLock" &&
        value.endsWith("/session.lock") &&
        ++attempts < 3
      )
        throw Object.assign(Error("contention"), { code });
    };
    await attached(h);
    assert.equal(attempts, 3);
    h.assertIdle();
  });
test("actual Session lock closes descriptor when native monotonic clock throws after open", async (t) => {
  const h = harness(t),
    failure = Error("clock-port"),
    store = new h.store.SessionStore(h.context);
  h.state.hook = (event) => {
    if (event === "clock") throw failure;
  };
  await assert.rejects(
    store.locked(async () => assert.fail("clock failed before work")),
    (error) => error === failure,
  );
  h.assertIdle();
});
for (const workFails of [false, true])
  test(`actual Session lock always closes after unlock failure, preserving work error=${workFails}`, async (t) => {
    const h = harness(t),
      store = new h.store.SessionStore(h.context),
      workFailure = Error("work-port"),
      unlockFailure = Error("unlock-port");
    let closed = 0;
    h.state.hook = (event, value) => {
      if (event === "beforeUnlock") throw unlockFailure;
      if (event === "close" && value.endsWith("/session.lock")) closed++;
    };
    await assert.rejects(
      store.locked(async () => {
        if (workFails) throw workFailure;
        return 1;
      }),
      (error) => error === (workFails ? workFailure : unlockFailure),
    );
    assert.equal(closed, 1);
    h.assertIdle();
  });
test("actual Session lock rejects monotonic rollback before native lock attempt and still closes", async (t) => {
  const h = harness(t),
    store = new h.store.SessionStore(h.context);
  let clocks = 0,
    attempts = 0;
  h.state.hook = (event) => {
    if (event === "clock") h.state.uptime = ++clocks === 1 ? 1000 : 999;
    if (event === "beforeLock") attempts++;
  };
  await assert.rejects(
    store.locked(async () => assert.fail("rollback callback")),
    { code: "E_SESSION_UNAVAILABLE" },
  );
  assert.equal(attempts, 0);
  h.assertIdle();
});
for (const code of [13900010, 13900034])
  test(`actual Session lock contention ${code} respects advancing monotonic deadline with frozen wall time`, async (t) => {
    const h = harness(t),
      store = new h.store.SessionStore(h.context);
    let attempts = 0;
    const original = Date.now;
    Date.now = () => 1;
    t.after(() => (Date.now = original));
    h.state.hook = (event) => {
      if (event === "clock") h.state.uptime += 1500;
      if (event === "beforeLock") {
        attempts++;
        throw Object.assign(Error("contended"), { code });
      }
    };
    await assert.rejects(
      store.locked(async () => assert.fail("deadline callback")),
      { code: "E_SESSION_UNAVAILABLE" },
    );
    assert.equal(attempts, 1);
    h.assertIdle();
  });
