import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { SourceMapGenerator } from "source-map";
import { createTelemetryService, hash } from "./service.mjs";
const ingest = "ingest-credential-random-test-only";
const admin = "symbols-credential-random-test-only";
const scope = { appId: "app", environment: "test", runtimeId: "runtime" };
function credentials() {
  return [
    {
      id: "client",
      tokenHash: hash(ingest),
      grants: [{ ...scope, permissions: ["ingest"] }],
    },
    {
      id: "ci",
      tokenHash: hash(admin),
      grants: [
        {
          ...scope,
          permissions: [
            "symbols:write",
            "symbols:read",
            "crashes:write",
            "crashes:read",
            "events:read",
          ],
        },
      ],
    },
  ];
}
const batch = (id = "batch") => ({
  schemaVersion: 1,
  id,
  entries: [
    {
      id: "event",
      appId: "app",
      hostVersion: "1",
      runtimeId: "runtime",
      releaseId: "release",
      buildId: "build",
      time: 1,
      event: "crash",
      level: "critical",
      data: {
        url: "https://user:password@host/path?token=secret",
        headers: { Authorization: "secret" },
        duration: 4,
      },
    },
  ],
});
async function fixture(extra = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "telemetry-"));
  const databasePath = path.join(dir, "db.sqlite");
  let service, origin;
  async function start() {
    service = createTelemetryService({
      databasePath,
      credentials: credentials(),
      ...extra,
    });
    await new Promise((r) => service.server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${service.server.address().port}`;
  }
  await start();
  return {
    databasePath,
    async request(route, value, token = ingest, headers = {}) {
      const r = await fetch(origin + route, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "x-foundation-app": "app",
          "x-foundation-environment": "test",
          "x-foundation-runtime": "runtime",
          ...headers,
        },
        body: JSON.stringify(value),
      });
      return { status: r.status, body: await r.json() };
    },
    async restart() {
      await service.close();
      await start();
    },
    async close() {
      await service.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
function sourceMap() {
  const map = new SourceMapGenerator({ file: "main.bundle" });
  map.addMapping({
    generated: { line: 1, column: 5 },
    original: { line: 42, column: 3 },
    source: "src/Screen.tsx",
    name: "renderScreen",
  });
  return Buffer.from(map.toString());
}
function artifact(kind = "source-map") {
  const content =
    kind === "source-map" ? sourceMap() : Buffer.from("native-test-archive");
  return {
    schemaVersion: 1,
    moduleId: "demo",
    buildId: "build",
    platform: "android",
    kind,
    assetId: kind === "source-map" ? "main.bundle" : "crash-1",
    sha256: hash(content),
    contentBase64: content.toString("base64"),
    ...(kind === "source-map"
      ? { bundleSha256: "a".repeat(64) }
      : { symbolFormat: "tombstone" }),
  };
}
test("HTTP ACK is durable, scoped, redacted, and audited without credentials", async () => {
  const f = await fixture();
  try {
    assert.deepEqual(await f.request("/v1/batches", batch()), {
      status: 200,
      body: { ack: "batch" },
    });
    await f.restart();
    assert.equal((await f.request("/v1/batches", batch())).status, 200);
    const read = await f.request(
      "/v1/events/read",
      { batchId: "batch" },
      admin,
    );
    assert.equal(read.status, 200);
    assert.equal(read.body.entries[0].data.url, "[REDACTED]");
    assert.equal(read.body.entries[0].data.duration, 4);
    const db = new DatabaseSync(f.databasePath);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM batches").get().n, 1);
    assert.ok(
      !db
        .prepare("SELECT payload FROM batches")
        .get()
        .payload.includes("secret"),
    );
    const audit = JSON.stringify(db.prepare("SELECT * FROM audit").all());
    assert.ok(!audit.includes(ingest));
    assert.ok(!audit.includes("token"));
    db.close();
  } finally {
    await f.close();
  }
});
test("concurrent same batch returns one durable ACK; changed raw payload conflicts even if redaction same", async () => {
  const f = await fixture();
  try {
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => f.request("/v1/batches", batch())),
    );
    assert.ok(responses.every((r) => r.status === 200));
    const changed = batch();
    changed.entries[0].data.url = "another-secret";
    assert.equal((await f.request("/v1/batches", changed)).status, 409);
  } finally {
    await f.close();
  }
});
test("invalid authentication, wrong environment/runtime, and limited role cannot read or upload symbols", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.request("/v1/batches", batch(), "bad")).status, 401);
    assert.equal(
      (
        await f.request("/v1/batches", batch(), ingest, {
          "x-foundation-environment": "prod",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request("/v1/batches", batch(), ingest, {
          "x-foundation-runtime": "other",
        })
      ).status,
      403,
    );
    assert.equal((await f.request("/v1/artifacts", artifact())).status, 403);
    assert.equal(
      (await f.request("/v1/events/read", { batchId: "batch" })).status,
      403,
    );
    const mismatch = batch();
    mismatch.entries[0].appId = "other";
    assert.equal((await f.request("/v1/batches", mismatch)).status, 403);
  } finally {
    await f.close();
  }
});
test("bounded schema rejects oversized, unknown, duplicate, and malformed events", async () => {
  const f = await fixture();
  try {
    const big = batch();
    big.entries[0].data.value = "x".repeat(270000);
    assert.equal((await f.request("/v1/batches", big)).status, 413);
    const unknown = batch();
    unknown.secret = "raw";
    assert.equal((await f.request("/v1/batches", unknown)).status, 400);
    const repeated = batch();
    repeated.entries.push(repeated.entries[0]);
    assert.equal((await f.request("/v1/batches", repeated)).status, 400);
    const invalid = batch();
    invalid.entries[0].time = -1;
    assert.equal((await f.request("/v1/batches", invalid)).status, 400);
  } finally {
    await f.close();
  }
});
test("real source-map upload verifies hash, immutable build identity and exact bundle; symbolication survives restart", async () => {
  const f = await fixture();
  try {
    const a = artifact();
    const bad = { ...a, sha256: "b".repeat(64) };
    assert.equal((await f.request("/v1/artifacts", bad, admin)).status, 422);
    assert.equal((await f.request("/v1/artifacts", a, admin)).status, 201);
    assert.equal((await f.request("/v1/artifacts", a, admin)).status, 201);
    assert.equal(
      (
        await f.request(
          "/v1/artifacts",
          { ...a, bundleSha256: "b".repeat(64) },
          admin,
        )
      ).status,
      409,
    );
    await f.restart();
    const request = {
      schemaVersion: 1,
      moduleId: "demo",
      buildId: "build",
      platform: "android",
      frames: [
        {
          assetId: "main.bundle",
          bundleSha256: a.bundleSha256,
          line: 1,
          column: 5,
        },
      ],
    };
    const result = await f.request("/v1/symbolicate", request, admin);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.frames[0].original, {
      source: "src/Screen.tsx",
      line: 42,
      column: 3,
      name: "renderScreen",
    });
    request.frames[0].bundleSha256 = "c".repeat(64);
    assert.equal(
      (await f.request("/v1/symbolicate", request, admin)).status,
      409,
    );
    request.buildId = "other";
    assert.equal(
      (await f.request("/v1/symbolicate", request, admin)).body.frames[0]
        .status,
      "missing-symbols",
    );
  } finally {
    await f.close();
  }
});
test("JS crash and performance envelopes validate; native archives roundtrip with separate authorization", async () => {
  const f = await fixture();
  try {
    const b = batch();
    b.entries[0].diagnostic = {
      kind: "js-crash",
      platform: "android",
      moduleId: "demo",
      buildId: "build",
      frames: [
        {
          assetId: "main.bundle",
          bundleSha256: "a".repeat(64),
          line: 1,
          column: 5,
        },
      ],
      errorCode: "E_RENDER",
    };
    assert.equal((await f.request("/v1/batches", b)).status, 200);
    const p = batch("perf");
    p.entries[0].diagnostic = {
      kind: "performance",
      metric: "module.load",
      value: 15,
      unit: "ms",
    };
    assert.equal((await f.request("/v1/batches", p)).status, 200);
    for (const kind of ["native-crash", "native-symbols"]) {
      const a = artifact(kind);
      assert.equal((await f.request("/v1/artifacts", a, admin)).status, 201);
      const { moduleId, buildId, platform, assetId } = a;
      const read = await f.request(
        "/v1/artifacts/read",
        { moduleId, buildId, platform, assetId, kind },
        admin,
      );
      assert.equal(read.body.contentBase64, a.contentBase64);
    }
  } finally {
    await f.close();
  }
});
test("quota rejects new persistence without deleting previously ACKed batches", async () => {
  const f = await fixture({ maxRows: 1 });
  try {
    assert.equal((await f.request("/v1/batches", batch())).status, 200);
    assert.equal((await f.request("/v1/batches", batch("second"))).status, 507);
    assert.equal((await f.request("/v1/batches", batch())).status, 200);
  } finally {
    await f.close();
  }
});

test("malformed diagnostics/maps and noncanonical base64 fail with controlled errors", async () => {
  const f = await fixture();
  try {
    const b = batch();
    b.entries[0].diagnostic = null;
    assert.equal((await f.request("/v1/batches", b)).status, 400);
    const a = artifact();
    a.contentBase64 += "\n";
    assert.equal((await f.request("/v1/artifacts", a, admin)).status, 400);
    const content = Buffer.from(
      JSON.stringify({
        version: 3,
        file: "main.bundle",
        sources: ["source.ts"],
        names: ["x".repeat(257)],
        mappings: "AAAA",
      }),
    );
    const bad = {
      ...artifact(),
      sha256: hash(content),
      contentBase64: content.toString("base64"),
    };
    assert.equal((await f.request("/v1/artifacts", bad, admin)).status, 400);
  } finally {
    await f.close();
  }
});
