// Current Debug ETS/registry/inventory + current native Session ETS. HUKS and
// ModuleStorage locking are explicit ports; filesystem contents are real host
// files. This is not Harmony OS/secure-hardware or scanner UI acceptance.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { stripTypeScriptTypes } = require("node:module"),
  { harness } = require("./session-test-ports.cjs");
const base = path.resolve(
  __dirname,
  "../harmony/entry/src/main/ets/foundation",
);
function load(file, names, ports) {
  const source = stripTypeScriptTypes(
    fs
      .readFileSync(path.join(base, file), "utf8")
      .replace(/^import[^;]+;\s*/gm, ""),
    { mode: "transform" },
  ).replace(/^export /gm, "");
  return new Function(
    ...Object.keys(ports),
    source + ";return {" + names + "};",
  )(...Object.values(ports));
}
async function fixture(t, internal = false) {
  const h = harness(t),
    realm = h.realm();
  let current = await realm.service.attach(realm.owner, {
      protocolVersion: 2,
      bootId: h.state.boot.bootId,
      environment: "production",
    }),
    serial = 0;
  const execute = async (kind, fields = {}) => {
    const reply = await realm.service.execute(realm.owner, {
      protocolVersion: 2,
      kind,
      operationId: "debug-session-" + ++serial,
      fence: current.fence,
      ...fields,
    });
    current = reply.receipt.state;
    return reply;
  };
  const records = new Map(),
    sealKeys = new Map();
  class CredentialPort {
    async read(namespace, key) {
      return records.get(namespace + "/" + key) ?? null;
    }
    async write(namespace, key, value) {
      records.set(namespace + "/" + key, value);
    }
    async delete(namespace, key) {
      records.delete(namespace + "/" + key);
    }
  }
  class NativeSealPort {
    constructor(app, boot) {
      assert.equal(boot, true);
      this.app = app;
    }
    async hasKey(scope) {
      return sealKeys.has(scope);
    }
    async seal(scope, payload) {
      if (!sealKeys.has(scope)) sealKeys.set(scope, crypto.randomBytes(32));
      return crypto
        .createHmac("sha256", sealKeys.get(scope))
        .update("foundation-native-boot-v1\0" + this.app + "\0" + payload)
        .digest("base64");
    }
    async verifySeal(scope, payload, tag) {
      return sealKeys.has(scope) && (await this.seal(scope, payload)) === tag;
    }
  }
  class FoundationError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  const ports = {
    ...h.ports,
    FoundationError,
    HuksCredentialStore: CredentialPort,
    HuksStateSeal: NativeSealPort,
    SessionService: realm.SessionService,
  };
  Object.assign(
    ports,
    load(
      "FoundationDebugIdentityStore.ets",
      "FoundationDebugIdentityStore,debugCheck,debugHash",
      ports,
    ),
  );
  ports.check = ports.debugCheck;
  const foundation = path.join(h.temporary, "foundation");
  fs.mkdirSync(foundation);
  let moduleLock = false;
  const removed = [];
  const files = {
    target(relative) {
      assert(
        !path.isAbsolute(relative) &&
          !relative
            .split("/")
            .some((part) => !part || part === "." || part === ".."),
      );
      let target = foundation;
      for (const part of relative.split("/")) {
        target = path.join(target, part);
        if (fs.existsSync(target))
          assert(!fs.lstatSync(target).isSymbolicLink());
      }
      return target;
    },
    syncParent() {},
    async listChildren(relative) {
      const dir = this.target(relative);
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir).map((name) => ({
        name,
        isDirectory: fs.lstatSync(path.join(dir, name)).isDirectory(),
      }));
    },
    async readText(relative) {
      const p = this.target(relative);
      return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
    },
    async acquireModuleLock(name) {
      assert.equal(name, "foundation-modules");
      assert.equal(moduleLock, false);
      moduleLock = true;
      return "module-token";
    },
    async releaseModuleLock(token) {
      assert.equal(token, "module-token");
      assert(moduleLock);
      moduleLock = false;
    },
  };
  const portfs = {
    ...h.ports.fs,
    rmdirSync: (p) => {
      removed.push(p);
      fs.rmdirSync(p);
    },
    unlinkSync: (p) => {
      removed.push(p);
      fs.unlinkSync(p);
    },
  };
  ports.fs = portfs;
  Object.assign(
    ports,
    load(
      "FoundationDebugIdentityFiles.ets",
      "FoundationDebugIdentityFiles",
      ports,
    ),
  );
  Object.assign(
    ports,
    load(
      "FoundationDebugIdentityService.ets",
      "FoundationDebugIdentityService",
      ports,
    ),
  );
  const cancellations = [];
  const ctx = {
    uiAbilityContext: h.context,
    rnInstance: {
      getTurboModule: (name) =>
        name === "FoundationFiles"
          ? files
          : { cancelScope: async (owner) => cancellations.push(owner) },
    },
  };
  const service = new ports.FoundationDebugIdentityService(
    ctx,
    internal,
    async (owner) => cancellations.push(owner),
  );
  const identity = (state) => ({
    installation: state.fence.installation,
    appId: h.context.abilityInfo.bundleName,
    environment: state.fence.environment,
    accountId: state.accountId,
    generation: state.fence.generation,
  });
  const input = () => ({
    protocolVersion: 2,
    identity: identity(current),
    fence: current.fence,
  });
  const put = (relative, text = "fixture") => {
    const p = files.target(relative);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  return {
    ...h,
    realm,
    execute,
    records,
    sealKeys,
    service,
    files,
    foundation,
    removed,
    cancellations,
    input,
    put,
    identity,
    current: () => current,
    lockHeld: () => moduleLock,
  };
}
test("actual Debug capability and exact fence reject unknown fields/stale ownership without bootstrap", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.service.capabilities({ protocolVersion: 2 }), {
    protocolVersion: 2,
    durableIdentityCleanup: true,
    legacyInventory: true,
    sessionFence: true,
  });
  await assert.rejects(
    f.service.operate("prepareIdentity", {
      ...f.input(),
      fence: { ...f.current().fence, revision: 0 },
    }),
    { code: "E_STALE_FENCE" },
  );
  await assert.rejects(
    f.service.operate("prepareIdentity", { ...f.input(), extra: true }),
    { code: "E_INVALID_REQUEST" },
  );
  assert.equal(f.records.size, 0);
  assert.equal(f.lockHeld(), false);
  f.assertIdle();
});
test("actual Debug registers namespace/stage/repair and cleans only registered identity paths", async (t) => {
  const f = await fixture(t, true),
    identity = f.input().identity;
  await f.service.operate("prepareIdentity", f.input());
  const owned = {
      ...f.input(),
      debugSessionId: "debug-one",
      moduleId: "module-a",
      namespace: "debug/debug-one/module-a",
    },
    owner = { moduleId: "module-a", sessionId: "session-a" };
  await f.service.operate("registerIdentitySession", { ...owned, owner });
  const stage = "staging/modules-debug-v2-one";
  await f.service.operate("registerIdentityStage", { ...owned, stage });
  const repair = {
    journal: "journals/debug-v2-one.json",
    stage,
    target: "installed/debug/debug-one/module-a/" + "a".repeat(64),
    quarantine: "quarantine/debug-v2-one",
  };
  await f.service.operate("registerIdentityRepair", { ...owned, ...repair });
  f.put("installed/debug/debug-one/module-a/manifest.json");
  f.put(stage + "/part.bin");
  f.put(repair.quarantine + "/old.bin");
  f.put(
    repair.journal,
    JSON.stringify({
      schemaVersion: 1,
      stage: repair.stage,
      target: repair.target,
      quarantine: repair.quarantine,
      phase: "prepared",
    }),
  );
  f.put("installed/release/keep/file.bin", "keep");
  await f.execute("begin", {
    intent: "restore",
    nextEnvironment: "production",
  });
  const clean = { protocolVersion: 2, identity };
  assert.equal(
    (await f.service.operate("beginIdentityCleanup", clean)).status,
    "pending",
  );
  assert.equal(
    (await f.service.operate("completeIdentityCleanup", clean)).status,
    "completed",
  );
  assert.equal(fs.existsSync(f.files.target(stage)), false);
  assert.equal(
    fs.readFileSync(f.files.target("installed/release/keep/file.bin"), "utf8"),
    "keep",
  );
  assert(f.removed.length > 0);
  assert.equal(f.lockHeld(), false);
  f.assertIdle();
});
test("actual Debug legacy/unregistered namespace blocks bootstrap and performs zero deletion", async (t) => {
  const f = await fixture(t);
  f.put("installed/debug/unregistered/module/file.bin", "keep");
  await assert.rejects(f.service.operate("prepareIdentity", f.input()), {
    code: "E_DEBUG_MIGRATION_REQUIRED",
  });
  assert.equal(f.records.size, 0);
  assert.equal(f.removed.length, 0);
  assert.equal(
    fs.readFileSync(
      f.files.target("installed/debug/unregistered/module/file.bin"),
      "utf8",
    ),
    "keep",
  );
  assert.equal(f.lockHeld(), false);
  f.assertIdle();
});
test("actual Debug current executing realm returns restart-required and does not delete live scripts", async (t) => {
  const f = await fixture(t, true),
    identity = f.input().identity;
  await f.service.operate("prepareIdentity", f.input());
  const owned = {
    ...f.input(),
    debugSessionId: "debug-one",
    moduleId: "module-a",
    namespace: "debug/debug-one/module-a",
  };
  await f.service.operate("registerIdentitySession", {
    ...owned,
    owner: { moduleId: "m", sessionId: "s" },
  });
  await f.service.operate("markIdentityExecuting", owned);
  f.put("installed/" + owned.namespace + "/live.js");
  await f.execute("begin", {
    intent: "restore",
    nextEnvironment: "production",
  });
  const clean = { protocolVersion: 2, identity };
  await f.service.operate("beginIdentityCleanup", clean);
  assert.equal(
    (await f.service.operate("completeIdentityCleanup", clean)).status,
    "restart-required",
  );
  assert.equal(f.removed.length, 0);
  assert.equal(f.lockHeld(), false);
  f.assertIdle();
});
test("actual Debug registry authentication rejects rollback/tampering instead of fresh bootstrap", async (t) => {
  const f = await fixture(t, true);
  await f.service.operate("prepareIdentity", f.input());
  const active = [...f.records.keys()].find((name) => name.endsWith(".active")),
    first = f.records.get(active);
  await f.service.operate("registerIdentitySession", {
    ...f.input(),
    debugSessionId: "debug-one",
    moduleId: "module-a",
    namespace: "debug/debug-one/module-a",
    owner: { moduleId: "m", sessionId: "s" },
  });
  f.records.set(active, first);
  await assert.rejects(f.service.operate("prepareIdentity", f.input()), {
    code: "E_DEBUG_IDENTITY_UNAVAILABLE",
  });
  assert.equal(f.records.get(active), first);
  assert.equal(f.removed.length, 0);
  assert.equal(f.lockHeld(), false);
  f.assertIdle();
});
test("actual Production Debug identity retains cleanup but rejects new debug registrations", async (t) => {
  const f = await fixture(t);
  await f.service.operate("prepareIdentity", f.input());
  await assert.rejects(
    f.service.operate("registerIdentitySession", {
      ...f.input(),
      debugSessionId: "debug-one",
      moduleId: "module-a",
      namespace: "debug/debug-one/module-a",
      owner: { moduleId: "m", sessionId: "s" },
    }),
    { code: "E_DEBUG_IDENTITY_UNAVAILABLE" },
  );
  f.assertIdle();
});
