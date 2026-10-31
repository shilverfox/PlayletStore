import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
const { transpileEts } = createRequire(import.meta.url)(
  "../../../apps/harmony/tooling/ets-test-loader.cjs",
);
const text = fs.readFileSync(
  new URL("../harmony/src/main/ets/ImageTokenRegistry.ets", import.meta.url),
  "utf8",
);
function registry() {
  class FoundationImageError extends Error {
    constructor(code) {
      super(code);
    }
  }
  return new Function(
    "util",
    "FoundationImageError",
    transpileEts(text) + ";return ImageTokenRegistry;",
  )({ generateRandomUUID: () => randomUUID() }, FoundationImageError);
}
function record(instance = {}, changes = {}) {
  let released = 0;
  return {
    binding: {
      token: "",
      moduleId: "module",
      sessionId: "session",
      appId: "app",
      environment: "test",
      accountId: "account",
      accountGeneration: 1,
    },
    pixels: {
      release: () => {
        released++;
      },
    },
    instance,
    rnInstanceId: 1,
    identityKey: "identity",
    privacy: "private",
    decodedBytes: 4,
    released: () => released,
    ...changes,
  };
}
test("actual registry never resolves mismatched native owner/account bindings", () => {
  const store = registry(),
    value = record();
  const token = store.create(value);
  assert.equal(store.read({ ...value.binding, token }, 1), value.pixels);
  assert.equal(store.read({ ...value.binding, token }, 2), undefined);
  for (const key of [
    "moduleId",
    "sessionId",
    "appId",
    "environment",
    "accountId",
    "accountGeneration",
  ])
    assert.equal(
      store.read({ ...value.binding, [key]: "wrong" }, 1),
      undefined,
      key,
    );
  assert.equal(
    store.read({ ...value.binding, token: randomUUID() }, 1),
    undefined,
  );
});
test("actual release checks module instance, notifies revocation before freeing pixel map, and is idempotent", () => {
  const store = registry(),
    value = record();
  const token = store.create(value);
  assert.throws(() => store.release(token, "module", "session", {}), /E_OWNER/);
  assert.throws(
    () => store.release(token, "other", "session", value.instance),
    /E_OWNER/,
  );
  let notified = 0;
  const unsubscribe = store.subscribe(() => {
    assert.equal(store.read(value.binding, 1), undefined);
    assert.equal(value.released(), 0);
    notified++;
  });
  assert.equal(store.release(token, "module", "session", value.instance), true);
  assert.equal(value.released(), 1);
  assert.equal(notified, 1);
  assert.equal(
    store.release(token, "module", "session", value.instance),
    false,
  );
  unsubscribe();
});
test("identity retirement clears all matching owners and mounted subscriptions while preserving unrelated identity", () => {
  const store = registry(),
    a = record(),
    b = record({}, { identityKey: "other" });
  store.create(a);
  store.create(b);
  let calls = 0;
  const off = store.subscribe(() => calls++);
  store.revoke((r) => r.identityKey === "identity");
  assert.equal(store.read(a.binding, 1), undefined);
  assert.equal(store.read(b.binding, 1), b.pixels);
  assert.equal(a.released(), 1);
  assert.equal(b.released(), 0);
  assert.equal(calls, 1);
  off();
});
test("actual resident memory budget rejects oversized admission without replacing an existing token", () => {
  const store = registry(),
    a = record({}, { decodedBytes: 33554432 });
  store.create(a);
  assert.throws(() => store.create(record()), /E_BUSY/);
  assert.equal(store.read(a.binding, 1), a.pixels);
  assert.equal(a.released(), 0);
});
