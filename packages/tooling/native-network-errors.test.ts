import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createNetworkClient,
  NetworkError,
} from "../foundation-network/src/index.ts";
test("native terminal errors are preserved without retrying as connection failures", async () => {
  for (const code of [
    "cancelled",
    "timeout",
    "invalid-request",
    "parse",
  ] as const) {
    let sends = 0;
    const client = createNetworkClient({
      context: () => ({
        baseUrl: "https://example.invalid",
        environmentId: "test",
        moduleId: "a",
        sessionId: "a1",
      }),
      transport: async (request) => {
        sends++;
        throw new NetworkError(code, request.requestId);
      },
    });
    const task = client.request({
      path: "/test",
      retry: { maxRetries: 2, baseDelayMs: 1 },
    });
    await assert.rejects(task.promise, { code, requestId: task.requestId });
    assert.equal(sends, 1);
    client.dispose();
  }
});
