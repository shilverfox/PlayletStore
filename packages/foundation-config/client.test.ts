import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  verify,
  sign,
} from "node:crypto";
import { mkdtemp, readFile, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createConfigService } from "../../services/config-api/service.mjs";
import { createConfigClient, canonical } from "./src/index.ts";
import type { Options, Scope, ConfigStore, SignedConfig } from "./src/index.ts";
const BOOT = "b".repeat(48),
  d = {
    features: { newHome: { type: "boolean" as const, default: false } },
    modules: ["demo-a", "demo-b", "host-recovery"],
    protectedModules: ["host-recovery"],
  };
const ctx: Scope = {
  appId: "app",
  environment: "development",
  channel: "internal",
  platform: "android",
  runtimeId: "runtime-v1",
  audienceId: "account-a",
};
async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "foundation-config-")),
    keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    clients: Array<{ dispose(): void }> = [];
  let time = 100000,
    server;
  const cfg = {
    dataDirectory: path.join(directory, "api"),
    bootstrapToken: BOOT,
    signingPrivateKey: keys.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString(),
    signingKeyId: "key-v1",
    now: () => time,
  };
  const service = createConfigService(cfg);
  server = service;
  await new Promise<void>((resolve) =>
    server.server.listen(0, "127.0.0.1", resolve),
  );
  const address = server.server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const request = async (
    route: string,
    method = "GET",
    body?: unknown,
    token = BOOT,
  ) => {
    const r = await fetch(base + route, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, data: (await r.json()) as unknown };
  };
  const prefix = "/v1/apps/app/environments/development/channels/internal";
  assert.equal(
    (
      await request("/v1/apps", "POST", {
        appId: "app",
        channels: ["internal"],
        targets: [
          { platform: "android", runtimeId: "runtime-v1", declaration: d },
        ],
      })
    ).status,
    201,
  );
  const credential = async (audience: string) => {
    const result = await request(prefix + "/credentials", "POST", {
      role: "client",
      audienceId: audience,
      ttlMs: 50000,
    });
    assert.equal(result.status, 201);
    return (result.data as { token: string }).token;
  };
  const token = await credential("account-a");
  const writer = (
    await request(prefix + "/credentials", "POST", {
      role: "publisher",
      audienceId: "fixture-publisher",
      ttlMs: 50000,
    })
  ).data as { token: string };
  let queue = Promise.resolve();
  const store: ConfigStore = {
    async read(key) {
      try {
        return JSON.parse(
          await readFile(path.join(directory, key + ".json"), "utf8"),
        ) as unknown;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    compareAndSwap(key, expected, next, signal) {
      const job = queue.then(async () => {
        if (signal.aborted) return false;
        const old = await store.read(key, signal);
        const version =
          old === null
            ? 0
            : (
                JSON.parse((old as { body: string }).body) as {
                  version: number;
                }
              ).version;
        if (version !== expected || signal.aborted) return false;
        const temp = path.join(directory, key + ".tmp");
        await writeFile(temp, JSON.stringify(next));
        if (signal.aborted) {
          await rm(temp, { force: true });
          return false;
        }
        await rename(temp, path.join(directory, key + ".json"));
        return true;
      });
      queue = job.then(
        () => {},
        () => {},
      );
      return job;
    },
  };
  const seal = (key: string, body: string) =>
    createHmac("sha256", "synthetic-test-integrity-key")
      .update(key + "\0" + body)
      .digest("base64");
  const options: Options = {
    scope: ctx,
    declaration: d,
    trustedKeyIds: ["key-v1"],
    digest: async (text) => createHash("sha256").update(text).digest("hex"),
    verifier: {
      verify: async ({ payload, signature }) =>
        signature.keyId === "key-v1" &&
        verify(
          "sha256",
          Buffer.from(payload),
          keys.publicKey,
          Buffer.from(signature.value, "base64"),
        ),
    },
    integrity: {
      seal: async (key, body) => seal(key, body),
      verify: async (key, body, tag) => seal(key, body) === tag,
    },
    store,
    now: () => time,
    transport: async () => {
      const result = await request(
        prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
        "GET",
        undefined,
        token,
      );
      if (result.status !== 200) throw Error("offline-or-expired");
      return result.data;
    },
  };
  const open = async (change: Partial<Options> = {}) => {
    const client = await createConfigClient({ ...options, ...change });
    clients.push(client);
    return client;
  };
  const publish = async (
    revision: number,
    disabledModules: string[] = [],
    newHome = true,
  ) => {
    const result = await request(
      prefix + "/configs",
      "POST",
      {
        expectedRevision: revision,
        features: { newHome },
        disabledModules,
        ttlMs: 20000,
        platform: "android",
        runtimeId: "runtime-v1",
      },
      writer.token,
    );
    assert.equal(result.status, 201);
  };
  return {
    directory,
    keys,
    options,
    request,
    prefix,
    token,
    writer,
    credential,
    open,
    publish,
    store,
    seal,
    time: (value: number) => {
      time = value;
    },
    close: async () => {
      for (const c of clients) c.dispose();
      await server.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
test("real signed HTTP config persists to disk with bound seal, re-verifies on reopen, expires fail closed, and higher rollback revision can release a kill", async () => {
  const f = await setup();
  try {
    const c = await f.open();
    assert.equal(c.isModuleEnabled("demo-a"), false);
    assert.equal(c.isModuleEnabled("host-recovery"), true);
    await f.publish(0, ["demo-a"]);
    const first = await c.refresh();
    assert.equal(first.revision, 1);
    assert.equal(first.features.newHome, true);
    assert.equal(c.isModuleEnabled("demo-a"), false);
    assert.equal(c.isModuleEnabled("demo-b"), true);
    c.dispose();
    const restored = await f.open();
    assert.equal(restored.snapshot().status, "cached");
    assert.equal(restored.snapshot().revision, 1);
    assert.equal(restored.isModuleEnabled("demo-a"), false);
    const offline = await f.open({
      transport: async () => {
        throw Error("credential must not leak");
      },
    });
    await assert.rejects(offline.refresh(), /transport-unavailable/);
    assert.equal(offline.snapshot().features.newHome, true);
    f.time(121000);
    assert.equal(restored.snapshot().status, "expired");
    assert.equal(restored.snapshot().features.newHome, false);
    assert.equal(restored.isModuleEnabled("demo-b"), false);
    assert.equal(restored.isModuleEnabled("host-recovery"), true);
    await f.publish(1, [], false);
    assert.equal((await restored.refresh()).revision, 2);
    assert.equal(restored.isModuleEnabled("demo-a"), true);
    const rollback = await f.request(
      f.prefix + "/configs/rollback",
      "POST",
      {
        expectedRevision: 2,
        sourceRevision: 1,
        ttlMs: 20000,
        platform: "android",
        runtimeId: "runtime-v1",
      },
      f.writer.token,
    );
    assert.equal(rollback.status, 201);
    assert.equal((await restored.refresh()).revision, 3);
    assert.equal(restored.isModuleEnabled("demo-a"), false);
  } finally {
    await f.close();
  }
});
test("tamper, untrusted key, stale revision and same-revision content change never overwrite the last signed kill or high-water mark", async () => {
  const f = await setup();
  try {
    await f.publish(0, [], false);
    const old = (
      await f.request(
        f.prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
        "GET",
        undefined,
        f.token,
      )
    ).data;
    await f.publish(1, ["demo-a"]);
    const c = await f.open();
    await c.refresh();
    const blob = await f.store.read(c.scopeKey, new AbortController().signal);
    const errors: unknown[] = [old];
    const current = (
      await f.request(
        f.prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
        "GET",
        undefined,
        f.token,
      )
    ).data as SignedConfig;
    errors.push({
      ...current,
      payload: {
        ...current.payload,
        config: { ...current.payload.config, disabledModules: [] },
      },
    });
    errors.push({
      ...current,
      signature: { ...current.signature, keyId: "other-key" },
    });
    const changed = {
      ...current.payload,
      config: { ...current.payload.config, features: { newHome: false } },
    };
    errors.push({
      payload: changed,
      signature: {
        ...current.signature,
        value: sign(
          "sha256",
          Buffer.from(canonical(changed)),
          f.keys.privateKey,
        ).toString("base64"),
      },
    });
    for (const raw of errors) {
      const hostile = await f.open({ transport: async () => raw });
      await assert.rejects(hostile.refresh());
      assert.equal(hostile.snapshot().revision, 2);
      assert.equal(hostile.snapshot().features.newHome, false);
      assert.equal(hostile.isModuleEnabled("demo-a"), false);
      assert.deepEqual(
        await f.store.read(c.scopeKey, new AbortController().signal),
        blob,
      );
    }
  } finally {
    await f.close();
  }
});
test("credential audience and environment are signed boundaries and persisted cache/seal cannot be transplanted to another account", async () => {
  const f = await setup();
  try {
    await f.publish(0, ["demo-a"]);
    const a = await f.open();
    await a.refresh();
    const original = await f.store.read(
      a.scopeKey,
      new AbortController().signal,
    );
    const tokenB = await f.credential("account-b"),
      bScope = { ...ctx, audienceId: "account-b" };
    const signedB = (
      await f.request(
        f.prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
        "GET",
        undefined,
        tokenB,
      )
    ).data;
    const confusedA = await f.open({ transport: async () => signedB });
    await assert.rejects(confusedA.refresh(), /scope-mismatch/);
    const b = await f.open({ scope: bScope });
    assert.notEqual(a.scopeKey, b.scopeKey);
    assert.equal(b.snapshot().revision, 0);
    await writeFile(
      path.join(f.directory, b.scopeKey + ".json"),
      JSON.stringify(original),
    );
    const transplanted = await f.open({ scope: bScope });
    assert.equal(transplanted.snapshot().status, "storage-error");
    assert.equal(transplanted.isModuleEnabled("demo-b"), false);
    const stage = await f.open({ scope: { ...ctx, environment: "staging" } });
    await assert.rejects(stage.refresh(), /scope-mismatch/);
    assert.equal(stage.snapshot().revision, 0);
  } finally {
    await f.close();
  }
});
test("unsigned watermarks/kill lists and even a valid seal around a broken original signature fail closed on cache restore", async () => {
  const f = await setup();
  try {
    await f.publish(0, ["demo-a"]);
    const c = await f.open();
    await c.refresh();
    const file = path.join(f.directory, c.scopeKey + ".json"),
      blob = (await f.store.read(c.scopeKey, new AbortController().signal)) as {
        body: string;
        seal: string;
      };
    const changed = JSON.parse(blob.body) as {
      maxRevision: number;
      kills: string[];
      last: SignedConfig;
    };
    changed.maxRevision = 100;
    changed.kills = [];
    await writeFile(
      file,
      JSON.stringify({ ...blob, body: canonical(changed) }),
    );
    const bad = await f.open();
    assert.equal(bad.snapshot().status, "storage-error");
    await assert.rejects(bad.refresh(), /untrusted-cache/);
    assert.equal(bad.isModuleEnabled("demo-b"), false);
    const broken = JSON.parse(blob.body) as { last: SignedConfig };
    broken.last = {
      ...broken.last,
      signature: { ...broken.last.signature, value: "AAAA" },
    };
    const text = canonical(broken);
    await writeFile(
      file,
      JSON.stringify({ body: text, seal: f.seal(c.scopeKey, text) }),
    );
    const wrongSignature = await f.open();
    assert.equal(wrongSignature.snapshot().status, "storage-error");
  } finally {
    await f.close();
  }
});
test("concurrent persistent CAS admits one writer; disposal/timeout/cancellation retire stubborn delayed transports without account writeback", async () => {
  const f = await setup();
  try {
    await f.publish(0, ["demo-a"]);
    let arrived = 0,
      releaseBoth: () => void = () => {};
    const together = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const transport: Options["transport"] = async (input) => {
      const value = await f.options.transport(input);
      if (++arrived === 2) releaseBoth();
      await together;
      return value;
    };
    const c1 = await f.open({ transport }),
      c2 = await f.open({ transport });
    const race = await Promise.allSettled([c1.refresh(), c2.refresh()]);
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    let resolve: (value: unknown) => void = () => {};
    const pending = await f.open({
      transport: () =>
        new Promise((r) => {
          resolve = r;
        }),
    });
    const refresh = pending.refresh();
    await new Promise((r) => setTimeout(r, 10));
    pending.dispose();
    await assert.rejects(refresh, /cancelled/);
    resolve(
      (
        await f.request(
          f.prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
          "GET",
          undefined,
          f.token,
        )
      ).data,
    );
    await new Promise((r) => setTimeout(r, 10));
    assert.throws(() => pending.snapshot(), /disposed/);
    const timeout = await f.open({
      timeoutMs: 10,
      transport: () => new Promise(() => {}),
    });
    await assert.rejects(timeout.refresh(), /timeout/);
  } finally {
    await f.close();
  }
});
test("configuration expiration during verifier work is rejected before state publication", async () => {
  const f = await setup();
  try {
    await f.publish(0, ["demo-a"]);
    const c = await f.open({
      verifier: {
        verify: async (input) => {
          f.time(121000);
          return f.options.verifier.verify(input);
        },
      },
    });
    await assert.rejects(c.refresh(), /expired/);
    assert.equal(c.snapshot().revision, 0);
    assert.equal(c.isModuleEnabled("demo-a"), false);
  } finally {
    await f.close();
  }
});
test("pre-abort never dispatches or persists and does not create an unhandled cancelled promise", async () => {
  const f = await setup();
  try {
    let calls = 0;
    const c = await f.open({
        transport: async () => {
          calls++;
          return {};
        },
      }),
      controller = new AbortController();
    controller.abort();
    await assert.rejects(c.refresh({ signal: controller.signal }), /cancelled/);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(calls, 0);
    assert.equal(c.snapshot().revision, 0);
  } finally {
    await f.close();
  }
});
test("factory digest timeout and initialization abort are bounded before any config store write", async () => {
  const f = await setup();
  try {
    await assert.rejects(
      createConfigClient({
        ...f.options,
        timeoutMs: 5,
        digest: () => new Promise(() => {}),
      }),
      /timeout/,
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      createConfigClient({ ...f.options, signal: controller.signal }),
      /cancelled/,
    );
  } finally {
    await f.close();
  }
});
test("signed declaration identity cannot silently enable a module registered only in a different compiled schema", async () => {
  const f = await setup();
  try {
    await f.publish(0, []);
    const client = await f.open({
      declaration: { ...d, modules: [...d.modules, "extra-business-module"] },
    });
    await assert.rejects(client.refresh(), /declaration-mismatch/);
    assert.equal(client.isModuleEnabled("extra-business-module"), false);
    assert.equal(client.snapshot().revision, 0);
  } finally {
    await f.close();
  }
});
