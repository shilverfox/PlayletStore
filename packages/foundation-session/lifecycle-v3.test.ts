import test from "node:test";
import assert from "node:assert/strict";
import {
  FencedSessionCoordinator,
  LIFECYCLE_DOMAINS_V3,
} from "./src/fenced-v2.ts";
import { fixture } from "./tests/native-v3-fixture.ts";

test("V3 startup has a separate bounded budget for native recovery and enrollment", async (t) => {
  const f = fixture();
  f.options.timeoutMs = 10;
  f.options.bootstrapTimeoutMs = 200;
  const delayed =
    <T>(work: () => Promise<T>) =>
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return work();
    };
  f.native.getCapabilities = delayed(f.native.getCapabilities);
  f.native.getLifecycleCapabilitiesV3 = delayed(
    f.native.getLifecycleCapabilitiesV3,
  );
  f.native.attach = delayed(f.native.attach);
  const ensure = f.native.ensureLifecycleV3;
  f.native.ensureLifecycleV3 = async (request) => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return ensure(request);
  };
  for (const domain of Object.values(f.domains)) {
    for (const name of [
      "beginIdentityCleanupV3",
      "completeIdentityCleanupV3",
      "admitIdentityV3",
    ] as const) {
      const call = domain[name];
      domain[name] = async (request: any) => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return call(request);
      };
    }
  }
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  assert.equal(f.attaches(), 1);
  assert.deepEqual(f.trace, ["attach", "ensure"]);
  await manager.restore();
  const commits = f.trace.filter((x) => x === "commit").length;
  // A daily operation still times out under timeoutMs; startup did not enlarge it.
  f.native.execute = async () => new Promise(() => {});
  await assert.rejects(manager.restore(), /outcome-unknown|timeout/);
  assert.equal(f.trace.filter((x) => x === "commit").length, commits);
});

test("V3 timed-out enrollment inspects only the original operation with its startup budget", async () => {
  const f = fixture();
  f.options.timeoutMs = 5;
  f.options.bootstrapTimeoutMs = 35;
  let operationId: string | undefined;
  let calls = 0;
  f.native.ensureLifecycleV3 = async (request) => {
    calls++;
    operationId = request.operationId;
    return new Promise(() => {});
  };
  f.native.inspectLifecycleOperationV3 = async (request) => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(request.operationId, operationId);
    return { ...request, status: "missing", result: null };
  };
  await assert.rejects(
    FencedSessionCoordinator.createV3(f.options),
    /outcome-unknown/,
  );
  assert.equal(calls, 1);
  assert.equal(f.attaches(), 1);
  await assert.rejects(
    FencedSessionCoordinator.createV3(f.options),
    /restore-required/,
  );
  assert.equal(f.attaches(), 1);
});

test("V3 rejects invalid startup budgets before native initialization", async () => {
  for (const bootstrapTimeoutMs of [0, -1, 180001, Infinity, NaN, 1.5]) {
    const f = fixture();
    f.options.bootstrapTimeoutMs = bootstrapTimeoutMs;
    let calls = 0;
    f.native.getCapabilities = async () => {
      calls++;
      throw Error("must not initialize");
    };
    await assert.rejects(
      FencedSessionCoordinator.createV3(f.options),
      /invalid-protocol/,
    );
    assert.equal(calls, 0);
    assert.equal(f.attaches(), 0);
  }
});

test("V3 single attach ensures before begin, waits real domain phases and native ACK then admits without producers", async (t) => {
  const f = fixture();
  f.modes.delayedImage = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  assert.deepEqual(f.trace, ["attach", "ensure"]);
  assert.throws(() => manager.currentV3(), /stale-session/);
  await manager.restore();
  assert.equal(manager.currentV3().identity.accountId, null);
  assert.equal(f.attaches(), 1);
  assert(f.trace.indexOf("native-ack") > f.trace.lastIndexOf("complete-image"));
  assert(f.trace.indexOf("prepare") > f.trace.indexOf("native-ack"));
  for (const domain of LIFECYCLE_DOMAINS_V3)
    assert(f.trace.indexOf(`admit-${domain}`) < f.trace.indexOf("commit"));
  await manager.switchAccount("account", {
    accessToken: "candidate",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(manager.currentV3().identity.accountId, "account");
  assert.equal(f.prepared().credentials.accessToken, "validated-candidate");
  await manager.refresh();
  assert.equal(manager.getAuthorization(), "Bearer refreshed");
  await manager.logout();
  assert.equal(manager.snapshot().phase, "anonymous");
});

test("V3 requires all domain capabilities before attaching", async () => {
  const f = fixture();
  f.modes.capability = false;
  await assert.rejects(
    FencedSessionCoordinator.createV3(f.options),
    /unsupported/,
  );
  assert.equal(f.attaches(), 0);
  assert.equal(f.trace.includes("begin"), false);
});

test("V3 recovers a lost begin reply with its durable cleanupPrevious and never resends", async (t) => {
  const f = fixture();
  const execute = f.native.execute;
  f.native.execute = async (request) => {
    const reply = await execute(request);
    if (request.kind === "begin") throw Error("lost native begin response");
    return reply;
  };
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.restore();
  assert.equal(manager.currentV3().identity.accountId, null);
  assert.equal(f.trace.filter((x) => x === "begin").length, 1);
  assert.equal(f.trace.filter((x) => x === "inspect-business-v3").length, 1);
  assert.equal(f.trace.includes("inspect-v2"), false);
  assert(f.trace.includes("native-ack"));
  assert(f.trace.includes("commit"));
});

test("V3 retained begin replies never recover transient authenticated credentials", async (t) => {
  const f = fixture(true);
  const execute = f.native.execute;
  f.native.execute = async (request) => {
    const reply = await execute(request);
    if (request.kind === "begin") throw Error("lost restore response");
    return reply;
  };
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(manager.restore(), /restore-required/);
  assert.equal(f.trace.includes("native-ack"), true);
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(manager.snapshot().phase, "blocked");
});

test("V3 unknown, foreign or secret-bearing retained business replies block without replay", async (t) => {
  for (const mode of ["unknown", "foreign", "secret"] as const) {
    const f = fixture();
    const execute = f.native.execute;
    f.native.execute = async (request) => {
      const reply = await execute(request);
      if (request.kind === "begin") throw Error("lost begin response");
      return reply;
    };
    const inspect = f.native.inspectSessionOperationV3;
    f.native.inspectSessionOperationV3 = async (request) => {
      const response = await inspect(request);
      if (mode === "unknown")
        return { ...response, status: "unknown", result: null };
      if (mode === "foreign")
        return { ...response, operationId: "different-operation" };
      return {
        ...response,
        result: {
          ...(response.result as object),
          restoreCandidate: {
            accountId: "account",
            credentials: { accessToken: "secret" },
          },
        },
      };
    };
    const manager = await FencedSessionCoordinator.createV3(f.options);
    t.after(() => manager.dispose());
    await assert.rejects(manager.restore(), /outcome-unknown/);
    const count = f.trace.length;
    await assert.rejects(manager.logout(), /outcome-unknown/);
    assert.equal(f.trace.length, count);
    assert.equal(f.trace.filter((x) => x === "begin").length, 1);
    assert.equal(f.trace.includes("native-ack"), false);
    assert.equal(f.trace.includes("commit"), false);
  }
});

test("V3 lost ensure reply queries same operation and never adds a second attach", async (t) => {
  const f = fixture();
  f.modes.loseEnsure = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  assert.equal(f.attaches(), 1);
  assert.equal(f.trace.filter((x) => x === "ensure").length, 1);
  assert.equal(f.trace.filter((x) => x === "inspect-v3").length, 1);
  await assert.rejects(
    FencedSessionCoordinator.createV3(f.options),
    /restore-required/,
  );
  assert.equal(f.attaches(), 1);
});

test("V3 lost prepare reply is inspected without resending credentials or changing UUID", async (t) => {
  const f = fixture();
  f.modes.losePrepare = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.switchAccount("account", {
    accessToken: "candidate",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(f.trace.filter((x) => x === "prepare").length, 1);
  assert.equal(f.trace.filter((x) => x === "inspect-v3").length, 1);
  assert.equal(manager.snapshot().accountId, "account");
});

test("V3 unknown prepare cannot generate another operation or become anonymous success", async (t) => {
  const f = fixture();
  f.modes.unknownPrepare = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(
    manager.switchAccount("account", {
      accessToken: "candidate",
      expiresAt: Date.now() + 60000,
    }),
    /outcome-unknown/,
  );
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(f.trace.includes("fail"), false);
  const mutations = f.trace.length;
  await assert.rejects(manager.logout(), /outcome-unknown/);
  assert.equal(f.trace.length, mutations);
});

test("V3 restore uses first-reply-only validated secret; missing secret requires explicit reauthentication", async (t) => {
  const restored = fixture(true);
  const a = await FencedSessionCoordinator.createV3(restored.options);
  t.after(() => a.dispose());
  await a.restore();
  assert.equal(a.snapshot().accountId, "old-account");
  assert.equal(a.getAuthorization(), "Bearer validated-restore-secret");
  const missing = fixture(true);
  missing.modes.noRestoreCandidate = true;
  const b = await FencedSessionCoordinator.createV3(missing.options);
  t.after(() => b.dispose());
  await assert.rejects(b.restore(), /restore-required/);
  assert.equal(b.snapshot().phase, "blocked");
  assert.equal(missing.trace.includes("commit"), false);
  await b.switchAccount("old-account", {
    accessToken: "reauthenticated",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(b.snapshot().phase, "authenticated");
});

test("V3 pending physical cleanup never becomes a JS-only ACK", async (t) => {
  const f = fixture();
  f.modes.pendingCleanup = true;
  f.options.timeoutMs = 20;
  f.options.bootstrapTimeoutMs = 20;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(manager.restore(), /cleanup-failed/);
  assert.equal(f.trace.includes("native-ack"), false);
  assert.equal(f.trace.includes("prepare"), false);
});

test("V3 rejects unexpected secret fields and cannot commit a malformed prepare result", async (t) => {
  const f = fixture();
  f.modes.badPrepared = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(
    manager.switchAccount("account", {
      accessToken: "candidate",
      expiresAt: Date.now() + 60000,
    }),
    /invalid-protocol/,
  );
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(JSON.stringify(manager.snapshot()).includes("candidate"), false);
});

test("V3 coordinator receipt diagnostics stay bounded beyond the legacy lifetime operation quota", async (t) => {
  const f = fixture();
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  for (let i = 0; i < 1050; i++) await manager.logout();
  assert.equal(manager.snapshot().phase, "anonymous");
  assert.equal((manager as any).ids.size, 256);
  assert.equal(f.attaches(), 1);
});

test("V3 disposal while Query settles cannot send a late native ACK or candidate", async () => {
  const f = fixture();
  let release!: () => void;
  let started!: () => void;
  const entering = new Promise<void>((resolve) => {
    started = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const settle = f.options.lifecycleV3.settleQuery;
  f.options.lifecycleV3 = {
    ...f.options.lifecycleV3,
    settleQuery: async (context) => {
      started();
      await waiting;
      return settle(context);
    },
  };
  const manager = await FencedSessionCoordinator.createV3(f.options);
  const job = manager.restore();
  await entering;
  manager.dispose();
  release();
  await assert.rejects(job, /cancelled|disposed/);
  assert.equal(f.trace.includes("native-ack"), false);
  assert.equal(f.trace.includes("prepare"), false);
  assert.equal(f.trace.includes("commit"), false);
});

test("V3 factory rejects mixed legacy hooks and cannot silently create a V2 coordinator", async () => {
  const f = fixture();
  await assert.rejects(
    FencedSessionCoordinator.createV3({
      ...f.options,
      lifecycleV3: undefined,
    } as any),
    /unsupported/,
  );
  await assert.rejects(
    FencedSessionCoordinator.createV3({ ...f.options, cleanup: {} } as any),
    /invalid-protocol/,
  );
  assert.equal(f.attaches(), 0);
});

test("only the specified pre-WAL native authentication rejection permits explicit reauthentication", async (t) => {
  const f = fixture();
  f.modes.rejectPrepare = true;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await assert.rejects(
    manager.switchAccount("account", {
      accessToken: "denied",
      expiresAt: Date.now() + 60000,
    }),
    /authentication-failed/,
  );
  assert.equal(f.trace.includes("inspect-v3"), false);
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(manager.snapshot().phase, "blocked");
  f.modes.rejectPrepare = false;
  await manager.switchAccount("account", {
    accessToken: "fresh-authentication",
    expiresAt: Date.now() + 60000,
  });
  assert.equal(manager.snapshot().phase, "authenticated");
});

test("V3 known pre-WAL refresh authentication rejection revokes through real lifecycle cleanup", async (t) => {
  const f = fixture(true);
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.restore();
  f.modes.rejectRefresh = true;
  await assert.rejects(manager.refresh(), /authentication-failed/);
  assert.equal(f.trace.includes("inspect-v2"), false);
  assert.equal(manager.snapshot().phase, "anonymous");
  assert.equal(manager.currentV3().identity.accountId, null);
});

test("V3 ambiguous refresh outcome inspects the original UUID and blocks without a new revoke", async (t) => {
  const f = fixture(true);
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.restore();
  const begins = f.trace.filter((x) => x === "begin").length;
  f.modes.unknownRefresh = true;
  await assert.rejects(manager.refresh(), /authentication-failed/);
  assert.equal(f.trace.includes("inspect-business-v3"), true);
  assert.equal(f.trace.includes("inspect-v2"), false);
  assert.equal(f.trace.filter((x) => x === "begin").length, begins);
  assert.throws(() => manager.currentV3(), /outcome-unknown/);
});

test("V3 cleanup dispatches shared native transactions sequentially within each unchanged 60s call budget", async (t) => {
  const f = fixture();
  f.options.bootstrapTimeoutMs = 60000;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  let queue: Promise<unknown> = Promise.resolve();
  let outstanding = 0,
    peak = 0;
  const requests: unknown[] = [];
  for (const domain of LIFECYCLE_DOMAINS_V3) {
    for (const name of [
      "beginIdentityCleanupV3",
      "completeIdentityCleanupV3",
      "admitIdentityV3",
    ] as const) {
      const original = f.domains[domain][name];
      f.domains[domain][name] = async (request: any) => {
        requests.push(JSON.parse(JSON.stringify(request)));
        outstanding++;
        peak = Math.max(peak, outstanding);
        const work = queue.then(async () => {
          await new Promise((resolve) => setTimeout(resolve, 30000));
          return original(request);
        });
        queue = work.catch(() => {});
        try {
          return await work;
        } finally {
          outstanding--;
        }
      };
    }
  }
  let done = false;
  const restoring = manager.restore().finally(() => {
    done = true;
  });
  const checked = assert.doesNotReject(restoring);
  for (let tick = 0; tick < 40 && !done; tick++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(30000);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await checked;
  assert.equal(peak, 1);
  assert.equal(requests.length, 12);
  const binding = (r: any) =>
    JSON.stringify([r.previousIdentity, r.currentFence, r.cleanupTicket]);
  assert.equal(new Set(requests.slice(0, 8).map(binding)).size, 1);
  assert.equal(
    new Set(requests.slice(8).map((r: any) => JSON.stringify(r.candidate)))
      .size,
    1,
  );
  assert.equal(manager.snapshot().phase, "anonymous");
  assert(
    f.trace.indexOf("native-ack") > f.trace.lastIndexOf("complete-network"),
  );
});

test("V3 sequential cleanup still attempts every domain and preserves aggregate restart priority", async (t) => {
  for (const phase of [
    "beginIdentityCleanupV3",
    "completeIdentityCleanupV3",
  ] as const) {
    const f = fixture();
    const attempted: string[] = [];
    const manager = await FencedSessionCoordinator.createV3(f.options);
    t.after(() => manager.dispose());
    for (const domain of LIFECYCLE_DOMAINS_V3) {
      const original = f.domains[domain][phase];
      f.domains[domain][phase] = async (request: any) => {
        attempted.push(domain);
        if (domain === "debug") throw Error("fixture-failure");
        if (phase === "beginIdentityCleanupV3" && domain === "network")
          throw Object.assign(Error("fixture-restart"), {
            code: "restart-required",
          });
        return original(request);
      };
    }
    await assert.rejects(
      manager.restore(),
      phase === "beginIdentityCleanupV3"
        ? /restart-required/
        : /authentication-failed/,
    );
    assert.deepEqual(attempted, LIFECYCLE_DOMAINS_V3);
    assert.equal(f.trace.includes("native-ack"), false);
    assert.equal(f.trace.includes("prepare"), false);
    assert.equal(f.trace.includes("commit"), false);
  }
});

test("V3 cancellation during a dispatched cleanup never dispatches the remaining domains or ACK", async () => {
  const f = fixture();
  const manager = await FencedSessionCoordinator.createV3(f.options);
  let entered!: () => void, release!: () => void;
  const entering = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const attempts: string[] = [];
  for (const domain of LIFECYCLE_DOMAINS_V3) {
    const original = f.domains[domain].beginIdentityCleanupV3;
    f.domains[domain].beginIdentityCleanupV3 = async (request: any) => {
      attempts.push(domain);
      if (domain === "debug") {
        entered();
        await waiting;
      }
      return original(request);
    };
  }
  const rejected = assert.rejects(manager.restore(), /cancelled|disposed/);
  await entering;
  manager.dispose();
  release();
  await rejected;
  assert.deepEqual(attempts, ["debug"]);
  assert.equal(f.trace.filter((v) => v === "begin").length, 1);
  assert.equal(f.trace.includes("native-ack"), false);
  assert.equal(f.trace.includes("prepare"), false);
});

test("V3 pending physical domain is retried only with its exact cleanup binding after other domains drain", async (t) => {
  const f = fixture();
  f.modes.delayedImage = true;
  const replies: Record<string, any[]> = {};
  for (const domain of LIFECYCLE_DOMAINS_V3) {
    replies[domain] = [];
    const original = f.domains[domain].completeIdentityCleanupV3;
    f.domains[domain].completeIdentityCleanupV3 = async (request: any) => {
      replies[domain].push(JSON.parse(JSON.stringify(request)));
      if (domain === "image" && replies[domain].length === 1)
        assert.equal(f.trace.includes("native-ack"), false);
      return original(request);
    };
  }
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  await manager.restore();
  assert.deepEqual(replies.image[0], replies.image[1]);
  assert.equal(replies.image.length, 2);
  for (const domain of ["debug", "storage", "network"])
    assert.equal(replies[domain].length, 1);
  assert.equal(f.trace.filter((v) => v === "begin").length, 1);
  assert(f.trace.indexOf("native-ack") > f.trace.lastIndexOf("complete-image"));
});

test("V3 observed timeouts retain the actual cleanup/admission promise before dispatching another domain", async (t) => {
  for (const phase of [
    "beginIdentityCleanupV3",
    "completeIdentityCleanupV3",
    "admitIdentityV3",
  ] as const) {
    const f = fixture();
    f.options.bootstrapTimeoutMs = 20;
    const manager = await FencedSessionCoordinator.createV3(f.options);
    t.after(() => manager.dispose());
    let entered!: () => void, release!: () => void;
    const entering = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const actual = new Promise<void>((resolve) => {
      release = resolve;
    });
    const attempts: string[] = [];
    for (const domain of LIFECYCLE_DOMAINS_V3) {
      const original = f.domains[domain][phase];
      f.domains[domain][phase] = async (request: any) => {
        attempts.push(domain);
        if (domain === "debug") {
          entered();
          await actual;
        }
        return original(request);
      };
    }
    let finished = false;
    const rejected = assert
      .rejects(
        manager.restore(),
        phase === "beginIdentityCleanupV3" ? /cleanup-failed/ : /timeout/,
      )
      .then(() => {
        finished = true;
      });
    await entering;
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(attempts, ["debug"], phase);
    assert.equal(finished, false, phase);
    assert.equal(f.trace.includes("commit"), false);
    release();
    await rejected;
    assert.deepEqual(attempts, LIFECYCLE_DOMAINS_V3, phase);
    if (phase !== "admitIdentityV3")
      assert.equal(f.trace.includes("native-ack"), false);
    assert.equal(f.trace.includes("commit"), false);
  }
});

test("V3 candidate admission serializes shared-lock work and still attempts other domains after rejection", async (t) => {
  const f = fixture();
  const manager = await FencedSessionCoordinator.createV3(f.options);
  t.after(() => manager.dispose());
  let active = 0,
    peak = 0;
  const requests: any[] = [];
  for (const domain of LIFECYCLE_DOMAINS_V3) {
    const original = f.domains[domain].admitIdentityV3;
    f.domains[domain].admitIdentityV3 = async (request: any) => {
      requests.push(JSON.parse(JSON.stringify(request)));
      active++;
      peak = Math.max(peak, active);
      try {
        await new Promise((resolve) => setImmediate(resolve));
        if (domain === "debug") throw Error("first-admission-rejected");
        return original(request);
      } finally {
        active--;
      }
    };
  }
  await assert.rejects(manager.restore(), /authentication-failed/);
  assert.equal(peak, 1);
  assert.deepEqual(
    requests.map((r) => r.domain),
    LIFECYCLE_DOMAINS_V3,
  );
  assert.equal(
    new Set(requests.map((r) => JSON.stringify(r.candidate))).size,
    1,
  );
  assert.equal(f.trace.includes("commit"), false);
});

test("V3 cancellation after an admission observer timeout waits actual settlement without further admissions", async () => {
  const f = fixture();
  f.options.bootstrapTimeoutMs = 20;
  const manager = await FencedSessionCoordinator.createV3(f.options);
  let entered!: () => void, release!: () => void;
  const entering = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const actual = new Promise<void>((resolve) => {
    release = resolve;
  });
  const attempts: string[] = [];
  for (const domain of LIFECYCLE_DOMAINS_V3) {
    const original = f.domains[domain].admitIdentityV3;
    f.domains[domain].admitIdentityV3 = async (request: any) => {
      attempts.push(domain);
      if (domain === "debug") {
        entered();
        await actual;
      }
      return original(request);
    };
  }
  const rejected = assert.rejects(manager.restore(), /cancelled|disposed/);
  await entering;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(attempts, ["debug"]);
  manager.dispose();
  release();
  await rejected;
  assert.deepEqual(attempts, ["debug"]);
  assert.equal(f.trace.includes("commit"), false);
  assert.equal(f.trace.filter((v) => v === "begin").length, 1);
});
