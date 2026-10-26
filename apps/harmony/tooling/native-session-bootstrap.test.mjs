// Current host composition + public SDK coordinator/storage/network + actual
// Session ETS. Files/image/debug/HTTP RN boundaries are explicit ports; no OS claim.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url),
  { harness, load } = require("./session-test-ports.cjs");
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
let source = fs.readFileSync(
  new URL("../NativeSessionHost.js", import.meta.url),
  "utf8",
);
source = source.replace(/from "([^"]+)"/g, (_, specifier) => {
  const file =
    specifier === "@tanstack/react-query"
      ? path.join(
          root,
          "apps/harmony/node_modules/@tanstack/react-query/build/modern/index.js",
        )
      : require.resolve(specifier);
  return "from " + JSON.stringify(pathToFileURL(file).href);
});
const { createHarmonyNativeSession } = await import(
  "data:text/javascript;base64," + Buffer.from(source).toString("base64")
);
async function fixture(t, fail = {}) {
  const h = harness(t),
    r = h.realm();
  const { FoundationSession } = load(
    "FoundationSession.ets",
    ["FoundationSession"],
    {
      ...h.ports,
      SessionService: r.SessionService,
      NativeSessionOwner: r.NativeSessionOwner,
      UITurboModule: class {},
    },
  );
  const records = new Map(),
    locks = new Map(),
    events = [];
  let serial = 0;
  const imageRecords = new Set();
  const key = (i) =>
    JSON.stringify([
      i.installation,
      i.appId,
      i.environment,
      i.accountId,
      i.generation,
    ]);
  const files = {
    async acquireModuleLock(name) {
      assert(![...locks.values()].includes(name));
      const token = "lock-" + ++serial;
      locks.set(token, name);
      return token;
    },
    async releaseModuleLock(token) {
      assert(locks.delete(token));
    },
    async readText(name) {
      return records.get(name) ?? null;
    },
    async writeTextAtomic(name, value) {
      if (fail.storage && name.includes("account"))
        throw Error("storage-port-failed");
      records.set(name, value);
    },
    async listChildren(prefix) {
      const found = new Map();
      for (const name of records.keys())
        if (name.startsWith(prefix + "/")) {
          const suffix = name.slice(prefix.length + 1),
            child = suffix.split("/")[0];
          found.set(child, { name: child, isDirectory: suffix.includes("/") });
        }
      return [...found.values()];
    },
  };
  const images = {
    capabilities: { durableIdentityCleanup: 2 },
    async prepareIdentity(input) {
      events.push("images-prepare");
      imageRecords.add(key(input.identity));
      return { ...input, status: "prepared" };
    },
    async selectIdentity(input) {
      assert(imageRecords.has(key(input.identity)));
      return { ...input, status: "prepared" };
    },
    async cleanupIdentity(input) {
      events.push("images-cleanup");
      if (fail.images) throw Error("image-port-failed");
      assert(imageRecords.has(key(input.identity)));
      imageRecords.delete(key(input.identity));
      return { ...input, status: "completed" };
    },
  };
  const debug = {
    async getIdentityCapabilities() {
      return {
        protocolVersion: 2,
        durableIdentityCleanup: true,
        legacyInventory: true,
        sessionFence: true,
      };
    },
    async prepareIdentity(input) {
      events.push("debug-prepare");
      return {
        protocolVersion: 2,
        identity: input.identity,
        status: "prepared",
      };
    },
    async beginIdentityCleanup(input) {
      events.push("debug-begin");
      if (fail.debug) throw Error("debug-port-failed");
      return { ...input, status: "pending" };
    },
    async completeIdentityCleanup(input) {
      events.push("debug-complete");
      return {
        ...input,
        status: fail.restart ? "restart-required" : "completed",
      };
    },
  };
  const native = {
    FoundationSession: new FoundationSession(),
    FoundationFiles: files,
    FoundationImage: images,
    FoundationDebug: debug,
    FoundationSecurity: {
      sha256: async (value) =>
        (await import("node:crypto"))
          .createHash("sha256")
          .update(value)
          .digest("hex"),
    },
    FoundationNetwork: {
      async getCapabilities() {
        return {
          protocolVersion: 2,
          nativeRequestFence: true,
          credentialInjection: "native",
          durableIdentityRetirement: true,
        };
      },
      async requestFenced() {
        throw Error("transport not used by this composition test");
      },
      async retireIdentity(input) {
        events.push("network-retire");
        if (fail.network) throw Error("network-port-failed");
        await r.service.retire(input.identity, async () => {});
        return { ...input, status: "retired" };
      },
      async cancel() {
        return false;
      },
      async cancelScope() {
        return 0;
      },
    },
  };
  const options = {
    configuration: {
      appId: h.context.abilityInfo.bundleName,
      environment: "production",
      baseUrl: "https://api.example.test/",
      authProvider: {
        validate: async (input) => input.credentials,
        refresh: async () => null,
      },
    },
    bootId: h.state.boot.bootId,
    getNative: (name) => native[name],
  };
  return {
    ...h,
    r,
    native,
    options,
    records,
    locks,
    events,
    async create() {
      return createHarmonyNativeSession(options);
    },
  };
}
test("actual five-domain host restores, prepares durable scopes, clears real QueryClient and retires old resources", async (t) => {
  const f = await fixture(t),
    host = await f.create();
  t.after(() => host.dispose());
  assert.equal(host.snapshot().status, "ready");
  assert.equal(host.snapshot().session.phase, "anonymous");
  await host.switchAccount("account-A", {
    accessToken: "fixture-access",
    expiresAt: Date.now() + 600000,
  });
  const old = host.resources();
  old.query.setQueryData(["private"], { secret: "fixture" });
  assert.deepEqual(old.query.getQueryData(["private"]), { secret: "fixture" });
  const before = f.events.length;
  await host.logout();
  assert.equal(host.snapshot().session.phase, "anonymous");
  assert.equal(old.signal.aborted, true);
  assert.equal(old.query.getQueryData(["private"]), undefined);
  assert.throws(old.captureFence, /stale|cancelled/);
  assert.deepEqual(f.events.slice(before), [
    "network-retire",
    "images-cleanup",
    "debug-begin",
    "debug-complete",
    "debug-prepare",
  ]);
  assert.notEqual(host.resources().query, old.query);
  assert.equal(f.locks.size, 0);
  await host.dispose();
  f.assertIdle();
});
for (const domain of ["network", "images", "debug"])
  test(`actual host ${domain} cleanup rejection keeps native credentials tombstoned and refuses readiness`, async (t) => {
    const fail = {},
      f = await fixture(t, fail),
      host = await f.create();
    t.after(() => host.dispose());
    await host.switchAccount("account-A", {
      accessToken: "fixture-access",
      expiresAt: Date.now() + 600000,
    });
    fail[domain] = true;
    await assert.rejects(host.logout());
    assert.equal(host.snapshot().status, "blocked");
    assert.equal(host.snapshot().session.phase, "blocked");
    assert.equal(host.snapshot().session.cleanupPending, true);
    assert.throws(() => host.resources(), /admission-closed/);
    assert.equal(f.locks.size, 0);
    await host.dispose();
    f.assertIdle();
  });
test("actual host honors native restart-required cleanup and cannot publish another ready realm", async (t) => {
  const fail = {},
    f = await fixture(t, fail),
    host = await f.create();
  t.after(() => host.dispose());
  fail.restart = true;
  await assert.rejects(
    host.restore(),
    (error) => error.code === "restart-required",
  );
  assert.equal(host.snapshot().status, "blocked");
  assert.equal(host.snapshot().error, "restart-required");
  await host.dispose();
  f.assertIdle();
});
test("actual host rejects missing authentication configuration before any Session attach or fake cleanup", async (t) => {
  const f = await fixture(t);
  await assert.rejects(
    createHarmonyNativeSession({ ...f.options, configuration: undefined }),
    /trusted-configuration-required/,
  );
  assert.equal(fs.existsSync(path.join(f.root, "session.enc")), false);
  assert.equal(f.events.length, 0);
});
