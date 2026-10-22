import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import {
  createFetchTransport,
  createNetworkClient,
  NetworkError,
  type AuthProvider,
  type AuthSnapshot,
  type NetworkEvent,
  type NetworkRequest,
  type NetworkTransport,
} from "./src/index.ts";
async function fixture(
  t: TestContext,
  handler?: (req: IncomingMessage, res: ServerResponse) => void,
) {
  const counts = new Map<string, number>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const server = createServer((req, res) => {
    const endpoint = new URL(req.url ?? "/", "http://fixture").pathname;
    const count = (counts.get(endpoint) ?? 0) + 1;
    counts.set(endpoint, count);
    res.setHeader("content-type", "application/json");
    res.setHeader("x-fixture", "response-header");
    if (handler) {
      handler(req, res);
      return;
    }
    if (endpoint === "/delay") {
      timers.add(setTimeout(() => res.end(JSON.stringify({ ok: true })), 140));
      return;
    }
    if (endpoint === "/reset") {
      req.socket.destroy();
      return;
    }
    if (endpoint === "/broken") {
      res.end("{broken");
      return;
    }
    if (endpoint === "/empty") {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (endpoint === "/redirect") {
      res.statusCode = 302;
      res.setHeader("location", "/ok");
      res.end();
      return;
    }
    if (endpoint === "/retry" && count < 3) {
      res.statusCode = 503;
      res.end("{}");
      return;
    }
    if (endpoint === "/write-fail" || endpoint === "/http-error") {
      res.statusCode = 503;
      res.end("{}");
      return;
    }
    if (endpoint === "/auth") {
      res.statusCode = req.headers.authorization === "Bearer fresh" ? 200 : 401;
      res.end(JSON.stringify({ ok: res.statusCode === 200 }));
      return;
    }
    if (endpoint === "/refresh") {
      timers.add(
        setTimeout(
          () => res.end(JSON.stringify({ authorization: "Bearer fresh" })),
          60,
        ),
      );
      return;
    }
    if (endpoint === "/echo") {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () =>
        res.end(
          JSON.stringify({ body, method: req.method, headers: req.headers }),
        ),
      );
      return;
    }
    res.end(
      JSON.stringify({
        ok: true,
        query: new URL(req.url ?? "/", "http://fixture").searchParams.get("q"),
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const timer of timers) clearTimeout(timer);
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const context = {
    baseUrl,
    environmentId: "test",
    moduleId: "demo_a",
    sessionId: "module-session-1",
  };
  return { counts, baseUrl, context, transport: createFetchTransport() };
}
const rejection = (code: string) => (error: unknown) =>
  error instanceof NetworkError && error.code === code;
async function until(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1500;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Test condition timed out");
    await pause(2);
  }
}
test("real HTTP JSON/query/header response and POST serialization", async (t) => {
  const f = await fixture(t);
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
  });
  t.after(() => client.dispose());
  const result = await client.request<{ ok: boolean; query: string }>({
    path: "/ok",
    query: { q: "中文 + /", absent: undefined },
  }).promise;
  assert.deepEqual(result.data, { ok: true, query: "中文 + /" });
  assert.equal(result.headers["x-fixture"], "response-header");
  assert.equal(result.attempts, 1);
  const echoed = await client.request<{
    body: string;
    method: string;
    headers: Record<string, string>;
  }>({
    path: "/echo",
    method: "POST",
    json: { value: "x" },
    idempotencyKey: "write-1",
  }).promise;
  assert.equal(echoed.data.body, '{"value":"x"}');
  assert.equal(echoed.data.method, "POST");
  assert.equal(echoed.data.headers["idempotency-key"], "write-1");
});
test("real HTTP text and empty body modes", async (t) => {
  const f = await fixture(t),
    client = createNetworkClient({
      transport: f.transport,
      context: () => f.context,
      allowInsecureHttp: true,
    });
  t.after(() => client.dispose());
  assert.equal(
    typeof (
      await client.request<string>({ path: "/ok", responseType: "text" })
        .promise
    ).data,
    "string",
  );
  assert.equal(
    (await client.request({ path: "/empty" }).promise).data,
    undefined,
  );
  assert.equal(
    (await client.request({ path: "/ok", method: "HEAD" }).promise).data,
    undefined,
  );
});
test("real HTTP errors, malformed JSON and disconnect have distinct normalized errors", async (t) => {
  const f = await fixture(t),
    client = createNetworkClient({
      transport: f.transport,
      context: () => f.context,
      allowInsecureHttp: true,
    });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/http-error" }).promise,
    (error: unknown) =>
      error instanceof NetworkError &&
      error.code === "http" &&
      error.status === 503,
  );
  await assert.rejects(
    client.request({ path: "/broken" }).promise,
    rejection("parse"),
  );
  await assert.rejects(
    client.request({ path: "/reset" }).promise,
    rejection("connection"),
  );
  assert.equal(f.counts.get("/reset"), 1);
});
test("real delayed HTTP response times out once and later success cannot replace terminal event", async (t) => {
  const f = await fixture(t),
    events: NetworkEvent[] = [];
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    onEvent: (event) => events.push(event),
  });
  t.after(() => client.dispose());
  const task = client.request({ path: "/delay" }, { timeoutMs: 25 });
  await assert.rejects(task.promise, rejection("timeout"));
  await pause(170);
  const terminal = events.filter(
    (event) => event.requestId === task.requestId && event.phase === "finished",
  );
  assert.equal(terminal.length, 1);
  assert.equal(terminal[0]?.outcome, "timeout");
});
test("real in-flight cancellation settles once, propagates signal and never retries", async (t) => {
  const f = await fixture(t),
    events: NetworkEvent[] = [];
  let propagated: AbortSignal | undefined;
  const transport: NetworkTransport = (request, signal) => {
    propagated = signal;
    return f.transport(request, signal);
  };
  const client = createNetworkClient({
    transport,
    context: () => f.context,
    allowInsecureHttp: true,
    onEvent: (event) => events.push(event),
  });
  t.after(() => client.dispose());
  const task = client.request({
    path: "/delay",
    retry: { maxRetries: 3, baseDelayMs: 0 },
  });
  const failed = assert.rejects(task.promise, rejection("cancelled"));
  await until(() => f.counts.get("/delay") === 1);
  task.cancel();
  task.cancel();
  await failed;
  await pause(170);
  assert(propagated?.aborted);
  assert.equal(f.counts.get("/delay"), 1);
  assert.equal(events.filter((event) => event.phase === "finished").length, 1);
  assert.equal(
    events.find((event) => event.phase === "finished")?.outcome,
    "cancelled",
  );
});
test("explicit safe-method HTTP retries and exponential backoff", async (t) => {
  const f = await fixture(t),
    events: NetworkEvent[] = [];
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    onEvent: (event) => events.push(event),
  });
  t.after(() => client.dispose());
  const start = Date.now();
  const result = await client.request({
    path: "/retry",
    retry: { maxRetries: 2, baseDelayMs: 15 },
  }).promise;
  assert.equal(result.attempts, 3);
  assert.equal(f.counts.get("/retry"), 3);
  assert.equal(events.filter((event) => event.phase === "retry").length, 2);
  assert(Date.now() - start >= 40);
});
test("default retries are disabled; write retries require an idempotency key", async (t) => {
  const f = await fixture(t),
    client = createNetworkClient({
      transport: f.transport,
      context: () => f.context,
      allowInsecureHttp: true,
    });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/retry" }).promise,
    rejection("http"),
  );
  assert.equal(f.counts.get("/retry"), 1);
  const retry = { maxRetries: 2, baseDelayMs: 0 };
  await assert.rejects(
    client.request({ path: "/write-fail", method: "POST", json: {}, retry })
      .promise,
    rejection("http"),
  );
  assert.equal(f.counts.get("/write-fail"), 1);
  await assert.rejects(
    client.request({
      path: "/write-fail",
      method: "POST",
      json: {},
      retry,
      idempotencyKey: "retry-safe",
    }).promise,
    rejection("http"),
  );
  assert.equal(f.counts.get("/write-fail"), 4);
});
test("connection retry respects configured ceiling", async (t) => {
  const f = await fixture(t),
    client = createNetworkClient({
      transport: f.transport,
      context: () => f.context,
      allowInsecureHttp: true,
    });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/reset", retry: { maxRetries: 2, baseDelayMs: 0 } })
      .promise,
    rejection("connection"),
  );
  assert.equal(f.counts.get("/reset"), 3);
});
test("cancellation during backoff stops subsequent sends", async (t) => {
  const f = await fixture(t),
    events: NetworkEvent[] = [];
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    onEvent: (event) => events.push(event),
  });
  t.after(() => client.dispose());
  const task = client.request({
    path: "/http-error",
    retry: { maxRetries: 3, baseDelayMs: 150 },
  });
  const failed = assert.rejects(task.promise, rejection("cancelled"));
  await until(() => events.some((event) => event.phase === "retry"));
  task.cancel();
  await failed;
  await pause(180);
  assert.equal(f.counts.get("/http-error"), 1);
});
function authProvider(baseUrl: string, controller = new AbortController()) {
  let generation = 1,
    authorization = "Bearer expired",
    refreshCount = 0;
  const snapshot = (): AuthSnapshot => ({
    scopeId: "account-env",
    generation,
    authorization,
    signal: controller.signal,
  });
  const provider: AuthProvider = {
    capture: () => snapshot(),
    isCurrent: (value) =>
      value.generation === generation && !controller.signal.aborted,
    refresh: async (_snapshot, _context, signal) => {
      refreshCount++;
      const response = await fetch(`${baseUrl}/refresh`, { signal });
      const value = (await response.json()) as { authorization: string };
      authorization = value.authorization;
      return snapshot();
    },
  };
  return {
    provider,
    controller,
    refreshCount: () => refreshCount,
    invalidate: () => {
      generation++;
      controller.abort();
    },
  };
}
test("concurrent real HTTP 401 joins one refresh; cancellation of one waiter does not cancel others", async (t) => {
  const f = await fixture(t),
    auth = authProvider(f.baseUrl),
    events: NetworkEvent[] = [];
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: auth.provider,
    onEvent: (event) => events.push(event),
  });
  t.after(() => client.dispose());
  const first = client.request({ path: "/auth" }),
    second = client.request<{ ok: boolean }>({ path: "/auth" });
  const failed = assert.rejects(first.promise, rejection("cancelled"));
  await until(() => f.counts.get("/auth") === 2 && auth.refreshCount() === 1);
  first.cancel();
  await failed;
  assert.deepEqual((await second.promise).data, { ok: true });
  assert.equal(auth.refreshCount(), 1);
  assert.equal(f.counts.get("/refresh"), 1);
  assert.equal(f.counts.get("/auth"), 3);
  assert.equal(
    events.filter(
      (event) =>
        event.requestId === first.requestId && event.phase === "finished",
    ).length,
    1,
  );
});
test("account scope invalidation during refresh cancels old requests and never sends fresh retry", async (t) => {
  const f = await fixture(t),
    auth = authProvider(f.baseUrl);
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: auth.provider,
  });
  t.after(() => client.dispose());
  const task = client.request({ path: "/auth" }),
    failed = assert.rejects(task.promise, rejection("cancelled"));
  await until(() => auth.refreshCount() === 1);
  auth.invalidate();
  await failed;
  await pause(90);
  assert.equal(f.counts.get("/auth"), 1);
});
test("cancelled task cannot resume from a provider that ignores cancellation", async (t) => {
  const f = await fixture(t),
    controller = new AbortController();
  let authorization = "Bearer expired",
    refreshed = false,
    refreshStarted = false;
  const provider: AuthProvider = {
    capture: () => ({
      scopeId: "s",
      generation: 1,
      authorization,
      signal: controller.signal,
    }),
    isCurrent: () => true,
    refresh: async () => {
      refreshStarted = true;
      await pause(60);
      authorization = "Bearer fresh";
      refreshed = true;
      return { scopeId: "s", generation: 1, authorization };
    },
  };
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: provider,
  });
  t.after(() => client.dispose());
  const task = client.request({ path: "/auth" }),
    failed = assert.rejects(task.promise, rejection("cancelled"));
  await until(() => refreshStarted);
  task.cancel();
  await failed;
  await pause(90);
  assert.equal(f.counts.get("/auth"), 1);
  assert.equal(refreshed, true);
});
test("shared refresh failure invokes invalidation once; no repeated auth send", async (t) => {
  const f = await fixture(t);
  let refreshCalls = 0,
    failures = 0;
  const snapshot = {
    scopeId: "account-env",
    generation: 1,
    authorization: "Bearer expired",
  };
  const provider: AuthProvider = {
    capture: () => snapshot,
    isCurrent: () => true,
    refresh: async () => {
      refreshCalls++;
      await pause(40);
      throw new Error("refresh failed");
    },
  };
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: provider,
    onAuthFailure: () => {
      failures++;
    },
  });
  t.after(() => client.dispose());
  await Promise.all([
    assert.rejects(
      client.request({ path: "/auth" }).promise,
      rejection("auth"),
    ),
    assert.rejects(
      client.request({ path: "/auth" }).promise,
      rejection("auth"),
    ),
  ]);
  assert.equal(refreshCalls, 1);
  assert.equal(failures, 1);
  assert.equal(f.counts.get("/auth"), 2);
});
test("write requests do not automatically replay after auth failure without idempotency key", async (t) => {
  const f = await fixture(t),
    auth = authProvider(f.baseUrl);
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: auth.provider,
  });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/auth", method: "POST", json: {} }).promise,
    rejection("http"),
  );
  assert.equal(f.counts.get("/auth"), 1);
  assert.equal(auth.refreshCount(), 0);
});
test("module cancellation isolates another module and client disposal cancels all", async (t) => {
  const f = await fixture(t);
  let moduleId = "a";
  const client = createNetworkClient({
    transport: f.transport,
    context: () => ({ ...f.context, moduleId }),
    allowInsecureHttp: true,
  });
  const a = client.request({ path: "/delay" });
  moduleId = "b";
  const b = client.request({ path: "/ok" });
  const failed = assert.rejects(a.promise, rejection("cancelled"));
  client.cancelScope("a", f.context.sessionId);
  await failed;
  assert.equal((await b.promise).status, 200);
  const outstanding = client.request({ path: "/delay" });
  const disposed = assert.rejects(outstanding.promise, rejection("cancelled"));
  client.dispose();
  await disposed;
  await assert.rejects(
    client.request({ path: "/ok" }).promise,
    rejection("cancelled"),
  );
});
test("invalid origins/headers/body/policy fail before sending; telemetry contains no secrets", async (t) => {
  const f = await fixture(t),
    events: NetworkEvent[] = [];
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    onEvent: (event) => {
      events.push(event);
      throw new Error("logger failure");
    },
  });
  t.after(() => client.dispose());
  const invalid: NetworkRequest[] = [
    { path: "https://other.invalid/a" },
    { path: "//other.invalid/a" },
    { path: "/ok#fragment" },
    { path: "/ok", headers: { Authorization: "secret\nheader" } },
    { path: "/ok", json: {} },
    { path: "/ok", retry: { maxRetries: -1, baseDelayMs: 0 } },
    { path: "/ok", query: { q: Infinity } },
  ];
  for (const request of invalid)
    await assert.rejects(
      client.request(request).promise,
      rejection("invalid-request"),
    );
  const result = await client.request({
    path: "/ok",
    query: { token: "query-secret" },
    headers: { Authorization: "Bearer header-secret", Cookie: "cookie-secret" },
  }).promise;
  assert.equal(result.status, 200);
  const serialized = JSON.stringify(events);
  assert(!serialized.includes("secret"));
  assert(!serialized.includes("Authorization"));
  assert(!serialized.includes("Cookie"));
});
test("fetch transport refuses redirect and default client rejects insecure origin", async (t) => {
  const f = await fixture(t);
  const secure = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
  });
  t.after(() => secure.dispose());
  await assert.rejects(
    secure.request({ path: "/ok" }).promise,
    rejection("invalid-request"),
  );
  assert.equal(f.counts.get("/ok"), undefined);
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
  });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/redirect" }).promise,
    rejection("connection"),
  );
  assert.equal(f.counts.get("/ok"), undefined);
});
test("late concurrent 401 reuses current authorization instead of starting a second refresh", async (t) => {
  let expiredResponses = 0,
    refreshes = 0,
    authorization = "Bearer expired";
  const f = await fixture(t, (req, res) => {
    if (req.headers.authorization === "Bearer fresh") {
      res.end('{"ok":true}');
      return;
    }
    expiredResponses++;
    const send = () => {
      res.statusCode = 401;
      res.end("{}");
    };
    if (expiredResponses === 1) send();
    else setTimeout(send, 90);
  });
  const snapshot = (): AuthSnapshot => ({
    scopeId: "account",
    generation: 1,
    authorization,
  });
  const provider: AuthProvider = {
    capture: snapshot,
    isCurrent: () => true,
    refresh: async () => {
      refreshes++;
      await pause(15);
      authorization = "Bearer fresh";
      return snapshot();
    },
  };
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: provider,
  });
  t.after(() => client.dispose());
  const results = await Promise.all([
    client.request({ path: "/auth" }).promise,
    client.request({ path: "/auth" }).promise,
  ]);
  assert(results.every((result) => result.status === 200));
  assert.equal(refreshes, 1);
});
test("overall timeout covers retry backoff and shared refresh without recovering the task", async (t) => {
  const f = await fixture(t),
    auth = authProvider(f.baseUrl);
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: auth.provider,
  });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request(
      { path: "/http-error", retry: { maxRetries: 3, baseDelayMs: 70 } },
      { timeoutMs: 25 },
    ).promise,
    rejection("timeout"),
  );
  assert.equal(f.counts.get("/http-error"), 1);
  await assert.rejects(
    client.request({ path: "/auth" }, { timeoutMs: 25 }).promise,
    rejection("timeout"),
  );
  await pause(100);
  assert.equal(f.counts.get("/auth"), 1);
});
test("auth refresh timeout is bounded even for an uncooperative provider", async (t) => {
  const f = await fixture(t);
  let finished = 0;
  const snapshot = {
    scopeId: "account",
    generation: 1,
    authorization: "Bearer expired",
  };
  const provider: AuthProvider = {
    capture: () => snapshot,
    isCurrent: () => true,
    refresh: () => new Promise(() => {}),
  };
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: provider,
    timeoutMs: 300,
    refreshTimeoutMs: 20,
    onEvent: (event) => {
      if (event.phase === "finished") finished++;
    },
  });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/auth" }).promise,
    rejection("auth"),
  );
  assert.equal(f.counts.get("/auth"), 1);
  assert.equal(finished, 1);
});
test("synchronous transport throw normalizes, anonymous capture refuses send, auth:false permits public request", async (t) => {
  const f = await fixture(t);
  const throwing = createNetworkClient({
    transport: () => {
      throw new Error("sync failure");
    },
    context: () => f.context,
    allowInsecureHttp: true,
  });
  t.after(() => throwing.dispose());
  await assert.rejects(
    throwing.request({ path: "/ok" }).promise,
    rejection("connection"),
  );
  const anonymous: AuthSnapshot = { scopeId: "anonymous", generation: 0 };
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
    auth: {
      capture: () => anonymous,
      isCurrent: () => false,
      refresh: async () => {
        throw new Error("not signed in");
      },
    },
  });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/ok" }).promise,
    rejection("auth"),
  );
  assert.equal(f.counts.get("/ok"), undefined);
  assert.equal(
    (await client.request({ path: "/ok", auth: false }).promise).status,
    200,
  );
});
test("pre-aborted signal sends nothing and cancellation survives transport ignoring signal", async (t) => {
  const f = await fixture(t),
    events: NetworkEvent[] = [];
  const abort = new AbortController();
  abort.abort();
  const client = createNetworkClient({
    transport: f.transport,
    context: () => f.context,
    allowInsecureHttp: true,
  });
  t.after(() => client.dispose());
  await assert.rejects(
    client.request({ path: "/ok" }, { signal: abort.signal }).promise,
    rejection("cancelled"),
  );
  assert.equal(f.counts.get("/ok"), undefined);
  let started = false;
  const stubborn = createNetworkClient({
    transport: async () => {
      started = true;
      await pause(40);
      return { status: 200, headers: {}, bodyText: "{}" };
    },
    context: () => f.context,
    allowInsecureHttp: true,
    onEvent: (event) => events.push(event),
  });
  t.after(() => stubborn.dispose());
  const task = stubborn.request({ path: "/ok" });
  const failed = assert.rejects(task.promise, rejection("cancelled"));
  await until(() => started);
  task.cancel();
  await failed;
  await pause(65);
  assert.equal(events.filter((event) => event.phase === "finished").length, 1);
  assert.equal(
    events.find((event) => event.phase === "finished")?.outcome,
    "cancelled",
  );
});
