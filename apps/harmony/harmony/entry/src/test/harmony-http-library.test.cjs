const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { transpileEts } = require("../../../../tooling/ets-test-loader.cjs");
const base = path.resolve(
  __dirname,
  "../../../../../../packages/foundation-native-http/harmony/src/main/ets",
);
function load(file, names, ports = {}) {
  const source = transpileEts(fs.readFileSync(path.join(base, file), "utf8"), {
    fileName: file,
  });
  return new Function(
    ...Object.keys(ports),
    source + ";return {" + names.join(",") + "};",
  )(...Object.values(ports));
}
test("AST port loader removes multiline module syntax without rewriting authored literals", async () => {
  const source = `
    // import fake from 'comment'; export const fake = 0;
    import {
      nativeValue as value
    } from 'platform';
    export
    class Sample {
      message: string = "import fake from 'literal'; export const keep = 1;";
      read(): number { return value; }
    }
  `;
  const Sample = new Function(
    "value",
    transpileEts(source) + ";return Sample;",
  )(42);
  assert.equal(new Sample().read(), 42);
  assert.equal(
    new Sample().message,
    "import fake from 'literal'; export const keep = 1;",
  );
  const esm = transpileEts("export const value: number = 42;", {
    keepExports: true,
  });
  assert.equal(
    (
      await import(
        "data:text/javascript;base64," + Buffer.from(esm).toString("base64")
      )
    ).value,
    42,
  );
});
test("AST port loader rejects malformed source and unsupported export assignments", () => {
  assert.throws(() => transpileEts("export class {"), SyntaxError);
  assert.throws(() => transpileEts("export default 42;"), /export assignments/);
});
const policy = load("FoundationHttpPolicy.ets", [
  "allowUploadLoopback",
  "hasFencedMarkers",
]);
const urls = load("TransportUrlPolicy.ets", [
  "isFoundationTransportUrlAllowed",
]);
const { FoundationHttpError: FoundationError } = load(
  "FoundationHttpError.ets",
  ["FoundationHttpError"],
);
const transfer = load("TransferPolicy.ets", [
  "validateUpload",
  "TransferProgressGate",
]);
class Base {
  constructor(ctx) {
    this.ctx = ctx;
  }
}
function provider() {
  const state = { clients: [], files: 0, curl: 0 };
  const http = {
    RequestMethod: { GET: "GET" },
    HttpDataType: { ARRAY_BUFFER: "ARRAY_BUFFER" },
    createHttp() {
      const client = {
        destroyed: 0,
        destroy() {
          this.destroyed++;
        },
        request(url, options) {
          this.options = options;
          return new Promise((resolve, reject) => {
            this.resolve = resolve;
            this.reject = reject;
          });
        },
      };
      state.clients.push(client);
      return client;
    },
  };
  const util = {
    TextEncoder: class {
      encodeInto(s) {
        return new TextEncoder().encode(s);
      }
    },
    TextDecoder: class {
      constructor(_, opts) {
        this.decoder = new TextDecoder("utf-8", opts);
      }
      decodeWithStream(b) {
        return this.decoder.decode(b);
      }
    },
  };
  const { FoundationNetwork } = load(
    "FoundationNetwork.ets",
    ["FoundationNetwork"],
    {
      UITurboModule: Base,
      FoundationError,
      ...policy,
      ...urls,
      ...transfer,
      http,
      util,
      deviceInfo: { sdkApiVersion: 24 },
      nativeUpload: {
        start() {
          state.curl++;
        },
      },
      createUploadSnapshot() {
        throw Error("not reached");
      },
    },
  );
  const files = {
    target() {
      state.files++;
      throw Error("not reached");
    },
    syncParent() {},
    uploadSnapshotRoot() {
      state.files++;
      throw Error("not reached");
    },
  };
  const ctx = {
    rnInstance: {
      emitDeviceEvent() {
        throw Error("unexpected request progress");
      },
    },
  };
  return { FoundationNetwork, state, files, ctx };
}
const request = {
  protocolVersion: 1,
  requestId: "request",
  taskId: "task",
  moduleId: "m",
  sessionId: "s",
  url: "https://example.com/path",
  method: "GET",
  headers: {},
  maxResponseBytes: 1024,
};
const download = {
  protocolVersion: 1,
  requestId: "download",
  taskId: "task",
  moduleId: "m",
  sessionId: "s",
  url: request.url,
  destinationHandle: "staging/file.bin",
  expectedSize: 0,
  maxBytes: 10,
};
const upload = {
  protocolVersion: 1,
  requestId: "upload",
  taskId: "task",
  moduleId: "m",
  sessionId: "s",
  url: request.url,
  method: "PUT",
  sourceHandle: "staging/file.bin",
  expectedSize: 0,
  expectedSha256: "0".repeat(64),
  maxBytes: 10,
  maxResponseBytes: 10,
  headers: {},
  body: { kind: "raw", contentType: "text/plain" },
};
test("actual build and marker policy: production TLS and all eight loopback combinations", () => {
  for (const production of [true, false])
    for (const debug of [true, false])
      for (const internal of [true, false])
        assert.equal(
          policy.allowUploadLoopback({ production, debug, internal }),
          !production && debug && internal,
        );
  assert(
    urls.isFoundationTransportUrlAllowed("https://example.com/file", true),
  );
  for (const value of [
    "http://example.com/file",
    "http://localhost:123/file",
    "http://127.0.0.1/file",
  ]) {
    assert.equal(urls.isFoundationTransportUrlAllowed(value, true), false);
    assert.equal(urls.isFoundationTransportUrlAllowed(value, false), true);
  }
  for (const key of ["nativeSession", "identity", "fence", "authentication"])
    for (const value of [undefined, false, null, {}])
      assert(policy.hasFencedMarkers({ [key]: value }));
  assert.equal(policy.hasFencedMarkers({}), false);
});
test("actual native package snapshots compile switches and has one canonical module factory", () => {
  class Capture {
    constructor(ctx, files, policy) {
      this.files = files;
      this.policy = policy;
    }
  }
  const { FoundationHttpPackage } = load(
    "FoundationHttpPackage.ets",
    ["FoundationHttpPackage"],
    { RNOHPackage: Base, FoundationNetwork: Capture },
  );
  const supplied = { production: true, debug: true, internal: true };
  const factory = () => ({ trusted: true });
  const pkg = new FoundationHttpPackage({}, factory, supplied);
  supplied.production = false;
  const map = pkg.getUITurboModuleFactoryByNameMap();
  assert.deepEqual([...map.keys()], ["FoundationNetwork"]);
  assert.deepEqual(map.get("FoundationNetwork")({}).policy, {
    production: true,
    debug: true,
    internal: true,
  });
  assert.deepEqual(map.get("FoundationNetwork")({}).files, { trusted: true });
  assert.deepEqual(
    new FoundationHttpPackage({})
      .getUITurboModuleFactoryByNameMap()
      .get("FoundationNetwork")({}).policy,
    { production: true, debug: false, internal: false },
  );
});
test("actual unavailable fenced methods and every v1 marker fail before transport/files/curl", async () => {
  const { FoundationNetwork, state, files, ctx } = provider();
  const n = new FoundationNetwork(ctx, files, {
    production: false,
    debug: true,
    internal: true,
  });
  for (const name of ["getCapabilities", "requestFenced", "retireIdentity"])
    await assert.rejects(n[name]({ protocolVersion: 2 }), {
      code: "E_SESSION_UNAVAILABLE",
    });
  for (const [name, input] of [
    ["request", request],
    ["download", download],
    ["upload", upload],
  ])
    for (const key of ["nativeSession", "identity", "fence", "authentication"])
      for (const value of [undefined, false, {}])
        await assert.rejects(n[name]({ ...input, [key]: value }), {
          code: "E_SESSION_UNAVAILABLE",
        });
  assert.deepEqual(state, { clients: [], files: 0, curl: 0 });
});
test("actual provider defaults to HTTPS and all operations ignore JS policy spoofing", async () => {
  const { FoundationNetwork, state, files, ctx } = provider();
  for (const policy of [
    undefined,
    { production: true, debug: true, internal: true },
  ]) {
    const n = new FoundationNetwork(ctx, files, policy);
    for (const [name, input] of [
      ["request", request],
      ["download", download],
      ["upload", upload],
    ])
      for (const url of [
        "http://localhost/file",
        "http://127.0.0.1/file",
        "http://example.com/file",
      ])
        await assert.rejects(
          n[name]({
            ...input,
            url,
            production: false,
            debug: true,
            internal: true,
          }),
          { code: "E_INVALID_REQUEST" },
        );
  }
  assert.equal(state.clients.length, 0);
  assert.equal(state.files, 0);
  assert.equal(state.curl, 0);
});
test("actual request owner cancel, terminal once, no redirect/cache, late publication and ID reuse", async () => {
  const { FoundationNetwork, state, ctx } = provider();
  const n = new FoundationNetwork(ctx);
  const task = n.request(request);
  task.catch(() => {});
  const client = state.clients[0];
  assert.equal(client.options.maxRedirects, 0);
  assert.equal(client.options.usingCache, false);
  assert.equal(client.options.maxLimit, 1024);
  await assert.rejects(
    n.cancel({
      requestId: request.requestId,
      moduleId: "other",
      sessionId: "s",
    }),
    { code: "E_OWNER" },
  );
  assert.equal(await n.cancelScope({ moduleId: "m", sessionId: "s" }), 1);
  await assert.rejects(task, { code: "E_CANCELLED" });
  assert.equal(client.destroyed, 1);
  client.resolve({
    result: new TextEncoder().encode("late").buffer,
    responseCode: 200,
    header: {},
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(client.destroyed, 1);
  await assert.rejects(n.request(request), { code: "E_DUPLICATE" });
  assert.equal(
    await n.cancel({
      requestId: request.requestId,
      moduleId: "m",
      sessionId: "s",
    }),
    false,
  );
  const success = n.request({ ...request, requestId: "success" });
  state.clients[1].resolve({
    result: new TextEncoder().encode("ok").buffer,
    responseCode: 200,
    header: { X: "value" },
  });
  assert.deepEqual(await success, {
    requestId: "success",
    status: 200,
    headers: { x: "value" },
    bodyText: "ok",
  });
  assert.equal(state.clients[1].destroyed, 1);
  const disposed = n.request({ ...request, requestId: "disposed" });
  disposed.catch(() => {});
  n.__onDestroy__();
  await assert.rejects(disposed, { code: "E_DISPOSED" });
  assert.equal(state.clients[2].destroyed, 1);
  await assert.rejects(n.request({ ...request, requestId: "after" }), {
    code: "E_DISPOSED",
  });
});
test("request-only host fails transfer files explicitly without a permissive fallback", async () => {
  const { FoundationNetwork, state, ctx } = provider();
  const n = new FoundationNetwork(ctx);
  await assert.rejects(n.upload(upload), { code: "E_FILE" });
  await assert.rejects(n.download(download), { code: "E_FILE" });
  assert.equal(state.clients.length, 0);
  assert.equal(state.curl, 0);
});

// Actual Session ETS/store + actual HTTP ETS; OHOS transport, HUKS and locks are
// explicit Node ports. These tests do not claim Harmony networking/device proof.
async function fencedProvider(t) {
  const h = require("../../../../tooling/session-test-ports.cjs").harness(t),
    r = h.realm();
  let current = await r.service.attach(r.owner, {
      protocolVersion: 2,
      bootId: h.state.boot.bootId,
      environment: "production",
    }),
    serial = 0;
  const execute = async (kind, fields = {}) => {
    const reply = await r.service.execute(r.owner, {
      protocolVersion: 2,
      kind,
      operationId: "http-session-" + ++serial,
      fence: current.fence,
      ...fields,
    });
    current = reply.receipt.state;
    return reply;
  };
  const begin = await execute("begin", {
      intent: "switch",
      nextEnvironment: "production",
    }),
    ticket = begin.receipt.ticket;
  await execute("acknowledgeCleanup", {
    ticket,
    completed: ["network", "query", "images", "debug", "storage"],
  });
  await execute("commit", {
    ticket,
    accountId: "account-A",
    credentials: {
      accessToken: "native-only-token",
      expiresAt: Date.now() + 600000,
    },
  });
  const http = provider(),
    access = {
      assertAvailable: () => r.service.assertAvailable(),
      withFence: (...args) => r.service.withFence(...args),
      retireIdentity: (...args) => r.service.retire(...args),
    },
    n = new http.FoundationNetwork(http.ctx, undefined, undefined, access);
  const identity = await r.service.currentIdentity(),
    fence = current.fence;
  const fenced = {
    ...request,
    protocolVersion: 2,
    identity,
    fence,
    authentication: "native-session",
  };
  const waitClient = async (count) => {
    for (let i = 0; i < 100 && http.state.clients.length < count; i++)
      await new Promise((resolve) => setImmediate(resolve));
    assert.equal(http.state.clients.length, count);
  };
  return { ...http, h, r, n, fenced, identity, execute, waitClient };
}
test("actual fenced HTTP capabilities, native token injection and result delivery use the same Session authority", async (t) => {
  const f = await fencedProvider(t);
  assert.deepEqual(await f.n.getCapabilities({ protocolVersion: 2 }), {
    protocolVersion: 2,
    nativeRequestFence: true,
    credentialInjection: "native",
    durableIdentityRetirement: true,
  });
  const pending = f.n.requestFenced(f.fenced);
  await f.waitClient(1);
  assert.equal(
    f.state.clients[0].options.header.Authorization,
    "Bearer native-only-token",
  );
  assert.equal(
    f.h.state.gateDepth,
    0,
    "network wait does not hold Session gate",
  );
  f.state.clients[0].resolve({
    result: new TextEncoder().encode("ok").buffer,
    responseCode: 200,
    header: {},
  });
  assert.equal((await pending).bodyText, "ok");
  assert.equal(f.n.fencedOwners.size, 0);
  f.h.assertIdle();
});
test("actual fenced HTTP refuses wrong fence, JS credential headers and invalid fields before transport", async (t) => {
  const f = await fencedProvider(t);
  await assert.rejects(
    f.n.requestFenced({
      ...f.fenced,
      fence: { ...f.fenced.fence, revision: 0 },
    }),
    { code: "E_STALE_FENCE" },
  );
  for (const name of ["Authorization", "Cookie", "Proxy-Authorization"])
    await assert.rejects(
      f.n.requestFenced({ ...f.fenced, headers: { [name]: "attacker" } }),
      { code: "E_INVALID_REQUEST" },
    );
  await assert.rejects(f.n.requestFenced({ ...f.fenced, unknown: true }), {
    code: "E_INVALID_REQUEST",
  });
  assert.equal(f.state.clients.length, 0);
  assert.equal(f.n.fencedOwners.size, 0);
  f.h.assertIdle();
});
test("actual Session mutation between dispatch and response rejects late HTTP publication", async (t) => {
  const f = await fencedProvider(t),
    pending = f.n.requestFenced(f.fenced);
  const refused = assert.rejects(pending, { code: "E_STALE_FENCE" });
  await f.waitClient(1);
  await f.execute("begin", { intent: "logout", nextEnvironment: "production" });
  f.state.clients[0].resolve({
    result: new TextEncoder().encode("late-secret-response").buffer,
    responseCode: 200,
    header: {},
  });
  await refused;
  assert.equal(f.n.fencedOwners.size, 0);
  assert.equal(f.state.clients[0].destroyed, 1);
  f.h.assertIdle();
});
test("actual durable identity retirement precedes transport cancellation and blocks future dispatch", async (t) => {
  const f = await fencedProvider(t),
    pending = f.n.requestFenced(f.fenced);
  const cancelled = assert.rejects(pending, { code: "E_IDENTITY_RETIRED" });
  await f.waitClient(1);
  const receipt = await f.n.retireIdentity({
    protocolVersion: 2,
    identity: f.identity,
  });
  await cancelled;
  assert.equal(receipt.status, "retired");
  assert.equal(f.state.clients[0].destroyed, 1);
  await assert.rejects(
    f.n.requestFenced({ ...f.fenced, requestId: "after-retire" }),
    { code: "E_IDENTITY_RETIRED" },
  );
  assert.equal(f.state.clients.length, 1);
  f.h.assertIdle();
});
