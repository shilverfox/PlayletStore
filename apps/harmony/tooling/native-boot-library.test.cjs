// Actual authored ETS; OHOS/HUKS/RNOH and lock methods are explicit ports.
// Real host files do not constitute Harmony secure-hardware or OS acceptance.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { transpileEts } = require("./ets-test-loader.cjs");
const root = path.resolve(__dirname, "../../..");
const library = path.join(root, "packages/foundation-native-boot/harmony");
const native = path.join(root, "apps/harmony/harmony/entry/src/main");
const names = [
  "validateLedger",
  "rotate",
  "publicState",
  "assertBoot",
  "startRelease",
  "finishRelease",
  "startScopedRelease",
  "cancelRelease",
  "prepareHealth",
  "ackCancellation",
  "ackHealth",
  "ackFailure",
];
function code(file) {
  return transpileEts(fs.readFileSync(path.join(library, file), "utf8"), {
    fileName: file,
    keepExports: true,
  });
}
function harness(t) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "native-boot-harmony-"),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const keys = new Map(),
    factories = [];
  const defaultSecurityErrorFactory = (code, message) =>
    Object.assign(new Error(message), { code });
  class HuksStateSeal {
    constructor(app, boot, factory) {
      assert.equal(boot, true);
      this.app = app;
      factories.push(factory);
    }
    async hasKey() {
      return keys.has(this.app);
    }
    async seal(scope, payload) {
      ports.onSeal?.(payload);
      assert.equal(scope, "0".repeat(64));
      if (!keys.has(this.app)) keys.set(this.app, crypto.randomBytes(32));
      return crypto
        .createHmac("sha256", keys.get(this.app))
        .update("foundation-native-boot-v1\0" + this.app + "\0" + payload)
        .digest("base64");
    }
    async verifySeal(scope, payload, tag) {
      return keys.has(this.app) && (await this.seal(scope, payload)) === tag;
    }
  }
  const ports = {
    defaultSecurityErrorFactory,
    HuksStateSeal,
    util: {
      generateRandomUUID: () => crypto.randomUUID(),
      TextEncoder: class {
        encodeInto(s) {
          return new TextEncoder().encode(s);
        }
      },
      TextDecoder: class {
        decodeWithStream(bytes) {
          return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        }
      },
    },
    UITurboModule: class {
      constructor(ctx) {
        this.ctx = ctx;
      }
    },
    RNOHPackage: class {
      constructor(ctx) {
        this.ctx = ctx;
      }
    },
    bundleManager: {
      BundleFlag: { GET_BUNDLE_INFO_DEFAULT: 0 },
      async getBundleInfoForSelf() {
        return {
          name: "org.test.boot",
          versionCode: 1,
          versionName: "1",
          installTime: 1,
          updateTime: 1,
        };
      },
    },
    systemDateTime: { TimeType: { STARTUP: 0 }, getUptime: () => 1000 },
    fs: {
      OpenMode: {
        CREATE: fs.constants.O_CREAT,
        READ_WRITE: fs.constants.O_RDWR,
        READ_ONLY: fs.constants.O_RDONLY,
        WRITE_ONLY: fs.constants.O_WRONLY,
        NOFOLLOW: fs.constants.O_NOFOLLOW,
        DIR: fs.constants.O_DIRECTORY,
      },
      accessSync: (p) => fs.existsSync(p),
      mkdirSync: fs.mkdirSync,
      lstatSync: fs.lstatSync,
      openSync: (p, mode) => ({
        fd: fs.openSync(p, mode, 0o600),
        tryLock() {},
        unlock() {},
      }),
      closeSync: (f) => fs.closeSync(f.fd),
      readSync: (fd, b) => fs.readSync(fd, new Uint8Array(b)),
      writeSync: (fd, b) => fs.writeSync(fd, new Uint8Array(b)),
      fsyncSync: fs.fsyncSync,
      renameSync: fs.renameSync,
      unlinkSync: fs.unlinkSync,
    },
  };
  return {
    directory,
    ports,
    keys,
    factories,
    context: {
      filesDir: directory,
      abilityInfo: { bundleName: "org.test.boot" },
    },
  };
}
async function publicModule(t, h) {
  const url = (s) =>
    "data:text/javascript;base64," + Buffer.from(s).toString("base64");
  const symbol =
    "__foundationBootPorts_" + crypto.randomUUID().replaceAll("-", "");
  globalThis[symbol] = h.ports;
  t.after(() => delete globalThis[symbol]);
  const ports = url(
    `const p=globalThis[${JSON.stringify(symbol)}];export const {HuksStateSeal,defaultSecurityErrorFactory,UITurboModule,RNOHPackage,util,fs,bundleManager,systemDateTime}=p;`,
  );
  const policy = url(code("src/main/ets/BootPolicy.ets"));
  const boot = url(
    `import{HuksStateSeal,defaultSecurityErrorFactory,UITurboModule,util,fs,bundleManager,systemDateTime}from'${ports}';import{${names.join(",")}}from'${policy}';\n` +
      code("src/main/ets/FoundationBoot.ets"),
  );
  const pkg = url(
    `import{RNOHPackage}from'${ports}';import{FoundationBoot}from'${boot}';\n` +
      code("src/main/ets/FoundationBootPackage.ets"),
  );
  const index = url(
    transpileEts(fs.readFileSync(path.join(library, "Index.ets"), "utf8"), {
      keepExports: true,
    })
      .replace("./src/main/ets/FoundationBootPackage", pkg)
      .replace("./src/main/ets/FoundationBoot", boot)
      .replace("./src/main/ets/BootPolicy", policy),
  );
  return { api: await import(index), index };
}

test("actual public Index/old forwarders and package factory share one coordinator and bridge class", async (t) => {
  const h = harness(t),
    { api, index } = await publicModule(t, h),
    url = (s) =>
      "data:text/javascript;base64," + Buffer.from(s).toString("base64");
  const old = await import(
    url(
      fs
        .readFileSync(
          path.join(native, "ets/foundation/FoundationBoot.ets"),
          "utf8",
        )
        .replace("@foundation/native-boot", index),
    )
  );
  assert.equal(old.BootCoordinator, api.BootCoordinator);
  assert.equal(old.FoundationBoot, api.FoundationBoot);
  const policy = await import(
    url(
      fs
        .readFileSync(
          path.join(native, "ets/foundation/BootPolicy.ets"),
          "utf8",
        )
        .replace("@foundation/native-boot", index),
    )
  );
  assert.equal(policy.rotate, api.rotate);
  const state = await old.BootCoordinator.begin(h.context),
    ctx = { trusted: true };
  const factories = new api.FoundationBootPackage(
    {},
  ).getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...factories.keys()], ["FoundationBoot"]);
  const module = factories.get("FoundationBoot")(ctx);
  assert(module instanceof old.FoundationBoot);
  assert.equal(module.ctx, ctx);
  assert.equal((await module.getState()).bootId, state.bootId);
  await module.markHostReady(state.bootId);
  assert.equal((await old.BootCoordinator.state()).hostPending, false);
});

test("native initialization captures original Error factory once; bridge cannot replace it or initialize missing history", async (t) => {
  const cold = harness(t),
    coldModule = await publicModule(t, cold),
    module = new coldModule.api.FoundationBoot({});
  assert.equal((await module.getState()).recoveryRequired, true);
  assert.deepEqual(fs.readdirSync(cold.directory), []);
  assert.equal(cold.factories.length, 0);
  // Original unavailable poison is process-sticky; do not reset it to make the test pass.
  assert.equal(
    (await coldModule.api.BootCoordinator.begin(cold.context)).recoveryRequired,
    true,
  );
  assert.deepEqual(fs.readdirSync(cold.directory), []);
  const h = harness(t),
    { api } = await publicModule(t, h);
  const a = (code, message) => new Error("a:" + code + message),
    b = (code, message) => new Error("b:" + code + message);
  const ready = await api.BootCoordinator.begin(h.context, a);
  await api.BootCoordinator.begin(h.context, b);
  await api.BootCoordinator.ready(ready.bootId);
  assert(h.factories.length >= 3);
  assert(h.factories.every((value) => value === a));
  const source = fs.readFileSync(
    path.join(library, "src/main/ets/FoundationBoot.ets"),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /HostSecurityErrorFactory|\.\.\/.*apps\/|FoundationNetwork/,
  );
  const ability = fs.readFileSync(
    path.join(native, "ets/entryability/FoundationBaseAbility.ets"),
    "utf8",
  );
  assert.match(
    ability,
    /BootCoordinator.begin\(this.context,hostSecurityErrorFactory\)/,
  );
});

test("complete11 methods have unique ETS/C++ registration and normal/Production dependencies share the same public library", () => {
  const expected = [
    ["getState", 0],
    ["markHostReady", 1],
    ["beginRelease", 4],
    ["markRelease", 5],
    ["beginReleaseScoped", 5],
    ["cancelRelease", 4],
    ["getPolicyCancellation", 2],
    ["ackPolicyCancellation", 6],
    ["prepareReleaseHealth", 5],
    ["getReleaseHealth", 2],
    ["ackReleaseHealth", 6],
  ];
  const header = fs.readFileSync(
    path.join(library, "src/main/cpp/FoundationBootPackage.h"),
    "utf8",
  );
  assert.deepEqual(
    [
      ...header.matchAll(
        /ARK_ASYNC_METHOD_METADATA\s*\(\s*(\w+)\s*,\s*(\d+)\s*\)/g,
      ),
    ].map((m) => [m[1], +m[2]]),
    expected,
  );
  assert.doesNotMatch(
    header,
    /FoundationReleaseRender|FoundationSession|errorFactory/,
  );
  for (const file of [
    "cpp/FoundationPackage.h",
    "ets/foundation/FoundationPackage.ets",
  ])
    assert.doesNotMatch(
      fs.readFileSync(path.join(native, file), "utf8"),
      /FoundationBoot/,
    );
  assert.equal(
    (
      fs
        .readFileSync(path.join(native, "ets/PackageProvider.ets"), "utf8")
        .match(/\bnew\s+FoundationBootPackage\s*\(\s*ctx\s*\)/g) || []
    ).length,
    1,
  );
  assert.equal(
    (
      fs
        .readFileSync(path.join(native, "cpp/PackageProvider.cpp"), "utf8")
        .match(/foundation::boot::BootPackage/g) || []
    ).length,
    1,
  );
  const project = path.join(root, "apps/harmony/harmony"),
    deps = JSON.parse(
      fs.readFileSync(path.join(project, "oh-package.json5")),
    ).dependencies,
    production = JSON.parse(
      fs.readFileSync(path.join(project, "production/dependencies.json")),
    );
  assert.equal(
    deps["@foundation/native-boot"],
    "file:../../../packages/foundation-native-boot/harmony",
  );
  assert.equal(
    production["@foundation/native-boot"],
    deps["@foundation/native-boot"],
  );
  const profile = JSON.parse(
      fs.readFileSync(path.join(project, "build-profile.json5")),
    ),
    module = profile.modules.filter((x) => x.name === "foundation_native_boot");
  assert.equal(module.length, 1);
  assert.deepEqual(module[0].targets[0].applyToProducts, [
    "default",
    "production",
  ]);
  assert.match(
    fs.readFileSync(
      path.join(native, "ets/foundation/InternalBuild.ets"),
      "utf8",
    ),
    /FOUNDATION_INTERNAL_HOST:\s*boolean\s*=\s*false/,
  );
});

test("global bridge healthy paths require compiled native authority, without changing the pending journal", async (t) => {
  const h = harness(t),
    { api } = await publicModule(t, h),
    owner = api.BootCoordinator;
  const state = await owner.begin(h.context),
    release = "r-" + "a".repeat(64),
    scope = "b".repeat(64);
  await owner.ready(state.bootId);
  await owner.beginReleaseScoped(
    state.bootId,
    release,
    "launch-native",
    1,
    scope,
  );
  const before = fs.readFileSync(
    path.join(h.directory, "foundation-boot/ledger.json"),
  );
  const bridge = new api.FoundationBoot({});
  await assert.rejects(
    bridge.markRelease(state.bootId, release, "launch-native", 1, true),
    /E_NATIVE_HEALTH_AUTHORITY/,
  );
  await assert.rejects(
    bridge.prepareReleaseHealth(
      state.bootId,
      release,
      "launch-native",
      1,
      scope,
    ),
    /E_NATIVE_HEALTH_AUTHORITY/,
  );
  assert.deepEqual(
    fs.readFileSync(path.join(h.directory, "foundation-boot/ledger.json")),
    before,
  );
});

test("actual Boot publication consumes native health at the final seal boundary and writes durable intent", async (t) => {
  const h = harness(t),
    { api } = await publicModule(t, h),
    owner = api.BootCoordinator;
  let prepares = 0,
    commits = 0,
    healthSealed = false;
  const authority = {
    prepare: async (input) => {
      prepares++;
      assert.equal(input.scopeKey, "b".repeat(64));
      return {
        consumeAndCommit(publish) {
          assert.equal(healthSealed, true);
          commits++;
          publish();
        },
      };
    },
  };
  owner.configureNativeReleaseHealth(authority);
  const state = await owner.begin(h.context),
    release = "r-" + "a".repeat(64),
    scope = "b".repeat(64);
  await owner.ready(state.bootId);
  assert.throws(() => owner.configureNativeReleaseHealth(authority), /FROZEN/);
  await owner.beginReleaseScoped(
    state.bootId,
    release,
    "launch-native",
    1,
    scope,
  );
  h.ports.onSeal = (payload) => {
    if (JSON.parse(payload).healthCommit) healthSealed = true;
  };
  await owner.markRelease(state.bootId, release, "launch-native", 1, true);
  const journal = await owner.getReleaseHealth(state.bootId, scope);
  assert.equal(journal.status, "pending");
  assert.equal(journal.id, "launch-native");
  assert.equal(prepares, 1);
  assert.equal(commits, 1);
  await assert.rejects(
    owner.prepareReleaseHealth(
      state.bootId,
      release,
      "launch-native",
      1,
      scope,
    ),
    /E_NATIVE_HEALTH_ATTEMPT/,
  );
});

test("revocation during seal and late asynchronous native publication cannot write a healthy journal", async (t) => {
  for (const mode of ["revoked", "late"]) {
    const h = harness(t),
      { api } = await publicModule(t, h),
      owner = api.BootCoordinator;
    let valid = true,
      late;
    owner.configureNativeReleaseHealth({
      prepare: async () => ({
        consumeAndCommit(publish) {
          if (mode === "late") {
            late = publish;
            return;
          }
          if (!valid) throw Error("E_NATIVE_HEALTH_REVOKED");
          publish();
        },
      }),
    });
    const state = await owner.begin(h.context),
      release = "r-" + "a".repeat(64),
      scope = "b".repeat(64);
    await owner.ready(state.bootId);
    await owner.beginReleaseScoped(
      state.bootId,
      release,
      "launch-native",
      1,
      scope,
    );
    const target = path.join(h.directory, "foundation-boot/ledger.json"),
      before = fs.readFileSync(target);
    h.ports.onSeal = (payload) => {
      if (JSON.parse(payload).healthCommit) valid = false;
    };
    await assert.rejects(
      owner.prepareReleaseHealth(
        state.bootId,
        release,
        "launch-native",
        1,
        scope,
      ),
      new RegExp(
        mode === "late"
          ? "E_NATIVE_HEALTH_COMMIT_MISSING"
          : "E_NATIVE_HEALTH_REVOKED",
      ),
    );
    if (late) assert.throws(() => late(), /E_NATIVE_HEALTH_COMMIT_REPLAY/);
    assert.deepEqual(fs.readFileSync(target), before);
    assert.equal(await owner.getReleaseHealth(state.bootId, scope), null);
  }
});

test("Boot ACK requires fresh compiled shared-commit authority and preserves pending intent on rejection", async (t) => {
  const h = harness(t),
    { api } = await publicModule(t, h),
    owner = api.BootCoordinator;
  let ackAllowed = false,
    ackCalls = 0;
  owner.configureNativeReleaseHealth({
    prepare: async () => ({ consumeAndCommit: (publish) => publish() }),
    acknowledge: async (input, proof) => {
      ackCalls++;
      assert.equal(input.scopeKey, proof.scopeKey);
      return {
        consumeAndCommit(publish) {
          if (!ackAllowed) throw Error("E_NATIVE_SHARED_COMMIT");
          publish();
        },
      };
    },
  });
  const state = await owner.begin(h.context),
    release = "r-" + "a".repeat(64),
    scope = "b".repeat(64);
  await owner.ready(state.bootId);
  await owner.beginReleaseScoped(
    state.bootId,
    release,
    "launch-native",
    1,
    scope,
  );
  await owner.prepareReleaseHealth(
    state.bootId,
    release,
    "launch-native",
    1,
    scope,
  );
  await assert.rejects(
    owner.ackReleaseHealth(
      state.bootId,
      scope,
      release,
      "launch-native",
      1,
      state.bootId,
    ),
    /E_NATIVE_SHARED_COMMIT/,
  );
  assert.equal(
    (await owner.getReleaseHealth(state.bootId, scope)).status,
    "pending",
  );
  ackAllowed = true;
  await owner.ackReleaseHealth(
    state.bootId,
    scope,
    release,
    "launch-native",
    1,
    state.bootId,
  );
  assert.equal(
    (await owner.getReleaseHealth(state.bootId, scope)).status,
    "acknowledged",
  );
  await owner.ackReleaseHealth(
    state.bootId,
    scope,
    release,
    "launch-native",
    1,
    state.bootId,
  );
  assert.equal(ackCalls, 3);
});

test("scoped native failure is durable and idempotent; ACK requires private publication and does not erase strike count", async (t) => {
  const h = harness(t),
    { api } = await publicModule(t, h),
    owner = api.BootCoordinator;
  let allow = false;
  owner.configureNativeReleaseHealth({
    prepare: async () => {
      throw Error("no healthy producer");
    },
    acknowledge: async (_input, proof) => {
      assert.equal(proof.kind, "failed");
      return {
        consumeAndCommit(publish) {
          if (!allow) throw Error("shared publication revoked");
          publish();
        },
      };
    },
  });
  const state = await owner.begin(h.context),
    release = "r-" + "c".repeat(64),
    scope = "d".repeat(64);
  await owner.ready(state.bootId);
  const target = path.join(h.directory, "foundation-boot/ledger.json");
  const initial = JSON.parse(
    JSON.parse(fs.readFileSync(target, "utf8")).payload,
  );
  assert.equal(Object.hasOwn(initial, "failureCommit"), false);
  await owner.beginReleaseScoped(
    state.bootId,
    release,
    "failed-launch",
    3,
    scope,
  );
  await owner.markRelease(state.bootId, release, "failed-launch", 3, false);
  const bytes = fs.readFileSync(target),
    proof = await owner.getReleaseFailure(state.bootId, scope);
  assert.equal(proof.kind, "failed");
  assert.equal(proof.status, "pending");
  await owner.markRelease(state.bootId, release, "failed-launch", 3, false);
  assert.deepEqual(fs.readFileSync(target), bytes);
  await assert.rejects(
    owner.ackReleaseFailure(
      state.bootId,
      scope,
      release,
      "failed-launch",
      3,
      state.bootId,
    ),
    /shared publication revoked/,
  );
  assert.deepEqual(fs.readFileSync(target), bytes);
  allow = true;
  await owner.ackReleaseFailure(
    state.bootId,
    scope,
    release,
    "failed-launch",
    3,
    state.bootId,
  );
  assert.equal(
    (await owner.getReleaseFailure(state.bootId, scope)).status,
    "acknowledged",
  );
  const final = JSON.parse(JSON.parse(fs.readFileSync(target, "utf8")).payload);
  assert.equal(final.releaseFailures[release].count, 1);
});

test("cold native rotation journals original scoped attempt exactly once and retains original boot identity", async (t) => {
  const h = harness(t),
    { api } = await publicModule(t, h),
    policy = api;
  const ledger = {
    schemaVersion: 1,
    revision: 0,
    binaryId: "binary",
    bootId: "old-boot",
    hostPending: false,
    hostFailures: 0,
    releasePending: null,
    releaseFailures: {},
    startedAt: 1,
    policyCancellation: null,
    healthCommit: null,
  };
  const release = "r-" + "e".repeat(64),
    scope = "f".repeat(64);
  policy.startScopedRelease(
    ledger,
    "old-boot",
    { releaseId: release, launchId: "interrupted", generation: 9 },
    scope,
    100,
  );
  policy.rotate(ledger, "binary", "new-boot", 200);
  assert.deepEqual(ledger.failureCommit, {
    kind: "failed",
    scopeKey: scope,
    releaseId: release,
    id: "interrupted",
    generation: 9,
    bootId: "old-boot",
    status: "pending",
  });
  policy.rotate(ledger, "binary", "next-boot", 300);
  assert.equal(ledger.releaseFailures[release].count, 1);
  policy.ackFailure(
    ledger,
    "next-boot",
    scope,
    { releaseId: release, launchId: "interrupted", generation: 9 },
    "old-boot",
  );
  assert.equal(ledger.failureCommit.status, "acknowledged");
  assert.equal(ledger.releaseFailures[release].count, 1);
});
