// Actual candidate ETS with real host files; HUKS and OS locks are explicit ports.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const { stripTypeScriptTypes } = require("node:module");
const candidate = process.env.FOUNDATION_BOOT_CANDIDATE_DIR;
if (!candidate)
  throw Error(
    "Explicit candidate directory required; no workspace source fallback",
  );
function load(file, names, ports = {}) {
  return new Function(
    ...Object.keys(ports),
    stripTypeScriptTypes(
      fs
        .readFileSync(path.join(candidate, "src/main/ets", file), "utf8")
        .replace(/^import[^;]+;\s*/gm, ""),
      { mode: "transform" },
    ).replace(/^export /gm, "") +
      "\nreturn {" +
      names +
      "};",
  )(...Object.values(ports));
}
function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "boot-gate-port-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const keys = new Map(),
    trace = [];
  let held = false,
    writes = 0;
  class HuksStateSeal {
    constructor(app, boot) {
      assert.equal(boot, true);
      this.app = app;
    }
    async hasKey() {
      return keys.has(this.app);
    }
    async seal(_, p) {
      if (!keys.has(this.app)) keys.set(this.app, crypto.randomBytes(32));
      return crypto
        .createHmac("sha256", keys.get(this.app))
        .update("foundation-native-boot-v1\0" + this.app + "\0" + p)
        .digest("base64");
    }
    async verifySeal(_, p, tag) {
      return keys.has(this.app) && (await this.seal(_, p)) === tag;
    }
  }
  const policy = load(
    "BootPolicy.ets",
    "validateLedger,rotate,publicState,assertBoot,startRelease,finishRelease,startScopedRelease,cancelRelease,prepareHealth,ackCancellation,ackHealth",
  );
  const nativefs = {
    OpenMode: {
      CREATE: fs.constants.O_CREAT,
      READ_WRITE: fs.constants.O_RDWR,
      READ_ONLY: fs.constants.O_RDONLY,
      WRITE_ONLY: fs.constants.O_WRONLY,
      NOFOLLOW: fs.constants.O_NOFOLLOW,
      DIR: fs.constants.O_DIRECTORY,
    },
    accessSync: fs.existsSync,
    mkdirSync: fs.mkdirSync,
    lstatSync: fs.lstatSync,
    openSync: (p, m) => ({
      fd: fs.openSync(p, m, 0o600),
      tryLock() {
        assert(!held);
        held = true;
        trace.push("locked");
      },
      unlock() {
        assert(held);
        held = false;
        trace.push("unlocked");
      },
    }),
    closeSync: (f) => fs.closeSync(f.fd),
    readSync: (fd, b) => fs.readSync(fd, new Uint8Array(b)),
    writeSync: (fd, b) => {
      writes++;
      return fs.writeSync(fd, new Uint8Array(b));
    },
    fsyncSync: fs.fsyncSync,
    unlinkSync: fs.unlinkSync,
    renameSync: fs.renameSync,
  };
  const ports = {
    ...policy,
    HuksStateSeal,
    defaultSecurityErrorFactory: (code, message) =>
      Object.assign(new Error(message), { code }),
    UITurboModule: class {},
    fs: nativefs,
    util: {
      generateRandomUUID: () => crypto.randomUUID(),
      TextEncoder: class {
        encodeInto(s) {
          return new TextEncoder().encode(s);
        }
      },
      TextDecoder: class {
        decodeWithStream(b) {
          return new TextDecoder("utf8", { fatal: true }).decode(b);
        }
      },
    },
    systemDateTime: { TimeType: { STARTUP: 0 }, getUptime: () => 100 },
    bundleManager: {
      BundleFlag: { GET_BUNDLE_INFO_DEFAULT: 0 },
      getBundleInfoForSelf: async () => ({
        name: "test",
        versionCode: 1,
        versionName: "1",
        installTime: 1,
        updateTime: 1,
      }),
    },
  };
  const api = load(
    "FoundationBoot.ets",
    "BootCoordinator,FoundationBoot",
    ports,
  );
  const context = { filesDir: root, abilityInfo: { bundleName: "test" } };
  const ledger = path.join(root, "foundation-boot/ledger.json");
  return {
    ...api,
    context,
    root,
    ledger,
    keys,
    trace,
    held: () => held,
    writes: () => writes,
  };
}
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
test("gate returns async generic value, keeps sealed ledger bytes unchanged and no new writes", async (t) => {
  const h = harness(t),
    C = h.BootCoordinator,
    s = await C.begin(h.context),
    before = fs.readFileSync(h.ledger),
    writes = h.writes();
  const result = await C.withSessionGate(s.bootId, async () => {
    assert(h.held());
    await Promise.resolve();
    assert(h.held());
    return { value: 42 };
  });
  assert.deepEqual(result, { value: 42 });
  assert.deepEqual(fs.readFileSync(h.ledger), before);
  assert.equal(h.writes(), writes);
  assert(!h.held());
});
test("gate waits entire callback while ordinary Boot work and another gate queue normally", async (t) => {
  const h = harness(t),
    C = h.BootCoordinator,
    s = await C.begin(h.context),
    entered = deferred(),
    finish = deferred(),
    events = [];
  const a = C.withSessionGate(s.bootId, async () => {
    events.push("a-start");
    entered.resolve();
    await finish.promise;
    assert(h.held());
    events.push("a-end");
    return 1;
  });
  await entered.promise;
  let bDone = false,
    cDone = false;
  const b = C.ready(s.bootId).then(() => {
    bDone = true;
    events.push("ready");
  });
  const c = C.withSessionGate(s.bootId, async () => {
    cDone = true;
    events.push("c");
    assert(h.held());
    return 2;
  });
  await new Promise((r) => setTimeout(r, 15));
  assert(h.held());
  assert(!bDone && !cDone);
  finish.resolve();
  assert.equal(await a, 1);
  await b;
  assert.equal(await c, 2);
  assert.deepEqual(events, ["a-start", "a-end", "ready", "c"]);
  assert(!h.held());
});
test("callback synchronous throw or rejected async work releases lock and repairs queue without rewriting ledger", async (t) => {
  const h = harness(t),
    C = h.BootCoordinator,
    s = await C.begin(h.context),
    original = fs.readFileSync(h.ledger),
    boom = new Error("sentinel");
  await assert.rejects(
    C.withSessionGate(s.bootId, () => {
      assert(h.held());
      throw boom;
    }),
    (e) => e === boom,
  );
  assert(!h.held());
  await assert.rejects(
    C.withSessionGate(s.bootId, async () => {
      await Promise.resolve();
      assert(h.held());
      throw boom;
    }),
    (e) => e === boom,
  );
  assert(!h.held());
  assert.deepEqual(fs.readFileSync(h.ledger), original);
  assert.equal(await C.withSessionGate(s.bootId, async () => 7), 7);
  await C.ready(s.bootId);
  assert(!h.held());
});
test("stale, blocked or not initialized callback count is zero", async (t) => {
  const h = harness(t),
    C = h.BootCoordinator;
  let n = 0;
  const cb = async () => ++n;
  await assert.rejects(C.withSessionGate("unknown", cb));
  assert(!fs.existsSync(path.join(h.root, "foundation-boot")));
  let s = await C.begin(h.context);
  await assert.rejects(C.withSessionGate("wrong", cb));
  for (let i = 0; i < 4; i++) {
    const bridge = new h.FoundationBoot();
    s = await bridge.getState();
  }
  assert(s.recoveryRequired);
  await assert.rejects(C.withSessionGate(s.bootId, cb));
  assert.equal(n, 0);
  assert(!h.held());
});
test("authenticated ledger corruption or missing original key never calls native work or creates new key", async (t) => {
  const h = harness(t),
    C = h.BootCoordinator,
    s = await C.begin(h.context),
    good = fs.readFileSync(h.ledger);
  let n = 0;
  fs.writeFileSync(h.ledger, "bad");
  await assert.rejects(C.withSessionGate(s.bootId, async () => n++));
  assert.equal(fs.readFileSync(h.ledger, "utf8"), "bad");
  assert(!h.held());
  fs.writeFileSync(h.ledger, good);
  h.keys.clear();
  await assert.rejects(C.withSessionGate(s.bootId, async () => n++));
  assert.equal(h.keys.size, 0);
  assert.equal(n, 0);
  assert.deepEqual(fs.readFileSync(h.ledger), good);
  assert(!h.held());
});
test("consumer timeout cannot release gate early; deferred callback owns lock until it actually settles", async (t) => {
  const h = harness(t),
    C = h.BootCoordinator,
    s = await C.begin(h.context),
    entered = deferred(),
    finish = deferred();
  const gate = C.withSessionGate(s.bootId, async () => {
    entered.resolve();
    await finish.promise;
    return undefined;
  });
  await entered.promise;
  assert.equal(
    await Promise.race([
      gate,
      new Promise((r) => setTimeout(() => r("timeout"), 10)),
    ]),
    "timeout",
  );
  assert(h.held());
  let next = false;
  const queued = C.state().then(() => (next = true));
  await Promise.resolve();
  assert(!next);
  finish.resolve();
  assert.equal(await gate, undefined);
  await queued;
  assert(next && !h.held());
});
