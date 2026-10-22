import { test } from "node:test";
import assert from "node:assert/strict";
import { ModuleScope } from "../foundation-core/src/index.ts";
import { FoundationClient } from "./src/index.ts";
test("capability rejection never invokes transport; envelope correlates session", async () => {
  const scope = new ModuleScope({
    moduleId: "example",
    sessionId: "unique-session",
  });
  const client = new FoundationClient(scope, [
    { name: "network", protocolVersions: [1] },
  ]);
  await assert.rejects(
    client.call("camera", {}, async () => assert.fail("unsupported"), {
      timeoutMs: 50,
    }),
    /Unsupported/,
  );
  const ids: string[] = [];
  for (let n = 0; n < 2; n++)
    assert.equal(
      await client.call(
        "network",
        n,
        async (request) => {
          ids.push(request.requestId);
          assert.equal(request.moduleId, "example");
          assert.equal(request.sessionId, "unique-session");
          assert.equal(request.protocolVersion, 1);
          return request.payload;
        },
        { timeoutMs: 50 },
      ),
      n,
    );
  assert.notEqual(ids[0], ids[1]);
});
test("session exit rejects a pending native response", async () => {
  const scope = new ModuleScope({ moduleId: "example", sessionId: "s" });
  const client = new FoundationClient(scope, [
    { name: "network", protocolVersions: [1] },
  ]);
  const result = client.call("network", {}, async () => new Promise(() => {}), {
    timeoutMs: 50,
  });
  scope.dispose();
  await assert.rejects(result, { code: "cancelled" });
});
test("multiple clients sharing a scope allocate distinct request IDs", async () => {
  const scope = new ModuleScope({ moduleId: "example", sessionId: "s" });
  const capabilities = [{ name: "network", protocolVersions: [1] }];
  const first = new FoundationClient(scope, capabilities);
  const second = new FoundationClient(scope, capabilities);
  const ids = await Promise.all(
    [first, second].map((client) =>
      client.call("network", {}, async (request) => request.requestId, {
        timeoutMs: 50,
      }),
    ),
  );
  assert.equal(new Set(ids).size, 2);
});
