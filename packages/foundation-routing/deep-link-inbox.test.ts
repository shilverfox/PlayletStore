import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createDeepLinkInboxClient,
  createDeepLinkInboxCoordinator,
  DeepLinkInboxError,
  type DeepLinkInboxProtocol,
  type NativeDeepLinkInboxBinding,
  type DeepLinkCurrent,
  type DeepLinkClaim,
  type DeepLinkHandoff,
  type DeepLinkAttempt,
  type DeepLinkScope,
  type DeepLinkExecutionBoundary,
  type DeepLinkCoordinatorOptions,
} from "./src/deep-link-inbox.ts";

// This stateful native FAKE proves only shared wire/orchestration semantics.
// No OS callback, native encrypted journal, process-death or actual UI evidence.
const NOW = 1_750_000_000_000;
const LINK =
  "foundation-debug://session?url=" +
  encodeURIComponent(
    "https://debug.example/session/signed?bearer=PRIVATE-MARKER",
  );
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const scope: DeepLinkScope = {
  debugSessionId: "debug1",
  moduleId: "demo_a",
  namespace: "debug/debug1/demo_a",
};
const CAPS = {
  protocolVersion: 1,
  nativeDeliveryTokens: true,
  durableInbox: true,
  sessionFence: true,
  durableHandoffBinding: true,
  durableExecutionBoundary: true,
};
type Method = keyof DeepLinkInboxProtocol;
type FakeEntry = {
  token: string;
  claimId: string;
  link: string;
  state: string;
  dispatches: number;
  executions: number;
  expiresAt: number;
  handoff?: DeepLinkHandoff;
  boundary?: DeepLinkExecutionBoundary;
  outcome?: string;
};
function deferred<T>() {
  let resolve: (value: T) => void = () => {},
    reject: (value: unknown) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function settle() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}
const ref = (claim: DeepLinkClaim): DeepLinkAttempt => ({
  deliveryToken: claim.deliveryToken,
  claimId: claim.claimId,
  logicalAttemptId: claim.deliveryToken,
});
function fixture() {
  let signal = new AbortController(),
    revision = 8,
    boot = "boot1",
    realm = "realm1",
    generation = 4,
    account: string | null = "A",
    ready = true,
    cleanupPending = false,
    now = NOW;
  const entries: FakeEntry[] = [],
    calls: { method: Method; input: unknown }[] = [],
    trace: string[] = [];
  const before: Partial<
    Record<Method, (input: unknown) => void | Promise<void>>
  > = {};
  const after: Partial<
    Record<
      Method,
      (reply: unknown, input: unknown) => unknown | Promise<unknown>
    >
  > = {};
  const current = (): DeepLinkCurrent => ({
    protocolVersion: 1,
    identity: {
      installation: "install",
      appId: "app",
      environment: "development",
      accountId: account,
      generation,
    },
    fence: {
      installation: "install",
      bootId: boot,
      realmId: realm,
      environment: "development",
      generation,
      revision,
    },
    owner: { moduleId: "host", sessionId: `owner-${realm}` },
  });
  const emit = (c: DeepLinkCurrent) => structuredClone(c);
  const find = (input: { deliveryToken: string; claimId: string }) => {
    const entry = entries.find((e) => e.token === input.deliveryToken);
    assert.ok(entry);
    assert.equal(input.claimId, entry.claimId);
    return entry;
  };
  const nativeReject = (code: string): never => {
    throw Object.assign(new Error("PRIVATE-MARKER native failure"), { code });
  };
  async function call<I>(
    method: Method,
    input: I,
    action: () => unknown,
  ): Promise<unknown> {
    calls.push({ method, input: structuredClone(input) });
    trace.push(method);
    await before[method]?.(input);
    if (method !== "getCapabilities") {
      const c = input as DeepLinkCurrent;
      assert.deepEqual(
        {
          protocolVersion: c.protocolVersion,
          identity: c.identity,
          fence: c.fence,
          owner: c.owner,
        },
        current(),
      );
    }
    const reply = action();
    return after[method]
      ? after[method]!(structuredClone(reply), input)
      : structuredClone(reply);
  }
  const binding: NativeDeepLinkInboxBinding = {
    getCapabilities: (input) => call("getCapabilities", input, () => CAPS),
    claimNext: (input) =>
      call("claimNext", input, () => {
        const entry = entries.find((e) => e.state === "pending");
        if (!entry) return { ...emit(input), status: "empty" };
        entry.state = "claimed";
        return {
          ...emit(input),
          status: "claimed",
          deliveryToken: entry.token,
          claimId: entry.claimId,
          receivedAt: NOW,
          expiresAt: entry.expiresAt,
          link: entry.link,
        };
      }),
    consume: (input) =>
      call("consume", input, () => {
        const entry = find(input),
          first = entry.dispatches === 0;
        if (first) {
          entry.dispatches++;
          entry.state = "dispatched";
        }
        return {
          ...emit(input),
          deliveryToken: entry.token,
          claimId: entry.claimId,
          logicalAttemptId: entry.token,
          status: first ? "dispatch-granted" : "already-dispatched",
          firstDispatch: first,
        };
      }),
    registerIdentityDeliverySession: (input) =>
      call("registerIdentityDeliverySession", input, () => {
        find(input);
        return { ...input, status: "registered" };
      }),
    markIdentityDeliveryExecuting: (input) =>
      call("markIdentityDeliveryExecuting", input, () => {
        const entry = find(input);
        if (
          entries.some(
            (e) =>
              e !== entry && e.boundary?.fence.realmId === input.fence.realmId,
          )
        )
          return nativeReject("E_RESTART_REQUIRED");
        const first = !entry.boundary;
        if (first) {
          entry.boundary = { ...input, boundaryId: `boundary-${entry.token}` };
          entry.executions++;
          entry.state = "execution-boundary";
        }
        return {
          ...input,
          status: first ? "execution-granted" : "already-execution-boundary",
          firstExecution: first,
          boundaryId: entry.boundary!.boundaryId,
        };
      }),
    registerIdentityDeliveryHandoff: (input) =>
      call("registerIdentityDeliveryHandoff", input, () => {
        const entry = find(input);
        if (entry.boundary) return nativeReject("E_EXECUTION_BOUNDARY");
        entry.handoff = {
          debugSessionId: input.debugSessionId,
          moduleId: input.moduleId,
          namespace: input.namespace,
          link: input.link,
          digest: input.digest,
          expiresAt: input.expiresAt,
        };
        entry.state = "handoff-persisted";
        const { link: _, ...reply } = input;
        return { ...reply, status: "handoff-persisted" };
      }),
    consumeIdentityDeliveryHandoff: (input) =>
      call("consumeIdentityDeliveryHandoff", input, () => {
        const entry = entries.find((e) => e.state === "handoff-persisted");
        if (!entry) return { ...emit(input), status: "empty" };
        if (entry.boundary) return nativeReject("E_EXECUTION_BOUNDARY");
        entry.claimId = `claim-${entry.token}-${realm}`;
        entry.state = "handoff-consumed";
        return {
          ...emit(input),
          status: "consumed",
          delivery: {
            ...emit(input),
            deliveryToken: entry.token,
            claimId: entry.claimId,
            logicalAttemptId: entry.token,
            receivedAt: NOW,
            expiresAt: entry.expiresAt,
          },
          handoff: entry.handoff,
        };
      }),
    clearIdentityDeliveryHandoff: (input) =>
      call("clearIdentityDeliveryHandoff", input, () => {
        const entry = find(input);
        entry.state = "acknowledged";
        entry.outcome = "cancelled";
        delete entry.handoff;
        return { ...input, status: "cleared", outcome: "cancelled" };
      }),
    ack: (input) =>
      call("ack", input, () => {
        const entry = find(input);
        if (entry.outcome && entry.outcome !== input.outcome)
          return nativeReject("E_INVALID_REQUEST");
        if (input.outcome === "module-ready") assert.ok(entry.boundary);
        entry.state = "acknowledged";
        entry.outcome = input.outcome;
        return { ...input, status: "acknowledged" };
      }),
    inspect: (input) =>
      call("inspect", input, () => {
        const entry = find(input);
        return {
          ...input,
          status: "inspected",
          logicalAttemptId: entry.dispatches ? entry.token : null,
          state: entry.state,
          outcome: entry.outcome ?? null,
          executionBoundary: entry.boundary ?? null,
        };
      }),
  };
  const enqueue = (token = `token${entries.length + 1}`, link = LINK) => {
    const entry: FakeEntry = {
      token,
      claimId: `claim-${token}`,
      link,
      state: "pending",
      dispatches: 0,
      executions: 0,
      expiresAt: NOW + 600000,
    };
    entries.push(entry);
    return entry;
  };
  const handoff = (link = LINK): DeepLinkHandoff => ({
    ...scope,
    link,
    digest: sha(link),
    expiresAt: NOW + 600000,
  });
  const makeClient = (
    extra: Partial<Parameters<typeof createDeepLinkInboxClient>[0]> = {},
  ) =>
    createDeepLinkInboxClient({
      binding,
      captureContext: () => ({
        current: current(),
        ready,
        cleanupPending,
        sessionExpiresAt: account === null ? null : NOW + 10000000,
        signal: signal.signal,
      }),
      validatePrivateLink: (link) => {
        assert.equal(
          new URL(new URL(link).searchParams.get("url")!).origin,
          "https://debug.example",
        );
      },
      digestPrivateLink: async (link) => sha(link),
      now: () => now,
      timeoutMs: 100,
      ...extra,
    });
  async function coordinator(
    extra: Partial<Omit<DeepLinkCoordinatorOptions<string>, "client">> = {},
  ) {
    const client = await makeClient();
    const value = createDeepLinkInboxCoordinator({
      client,
      prepare: async (delivery) => {
        trace.push(
          `prepare:${delivery.claim.deliveryToken}:${delivery.source}`,
        );
        return {
          mode: "execute" as const,
          handoff: handoff(delivery.link),
          value: "actual-host-value",
        };
      },
      install: async (_prepared, delivery) => {
        trace.push(`install:${delivery.claim.deliveryToken}`);
      },
      execute: async (_prepared, delivery) => {
        trace.push(`execute:${delivery.claim.deliveryToken}`);
        return { status: "module-ready" as const };
      },
      requestReload: async () => {
        trace.push("reload");
        return { status: "reload-requested" as const };
      },
      callbackTimeoutMs: 100,
      ...extra,
    });
    return { client, coordinator: value };
  }
  return {
    binding,
    before,
    after,
    calls,
    trace,
    entries,
    enqueue,
    handoff,
    makeClient,
    coordinator,
    current,
    setAccount(value: string | null) {
      account = value;
    },
    setReady(value: boolean) {
      ready = value;
    },
    setCleanup(value: boolean) {
      cleanupPending = value;
    },
    refresh() {
      revision++;
    },
    regress() {
      revision--;
    },
    expire() {
      now += 10000001;
    },
    advance(ms: number) {
      now += ms;
    },
    time() {
      return now;
    },
    abort() {
      signal.abort();
    },
    cold() {
      boot = "boot2";
      realm = "realm2";
      generation++;
      revision += 2;
      signal = new AbortController();
    },
  };
}
async function claimed(
  f: ReturnType<typeof fixture>,
  client: Awaited<ReturnType<typeof createDeepLinkInboxClient>>,
) {
  const reply = await client.claimNext();
  assert.equal(reply.status, "claimed");
  if (reply.status !== "claimed") throw new Error("fixture queue empty");
  assert.ok(f.entries.find((e) => e.token === reply.deliveryToken));
  return reply;
}
const code = (expected: string) => (error: unknown) =>
  error instanceof DeepLinkInboxError && error.code === expected;

test("missing native provider/method/capability is unsupported, never legacy fallback", async () => {
  const f = fixture();
  await assert.rejects(
    f.makeClient({ binding: undefined }),
    code("unsupported"),
  );
  await assert.rejects(
    f.makeClient({
      binding: { ...f.binding, markIdentityDeliveryExecuting: undefined },
    }),
    code("unsupported"),
  );
  for (const reply of [
    { ...CAPS, durableInbox: false },
    { ...CAPS, extra: true },
    { ...CAPS, protocolVersion: 2 },
    {},
  ]) {
    f.after.getCapabilities = () => reply;
    await assert.rejects(f.makeClient(), code("unsupported"));
  }
  assert.equal(
    f.calls.some((c) => c.method !== "getCapabilities"),
    false,
  );
});
test("current context requires explicit ready, no cleanup and actual native ASCII identity contract", async () => {
  for (const account of ["user@example.com", "用户", " A", "A ", "A\n"]) {
    const f = fixture();
    f.setAccount(account);
    await assert.rejects(f.makeClient(), code("stale-context"));
    assert.equal(f.calls.length, 0);
  }
  const f = fixture();
  f.setCleanup(true);
  await assert.rejects(f.makeClient(), code("stale-context"));
  f.setCleanup(false);
  f.setReady(false);
  await assert.rejects(f.makeClient(), code("stale-context"));
});
test("serial native queue consumes each initial grant before download; register→install→mark→execute→Ready ACK", async () => {
  const f = fixture();
  f.enqueue();
  const { coordinator } = await f.coordinator();
  const result = await coordinator.wake();
  assert.equal(result.status, "idle");
  assert.equal(result.ready, 1);
  assert.deepEqual(f.trace.slice(1), [
    "consumeIdentityDeliveryHandoff",
    "claimNext",
    "consume",
    "prepare:token1:initial",
    "registerIdentityDeliverySession",
    "install:token1",
    "markIdentityDeliveryExecuting",
    "execute:token1",
    "ack",
    "claimNext",
  ]);
  assert.equal(f.entries[0]?.dispatches, 1);
  assert.equal(f.entries[0]?.executions, 1);
  assert.equal(f.entries[0]?.outcome, "module-ready");
  coordinator.dispose();
});
test("multiple/coalesced wakes preserve native events and same URI new tokens, never a single URL slot", async () => {
  const f = fixture();
  const entered = deferred<void>(),
    release = deferred<void>();
  f.enqueue();
  const { coordinator } = await f.coordinator({
    prepare: async (delivery) => {
      entered.resolve();
      await release.promise;
      return { mode: "handoff", handoff: f.handoff(delivery.link), value: "x" };
    },
  });
  const first = coordinator.wake();
  await entered.promise;
  f.enqueue("token2");
  f.enqueue("token3");
  const second = coordinator.wake();
  const third = coordinator.wake();
  release.resolve();
  const results = await Promise.all([first, second, third]);
  assert.ok(results.every((r) => r.status === "waiting-reload"));
  assert.equal(f.entries.length, 3);
  assert.equal(f.entries[1]?.state, "pending");
  assert.equal(f.entries[2]?.state, "pending");
  assert.equal(f.trace.filter((s) => s === "reload").length, 1);
  assert.equal(f.calls.filter((c) => c.method === "ack").length, 0);
  coordinator.dispose();
});
test("normal refresh during native grant/Host awaits keeps first grant and captures latest revision for next operations", async () => {
  const f = fixture();
  f.enqueue();
  f.after.consume = (reply) => {
    f.refresh();
    return reply;
  };
  const { coordinator } = await f.coordinator({
    install: async () => {
      f.refresh();
    },
  });
  const result = await coordinator.wake();
  assert.equal(result.ready, 1);
  const revision = (method: Method) =>
    (f.calls.find((c) => c.method === method)?.input as DeepLinkCurrent).fence
      .revision;
  assert.equal(revision("consume"), 8);
  assert.equal(revision("registerIdentityDeliverySession"), 9);
  assert.equal(revision("markIdentityDeliveryExecuting"), 10);
  assert.equal(revision("ack"), 10);
  assert.equal(f.entries[0]?.executions, 1);
  coordinator.dispose();
});
test("ready can only follow actual injected onReady callback, not install or handoff acceptance", async () => {
  const f = fixture();
  f.enqueue();
  const entered = deferred<void>(),
    ready = deferred<Readonly<{ status: "module-ready" }>>();
  const { coordinator } = await f.coordinator({
    execute: async () => {
      entered.resolve();
      return ready.promise;
    },
  });
  const running = coordinator.wake();
  await entered.promise;
  assert.equal(
    f.calls.some((c) => c.method === "ack"),
    false,
  );
  assert.equal(coordinator.snapshot().ready, 0);
  ready.resolve({ status: "module-ready" });
  assert.equal((await running).ready, 1);
  coordinator.dispose();
});
test("cold handoff resumes the same logical attempt with new exact claim, no second initial consume", async () => {
  const f = fixture();
  const entry = f.enqueue();
  const first = await f.coordinator({
    prepare: async (delivery) => ({
      mode: "handoff",
      handoff: f.handoff(delivery.link),
      value: "x",
    }),
  });
  assert.equal((await first.coordinator.wake()).status, "waiting-reload");
  first.coordinator.dispose();
  first.client.dispose();
  const oldClaim = entry.claimId;
  f.cold();
  const second = await f.coordinator();
  const result = await second.coordinator.wake();
  assert.equal(result.initialDispatched, 0);
  assert.equal(result.resumed, 1);
  assert.equal(result.ready, 1);
  assert.notEqual(entry.claimId, oldClaim);
  assert.equal(entry.dispatches, 1);
  assert.equal(entry.executions, 1);
  assert.equal(f.calls.filter((c) => c.method === "consume").length, 1);
  const mark = [...f.calls]
    .reverse()
    .find((c) => c.method === "markIdentityDeliveryExecuting")
    ?.input as DeepLinkCurrent & DeepLinkAttempt;
  assert.equal(mark.logicalAttemptId, entry.token);
  assert.equal(mark.claimId, entry.claimId);
  assert.equal(mark.fence.realmId, "realm2");
  second.coordinator.dispose();
});
test("same URI second OS token cannot reuse old active execution; known old-realm occupancy hands off B without B marker", async () => {
  const f = fixture();
  f.enqueue("A");
  const first = await f.coordinator();
  await first.coordinator.wake();
  const secondEntry = f.enqueue("B");
  const result = await first.coordinator.wake();
  assert.equal(result.status, "waiting-reload");
  assert.equal(secondEntry.executions, 0);
  assert.equal(secondEntry.boundary, undefined);
  assert.equal(f.trace.includes("execute:B"), false);
  assert.equal(secondEntry.state, "handoff-persisted");
  assert.equal(f.trace.filter((s) => s === "prepare:B:initial").length, 1);
  first.coordinator.dispose();
  first.client.dispose();
  f.cold();
  const second = await f.coordinator();
  assert.equal((await second.coordinator.wake()).ready, 1);
  assert.equal(secondEntry.executions, 1);
  assert.equal(secondEntry.dispatches, 1);
  second.coordinator.dispose();
});
test("consume replay false never downloads/installs/executes; malformed true replay cannot mint second grant", async () => {
  const f = fixture();
  const entry = f.enqueue();
  entry.dispatches = 1;
  const { coordinator } = await f.coordinator();
  const result = await coordinator.wake();
  assert.equal(result.ready, 0);
  assert.equal(
    f.trace.some((s) => s.startsWith("prepare:")),
    false,
  );
  assert.equal(entry.executions, 0);
  coordinator.dispose();
  const g = fixture();
  g.enqueue();
  const client = await g.makeClient(),
    claim = await claimed(g, client),
    a = ref(claim);
  await client.consume({ deliveryToken: a.deliveryToken, claimId: a.claimId });
  g.after.consume = (reply) => ({
    ...(reply as object),
    status: "dispatch-granted",
    firstDispatch: true,
  });
  await assert.rejects(
    client.consume({ deliveryToken: a.deliveryToken, claimId: a.claimId }),
    code("outcome-unknown"),
  );
  client.dispose();
});
test("execution marker reply loss/replay cannot execute or create same-token handoff", async () => {
  const f = fixture();
  const entry = f.enqueue();
  f.after.markIdentityDeliveryExecuting = () => {
    throw new Error("PRIVATE-MARKER lost bridge reply");
  };
  const { coordinator } = await f.coordinator();
  const result = await coordinator.wake();
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "outcome-unknown");
  assert.equal(entry.executions, 1);
  assert.equal(
    f.trace.some((s) => s.startsWith("execute:")),
    false,
  );
  assert.equal(
    f.calls.some((c) => c.method === "registerIdentityDeliveryHandoff"),
    false,
  );
  assert.equal(entry.outcome, "outcome-unknown");
  assert.equal(JSON.stringify(result).includes("PRIVATE-MARKER"), false);
  coordinator.dispose();
});
test("native execution already-boundary receipt returns no new execution grant", async () => {
  const f = fixture();
  f.enqueue();
  f.after.markIdentityDeliveryExecuting = (reply) => ({
    ...(reply as object),
    status: "already-execution-boundary",
    firstExecution: false,
  });
  const { coordinator } = await f.coordinator();
  assert.equal((await coordinator.wake()).ready, 0);
  assert.equal(
    f.trace.some((s) => s.startsWith("execute:")),
    false,
  );
  assert.equal(
    f.calls.some((c) => c.method === "registerIdentityDeliveryHandoff"),
    false,
  );
  coordinator.dispose();
});
test("unknown native initial consume preserves native fact and never retries open", async () => {
  const f = fixture();
  const entry = f.enqueue();
  f.after.consume = () => {
    throw new Error(LINK);
  };
  const { coordinator } = await f.coordinator();
  const result = await coordinator.wake();
  assert.equal(result.status, "blocked");
  assert.equal(entry.dispatches, 1);
  assert.equal(entry.executions, 0);
  await coordinator.wake();
  assert.equal(entry.dispatches, 1);
  assert.equal(
    f.trace.some((s) => s.startsWith("prepare:")),
    false,
  );
  assert.equal(
    JSON.stringify(coordinator.snapshot()).includes("PRIVATE-MARKER"),
    false,
  );
  coordinator.dispose();
});
test("abort/unmount after durable handoff never clears or cross-identity ACKs it", async () => {
  const f = fixture();
  const entry = f.enqueue(),
    stop = new AbortController();
  f.after.registerIdentityDeliveryHandoff = (reply) => {
    stop.abort();
    return reply;
  };
  const { coordinator } = await f.coordinator({
    signal: stop.signal,
    prepare: async (d) => ({
      mode: "handoff",
      handoff: f.handoff(d.link),
      value: "x",
    }),
  });
  await coordinator.wake();
  coordinator.dispose();
  assert.equal(entry.state, "handoff-persisted");
  assert.equal(
    f.calls.some(
      (c) => c.method === "ack" || c.method === "clearIdentityDeliveryHandoff",
    ),
    false,
  );
  assert.equal(f.trace.includes("reload"), false);
});
test("identity/realm invalidation during Host prepare blocks stale install/exec/ACK even if source forgets abort", async () => {
  const f = fixture();
  f.enqueue();
  const entered = deferred<void>(),
    release = deferred<void>();
  const { coordinator } = await f.coordinator({
    prepare: async (d) => {
      entered.resolve();
      await release.promise;
      return { mode: "execute", handoff: f.handoff(d.link), value: "x" };
    },
  });
  const running = coordinator.wake();
  await entered.promise;
  f.setAccount("B");
  release.resolve();
  assert.equal((await running).status, "blocked");
  assert.equal(
    f.calls.some(
      (c) =>
        c.method === "registerIdentityDeliverySession" || c.method === "ack",
    ),
    false,
  );
  coordinator.dispose();
});
test("unmount during actual Ready wait does not ACK late result or cancel persistent facts", async () => {
  const f = fixture();
  const entry = f.enqueue(),
    entered = deferred<void>(),
    ready = deferred<Readonly<{ status: "module-ready" }>>();
  const { coordinator } = await f.coordinator({
    execute: async () => {
      entered.resolve();
      return ready.promise;
    },
  });
  const running = coordinator.wake();
  await entered.promise;
  coordinator.dispose();
  await running;
  ready.resolve({ status: "module-ready" });
  await settle();
  assert.equal(entry.state, "execution-boundary");
  assert.equal(
    f.calls.some(
      (c) => c.method === "ack" || c.method === "clearIdentityDeliveryHandoff",
    ),
    false,
  );
});
test("callback timeout cannot turn a late Ready into healthy ACK", async () => {
  const f = fixture();
  f.enqueue();
  const late = deferred<Readonly<{ status: "module-ready" }>>();
  const { coordinator } = await f.coordinator({
    callbackTimeoutMs: 5,
    execute: async () => late.promise,
  });
  const result = await coordinator.wake();
  assert.equal(result.code, "timeout");
  assert.equal(result.ready, 0);
  late.resolve({ status: "module-ready" });
  await settle();
  assert.equal(f.calls.filter((c) => c.method === "ack").length, 1);
  assert.equal(f.entries[0]?.outcome, "outcome-unknown");
  coordinator.dispose();
});
test("terminal private entries are released, >128 deliveries keep working; old refs cannot be reused", async () => {
  const f = fixture();
  const client = await f.makeClient();
  let first: DeepLinkAttempt | undefined;
  for (let n = 0; n < 140; n++) {
    f.enqueue(`t${n}`);
    const c = await claimed(f, client),
      a = ref(c);
    first ??= a;
    await client.consume({
      deliveryToken: a.deliveryToken,
      claimId: a.claimId,
    });
    await client.ack(a, "rejected");
  }
  const count = f.calls.length;
  assert.ok(first);
  await assert.rejects(
    client.markExecuting(first, scope),
    code("invalid-protocol"),
  );
  assert.equal(f.calls.length, count);
  client.dispose();
  await assert.rejects(client.claimNext(), code("disposed"));
});
test("strict claim/current/expiry decoding rejects malformed private responses before consume", async () => {
  const mutations: ((r: Record<string, unknown>) => unknown)[] = [
    (r) => ({ ...r, extra: true }),
    (r) => {
      delete r.owner;
      return r;
    },
    (r) => ({ ...r, fence: { ...(r.fence as object), revision: 99 } }),
    (r) => ({ ...r, identity: { ...(r.identity as object), accountId: "B" } }),
    (r) => ({ ...r, expiresAt: NOW }),
    (r) => ({ ...r, receivedAt: NOW + 1 }),
    (r) => ({ ...r, expiresAt: NOW + 900001 }),
    (r) => ({ ...r, link: LINK + "&url=https%3A%2F%2Fevil.example" }),
    (r) => ({
      ...r,
      link:
        "foundation-debug://session?url=" +
        encodeURIComponent("https://evil.example/session"),
    }),
  ];
  for (const mutate of mutations) {
    const f = fixture();
    f.enqueue();
    f.after.claimNext = (reply) => mutate(reply as Record<string, unknown>);
    const { coordinator } = await f.coordinator();
    assert.equal((await coordinator.wake()).status, "blocked");
    assert.equal(
      f.calls.some((c) => c.method === "consume"),
      false,
    );
    assert.equal(
      f.trace.some((s) => s.startsWith("prepare:")),
      false,
    );
    coordinator.dispose();
  }
});
test("all mutating operation receipts reject mismatched owner/claim/attempt/scope and unknown fields", async () => {
  const cases: [Method, (r: Record<string, unknown>) => unknown][] = [
    ["consume", (r) => ({ ...r, claimId: "wrong" })],
    ["consume", (r) => ({ ...r, logicalAttemptId: "other" })],
    [
      "registerIdentityDeliverySession",
      (r) => ({ ...r, namespace: "debug/other/demo_a" }),
    ],
    ["markIdentityDeliveryExecuting", (r) => ({ ...r, firstExecution: false })],
    ["ack", (r) => ({ ...r, outcome: "rejected" })],
  ];
  for (const [method, mutate] of cases) {
    const f = fixture();
    f.enqueue();
    f.after[method] = (reply) => mutate(reply as Record<string, unknown>);
    const { coordinator } = await f.coordinator();
    const result = await coordinator.wake();
    assert.equal(result.ready, 0);
    assert.equal(result.status, "blocked");
    if (method !== "ack")
      assert.equal(
        f.trace.some((s) => s.startsWith("execute:")),
        false,
      );
    coordinator.dispose();
  }
});
test("handoff persistence/reload errors preserve exact native journal, never module-ready ACK", async () => {
  const f = fixture();
  const entry = f.enqueue();
  f.after.registerIdentityDeliveryHandoff = () => {
    throw new Error(LINK);
  };
  const { coordinator } = await f.coordinator({
    prepare: async (d) => ({
      mode: "handoff",
      handoff: f.handoff(d.link),
      value: "x",
    }),
  });
  assert.equal((await coordinator.wake()).ready, 0);
  assert.equal(entry.state, "handoff-persisted");
  assert.equal(
    f.calls.some(
      (c) => c.method === "ack" || c.method === "clearIdentityDeliveryHandoff",
    ),
    false,
  );
  coordinator.dispose();
});
test("cold handoff exact attempt/current/digest checks reject fabricated migration before Host callback", async () => {
  for (const mutate of [
    (r: Record<string, unknown>) => ({
      ...r,
      delivery: { ...(r.delivery as object), logicalAttemptId: "other" },
    }),
    (r: Record<string, unknown>) => ({
      ...r,
      delivery: {
        ...(r.delivery as object),
        owner: { moduleId: "host", sessionId: "old" },
      },
    }),
    (r: Record<string, unknown>) => ({
      ...r,
      handoff: { ...(r.handoff as object), digest: "a".repeat(64) },
    }),
  ]) {
    const f = fixture();
    const e = f.enqueue();
    e.state = "handoff-persisted";
    e.dispatches = 1;
    e.handoff = f.handoff();
    f.after.consumeIdentityDeliveryHandoff = (reply) =>
      mutate(reply as Record<string, unknown>);
    const { coordinator } = await f.coordinator();
    assert.equal((await coordinator.wake()).status, "blocked");
    assert.equal(
      f.trace.some((s) => s.startsWith("prepare:")),
      false,
    );
    assert.equal(
      f.calls.some((c) => c.method === "consume"),
      false,
    );
    coordinator.dispose();
  }
});
test("revision regression and expired identity invalidate context without sending native mutations", async () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => f.regress(),
    (f: ReturnType<typeof fixture>) => f.expire(),
    (f: ReturnType<typeof fixture>) => f.abort(),
    (f: ReturnType<typeof fixture>) => f.cold(),
  ]) {
    const f = fixture();
    f.enqueue();
    const client = await f.makeClient(),
      count = f.calls.length;
    change(f);
    await assert.rejects(
      client.claimNext(),
      (error) => error instanceof DeepLinkInboxError,
    );
    assert.equal(f.calls.length, count);
    client.dispose();
  }
});

test("one wake continues bounded batches until native empty, including >32 persistent replay observations", async () => {
  const f = fixture();
  for (let n = 0; n < 35; n++) f.enqueue(`queued-${n}`).dispatches = 1;
  const { coordinator } = await f.coordinator({ maxPerWake: 8 });
  const result = await coordinator.wake();
  assert.equal(result.status, "idle");
  assert.equal(result.more, false);
  assert.equal(result.unknown, 35);
  assert.equal(
    f.entries.some((e) => e.state === "pending"),
    false,
  );
  assert.equal(f.calls.filter((c) => c.method === "claimNext").length, 36);
  assert.equal(
    f.calls.some((c) => c.method === "ack"),
    false,
  );
  assert.equal(
    f.trace.some((s) => s.startsWith("prepare:")),
    false,
  );
  coordinator.dispose();
});
test("lost handoff registration reply locks same realm across new OS wakes without clearing native journal", async () => {
  const f = fixture();
  const first = f.enqueue("first");
  f.after.registerIdentityDeliveryHandoff = () => {
    throw new Error(LINK);
  };
  const { coordinator } = await f.coordinator({
    prepare: async (d) => ({
      mode: "handoff",
      handoff: f.handoff(d.link),
      value: "x",
    }),
  });
  const report = await coordinator.wake();
  assert.equal(report.status, "waiting-reload");
  assert.equal(report.code, "outcome-unknown");
  const second = f.enqueue("new-OS-token"),
    calls = f.calls.length;
  assert.equal((await coordinator.wake()).status, "waiting-reload");
  assert.equal(f.calls.length, calls);
  assert.equal(first.state, "handoff-persisted");
  assert.equal(second.state, "pending");
  assert.equal(
    f.trace.some((s) => s.startsWith("prepare:new-OS-token:")),
    false,
  );
  assert.equal(
    f.calls.some(
      (c) => c.method === "ack" || c.method === "clearIdentityDeliveryHandoff",
    ),
    false,
  );
  coordinator.dispose();
});
test("already-dispatched and already-execution-boundary observations never overwrite first consumer outcome", async () => {
  const f = fixture();
  const existing = f.enqueue();
  existing.dispatches = 1;
  const first = await f.coordinator();
  await first.coordinator.wake();
  assert.equal(
    f.calls.some((c) => c.method === "ack"),
    false,
  );
  assert.equal(existing.outcome, undefined);
  first.coordinator.dispose();
  const g = fixture();
  g.enqueue();
  g.after.markIdentityDeliveryExecuting = (reply) => ({
    ...(reply as object),
    status: "already-execution-boundary",
    firstExecution: false,
  });
  const second = await g.coordinator();
  await second.coordinator.wake();
  assert.equal(
    g.calls.some((c) => c.method === "ack"),
    false,
  );
  assert.equal(g.entries[0]?.outcome, undefined);
  second.coordinator.dispose();
});
test("native consume timeout or an aborted scheduled dispatch cannot download or ACK", async () => {
  const f = fixture();
  const entry = f.enqueue(),
    held = deferred<unknown>();
  f.after.consume = () => held.promise;
  const client = await f.makeClient({ timeoutMs: 5 });
  const c = await claimed(f, client);
  await assert.rejects(
    client.consume({ deliveryToken: c.deliveryToken, claimId: c.claimId }),
    code("timeout"),
  );
  held.resolve({ invalid: LINK });
  await settle();
  assert.equal(entry.dispatches, 1);
  assert.equal(entry.executions, 0);
  assert.equal(
    f.calls.some((call) => call.method === "ack"),
    false,
  );
  client.dispose();
  const g = fixture();
  g.enqueue();
  const other = await g.makeClient(),
    stop = new AbortController();
  stop.abort();
  const count = g.calls.length;
  await assert.rejects(
    other.claimNext({ signal: stop.signal }),
    code("cancelled"),
  );
  assert.equal(g.calls.length, count);
  other.dispose();
});
test("shared physical in-flight gate rejects concurrent consume and forged regrant after unknown reply", async () => {
  const f = fixture();
  f.enqueue();
  const client = await f.makeClient(),
    c = await claimed(f, client),
    entered = deferred<void>(),
    held = deferred<void>();
  f.before.consume = async () => {
    entered.resolve();
    await held.promise;
  };
  const first = client.consume({
    deliveryToken: c.deliveryToken,
    claimId: c.claimId,
  });
  await entered.promise;
  await assert.rejects(
    client.consume({ deliveryToken: c.deliveryToken, claimId: c.claimId }),
    code("outcome-unknown"),
  );
  held.resolve();
  assert.equal((await first).firstDispatch, true);
  assert.equal(f.calls.filter((call) => call.method === "consume").length, 1);
  client.dispose();
});
test("complete attempt input is validated before any native mutation; native errors never leak private payload", async () => {
  const f = fixture();
  f.enqueue();
  const client = await f.makeClient(),
    c = await claimed(f, client),
    a = ref(c);
  await client.consume({ deliveryToken: a.deliveryToken, claimId: a.claimId });
  const count = f.calls.length;
  await assert.rejects(
    client.registerSession(
      { deliveryToken: a.deliveryToken, claimId: a.claimId } as DeepLinkAttempt,
      scope,
    ),
    code("invalid-protocol"),
  );
  await assert.rejects(
    client.registerSession(a, { ...scope, namespace: "debug/../demo_a" }),
    code("invalid-protocol"),
  );
  assert.equal(f.calls.length, count);
  f.before.registerIdentityDeliverySession = () => {
    throw new Error(LINK);
  };
  await assert.rejects(
    client.registerSession(a, scope),
    (error) =>
      error instanceof DeepLinkInboxError &&
      error.code === "outcome-unknown" &&
      !String(error).includes("PRIVATE-MARKER"),
  );
  client.dispose();
});
test("inspect is read-only fact; explicit clear validates exact receipt and releases old claim", async () => {
  const f = fixture();
  const entry = f.enqueue();
  const client = await f.makeClient(),
    c = await claimed(f, client),
    a = ref(c);
  await client.consume({ deliveryToken: a.deliveryToken, claimId: a.claimId });
  await client.registerHandoff(a, f.handoff());
  const inspected = await client.inspect({
    deliveryToken: a.deliveryToken,
    claimId: a.claimId,
  });
  assert.equal(inspected.state, "handoff-persisted");
  assert.equal(inspected.executionBoundary, null);
  assert.equal(Object.hasOwn(inspected, "link"), false);
  f.after.clearIdentityDeliveryHandoff = (reply) => ({
    ...(reply as object),
    owner: { moduleId: "host", sessionId: "wrong" },
  });
  await assert.rejects(
    client.clearHandoff(a, sha(LINK)),
    code("invalid-protocol"),
  );
  delete f.after.clearIdentityDeliveryHandoff;
  const cleared = await client.clearHandoff(a, sha(LINK));
  assert.equal(cleared.status, "cleared");
  assert.equal(entry.outcome, "cancelled");
  const count = f.calls.length;
  await assert.rejects(
    client.inspect({ deliveryToken: a.deliveryToken, claimId: a.claimId }),
    code("invalid-protocol"),
  );
  assert.equal(f.calls.length, count);
  client.dispose();
});
test("lost terminal ACK keeps sticky outcome; opposite ACK is not sent and same outcome can recover", async () => {
  const f = fixture();
  f.enqueue();
  const client = await f.makeClient(),
    c = await claimed(f, client),
    a = ref(c);
  await client.consume({ deliveryToken: a.deliveryToken, claimId: a.claimId });
  f.after.ack = () => {
    throw new Error(LINK);
  };
  await assert.rejects(client.ack(a, "rejected"), code("outcome-unknown"));
  const count = f.calls.length;
  await assert.rejects(client.ack(a, "cancelled"), code("outcome-unknown"));
  assert.equal(f.calls.length, count);
  delete f.after.ack;
  assert.equal((await client.ack(a, "rejected")).status, "acknowledged");
  client.dispose();
});

test("natural TTL expiry releases >128 unacknowledged private claims without native ACK/clear or old-ref revival", async () => {
  const f = fixture(),
    client = await f.makeClient();
  let old: DeepLinkAttempt | undefined;
  for (let n = 0; n < 140; n++) {
    const entry = f.enqueue(`expired-${n}`);
    entry.expiresAt = f.time() + 500;
    const c = await claimed(f, client);
    old = ref(c);
    assert.equal(f.entries.filter((e) => e.expiresAt > f.time()).length, 1);
    f.advance(501);
  }
  const next = f.enqueue("after-expiry"),
    c = await claimed(f, client);
  assert.equal(c.deliveryToken, next.token);
  assert.ok(old);
  const count = f.calls.length;
  await assert.rejects(
    client.consume({ deliveryToken: old.deliveryToken, claimId: old.claimId }),
    code("invalid-protocol"),
  );
  assert.equal(f.calls.length, count);
  assert.equal(
    f.calls.some(
      (call) =>
        call.method === "ack" || call.method === "clearIdentityDeliveryHandoff",
    ),
    false,
  );
  client.dispose();
});
test("lost ACK then TTL expiry frees local capacity and consumeHandoff can GC before capacity check", async () => {
  const f = fixture(),
    client = await f.makeClient();
  f.after.ack = () => {
    throw new Error(LINK);
  };
  for (let n = 0; n < 140; n++) {
    const e = f.enqueue(`lost-ack-${n}`);
    e.expiresAt = f.time() + 500;
    const c = await claimed(f, client),
      a = ref(c);
    await client.consume({
      deliveryToken: a.deliveryToken,
      claimId: a.claimId,
    });
    await assert.rejects(client.ack(a, "rejected"), code("outcome-unknown"));
    f.advance(501);
  }
  assert.equal((await client.consumeHandoff()).status, "empty");
  f.enqueue("live-after-lost-ack");
  assert.equal((await claimed(f, client)).deliveryToken, "live-after-lost-ack");
  assert.equal(f.calls.filter((call) => call.method === "ack").length, 140);
  assert.equal(
    f.calls.some((call) => call.method === "clearIdentityDeliveryHandoff"),
    false,
  );
  client.dispose();
});
test("expiry while native grant is in flight never executes expired delivery even when Session remains valid", async () => {
  const f = fixture(),
    entry = f.enqueue();
  entry.expiresAt = f.time() + 500;
  f.after.markIdentityDeliveryExecuting = (reply) => {
    f.advance(501);
    return reply;
  };
  const { coordinator } = await f.coordinator({
    prepare: async (d) => ({
      mode: "execute",
      handoff: { ...f.handoff(d.link), expiresAt: entry.expiresAt },
      value: "x",
    }),
  });
  const result = await coordinator.wake();
  assert.equal(result.ready, 0);
  assert.equal(entry.executions, 1);
  assert.equal(
    f.trace.some((s) => s.startsWith("execute:")),
    false,
  );
  assert.equal(
    f.calls.some((c) => c.method === "ack"),
    false,
  );
  coordinator.dispose();
});
test("synchronous onState wake reentrancy remains one physical cycle and yields between observer-driven batches", async () => {
  const f = fixture();
  let depth = 0,
    maximum = 0,
    draining = 0,
    timerFired = false,
    wake: () => void = () => {};
  f.before.consumeIdentityDeliveryHandoff = async () => {
    maximum = Math.max(maximum, ++depth);
    await settle();
  };
  f.after.consumeIdentityDeliveryHandoff = (reply) => {
    depth--;
    return reply;
  };
  const { coordinator } = await f.coordinator({
    onState: (state) => {
      if (state.status === "draining" && ++draining < 5) wake();
    },
  });
  wake = () => {
    void coordinator.wake();
  };
  setTimeout(() => {
    timerFired = true;
  }, 0);
  const result = await coordinator.wake();
  assert.equal(result.status, "idle");
  assert.equal(draining, 5);
  assert.equal(timerFired, true);
  assert.equal(maximum, 1);
  assert.equal(
    f.calls.filter((c) => c.method === "consumeIdentityDeliveryHandoff").length,
    1,
  );
  coordinator.dispose();
});
test("subscribeWake may synchronously wake twice during construction without parallel native consumers", async () => {
  const f = fixture();
  let depth = 0,
    maximum = 0,
    unsubscribed = 0;
  f.before.consumeIdentityDeliveryHandoff = async () => {
    maximum = Math.max(maximum, ++depth);
    await settle();
  };
  f.after.consumeIdentityDeliveryHandoff = (reply) => {
    depth--;
    return reply;
  };
  const { coordinator } = await f.coordinator({
    subscribeWake: (wake) => {
      wake();
      wake();
      return () => {
        unsubscribed++;
      };
    },
  });
  const report = await coordinator.wake();
  assert.equal(report.status, "idle");
  assert.equal(maximum, 1);
  assert.equal(
    f.calls.filter((c) => c.method === "consumeIdentityDeliveryHandoff").length,
    1,
  );
  coordinator.dispose();
  assert.equal(unsubscribed, 1);
});
