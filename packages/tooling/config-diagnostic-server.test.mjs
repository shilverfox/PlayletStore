import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, createHmac, createPublicKey, verify } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  startConfigDiagnostic,
  mutateDiagnostic,
} from "./config-diagnostic-server.mjs";
import { createConfigClient } from "../foundation-config/src/index.ts";
import { canonical } from "../foundation-config/src/schema.ts";
const installations = JSON.parse(
  await readFile(
    new URL(
      "../../apps/mobile/src/foundation/installationFixture.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const sha = async (s) => createHash("sha256").update(s).digest("hex");
const integrity = {
  seal: async (k, b) =>
    createHmac("sha256", "test-only")
      .update(k + "\n" + b)
      .digest("base64"),
  verify: async (k, b, s) => s === (await integrity.seal(k, b)),
};
async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "config-diagnostic-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = {
    directory: dir,
    fixturePath: path.join(dir, "public.json"),
    installations,
    apiPort: 0,
    provisionPort: 0,
  };
  const start = () => startConfigDiagnostic(options);
  let service = await start();
  t.after(() => service.close());
  return {
    dir,
    start,
    get service() {
      return service;
    },
    replace: (s) => {
      service = s;
    },
  };
}
async function credential(f) {
  const r = await fetch(f.fixture.provisionUrl);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  return r.json();
}
async function current(f, c, platform = "android") {
  const q = new URLSearchParams({
    platform,
    runtimeId: f.fixture.runtimeIds[platform],
  });
  const r = await fetch(
    f.fixture.origin +
      `/v1/apps/foundation-diagnostic/environments/development/channels/internal/configs/current?${q}`,
    { headers: { authorization: "Bearer " + c.token } },
  );
  assert.equal(r.status, 200);
  return r.json();
}
function store() {
  let state = null;
  return {
    read: async () => state,
    compareAndSwap: async (_k, expected, next) => {
      if ((state ? JSON.parse(state.body).version : 0) !== expected)
        return false;
      state = next;
      return true;
    },
  };
}
test("actual installation ABI targets publish signed configs verified by real client; reader cannot mutate/audience mismatch rejects", async (t) => {
  const f = await fixture(t),
    s = f.service,
    c = await credential(s);
  assert.equal(c.audienceId, s.fixture.audienceId);
  assert.equal(c.expiresAt > Date.now(), true);
  assert.equal(c.expiresAt - Date.now() <= 600000, true);
  for (const platform of ["android", "ios"]) {
    const client = await createConfigClient({
      scope: {
        ...s.fixture.scope,
        platform,
        runtimeId: installations[platform].host.runtimeId,
        audienceId: c.audienceId,
      },
      declaration: s.fixture.declaration,
      trustedKeyIds: Object.keys(s.fixture.publicKeys),
      digest: sha,
      integrity,
      store: store(),
      transport: async () => current(s, c, platform),
      verifier: {
        verify: async ({ payload, signature }) =>
          verify(
            "sha256",
            Buffer.from(payload),
            createPublicKey({
              key: Buffer.from(s.fixture.publicKeys[signature.keyId], "base64"),
              format: "der",
              type: "spki",
            }),
            Buffer.from(signature.value, "base64"),
          ),
      },
    });
    assert.equal((await client.refresh()).revision, 1);
    assert.equal(client.isModuleEnabled("demo_a"), true);
    assert.equal(client.isModuleEnabled("host-recovery"), true);
    client.dispose();
  }
  const payload = await current(s, c);
  assert.equal(
    verify(
      "sha256",
      Buffer.from(canonical(payload.payload)),
      createPublicKey({
        key: Buffer.from(
          s.fixture.publicKeys[payload.signature.keyId],
          "base64",
        ),
        format: "der",
        type: "spki",
      }),
      Buffer.from(payload.signature.value, "base64"),
    ),
    true,
  );
  const forbidden = await fetch(
    s.fixture.origin +
      "/v1/apps/foundation-diagnostic/environments/development/channels/internal/configs",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + c.token,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        platform: "android",
        runtimeId: s.fixture.runtimeIds.android,
        expectedRevision: 1,
        ttlMs: 1000,
        features: {},
        disabledModules: ["demo_a"],
      }),
    },
  );
  assert.equal(forbidden.status, 403);
  const mismatch = await createConfigClient({
    scope: {
      ...s.fixture.scope,
      platform: "android",
      runtimeId: s.fixture.runtimeIds.android,
      audienceId: "different-account",
    },
    declaration: s.fixture.declaration,
    trustedKeyIds: Object.keys(s.fixture.publicKeys),
    digest: sha,
    integrity,
    store: store(),
    transport: async () => payload,
    verifier: { verify: async () => true },
  });
  await assert.rejects(mismatch.refresh(), /scope-mismatch/);
  assert.equal(mismatch.isModuleEnabled("demo_a"), false);
  mismatch.dispose();
  const pub = await readFile(path.join(f.dir, "public.json"), "utf8"),
    access = JSON.parse(
      await readFile(path.join(f.dir, "access.json"), "utf8"),
    );
  assert.equal(pub.includes(c.token), false);
  assert.equal(pub.includes(access.token), false);
  assert.equal(pub.includes("PRIVATE KEY"), false);
  for (const name of ["access.json", "signing-key.pem", "bootstrap-token"])
    assert.equal((await stat(path.join(f.dir, name))).mode & 0o077, 0);
});
test("private operator HTTP CAS disable/restore, restart preserves revision/signing identity, offline listeners and expiry renewal", async (t) => {
  const f = await fixture(t),
    s = f.service,
    c = await credential(s),
    before = await current(s, c);
  assert.equal(
    (
      await mutateDiagnostic({
        directory: f.dir,
        action: "disable",
        platform: "android",
      })
    )[0].revision,
    2,
  );
  assert.deepEqual((await current(s, c)).payload.config.disabledModules, [
    "demo_a",
  ]);
  assert.deepEqual(
    (await current(s, c, "ios")).payload.config.disabledModules,
    [],
  );
  await s.offline();
  await assert.rejects(fetch(s.fixture.provisionUrl));
  await s.online();
  await s.close();
  const restarted = await f.start();
  f.replace(restarted);
  assert.deepEqual(restarted.fixture.publicKeys, s.fixture.publicKeys);
  const d = await credential(restarted),
    saved = await current(restarted, d);
  assert.equal(saved.payload.revision, 2);
  assert.deepEqual(saved.payload.config.disabledModules, ["demo_a"]);
  assert.equal(saved.payload.issuedAt > before.payload.issuedAt, true);
  assert.equal(
    (
      await mutateDiagnostic({
        directory: f.dir,
        action: "restore",
        platform: "android",
        ttlMs: 1000,
      })
    )[0].revision,
    3,
  );
  assert.deepEqual(
    (await current(restarted, d)).payload.config.disabledModules,
    [],
  );
  await new Promise((r) => setTimeout(r, 1050));
  await restarted.close();
  const renewed = await f.start();
  f.replace(renewed);
  assert.equal(
    (await current(renewed, await credential(renewed))).payload.revision,
    4,
  );
});
test("reviewable CLI operates from private access; invalid arguments/provision scope controls rejected", async (t) => {
  const f = await fixture(t),
    s = f.service;
  // Spawn the actual CLI with a private test data directory.
  const cli = new URL("./config-diagnostic-server.mjs", import.meta.url).href;
  const stdout = await new Promise((resolve, reject) => {
    const c = spawn(
      process.execPath,
      [fileURLToPath(cli), "disable", "demo_a", "--platform", "ios"],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, FOUNDATION_CONFIG_DIAGNOSTIC_DIRECTORY: f.dir },
      },
    );
    let out = "",
      err = "";
    c.stdout.on("data", (d) => {
      out += d;
    });
    c.stderr.on("data", (d) => {
      err += d;
    });
    c.on("error", reject);
    c.on("close", (status) =>
      status === 0 ? resolve(out) : reject(Error(err)),
    );
  });
  assert.match(stdout, /"revision":2/);
  assert.equal(stdout.includes("token"), false);
  assert.equal(
    (await fetch(s.fixture.provisionUrl + "?audienceId=other")).status,
    404,
  );
  assert.equal(
    (await fetch(s.fixture.provisionUrl, { method: "POST" })).status,
    404,
  );
  await assert.rejects(
    mutateDiagnostic({ directory: f.dir, action: "disable", platform: "bad" }),
  );
});
