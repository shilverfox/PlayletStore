import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify, createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createConfigService } from "./service.mjs";
import { DatabaseSync } from "node:sqlite";
import { request as httpRequest } from "node:http";
import {
  canonical,
  declaration,
} from "../../packages/foundation-config/src/schema.ts";
const NODE = process.execPath,
  BOOT = "b".repeat(48),
  decl = {
    features: {
      newHome: { type: "boolean", default: false },
      limit: { type: "number", default: 2, min: 1, max: 10 },
      variant: {
        type: "string",
        default: "plain",
        values: ["plain", "compact"],
      },
    },
    modules: ["demo-a", "demo-b", "host-recovery"],
    protectedModules: ["host-recovery"],
  };
const keys = () =>
  generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
async function fixture() {
  const directory = await mkdtemp(path.join(tmpdir(), "config-api-")),
    key = keys();
  let time = 100000;
  const cfg = {
    dataDirectory: directory,
    bootstrapToken: BOOT,
    signingKeyId: "key-v1",
    signingPrivateKey: key.privateKey,
    now: () => time,
  };
  let service, base;
  const open = async () => {
    service = createConfigService(cfg);
    await new Promise((resolve) =>
      service.server.listen(0, "127.0.0.1", resolve),
    );
    base = `http://127.0.0.1:${service.server.address().port}`;
  };
  await open();
  const request = async (route, method = "GET", body, token = BOOT) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  const scope = (
    environment = "development",
    channel = "internal",
    app = "app",
  ) => `/v1/apps/${app}/environments/${environment}/channels/${channel}`;
  const app = await request("/v1/apps", "POST", {
    appId: "app",
    channels: ["internal", "beta"],
    targets: ["android", "ios", "harmony"].map((platform) => ({
      platform,
      runtimeId: "runtime-v1",
      declaration: decl,
    })),
  });
  assert.equal(app.status, 201);
  const credential = async (
    role,
    audienceId = "account-a",
    environment = "development",
    permissions,
  ) => {
    const r = await request(scope(environment) + "/credentials", "POST", {
      role,
      audienceId,
      ttlMs: 50000,
      ...(permissions ? { permissions } : {}),
    });
    assert.equal(r.status, 201);
    return r.body;
  };
  const defaultPublisher = await credential("publisher", "fixture-publisher");
  const publish = async (
    expectedRevision,
    features = {},
    disabledModules = [],
    token = defaultPublisher.token,
  ) =>
    request(
      scope() + "/configs",
      "POST",
      {
        expectedRevision,
        features,
        disabledModules,
        ttlMs: 20000,
        platform: "android",
        runtimeId: "runtime-v1",
      },
      token,
    );
  const current = (token, environment = "development", extra = "") =>
    request(
      scope(environment) +
        "/configs/current?platform=android&runtimeId=runtime-v1" +
        extra,
      "GET",
      undefined,
      token,
    );
  return {
    directory,
    key,
    cfg,
    request,
    scope,
    credential,
    publish,
    current,
    time: (v) => {
      time = v;
    },
    restart: async () => {
      await service.close();
      await open();
    },
    origin: () => base,
    close: async () => {
      await service.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
test("real HTTP immutable targets, scoped TTL credentials, monotonic CAS, audit and rollback as a new revision survive SQLite restart", async () => {
  const f = await fixture();
  try {
    const admin = await f.credential("admin", "ops"),
      publisher = await f.credential("publisher", "publisher"),
      client = await f.credential("client", "account-a"),
      other = await f.credential("client", "account-b");
    assert.equal(
      (await f.publish(0, { newHome: true }, ["demo-a"], publisher.token))
        .status,
      201,
    );
    const first = await f.current(client.token);
    assert.equal(first.status, 200);
    assert.equal(first.body.payload.audienceId, "account-a");
    assert.equal(first.body.payload.revision, 1);
    assert.equal(first.body.payload.config.features.limit, 2);
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonical(first.body.payload)),
        f.key.publicKey,
        Buffer.from(first.body.signature.value, "base64"),
      ),
      true,
    );
    assert.equal(
      (await f.current(other.token)).body.payload.audienceId,
      "account-b",
    );
    const racers = await Promise.all([
      f.publish(1, { limit: 4 }, [], publisher.token),
      f.publish(1, { limit: 5 }, [], publisher.token),
    ]);
    assert.deepEqual(racers.map((r) => r.status).sort(), [201, 409]);
    const reverted = await f.request(
      f.scope() + "/configs/rollback",
      "POST",
      {
        expectedRevision: 2,
        sourceRevision: 1,
        ttlMs: 20000,
        platform: "android",
        runtimeId: "runtime-v1",
      },
      publisher.token,
    );
    assert.equal(reverted.status, 201);
    assert.equal(reverted.body.revision, 3);
    assert.deepEqual(reverted.body.config.disabledModules, ["demo-a"]);
    await f.restart();
    assert.equal((await f.current(client.token)).body.payload.revision, 3);
    const audits = await f.request(
      f.scope() + "/audit",
      "GET",
      undefined,
      admin.token,
    );
    assert.equal(audits.status, 200);
    assert.equal(
      audits.body.entries.filter((r) => r.action === "config.rollback").length,
      1,
    );
    assert.ok(!JSON.stringify(audits.body).includes(client.token));
    assert.equal(
      (
        await f.request(
          f.scope() + "/configs/history?platform=android&runtimeId=runtime-v1",
          "GET",
          undefined,
          client.token,
        )
      ).status,
      403,
    );
    const history = await f.request(
      f.scope() + "/configs/history?platform=android&runtimeId=runtime-v1",
      "GET",
      undefined,
      publisher.token,
    );
    assert.deepEqual(
      history.body.configs.map((c) => c.revision),
      [3, 2, 1],
    );
  } finally {
    await f.close();
  }
});
test("permission, app/environment/channel/audience scope, expiry, revocation, protected recovery and declarative-only schemas fail closed", async () => {
  const f = await fixture();
  try {
    const client = await f.credential("client"),
      publisher = await f.credential("publisher"),
      stage = await f.credential("client", "account-a", "staging");
    assert.equal((await f.publish(0, {}, [], client.token)).status, 403);
    assert.equal((await f.publish(0, {}, [], BOOT)).status, 403);
    assert.equal((await f.publish(0, { newHome: "true" })).status, 400);
    assert.equal(
      (await f.publish(0, { execute: "javascript:alert(1)" })).status,
      400,
    );
    assert.equal((await f.publish(0, {}, ["host-recovery"])).status, 400);
    assert.equal((await f.publish(0, {}, ["unknown"])).status, 400);
    assert.equal((await f.publish(0)).status, 201);
    assert.equal((await f.current(stage.token)).status, 403);
    assert.equal((await f.current(client.token, "staging")).status, 403);
    assert.equal(
      (await f.current(client.token, "development", "&audienceId=account-b"))
        .status,
      400,
    );
    assert.equal(
      (await f.current(client.token, "development", "&runtimeId=runtime-v2"))
        .status,
      400,
    );
    assert.equal(
      (
        await f.request(
          f.scope("development", "beta") +
            "/configs/current?platform=android&runtimeId=runtime-v1",
          "GET",
          undefined,
          client.token,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request(
          f.scope() + "/credentials",
          "POST",
          { role: "admin", audienceId: "intruder", ttlMs: 1000 },
          publisher.token,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request("/v1/apps/app/targets", "POST", {
          platform: "android",
          runtimeId: "runtime-v1",
          declaration: decl,
        })
      ).status,
      409,
    );
    assert.throws(() => createConfigService(f.cfg), /locked/);
    const revoked = await f.request(
      f.scope() + "/credentials/" + client.credentialId,
      "DELETE",
      {},
    );
    assert.equal(revoked.status, 200);
    assert.equal((await f.current(client.token)).status, 401);
    f.time(121000);
    assert.equal((await f.current(publisher.token)).status, 410);
    f.time(151000);
    assert.equal((await f.current(publisher.token)).status, 401);
  } finally {
    await f.close();
  }
});
test("issuing credentials cannot exceed issuer permissions or lifetime; delivery validity is bounded by credential expiry", async () => {
  const f = await fixture();
  try {
    const issuer = await f.credential("admin", "delegator", "development", [
      "read",
      "credentials",
    ]);
    assert.equal(
      (
        await f.request(
          f.scope() + "/credentials",
          "POST",
          { role: "admin", audienceId: "x", ttlMs: 1000 },
          issuer.token,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await f.request(
          f.scope() + "/credentials",
          "POST",
          { role: "client", audienceId: "x", ttlMs: 60000 },
          issuer.token,
        )
      ).status,
      403,
    );
    const short = await f.request(
      f.scope() + "/credentials",
      "POST",
      { role: "client", audienceId: "x", ttlMs: 1000 },
      issuer.token,
    );
    assert.equal(short.status, 201);
    await f.publish(0);
    const envelope = await f.current(short.body.token);
    assert.equal(envelope.body.payload.expiresAt, 101000);
  } finally {
    await f.close();
  }
});
test("CLI starts with real 0600 credential files and signs a published policy; CLI secrets never appear in output", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "config-cli-")),
    key = keys();
  let child;
  try {
    const secretKey = path.join(directory, "key.pem"),
      secretToken = path.join(directory, "bootstrap");
    await writeFile(secretKey, key.privateKey, { mode: 0o600 });
    await writeFile(secretToken, BOOT, { mode: 0o600 });
    const configFile = path.join(directory, "service.json");
    await writeFile(
      configFile,
      JSON.stringify({
        dataDirectory: "data",
        signingPrivateKeyFile: "key.pem",
        signingKeyId: "key-v1",
        bootstrapTokenFile: "bootstrap",
        port: 19800,
        host: "127.0.0.1",
      }),
    );
    child = spawn(NODE, ["services/config-api/server.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        CONFIG_API_CONFIG_FILE: configFile,
        PORT: "19800",
      },
    });
    let output = "";
    child.stdout.on("data", (b) => {
      output += b;
    });
    child.stderr.on("data", (b) => {
      output += b;
    });
    for (let i = 0; i < 100 && !output.includes("listening"); i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.match(output, /listening/);
    const res = await fetch("http://127.0.0.1:19800/health");
    assert.equal(res.status, 200);
    const cliCall = async (route, method = "POST", input, token = BOOT) => {
      const response = await fetch("http://127.0.0.1:19800" + route, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(input ? { "content-type": "application/json" } : {}),
        },
        ...(input ? { body: JSON.stringify(input) } : {}),
      });
      return { status: response.status, data: await response.json() };
    };
    assert.equal(
      (
        await cliCall("/v1/apps", "POST", {
          appId: "cli-app",
          channels: ["internal"],
          targets: [
            { platform: "android", runtimeId: "runtime-v1", declaration: decl },
          ],
        })
      ).status,
      201,
    );
    const prefix =
      "/v1/apps/cli-app/environments/development/channels/internal";
    const writer = await cliCall(prefix + "/credentials", "POST", {
      role: "publisher",
      audienceId: "cli-ops",
      ttlMs: 60000,
    });
    assert.equal(
      (
        await cliCall(
          prefix + "/configs",
          "POST",
          {
            expectedRevision: 0,
            ttlMs: 60000,
            platform: "android",
            runtimeId: "runtime-v1",
            features: { newHome: true },
            disabledModules: ["demo-a"],
          },
          writer.data.token,
        )
      ).status,
      201,
    );
    const config = await cliCall(
      prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
      "GET",
      undefined,
      writer.data.token,
    );
    assert.equal(config.status, 200);
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonical(config.data.payload)),
        key.publicKey,
        Buffer.from(config.data.signature.value, "base64"),
      ),
      true,
    );
    assert.ok(!output.includes(writer.data.token));
    assert.ok(!output.includes(BOOT));
    assert.ok(!output.includes("PRIVATE KEY"));
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    child = spawn(NODE, ["services/config-api/server.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        CONFIG_API_CONFIG_FILE: configFile,
        PORT: "19800",
      },
    });
    let restartOutput = "";
    child.stdout.on("data", (b) => {
      restartOutput += b;
    });
    child.stderr.on("data", (b) => {
      restartOutput += b;
    });
    for (let i = 0; i < 100 && !restartOutput.includes("listening"); i++)
      await new Promise((r) => setTimeout(r, 10));
    assert.match(restartOutput, /listening/);
    const afterRestart = await cliCall(
      prefix + "/configs/current?platform=android&runtimeId=runtime-v1",
      "GET",
      undefined,
      writer.data.token,
    );
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.data.payload.revision, 1);
    assert.deepEqual(afterRestart.data.payload.config.disabledModules, [
      "demo-a",
    ]);
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonical(afterRestart.data.payload)),
        key.publicKey,
        Buffer.from(afterRestart.data.signature.value, "base64"),
      ),
      true,
    );
    assert.ok(!restartOutput.includes(writer.data.token));
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    child = undefined;
    await chmod(secretToken, 0o644);
    const rejected = spawn(NODE, ["services/config-api/server.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, CONFIG_API_CONFIG_FILE: configFile },
    });
    let rejectedOutput = "";
    rejected.stderr.on("data", (b) => {
      rejectedOutput += b;
    });
    const exit = await new Promise((resolve) => rejected.once("exit", resolve));
    assert.equal(exit, 1);
    assert.match(rejectedOutput, /configuration rejected/);
    assert.ok(!rejectedOutput.includes(BOOT));
  } finally {
    child?.kill("SIGTERM");
    await rm(directory, { recursive: true, force: true });
  }
});
test("credential expiration during a real streamed publish body prevents commit", async () => {
  const f = await fixture();
  try {
    const issued = await f.request(f.scope() + "/credentials", "POST", {
      role: "publisher",
      audienceId: "short-writer",
      ttlMs: 1000,
    });
    assert.equal(issued.status, 201);
    const text = JSON.stringify({
        expectedRevision: 0,
        ttlMs: 20000,
        platform: "android",
        runtimeId: "runtime-v1",
        features: {},
        disabledModules: [],
      }),
      bytes = Buffer.from(text);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 20));
        setTimeout(() => {
          f.time(102000);
          controller.enqueue(bytes.subarray(20));
          controller.close();
        }, 30);
      },
    });
    const response = await fetch(f.origin() + f.scope() + "/configs", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${issued.body.token}`,
        "content-type": "application/json",
      },
      body: stream,
      duplex: "half",
    });
    assert.equal(response.status, 401);
    const client = await f.credential("client");
    assert.equal((await f.current(client.token)).status, 404);
  } finally {
    await f.close();
  }
});

test("bootstrap exact target lookup is read-only, immutable, scoped and persists across SQLite restart without exposing secrets", async () => {
  const f = await fixture();
  try {
    const route = "/v1/apps/app/targets?platform=android&runtimeId=runtime-v1";
    const snapshot = () => {
      const db = new DatabaseSync(path.join(f.directory, "config.sqlite"), {
        readOnly: true,
      });
      try {
        return [
          "apps",
          "channels",
          "targets",
          "credentials",
          "policies",
          "pointers",
          "audit",
        ].map((table) =>
          db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all(),
        );
      } finally {
        db.close();
      }
    };
    const before = snapshot();
    for (const p of ["android", "ios", "harmony"]) {
      const result = await f.request(
        "/v1/apps/app/targets?platform=" + p + "&runtimeId=runtime-v1",
      );
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, {
        appId: "app",
        platform: p,
        runtimeId: "runtime-v1",
        declaration: JSON.parse(canonical(declaration(decl))),
      });
      assert.equal(JSON.stringify(result.body).includes(BOOT), false);
      assert.equal(JSON.stringify(result.body).includes("PRIVATE KEY"), false);
    }
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(
      await f.request(
        "/v1/apps/app/targets?platform=android&runtimeId=missing",
      ),
      { status: 404, body: { error: "target-not-found" } },
    );
    assert.deepEqual(
      await f.request(
        "/v1/apps/missing/targets?platform=android&runtimeId=runtime-v1",
      ),
      { status: 404, body: { error: "app-not-found" } },
    );
    for (const value of [
      decl,
      { ...decl, modules: [...decl.modules, "another"] },
    ]) {
      const result = await f.request("/v1/apps/app/targets", "POST", {
        platform: "android",
        runtimeId: "runtime-v1",
        declaration: value,
      });
      assert.equal(result.status, 409);
      assert.equal(result.body.error, "immutable-target");
    }
    assert.deepEqual(snapshot(), before);
    await f.restart();
    assert.deepEqual(
      (await f.request(route)).body.declaration,
      JSON.parse(canonical(declaration(decl))),
    );
  } finally {
    await f.close();
  }
});

test("target GET rejects unauthorized/scoped credentials, duplicate or unknown queries and nonempty bodies", async () => {
  const f = await fixture();
  try {
    const route = "/v1/apps/app/targets?platform=android&runtimeId=runtime-v1";
    assert.equal(
      (await f.request(route, "GET", undefined, "z".repeat(48))).status,
      401,
    );
    for (const role of ["admin", "publisher", "reader", "client"]) {
      const credential = await f.credential(role);
      const result = await f.request(route, "GET", undefined, credential.token);
      assert.equal(result.status, 403);
      assert.equal(result.body.error, "bootstrap-required");
      assert.equal(
        JSON.stringify(result.body).includes(credential.token),
        false,
      );
    }
    for (const query of [
      "",
      "?platform=android",
      "?runtimeId=runtime-v1",
      "?platform=android&platform=ios&runtimeId=runtime-v1",
      "?platform=android&runtimeId=runtime-v1&runtimeId=runtime-v1",
      "?platform=android&runtimeId=runtime-v1&extra=x",
      "?platform=android&%70latform=android&runtimeId=runtime-v1",
      "?platform=windows&runtimeId=runtime-v1",
      "?platform=android&runtimeId=",
      "?platform=android&runtimeId=bad%0A",
    ])
      assert.equal(
        (await f.request("/v1/apps/app/targets" + query)).status,
        400,
        query,
      );
    const withBody = await new Promise((resolve, reject) => {
      const req = httpRequest(
        f.origin() + route,
        {
          method: "GET",
          headers: { authorization: "Bearer " + BOOT, "content-length": 2 },
        },
        (res) => {
          let raw = "";
          res.setEncoding("utf8");
          res.on("data", (part) => (raw += part));
          res.on("end", () =>
            resolve({ status: res.statusCode, body: JSON.parse(raw) }),
          );
        },
      );
      req.on("error", reject);
      req.end("{}");
    });
    assert.equal(withBody.status, 400);
    assert.equal(withBody.body.error, "invalid-request");
  } finally {
    await f.close();
  }
});
