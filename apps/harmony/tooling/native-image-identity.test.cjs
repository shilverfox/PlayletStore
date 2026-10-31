// Actual Image ETS/ledger with host files. MAC/HUKS/OS and decoder are explicit
// ports, not image-decoder, secure-hardware or Harmony device acceptance.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { stripTypeScriptTypes } = require("node:module");
const { harness } = require("./session-test-ports.cjs");
const base = path.resolve(
  __dirname,
  "../../../packages/foundation-native-image/harmony/src/main/ets",
);
function load(name, names, ports) {
  const code = stripTypeScriptTypes(
    fs
      .readFileSync(path.join(base, name), "utf8")
      .replace(/^import[^;]+;\s*/gm, ""),
    { mode: "transform" },
  ).replace(/^export /gm, "");
  return new Function(...Object.keys(ports), code + ";return {" + names + "};")(
    ...Object.values(ports),
  );
}
function imageHarness(t) {
  const h = harness(t),
    sealKeys = new Map();
  class Seal {
    constructor(app) {
      this.app = app;
    }
    async hasKey(scope) {
      return sealKeys.has(scope);
    }
    async seal(scope, payload) {
      if (!sealKeys.has(scope)) sealKeys.set(scope, crypto.randomBytes(32));
      return crypto
        .createHmac("sha256", sealKeys.get(scope))
        .update(
          "foundation-release-state-v1\0" +
            this.app +
            "\0" +
            scope +
            "\0" +
            payload,
        )
        .digest("base64");
    }
    async verifySeal(scope, payload, tag) {
      return sealKeys.has(scope) && (await this.seal(scope, payload)) === tag;
    }
  }
  const error = load("FoundationImageError.ets", "FoundationImageError", {});
  const ports = { ...h.ports, HuksStateSeal: Seal, ...error };
  const api = load(
    "FoundationImageIdentity.ets",
    "FoundationImageIdentityLedger,imageIdentityKey,imageIdentityDigest,copyImageIdentity,validateImageIdentity",
    ports,
  );
  return {
    ...h,
    ports: { ...ports, ...api },
    ...api,
    ledger: new api.FoundationImageIdentityLedger(h.context),
    imageRoot: path.join(h.temporary, "foundation-image-identities-v2"),
    sealKeys,
    authority: {
      appId: h.context.abilityInfo.bundleName,
      installation: "a".repeat(32),
      environment: "production",
      accountId: "account-A",
      generation: 1,
      phase: "authenticated",
      cleanupPending: false,
    },
  };
}
function target(h) {
  const { phase, cleanupPending, ...identity } = h.authority;
  return identity;
}
async function operation(h, kind, identity = target(h), work) {
  return h.ledger.exclusive(h.authority, async (doc) => {
    const stable = h.ledger.validateInput(
      { protocolVersion: 2, identity },
      h.authority,
      kind !== "cleanup",
      kind === "prepare",
    );
    return kind === "prepare"
      ? h.ledger.prepare(doc, stable)
      : kind === "select"
        ? h.ledger.select(doc, stable)
        : h.ledger.cleanup(doc, stable, () => {}, work ?? (() => {}));
  });
}
test("actual Image registry binds installation/domain/generation and only permits precommit prepare or authenticated select", async (t) => {
  const h = imageHarness(t),
    id = target(h);
  h.authority.accountId = null;
  h.authority.phase = "transitioning";
  assert.equal((await operation(h, "prepare", id)).status, "prepared");
  await assert.rejects(operation(h, "select", id), {
    code: "E_IMAGE_IDENTITY_STALE",
  });
  h.authority.accountId = "account-A";
  h.authority.phase = "authenticated";
  assert.equal((await operation(h, "select", id)).status, "prepared");
  const raw = fs.readFileSync(path.join(h.imageRoot, "index.json"));
  for (const bad of [
    { ...id, installation: "b".repeat(32) },
    { ...id, appId: "org.other" },
    { ...id, generation: 2 },
    { ...id, environment: "staging" },
  ])
    await assert.rejects(operation(h, "select", bad));
  assert.deepEqual(fs.readFileSync(path.join(h.imageRoot, "index.json")), raw);
  h.assertIdle();
});
test("actual Image cleanup never adopts an unregistered historical identity", async (t) => {
  const h = imageHarness(t);
  await assert.rejects(operation(h, "cleanup"), {
    code: "E_IMAGE_IDENTITY_MIGRATION_REQUIRED",
  });
  assert.equal(fs.existsSync(path.join(h.imageRoot, "index.json")), false);
  h.assertIdle();
});
test("actual Image cleanup persists pending before removal failure and retry completes exact identity once", async (t) => {
  const h = imageHarness(t),
    id = target(h);
  await operation(h, "prepare");
  let calls = 0;
  await assert.rejects(
    operation(h, "cleanup", id, () => {
      calls++;
      throw Error("remove-port-failure");
    }),
    /remove-port-failure/,
  );
  const doc = await h.ledger.exclusive(h.authority, async (doc) => doc);
  assert.equal(doc.records[0].status, "pending");
  await assert.rejects(operation(h, "prepare"), {
    code: "E_IMAGE_IDENTITY_RETIRED",
  });
  assert.equal(
    (await operation(h, "cleanup", id, () => calls++)).status,
    "completed",
  );
  await operation(h, "cleanup", id, () =>
    assert.fail("completed replay must not remove twice"),
  );
  assert.equal(calls, 2);
  h.assertIdle();
});
test("actual Image WAL exact candidate recovery and protected rollback rejection preserve old metadata", async (t) => {
  const h = imageHarness(t);
  await operation(h, "prepare");
  const old = fs.readFileSync(path.join(h.imageRoot, "index.json"));
  let armed = true;
  h.state.hook = (event, value) => {
    if (armed && event === "beforeRename" && value.endsWith("/index.json")) {
      armed = false;
      throw Error("image-cut-port");
    }
  };
  await assert.rejects(operation(h, "select"), /image-cut-port/);
  h.state.hook = undefined;
  const prepared = fs.readFileSync(path.join(h.imageRoot, "prepare.json"));
  await h.ledger.exclusive(h.authority, async (doc) =>
    assert.equal(doc.selection.accountId, "account-A"),
  );
  assert.deepEqual(
    fs.readFileSync(path.join(h.imageRoot, "index.json")),
    prepared,
  );
  fs.writeFileSync(path.join(h.imageRoot, "index.json"), old);
  await assert.rejects(
    h.ledger.exclusive(h.authority, async () =>
      assert.fail("no rollback callback"),
    ),
    { code: "E_IMAGE_LEDGER_AUTH" },
  );
  assert.deepEqual(fs.readFileSync(path.join(h.imageRoot, "index.json")), old);
  h.assertIdle();
});
test("actual Image private task cancelled at cleanup cannot publish or recreate files on late response", async (t) => {
  const h = imageHarness(t);
  let client;
  const ctx = {
    uiAbilityContext: {
      ...h.context,
      cacheDir: path.join(h.temporary, "cache"),
    },
  };
  fs.mkdirSync(ctx.uiAbilityContext.cacheDir);
  const planner = load(
      "ImageCachePolicy.ets",
      "planCache,cacheBudget,cacheTtl",
      {},
    ),
    policy = load("FoundationImagePolicy.ets", "allowImageLoopback", {});
  class Base {
    constructor(ctx) {
      this.ctx = ctx;
    }
  }
  const sdkCrypto = {
    ...h.ports.crypto,
    createMd() {
      const md = crypto.createHash("sha256");
      return {
        async update({ data }) {
          md.update(data);
        },
        async digest() {
          return { data: new Uint8Array(md.digest()) };
        },
      };
    },
  };
  const portfs = {
    ...h.ports.fs,
    accessSync: (p) => fs.existsSync(p),
    readTextSync: (p) => fs.readFileSync(p, "utf8"),
  };
  const http = {
    RequestMethod: { GET: "GET" },
    HttpDataType: { ARRAY_BUFFER: "ARRAY_BUFFER" },
    createHttp() {
      client = {
        destroy() {},
        request() {
          return new Promise((resolve) => (client.resolve = resolve));
        },
      };
      return client;
    },
  };
  const registry = load(
    "ImageTokenRegistry.ets",
    "ImageTokenRegistry",
    h.ports,
  );
  const { FoundationImage } = load("FoundationImage.ets", "FoundationImage", {
    ...registry,
    ...h.ports,
    ...planner,
    ...policy,
    UITurboModule: Base,
    FoundationError: h.ports.FoundationImageError,
    fs: portfs,
    crypto: sdkCrypto,
    http,
    image: {
      createImageSource() {
        return {
          getImageInfo: async () => ({ size: { width: 1, height: 1 } }),
          release: async () => {},
        };
      },
    },
  });
  const provider = { withCurrentIdentity: (work) => work(h.authority) },
    image = new FoundationImage(ctx, undefined, provider),
    id = target(h);
  await image.prepareIdentity({ protocolVersion: 2, identity: id });
  await image.selectIdentity({ protocolVersion: 2, identity: id });
  const pending = image.resolve({
    moduleId: "m",
    sessionId: "s",
    requestId: "image-request",
    url: "https://example.com/image",
    policy: "private",
    identity: id,
  });
  const rejected = assert.rejects(pending, { code: "E_CANCELLED" });
  for (let i = 0; i < 100 && !client?.resolve; i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert(client.resolve);
  await image.cleanupIdentity({ protocolVersion: 2, identity: id });
  await rejected;
  client.resolve({
    responseCode: 200,
    result: new Uint8Array([1, 2, 3]).buffer,
  });
  for (let i = 0; i < 10; i++)
    await new Promise((resolve) => setImmediate(resolve));
  const cache = path.join(ctx.uiAbilityContext.cacheDir, "foundation-images");
  assert.equal(
    fs.existsSync(cache)
      ? fs
          .readdirSync(cache)
          .flatMap((name) => fs.readdirSync(path.join(cache, name))).length
      : 0,
    0,
  );
  image.__onDestroy__();
  h.assertIdle();
});
module.exports = { imageHarness, load };
