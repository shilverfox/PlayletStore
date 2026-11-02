import test from "node:test";
import assert from "node:assert/strict";
import { createNativeDiagnosticsTransport } from "./src/native-diagnostics.ts";
import type { Batch } from "./src/index.ts";

const original = () => ({
  context: {
    appId: "app",
    hostVersion: "old-host",
    runtimeId: "old-runtime",
    releaseId: "old-release",
    buildId: "old-build",
  },
  diagnostic: {
    kind: "native-crash",
    platform: "android",
    moduleId: "host",
    buildId: "old-build",
    reportId: "native-uuid-1",
    source: "android-exit-info",
    capturedAt: 1234567890123,
    frames: [
      {
        assetId: "libexample.so",
        arch: "arm64",
        nativeBuildId: "00112233445566778899aabbccddeeff11223344",
        relativeAddress: "ffffffffffffffff",
      },
    ],
  },
});
function fixture() {
  let reports: unknown[] = [original()];
  let acknowledgements = 0;
  const batches: Batch[] = [];
  const binding = {
    getStatus: async () =>
      JSON.stringify({
        protocolVersion: 1,
        platform: "android",
        enabled: true,
        sources: [{ source: "android-exit-info", available: true }],
      }),
    readPending: async () => JSON.stringify({ protocolVersion: 1, reports }),
    acknowledge: async () => {
      acknowledgements++;
      reports = [];
      return JSON.stringify({ protocolVersion: 1, acknowledged: true });
    },
    clear: async () => {
      const cleared = reports.length;
      reports = [];
      return JSON.stringify({ protocolVersion: 1, cleared });
    },
  };
  const sink = {
    send: async (batch: Batch, _signal: AbortSignal) => {
      batches.push(batch);
      return { ack: batch.id };
    },
  };
  return {
    binding,
    sink,
    batches,
    setReports: (v: unknown[]) => {
      reports = v;
    },
    acknowledgements: () => acknowledgements,
  };
}
test("native delivery preserves original binary context and full 64-bit addresses", async () => {
  const f = fixture(),
    client = createNativeDiagnosticsTransport({ enabled: true, ...f });
  assert.deepEqual(await client.drain(), { sent: 1, acknowledged: 1 });
  assert.equal(f.batches[0]!.entries[0]!.buildId, "old-build");
  assert.equal(f.batches[0]!.entries[0]!.time, 1234567890123);
  assert.deepEqual(f.batches[0]!.entries[0]!.diagnostic, original().diagnostic);
  assert.deepEqual(await client.drain(), { sent: 0, acknowledged: 0 });
});
test("a lost HTTP response retains native outbox and retries byte-identical batch", async () => {
  const f = fixture();
  let first = true;
  const send = f.sink.send;
  f.sink.send = async (...args) => {
    const result = await send(...args);
    if (first) {
      first = false;
      throw Error("lost-response");
    }
    return result;
  };
  const client = createNativeDiagnosticsTransport({ enabled: true, ...f });
  await assert.rejects(client.drain(), /lost-response/);
  assert.equal(f.acknowledgements(), 0);
  await client.drain();
  assert.equal(JSON.stringify(f.batches[0]), JSON.stringify(f.batches[1]));
});
test("bad ack and malformed batches never delete native reports", async () => {
  const f = fixture();
  f.sink.send = async () => ({ ack: "wrong" });
  const client = createNativeDiagnosticsTransport({ enabled: true, ...f });
  await assert.rejects(client.drain(), /invalid-ack/);
  for (const report of [
    { ...original(), context: { ...original().context, buildId: "new-build" } },
    {
      ...original(),
      diagnostic: { ...original().diagnostic, message: "secret" },
    },
  ]) {
    f.setReports([report]);
    await assert.rejects(client.drain());
  }
  f.setReports([original(), original()]);
  await assert.rejects(client.drain(), /invalid-native-diagnostics/);
  assert.equal(f.acknowledgements(), 0);
});
test("disabled capture never drains, but explicit user clear remains available", async () => {
  const f = fixture(),
    client = createNativeDiagnosticsTransport(f);
  await assert.rejects(client.drain(), /disabled/);
  assert.equal(await client.clear(), 1);
  assert.equal(f.acknowledgements(), 0);
  assert.equal(f.batches.length, 0);
  assert.equal(
    ((await client.getStatus()) as { enabled: boolean }).enabled,
    true,
  );
});
test("concurrent drains share one flight; dispose prevents ACK after ignored abort", async () => {
  const f = fixture();
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.sink.send = async (batch) => {
    await barrier;
    return { ack: batch.id };
  };
  const client = createNativeDiagnosticsTransport({ enabled: true, ...f });
  const first = client.drain();
  assert.equal(first, client.drain());
  await new Promise((resolve) => setImmediate(resolve));
  client.dispose();
  release();
  await assert.rejects(first, /disposed/);
  assert.equal(f.acknowledgements(), 0);
});
test("clear blocks new drain until native clear settles and never ACKs in-flight report", async () => {
  const f = fixture();
  let releaseSend!: () => void, releaseClear!: () => void;
  const sendWait = new Promise<void>((resolve) => {
    releaseSend = resolve;
  });
  const clearWait = new Promise<void>((resolve) => {
    releaseClear = resolve;
  });
  const clear = f.binding.clear;
  f.binding.clear = async () => {
    await clearWait;
    return clear();
  };
  f.sink.send = async (batch) => {
    await sendWait;
    return { ack: batch.id };
  };
  const client = createNativeDiagnosticsTransport({ enabled: true, ...f });
  const flight = client.drain();
  await new Promise((resolve) => setImmediate(resolve));
  const clearing = client.clear();
  assert.equal(clearing, client.clear());
  await assert.rejects(client.drain(), /account-clearing/);
  releaseSend();
  await assert.rejects(flight, /disposed/);
  await assert.rejects(client.drain(), /account-clearing/);
  releaseClear();
  assert.equal(await clearing, 1);
  assert.equal(f.acknowledgements(), 0);
  assert.deepEqual(await client.drain(), { sent: 0, acknowledged: 0 });
});

test("timeout retains outbox and forbids overlap with an uncooperative producer", async () => {
  const f = fixture();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.sink.send = async (batch) => {
    await wait;
    return { ack: batch.id };
  };
  const client = createNativeDiagnosticsTransport({
    enabled: true,
    operationTimeoutMs: 5,
    ...f,
  });
  await assert.rejects(client.drain(), /upload-timeout/);
  await assert.rejects(client.drain(), /upload-in-flight/);
  assert.equal(f.acknowledgements(), 0);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.acknowledgements(), 0);
  assert.deepEqual(await client.drain(), { sent: 1, acknowledged: 1 });
});

test("explicit clear settles while a timed-out producer ignores abort and its late ACK is rejected", async () => {
  const f = fixture();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.sink.send = async (batch) => {
    await wait;
    return { ack: batch.id };
  };
  const client = createNativeDiagnosticsTransport({
    enabled: true,
    operationTimeoutMs: 5,
    ...f,
  });
  const drain = client.drain();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await client.clear(), 1);
  await assert.rejects(drain, /disposed/);
  assert.equal(f.acknowledgements(), 0);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.acknowledgements(), 0);
});
