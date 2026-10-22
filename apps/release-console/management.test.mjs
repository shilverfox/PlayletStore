import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import { parseHTML } from "linkedom";
import { startConsole } from "./app.mjs";
import { ReleaseClient } from "./api.mjs";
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
const pause = () => new Promise((r) => setTimeout(r, 5));
async function until(check) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return;
    await pause();
  }
  throw Error("DOM test timed out");
}
function choose(element, value, window) {
  for (const option of element.querySelectorAll("option")) {
    if (option.value === value) option.setAttribute("selected", "");
    else option.removeAttribute("selected");
  }
  element.dispatchEvent(new window.Event("change", { bubbles: true }));
}
const findButton = (root, text) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent === text);
async function dom(t, transport) {
  const html = await fs.readFile(
      new URL("./index.html", import.meta.url),
      "utf8",
    ),
    { document, window } = parseHTML(html);
  const prior = { document: globalThis.document, window: globalThis.window };
  globalThis.document = document;
  globalThis.window = window;
  const dialog = document.getElementById("confirm");
  Object.defineProperty(dialog, "open", {
    get: () => dialog.hasAttribute("open"),
  });
  dialog.showModal = () => dialog.setAttribute("open", "");
  dialog.close = () => {
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new window.Event("close"));
  };
  const copied = [],
    console = startConsole({
      fetchImpl: transport,
      clipboard: {
        writeText: async (token) => {
          copied.push(token);
        },
      },
    });
  t.after(() => {
    console.logout();
    if (prior.document === undefined) delete globalThis.document;
    else globalThis.document = prior.document;
    if (prior.window === undefined) delete globalThis.window;
    else globalThis.window = prior.window;
  });
  const $ = (id) => document.getElementById(id);
  const submit = (id) =>
    $(id).dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  async function confirm(value = "confirm") {
    await until(() => dialog.open);
    dialog.returnValue = value;
    dialog.close();
    await pause();
  }
  async function login(token) {
    $("token").value = token;
    submit("login");
    await until(
      () => !$("workspace").hidden && !findButton(document, "应用").disabled,
    );
  }
  async function navigate(text) {
    findButton(document.getElementById("navigation"), text).click();
    await until(
      () =>
        !$("content").textContent.includes("正在读取服务端") &&
        !findButton(document, text).disabled,
    );
  }
  return {
    document,
    window,
    console,
    copied,
    $,
    submit,
    confirm,
    login,
    navigate,
  };
}

async function real(t) {
  const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "console-management-"),
    ),
    keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    token = "management-bootstrap-".padEnd(64, "x");
  const service = await createReleaseService({
    dataDirectory: path.join(directory, "data"),
    bootstrapToken: token,
    publicOrigin: "http://127.0.0.1:9500",
    allowHttp: true,
    signingPrivateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }),
    signingKeyId: "management-test",
    artifactKeys: {
      app: { test: keys.publicKey.export({ type: "spki", format: "pem" }) },
    },
  });
  const upstream = await listen(service.server),
    proxy = createConsoleServer({ target: upstream }),
    origin = await listen(proxy);
  t.after(async () => {
    proxy.closeIdleConnections();
    await new Promise((r) => proxy.close(r));
    await service.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const requests = [],
    transport = async (url, options) => {
      requests.push({
        url,
        method: options.method,
        value:
          options.body && typeof options.body === "string"
            ? JSON.parse(options.body)
            : undefined,
      });
      return fetch(origin + url, options);
    };
  return {
    ...(await dom(t, transport)),
    token,
    requests,
    origin,
    directory,
    keys,
  };
}

test("real DOM creates first bootstrap application; confirmation cancellation sends no write and app strings stay text", async (t) => {
  const d = await real(t);
  await d.login(d.token);
  assert.ok(d.$("application-create"));
  assert.equal(d.$("token").value, "");
  assert.equal(d.$("app").children.length, 0);
  d.$("new-app-id").value = "app";
  d.$("new-app-name").value = "<img src=x onerror=alert(1)>";
  d.submit("application-create");
  await d.confirm("cancel");
  assert.equal(
    d.requests.filter((r) => r.method === "POST" && r.url === "/api/v1/apps")
      .length,
    0,
  );
  d.submit("application-create");
  await d.confirm();
  await until(
    () =>
      d.$("app").value === "app" && !findButton(d.document, "应用").disabled,
  );
  assert.equal(d.console.client.appId, "app");
  assert.ok(d.$("content").textContent.includes("app"));
  assert.equal(d.document.querySelectorAll("img").length, 0);
  assert.equal(
    d.requests.filter((r) => r.method === "POST" && r.url === "/api/v1/apps")
      .length,
    1,
  );
});

test("real DOM role/TTL/permissions issue only current scope; token never renders, copy explicit, clear on scope/logout/pagehide and revoke", async (t) => {
  const d = await real(t);
  await d.login(d.token);
  d.$("new-app-id").value = "app";
  d.$("new-app-name").value = "Management fixture";
  d.submit("application-create");
  await d.confirm();
  await until(
    () =>
      !findButton(d.document, "应用").disabled && d.$("app").value === "app",
  );
  await d.console.client.request("/v1/apps", {
    global: true,
    method: "POST",
    value: { appId: "other-app", displayName: "Other application" },
  });
  findButton(d.document, "刷新可访问应用").click();
  await until(
    () =>
      d.$("app").children.length === 2 &&
      !findButton(d.document, "应用").disabled,
  );
  await d.navigate("环境凭证");
  d.$("credential-label").value = "self-hosted CI";
  choose(d.$("credential-role"), "publisher", d.window);
  for (const p of d.$("credential-permissions").querySelectorAll("input"))
    p.checked = p.value === "upload";
  d.$("credential-ttl").value = "2";
  choose(d.$("credential-ttl-unit"), "3600000", d.window);
  d.submit("credential-create");
  await d.confirm();
  await until(
    () =>
      !d.$("issued-credential").hidden &&
      !findButton(d.document, "复制一次性 token").disabled,
  );
  const issue = d.requests.find(
    (r) => r.method === "POST" && r.url.endsWith("/credentials"),
  );
  assert.equal(issue.url, "/api/v1/apps/app/environments/staging/credentials");
  assert.deepEqual(issue.value, {
    label: "self-hosted CI",
    role: "publisher",
    permissions: ["upload"],
    ttlMs: 7200000,
  });
  d.submit("credential-create");
  await d.confirm("cancel");
  assert.equal(d.$("issued-credential").hidden, false);
  assert.equal(
    d.requests.filter(
      (r) => r.method === "POST" && r.url.endsWith("/credentials"),
    ).length,
    1,
  );
  assert.equal(d.copied.length, 0);
  const oldCopy = findButton(d.document, "复制一次性 token");
  oldCopy.click();
  await until(() => d.copied.length === 1);
  const issuedToken = d.copied[0];
  assert.match(issuedToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(d.document.toString().includes(issuedToken), false);
  assert.match(
    d.$("credential-list").textContent,
    /app \/ staging · publisher \[upload\]/,
  );
  choose(d.$("environment"), "production", d.window);
  await until(
    () =>
      d.$("scope-label").textContent === "app / production" &&
      d.$("credential-list"),
  );
  assert.equal(d.$("issued-credential").hidden, true);
  oldCopy.click();
  await pause();
  assert.equal(d.copied.length, 1);
  choose(d.$("environment"), "staging", d.window);
  await until(() =>
    d.$("credential-list")?.textContent.includes("self-hosted CI"),
  );
  findButton(d.$("credential-list"), "撤销凭证").click();
  await d.confirm();
  await until(() => d.$("credential-list").textContent.includes("已撤销"));
  assert.ok(
    d.requests.some(
      (r) =>
        r.method === "DELETE" &&
        /\/staging\/credentials\/[a-f0-9]{32}$/.test(r.url),
    ),
  );
  const denied = await fetch(
    d.origin + "/api/v1/apps/app/environments/staging/uploads",
    { headers: { Authorization: `Bearer ${issuedToken}` } },
  );
  assert.equal(denied.status, 401);
  await denied.arrayBuffer();
  d.$("credential-label").value = "temporary reader";
  choose(d.$("credential-role"), "reader", d.window);
  d.submit("credential-create");
  await d.confirm();
  await until(
    () =>
      !d.$("issued-credential").hidden &&
      !findButton(d.document, "复制一次性 token").disabled,
  );
  const copyOnApp = findButton(d.document, "复制一次性 token");
  choose(d.$("app"), "other-app", d.window);
  await until(
    () =>
      d.$("scope-label").textContent === "other-app / staging" &&
      d.$("credential-create"),
  );
  assert.equal(d.$("issued-credential").hidden, true);
  copyOnApp.click();
  await pause();
  assert.equal(d.copied.length, 1);
  choose(d.$("app"), "app", d.window);
  await until(
    () =>
      d.$("scope-label").textContent === "app / staging" &&
      d.$("credential-create"),
  );
  d.$("credential-label").value = "logout token";
  d.submit("credential-create");
  await d.confirm();
  await until(
    () =>
      !d.$("issued-credential").hidden &&
      !findButton(d.document, "复制一次性 token").disabled,
  );
  const copyOnLogout = findButton(d.document, "复制一次性 token");
  d.console.logout();
  copyOnLogout.click();
  await pause();
  assert.equal(d.copied.length, 1);
  assert.equal(d.$("content").children.length, 0);
  assert.equal(d.$("token").value, "");
  await d.login(d.token);
  await d.navigate("环境凭证");
  d.$("credential-label").value = "pagehide token";
  d.submit("credential-create");
  await d.confirm();
  await until(
    () =>
      !d.$("issued-credential").hidden &&
      !findButton(d.document, "复制一次性 token").disabled,
  );
  const copyOnHide = findButton(d.document, "复制一次性 token");
  d.window.dispatchEvent(new d.window.Event("pagehide"));
  copyOnHide.click();
  await pause();
  assert.equal(d.copied.length, 1);
  assert.equal(d.$("workspace").hidden, true);
  assert.equal(d.document.toString().includes(issuedToken), false);
});

test("real DOM reader lacks application creation and environment credential management; denial terminates loading", async (t) => {
  const d = await real(t);
  await d.login(d.token);
  d.$("new-app-id").value = "app";
  d.$("new-app-name").value = "App";
  d.submit("application-create");
  await d.confirm();
  await until(
    () =>
      !findButton(d.document, "应用").disabled && d.$("app").value === "app",
  );
  await d.navigate("环境凭证");
  d.$("credential-label").value = "reader";
  choose(d.$("credential-role"), "reader", d.window);
  d.submit("credential-create");
  await d.confirm();
  await until(
    () =>
      !d.$("issued-credential").hidden &&
      !findButton(d.document, "复制一次性 token").disabled,
  );
  findButton(d.document, "复制一次性 token").click();
  await until(() => d.copied.length === 1);
  const token = d.copied[0];
  d.console.logout();
  await d.login(token);
  await d.navigate("应用");
  d.$("new-app-id").value = "forbidden-app";
  d.$("new-app-name").value = "No access";
  d.submit("application-create");
  await d.confirm();
  await until(() => !findButton(d.document, "应用").disabled);
  assert.match(d.$("status").textContent, /权限不足/);
  await d.navigate("环境凭证");
  assert.match(d.$("content").textContent, /权限不足/);
  assert.equal(d.$("credential-create"), null);
  assert.equal(d.$("issued-credential"), null);
  assert.ok(!d.$("content").textContent.includes("正在读取"));
});

test("DOM suppresses late issued token and errors after environment switch; old requests are aborted", async (t) => {
  let finishIssue, issueSignal;
  const calls = [],
    lateToken = "late-sensitive-token-".padEnd(64, "x");
  const transport = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/credentials") && options.method === "POST") {
      issueSignal = options.signal;
      return new Promise((resolve) => {
        finishIssue = resolve;
      });
    }
    const value =
      url === "/api/v1/apps"
        ? { apps: [{ appId: "app", displayName: "App" }] }
        : url.endsWith("/credentials")
          ? { credentials: [] }
          : { modules: [] };
    return { ok: true, status: 200, json: async () => value };
  };
  const d = await dom(t, transport);
  await d.login("test-bootstrap");
  await d.navigate("环境凭证");
  d.$("credential-label").value = "racy grant";
  d.submit("credential-create");
  await d.confirm();
  await until(() => finishIssue);
  choose(d.$("environment"), "production", d.window);
  await until(
    () =>
      d.$("scope-label").textContent === "app / production" &&
      d.$("credential-create"),
  );
  assert.equal(issueSignal.aborted, true);
  finishIssue({
    ok: true,
    status: 201,
    json: async () => ({
      credentialId: "a".repeat(32),
      token: lateToken,
      expiresAt: Date.now() + 3600000,
      grants: [],
    }),
  });
  await pause();
  assert.equal(d.$("issued-credential").hidden, true);
  assert.equal(d.copied.length, 0);
  assert.equal(d.document.toString().includes(lateToken), false);
  assert.match(d.$("status").textContent, /已加载 app \/ production/);
  assert.equal(
    calls.filter(
      (c) =>
        c.options.method === "POST" && c.url.includes("/staging/credentials"),
    ).length,
    1,
  );
});

test("upload failure preserves upload identity; resume skips complete files, complete retry checks status and mismatched artifact refuses writes", async () => {
  const calls = [],
    id = "a".repeat(32),
    artifactId = `sha256:${"b".repeat(64)}`;
  let failFile = true,
    files = [
      { path: "a.js", status: "complete" },
      { path: "b.js", status: "pending" },
    ];
  const client = new ReleaseClient({
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      let value = {},
        status = 200;
      if (url.endsWith("/uploads") && options.method === "POST")
        value = { uploadId: id };
      if (url.endsWith("/file") && failFile) {
        status = 502;
        value = { error: "s3-upstream-failed" };
      }
      if (url.endsWith(`/uploads/${id}`))
        value = { uploadId: id, artifactId, status: "pending", files };
      if (url.endsWith("/complete")) value = { artifactId, status: "complete" };
      return { ok: status < 400, status, json: async () => value };
    },
  });
  client.login("token");
  client.select("app", "staging");
  const envelope = {
      manifest: {
        schemaVersion: 1,
        artifactId,
        files: [
          { path: "a.js", size: 1 },
          { path: "b.js", size: 1 },
        ],
      },
      signature: { algorithm: "ecdsa-p256-sha256", value: "signed" },
    },
    selected = [new File(["a"], "a.js"), new File(["b"], "b.js")];
  await assert.rejects(
    client.upload(envelope, selected),
    (error) => error.uploadId === id && error.message === "s3-upstream-failed",
  );
  const writes = calls.filter((c) => c.method !== "GET").length;
  await assert.rejects(client.retryComplete(id), /upload-files-incomplete/);
  assert.equal(calls.filter((c) => c.method !== "GET").length, writes);
  await assert.rejects(
    client.resumeUpload(
      id,
      {
        ...envelope,
        manifest: {
          ...envelope.manifest,
          artifactId: `sha256:${"c".repeat(64)}`,
        },
      },
      selected,
    ),
    /upload-artifact-mismatch/,
  );
  failFile = false;
  calls.length = 0;
  await client.resumeUpload(id, envelope, selected);
  assert.equal(calls.filter((c) => c.url.endsWith("/file")).length, 1);
  assert.equal(
    calls.filter((c) => c.url.endsWith("/uploads") && c.method === "POST")
      .length,
    0,
  );
  files = files.map((f) => ({ ...f, status: "complete" }));
  await client.retryComplete(id);
  assert.equal(calls.filter((c) => c.url.endsWith("/complete")).length, 2);
});

test("real DOM pending upload status/cancel is confirmed and cancelled uploads expose no retry or cancel controls", async (t) => {
  const d = await real(t);
  await d.login(d.token);
  d.$("new-app-id").value = "app";
  d.$("new-app-name").value = "App";
  d.submit("application-create");
  await d.confirm();
  await until(
    () =>
      !findButton(d.document, "应用").disabled && d.$("app").value === "app",
  );
  await d.console.client.request("/modules", {
    method: "POST",
    value: { moduleId: "demo", displayName: "Demo" },
  });
  const artifact = path.join(d.directory, "artifact");
  await fs.mkdir(artifact);
  await fs.writeFile(path.join(artifact, "entry.js"), "export default 1;");
  const manifest = createArtifactManifest(artifact, {
    platform: "android",
    engineId: "hermes-test",
    bundleFormat: "metro-js",
    runtimeId: `android:sha256:${"a".repeat(64)}`,
    runtimeScope: "build-inputs",
    basePackageFingerprint: "b".repeat(64),
    sdkCapabilities: ["network"],
    sdkVersionRange: "^1.0.0",
    moduleId: "demo",
    moduleVersion: "1.0.0",
    buildId: "dom-test",
    entry: "entry.js",
    routes: ["App"],
    dependencies: {},
  });
  const opened = await d.console.client.request("/uploads", {
    method: "POST",
    value: {
      manifest,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "test",
        value: sign(
          "sha256",
          Buffer.from(canonicalJson(manifest)),
          d.keys.privateKey,
        ).toString("base64"),
      },
    },
  });
  await d.navigate("上传");
  findButton(d.$("content"), "读取上传状态").click();
  await until(
    () =>
      d.$("content").textContent.includes("entry.js") &&
      !findButton(d.document, "上传").disabled,
  );
  findButton(d.$("content"), "取消待处理上传").click();
  await d.confirm("cancel");
  assert.equal(d.requests.filter((r) => r.method === "DELETE").length, 0);
  findButton(d.$("content"), "取消待处理上传").click();
  await d.confirm();
  await until(
    () =>
      d.$("content").textContent.includes("cancelled") &&
      !findButton(d.document, "上传").disabled,
  );
  assert.equal(
    d.requests.filter(
      (r) =>
        r.method === "DELETE" && r.url.endsWith(`/uploads/${opened.uploadId}`),
    ).length,
    1,
  );
  assert.equal(findButton(d.$("content"), "取消待处理上传"), undefined);
  assert.equal(findButton(d.$("content"), "重试完成校验"), undefined);
  assert.equal(
    (await d.console.client.request("/artifacts")).artifacts.length,
    0,
  );
});
