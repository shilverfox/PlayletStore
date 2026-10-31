import test from "node:test";
import assert from "node:assert/strict";
import { createHostSessionV3 } from "./src/host-v3.ts";
import { fixture } from "./tests/native-v3-fixture.ts";
import type { HostSessionOptionsV3 } from "./src/host-v3.ts";
import type { NetworkRuntimeV3 } from "@foundation/native-network/v3";

class Query {
  queries = new Map<string, unknown>();
  mutations = new Map<string, unknown>();
  wait: Promise<void> = Promise.resolve();
  cancelled = false;
  async cancelQueries() {
    this.cancelled = true;
    await this.wait;
  }
  clear() {
    this.queries.clear();
    this.mutations.clear();
  }
  getQueryCache() {
    return { getAll: () => [...this.queries.values()] };
  }
  getMutationCache() {
    return { getAll: () => [...this.mutations.values()] };
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function hostFixture(
  authenticated = false,
  initial?: Parameters<typeof fixture>[1],
) {
  const f = fixture(authenticated, initial);
  const queries: Query[] = [];
  let disposed = 0;
  let acknowledgement = 0;
  let delayed: Promise<NetworkRuntimeV3> | undefined;
  const original = f.native.acknowledgeCleanupV3;
  f.native.acknowledgeCleanupV3 = async (input) => {
    assert(
      queries.every((q) => q.queries.size === 0 && q.mutations.size === 0),
      "native ACK must follow actual owned cache clearing",
    );
    acknowledgement++;
    return original(input);
  };
  const runtime = (): NetworkRuntimeV3 => ({
    client: { dispose() {} } as NetworkRuntimeV3["client"],
    downloader: {
      download: async () => "net3:fixture",
      downloadWithResult: async () => {
        throw Error("not used");
      },
    },
    uploader: {
      upload: async () => {
        throw Error("not used");
      },
      pickFile: async () => {
        throw Error("not used");
      },
    },
    releaseTransfer: async () => {},
    dispose: async () => {
      disposed++;
    },
  });
  const { lifecycleV3, ...base } = f.options;
  const options: HostSessionOptionsV3<Query> = {
    ...base,
    appId: "app",
    domains: f.domains,
    digest: async () => "a".repeat(64),
    createQuery: () => {
      const value = new Query();
      queries.push(value);
      return value;
    },
    settleDebug: async () => {
      f.trace.push("local-debug-settled");
      f.settleOwnedQuery();
    },
    storage: {
      openStorageLeaseV3: async () => {
        throw Error("not used");
      },
      readStorageV3: async () => {
        throw Error("not used");
      },
      writeStorageAtomicV3: async () => {
        throw Error("not used");
      },
      inspectStorageWriteV3: async () => {
        throw Error("not used");
      },
    },
    network: {
      lifecycle: f.domains.network,
      capabilities: {
        nativeRequestFence: 1,
        durableIdentityRetirement: 1,
        controlledTransfers: 1,
      },
      create: async () => delayed ?? runtime(),
    },
  };
  return {
    f,
    options,
    queries,
    runtime,
    disposed: () => disposed,
    acknowledgements: () => acknowledgement,
    delayFactory(value: Promise<NetworkRuntimeV3>) {
      delayed = value;
    },
  };
}

test("V3 Host waits actual Query/Debug settlement, disposes owned network and fences old resources", async (t) => {
  const f = hostFixture();
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  assert.equal(f.f.attaches(), 1);
  const old = host.resources();
  old.query.queries.set("private", { account: "old" });
  old.query.mutations.set("pending", "old mutation");
  const wait = deferred<void>();
  old.query.wait = wait.promise;
  const acknowledgements = f.acknowledgements();
  const logout = host.logout();
  for (let i = 0; i < 30 && !old.query.cancelled; i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(old.query.cancelled, true);
  assert.equal(old.signal.aborted, true);
  assert.equal(f.acknowledgements(), acknowledgements);
  assert.throws(old.captureCurrent, /admission-closed/);
  wait.resolve();
  await logout;
  assert.notEqual(host.resources().query, old.query);
  assert.equal(f.acknowledgements(), acknowledgements + 1);
  assert.equal(old.query.queries.size + old.query.mutations.size, 0);
  assert(f.disposed() > 0);
});

test("V3 Host leaves a login surface after known missing restore credentials", async (t) => {
  const f = hostFixture(true);
  f.f.modes.noRestoreCandidate = true;
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  assert.equal(host.snapshot().status, "blocked");
  assert.throws(() => host.resources(), /admission-closed/);
  await host.switchAccount("new-account", {
    accessToken: "fresh",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(host.snapshot().status, "ready");
  assert.equal(host.resources().identity.accountId, "new-account");
});

test("V3 Host unknown native outcome cannot become a fresh login or logout", async (t) => {
  const f = hostFixture();
  f.f.modes.unknownPrepare = true;
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  assert.equal(host.snapshot().status, "blocked");
  const begins = f.f.trace.filter((x) => x === "begin").length;
  await assert.rejects(host.logout(), /outcome-unknown/);
  assert.equal(f.f.trace.filter((x) => x === "begin").length, begins);
});

test("V3 Host disposes a late network factory without publishing ready", async () => {
  const f = hostFixture();
  f.options.timeoutMs = 30;
  const pending = deferred<NetworkRuntimeV3>();
  f.delayFactory(pending.promise);
  await assert.rejects(createHostSessionV3(f.options), /host-session-timeout/);
  pending.resolve(f.runtime());
  for (let i = 0; i < 10 && !f.disposed(); i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert(f.disposed() > 0);
});

test("V3 Host owns additional control transports and does not reopen a retired Query client", async (t) => {
  const f = hostFixture();
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  const old = host.resources();
  await old.ownNetwork(f.options.network);
  const before = f.disposed();
  await host.logout();
  assert(f.disposed() >= before + 2);
  await assert.rejects(old.ownNetwork(f.options.network), /admission-closed/);
});

test("V3 ready notifications permit immediate fresh Current capture, including revocation", async (t) => {
  const f = hostFixture(true);
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  f.f.modes.rejectRefresh = true;
  await assert.rejects(host.refresh(), /authentication-failed/);
  for (let i = 0; i < 30 && host.snapshot().status !== "ready"; i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(host.snapshot().status, "ready");
  assert.equal(host.resources().identity.accountId, null);
});

test("guest-only mode recovers pending guest cleanup through actual lifecycle hooks", async (t) => {
  for (const phase of ["transitioning", "blocked"] as const) {
    const f = hostFixture(false, { phase, cleanupPending: true });
    Object.assign(f.options.native, { authenticationMode: "anonymous-only" });
    const host = await createHostSessionV3(f.options);
    t.after(() => host.dispose());
    assert.equal(host.snapshot().status, "ready");
    assert.equal(host.resources().identity.accountId, null);
    assert.equal(f.f.trace.includes("begin"), true);
    assert.equal(f.f.trace.includes("native-ack"), true);
    assert.equal(f.f.trace.includes("commit"), true);
    assert(
      f.f.trace.indexOf("native-ack") > f.f.trace.indexOf("complete-storage"),
    );
  }
});

test("guest-only native mode runs an anonymous host and rejects login before begin", async (t) => {
  const f = hostFixture();
  Object.assign(f.options.native, { authenticationMode: "anonymous-only" });
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  const begins = f.f.trace.filter((x) => x === "begin").length;
  await assert.rejects(
    host.switchAccount("account", {
      accessToken: "not-authorized",
      expiresAt: Date.now() + 60000,
    }),
    /unsupported/,
  );
  assert.equal(f.f.trace.filter((x) => x === "begin").length, begins);
  assert.equal(host.snapshot().status, "ready");
  assert.equal(host.resources().identity.accountId, null);
});

test("guest-only native mode preserves an existing authenticated source before restore begin", async () => {
  const f = hostFixture(true);
  Object.assign(f.options.native, { authenticationMode: "anonymous-only" });
  await assert.rejects(
    createHostSessionV3(f.options),
    /native-auth-provider-required/,
  );
  assert.equal(f.f.trace.includes("begin"), false);
  assert.equal(f.f.snapshot().accountId, "old-account");
});

test("Host retirement waits for the actual owned controller drain before native ACK", async (t) => {
  const f = hostFixture();
  const host = await createHostSessionV3(f.options);
  t.after(() => host.dispose());
  const pending = deferred<void>();
  let drains = 0;
  const owned = host.resources().ownDisposable({
    dispose() {
      drains++;
      return pending.promise;
    },
  });
  const acknowledgements = f.acknowledgements();
  const logout = host.logout();
  await new Promise((r) => setImmediate(r));
  assert.equal(drains, 1);
  assert.equal(f.acknowledgements(), acknowledgements);
  pending.resolve();
  await logout;
  assert(f.acknowledgements() > acknowledgements);
  await owned.dispose();
  await owned.dispose();
  assert.equal(drains, 1);
});

test("an owned controller that cannot drain never produces cleanup confirmation", async () => {
  const f = hostFixture();
  const host = await createHostSessionV3(f.options);
  const owned = host.resources().ownDisposable({
    async dispose() {
      throw Error("still-running");
    },
  });
  const acknowledgements = f.acknowledgements();
  await assert.rejects(host.logout());
  assert.equal(host.snapshot().status, "blocked");
  assert.equal(f.acknowledgements(), acknowledgements);
  await assert.rejects(owned.dispose(), /still-running/);
  await assert.rejects(host.dispose(), /dispose-incomplete/);
});
