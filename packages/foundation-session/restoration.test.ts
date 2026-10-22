import test from "node:test";
import assert from "node:assert/strict";
import {
  SecureSessionCoordinator,
  createSecureSessionStore,
  type SecretRecord,
  type SecretSessionStore,
  type RestorationOptions,
  type SessionCleanupHooks,
} from "./src/restoration.ts";
const credentials = {
  accessToken: "token-a",
  refreshToken: "refresh-a",
  expiresAt: 10000,
};
function fixture() {
  let record: SecretRecord | null = null;
  const events: unknown[] = [];
  const calls: string[] = [];
  const store: SecretSessionStore = {
    coordination: "single-process",
    read: async () => structuredClone(record),
    write: async (value) => {
      record = structuredClone(value);
    },
  };
  const cleanup: SessionCleanupHooks = {
    network: async (c) => {
      calls.push(`network:${c.accountGeneration}`);
    },
    query: async () => {
      calls.push("query");
    },
    images: async () => {
      calls.push("images");
    },
    debug: async () => {
      calls.push("debug");
    },
  };
  const options: RestorationOptions = {
    store,
    environment: "production",
    now: () => 1000,
    timeoutMs: 100,
    cleanup,
    authProvider: {
      validate: async (c) => c.credentials,
      refresh: async () => ({ ...credentials, accessToken: "renewed" }),
    },
  };
  return {
    options,
    store,
    calls,
    events,
    get record() {
      return record;
    },
    set record(value) {
      record = value;
    },
  };
}
test("secure restart validates provider, preserves generation, publishes only public identity", async () => {
  const f = fixture(),
    a = new SecureSessionCoordinator(f.options);
  a.subscribe((v) => f.events.push(v));
  await a.restore();
  await a.switchAccount("account-a", credentials);
  assert.equal(a.getAuthorization(), "Bearer token-a");
  const generation = a.snapshot().generation;
  a.dispose();
  const b = new SecureSessionCoordinator(f.options);
  await b.restore();
  assert.ok(b.snapshot().generation > generation);
  assert.equal(b.getAuthorization(), "Bearer token-a");
  assert.ok(!JSON.stringify(f.events).includes("token-a"));
  assert.ok(!JSON.stringify(f.events).includes("refresh-a"));
  assert.ok(f.calls.includes("images"));
  b.dispose();
});
test("concurrent restore and refresh coalesce; old refresh cannot restore switched account", async () => {
  const f = fixture();
  let finish!: (v: typeof credentials) => void,
    calls = 0;
  f.options.authProvider.refresh = async () => {
    calls++;
    return new Promise((r) => (finish = r));
  };
  const a = new SecureSessionCoordinator(f.options);
  const p = a.restore();
  assert.equal(a.restore(), p);
  await p;
  await a.switchAccount("account-a", credentials);
  const oldScope = a.scope;
  const refresh = a.refresh();
  assert.equal(a.refresh(), refresh);
  const rejected = assert.rejects(refresh);
  await new Promise((r) => setImmediate(r));
  await a.switchAccount("account-b", {
    ...credentials,
    accessToken: "token-b",
  });
  finish(credentials);
  await rejected;
  assert.equal(calls, 1);
  assert.equal(oldScope.signal.aborted, true);
  assert.equal(a.getAuthorization(), "Bearer token-b");
  a.dispose();
});
test("revocation and expiry fail closed and tombstone secret record", async () => {
  for (const mode of ["revoke", "expiry"]) {
    const f = fixture();
    f.record = {
      formatVersion: 1,
      environment: "production",
      generation: 42,
      accountId: "account",
      credentials,
    };
    f.options.authProvider.validate = async () =>
      mode === "revoke" ? null : { ...credentials, expiresAt: 10 };
    const a = new SecureSessionCoordinator(f.options);
    await assert.rejects(a.restore());
    assert.equal(a.getAuthorization(), null);
    assert.equal(a.snapshot().status, "error");
    assert.equal(f.record?.credentials, null);
    a.dispose();
  }
});
test("cleanup failure runs all hooks, blocks new identity and poisons shared store", async () => {
  const f = fixture();
  f.options.cleanup.query = async () => {
    throw Error("secret must not escape");
  };
  const a = new SecureSessionCoordinator(f.options);
  await assert.rejects(a.restore(), /scope-cleanup-failed/);
  assert.ok(f.calls.includes("images"));
  assert.ok(f.calls.includes("debug"));
  assert.equal(a.getAuthorization(), null);
  a.dispose();
  assert.throws(
    () => new SecureSessionCoordinator(f.options),
    /secure-store-unavailable/,
  );
});
test("stubborn secure write times out, late completion cannot authorize or allow a reopened writer", async () => {
  const f = fixture(),
    a = new SecureSessionCoordinator(f.options);
  await a.restore();
  let finish!: () => void;
  f.store.write = () => new Promise((r) => (finish = r));
  f.options.timeoutMs = 5; // Existing controller copied its finite timeout; still bounded.
  await assert.rejects(
    a.switchAccount("account", credentials),
    /secure-store-timeout/,
  );
  a.dispose();
  assert.throws(
    () => new SecureSessionCoordinator(f.options),
    /secure-store-unavailable/,
  );
  finish();
  await new Promise((r) => setTimeout(r, 0));
  assert.throws(
    () => new SecureSessionCoordinator(f.options),
    /secure-store-unavailable/,
  );
});
test("TTL gates authorization immediately and refresh failure cancels scope and clears secret", async () => {
  const f = fixture();
  let now = 1000;
  f.options.now = () => now;
  const a = new SecureSessionCoordinator(f.options);
  await a.restore();
  await a.switchAccount("a", credentials);
  now = 20000;
  assert.equal(a.getAuthorization(), null);
  assert.equal(a.snapshot().status, "error");
  now = 1000;
  await a.switchAccount("a", credentials);
  const scope = a.scope;
  f.options.authProvider.refresh = async () => {
    throw Error("provider secret");
  };
  await assert.rejects(a.refresh());
  assert.equal(scope.signal.aborted, true);
  assert.equal(a.getAuthorization(), null);
  assert.equal(f.record?.credentials, null);
  a.dispose();
});
test("secure adapter identities are shared, malformed data rejected, dispose cancels restore", async () => {
  const base = { read: async () => null, write: async () => {} };
  assert.equal(createSecureSessionStore(base), createSecureSessionStore(base));
  const f = fixture();
  let resolve!: (value: unknown) => void;
  f.store.read = () => new Promise((r) => (resolve = r));
  const a = new SecureSessionCoordinator(f.options);
  const work = a.restore(),
    failed = assert.rejects(work);
  await new Promise((r) => setTimeout(r, 0));
  a.dispose();
  assert.throws(
    () => new SecureSessionCoordinator(f.options),
    /secure-store-unavailable/,
  );
  resolve(null);
  await failed;
  assert.equal(a.snapshot().status, "disposed");
  const b = new SecureSessionCoordinator(f.options);
  b.dispose();
});
test("automatic TTL aborts scope and clears secure record without a caller polling authorization", async () => {
  const f = fixture();
  f.options.now = Date.now;
  const a = new SecureSessionCoordinator(f.options);
  await a.restore();
  await a.switchAccount("account", {
    ...credentials,
    expiresAt: Date.now() + 15,
  });
  const scope = a.scope;
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(scope.signal.aborted, true);
  assert.equal(a.snapshot().status, "error");
  assert.equal(f.record?.credentials, null);
  a.dispose();
});
test("wrong environment or unsupported store fails closed; hook timeout blocks a reopened instance", async () => {
  const f = fixture();
  f.record = {
    formatVersion: 1,
    environment: "staging",
    generation: 3,
    accountId: "a",
    credentials,
  };
  const a = new SecureSessionCoordinator(f.options);
  await assert.rejects(a.restore(), /invalid-secret-record/);
  assert.equal(a.getAuthorization(), null);
  a.dispose();
  const other = fixture();
  other.options.timeoutMs = 5;
  other.options.cleanup.images = () => new Promise(() => {});
  const b = new SecureSessionCoordinator(other.options);
  await assert.rejects(b.restore(), /scope-cleanup-failed/);
  b.dispose();
  assert.throws(
    () => new SecureSessionCoordinator(other.options),
    /secure-store-unavailable/,
  );
});
test("environment transition awaits cleanup and secret tombstone before exposing new anonymous coordinator", async () => {
  const f = fixture(),
    next = fixture(),
    a = new SecureSessionCoordinator(f.options);
  await a.restore();
  await a.switchAccount("account", credentials);
  const oldScope = a.scope;
  const b = await a.changeEnvironment("staging", next.store);
  assert.equal(oldScope.signal.aborted, true);
  assert.equal(a.snapshot().status, "disposed");
  assert.equal(f.record?.credentials, null);
  assert.equal(b.snapshot().environment, "staging");
  assert.equal(b.getAuthorization(), null);
  await b.restore();
  b.dispose();
});
