const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { transpileEts } = require("../../../../tooling/ets-test-loader.cjs");
const base = path.resolve(
  __dirname,
  "../../../../../../packages/foundation-native-image/harmony/src/main/ets",
);
const compile = (name) =>
  transpileEts(fs.readFileSync(path.join(base, name), "utf8"), {
    fileName: name,
  });
const policy = new Function(
  compile("FoundationImagePolicy.ets") + ";return {allowImageLoopback};",
)();
class PublicOnlyLedgerPort {
  constructor() {}
  exclusive() {
    throw Error("Identity OS port is not used by public image regression");
  }
}
class BaseModule {
  constructor(ctx) {
    this.ctx = ctx;
  }
}
const error = new Function(
  compile("FoundationImageError.ets") + ";return FoundationImageError;",
)();
test("all policy combinations permit HTTP loopback only outside production with both internal switches", () => {
  for (const production of [true, false])
    for (const debug of [true, false])
      for (const internal of [true, false])
        assert.equal(
          policy.allowImageLoopback({ production, debug, internal }),
          !production && debug && internal,
        );
});
test("native package snapshots trusted policy, uses strict defaults, and keeps one legacy module name", () => {
  class CapturedImage {
    constructor(ctx, policy) {
      this.policy = policy;
    }
  }
  const ImagePackage = new Function(
    "RNOHPackage",
    "FoundationImage",
    compile("FoundationImagePackage.ets") + ";return FoundationImagePackage;",
  )(BaseModule, CapturedImage);
  const supplied = { production: true, debug: true, internal: true };
  const pkg = new ImagePackage({}, supplied);
  supplied.production = false;
  const factories = pkg.getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...factories.keys()], ["FoundationImage"]);
  assert.equal(factories.get("FoundationImage")({}).policy.production, true);
  assert.deepEqual(
    new ImagePackage({})
      .getUITurboModuleFactoryByNameMap()
      .get("FoundationImage")({}).policy,
    { production: true, debug: false, internal: false },
  );
});
test("real Image resolve rejects production HTTP before creating native request even with spoofed JS fields", async () => {
  let clients = 0;
  const Image = new Function(
    "UITurboModule",
    "FoundationError",
    "allowImageLoopback",
    "deviceInfo",
    "http",
    "FoundationImageIdentityLedger",
    "const FoundationImageError = FoundationError;\n" +
      compile("ImageTokenRegistry.ets") +
      "\n" +
      compile("FoundationImage.ets") +
      ";return FoundationImage;",
  )(
    BaseModule,
    error,
    policy.allowImageLoopback,
    { sdkApiVersion: 24 },
    {
      createHttp() {
        clients++;
        return { destroy() {} };
      },
    },
    PublicOnlyLedgerPort,
  );
  const production = new Image(
    {},
    { production: true, debug: true, internal: true },
  );
  for (const url of [
    "http://127.0.0.1/image",
    "http://localhost:3000/image",
    "http://example.com/image",
  ])
    await assert.rejects(
      production.resolve({
        moduleId: "m",
        sessionId: "s",
        requestId: url,
        url,
        policy: "public",
        production: false,
        internal: true,
      }),
      (e) => e.code === "E_INVALID_REQUEST",
    );
  assert.equal(clients, 0);
  const strict = new Image({});
  await assert.rejects(
    strict.resolve({
      moduleId: "m",
      sessionId: "s",
      requestId: "strict",
      url: "http://localhost/img",
      policy: "public",
    }),
    (e) => e.code === "E_INVALID_REQUEST",
  );
  assert.equal(clients, 0);
  const internal = new Image(
    {},
    { production: false, debug: true, internal: true },
  );
  // Admission is real; subsequent SDK crypto is deliberately absent in this host test.
  await assert.rejects(
    internal.resolve({
      moduleId: "m",
      sessionId: "s",
      requestId: "internal",
      url: "http://localhost/img",
      policy: "public",
    }),
    (e) => e.code === "E_IMAGE",
  );
  assert.equal(clients, 1);
});
function simulatedProvider() {
  const planner = new Function(
    compile("ImageCachePolicy.ets") +
      ";return {planCache,cacheBudget,cacheTtl};",
  )();
  const dirs = new Set();
  const state = { started: 0, destroyed: 0 };
  const files = {
    OpenMode: { READ_ONLY: 0, DIR: 1, NOFOLLOW: 2 },
    openSync: () => ({ fd: 1 }),
    fsyncSync() {},
    closeSync() {},
    accessSync: (p) => dirs.has(p),
    mkdirSync: (p) => dirs.add(p),
    lstatSync: () => ({
      isSymbolicLink: () => false,
      isDirectory: () => true,
      isFile: () => false,
    }),
    listFileSync: () => [],
  };
  const http = {
    RequestMethod: { GET: "GET" },
    HttpDataType: { ARRAY_BUFFER: "ARRAY_BUFFER" },
    createHttp: () => ({
      request: () => {
        state.started++;
        return new Promise(() => {});
      },
      destroy: () => state.destroyed++,
    }),
  };
  class Encoder {
    encodeInto(s) {
      return new TextEncoder().encode(s);
    }
  }
  const crypto = {
    createMd: () => ({
      update: async () => {},
      digest: async () => ({ data: new Uint8Array(32) }),
    }),
  };
  const Image = new Function(
    "UITurboModule",
    "FoundationError",
    "allowImageLoopback",
    "deviceInfo",
    "http",
    "fs",
    "crypto",
    "util",
    "planCache",
    "cacheBudget",
    "cacheTtl",
    "FoundationImageIdentityLedger",
    "const FoundationImageError = FoundationError;\n" +
      compile("ImageTokenRegistry.ets") +
      "\n" +
      compile("FoundationImage.ets") +
      ";return FoundationImage;",
  )(
    BaseModule,
    error,
    policy.allowImageLoopback,
    { sdkApiVersion: 24 },
    http,
    files,
    crypto,
    { TextEncoder: Encoder },
    planner.planCache,
    planner.cacheBudget,
    planner.cacheTtl,
    PublicOnlyLedgerPort,
  );
  const wait = async (count) => {
    for (let i = 0; i < 20 && state.started < count; i++)
      await Promise.resolve();
    assert.equal(state.started, count);
  };
  return {
    Image,
    state,
    wait,
    ctx: { uiAbilityContext: { cacheDir: "/simulated-private-cache" } },
  };
}
test("real provider preserves owner cancellation and one terminal rejection", async () => {
  const { Image, state, wait, ctx } = simulatedProvider();
  const image = new Image(ctx);
  const response = image.resolve({
    moduleId: "m",
    sessionId: "s",
    requestId: "owned",
    url: "https://example.com/image",
    policy: "public",
  });
  response.catch(() => {});
  await wait(1);
  await assert.rejects(
    image.cancel({ moduleId: "other", sessionId: "s", requestId: "owned" }),
    (e) => e.code === "E_OWNER",
  );
  assert.equal(state.destroyed, 0);
  assert.equal(await image.cancelScope({ moduleId: "m", sessionId: "s" }), 1);
  await assert.rejects(response, (e) => e.code === "E_CANCELLED");
  assert.equal(state.destroyed, 1);
  assert.equal(
    await image.cancel({ moduleId: "m", sessionId: "s", requestId: "owned" }),
    false,
  );
  image.__onDestroy__();
  assert.equal(state.destroyed, 1);
});
test("real public provider clears tasks across instances while unbound private requests fail closed", async () => {
  const { Image, state, wait, ctx } = simulatedProvider();
  const a = new Image(ctx),
    b = new Image(ctx);
  for (const name of ["prepareIdentity", "selectIdentity", "cleanupIdentity"])
    assert.equal(typeof a[name], "function");
  await assert.rejects(
    a.resolve({
      moduleId: "m",
      sessionId: "s",
      requestId: "private",
      url: "https://example.com/p",
      policy: "private",
      accountScope: "accountA",
    }),
    { code: "E_IMAGE_IDENTITY_MIGRATION_REQUIRED" },
  );
  const first = a.resolve({
    moduleId: "m",
    sessionId: "s",
    requestId: "public-a",
    url: "https://example.com/a",
    policy: "public",
  });
  first.catch(() => {});
  const second = b.resolve({
    moduleId: "n",
    sessionId: "t",
    requestId: "public-b",
    url: "https://example.com/b",
    policy: "public",
  });
  second.catch(() => {});
  await wait(2);
  await a.clearPublic();
  await assert.rejects(first, { code: "E_CANCELLED" });
  await assert.rejects(second, { code: "E_CANCELLED" });
  assert.equal(state.destroyed, 2);
  a.__onDestroy__();
  b.__onDestroy__();
});
