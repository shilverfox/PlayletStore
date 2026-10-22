import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import {
  Observability,
  redact,
  type Options,
  type Batch,
} from "./src/index.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";
const context = {
  appId: "app",
  hostVersion: "1",
  runtimeId: "runtime",
  releaseId: "release",
  buildId: "build",
};
let seq = 0;
function setup(overrides: Partial<Options> = {}) {
  let raw: string | null = null;
  const storage = {
    read: async () => raw,
    writeAtomic: async (v: string) => {
      raw = v;
    },
  };
  return {
    storage,
    options: {
      context,
      id: () => `id-${++seq}`,
      storage,
      sink: { send: async (b: Batch) => ({ ack: b.id }) },
      ...overrides,
    } satisfies Options,
  };
}
const event = {
  level: "info" as const,
  event: "network.failed",
  moduleId: "demo",
  requestId: "request",
  data: {
    duration: 2,
    url: "https://u:p@host/private?token=secret",
    headers: { Authorization: "Bearer secret" },
    nested: { accessToken: "secret" },
  },
};
test("structured correlation and recursively redacted payload never persist strings", async () => {
  const s = setup();
  const c = await Observability.create(s.options);
  await c.record(event);
  const raw = await s.storage.read();
  assert.ok(raw);
  assert.ok(!raw.includes("secret"));
  assert.ok(!raw.includes("private"));
  const e = JSON.parse(raw).entries[0];
  assert.equal(e.runtimeId, "runtime");
  assert.equal(e.requestId, "request");
  assert.equal(e.data.duration, 2);
  assert.equal(e.data.url, "[REDACTED]");
  assert.equal(e.data.headers, "[REDACTED]");
});
test("cycles, accessors, deep and excessive data reject without invoking getters", () => {
  const circular: any = {};
  circular.self = circular;
  assert.throws(() => redact(circular), { code: "circular-data" });
  let calls = 0;
  assert.throws(
    () =>
      redact({
        get x() {
          calls++;
          return 1;
        },
      }),
    { code: "accessor-data" },
  );
  assert.equal(calls, 0);
  assert.throws(() => redact({ value: "a".repeat(33000) }), {
    code: "data-limit",
  });
  let deep: any = 1;
  for (let i = 0; i < 10; i++) deep = { deep };
  assert.throws(() => redact(deep), { code: "data-limit" });
  assert.throws(() => redact(new Date()), { code: "invalid-data" });
});
test("critical bypasses sampling; full critical queue explicitly rejects new events", async () => {
  const c = await Observability.create(
    setup({ sampleRate: 0, random: () => 0, maxEvents: 2 }).options,
  );
  assert.equal((await c.record(event)).status, "sampled");
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await c.record({ ...event, level: "critical" })).status,
      "accepted",
    );
  assert.equal(
    (await c.record({ ...event, level: "critical" })).status,
    "capacity",
  );
  assert.equal(c.snapshot().events, 2);
});
test("capacity evicts only noncritical; byte ceiling includes future persistent batch", async () => {
  const c = await Observability.create(
    setup({ maxEvents: 2, maxBytes: 2000, maxEventBytes: 1000 }).options,
  );
  await c.record(event);
  await c.record({ ...event, level: "critical" });
  assert.equal((await c.record(event)).evicted, 1);
  assert.ok(c.snapshot().bytes <= 2000);
  assert.equal(await c.flush(), "acked");
});
test("single in-flight sink and failed ACK preserve stable persisted batch across recovery", async () => {
  let release!: (v: { ack: string }) => void;
  let calls = 0;
  let batchId = "";
  const s = setup({
    sink: {
      send: async (b) => {
        calls++;
        batchId = b.id;
        return new Promise((r) => (release = r));
      },
    },
  });
  const c = await Observability.create(s.options);
  await c.record(event);
  const f = c.flush();
  assert.equal(c.flush(), f);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 1);
  await c.record({ ...event, event: "later" });
  release({ ack: "wrong" });
  assert.equal(await f, "retained");
  const recovered = await Observability.create({
    ...s.options,
    sink: {
      send: async (b) => {
        assert.equal(b.id, batchId);
        assert.equal(b.entries.length, 1);
        return { ack: b.id };
      },
    },
  });
  assert.equal(await recovered.flush(), "acked");
  assert.equal(recovered.snapshot().events, 1);
});
test("failed atomic persistence does not mutate memory; failed ACK deletion retries same batch", async () => {
  const s = setup();
  let fail = false;
  const c = await Observability.create({
    ...s.options,
    storage: {
      ...s.storage,
      writeAtomic: async (value) => {
        if (fail) throw Error("disk");
        await s.storage.writeAtomic(value);
      },
    },
    sink: {
      send: async (b) => {
        fail = true;
        return { ack: b.id };
      },
    },
  });
  await c.record(event);
  assert.equal(await c.flush(), "retained");
  assert.equal(c.snapshot().events, 1);
  const pending = c.snapshot().pendingBatch;
  await assert.rejects(c.record(event));
  assert.equal(c.snapshot().events, 1);
  assert.equal(c.snapshot().pendingBatch, pending);
});
test("logout cancels upload and stale ACK cannot delete new-account events", async () => {
  let release!: (v: { ack: string }) => void;
  let sent!: Batch;
  let signal!: AbortSignal;
  const s = setup({
    sink: {
      send: async (b, s) => {
        sent = b;
        signal = s;
        return new Promise((r) => (release = r));
      },
    },
  });
  const c = await Observability.create(s.options);
  await c.record(event);
  const flight = c.flush();
  await new Promise((r) => setImmediate(r));
  await c.clearAccount();
  assert.equal(signal.aborted, true);
  assert.equal(await flight, "retained");
  await c.record({ ...event, event: "new.account" });
  release({ ack: sent.id });
  await new Promise((r) => setImmediate(r));
  assert.equal(c.snapshot().events, 1);
  assert.ok(!(await s.storage.read())!.includes("network.failed"));
});
test("failed logout blocks record/upload until retry succeeds", async () => {
  const s = setup();
  let fail = false;
  const c = await Observability.create({
    ...s.options,
    storage: {
      ...s.storage,
      writeAtomic: async (v) => {
        if (fail) throw Error("disk");
        await s.storage.writeAtomic(v);
      },
    },
  });
  await c.record(event);
  fail = true;
  await assert.rejects(c.clearAccount());
  await assert.rejects(c.record(event), { code: "account-clearing" });
  await assert.rejects(c.flush(), { code: "account-clearing" });
  fail = false;
  await c.clearAccount();
  assert.equal(c.snapshot().events, 0);
});
test("scope disposal and upload timeout terminate ignored producers but retain disk events", async () => {
  const owner = new ModuleScope({ moduleId: "host", sessionId: "logs" });
  const c = await Observability.create(
    setup({
      owner,
      uploadTimeoutMs: 5,
      sink: { send: () => new Promise(() => {}) },
    }).options,
  );
  await c.record(event);
  assert.equal(await c.flush(), "retained");
  assert.equal(c.snapshot().events, 1);
  const f = c.flush();
  owner.dispose();
  assert.equal(await f, "retained");
  await assert.rejects(c.record(event), { code: "disposed" });
});
test("invalid or oversized stored state fails closed", async () => {
  for (const raw of [
    "broken",
    JSON.stringify({
      schemaVersion: 1,
      entries: [],
      batch: { id: "x", ids: ["missing"] },
    }),
    " ".repeat(2000),
  ])
    await assert.rejects(
      Observability.create({
        ...setup({ maxBytes: 1000, maxEventBytes: 500 }).options,
        storage: { read: async () => raw, writeAtomic: async () => {} },
      }),
    );
});
test("real disk + HTTP offline recovery uploads same batch and removes only after ACK", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "foundation-observe-"));
  const file = path.join(dir, "queue.json");
  let offline = true;
  const ids: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const batch = JSON.parse(body);
    ids.push(batch.id);
    res.writeHead(offline ? 503 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ack: offline ? "" : batch.id }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  const storage = {
    read: async () => {
      try {
        return await readFile(file, "utf8");
      } catch (e: any) {
        if (e.code === "ENOENT") return null;
        throw e;
      }
    },
    writeAtomic: async (v: string) => {
      await writeFile(file + ".tmp", v);
      await rename(file + ".tmp", file);
    },
  };
  const sink = {
    send: async (batch: Batch, signal: AbortSignal) => {
      const response = await fetch(`http://127.0.0.1:${address.port}`, {
        method: "POST",
        body: JSON.stringify(batch),
        signal,
      });
      if (!response.ok) throw Error("offline");
      return (await response.json()) as { ack: string };
    },
  };
  try {
    const options = setup({ storage, sink }).options;
    const c = await Observability.create(options);
    await c.record(event);
    assert.equal(await c.flush(), "retained");
    c.dispose();
    offline = false;
    const recovered = await Observability.create(options);
    assert.equal(await recovered.flush(), "acked");
    assert.equal(ids[0], ids[1]);
    assert.equal(JSON.parse(await readFile(file, "utf8")).entries.length, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
  }
});

test("uncooperative timed-out producer never overlaps a second upload", async () => {
  let calls = 0;
  let done!: (v: { ack: string }) => void;
  const c = await Observability.create(
    setup({
      uploadTimeoutMs: 5,
      sink: {
        send: async () => {
          calls++;
          return new Promise((r) => (done = r));
        },
      },
    }).options,
  );
  await c.record(event);
  assert.equal(await c.flush(), "retained");
  assert.equal(await c.flush(), "retained");
  assert.equal(calls, 1);
  done({ ack: "late" });
  await new Promise((r) => setImmediate(r));
  assert.equal(c.snapshot().events, 1);
});

test("in-flight entries cannot be evicted; diagnostics return detached redacted data", async () => {
  let resolve!: (v: { ack: string }) => void;
  const c = await Observability.create(
    setup({
      maxEvents: 1,
      sink: {
        send: async () =>
          new Promise((r) => {
            resolve = r;
          }),
      },
    }).options,
  );
  await c.record(event);
  const flight = c.flush();
  await new Promise((r) => setImmediate(r));
  assert.equal(
    (await c.record({ ...event, level: "critical" })).status,
    "capacity",
  );
  const entries = c.diagnostics(1);
  entries[0].event = "changed";
  assert.equal(c.diagnostics(1)[0].event, event.event);
  assert.throws(() => c.diagnostics(2), { code: "invalid-limit" });
  resolve({ ack: "wrong" });
  assert.equal(await flight, "retained");
});
