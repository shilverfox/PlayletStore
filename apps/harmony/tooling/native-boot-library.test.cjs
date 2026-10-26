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
    fs
      .readFileSync(path.join(library, "Index.ets"), "utf8")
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
