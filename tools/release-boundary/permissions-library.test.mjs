import assert from "node:assert/strict";
import test from "node:test";
import { PermissionProvider } from "../../packages/foundation-permissions/src/index.ts";

const granted = { permission: "camera", status: "granted", canRequest: false };
const owner = (requestId = "one") => ({
  requestId,
  moduleId: "module",
  sessionId: "realm",
});
const request = (requestId = "one") => ({
  ...owner(requestId),
  protocolVersion: 1,
  permission: "camera",
  scene: "qr-scan",
});
const tick = () => new Promise((resolve) => setImmediate(resolve));

// Real public SDK logic with explicit bridge ports. These tests do not implement
// or prove the native process lock, foreground checks, platform dialogs or Pods.
test("permission cancellation snapshots the owner before deferred native dispatch", async () => {
  const cancellations = [];
  const native = {
    getStatus: async () => granted,
    request: () => new Promise(() => {}),
    cancel: async (input) => {
      cancellations.push({
        requestId: input.requestId,
        moduleId: input.moduleId,
        sessionId: input.sessionId,
      });
      return true;
    },
    openSettings: async () => ({ opened: true }),
  };
  const provider = new PermissionProvider(native);
  const input = request();
  const pending = provider.request(input);
  const rejected = assert.rejects(pending, /E_CANCELLED/);
  await Promise.resolve();
  const cancelled = provider.cancel(input);
  input.requestId = "reused";
  input.moduleId = "other-module";
  input.sessionId = "other-realm";
  assert.equal(await cancelled, true);
  await rejected;
  await tick();
  assert.deepEqual(cancellations, [owner()]);
  provider.dispose();
});

test("late completion from cancelled operation cannot release or settle a newer owner", async () => {
  const complete = new Map();
  const native = {
    getStatus: async () => granted,
    request: (input) =>
      new Promise((resolve) => complete.set(input.requestId, resolve)),
    cancel: async () => true,
    openSettings: async () => ({ opened: true }),
  };
  const provider = new PermissionProvider(native);
  const first = provider.request(request("first"));
  const cancelled = assert.rejects(first, /E_CANCELLED/);
  await Promise.resolve();
  assert.equal(await provider.cancel(owner("first")), true);
  await cancelled;
  const second = provider.request(request("second"));
  await Promise.resolve();
  complete.get("first")(granted);
  await tick();
  assert.throws(() => provider.request(request("third")), /E_BUSY/);
  await assert.rejects(
    provider.cancel({ ...owner("second"), sessionId: "other" }),
    /E_OWNER/,
  );
  complete.get("second")({ ...granted, status: "blocked" });
  assert.equal((await second).status, "blocked");
  provider.dispose();
});

test("synchronous dispose inside native request suppresses immediate success and closes dispatch", async () => {
  let cancellations = 0,
    calls = 0,
    provider;
  const native = {
    getStatus: async () => {
      calls++;
      return granted;
    },
    request: async () => {
      calls++;
      provider.dispose();
      return granted;
    },
    cancel: async () => {
      cancellations++;
      throw Error("native unavailable");
    },
    openSettings: async () => {
      calls++;
      return { opened: true };
    },
  };
  provider = new PermissionProvider(native);
  await assert.rejects(provider.request(request()), /E_DISPOSED/);
  await tick();
  assert.equal(cancellations, 1);
  assert.throws(() => provider.request(request("next")), /E_DISPOSED/);
  await assert.rejects(provider.getStatus(), /E_DISPOSED/);
  await assert.rejects(provider.openSettings(owner("settings")), /E_DISPOSED/);
  assert.equal(calls, 1);
});

test("cancel before queued status/settings work prevents bridge dispatch", async () => {
  let calls = 0;
  const native = {
    getStatus: async () => {
      calls++;
      return granted;
    },
    request: async () => {
      calls++;
      return granted;
    },
    cancel: async () => true,
    openSettings: async () => {
      calls++;
      return { opened: true };
    },
  };
  const provider = new PermissionProvider(native);
  for (const operation of [
    (id) => provider.getStatus(owner(id)),
    (id) => provider.openSettings(owner(id)),
  ]) {
    const id = "queued";
    const pending = operation(id);
    const cancelled = assert.rejects(pending, /E_CANCELLED/);
    assert.equal(await provider.cancel(owner(id)), true);
    await cancelled;
  }
  await tick();
  assert.equal(calls, 0);
  provider.dispose();
});
