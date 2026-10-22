import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  verify,
} from "node:crypto";
import { createConfigService } from "../../services/config-api/service.mjs";
import { createConfigClient, canonical } from "./src/index.ts";
import type { Options, SignedConfig, Scope } from "./src/index.ts";
import {
  createNativeConfigStore,
  type NativeConfigFiles,
} from "./src/native-storage.ts";
import { TestFiles } from "./test-files.mjs";
const declaration = {
  features: { banner: { type: "boolean" as const, default: false } },
  modules: ["demo_a", "demo_b", "host-recovery"],
  protectedModules: ["host-recovery"],
};
const fixed: Scope = {
  appId: "review-app",
  environment: "development",
  channel: "internal",
  platform: "android",
  runtimeId: "android:sha256:" + "a".repeat(64),
  audienceId: "account-review",
};
const boot = "review-bootstrap-".repeat(3),
  prefix = "/v1/apps/review-app/environments/development/channels/internal";
async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "config-review-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  let now = 100000;
  const serviceOptions = {
    dataDirectory: path.join(root, "api"),
    bootstrapToken: boot,
    signingKeyId: "review-key",
    signingPrivateKey: keys.privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString(),
    now: () => now,
  };
  let service = createConfigService(serviceOptions);
  await new Promise<void>((r) => service.server.listen(0, "127.0.0.1", r));
  t.after(() => service.close());
  const addr = service.server.address();
  assert.ok(addr && typeof addr === "object");
  const origin = `http://127.0.0.1:${addr.port}`;
  async function request(route: string, token = boot, value?: unknown) {
    const response = await fetch(origin + route, {
      method: value === undefined ? "GET" : "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });
    const data: unknown = await response.json();
    assert.equal(
      response.status,
      value === undefined ? 200 : 201,
      JSON.stringify(data),
    );
    return data;
  }
  await request("/v1/apps", boot, {
    appId: fixed.appId,
    channels: [fixed.channel],
    targets: [
      { platform: fixed.platform, runtimeId: fixed.runtimeId, declaration },
    ],
  });
  async function credential(role: "client" | "publisher", ttlMs: number) {
    const raw = await request(prefix + "/credentials", boot, {
      role,
      ttlMs,
      audienceId: fixed.audienceId,
    });
    return (raw as { token: string }).token;
  }
  const writer = await credential("publisher", 50000);
  let token = await credential("client", 20000);
  async function publish(
    expectedRevision: number,
    disabledModules: string[],
    ttlMs = 10000,
  ) {
    return request(prefix + "/configs", writer, {
      platform: fixed.platform,
      runtimeId: fixed.runtimeId,
      expectedRevision,
      ttlMs,
      features: { banner: true },
      disabledModules,
    });
  }
  async function current() {
    return request(
      prefix +
        "/configs/current?" +
        new URLSearchParams({
          platform: fixed.platform,
          runtimeId: fixed.runtimeId,
        }),
      token,
    );
  }
  const fs = new TestFiles(path.join(root, "native"));
  let seq = 0;
  const held = new Map<string, { release: () => void; done: Promise<void> }>();
  const files: NativeConfigFiles = {
    async acquireModuleLock() {
      let acquired!: () => void, release!: () => void;
      const ready = new Promise<void>((r) => {
          acquired = r;
        }),
        stop = new Promise<void>((r) => {
          release = r;
        }),
        token = String(++seq);
      const done = fs.withExclusiveLock(async () => {
        acquired();
        await stop;
      });
      held.set(token, { release, done });
      await ready;
      return token;
    },
    async releaseModuleLock(token) {
      const item = held.get(token);
      assert.ok(item);
      item.release();
      await item.done;
      held.delete(token);
    },
    readText: (p) => fs.readText(p),
    writeTextAtomic: (p, s) => fs.writeTextAtomic(p, s),
  };
  const integrity = {
    seal: async (k: string, b: string) =>
      createHmac("sha256", "review-host-test-key")
        .update(k + "\n" + b)
        .digest("base64"),
    verify: async (k: string, b: string, s: string) =>
      s === (await integrity.seal(k, b)),
  };
  let verifications = 0;
  const clients: Array<{ dispose(): void }> = [],
    stores: Array<{ dispose(): Promise<void> }> = [];
  t.after(async () => {
    clients.forEach((c) => c.dispose());
    await Promise.all(stores.map((s) => s.dispose()));
  });
  const open = async (
    changes: Partial<Options> = {},
    nativeChanges: Partial<
      import("./src/native-storage.ts").NativeConfigStoreOptions
    > = {},
  ) => {
    const store = createNativeConfigStore(files, {
      integrity,
      installationId: "b".repeat(32),
      enrollment: fs,
      watermark: fs.watermark,
      now: () => now,
      ...nativeChanges,
    });
    stores.push(store);
    const client = await createConfigClient({
      scope: fixed,
      declaration,
      trustedKeyIds: ["review-key"],
      digest: async (s) => createHash("sha256").update(s).digest("hex"),
      verifier: {
        verify: async ({ payload, signature }) => {
          verifications++;
          return verify(
            "sha256",
            Buffer.from(payload),
            keys.publicKey,
            Buffer.from(signature.value, "base64"),
          );
        },
      },
      integrity,
      store,
      transport: current,
      now: () => now,
      ...changes,
    });
    clients.push(client);
    return client;
  };
  return {
    root,
    fs,
    files,
    integrity,
    held,
    publishRaw: async (expectedRevision: number, disabledModules: string[]) => {
      const response = await fetch(origin + prefix + "/configs", {
        method: "POST",
        headers: {
          authorization: "Bearer " + writer,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          platform: fixed.platform,
          runtimeId: fixed.runtimeId,
          expectedRevision,
          ttlMs: 10000,
          features: { banner: true },
          disabledModules,
        }),
      });
      return {
        status: response.status,
        data: (await response.json()) as unknown,
      };
    },
    snapshotService: async () => {
      await service.close();
      await copyFile(
        path.join(root, "api/config.sqlite"),
        path.join(root, "backup.sqlite"),
      );
      service = createConfigService(serviceOptions);
      await new Promise<void>((r) =>
        service.server.listen(addr.port, "127.0.0.1", r),
      );
    },
    restoreServiceBackup: async () => {
      await service.close();
      await copyFile(
        path.join(root, "backup.sqlite"),
        path.join(root, "api/config.sqlite"),
      );
      await Promise.all(
        ["-wal", "-shm"].map((s) =>
          rm(path.join(root, "api/config.sqlite" + s), { force: true }),
        ),
      );
      service = createConfigService(serviceOptions);
      await new Promise<void>((r) =>
        service.server.listen(addr.port, "127.0.0.1", r),
      );
    },
    open,
    current,
    publish,
    keys,
    credential,
    setToken: (v: string) => {
      token = v;
    },
    setTime: (v: number) => {
      now = v;
    },
    checks: () => verifications,
  };
}
test("explicit online recovery repairs floor-first gap using fresh P256 policy, advancing version and preserving kill", async (t) => {
  const f = await fixture(t);
  await f.publish(0, []);
  const old = await f.open();
  await old.refresh();
  old.dispose();
  await f.publish(1, ["demo_a"]);
  const write = f.files.writeTextAtomic;
  f.files.writeTextAtomic = async () => {
    throw Error("disk failure after secure floor");
  };
  const failed = await f.open();
  await assert.rejects(failed.refresh(), /persistence-failed/);
  f.files.writeTextAtomic = write;
  const cold = await f.open();
  assert.equal(cold.snapshot().status, "storage-error");
  await assert.rejects(cold.refresh(), /untrusted-cache/);
  const recovered = await cold.recoverTrusted();
  assert.equal(recovered.status, "fresh");
  assert.equal(recovered.revision, 2);
  assert.equal(cold.isModuleEnabled("demo_a"), false);
  assert.equal(cold.isModuleEnabled("demo_b"), true);
  assert.equal(cold.isModuleEnabled("host-recovery"), true);
  assert.deepEqual(await f.fs.watermark.read(cold.scopeKey, "b".repeat(32)), {
    version: 3,
    revision: 2,
  });
  const persisted = await f.open();
  assert.equal(persisted.snapshot().status, "cached");
  assert.equal(persisted.isModuleEnabled("demo_a"), false);
});
test("missing and corrupt files recover explicitly; valid enrollment/floor are never rebuilt or cleared", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const c = await f.open();
  await c.refresh();
  const file = `pointers/configs/${c.scopeKey}.json`;
  await rm(path.join(f.root, "native", file));
  const missing = await f.open();
  assert.equal(missing.snapshot().status, "storage-error");
  await missing.recoverTrusted();
  assert.equal(missing.isModuleEnabled("demo_a"), false);
  await f.fs.writeTextAtomic(file, "broken Bearer SECRET-OLD-FILE");
  const broken = await f.open();
  await broken.recoverTrusted();
  assert.equal(broken.snapshot().revision, 1);
  assert.deepEqual(await f.fs.watermark.read(c.scopeKey, "b".repeat(32)), {
    version: 3,
    revision: 1,
  });
  let calls = 0;
  const transport = async () => {
    calls++;
    return f.current();
  };
  const missingFloor = await f.open(
    { transport },
    {
      watermark: {
        read: async () => null,
        advance: async () => {
          throw Error("must not advance");
        },
      },
    },
  );
  await assert.rejects(
    missingFloor.recoverTrusted(),
    /storage-watermark-missing/,
  );
  assert.equal(calls, 0);
  const missingMarker = await f.open(
    { transport },
    {
      enrollment: {
        isEnrolled: async () => false,
        enroll: async () => {
          throw Error("must not enroll");
        },
      },
    },
  );
  await assert.rejects(
    missingMarker.recoverTrusted(),
    /storage-enrollment-missing/,
  );
  assert.equal(calls, 0);
});
test("a real SQLite server restored to an older backup cannot lower an existing client secure floor during recovery", async (t) => {
  const f = await fixture(t);
  await f.publish(0, []);
  await f.snapshotService();
  const c = await f.open();
  await c.refresh();
  await f.publish(1, ["demo_a"]);
  await c.refresh();
  const file = `pointers/configs/${c.scopeKey}.json`;
  await f.fs.writeTextAtomic(file, "invalid");
  await f.restoreServiceBackup();
  const current = (await f.current()) as SignedConfig;
  assert.equal(current.payload.revision, 1);
  assert.equal(
    verify(
      "sha256",
      Buffer.from(canonical(current.payload)),
      f.keys.publicKey,
      Buffer.from(current.signature.value, "base64"),
    ),
    true,
  );
  const broken = await f.open();
  await assert.rejects(broken.recoverTrusted(), /stale-revision/);
  assert.equal(broken.isModuleEnabled("demo_a"), false);
  assert.equal(broken.isModuleEnabled("host-recovery"), true);
  assert.deepEqual(await f.fs.watermark.read(c.scopeKey, "b".repeat(32)), {
    version: 2,
    revision: 2,
  });
  assert.equal(await f.fs.readText(file), "invalid");
});
test("competing explicit recoveries share real OS lock and expected-floor CAS admits only one writer", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const original = await f.open();
  await original.refresh();
  await f.fs.writeTextAtomic(
    `pointers/configs/${original.scopeKey}.json`,
    "bad",
  );
  let count = 0,
    release!: () => void;
  const barrier = new Promise<void>((r) => {
    release = r;
  });
  const transport: Options["transport"] = async () => {
    const data = await f.current();
    if (++count === 2) release();
    await barrier;
    return data;
  };
  const a = await f.open({ transport }),
    b = await f.open({ transport });
  const results = await Promise.allSettled([
    a.recoverTrusted(),
    b.recoverTrusted(),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  assert.deepEqual(await f.fs.watermark.read(a.scopeKey, "b".repeat(32)), {
    version: 2,
    revision: 1,
  });
  assert.equal(f.held.size, 0);
  const healthy = await f.open();
  assert.equal(healthy.snapshot().status, "cached");
  assert.equal(healthy.isModuleEnabled("demo_a"), false);
});
test("signature/scope/expiry rejection and raw provider errors never persist or expose secrets through recovery", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const c = await f.open();
  await c.refresh();
  const file = `pointers/configs/${c.scopeKey}.json`;
  await f.fs.writeTextAtomic(file, "bad");
  const raw = (await f.current()) as SignedConfig;
  const cases = [
    { ...raw, signature: { ...raw.signature, value: "AAAAAAA=" } },
    { ...raw, payload: { ...raw.payload, audienceId: "other-account" } },
    { ...raw, payload: { ...raw.payload, expiresAt: 100000 } },
  ];
  for (const value of cases) {
    const bad = await f.open({ transport: async () => value });
    await assert.rejects(bad.recoverTrusted());
    assert.equal(bad.isModuleEnabled("demo_a"), false);
    assert.equal(await f.fs.readText(file), "bad");
  }
  const transport = await f.open({
    transport: async () => {
      throw Error("Bearer SECRET-TRANSPORT");
    },
  });
  await assert.rejects(
    transport.recoverTrusted(),
    (e) => e instanceof Error && e.message === "transport-unavailable",
  );
  const provider = await f.open(
    {},
    {
      watermark: {
        read: async () => {
          throw Error("SECRET-SECURE-FLOOR");
        },
        advance: async () => true,
      },
    },
  );
  await assert.rejects(
    provider.recoverTrusted(),
    (e) => e instanceof Error && e.message === "recovery-failed",
  );
  assert.deepEqual(await f.fs.watermark.read(c.scopeKey, "b".repeat(32)), {
    version: 1,
    revision: 1,
  });
});
test("late cancelled recovery transport cannot write a config or advance floor", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const c = await f.open();
  await c.refresh();
  const file = `pointers/configs/${c.scopeKey}.json`;
  await f.fs.writeTextAtomic(file, "bad");
  let started!: () => void, release!: (v: unknown) => void;
  const ready = new Promise<void>((r) => {
    started = r;
  });
  const delayed = await f.open({
      transport: () => {
        started();
        return new Promise((r) => {
          release = r;
        });
      },
    }),
    abort = new AbortController();
  const recovery = delayed.recoverTrusted({ signal: abort.signal });
  await ready;
  abort.abort();
  await assert.rejects(recovery, /cancelled/);
  release(await f.current());
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(await f.fs.readText(file), "bad");
  assert.deepEqual(await f.fs.watermark.read(c.scopeKey, "b".repeat(32)), {
    version: 1,
    revision: 1,
  });
  assert.equal(delayed.isModuleEnabled("demo_a"), false);
});
test("cancellation or expiry during recovery secure-floor advance never performs late file write; a subsequent trusted recovery repairs the gap", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const initial = await f.open();
  await initial.refresh();
  const file = `pointers/configs/${initial.scopeKey}.json`;
  await f.fs.writeTextAtomic(file, "bad");
  const real = f.fs.watermark;
  let started!: () => void, release!: () => void, advanceFinished!: () => void;
  const ready = new Promise<void>((r) => {
      started = r;
    }),
    wait = new Promise<void>((r) => {
      release = r;
    }),
    finished = new Promise<void>((r) => {
      advanceFinished = r;
    });
  const watermark = {
    read: real.read,
    advance: async (...args: Parameters<typeof real.advance>) => {
      started();
      await wait;
      try {
        return await real.advance(...args);
      } finally {
        advanceFinished();
      }
    },
  };
  const c = await f.open({}, { watermark }),
    abort = new AbortController(),
    pending = c.recoverTrusted({ signal: abort.signal });
  await ready;
  abort.abort();
  await assert.rejects(pending, /cancelled/);
  assert.equal(f.held.size, 1);
  release();
  await finished;
  assert.equal(await f.fs.readText(file), "bad");
  assert.deepEqual(await real.read(c.scopeKey, "b".repeat(32)), {
    version: 2,
    revision: 1,
  });
  const expire = await f.open(
    {},
    {
      watermark: {
        read: real.read,
        advance: async (...args: Parameters<typeof real.advance>) => {
          const result = await real.advance(...args);
          f.setTime(110000);
          return result;
        },
      },
    },
  );
  await assert.rejects(expire.recoverTrusted(), /expired/);
  assert.equal(await f.fs.readText(file), "bad");
  assert.deepEqual(await real.read(c.scopeKey, "b".repeat(32)), {
    version: 3,
    revision: 1,
  });
  await f.publish(1, ["demo_a"]);
  const repaired = await f.open();
  await repaired.recoverTrusted();
  assert.deepEqual(await real.read(c.scopeKey, "b".repeat(32)), {
    version: 4,
    revision: 2,
  });
  assert.equal(repaired.isModuleEnabled("demo_a"), false);
});
test("signed service immutable history rejects same-revision changed kill before recovery can trust a renewal", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const before = (await f.current()) as SignedConfig;
  const attempt = await f.publishRaw(0, []);
  assert.equal(attempt.status, 409);
  assert.deepEqual(attempt.data, { error: "revision-conflict" });
  const after = (await f.current()) as SignedConfig;
  assert.equal(after.payload.revision, before.payload.revision);
  assert.equal(after.payload.issuedAt, before.payload.issuedAt);
  assert.deepEqual(after.payload.config.disabledModules, ["demo_a"]);
  const c = await f.open();
  await c.refresh();
  await f.fs.writeTextAtomic(`pointers/configs/${c.scopeKey}.json`, "bad");
  await c.recoverTrusted();
  assert.equal(c.snapshot().revision, 1);
  assert.equal(c.isModuleEnabled("demo_a"), false);
});
test("explicit recovery is bounded, pre-abort dispatches nothing, and a missing recovery capability never triggers automatic repair", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const c = await f.open();
  await c.refresh();
  const file = `pointers/configs/${c.scopeKey}.json`;
  await f.fs.writeTextAtomic(file, "bad");
  let calls = 0;
  const slow = await f.open({
    timeoutMs: 200,
    transport: async () => {
      calls++;
      return new Promise(() => {});
    },
  });
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    slow.recoverTrusted({ signal: abort.signal }),
    /cancelled/,
  );
  assert.equal(calls, 0);
  await assert.rejects(slow.recoverTrusted(), /timeout/);
  assert.equal(calls, 1);
  assert.equal(await f.fs.readText(file), "bad");
  assert.deepEqual(await f.fs.watermark.read(c.scopeKey, "b".repeat(32)), {
    version: 1,
    revision: 1,
  });
  const unimplemented = await f.open({
    store: { read: async () => null, compareAndSwap: async () => true },
    transport: async () => {
      calls++;
      return f.current();
    },
  });
  await assert.rejects(unimplemented.recoverTrusted(), /recovery-unsupported/);
  assert.equal(calls, 1);
});
