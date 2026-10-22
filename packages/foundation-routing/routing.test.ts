import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  createMixedRouter,
  parseDeepLink,
  RouteRegistry,
  RoutingError,
  type NavigationEntry,
  type RouteDefinition,
  type RoutingSnapshot,
} from "./src/index.ts";
const a = { moduleId: "a", sessionId: "a1" },
  b = { moduleId: "b", sessionId: "b1" },
  host = { moduleId: "host", sessionId: "host1" };
const productParams = {
  parse: (input: unknown) => {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 1 ||
      typeof (input as Record<string, unknown>).sku !== "string" ||
      !/^[A-Za-z0-9-]+$/.test((input as Record<string, string>).sku!)
    )
      throw new Error("invalid sku");
    return { sku: (input as Record<string, string>).sku! };
  },
};
const selection = {
  parse: (input: unknown) => {
    if (
      !input ||
      typeof input !== "object" ||
      typeof (input as Record<string, unknown>).selected !== "string"
    )
      throw new Error("invalid selection");
    return { selected: (input as Record<string, string>).selected! };
  },
};
const noParams = {
  parse: (input: unknown) => {
    if (!input || typeof input !== "object" || Object.keys(input).length)
      throw new Error("no params");
    return {};
  },
};
const settingsResult = {
  parse: (input: unknown) => {
    if (
      !input ||
      typeof input !== "object" ||
      typeof (input as Record<string, unknown>).saved !== "boolean"
    )
      throw new Error("invalid saved");
    return { saved: (input as Record<string, boolean>).saved! };
  },
};
function fixture(t: TestContext) {
  const registry = new RouteRegistry();
  registry.register({
    routeId: "product",
    target: { kind: "rn", screen: "Product", moduleId: "b" },
    paramsSchema: productParams,
    resultSchema: selection,
  });
  registry.register({
    routeId: "settings",
    target: { kind: "native", screen: "Settings" },
    paramsSchema: noParams,
    resultSchema: settingsResult,
    requiredCapabilities: ["navigation.native"],
  });
  registry.register({
    routeId: "private-product",
    target: { kind: "rn", screen: "PrivateProduct", moduleId: "b" },
    paramsSchema: productParams,
    resultSchema: selection,
    requiresLogin: true,
  });
  let state: RoutingSnapshot = {
    appId: "app",
    environmentId: "development",
    environmentGeneration: 1,
    sessionGeneration: 1,
    authenticated: true,
    ready: true,
    capabilities: ["navigation.native"],
    modules: {
      b: { installed: true, enabled: true, compatible: true, sessionId: "b1" },
    },
  };
  const owners = new Map([
    ["a", "a1"],
    ["b", "b1"],
    ["host", "host1"],
  ]);
  const opened: NavigationEntry[] = [],
    closed: string[] = [],
    blocked: string[] = [];
  const router = createMixedRouter({
    appId: "app",
    registry,
    snapshot: () => state,
    nativeOwner: () => host,
    isOwnerCurrent: (owner) => owners.get(owner.moduleId) === owner.sessionId,
    adapter: {
      open: (entry) => {
        opened.push(entry);
      },
      close: (entry) => {
        closed.push(entry.requestId);
      },
    },
    onBlocked: (_id, reason) => blocked.push(reason),
    deepLinks: {
      origins: ["foundation://app", "https://links.example"],
      allowedSources: ["os", "notification"],
    },
  });
  t.after(() => router.dispose());
  return {
    router,
    registry,
    owners,
    opened,
    closed,
    blocked,
    state: () => state,
    set: (update: Partial<RoutingSnapshot>) => {
      state = { ...state, ...update };
    },
  };
}
test("RN to native and back preserves ordered stack and returns only to original caller", async (t) => {
  const f = fixture(t),
    product = f.router.navigate<{ selected: string }>(
      "product",
      { sku: "sku-1" },
      { owner: a },
    );
  await f.router.flush();
  const settings = f.router.navigate<{ saved: boolean }>(
    "settings",
    {},
    { owner: b },
  );
  await f.router.flush();
  assert.deepEqual(f.router.inspect().stack, [
    product.requestId,
    settings.requestId,
  ]);
  assert.equal(f.router.back(a), false);
  assert.equal(f.router.back(host), true);
  assert.deepEqual(await settings.result, {
    kind: "cancelled",
    reason: "back",
  });
  await f.router.flush();
  assert.equal(
    f.router.reply(product.requestId, b, { selected: "sku-1" }),
    true,
  );
  const result = await product.result;
  assert.equal(result.kind, "success");
  if (result.kind === "success") assert.equal(result.value.selected, "sku-1");
  await f.router.flush();
  assert.deepEqual(f.closed, [settings.requestId, product.requestId]);
  assert.deepEqual(f.router.inspect().stack, []);
});
test("native caller opens RN and only matching target module session may deliver one result", async (t) => {
  const f = fixture(t),
    task = f.router.navigate("product", { sku: "sku-1" }, { owner: host });
  await f.router.flush();
  assert.equal(
    f.router.reply(
      task.requestId,
      { ...b, sessionId: "old-b" },
      { selected: "bad" },
    ),
    false,
  );
  assert.equal(f.router.reply(task.requestId, a, { selected: "bad" }), false);
  assert.equal(f.router.reply(task.requestId, b, { selected: "good" }), true);
  assert.equal(
    f.router.reply(task.requestId, b, { selected: "duplicate" }),
    false,
  );
  assert.equal((await task.result).kind, "success");
  await f.router.flush();
  assert.equal(f.closed.length, 1);
});
test("cold-start duplicate OS event queues once and consumes once after readiness", async (t) => {
  const f = fixture(t);
  f.set({ ready: false });
  const event = {
    url: "foundation://app/route/product?sku=cold",
    eventId: "launch-1",
    source: "os",
  };
  const first = f.router.fromDeepLink(event, { owner: host }),
    duplicate = f.router.fromDeepLink(event, { owner: host });
  assert.equal(first, duplicate);
  await f.router.flush();
  assert.equal(f.opened.length, 0);
  assert.deepEqual(f.blocked, ["host-not-ready"]);
  f.set({ ready: true });
  f.router.resumePending();
  await f.router.flush();
  assert.equal(f.opened.length, 1);
  f.router.reply(first.requestId, b, { selected: "cold" });
  assert.equal((await first.result).kind, "success");
  assert.equal(f.router.fromDeepLink(event, { owner: host }), first);
  await f.router.flush();
  assert.equal(f.opened.length, 1);
});
test("deep-link receipts cannot hand an old result to a new owner or environment", async (t) => {
  const f = fixture(t),
    event = {
      url: "foundation://app/route/product?sku=old",
      eventId: "receipt-1",
      source: "os",
    };
  const task = f.router.fromDeepLink(event, { owner: host });
  await f.router.flush();
  f.router.reply(task.requestId, b, { selected: "old" });
  await task.result;
  assert.throws(
    () =>
      f.router.fromDeepLink(event, { owner: { ...host, sessionId: "host2" } }),
    /duplicate-link-owner/,
  );
  f.set({ environmentGeneration: 2 });
  assert.throws(
    () => f.router.fromDeepLink(event, { owner: host }),
    /stale-link-receipt/,
  );
});
test("module download/enable readiness queues then resumes with current capability checks", async (t) => {
  const f = fixture(t);
  f.set({ modules: {} });
  const task = f.router.navigate("product", { sku: "later" }, { owner: a });
  assert.deepEqual(f.blocked, ["module-not-installed"]);
  f.set({
    modules: {
      b: { installed: true, enabled: false, compatible: true, sessionId: "b1" },
    },
  });
  f.router.resumePending();
  assert.equal(f.blocked.at(-1), "module-disabled");
  f.set({
    modules: { b: { installed: true, enabled: true, compatible: true } },
  });
  f.router.resumePending();
  assert.equal(f.blocked.at(-1), "module-not-ready");
  f.set({
    modules: {
      b: { installed: true, enabled: true, compatible: true, sessionId: "b1" },
    },
  });
  f.router.resumePending();
  await f.router.flush();
  assert.equal(f.opened.length, 1);
  f.router.reply(task.requestId, b, { selected: "later" });
  assert.equal((await task.result).kind, "success");
});
test("anonymous login continuation requires explicit generation approval and never rebinds an old account", async (t) => {
  const f = fixture(t);
  f.set({ authenticated: false, sessionGeneration: 0 });
  const login = f.router.navigate(
    "private-product",
    { sku: "private" },
    { owner: host },
  );
  assert.equal(f.blocked.at(-1), "login-required");
  f.set({ authenticated: true, sessionGeneration: 1 });
  assert.equal(f.router.resumeAfterLogin(login.requestId, 99), false);
  assert.equal(f.router.resumeAfterLogin(login.requestId, 0), true);
  await f.router.flush();
  assert.equal(f.opened.length, 1);
  f.router.reply(login.requestId, b, { selected: "private" });
  assert.equal((await login.result).kind, "success");
  f.set({ ready: false, sessionGeneration: 1 });
  const old = f.router.navigate(
    "private-product",
    { sku: "old-account" },
    { owner: a },
  );
  f.set({ authenticated: true, sessionGeneration: 2 });
  assert.equal(f.router.resumeAfterLogin(old.requestId, 1), false);
  f.router.resumePending();
  assert.deepEqual(await old.result, {
    kind: "failed",
    code: "stale-generation",
  });
  assert.equal(f.opened.length, 1);
});
test("environment/account changes invalidate queued and opened routes rather than replaying them", async (t) => {
  const f = fixture(t);
  f.set({ ready: false });
  const queued = f.router.navigate("product", { sku: "pending" }, { owner: a });
  f.set({ environmentGeneration: 2, ready: true });
  f.router.resumePending();
  assert.deepEqual(await queued.result, {
    kind: "failed",
    code: "stale-generation",
  });
  assert.equal(f.opened.length, 0);
  const opened = f.router.navigate("product", { sku: "visible" }, { owner: a });
  await f.router.flush();
  f.set({ sessionGeneration: 2 });
  f.router.resumePending();
  assert.deepEqual(await opened.result, {
    kind: "failed",
    code: "stale-generation",
  });
  assert.equal(
    f.router.reply(opened.requestId, b, { selected: "late" }),
    false,
  );
  await f.router.flush();
  assert.equal(f.closed.length, 1);
});
test("unloading target while native child is open cancels branch in reverse order", async (t) => {
  const f = fixture(t),
    product = f.router.navigate("product", { sku: "visible" }, { owner: a });
  await f.router.flush();
  const settings = f.router.navigate("settings", {}, { owner: b });
  await f.router.flush();
  f.set({ modules: {} });
  f.router.resumePending();
  assert.deepEqual(await product.result, {
    kind: "failed",
    code: "module-unavailable",
  });
  assert.deepEqual(await settings.result, {
    kind: "cancelled",
    reason: "ancestor-closed",
  });
  await f.router.flush();
  assert.deepEqual(f.closed, [settings.requestId, product.requestId]);
});
test("caller disposal releases only its pending tasks and rejects callbacks from old module sessions", async (t) => {
  const f = fixture(t);
  f.set({ ready: false });
  const controller = new AbortController();
  const gone = f.router.navigate(
    "product",
    { sku: "gone" },
    { owner: a, signal: controller.signal },
  );
  const alive = f.router.navigate("product", { sku: "alive" }, { owner: host });
  controller.abort();
  assert.deepEqual(await gone.result, {
    kind: "cancelled",
    reason: "owner-disposed",
  });
  f.set({ ready: true });
  f.router.resumePending();
  await f.router.flush();
  assert.equal(f.opened.length, 1);
  assert.equal(f.opened[0]?.requestId, alive.requestId);
  f.owners.set("b", "b2");
  f.set({
    modules: {
      b: { installed: true, enabled: true, compatible: true, sessionId: "b2" },
    },
  });
  f.router.resumePending();
  assert.deepEqual(await alive.result, {
    kind: "failed",
    code: "module-unavailable",
  });
  assert.equal(
    f.router.reply(alive.requestId, b, { selected: "stale" }),
    false,
  );
});
test("invalid route parameters and compatibility gates refuse effects; invalid results close once", async (t) => {
  const f = fixture(t);
  assert.deepEqual(
    await f.router.navigate("product", { sku: 42 }, { owner: a }).result,
    { kind: "failed", code: "invalid-parameters" },
  );
  assert.deepEqual(
    await f.router.navigate("missing", {}, { owner: a }).result,
    { kind: "failed", code: "route-missing" },
  );
  f.set({ capabilities: [] });
  assert.deepEqual(
    await f.router.navigate("settings", {}, { owner: a }).result,
    { kind: "failed", code: "capability-unavailable" },
  );
  f.registry.register({
    routeId: "production",
    target: { kind: "rn", screen: "Product", moduleId: "b" },
    paramsSchema: productParams,
    resultSchema: selection,
    allowedEnvironments: ["production"],
  });
  assert.deepEqual(
    await f.router.navigate("production", { sku: "p" }, { owner: a }).result,
    { kind: "failed", code: "environment-incompatible" },
  );
  f.set({
    modules: {
      b: { installed: true, enabled: true, compatible: false, sessionId: "b1" },
    },
  });
  assert.deepEqual(
    await f.router.navigate("product", { sku: "p" }, { owner: a }).result,
    { kind: "failed", code: "module-incompatible" },
  );
  assert.equal(f.opened.length, 0);
  f.set({
    modules: {
      b: { installed: true, enabled: true, compatible: true, sessionId: "b1" },
    },
  });
  const task = f.router.navigate("product", { sku: "p" }, { owner: a });
  await f.router.flush();
  assert(f.router.reply(task.requestId, b, { selected: 17 }));
  assert.deepEqual(await task.result, {
    kind: "failed",
    code: "invalid-result",
  });
  await f.router.flush();
  assert.equal(f.closed.length, 1);
});
test("queued login expires and cannot be revived after successful login", async (t) => {
  const f = fixture(t);
  f.set({ authenticated: false, sessionGeneration: 0 });
  const task = f.router.navigate(
    "private-product",
    { sku: "expired" },
    { owner: host, timeoutMs: 15 },
  );
  assert.deepEqual(await task.result, { kind: "failed", code: "timeout" });
  f.set({ authenticated: true, sessionGeneration: 1 });
  assert.equal(f.router.resumeAfterLogin(task.requestId, 0), false);
  f.router.resumePending();
  await f.router.flush();
  assert.equal(f.opened.length, 0);
});
test("route unregister invalidates queued and opened work; callback failure cannot block other routes", async (t) => {
  const f = fixture(t);
  const definition: RouteDefinition = {
    routeId: "temporary",
    target: { kind: "rn", screen: "Product", moduleId: "b" },
    paramsSchema: productParams,
    resultSchema: selection,
  };
  const remove = f.registry.register(definition);
  const task = f.router.navigate("temporary", { sku: "p" }, { owner: a });
  await f.router.flush();
  remove();
  assert.deepEqual(await task.result, {
    kind: "failed",
    code: "registry-changed",
  });
  await f.router.flush();
  const next = f.router.navigate("product", { sku: "p" }, { owner: a });
  await f.router.flush();
  assert.equal(f.opened.length, 2);
  next.cancel();
  await next.result;
});
test("host adapter failure and ignoring abort do not lock navigation queue", async (t) => {
  const registry = new RouteRegistry();
  registry.register({
    routeId: "settings",
    target: { kind: "native", screen: "Settings" },
    paramsSchema: noParams,
    resultSchema: settingsResult,
  });
  let calls = 0,
    closes = 0;
  const snapshot: RoutingSnapshot = {
    appId: "app",
    environmentId: "development",
    environmentGeneration: 0,
    sessionGeneration: 0,
    authenticated: false,
    ready: true,
    capabilities: [],
    modules: {},
  };
  const router = createMixedRouter({
    appId: "app",
    registry,
    snapshot: () => snapshot,
    nativeOwner: () => host,
    isOwnerCurrent: () => true,
    adapter: {
      open: () => {
        calls++;
        if (calls === 1) return new Promise(() => {});
        if (calls === 2) throw new Error("host failed");
      },
      close: () => {
        closes++;
      },
    },
  });
  t.after(() => router.dispose());
  const blocked = router.navigate(
    "settings",
    {},
    { owner: host, timeoutMs: 15 },
  );
  assert.deepEqual(await blocked.result, { kind: "failed", code: "timeout" });
  await router.flush();
  assert.equal(closes, 1);
  const failed = router.navigate("settings", {}, { owner: host });
  assert.deepEqual(await failed.result, {
    kind: "failed",
    code: "host-navigation",
  });
  await router.flush();
  const healthy = router.navigate("settings", {}, { owner: host });
  await router.flush();
  assert.equal(calls, 3);
  healthy.cancel();
  await healthy.result;
  await router.flush();
  assert.equal(closes, 3);
});
test("strict deep-link source/origin/path/query parsing rejects normalization bypasses", () => {
  const policy = {
    origins: ["foundation://app", "https://links.example"],
    allowedSources: ["os"],
  };
  const valid = parseDeepLink(
    "foundation://app/route/product?sku=abc-1",
    "os",
    policy,
  );
  assert.equal(valid.routeId, "product");
  assert.equal(valid.params.sku, "abc-1");
  for (const url of [
    "foundation://other/route/product?sku=x",
    "foundation://user@app/route/product?sku=x",
    "foundation://app/route/a/../product?sku=x",
    "foundation://app/route/%70roduct?sku=x",
    "foundation://app/route/product?sku=x&sku=y",
    "foundation://app/route/product?sku=x&s%6bu=y",
    "foundation://app/route/product?sku=%ff",
    "foundation://app/route/product?sku=%",
    "foundation://app/route/product?sku=x#fragment",
    " foundation://app/route/product?sku=x",
    "foundation://app/route/product?bad",
    "foundation://app/route/product?sku=x\n",
  ])
    assert.throws(() => parseDeepLink(url, "os", policy), RoutingError, url);
  assert.throws(
    () =>
      parseDeepLink(
        "foundation://app/route/product?sku=x",
        "untrusted",
        policy,
      ),
    /untrusted-link-source/,
  );
});
test("deep-link schema errors and conflicting event IDs never open a second target", async (t) => {
  const f = fixture(t);
  const event = {
    url: "foundation://app/route/product?sku=x",
    source: "os",
    eventId: "1",
  };
  const first = f.router.fromDeepLink(event, { owner: host });
  assert.throws(
    () =>
      f.router.fromDeepLink(
        { ...event, url: "foundation://app/route/product?sku=y" },
        { owner: host },
      ),
    /collision/,
  );
  const invalid = f.router.fromDeepLink(
    {
      ...event,
      url: "foundation://app/route/product?sku=x&unexpected=1",
      eventId: "2",
    },
    { owner: host },
  );
  assert.deepEqual(await invalid.result, {
    kind: "failed",
    code: "invalid-parameters",
  });
  await f.router.flush();
  assert.equal(f.opened.length, 1);
  first.cancel();
  await first.result;
});
test("queue bounds, duplicate registry and non-JSON/cyclic parameters fail without effects", async (t) => {
  const f = fixture(t);
  assert.throws(
    () => f.registry.register(f.registry.get("product")!),
    /duplicate-route/,
  );
  const cyclic: { sku: string; self?: unknown } = { sku: "x" };
  cyclic.self = cyclic;
  assert.deepEqual(
    await f.router.navigate("product", cyclic, { owner: a }).result,
    { kind: "failed", code: "invalid-parameters" },
  );
  assert.deepEqual(
    await f.router.navigate("product", new Date(), { owner: a }).result,
    { kind: "failed", code: "invalid-parameters" },
  );
  const snapshot = { ...f.state(), ready: false };
  const small = createMixedRouter({
    appId: "app",
    registry: f.registry,
    snapshot: () => snapshot,
    nativeOwner: () => host,
    isOwnerCurrent: () => true,
    maxPending: 1,
    adapter: { open: () => {}, close: () => {} },
  });
  t.after(() => small.dispose());
  const pending = small.navigate("product", { sku: "one" }, { owner: a });
  assert.deepEqual(
    await small.navigate("product", { sku: "two" }, { owner: a }).result,
    { kind: "failed", code: "queue-full" },
  );
  pending.cancel();
  await pending.result;
});
test("active cold-start receipt is never evicted by receipt pressure", async (t) => {
  const f = fixture(t);
  f.set({ ready: false });
  const router = createMixedRouter({
    appId: "app",
    registry: f.registry,
    snapshot: f.state,
    nativeOwner: () => host,
    isOwnerCurrent: () => true,
    receiptLimit: 1,
    adapter: { open: () => {}, close: () => {} },
    deepLinks: { origins: ["foundation://app"], allowedSources: ["os"] },
  });
  t.after(() => router.dispose());
  const event = {
      url: "foundation://app/route/product?sku=a",
      eventId: "cold-active",
      source: "os",
    },
    task = router.fromDeepLink(event, { owner: host });
  assert.throws(
    () => router.fromDeepLink({ ...event, eventId: "other" }, { owner: host }),
    /link-receipts-full/,
  );
  assert.equal(router.fromDeepLink(event, { owner: host }), task);
  assert.equal(router.inspect().pending.length, 1);
  task.cancel();
  await task.result;
});
test("registry captures schema methods and host module state is validated before effects", async (t) => {
  const f = fixture(t);
  const schema = { parse: productParams.parse };
  f.registry.register({
    routeId: "captured",
    target: { kind: "rn", screen: "Product", moduleId: "b" },
    paramsSchema: schema,
    resultSchema: selection,
  });
  schema.parse = () => {
    throw new Error("mutated schema");
  };
  const task = f.router.navigate("captured", { sku: "original" }, { owner: a });
  await f.router.flush();
  assert.equal(f.opened.length, 1);
  task.cancel();
  await task.result;
  f.set({
    modules: {
      b: {
        installed: "false" as unknown as boolean,
        enabled: true,
        compatible: true,
        sessionId: "b1",
      },
    },
  });
  assert.deepEqual(
    await f.router.navigate("product", { sku: "bad" }, { owner: a }).result,
    { kind: "failed", code: "invalid-host-state" },
  );
  assert.equal(f.opened.length, 1);
});
