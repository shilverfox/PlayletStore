import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { generateKeyPairSync, sign } from "node:crypto";
import { parseHTML } from "linkedom";
import { ReleaseClient, releaseSpec, uploadPlan } from "./api.mjs";
import { node, table, description } from "./app.mjs";
import { createConsoleServer } from "./server.mjs";
import { createReleaseService } from "../../services/release-api/service.mjs";
import {
  createArtifactManifest,
  canonicalJson,
} from "../../packages/module-contracts/artifact-manifest.mjs";
const listen = (server) =>
  new Promise((r) =>
    server.listen(0, "127.0.0.1", () =>
      r(`http://127.0.0.1:${server.address().port}`),
    ),
  );
const close = (server) =>
  new Promise((r, j) => {
    server.closeIdleConnections();
    server.close((e) => (e ? j(e) : r()));
  });
test("safe DOM rendering treats API strings as text, not HTML", () => {
  const { document } = parseHTML("<html><body></body></html>");
  globalThis.document = document;
  try {
    document.body.append(
      table(["Module"], [["<img src=x onerror=alert(1)>"]]),
      description({ target: "<script>bad</script>" }),
      node("h2", "Review"),
    );
    assert.equal(document.querySelectorAll("script,img").length, 0);
    assert.match(document.body.textContent, /onerror/);
    assert.equal(document.querySelectorAll("table").length, 1);
  } finally {
    delete globalThis.document;
  }
});
test("scope changes abort requests and reject stale successes; credentials never enter URLs", async () => {
  let respond, signal, url;
  const client = new ReleaseClient({
    fetchImpl: async (u, o) => {
      url = u;
      signal = o.signal;
      assert.equal(o.headers.Authorization, "Bearer secret");
      return new Promise((r) => (respond = r));
    },
  });
  client.login("secret");
  client.select("app", "staging");
  const result = client.request("/modules");
  client.select("app", "production");
  assert.equal(signal.aborted, true);
  respond({ ok: true, status: 200, json: async () => ({ modules: [] }) });
  await assert.rejects(result, { message: "scope-changed" });
  assert.ok(!url.includes("secret"));
  client.logout();
  await assert.rejects(client.request("/modules"), { status: 401 });
});
test("file preflight rejects missing, wrong size, traversal; envelope preserved", () => {
  const envelope = {
    manifest: { schemaVersion: 1, files: [{ path: "a.js", size: 1 }] },
    signature: { algorithm: "ecdsa-p256-sha256", value: "signed" },
  };
  assert.throws(() => uploadPlan(envelope, []));
  assert.throws(() => uploadPlan(envelope, [new File(["xx"], "a.js")]));
  assert.equal(uploadPlan(envelope, [new File(["x"], "a.js")])[0].file.size, 1);
  assert.throws(() =>
    uploadPlan(
      {
        ...envelope,
        manifest: { schemaVersion: 1, files: [{ path: "../a.js", size: 1 }] },
      },
      [new File(["x"], "a.js")],
    ),
  );
});
test("real release-api + console proxy: register/upload/gate/draft/validate/publish/CAS/history/diff/audit", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "console-contract-"),
  );
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const releaseKeys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const token = "bootstrap-test-".padEnd(64, "x");
  let service, proxy;
  try {
    service = await createReleaseService({
      dataDirectory: path.join(directory, "data"),
      bootstrapToken: token,
      publicOrigin: "http://127.0.0.1:9500",
      allowHttp: true,
      artifactKeys: {
        app: { test: keys.publicKey.export({ type: "spki", format: "pem" }) },
      },
      signingPrivateKey: releaseKeys.privateKey.export({
        type: "pkcs8",
        format: "pem",
      }),
      signingKeyId: "test",
    });
    const origin = await listen(service.server);
    proxy = createConsoleServer({ target: origin });
    const consoleOrigin = await listen(proxy);
    const client = new ReleaseClient({
      fetchImpl: (u, o) => fetch(consoleOrigin + u, o),
    });
    client.login(token);
    await client.request("/v1/apps", {
      global: true,
      method: "POST",
      value: { appId: "app", displayName: "Test application" },
    });
    assert.equal(
      (await client.request("/v1/apps", { global: true })).apps.length,
      1,
    );
    client.select("app", "staging");
    await client.request("/modules", {
      method: "POST",
      value: { moduleId: "demo", displayName: "Demo" },
    });
    const d = path.join(directory, "artifact");
    await fs.mkdir(d);
    await fs.writeFile(path.join(d, "entry.js"), "export default 1;");
    const host = {
      platform: "android",
      engineId: "hermes-test",
      bundleFormat: "metro-js",
      runtimeId: `android:sha256:${"a".repeat(64)}`,
      runtimeScope: "build-inputs",
      basePackageFingerprint: "b".repeat(64),
      sdkCapabilities: ["network"],
    };
    const manifest = createArtifactManifest(d, {
      ...host,
      moduleId: "demo",
      moduleVersion: "1.0.0",
      buildId: "build",
      sdkVersionRange: "^1.0.0",
      routes: ["App"],
      entry: "entry.js",
      dependencies: {},
    });
    const envelope = {
      manifest,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "test",
        value: sign(
          "sha256",
          Buffer.from(canonicalJson(manifest)),
          keys.privateKey,
        ).toString("base64"),
      },
    };
    let progress = 0;
    await client.upload(
      envelope,
      [new File([await fs.readFile(path.join(d, "entry.js"))], "entry.js")],
      () => progress++,
    );
    assert.equal(progress, 1);
    const stored = (await client.request("/artifacts")).artifacts;
    assert.equal(stored.length, 1);
    await client.request(`/artifacts/${manifest.artifactId}/gate`, {
      method: "PUT",
      value: {
        status: "passed",
        kind: "simulator",
        buildId: "build",
        evidence: "synthetic-console-contract-no-device-claim",
      },
    });
    const spec = releaseSpec(stored, {
      buildSource: "console-test",
      sdkVersion: { android: "1.0.0" },
      osApi: { android: 34 },
      capabilities: { android: ["network"] },
    });
    const release = await client.request("/releases", {
      method: "POST",
      value: spec,
    });
    assert.equal(
      (
        await client.request(`/releases/${release.releaseId}/validate`, {
          method: "POST",
          value: {},
        })
      ).valid,
      true,
    );
    await client.request(`/releases/${release.releaseId}/publish`, {
      method: "POST",
      value: {},
    });
    await client.request("/channels/stable/promote", {
      method: "POST",
      value: {
        expectedGeneration: 0,
        releaseId: release.releaseId,
        rolloutBps: 10000,
      },
    });
    assert.equal((await client.request("/channels/stable")).generation, 1);
    await assert.rejects(
      client.request("/channels/stable/promote", {
        method: "POST",
        value: {
          expectedGeneration: 0,
          releaseId: release.releaseId,
          rolloutBps: 10000,
        },
      }),
      { status: 409 },
    );
    assert.equal(
      (await client.request("/channels/stable/history")).history.length,
      1,
    );
    const second = await client.request("/releases", {
      method: "POST",
      value: { ...spec, buildSource: "console-test-next" },
    });
    await client.request(`/releases/${second.releaseId}/publish`, {
      method: "POST",
      value: {},
    });
    await client.request("/channels/stable/promote", {
      method: "POST",
      value: {
        expectedGeneration: 1,
        releaseId: second.releaseId,
        rolloutBps: 2500,
      },
    });
    assert.equal(
      (await client.request("/channels/stable")).baseline,
      release.releaseId,
    );
    await client.request("/channels/stable/stop", {
      method: "POST",
      value: { expectedGeneration: 2 },
    });
    assert.equal((await client.request("/channels/stable")).stopped, true);
    await client.request("/channels/stable/rollback", {
      method: "POST",
      value: { expectedGeneration: 3, releaseId: release.releaseId },
    });
    assert.equal((await client.request("/channels/stable")).generation, 4);
    const diff = await client.request(`/releases/${release.releaseId}/diff`, {
      method: "POST",
      value: { baseReleaseId: second.releaseId },
    });
    assert.equal(diff.changes.length, 0);
    assert.ok(
      (
        await client.request("/audit", {
          method: "POST",
          value: { afterSequence: 0, limit: 100 },
        })
      ).events.length > 0,
    );
    const page = await fetch(consoleOrigin);
    assert.equal(page.status, 200);
    assert.ok(
      page.headers.get("content-security-policy").includes("script-src 'self'"),
    );
    assert.equal(
      (
        await fetch(consoleOrigin + "/api//example.com/", {
          headers: { Authorization: "Bearer must-not-leak" },
        })
      ).status,
      400,
    );
    assert.equal((await fetch(consoleOrigin + "/package.json")).status, 404);
  } finally {
    if (proxy) await close(proxy);
    if (service) await service.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("default browser fetch retains Window receiver instead of ReleaseClient", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = function (...args) {
    assert.equal(this, globalThis, "this-sensitive browser fetch receiver");
    assert.equal(args[0], "/api/v1/apps");
    calls++;
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ apps: [] }),
    });
  };
  try {
    const client = new ReleaseClient();
    client.login("test-credential");
    assert.deepEqual(await client.request("/v1/apps", { global: true }), {
      apps: [],
    });
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("page 403 ends loading with retry; new-scope success clears old error and ignores late 403", async () => {
  const { renderPageLoad } = await import("./app.mjs");
  const { document } = parseHTML(
    '<html><body><section></section><p id="status"></p></body></html>',
  );
  globalThis.document = document;
  try {
    const target = document.querySelector("section"),
      status = document.getElementById("status");
    let generation = 1,
      retries = 0;
    const options = (ticket) => ({
      target,
      isCurrent: () => ticket === generation,
      scope: ticket === 1 ? "app / staging" : "app / development",
      retry: () => retries++,
      onStatus: (text, error = false) => {
        status.textContent = text;
        status.className = error ? "error" : "success";
      },
    });
    await renderPageLoad(options(1), async () => {
      throw Object.assign(new Error("forbidden"), { status: 403 });
    });
    assert.ok(!target.textContent.includes("正在读取"));
    assert.match(target.textContent, /权限不足/);
    target.querySelector("button").click();
    assert.equal(retries, 1);
    let rejectOld;
    const old = renderPageLoad(
      options(1),
      () => new Promise((_, reject) => (rejectOld = reject)),
    );
    generation = 2;
    await renderPageLoad(options(2), async () =>
      node("h2", "demo_a development"),
    );
    assert.match(status.textContent, /已加载 app \/ development/);
    assert.equal(status.className, "success");
    rejectOld(Object.assign(new Error("forbidden"), { status: 403 }));
    await old;
    assert.equal(target.textContent, "demo_a development");
    assert.ok(!status.textContent.includes("权限不足"));
    assert.equal(status.className, "success");
  } finally {
    delete globalThis.document;
  }
});
