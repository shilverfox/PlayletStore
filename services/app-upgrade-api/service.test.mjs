import test from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  createHash,
  createHmac,
  verify,
} from "node:crypto";
import { mkdtemp, rm, writeFile, readFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { createAppUpgradeService } from "./service.mjs";
import { createConfigService } from "../config-api/service.mjs";
import { createAppUpgradeClient } from "../../packages/foundation-app-upgrade/src/index.ts";
import { createUpgradeTransport } from "../../packages/foundation-app-upgrade/src/transport.ts";
import { canonical } from "../../packages/foundation-config/src/schema.ts";
import { upgradeDeclaration } from "../../packages/foundation-app-upgrade/src/schema.ts";
import { createNativeConfigStore } from "../../packages/foundation-config/src/native-storage.ts";
import { TestFiles } from "../../packages/foundation-config/test-files.mjs";
const BOOT = "b".repeat(48),
  runtimeId = "ios:sha256:" + "a".repeat(64),
  scope = {
    appId: "app",
    environment: "development",
    platform: "ios",
    channel: "internal",
    runtimeId,
    audienceId: "synthetic-device-a",
  };
const catalog = {
  targets: ["development", "production"].flatMap((environment) =>
    ["ios", "android"].map((platform) => ({
      id: `${environment}-${platform}`,
      appId: "app",
      binaryAppId: "com.boilerplate",
      environment,
      platform,
      channel: "internal",
      distribution: "internal",
      uri: `https://releases.example.invalid/${environment}/${platform}`,
      label: "内部安装",
    })),
  ),
  reasons: { compatibility: "需要新的原生宿主能力" },
};
const OPTIONAL = {
    minimumVersion: "1.0",
    recommendedVersion: "2",
    minimumBuild: 1,
    recommendedBuild: 2,
    targetId: "development-ios",
    reasonId: "compatibility",
  },
  MANDATORY = { ...OPTIONAL, minimumVersion: "2", minimumBuild: 2 };
const digest = async (value) =>
  createHash("sha256").update(value).digest("hex");
const integrity = {
  seal: async (key, body) =>
    createHmac("sha256", "synthetic-upgrade-only-key")
      .update(key + "\n" + body)
      .digest("base64"),
  verify: async (key, body, seal) => seal === (await integrity.seal(key, body)),
};
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "app-upgrade-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const keys = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  let now = 100000,
    service,
    base;
  const config = {
    dataDirectory: path.join(root, "service"),
    bootstrapToken: BOOT,
    signingPrivateKey: keys.privateKey,
    signingKeyId: "upgrade-key",
    catalog,
    now: () => now,
  };
  const open = async () => {
    service = await createAppUpgradeService(config);
    await new Promise((r) => service.server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${service.server.address().port}`;
  };
  await open();
  t.after(async () => service.close());
  const request = async (route, method = "GET", body, token = BOOT) => {
    const response = await fetch(base + route, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  const route = (env) => `/v1/apps/app/environments/${env}/channels/internal`;
  assert.equal(
    (
      await request("/v1/apps", "POST", {
        appId: "app",
        channels: ["internal"],
        targets: [{ platform: "ios", runtimeId }],
      })
    ).status,
    201,
  );
  const credential = async (
    role,
    audienceId = scope.audienceId,
    ttlMs = 50000,
    env = "development",
  ) => {
    const response = await request(route(env) + "/credentials", "POST", {
      role,
      audienceId,
      ttlMs,
    });
    assert.equal(response.status, 201);
    return response.body;
  };
  const writer = await credential("publisher", "synthetic-publisher"),
    reader = await credential("client");
  const publish = (expectedRevision, policy = OPTIONAL, token = writer.token) =>
    request(
      route("development") + "/upgrades",
      "POST",
      { platform: "ios", runtimeId, expectedRevision, ttlMs: 20000, policy },
      token,
    );
  const current = (token = reader.token, env = "development") =>
    request(
      route(env) +
        `/upgrades/current?platform=ios&runtimeId=${encodeURIComponent(runtimeId)}`,
      "GET",
      undefined,
      token,
    );
  const files = new TestFiles(path.join(root, "client-upgrade-namespace")),
    held = new Map();
  let lockCount = 0;
  const bindings = {
    async acquireModuleLock(name) {
      assert.match(name, /^cfg-[a-f0-9]{60}$/);
      const token = String(++lockCount);
      let acquired, release;
      const ready = new Promise((r) => {
          acquired = r;
        }),
        stop = new Promise((r) => {
          release = r;
        });
      const done = files.withExclusiveLock(async () => {
        acquired();
        await stop;
      });
      held.set(token, { release, done });
      await ready;
      return token;
    },
    async releaseModuleLock(token) {
      const lock = held.get(token);
      assert.ok(lock);
      lock.release();
      await lock.done;
      held.delete(token);
    },
    readText: (name) => files.readText(name),
    writeTextAtomic: (name, value) => files.writeTextAtomic(name, value),
  };
  const clients = [];
  t.after(() => clients.forEach((c) => c.dispose()));
  const client = async (extra = {}) => {
    const store = createNativeConfigStore(bindings, {
      integrity,
      installationId: "d".repeat(32),
      enrollment: files,
      watermark: files.watermark,
      now: () => now,
    });
    t.after(() => store.dispose());
    const transport = createUpgradeTransport({
      endpoint: base,
      allowLoopbackHttp: true,
      credentialProvider: async () => reader.token,
      request: async (input) => {
        const response = await fetch(input.uri, {
          headers: input.headers,
          signal: input.signal,
        });
        return { status: response.status, body: await response.json() };
      },
    });
    const c = await createAppUpgradeClient({
      scope,
      catalog,
      expectedHostAppId: "com.boilerplate",
      host: {
        appId: "com.boilerplate",
        platform: "ios",
        hostVersion: "1.0",
        buildId: "1",
      },
      trustedKeyIds: ["upgrade-key"],
      digest,
      integrity,
      store,
      now: () => now,
      verifier: {
        verify: async (input) =>
          verify(
            "sha256",
            Buffer.from(input.payload),
            keys.publicKey,
            Buffer.from(input.signature.value, "base64"),
          ),
      },
      transport,
      ...extra,
    });
    clients.push(c);
    return c;
  };
  return {
    root,
    keys,
    config,
    files,
    held,
    request,
    credential,
    publish,
    current,
    client,
    reader,
    writer,
    route,
    get base() {
      return base;
    },
    setTime(value) {
      now = value;
    },
    async restart() {
      await service.close();
      await open();
    },
    async stop() {
      await service.close();
    },
  };
}
test("real HTTP + SQLite + P256: old host optional→mandatory, no module download loop, OS unsupported remains blocked; restart keeps revision/credentials", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.publish(0)).status, 201);
  const envelope = (await f.current()).body;
  assert.equal(
    verify(
      "sha256",
      Buffer.from(canonical(envelope.payload)),
      f.keys.publicKey,
      Buffer.from(envelope.signature.value, "base64"),
    ),
    true,
  );
  const client = await f.client();
  await client.refresh();
  assert.equal(client.snapshot().phase, "optional");
  assert.equal(client.snapshot().policy.minimumVersion, "1.0.0");
  assert.equal((await f.publish(1, MANDATORY)).status, 201);
  await client.refresh();
  assert.equal(client.snapshot().phase, "mandatory");
  let downloads = 0;
  for (let i = 0; i < 3; i++)
    await assert.rejects(
      client.runModuleEntry(async () => {
        downloads++;
      }),
      /blocked/,
    );
  await client.open();
  assert.equal(client.snapshot().action, "unsupported");
  assert.equal(client.canEnterModules(), false);
  assert.equal(downloads, 0);
  await f.restart();
  assert.equal((await f.current()).body.payload.revision, 2);
  assert.equal((await f.publish(1)).status, 409);
});
test("real HTTP role/scope/TTL validation; remote URL, different platform/channel and incoherent thresholds cannot publish", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.publish(0, OPTIONAL, BOOT)).status, 403);
  assert.equal((await f.publish(0, OPTIONAL, f.reader.token)).status, 403);
  for (const value of [
    { ...OPTIONAL, uri: "https://evil.invalid/x" },
    { ...OPTIONAL, targetId: "development-android" },
    { ...OPTIONAL, targetId: "production-ios" },
    { ...OPTIONAL, minimumVersion: "3" },
    { ...OPTIONAL, minimumBuild: 3 },
  ])
    assert.equal((await f.publish(0, value)).status, 400);
  assert.equal((await f.publish(0)).status, 201);
  assert.equal((await f.current(f.reader.token, "production")).status, 403);
  const short = await f.credential("client", "short-lived", 1000);
  f.setTime(101001);
  assert.equal((await f.current(short.token)).status, 401);
  assert.equal(
    (
      await f.request(
        f.route("development") + "/credentials/" + f.reader.credentialId,
        "DELETE",
        {},
      )
    ).status,
    200,
  );
  assert.equal((await f.current()).status, 401);
  assert.equal(
    (
      await f.request(
        f.route("development") + "/configs",
        "POST",
        { features: {} },
        f.writer.token,
      )
    ).status,
    404,
  );
});
test("real concurrent CAS has one winner; same-revision changes reject and rollback publishes a new signed revision with audit", async (t) => {
  const f = await fixture(t);
  const results = await Promise.all([
    f.publish(0, OPTIONAL),
    f.publish(0, MANDATORY),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await f.publish(0, MANDATORY)).status, 409);
  assert.equal((await f.publish(1, MANDATORY)).status, 201);
  const rollback = await f.request(
    f.route("development") + "/upgrades/rollback",
    "POST",
    {
      platform: "ios",
      runtimeId,
      expectedRevision: 2,
      sourceRevision: 1,
      ttlMs: 20000,
    },
    f.writer.token,
  );
  assert.equal(rollback.status, 201);
  const latest = (await f.current()).body;
  assert.equal(latest.payload.revision, 3);
  assert.equal(
    verify(
      "sha256",
      Buffer.from(canonical(latest.payload)),
      f.keys.publicKey,
      Buffer.from(latest.signature.value, "base64"),
    ),
    true,
  );
  const admin = await f.credential("admin");
  const audit = await f.request(
    f.route("development") + "/audit",
    "GET",
    undefined,
    admin.token,
  );
  assert.equal(audit.status, 200);
  assert.ok(JSON.stringify(audit.body).includes("rollback"));
  assert.ok(!JSON.stringify(audit.body).includes(f.writer.token));
});
test("real filesystem/P256/independent synthetic secure floor: cached offline mandatory, expiry and legal old-file replay stay failclosed across new client", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.publish(0, OPTIONAL)).status, 201);
  const first = await f.client();
  await first.refresh();
  const pointer = `pointers/configs/${first.scopeKey}.json`,
    old = await f.files.readText(pointer);
  const c29Key = await digest(
    canonical({
      domain: "foundation-config-v1",
      scope,
      declarationSha256: await digest(canonical(upgradeDeclaration(catalog))),
    }),
  );
  assert.notEqual(first.scopeKey, c29Key);
  await f.files.writeTextAtomic(
    "pointers/configs/" + c29Key + ".json",
    "unrelated-c29-sentinel",
  );
  assert.equal((await f.publish(1, MANDATORY)).status, 201);
  await first.refresh();
  first.dispose();
  const offline = await f.client({
    transport: async () => {
      throw Error("synthetic offline");
    },
  });
  assert.equal(offline.snapshot().phase, "mandatory");
  await offline.refresh();
  assert.equal(offline.canEnterModules(), false);
  offline.dispose();
  await f.files.writeTextAtomic(pointer, old);
  const replayed = await f.client();
  assert.equal(replayed.snapshot().phase, "unavailable");
  assert.equal(replayed.snapshot().errorCode, "upgrade-storage-error");
  assert.equal(replayed.canEnterModules(), false);
  await replayed.recoverTrusted();
  assert.equal(replayed.snapshot().phase, "mandatory");
  replayed.dispose();
  f.setTime(120001);
  const expired = await f.client();
  assert.equal(expired.snapshot().phase, "unavailable");
  assert.equal(expired.canEnterModules(), false);
  assert.equal(
    await f.files.readText("pointers/configs/" + c29Key + ".json"),
    "unrelated-c29-sentinel",
  );
  assert.equal(f.held.size, 0);
});
test("real signed metadata tamper and audience/environment confusion reject before module work", async (t) => {
  const f = await fixture(t);
  await f.publish(0, MANDATORY);
  const original = (await f.current()).body;
  for (const mutate of [
    (r) => {
      r.payload.config.features.minimumBuild = 0;
    },
    (r) => {
      r.payload.audienceId = "other-account";
    },
    (r) => {
      r.payload.environment = "production";
    },
    (r) => {
      r.payload.revision = 0;
    },
  ]) {
    const poisoned = structuredClone(original);
    mutate(poisoned);
    // Separate cache namespaces per synthetic installation; no previous trusted policy can hide first-fetch failure.
    const memory = {
      value: null,
      async read() {
        return this.value;
      },
      async compareAndSwap(_key, expected, next) {
        if (expected !== 0) return false;
        this.value = next;
        return true;
      },
    };
    const client = await f.client({
      store: memory,
      transport: async () => poisoned,
    });
    await client.refresh();
    assert.equal(client.canEnterModules(), false);
    assert.equal(client.snapshot().phase, "unavailable");
  }
});
test("real slow upload cannot publish after finite writer expires; unknown query/encoded route refuse", async (t) => {
  const f = await fixture(t),
    writer = await f.credential("publisher", "slow-writer", 1000);
  const body = JSON.stringify({
    platform: "ios",
    runtimeId,
    expectedRevision: 0,
    ttlMs: 20000,
    policy: OPTIONAL,
  });
  const response = new Promise((resolve, reject) => {
    const req = httpRequest(
      f.base + f.route("development") + "/upgrades",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + writer.token,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", reject);
    req.write(body.slice(0, 20));
    setTimeout(() => {
      f.setTime(101001);
      req.end(body.slice(20));
    }, 10);
  });
  assert.equal(await response, 401);
  assert.equal((await f.current()).status, 404);
  assert.equal((await f.request("/health?token=secret")).status, 400);
  assert.equal(
    (
      await f.request(
        f.route("development") +
          "/upgrades/current?platform=ios&platform=ios&runtimeId=" +
          encodeURIComponent(runtimeId),
        "GET",
        undefined,
        f.reader.token,
      )
    ).status,
    400,
  );
  assert.equal(
    (await f.request("/v1/apps/%61pp/targets", "POST", {})).status,
    400,
  );
});
test("catalog fingerprint prevents startup migration by surprise; lock refuses second service", async (t) => {
  const f = await fixture(t);
  await assert.rejects(createAppUpgradeService(f.config), /locked/);
  await f.stop();
  await assert.rejects(
    createAppUpgradeService({
      ...f.config,
      catalog: {
        ...catalog,
        targets: catalog.targets.map((target) => ({
          ...target,
          uri: target.uri + "/changed",
        })),
      },
    }),
    /catalog rejected/,
  );
  await f.restart();
  assert.equal((await f.request("/health")).status, 200);
  const c29Directory = path.join(f.root, "existing-c29"),
    c29 = createConfigService({ ...f.config, dataDirectory: c29Directory });
  await c29.close();
  const dbFile = path.join(c29Directory, "config.sqlite"),
    before = await readFile(dbFile);
  await assert.rejects(
    createAppUpgradeService({ ...f.config, dataDirectory: c29Directory }),
    /existing config database is not adopted/,
  );
  assert.deepEqual(await readFile(dbFile), before);
  await assert.rejects(
    readFile(path.join(c29Directory, "upgrade-catalog.sha256")),
    { code: "ENOENT" },
  );
});
test("real standalone CLI boots dedicated SQLite using 0600 files, restarts safely and rejects secret permissions without logging secret", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "upgrade-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const keys = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
  });
  await writeFile(path.join(root, "key.pem"), keys.privateKey, { mode: 0o600 });
  await writeFile(path.join(root, "bootstrap.token"), BOOT, { mode: 0o600 });
  const probe = await createAppUpgradeService({
    dataDirectory: path.join(root, "probe"),
    bootstrapToken: BOOT,
    signingPrivateKey: keys.privateKey,
    signingKeyId: "k",
    catalog,
  });
  await new Promise((r) => probe.server.listen(0, "127.0.0.1", r));
  const port = probe.server.address().port;
  await probe.close();
  const file = path.join(root, "config.json");
  await writeFile(
    file,
    JSON.stringify({
      catalog,
      dataDirectory: "data",
      signingPrivateKeyFile: "key.pem",
      signingKeyId: "k",
      bootstrapTokenFile: "bootstrap.token",
      port,
    }),
  );
  async function boot(expectSuccess) {
    const child = spawn(
      process.execPath,
      ["services/app-upgrade-api/server.mjs"],
      {
        cwd: process.cwd(),
        env: { ...process.env, APP_UPGRADE_API_CONFIG_FILE: file },
      },
    );
    let output = "";
    child.stdout.on("data", (value) => {
      output += value;
    });
    child.stderr.on("data", (value) => {
      output += value;
    });
    const exited = new Promise((resolve) => child.once("close", resolve));
    if (expectSuccess) {
      t.after(() => child.kill());
      for (let i = 0; i < 100 && !output.includes("listening"); i++)
        await new Promise((r) => setTimeout(r, 10));
      assert.match(output, /listening/);
      assert.equal(
        (await fetch(`http://127.0.0.1:${port}/health`)).status,
        200,
      );
      child.kill("SIGTERM");
      assert.equal(await exited, 0);
    } else assert.equal(await exited, 1);
    assert.ok(!output.includes(BOOT));
    assert.ok(!output.includes("PRIVATE KEY"));
    return output;
  }
  await boot(true);
  await boot(true);
  await chmod(path.join(root, "bootstrap.token"), 0o644);
  assert.match(await boot(false), /configuration rejected/);
  assert.ok(
    (await readFile(path.join(root, "data/upgrade-catalog.sha256"), "utf8"))
      .length === 65,
  );
});
