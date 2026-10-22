import test from "node:test";
import assert from "node:assert/strict";
import {
  FencedSessionCoordinator,
  SessionV2Error,
  validatePublicSessionV2,
  CLEANUP_DOMAINS,
  type NativeSessionV2,
  type PublicSessionV2,
  type SessionV2Request,
  type SessionReceipt,
  type FencedSessionOptions,
} from "./src/fenced-v2.ts";
function fixture() {
  let n = 0;
  const trace: string[] = [];
  let state: PublicSessionV2 = {
    fence: {
      installation: "install",
      bootId: "boot",
      realmId: "realm",
      environment: "production",
      generation: 0,
      revision: 0,
    },
    accountId: null,
    phase: "anonymous",
    cleanupPending: false,
    expiresAt: null,
  };
  const receipts = new Map<string, SessionReceipt>();
  const native: NativeSessionV2 = {
    getCapabilities: async () => ({
      protocolVersion: 2,
      atomicFence: true,
      secureTombstone: true,
      operationReceipts: true,
    }),
    attach: async () => state,
    inspect: async (input) => receipts.get(input.operationId),
    execute: async (request) => {
      trace.push(request.kind);
      const previous = state;
      let generation = state.fence.generation;
      let phase = state.phase,
        cleanupPending = state.cleanupPending,
        accountId = state.accountId,
        expiresAt = state.expiresAt;
      if (request.kind === "begin") {
        generation++;
        phase = "transitioning";
        cleanupPending = true;
        accountId = null;
        expiresAt = null;
      }
      if (request.kind === "acknowledgeCleanup") cleanupPending = false;
      if (request.kind === "commit") {
        accountId = request.accountId;
        phase = accountId ? "authenticated" : "anonymous";
        expiresAt = request.credentials?.expiresAt ?? null;
      }
      if (request.kind === "commitRefresh")
        expiresAt = request.credentials.expiresAt;
      if (request.kind === "fail") {
        phase = "blocked";
        accountId = null;
        expiresAt = null;
        cleanupPending = true;
      }
      state = {
        fence: {
          ...state.fence,
          generation,
          revision: state.fence.revision + 1,
        },
        accountId,
        phase,
        cleanupPending,
        expiresAt,
      };
      const receipt: SessionReceipt = {
        operationId: request.operationId,
        status: "committed",
        code: "OK",
        state,
        ticket: "ticket",
      };
      receipts.set(request.operationId, receipt);
      return {
        receipt,
        ...(request.kind === "begin" ? { cleanupPrevious: previous } : {}),
      };
    },
  };
  const options: FencedSessionOptions = {
    native,
    bootId: "boot",
    environment: "production",
    operationId: () => `op-${++n}`,
    timeoutMs: 20,
    authProvider: {
      validate: async (x) => {
        trace.push("validate");
        return x.credentials;
      },
      refresh: async (x) => x.credentials,
    },
    cleanup: Object.fromEntries(
      CLEANUP_DOMAINS.map((domain) => [
        domain,
        async () => {
          trace.push(`clean-${domain}`);
        },
      ]),
    ) as unknown as FencedSessionOptions["cleanup"],
  };
  return {
    native,
    options,
    trace,
    receipts,
    get state() {
      return state;
    },
  };
}
const secrets = () => ({
  accessToken: "sensitive-test-access",
  refreshToken: "sensitive-test-refresh",
  expiresAt: Date.now() + 60000,
});
test("native durable begin precedes every hook, ACK and online validation precede commit; events secret-free", async (t) => {
  const f = fixture(),
    c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await c.restore();
  f.trace.length = 0;
  const events: unknown[] = [];
  c.subscribe((s) => events.push(s));
  await c.switchAccount("alice", secrets());
  assert.equal(f.trace[0], "begin");
  assert.ok(
    f.trace.indexOf("acknowledgeCleanup") > f.trace.indexOf("clean-storage"),
  );
  assert.ok(
    f.trace.indexOf("validate") > f.trace.indexOf("acknowledgeCleanup"),
  );
  assert.equal(f.trace.at(-1), "commit");
  assert.match(c.getAuthorization()!, /^Bearer /);
  assert.ok(!JSON.stringify(events).includes("sensitive-test"));
  await c.logout();
  assert.equal(c.getAuthorization(), null);
});
test("missing atomic capability fails unsupported and does not attach", async () => {
  const f = fixture();
  f.native.getCapabilities = async () => ({
    protocolVersion: 2,
    atomicFence: false,
    secureTombstone: true,
    operationReceipts: true,
  });
  await assert.rejects(
    FencedSessionCoordinator.create(f.options),
    /unsupported/,
  );
});
test("cleanup failure never validates or commits; native fail persists blocked", async (t) => {
  const f = fixture();
  f.options.cleanup.images = async () => {
    throw Error("private-token-must-not-escape");
  };
  const c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await assert.rejects(c.restore(), /cleanup-failed/);
  assert.equal(c.getAuthorization(), null);
  assert.equal(f.state.phase, "blocked");
  assert.ok(!f.trace.includes("commit"));
  assert.ok(!f.trace.includes("validate"));
});
test("unknown mutation queries operation receipt exactly once and never resends", async (t) => {
  const f = fixture();
  let executes = 0,
    inspects = 0;
  f.native.execute = () => {
    executes++;
    return new Promise(() => {});
  };
  f.native.inspect = async (input) => {
    inspects++;
    return {
      operationId: input.operationId,
      status: "pending",
      code: "OK",
      state: f.state,
      ticket: null,
    };
  };
  const c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await assert.rejects(c.restore(), /outcome-unknown/);
  assert.equal(executes, 1);
  assert.equal(inspects, 1);
  assert.equal(c.getAuthorization(), null);
  await assert.rejects(c.restore(), /outcome-unknown/);
});
test("refresh single flight and switch fences late refresh result", async (t) => {
  const f = fixture();
  const c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await c.restore();
  await c.switchAccount("alice", secrets());
  let finish!: (v: ReturnType<typeof secrets>) => void;
  let calls = 0;
  f.options.authProvider.refresh = () => {
    calls++;
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  const a = c.refresh(),
    b = c.refresh();
  assert.equal(a, b);
  await new Promise((resolve) => setTimeout(resolve, 1));
  const rejected = assert.rejects(a);
  await c.switchAccount("bob", secrets());
  finish(secrets());
  await rejected;
  assert.equal(c.snapshot().accountId, "bob");
  assert.equal(calls, 1);
  assert.equal(f.trace.filter((x) => x === "commitRefresh").length, 0);
});
test("strict public schema rejects credentials, unsafe generations and authenticated pending state", () => {
  const f = fixture();
  assert.throws(
    () => validatePublicSessionV2({ ...f.state, credentials: secrets() }),
    /invalid-protocol/,
  );
  assert.throws(
    () =>
      validatePublicSessionV2({
        ...f.state,
        fence: { ...f.state.fence, generation: Number.MAX_SAFE_INTEGER + 1 },
      }),
    /invalid-protocol/,
  );
  assert.throws(
    () =>
      validatePublicSessionV2({
        ...f.state,
        phase: "authenticated",
        accountId: "alice",
        expiresAt: Date.now() + 1000,
        cleanupPending: true,
      }),
    /invalid-protocol/,
  );
});
test("disposed coordinator never accepts late native completion", async () => {
  const f = fixture();
  const original = f.native.execute;
  let release!: () => void;
  f.native.execute = async (request: SessionV2Request) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return original(request);
  };
  const c = await FencedSessionCoordinator.create(f.options);
  const task = c.restore();
  const rejected = assert.rejects(task, /disposed/);
  c.dispose();
  release();
  await rejected;
  assert.equal(c.getAuthorization(), null);
});

test("durable identity required mode rejects absent preparation and failed preparation prevents commit", async (t) => {
  const f = fixture();
  f.options.requireDurableIdentity = true;
  await assert.rejects(
    FencedSessionCoordinator.create(f.options),
    /unsupported/,
  );
  f.options.preCommitIdentity = async () => {
    f.trace.push("prepare");
    throw Error("disk-fault");
  };
  const c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await c.restore();
  f.trace.length = 0;
  await assert.rejects(c.switchAccount("alice", secrets()));
  assert.ok(f.trace.includes("prepare"));
  assert.ok(!f.trace.includes("commit"));
  assert.equal(c.getAuthorization(), null);
});
test("durable identity prepared with post-begin generation before authenticated commit", async (t) => {
  const f = fixture();
  f.options.requireDurableIdentity = true;
  let prepared = -1;
  f.options.preCommitIdentity = async (input) => {
    assert.equal(input.accountId, "alice");
    prepared = input.fence.generation;
    f.trace.push("prepare");
  };
  const c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await c.restore();
  f.trace.length = 0;
  await c.switchAccount("alice", secrets());
  assert.equal(c.snapshot().fence.generation, prepared);
  assert.ok(f.trace.indexOf("prepare") < f.trace.indexOf("commit"));
});

test("sequential cleanup completes each domain in native ACK order; failure never runs later domains or ACKs", async (t) => {
  const f = fixture();
  f.options.cleanupMode = "sequential";
  const c = await FencedSessionCoordinator.create(f.options);
  t.after(() => c.dispose());
  await c.restore();
  assert.deepEqual(
    f.trace.filter((x) => x.startsWith("clean-")),
    CLEANUP_DOMAINS.map((x) => `clean-${x}`),
  );
  f.trace.length = 0;
  f.options.cleanup.images = async () => {
    f.trace.push("clean-images");
    throw Error("image-IO-failed");
  };
  await assert.rejects(c.switchAccount("alice", secrets()), /cleanup-failed/);
  assert.deepEqual(
    f.trace.filter((x) => x.startsWith("clean-")),
    ["clean-network", "clean-query", "clean-images"],
  );
  assert.equal(f.trace.includes("acknowledgeCleanup"), false);
  assert.equal(f.trace.includes("commit"), false);
});

test("sequential and default parallel cleanup preserve typed restart-required and persist native cleanup failure without ACK", async (t) => {
  for (const mode of ["parallel", "sequential"] as const) {
    const f = fixture();
    f.options.cleanupMode = mode;
    f.options.cleanup.debug = async () => {
      throw new SessionV2Error("restart-required");
    };
    const c = await FencedSessionCoordinator.create(f.options);
    t.after(() => c.dispose());
    await assert.rejects(
      c.restore(),
      (error: unknown) =>
        error instanceof SessionV2Error && error.code === "restart-required",
    );
    assert.equal(f.state.phase, "blocked");
    assert.equal(f.state.cleanupPending, true);
    assert.equal(f.trace.includes("acknowledgeCleanup"), false);
  }
});
