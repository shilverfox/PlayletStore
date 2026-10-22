import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  sign,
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
  const service = createConfigService({
    dataDirectory: path.join(root, "api"),
    bootstrapToken: boot,
    signingKeyId: "review-key",
    signingPrivateKey: keys.privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString(),
    now: () => now,
  });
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
  const open = async (changes: Partial<Options> = {}) => {
    const store = createNativeConfigStore(files, {
      integrity,
      installationId: "b".repeat(32),
      enrollment: fs,
      watermark: fs.watermark,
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
test("independent review: offline cold restore re-verifies signed cache, expiry disables every business module but recovery survives, higher valid revision clears kill", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  const first = await f.open();
  await first.refresh();
  first.dispose();
  const before = f.checks();
  let requests = 0;
  const offline = await f.open({
    transport: async () => {
      requests++;
      throw Error("offline");
    },
  });
  assert.equal(f.checks() > before, true);
  assert.equal(requests, 0);
  assert.equal(offline.snapshot().status, "cached");
  assert.equal(offline.isModuleEnabled("demo_a"), false);
  assert.equal(offline.isModuleEnabled("demo_b"), true);
  await assert.rejects(offline.refresh(), /transport-unavailable/);
  assert.equal(offline.isModuleEnabled("demo_a"), false);
  assert.equal(offline.isModuleEnabled("host-recovery"), true);
  f.setTime(110000);
  assert.equal(offline.snapshot().status, "expired");
  assert.equal(offline.isModuleEnabled("demo_b"), false);
  assert.equal(offline.isModuleEnabled("host-recovery"), true);
  const expired = await f.open({
    transport: async () => {
      throw Error("offline");
    },
  });
  assert.equal(expired.snapshot().status, "expired");
  assert.equal(expired.snapshot().revision, 1);
  assert.equal(expired.isModuleEnabled("demo_a"), false);
  assert.equal(expired.isModuleEnabled("demo_b"), false);
  assert.equal(expired.isModuleEnabled("host-recovery"), true);
  await f.publish(1, []);
  const restored = await f.open();
  assert.equal((await restored.refresh()).revision, 2);
  assert.equal(restored.isModuleEnabled("demo_a"), true);
});
test("independent review: same revision reader renewal refreshes delivery expiry while preserving signed kill and rejects same revision content change", async (t) => {
  const f = await fixture(t);
  await f.publish(0, ["demo_a"]);
  f.setToken(await f.credential("client", 1000));
  const client = await f.open();
  await client.refresh();
  assert.equal(client.snapshot().expiresAt, 101000);
  f.setTime(101000);
  assert.equal(client.snapshot().status, "expired");
  assert.equal(client.isModuleEnabled("demo_b"), false);
  f.setToken(await f.credential("client", 5000));
  assert.equal((await client.refresh()).revision, 1);
  assert.equal(client.snapshot().expiresAt, 106000);
  assert.equal(client.isModuleEnabled("demo_a"), false);
  assert.equal(client.isModuleEnabled("demo_b"), true);
  const raw = (await f.current()) as SignedConfig;
  const payload = {
    ...raw.payload,
    config: { ...raw.payload.config, disabledModules: [] },
  };
  const hostile = {
    payload,
    signature: {
      ...raw.signature,
      value: sign(
        "sha256",
        Buffer.from(canonical(payload)),
        f.keys.privateKey,
      ).toString("base64"),
    },
  };
  const change = await f.open({ transport: async () => hostile });
  await assert.rejects(change.refresh(), /revision-conflict/);
  assert.equal(change.snapshot().revision, 1);
  assert.equal(change.isModuleEnabled("demo_a"), false);
  f.setTime(109000);
  f.setToken(await f.credential("client", 5000));
  const last = (await f.current()) as SignedConfig;
  assert.equal(last.payload.expiresAt, 110000);
  assert.equal(last.payload.revision, 1);
});
test("independent review: fresh secure floor rejects whole old authentic sealed file and keeps module kill closed offline", async (t) => {
  const f = await fixture(t);
  await f.publish(0, []);
  const original = await f.open();
  await original.refresh();
  const file = `pointers/configs/${original.scopeKey}.json`,
    backup = await f.fs.readText(file);
  assert.ok(backup);
  original.dispose();
  await f.publish(1, ["demo_a"]);
  const killed = await f.open();
  await killed.refresh();
  assert.equal(killed.snapshot().revision, 2);
  assert.equal(killed.isModuleEnabled("demo_a"), false);
  killed.dispose();
  // This is the WHOLE authentic earlier body+seal, not modified JSON or a bad signature.
  await f.fs.writeTextAtomic(file, backup);
  let requests = 0;
  const cold = await f.open({
    transport: async () => {
      requests++;
      throw Error("offline");
    },
  });
  assert.equal(requests, 0);
  assert.equal(cold.snapshot().status, "storage-error");
  assert.equal(cold.isModuleEnabled("demo_a"), false);
  assert.equal(cold.isModuleEnabled("demo_b"), false);
  assert.equal(cold.isModuleEnabled("host-recovery"), true);
  // Untrusted cache cannot be silently overwritten even by a current online response.
  const online = await f.open();
  await assert.rejects(online.refresh(), /untrusted-cache/);
  assert.equal(online.isModuleEnabled("demo_a"), false);
});
