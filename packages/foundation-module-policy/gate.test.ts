import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import {
  createConfigClient,
  canonical,
} from "../foundation-config/src/index.ts";
import { declaration } from "../foundation-config/src/schema.ts";
import type {
  ConfigStore,
  Snapshot,
  SignedConfig,
} from "../foundation-config/src/index.ts";
import type { Scope } from "../foundation-config/src/schema.ts";
import { createModulePolicyGate, ModulePolicyError } from "./src/index.ts";
import type { Options, PolicySource } from "./src/index.ts";

const fixedScope: Scope = Object.freeze({
  appId: "app",
  environment: "development",
  channel: "internal",
  platform: "android",
  runtimeId: `android:sha256:${"a".repeat(64)}`,
  audienceId: "account-a",
});
const decl = declaration({
  features: {},
  modules: ["demo_a", "demo_b", "host-recovery"],
  protectedModules: ["host-recovery"],
});
const digest = async (text: string) =>
  createHash("sha256").update(text).digest("hex");
async function binding(s: Scope = fixedScope, d = decl) {
  return digest(
    canonical({
      domain: "foundation-config-v1",
      scope: s,
      declarationSha256: await digest(canonical(d)),
    }),
  );
}
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
function code(expected: string) {
  return (error: unknown) =>
    error instanceof ModulePolicyError &&
    error.code === expected &&
    error.message === expected;
}
async function setup(overrides: Partial<Options> = {}) {
  let value: Snapshot = {
    status: "fresh",
    revision: 1,
    features: {},
    disabledModules: [],
    scope: fixedScope,
    expiresAt: Date.now() + 60_000,
  };
  let calls = 0;
  const listeners = new Set<(value: Snapshot) => void>();
  const source: PolicySource = {
    scopeKey: await binding(),
    snapshot() {
      calls++;
      return value;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  const owner = new AbortController();
  const gate = await createModulePolicyGate({
    scope: fixedScope,
    declaration: decl,
    generation: 4,
    signal: owner.signal,
    source,
    digest,
    ...overrides,
  });
  const emit = (patch: Partial<Snapshot>) => {
    value = { ...value, ...patch };
    for (const fn of [...listeners]) fn(value);
  };
  return {
    gate,
    owner,
    source,
    emit,
    replaceSilently(patch: Partial<Snapshot>) {
      value = { ...value, ...patch };
    },
    listenerCount: () => listeners.size,
    calls: () => calls,
  };
}
const entry = { kind: "route" as const, generation: 4 };

test("binds the compiled declaration and full app/environment/channel/platform/runtime/audience scope", async () => {
  const base = await setup();
  try {
    for (const patch of [
      { appId: "other" },
      { environment: "staging" as const },
      { channel: "other" },
      { platform: "ios" as const },
      { runtimeId: "other" },
      { audienceId: "account-b" },
    ]) {
      await assert.rejects(
        createModulePolicyGate({
          scope: { ...fixedScope, ...patch },
          declaration: decl,
          generation: 4,
          signal: base.owner.signal,
          digest,
          source: base.source,
        }),
        code("scope-binding-mismatch"),
      );
    }
    await assert.rejects(
      createModulePolicyGate({
        scope: fixedScope,
        declaration: { ...decl, modules: [...decl.modules, "extra"] },
        generation: 4,
        signal: base.owner.signal,
        digest,
        source: base.source,
      }),
      code("scope-binding-mismatch"),
    );
  } finally {
    base.gate.dispose();
  }
});

test("killed required module refuses the whole signed combo before dispatch; independent B and recovery remain available", async () => {
  const x = await setup();
  let dispatched = 0;
  try {
    x.emit({ revision: 2, disabledModules: ["demo_a"] });
    assert.throws(() => {
      const p = x.gate.begin(["demo_a", "demo_b"], {
        ...entry,
        kind: "release",
      });
      void x.gate.run(p, async () => {
        dispatched++;
      });
    }, code("policy-disabled"));
    assert.equal(dispatched, 0);
    for (const id of ["demo_b", "host-recovery"]) {
      const p = x.gate.begin([id], entry);
      await x.gate.run(p, async () => {
        dispatched++;
      });
      x.gate.cancel(p);
    }
    assert.equal(dispatched, 2);
    assert.throws(
      () => x.gate.begin(["unknown"], entry),
      code("unknown-module"),
    );
  } finally {
    x.gate.dispose();
  }
});

test("kill during load promptly cancels a pending operation; late physical completion cannot obtain a mount lease", async () => {
  const x = await setup(),
    io = deferred<string>();
  let signal: AbortSignal | undefined,
    simulatedMounts = 0;
  try {
    const p = x.gate.begin(["demo_a"], entry);
    const result = x.gate
      .run(p, async (s) => {
        signal = s;
        return io.promise;
      })
      .then(() => {
        x.gate.reserveMount(p);
        simulatedMounts++;
      });
    await tick();
    x.emit({ revision: 2, disabledModules: ["demo_a"] });
    await assert.rejects(result, code("policy-disabled"));
    assert.equal(signal?.aborted, true);
    io.resolve("loaded");
    await tick();
    assert.equal(simulatedMounts, 0);
    assert.throws(() => x.gate.reserveMount(p), code("invalid-permit"));
    x.emit({ revision: 3, disabledModules: [] });
    assert.throws(() => x.gate.checkpoint(p), code("invalid-permit"));
    x.gate.cancel(x.gate.begin(["demo_a"], entry));
  } finally {
    io.resolve("done");
    x.gate.dispose();
  }
});

test("reserved view loses render eligibility if kill arrives between load/setState and actual mount acknowledgement", async () => {
  const x = await setup();
  try {
    const p = x.gate.begin(["demo_a"], entry);
    await x.gate.run(p, async () => "component");
    const lease = x.gate.reserveMount(p);
    assert.equal(x.gate.canRender(lease), true);
    assert.throws(() => x.gate.reserveMount(p), code("invalid-permit"));
    x.emit({ revision: 2, disabledModules: ["demo_a"] });
    assert.equal(x.gate.canRender(lease), false);
    assert.equal(x.gate.leaseSnapshot(lease).phase, "revoked");
    assert.throws(
      () => x.gate.confirmMounted(lease),
      code("lease-not-reserved"),
    );
    x.emit({ revision: 3, disabledModules: [] });
    assert.equal(x.gate.canRender(lease), false);
    x.gate.release(lease);
  } finally {
    x.gate.dispose();
  }
});

test("running policy kill latches restartRequired rather than claiming JS execution stopped; restoration requires a new admission", async () => {
  const x = await setup();
  try {
    const lease = x.gate.reserveMount(x.gate.begin(["demo_a"], entry));
    x.gate.confirmMounted(lease);
    x.emit({ revision: 2, disabledModules: ["demo_a"] });
    assert.equal(x.gate.canRender(lease), true);
    assert.equal(x.gate.leaseSnapshot(lease).phase, "restart-required");
    assert.deepEqual(x.gate.snapshot().restartRequiredModules, ["demo_a"]);
    assert.throws(
      () => x.gate.begin(["demo_a"], entry),
      code("policy-disabled"),
    );
    x.emit({ revision: 3, disabledModules: [] });
    assert.equal(x.gate.leaseSnapshot(lease).phase, "restart-required");
    x.gate.cancel(x.gate.begin(["demo_a"], entry));
    x.gate.release(lease);
    assert.deepEqual(x.gate.snapshot().restartRequiredModules, []);
  } finally {
    x.gate.dispose();
  }
});

test("expiry timer invalidates pending work without relying on source notifications, while recovery stays available", async () => {
  const x = await setup({ entryTimeoutMs: 1000 }),
    io = deferred<void>();
  try {
    const live = x.gate.reserveMount(x.gate.begin(["demo_b"], entry));
    x.gate.confirmMounted(live);
    x.emit({ expiresAt: Date.now() + 60 });
    const p = x.gate.begin(["demo_a"], entry),
      result = x.gate.run(p, () => io.promise);
    const rejected = assert.rejects(result, code("policy-unavailable"));
    await sleep(100);
    await rejected;
    assert.equal(x.gate.leaseSnapshot(live).phase, "restart-required");
    assert.throws(
      () => x.gate.begin(["demo_b"], entry),
      code("policy-unavailable"),
    );
    x.gate.cancel(x.gate.begin(["host-recovery"], entry));
    x.gate.release(live);
  } finally {
    io.resolve();
    x.gate.dispose();
  }
});

test("every checkpoint independently checks expiry and scope even if subscriptions or timers were delayed", async () => {
  let time = 1000;
  const x = await setup({ now: () => time });
  try {
    x.emit({ expiresAt: 1100 });
    const p = x.gate.begin(["demo_a"], entry);
    time = 1100;
    assert.throws(() => x.gate.checkpoint(p), code("invalid-permit"));
    x.emit({ revision: 2, expiresAt: 2000 });
    const lease = x.gate.reserveMount(x.gate.begin(["demo_a"], entry));
    x.gate.confirmMounted(lease);
    x.replaceSilently({ scope: { ...fixedScope, audienceId: "account-b" } });
    assert.equal(x.gate.canRender(lease), false);
    assert.equal(x.gate.leaseSnapshot(lease).reason, "scope-mismatch");
    x.gate.release(lease);
  } finally {
    x.gate.dispose();
  }
});

test("storage-error/defaults/rejected-without-valid-cache close business entry; valid rejected last policy keeps kills", async () => {
  const x = await setup();
  try {
    for (const status of ["defaults", "storage-error", "expired"] as const) {
      const p = x.gate.begin(["demo_a"], entry);
      x.emit({ status });
      assert.throws(() => x.gate.checkpoint(p), code("invalid-permit"));
      assert.throws(
        () => x.gate.begin(["demo_b"], entry),
        code("policy-unavailable"),
      );
      x.gate.cancel(x.gate.begin(["host-recovery"], entry));
      x.emit({ status: "fresh" });
    }
    x.emit({ status: "rejected", revision: 2, disabledModules: ["demo_a"] });
    assert.throws(
      () => x.gate.begin(["demo_a"], entry),
      code("policy-disabled"),
    );
    x.gate.cancel(x.gate.begin(["demo_b"], entry));
    x.emit({ expiresAt: null });
    assert.throws(
      () => x.gate.begin(["demo_b"], entry),
      code("policy-unavailable"),
    );
  } finally {
    x.gate.dispose();
  }
});

test("account/session disposal revokes running and pending leases and detaches source; old results and foreign generations cannot mount", async () => {
  const x = await setup(),
    io = deferred<string>();
  const y = await setup({ generation: 5 });
  try {
    const live = x.gate.reserveMount(x.gate.begin(["demo_b"], entry));
    x.gate.confirmMounted(live);
    const p = x.gate.begin(["demo_a"], entry),
      result = x.gate.run(p, () => io.promise);
    await tick();
    x.owner.abort();
    await assert.rejects(result, code("disposed"));
    assert.equal(x.listenerCount(), 0);
    assert.equal(x.gate.canRender(live), false);
    io.resolve("old component");
    await tick();
    assert.throws(() => x.gate.reserveMount(p), code("invalid-permit"));
    assert.throws(
      () => y.gate.begin(["demo_a"], entry),
      code("generation-mismatch"),
    );
    assert.throws(() => y.gate.checkpoint(p), code("invalid-permit"));
    assert.throws(() => y.gate.canRender(live), code("invalid-lease"));
    y.gate.cancel(y.gate.begin(["demo_a"], { ...entry, generation: 5 }));
    x.gate.release(live);
  } finally {
    io.resolve("done");
    x.gate.dispose();
    y.gate.dispose();
  }
});

test("external cancellation and total entry deadline persist through reserved phase; busy work cannot be overlapped or mounted", async () => {
  const x = await setup({ entryTimeoutMs: 50 }),
    io = deferred<void>(),
    external = new AbortController();
  try {
    const p = x.gate.begin(["demo_a"], { ...entry, signal: external.signal });
    const result = x.gate.run(p, () => io.promise);
    await tick();
    await assert.rejects(
      x.gate.run(p, async () => {}),
      code("entry-work-in-progress"),
    );
    assert.throws(() => x.gate.reserveMount(p), code("entry-work-in-progress"));
    external.abort();
    await assert.rejects(result, code("cancelled"));
    const lease = x.gate.reserveMount(x.gate.begin(["demo_b"], entry));
    await sleep(80);
    assert.equal(x.gate.canRender(lease), false);
    assert.equal(x.gate.leaseSnapshot(lease).reason, "timeout");
    x.gate.release(lease);
  } finally {
    io.resolve();
    x.gate.dispose();
  }
});

test("pending/lease caps include revoked unreleased handles; release frees capacity", async () => {
  const x = await setup({ maxPending: 1, maxLeases: 1 });
  try {
    const p = x.gate.begin(["demo_a"], entry);
    assert.throws(() => x.gate.begin(["demo_b"], entry), code("pending-limit"));
    const lease = x.gate.reserveMount(p);
    x.emit({ revision: 2, disabledModules: ["demo_a"] });
    const b = x.gate.begin(["demo_b"], entry);
    assert.throws(() => x.gate.reserveMount(b), code("lease-limit"));
    x.gate.release(lease);
    x.gate.release(x.gate.reserveMount(b));
    assert.equal(x.gate.snapshot().pending, 0);
    assert.equal(x.gate.snapshot().leased, 0);
  } finally {
    x.gate.dispose();
  }
});

test("cancelled physical IO retains its concurrency slot until actual settlement and cannot revive admission", async () => {
  const x = await setup({ maxWork: 1 }),
    io = deferred<void>();
  try {
    const p = x.gate.begin(["demo_a"], entry),
      job = x.gate.run(p, () => io.promise);
    await tick();
    x.gate.cancel(p);
    await assert.rejects(job, code("cancelled"));
    assert.equal(x.gate.snapshot().inFlightWork, 1);
    const next = x.gate.begin(["demo_b"], entry);
    await assert.rejects(
      x.gate.run(next, async () => {}),
      code("work-limit"),
    );
    io.resolve();
    await tick();
    assert.equal(x.gate.snapshot().inFlightWork, 0);
    assert.throws(() => x.gate.reserveMount(p), code("invalid-permit"));
    await x.gate.run(next, async () => {});
    x.gate.cancel(next);
  } finally {
    io.resolve();
    x.gate.dispose();
  }
});

test("immutable stable snapshots and isolated observer errors permit an external-store React boundary", async () => {
  const x = await setup();
  try {
    assert.equal(x.gate.snapshot(), x.gate.snapshot());
    let emissions = 0;
    const off = x.gate.subscribe(() => {
      emissions++;
      assert.equal(x.gate.snapshot(), x.gate.snapshot());
    });
    const badOff = x.gate.subscribe(() => {
      throw new Error("private provider detail");
    });
    x.emit({ revision: 2, disabledModules: ["demo_a"] });
    assert.equal(emissions, 1);
    assert.equal(Object.isFrozen(x.gate.snapshot()), true);
    assert.equal(Object.isFrozen(x.gate.snapshot().disabledModules), true);
    off();
    badOff();
    x.emit({ revision: 3, disabledModules: [] });
    assert.equal(emissions, 1);
  } finally {
    x.gate.dispose();
  }
});

test("invalid/rollback snapshots fail closed and cannot disable the compiled recovery or widen unknown module access", async () => {
  const x = await setup();
  try {
    x.emit({ revision: 3, disabledModules: ["host-recovery"] });
    assert.throws(
      () => x.gate.begin(["demo_b"], entry),
      code("policy-unavailable"),
    );
    x.gate.cancel(x.gate.begin(["host-recovery"], entry));
    x.emit({ revision: 3, disabledModules: ["uncompiled"] });
    assert.throws(
      () => x.gate.begin(["demo_b"], entry),
      code("policy-unavailable"),
    );
    x.emit({ revision: 4, disabledModules: [] });
    const lease = x.gate.reserveMount(x.gate.begin(["demo_a"], entry));
    x.gate.confirmMounted(lease);
    x.emit({ revision: 2, disabledModules: [] });
    assert.throws(
      () => x.gate.begin(["demo_a"], entry),
      code("policy-regression"),
    );
    assert.equal(x.gate.canRender(lease), false);
    x.gate.release(lease);
  } finally {
    x.gate.dispose();
  }
});

test("bounded initialization/cancel and failures redact provider/work secrets and have no late dispatch", async () => {
  const base = await setup(),
    stalled = deferred<string>();
  try {
    await assert.rejects(
      createModulePolicyGate({
        scope: fixedScope,
        declaration: decl,
        source: base.source,
        generation: 4,
        signal: base.owner.signal,
        digest: () => stalled.promise,
        initTimeoutMs: 10,
      }),
      code("timeout"),
    );
    stalled.resolve("a".repeat(64));
    await tick();
    const owner = new AbortController();
    owner.abort();
    await assert.rejects(
      createModulePolicyGate({
        scope: fixedScope,
        declaration: decl,
        source: base.source,
        generation: 4,
        signal: owner.signal,
        digest,
      }),
      code("cancelled"),
    );
    let dispatched = 0;
    const p = base.gate.begin(["demo_a"], entry);
    const job = base.gate.run(p, async () => {
      dispatched++;
    });
    base.gate.dispose();
    await assert.rejects(job, code("disposed"));
    assert.equal(dispatched, 0);
    const x = await setup();
    try {
      for (const e of [
        new Error("Bearer secret"),
        new ModulePolicyError("Bearer secret"),
      ]) {
        await assert.rejects(
          x.gate.run(x.gate.begin(["demo_a"], entry), async () => {
            throw e;
          }),
          code("entry-work-failed"),
        );
      }
      assert.equal(x.gate.snapshot().pending, 0);
    } finally {
      x.gate.dispose();
    }
  } finally {
    stalled.resolve("done");
    base.gate.dispose();
  }
});

test("actual P256 verified ConfigClient adapter drives gate kill and keeps last valid kill after tampered refresh", async () => {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  let remote: unknown;
  const signed = async (
    revision: number,
    disabledModules: string[],
  ): Promise<SignedConfig> => {
    const payload = {
      schemaVersion: 1 as const,
      ...fixedScope,
      declarationSha256: await digest(canonical(decl)),
      revision,
      issuedAt: Date.now() - 10,
      expiresAt: Date.now() + 60_000,
      config: {
        features: {},
        disabledModules,
        disableMode: "new-entry-and-next-restart" as const,
      },
    };
    return {
      payload,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "key",
        value: sign(
          "sha256",
          Buffer.from(canonical(payload)),
          keys.privateKey,
        ).toString("base64"),
      },
    };
  };
  let cached: unknown = null,
    version = 0;
  const store: ConfigStore = {
    async read() {
      return cached;
    },
    async compareAndSwap(_key, expected, next) {
      if (expected !== version) return false;
      cached = next;
      version++;
      return true;
    },
  };
  const mac = (key: string, body: string) =>
    createHmac("sha256", "synthetic-test-only")
      .update(key)
      .update(body)
      .digest("hex");
  const client = await createConfigClient({
    scope: fixedScope,
    declaration: decl,
    digest,
    store,
    trustedKeyIds: ["key"],
    integrity: {
      async seal(key, body) {
        return mac(key, body);
      },
      async verify(key, body, tag) {
        return tag === mac(key, body);
      },
    },
    verifier: {
      async verify({ payload, signature }) {
        return verify(
          "sha256",
          Buffer.from(payload),
          keys.publicKey,
          Buffer.from(signature.value, "base64"),
        );
      },
    },
    transport: async () => remote,
  });
  const owner = new AbortController();
  const gate = await createModulePolicyGate({
    scope: fixedScope,
    declaration: decl,
    source: client,
    digest,
    generation: 4,
    signal: owner.signal,
  });
  try {
    assert.throws(
      () => gate.begin(["demo_a"], entry),
      code("policy-unavailable"),
    );
    remote = await signed(1, []);
    await client.refresh();
    const p = gate.begin(["demo_a"], entry);
    remote = await signed(2, ["demo_a"]);
    await client.refresh();
    assert.throws(() => gate.reserveMount(p), code("invalid-permit"));
    const good = await signed(3, []);
    remote = { ...good, payload: { ...good.payload, audienceId: "account-b" } };
    await assert.rejects(client.refresh());
    assert.equal(client.snapshot().status, "rejected");
    assert.throws(() => gate.begin(["demo_a"], entry), code("policy-disabled"));
    gate.cancel(gate.begin(["demo_b"], entry));
    gate.cancel(gate.begin(["host-recovery"], entry));
  } finally {
    gate.dispose();
    client.dispose();
  }
});
