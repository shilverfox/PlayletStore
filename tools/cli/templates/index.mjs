import assert from "node:assert/strict";
import { ModuleScope, initialize } from "@foundation/core";
import { NetworkClient } from "@foundation/network";
import { FoundationClient } from "@foundation/sdk";

const scope = new ModuleScope({
  moduleId: "consumer",
  sessionId: "first-session",
});
try {
  const boot = await initialize([], scope);
  assert.equal(boot.status, "ready");
  const client = new FoundationClient(scope, [
    { name: "echo", protocolVersions: [1] },
  ]);
  assert.equal(
    await client.call("echo", "hello", async (request) => request.payload, {
      timeoutMs: 1000,
    }),
    "hello",
  );
  const network = new NetworkClient({
    context: () => ({
      baseUrl: "https://example.invalid",
      environmentId: "test",
      moduleId: "consumer",
      sessionId: "first-session",
    }),
    transport: async (request) => {
      assert.equal(request.url, "https://example.invalid/health");
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        bodyText: '{"ok":true}',
      };
    },
  });
  try {
    assert.deepEqual(
      (await network.request({ path: "/health" }).promise).data,
      { ok: true },
    );
  } finally {
    network.dispose();
  }
  console.log(
    "Foundation SDK consumer passed: dependency imports, initialization and capability call",
  );
} finally {
  assert.deepEqual(scope.dispose(), []);
}
