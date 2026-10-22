import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  createNetworkClient,
  createFetchTransport,
} from "../foundation-network/src/index.ts";
import { SessionManager } from "../foundation-session/src/index.ts";
import { createSessionAuthProvider } from "../../apps/mobile/src/foundation/sessionAuth.ts";
test("real session adapter merges refresh across parallel HTTP requests", async (t) => {
  let refreshes = 0;
  const server = createServer((request, response) => {
    const authorized = request.headers.authorization === "Bearer renewed";
    response.writeHead(authorized ? 200 : 401, {
      "Content-Type": "application/json",
    });
    response.end(JSON.stringify({ ok: authorized }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const manager = new SessionManager({
    id: "integration",
    store: { write: async () => {}, clear: async () => {} },
    cleanup: async () => {},
    refreshTimeoutMs: 500,
    refresh: async () => {
      refreshes++;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return { accessToken: "renewed" };
    },
  });
  await manager.switchAccount("a", { accessToken: "expired" });
  const client = createNetworkClient({
    transport: createFetchTransport(),
    context: () => ({
      baseUrl: `http://127.0.0.1:${address.port}`,
      environmentId: "test",
      moduleId: "a",
      sessionId: "module-a",
    }),
    auth: createSessionAuthProvider(manager, "test-auth"),
    allowInsecureHttp: true,
  });
  t.after(() => client.dispose());
  const results = await Promise.all([
    client.request<{ ok: boolean }>({ path: "/a" }).promise,
    client.request<{ ok: boolean }>({ path: "/b" }).promise,
  ]);
  assert(results.every((result) => result.data.ok));
  assert.equal(refreshes, 1);
  await manager.logout();
  assert.equal(manager.getAuthorization(), null);
  await assert.rejects(client.request({ path: "/c" }).promise, {
    code: "auth",
  });
});
test("account switch cancels a delayed HTTP response through the real adapter", async (t) => {
  let started!: () => void;
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve;
  });
  const server = createServer((_request, response) => {
    started();
    setTimeout(() => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end("{}");
    }, 30);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const manager = new SessionManager({
    id: "cancel-integration",
    store: { write: async () => {}, clear: async () => {} },
    cleanup: async () => {},
    refreshTimeoutMs: 500,
    refresh: async () => ({ accessToken: "renewed" }),
  });
  await manager.switchAccount("a", { accessToken: "a" });
  const client = createNetworkClient({
    transport: createFetchTransport(),
    context: () => ({
      baseUrl: `http://127.0.0.1:${address.port}`,
      environmentId: "test",
      moduleId: "a",
      sessionId: "module-a",
    }),
    auth: createSessionAuthProvider(manager, "test-auth"),
    allowInsecureHttp: true,
  });
  t.after(() => client.dispose());
  const result = client.request({ path: "/slow" }).promise;
  const rejected = assert.rejects(result, { code: "cancelled" });
  await startedPromise;
  await manager.switchAccount("b", { accessToken: "b" });
  await rejected;
  assert.equal(manager.getAuthorization(), "Bearer b");
});
