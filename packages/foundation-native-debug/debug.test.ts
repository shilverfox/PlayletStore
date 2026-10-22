import test from "node:test";
import assert from "node:assert/strict";
import { ModuleScope } from "../foundation-core/src/index.ts";
import { createNativeDebug, type NativeDebugBinding } from "./src/index.ts";
const scope = () => new ModuleScope({ moduleId: "host", sessionId: "session" });
const binding = (
  extra: Partial<NativeDebugBinding> = {},
): NativeDebugBinding => ({
  getCapabilities: async () => ({
    internalHost: true,
    scan: true,
    reload: true,
    cameraPermission: "granted",
  }),
  scan: async () => "foundation-debug://session?url=secret",
  reload: async () => ({ accepted: true }),
  cancel: async () => true,
  cancelScope: async () => 1,
  ...extra,
});
test("noninternal host cannot invoke camera or reload", async () => {
  let calls = 0;
  const api = createNativeDebug(
    binding({
      getCapabilities: async () => ({
        internalHost: false,
        scan: true,
        reload: true,
        cameraPermission: "granted",
      }),
      scan: async () => {
        calls++;
        return "x";
      },
    }),
    scope(),
  );
  await assert.rejects(api.scan(), { code: "E_NOT_INTERNAL" });
  await assert.rejects(api.reload(), { code: "E_NOT_INTERNAL" });
  assert.equal(calls, 0);
});
test("abort cancels native owner and discards late QR", async () => {
  let resolve!: (v: string) => void;
  let cancelled: any;
  const owner = scope();
  const api = createNativeDebug(
    binding({
      scan: () => new Promise((r) => (resolve = r)),
      cancel: async (r) => {
        cancelled = r;
        return true;
      },
    }),
    owner,
  );
  const result = api.scan();
  await new Promise((r) => setImmediate(r));
  owner.dispose();
  await assert.rejects(result);
  resolve("secret");
  assert.equal(cancelled.sessionId, "session");
});
test("preaborted signal never opens camera", async () => {
  let calls = 0;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    createNativeDebug(
      binding({
        scan: async () => {
          calls++;
          return "x";
        },
      }),
      scope(),
    ).scan({ signal: controller.signal }),
  );
  assert.equal(calls, 0);
});
test("native error data is redacted and malformed QR rejected", async () => {
  await assert.rejects(
    createNativeDebug(
      binding({
        scan: async () => {
          throw { code: "E_SCAN", message: "secret token" };
        },
      }),
      scope(),
    ).scan(),
    (e) => e instanceof Error && e.message === "E_SCAN",
  );
  await assert.rejects(
    createNativeDebug(binding({ scan: async () => "" }), scope()).scan(),
    { code: "E_PROTOCOL" },
  );
});
test("scope disposal is idempotent; accepted reload is not completion", async () => {
  let count = 0;
  const api = createNativeDebug(
    binding({ cancelScope: async () => ++count }),
    scope(),
  );
  assert.deepEqual(await api.reload(), { accepted: true });
  api.dispose();
  api.dispose();
  assert.equal(count, 1);
  await assert.rejects(api.scan(), { code: "E_CANCELLED" });
});
test("multiple adapters generate unique request IDs", async () => {
  const ids: string[] = [];
  const b = binding({
    scan: async (r) => {
      ids.push(r.requestId);
      return "qr";
    },
  });
  const owner = scope();
  await Promise.all([
    createNativeDebug(b, owner).scan(),
    createNativeDebug(b, owner).scan(),
  ]);
  assert.equal(new Set(ids).size, 2);
});
