import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createNativeNetworkTransport,
  type NativeNetworkBinding,
  type NativeNetworkRequest,
} from "./src/index.ts";
import {
  createNetworkClient,
  NetworkError,
} from "../foundation-network/src/index.ts";
const owner = { moduleId: "module-a", sessionId: "session-a" };
const request = {
  requestId: "task-1",
  url: "https://example.invalid/health",
  method: "GET",
  headers: {},
};
const code = (expected: string) => (error: unknown) =>
  error instanceof NetworkError &&
  error.code === expected &&
  error.requestId === request.requestId;
function bindingMock() {
  const requests: NativeNetworkRequest[] = [],
    cancelled: { requestId: string; moduleId: string; sessionId: string }[] =
      [];
  const pending = new Map<
    string,
    {
      resolve: (value: {
        requestId: string;
        status: number;
        headers: Record<string, string>;
        bodyText: string;
      }) => void;
      reject: (error: unknown) => void;
    }
  >();
  const binding: NativeNetworkBinding = {
    request: (payload) => {
      requests.push(payload);
      return new Promise((resolve, reject) => {
        pending.set(payload.requestId, { resolve, reject });
      });
    },
    cancel: async (payload) => {
      cancelled.push(payload);
      const task = pending.get(payload.requestId);
      if (!task) return false;
      task.reject({ code: "E_CANCELLED" });
      pending.delete(payload.requestId);
      return true;
    },
    cancelScope: async (scope) => {
      let count = 0;
      for (const payload of requests)
        if (
          payload.moduleId === scope.moduleId &&
          payload.sessionId === scope.sessionId &&
          pending.has(payload.requestId)
        ) {
          pending.get(payload.requestId)?.reject({ code: "E_CANCELLED" });
          pending.delete(payload.requestId);
          count++;
        }
      return count;
    },
  };
  return { binding, requests, cancelled, pending };
}
test("injected bridge creates unique attempt IDs for the same logical task and preserves payload", async () => {
  const f = bindingMock(),
    transport = createNativeNetworkTransport(f.binding, { owner: () => owner });
  for (let i = 0; i < 2; i++) {
    const work = transport(request, new AbortController().signal),
      payload = f.requests.at(-1);
    assert(payload);
    assert.equal(payload.taskId, "task-1");
    assert.equal(payload.moduleId, "module-a");
    assert.equal(payload.protocolVersion, 1);
    f.pending.get(payload.requestId)?.resolve({
      requestId: payload.requestId,
      status: 200,
      headers: { server: "fixture" },
      bodyText: "{}",
    });
    assert.deepEqual(await work, {
      status: 200,
      headers: { server: "fixture" },
      bodyText: "{}",
    });
  }
  assert.notEqual(f.requests[0]?.requestId, f.requests[1]?.requestId);
  await transport.dispose();
});
test("abort forwards cancellation with exact owner and cannot resolve from late native completion", async () => {
  const f = bindingMock(),
    transport = createNativeNetworkTransport(f.binding, { owner: () => owner }),
    controller = new AbortController();
  const work = transport(request, controller.signal),
    failed = assert.rejects(work, code("cancelled"));
  const payload = f.requests[0];
  assert(payload);
  const original = f.pending.get(payload.requestId);
  controller.abort();
  await failed;
  original?.resolve({
    requestId: payload.requestId,
    status: 200,
    headers: {},
    bodyText: "{}",
  });
  assert.deepEqual(f.cancelled[0], { ...owner, requestId: payload.requestId });
  await transport.dispose();
});
test("pre-aborted signal and disposed adapter never call native request", async () => {
  const f = bindingMock(),
    transport = createNativeNetworkTransport(f.binding, { owner: () => owner }),
    controller = new AbortController();
  controller.abort();
  await assert.rejects(
    transport(request, controller.signal),
    code("cancelled"),
  );
  await transport.dispose();
  await assert.rejects(
    transport(request, new AbortController().signal),
    code("cancelled"),
  );
  assert.equal(f.requests.length, 0);
});
test("disposal ends JS task even when native cancel refuses and never affects another adapter", async () => {
  const f = bindingMock();
  let ownerId = "a";
  f.binding.cancel = async (payload) => {
    f.cancelled.push(payload);
    return false;
  };
  const first = createNativeNetworkTransport(f.binding, {
    owner: () => ({ ...owner, moduleId: ownerId }),
  });
  const second = createNativeNetworkTransport(f.binding, {
    owner: () => ({ ...owner, moduleId: "b" }),
  });
  const firstWork = first(request, new AbortController().signal),
    failed = assert.rejects(firstWork, code("cancelled"));
  ownerId = "changed";
  const secondWork = second(
    { ...request, requestId: "task-2" },
    new AbortController().signal,
  );
  await first.dispose();
  await failed;
  assert.equal(f.cancelled.length, 1);
  assert.equal(f.cancelled[0]?.moduleId, "a");
  const b = f.requests[1];
  assert(b);
  f.pending.get(b.requestId)?.resolve({
    requestId: b.requestId,
    status: 200,
    headers: {},
    bodyText: "{}",
  });
  assert.equal((await secondWork).status, 200);
  await second.dispose();
});
test("scope cancellation isolates other owners and rejects late native results", async () => {
  const f = bindingMock();
  let moduleId = "a";
  const transport = createNativeNetworkTransport(f.binding, {
    owner: () => ({ ...owner, moduleId }),
  });
  const a = transport(request, new AbortController().signal),
    failed = assert.rejects(a, code("cancelled"));
  moduleId = "b";
  const b = transport(
    { ...request, requestId: "task-2" },
    new AbortController().signal,
  );
  assert.equal(await transport.cancelScope({ ...owner, moduleId: "a" }), 1);
  await failed;
  const payload = f.requests[1];
  assert(payload);
  f.pending.get(payload.requestId)?.resolve({
    requestId: payload.requestId,
    status: 200,
    headers: {},
    bodyText: "{}",
  });
  assert.equal((await b).status, 200);
  await transport.dispose();
});
test("native error codes normalize with logical request identity", async () => {
  for (const [nativeCode, expected] of Object.entries({
    E_CANCELLED: "cancelled",
    E_DISPOSED: "cancelled",
    E_TIMEOUT: "timeout",
    E_DECODE: "parse",
    E_RESPONSE_TOO_LARGE: "invalid-request",
    E_DUPLICATE: "invalid-request",
    E_OWNER: "invalid-request",
    E_CONNECTION: "connection",
  })) {
    const f = bindingMock(),
      transport = createNativeNetworkTransport(f.binding, {
        owner: () => owner,
      });
    const work = transport(request, new AbortController().signal),
      failed = assert.rejects(work, code(expected));
    const payload = f.requests[0];
    assert(payload);
    f.pending.get(payload.requestId)?.reject({ code: nativeCode });
    await failed;
    await transport.dispose();
  }
});
test("malformed response IDs, UTF-8 byte overflow and bad headers are rejected", async () => {
  for (const value of [
    { requestId: "wrong", status: 200, headers: {}, bodyText: "{}" },
    { requestId: "correct", status: 200, headers: {}, bodyText: "😀😀" },
    { requestId: "correct", status: 200, headers: { bad: 1 }, bodyText: "{}" },
  ]) {
    const f = bindingMock(),
      transport = createNativeNetworkTransport(f.binding, {
        owner: () => owner,
        maxResponseBytes: 5,
      });
    const work = transport(request, new AbortController().signal),
      failed = assert.rejects(work, code("invalid-request"));
    const payload = f.requests[0];
    assert(payload);
    f.pending.get(payload.requestId)?.resolve({
      ...value,
      requestId:
        value.requestId === "correct" ? payload.requestId : value.requestId,
    } as {
      requestId: string;
      status: number;
      headers: Record<string, string>;
      bodyText: string;
    });
    await failed;
    await transport.dispose();
  }
});
test("binding capability and response limit validation fail explicitly", () => {
  assert.throws(
    () =>
      createNativeNetworkTransport({} as NativeNetworkBinding, {
        owner: () => owner,
      }),
    /not installed/,
  );
  for (const limit of [0, 1.5, 8 * 1024 * 1024 + 1])
    assert.throws(
      () =>
        createNativeNetworkTransport(bindingMock().binding, {
          owner: () => owner,
          maxResponseBytes: limit,
        }),
      /byte limit/,
    );
});
test("synchronous native throw becomes connection error and invalid owner sends nothing", async () => {
  const f = bindingMock();
  f.binding.request = () => {
    throw new Error("bridge failure");
  };
  const transport = createNativeNetworkTransport(f.binding, {
    owner: () => owner,
  });
  await assert.rejects(
    transport(request, new AbortController().signal),
    code("connection"),
  );
  const invalid = createNativeNetworkTransport(f.binding, {
    owner: () => ({ ...owner, moduleId: "" }),
  });
  await assert.rejects(
    invalid(request, new AbortController().signal),
    code("invalid-request"),
  );
  await transport.dispose();
  await invalid.dispose();
});
test("NetworkClient preserves native cancellation instead of retrying as connection", async () => {
  const f = bindingMock(),
    transport = createNativeNetworkTransport(f.binding, { owner: () => owner });
  const client = createNetworkClient({
    transport,
    context: () => ({
      ...owner,
      baseUrl: "https://example.invalid",
      environmentId: "test",
    }),
  });
  const task = client.request({
    path: "/health",
    retry: { maxRetries: 3, baseDelayMs: 0 },
  });
  const failed = assert.rejects(
    task.promise,
    (error: unknown) =>
      error instanceof NetworkError && error.code === "cancelled",
  );
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const payload = f.requests[0];
  assert(payload);
  f.pending.get(payload.requestId)?.reject({ code: "E_CANCELLED" });
  await failed;
  assert.equal(f.requests.length, 1);
  client.dispose();
  await transport.dispose();
});

test("NetworkClient preserves native TLS rejection without retries", async () => {
  const f = bindingMock(),
    transport = createNativeNetworkTransport(f.binding, { owner: () => owner });
  const client = createNetworkClient({
    transport,
    context: () => ({
      ...owner,
      baseUrl: "https://example.invalid",
      environmentId: "test",
    }),
  });
  const task = client.request({
    path: "/health",
    retry: { maxRetries: 3, baseDelayMs: 0 },
  });
  const failed = assert.rejects(
    task.promise,
    (error: unknown) => error instanceof NetworkError && error.code === "tls",
  );
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const payload = f.requests[0];
  assert(payload);
  f.pending.get(payload.requestId)?.reject({ code: "E_TLS" });
  await failed;
  assert.equal(f.requests.length, 1);
  client.dispose();
  await transport.dispose();
});
