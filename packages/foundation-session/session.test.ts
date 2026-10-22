import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionManager } from "./src/index.ts";
import type { Credentials, SessionOptions } from "./src/index.ts";
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture(extra: Partial<SessionOptions> = {}) {
  let stored: Credentials | null = null;
  const writes: string[] = [];
  const manager = new SessionManager({
    id: "test",
    store: {
      async write(account, credentials) {
        stored = credentials;
        writes.push(account + ":" + credentials.accessToken);
      },
      async clear() {
        stored = null;
      },
    },
    cleanup: async () => {},
    refresh: async () => ({ accessToken: "fresh" }),
    refreshTimeoutMs: 100,
    ...extra,
  });
  return { manager, writes, stored: () => stored };
}
test("account switch immediately increments generation, cancels scopes and persists only final account", async () => {
  const { manager, stored } = fixture();
  await manager.switchAccount("a", { accessToken: "a" });
  const old = manager.snapshot();
  let released = false;
  manager.scope.add(() => {
    released = true;
  });
  const switching = manager.switchAccount("b", { accessToken: "b" });
  assert.equal(manager.isCurrent(old.generation), false);
  assert.equal(manager.getAuthorization(), null);
  assert.equal(released, true);
  await switching;
  assert.equal(manager.getAuthorization(), "Bearer b");
  assert.equal(stored()?.accessToken, "b");
  await manager.logout();
  assert.equal(stored(), null);
  assert.equal(manager.snapshot().status, "anonymous");
});
test("concurrent refresh failure invalidates authorization and requires explicit recovery", async () => {
  const pending = deferred<Credentials>();
  let calls = 0;
  const { manager } = fixture({
    refresh: () => {
      calls++;
      return calls === 1
        ? pending.promise
        : Promise.resolve({ accessToken: "new" });
    },
  });
  await manager.switchAccount("a", { accessToken: "a" });
  const a = manager.refresh();
  const b = manager.refresh();
  assert.equal(a, b);
  pending.reject(Error("offline"));
  await assert.rejects(a, /offline/);
  await assert.rejects(b, /offline/);
  assert.equal(calls, 1);
  assert.equal(manager.getAuthorization(), null);
  assert.equal(manager.snapshot().status, "error");
  await assert.rejects(manager.refresh(), /No active session/);
  await manager.switchAccount("a", { accessToken: "recovered" });
  await manager.refresh();
  assert.equal(manager.getAuthorization(), "Bearer new");
});
test("switch prevents old refresh from writing even when provider ignores abort", async () => {
  const pending = deferred<Credentials>();
  const { manager, writes } = fixture({ refresh: () => pending.promise });
  await manager.switchAccount("a", { accessToken: "a" });
  const refresh = manager.refresh();
  await Promise.resolve();
  const rejection = assert.rejects(refresh, { code: "cancelled" });
  await manager.switchAccount("b", { accessToken: "b" });
  pending.resolve({ accessToken: "stale" });
  await rejection;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(writes, ["a:a", "b:b"]);
  assert.equal(manager.getAuthorization(), "Bearer b");
});
test("cleanup failure still clears credentials and prevents activation", async () => {
  let cleared = 0;
  const { manager } = fixture({
    cleanup: async () => {
      throw Error("cache failed");
    },
    store: {
      async clear() {
        cleared++;
      },
      async write() {
        assert.fail("must not activate");
      },
    },
  });
  await assert.rejects(
    manager.switchAccount("a", { accessToken: "a" }),
    /cleanup/,
  );
  assert.equal(cleared, 1);
  assert.equal(manager.snapshot().status, "error");
  assert.equal(manager.getAuthorization(), null);
});
test("refresh timeout rejects and ignores late provider result", async () => {
  const pending = deferred<Credentials>();
  const { manager, writes } = fixture({
    refresh: () => pending.promise,
    refreshTimeoutMs: 5,
  });
  await manager.switchAccount("a", { accessToken: "a" });
  await assert.rejects(manager.refresh(), { code: "timeout" });
  pending.resolve({ accessToken: "late" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(writes, ["a:a"]);
});
test("an in-flight credential write cannot overwrite a later account transition", async () => {
  const writing = deferred<void>();
  const release = deferred<void>();
  let stored: Credentials | null = null;
  const { manager } = fixture({
    store: {
      async clear() {
        stored = null;
      },
      async write(account, credentials) {
        if (credentials.accessToken === "refresh-a") {
          writing.resolve();
          await release.promise;
        }
        stored = credentials;
      },
    },
    refresh: async () => ({ accessToken: "refresh-a" }),
  });
  await manager.switchAccount("a", { accessToken: "a" });
  const refresh = manager.refresh();
  await writing.promise;
  const rejected = assert.rejects(refresh, { code: "cancelled" });
  const switchToB = manager.switchAccount("b", { accessToken: "b" });
  release.resolve();
  await switchToB;
  await rejected;
  assert.equal((stored as Credentials | null)?.accessToken, "b");
  assert.equal(manager.getAuthorization(), "Bearer b");
});
test("refresh failure cancels other old requests and clears stored credentials", async () => {
  const pending = deferred<Credentials>();
  const { manager, stored } = fixture({ refresh: () => pending.promise });
  await manager.switchAccount("a", { accessToken: "a" });
  const generation = manager.snapshot().generation;
  const request = manager.scope.run(() => new Promise(() => {}));
  const cancelled = assert.rejects(request, { code: "cancelled" });
  const refresh = manager.refresh();
  pending.reject(Error("refresh failed"));
  await assert.rejects(refresh, /refresh failed/);
  await cancelled;
  assert.equal(manager.getAuthorization(), null);
  assert.equal(manager.isCurrent(generation), false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(stored(), null);
});
test("late refresh failure never invalidates or clears the new account", async () => {
  const pending = deferred<Credentials>();
  const { manager, stored } = fixture({ refresh: () => pending.promise });
  await manager.switchAccount("a", { accessToken: "a" });
  const refresh = manager.refresh();
  await Promise.resolve();
  const cancelled = assert.rejects(refresh, { code: "cancelled" });
  await manager.switchAccount("b", { accessToken: "b" });
  pending.reject(Error("late"));
  await cancelled;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(manager.getAuthorization(), "Bearer b");
  assert.equal(stored()?.accessToken, "b");
  assert.equal(manager.isCurrent(manager.snapshot().generation), true);
});
test("account IDs reject surrounding whitespace consistently", async () => {
  const { manager } = fixture();
  await assert.rejects(
    manager.switchAccount(" a ", { accessToken: "a" }),
    /Invalid account/,
  );
  assert.equal(manager.snapshot().generation, 0);
});
