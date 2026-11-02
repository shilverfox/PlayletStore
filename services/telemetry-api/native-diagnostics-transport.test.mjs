import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTelemetryService, hash } from "./service.mjs";
import { createNativeDiagnosticsTransport } from "../../packages/foundation-observability/src/native-diagnostics.ts";

test("real native transport recovers lost HTTP ACK across service restart without duplicate persistence", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "native-transport-"));
  const databasePath = path.join(directory, "telemetry.sqlite");
  const token = "isolated-test-ingest-credential";
  let service;
  let origin;
  async function start() {
    service = createTelemetryService({
      databasePath,
      credentials: [
        {
          id: "test",
          tokenHash: hash(token),
          grants: [
            {
              appId: "app",
              environment: "test",
              runtimeId: "old-runtime",
              permissions: ["ingest"],
            },
          ],
        },
      ],
    });
    await new Promise((resolve) =>
      service.server.listen(0, "127.0.0.1", resolve),
    );
    origin = `http://127.0.0.1:${service.server.address().port}`;
  }
  const report = {
    context: {
      appId: "app",
      hostVersion: "old-host",
      runtimeId: "old-runtime",
      releaseId: "old-release",
      buildId: "old-build",
    },
    diagnostic: {
      kind: "native-crash",
      platform: "ios",
      source: "ios-metrickit",
      moduleId: "host",
      buildId: "old-build",
      reportId: "os-report-uuid-1",
      capturedAt: 1234567890123,
      frames: [
        {
          assetId: "App",
          arch: "arm64",
          nativeBuildId: "00112233445566778899aabbccddeeff",
          relativeAddress: "ffffffffffffffff",
        },
      ],
    },
  };
  let pending = true;
  let lost = false;
  const payloads = [];
  const client = createNativeDiagnosticsTransport({
    enabled: true,
    binding: {
      getStatus: async () => "{}",
      readPending: async () =>
        JSON.stringify({
          protocolVersion: 1,
          reports: pending ? [report] : [],
        }),
      acknowledge: async () => {
        pending = false;
        return JSON.stringify({ protocolVersion: 1, acknowledged: true });
      },
      clear: async () => JSON.stringify({ protocolVersion: 1, cleared: 0 }),
    },
    sink: {
      send: async (batch, signal) => {
        payloads.push(JSON.stringify(batch));
        const response = await fetch(origin + "/v1/batches", {
          method: "POST",
          signal,
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
            "x-foundation-app": "app",
            "x-foundation-environment": "test",
            "x-foundation-runtime": "old-runtime",
          },
          body: JSON.stringify(batch),
        });
        assert.equal(response.status, 200);
        const ack = await response.json();
        if (!lost) {
          lost = true;
          throw Error("lost-http-response");
        }
        return ack;
      },
    },
  });
  try {
    await start();
    await assert.rejects(client.drain(), /lost-http-response/);
    assert.equal(pending, true);
    await service.close();
    service = undefined;
    await start();
    assert.deepEqual(await client.drain(), { sent: 1, acknowledged: 1 });
    assert.equal(pending, false);
    assert.equal(payloads[0], payloads[1]);
    await service.close();
    service = undefined;
    const db = new DatabaseSync(databasePath);
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM batches").get().n, 1);
      const row = db.prepare("SELECT payload FROM batches").get();
      assert.equal(JSON.parse(row.payload).entries[0].buildId, "old-build");
      assert.equal(
        JSON.parse(row.payload).entries[0].diagnostic.frames[0].relativeAddress,
        "ffffffffffffffff",
      );
    } finally {
      db.close();
    }
  } finally {
    client.dispose();
    if (service) await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
