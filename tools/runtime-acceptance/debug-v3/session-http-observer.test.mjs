import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDebugService } from "../../../services/debug-api/service.mjs";
import { observeSessionHttp } from "./session-http-observer.mjs";

const active = "1".repeat(32),
  expired = "2".repeat(32);
const digest = (value) => createHash("sha256").update(value).digest("hex");
async function fixture(t, options) {
  const server = createServer((request, response) => {
    const available = request.url.startsWith(`/v1/sessions/${active}?`);
    response.writeHead(available ? 200 : 410, {
      "content-type": "application/json",
    });
    response.end(
      JSON.stringify({ result: available ? "available" : "unavailable" }),
    );
  });
  const originalListeners = server.listenerCount("request");
  const remove = observeSessionHttp(server, options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    remove();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  return {
    server,
    originalListeners,
    origin: `http://127.0.0.1:${server.address().port}`,
  };
}

test("opt-in observes real HTTP 200/410 after finish with only fixed private fields", async (t) => {
  const events = [];
  const f = await fixture(t, {
    enabled: true,
    record: (event) => events.push(event),
  });
  for (const [id, status] of [
    [active, 200],
    [expired, 410],
  ]) {
    const response = await fetch(
      `${f.origin}/v1/sessions/${id}?token=private-token`,
      {
        headers: { authorization: "Bearer private-header" },
      },
    );
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), {
      result: status === 200 ? "available" : "unavailable",
    });
  }
  assert.deepEqual(events, [
    {
      kind: "debug-session-http",
      sessionIdSHA256: digest(active),
      status: 200,
    },
    {
      kind: "debug-session-http",
      sessionIdSHA256: digest(expired),
      status: 410,
    },
  ]);
  const output = JSON.stringify(events);
  for (const forbidden of [
    active,
    expired,
    "private-token",
    "private-header",
    f.origin,
    "/v1/sessions/",
    "token=",
    "authorization",
  ])
    assert.equal(output.includes(forbidden), false, forbidden);
});

test("observer and asynchronous sink failure leave actual response unchanged", async (t) => {
  for (const record of [
    () => {
      throw Error("private-error-message");
    },
    () => Promise.reject(Error("private-error-message")),
  ]) {
    const f = await fixture(t, { enabled: true, record });
    const response = await fetch(
      `${f.origin}/v1/sessions/${active}?token=secret`,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { result: "available" });
    await new Promise((resolve) => setImmediate(resolve));
  }
});

test("default and false do not install any request observer", async (t) => {
  for (const enabled of [undefined, false]) {
    const f = await fixture(t, {
      enabled,
      record: () => assert.fail("disabled observer"),
    });
    assert.equal(f.server.listenerCount("request"), f.originalListeners);
    const response = await fetch(
      `${f.origin}/v1/sessions/${active}?token=secret`,
    );
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
});

test("non-GET and invalid session paths do not produce observations", async (t) => {
  const events = [];
  const f = await fixture(t, {
    enabled: true,
    record: (event) => events.push(event),
  });
  for (const [method, route] of [
    ["POST", `/v1/sessions/${active}`],
    ["GET", "/v1/sessions"],
    ["GET", `/v1/sessions/${active}/extra`],
    ["GET", "/v1/sessions/not-an-id"],
    ["GET", `/v1/sessions/${"A".repeat(32)}`],
  ]) {
    const response = await fetch(f.origin + route, { method });
    await response.arrayBuffer();
  }
  assert.deepEqual(events, []);
});

test("actual debug backend expiry is observed as 200 then 410 without leaking session credentials", async (t) => {
  const directory = mkdtempSync(
    path.join(tmpdir(), "foundation-session-observer-"),
  );
  const adminToken = "synthetic-observer-test-admin-at-least-32-characters";
  const host = {
    appId: "test.observer",
    platform: "android",
    runtimeId: "android:sha256:test",
    sdkVersion: "1.0.0",
  };
  let now = 1000000;
  const service = createDebugService({
    adminToken,
    databasePath: path.join(directory, "sessions.sqlite"),
    publicOrigin: "http://127.0.0.1:9300",
    allowHttp: true,
    allowedOrigins: ["http://127.0.0.1:9100"],
    hosts: [host],
    now: () => now,
  });
  const events = [];
  observeSessionHttp(service.server, {
    enabled: true,
    record: (event) => events.push(event),
  });
  await new Promise((resolve) =>
    service.server.listen(0, "127.0.0.1", resolve),
  );
  t.after(async () => {
    await service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${service.server.address().port}`;
  const created = await fetch(origin + "/v1/sessions", {
    method: "POST",
    headers: {
      authorization: "Bearer " + adminToken,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      mode: "bundle",
      ...host,
      sdkVersion: undefined,
      moduleId: "demo_a",
      sdkVersionRange: "^1.0.0",
      entryRoute: "App",
      artifactManifestUrl: "http://127.0.0.1:9100/demo_a/manifest.json",
      ttlMs: 1000,
    }),
  });
  assert.equal(created.status, 201);
  const saved = await created.json(),
    parsed = new URL(saved.sessionUrl);
  const sessionRoute = parsed.pathname + parsed.search;
  const available = await fetch(origin + sessionRoute);
  assert.equal(available.status, 200);
  assert.deepEqual(await available.json(), saved.session);
  now += 1000;
  const expired = await fetch(origin + sessionRoute);
  assert.equal(expired.status, 410);
  assert.deepEqual(await expired.json(), { error: "session-unavailable" });
  assert.deepEqual(
    events.map((event) => event.status),
    [200, 410],
  );
  assert.ok(
    events.every(
      (event) => event.sessionIdSHA256 === digest(saved.session.sessionId),
    ),
  );
  const output = JSON.stringify(events);
  for (const secret of [
    saved.session.sessionId,
    saved.link,
    saved.sessionUrl,
    parsed.searchParams.get("token"),
    adminToken,
  ])
    assert.equal(output.includes(secret), false);
});
