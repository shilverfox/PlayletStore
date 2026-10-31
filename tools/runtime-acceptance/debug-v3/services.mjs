import { isOwnedScopeDirectory } from "./scope.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import {
  generateKeyPairSync,
  randomBytes,
  sign,
  createHash,
} from "node:crypto";
import { canonicalJson } from "@foundation/module-contracts";
import { startConfigDiagnostic } from "../../../packages/tooling/config-diagnostic-server.mjs";
import { createDebugService } from "../../../services/debug-api/service.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const directory = fs.realpathSync(process.argv[2]);
if (!isOwnedScopeDirectory(root, directory))
  throw Error("Owned qualification directory required");
const platform = process.argv[3];
if (!["android", "ios"].includes(platform))
  throw Error("Explicit platform required");
const policy = path.join(directory, "policy");
const pinned = JSON.parse(
  fs.readFileSync(path.join(directory, "pinned-policy.json"), "utf8"),
);
const appId = pinned[platform].appId;
const manifest = JSON.parse(
  fs.readFileSync(
    path.join(
      root,
      "artifacts/modules",
      platform,
      "demo_a/foundation-manifest.json",
    ),
    "utf8",
  ),
);
const descriptor = JSON.parse(
  fs.readFileSync(
    path.join(
      directory,
      fs.existsSync(
        path.join(directory, "native-runtime-compatibility-final.json"),
      )
        ? "native-runtime-compatibility-final.json"
        : "native-runtime-compatibility.json",
    ),
    "utf8",
  ),
);
for (const key of [
  "platform",
  "engineId",
  "bundleFormat",
  "runtimeId",
  "basePackageFingerprint",
])
  if (manifest[key] !== descriptor[key])
    throw Error("Actual module/native descriptor mismatch: " + key);
const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicKey = key.publicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");
const envelope = {
  manifest,
  signature: {
    algorithm: "ecdsa-p256-sha256",
    keyId: "diagnostic-only",
    value: sign(
      "sha256",
      Buffer.from(canonicalJson(manifest)),
      key.privateKey,
    ).toString("base64"),
  },
};
fs.writeFileSync(
  path.join(directory, "signed-artifact.json"),
  JSON.stringify(envelope, null, 2) + "\n",
);
const installation = JSON.parse(
  fs.readFileSync(path.join(policy, "installationFixture.json"), "utf8"),
);
installation[platform] = {
  host: {
    platform,
    engineId: manifest.engineId,
    bundleFormat: manifest.bundleFormat,
    runtimeId: manifest.runtimeId,
    runtimeScope: manifest.runtimeScope,
    basePackageFingerprint: manifest.basePackageFingerprint,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    modules: {},
  },
  publicKey,
  envelopeUrl: "http://127.0.0.1:9200/artifact/" + platform,
  baseUrl: "http://127.0.0.1:9100/" + platform + "/demo_a/",
};
fs.writeFileSync(
  path.join(policy, "installationFixture.json"),
  JSON.stringify(installation, null, 2) + "\n",
);
const privateDirectory = fs.mkdtempSync(
  path.join(os.tmpdir(), "foundation-debug-v3-services-"),
);
fs.chmodSync(privateDirectory, 0o700);
const moduleRoot = path.join(privateDirectory, "compiled-module");
fs.mkdirSync(moduleRoot);
for (const file of manifest.files) {
  const source = path.join(
    root,
    "artifacts/modules",
    platform,
    "demo_a",
    file.path,
  );
  const bytes = fs.readFileSync(source);
  if (
    bytes.length !== file.size ||
    createHash("sha256").update(bytes).digest("hex") !== file.sha256
  )
    throw Error("Frozen module file mismatch");
  const target = path.join(moduleRoot, file.path);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { flag: "wx" });
}

const requests = [];
const note = (value) => {
  requests.push({ ...value, at: Date.now() });
  fs.writeFileSync(
    path.join(directory, "requests.json"),
    JSON.stringify(requests, null, 2) + "\n",
  );
};
const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
let config, debug;
const artifact = createServer((req, res) => {
  note({
    service: "artifact",
    method: req.method,
    path: new URL(req.url, "http://127.0.0.1:9200").pathname,
  });
  if (req.method !== "GET" || req.url !== "/artifact/" + platform) {
    res.writeHead(404);
    res.end();
    return;
  }
  const bytes = Buffer.from(JSON.stringify(envelope));
  res.writeHead(200, {
    "content-type": "application/json",
    "content-length": bytes.length,
    "cache-control": "no-store",
  });
  res.end(bytes);
});
const modules = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1:9100");
    note({ service: "module", method: req.method, path: url.pathname });
    if (url.pathname === "/slow.bin") {
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.writeHead(200, { "content-length": 16384 });
          res.end(Buffer.alloc(16384, 37));
        }
      }, 5000);
      res.once("close", () => {
        clearTimeout(timer);
        note({ service: "module", path: "/slow.bin", closed: true });
      });
      return;
    }
    const parts = url.pathname.slice(1).split("/").map(decodeURIComponent);
    if (
      req.method !== "GET" ||
      parts.some(
        (p) =>
          !/[A-Za-z0-9_][A-Za-z0-9._-]*/.test(p) || p === "." || p === "..",
      ) ||
      parts[0] !== platform ||
      parts[1] !== "demo_a"
    )
      throw Error("route");
    const base = moduleRoot;
    const file = fs.realpathSync(path.join(base, ...parts.slice(2)));
    if (!file.startsWith(base + path.sep)) throw Error("root");
    const stat = fs.statSync(file);
    if (!stat.isFile()) throw Error("file");
    res.writeHead(200, {
      "content-length": stat.size,
      "cache-control": "no-store",
    });
    await pipeline(createReadStream(file), res);
  } catch {
    if (!res.headersSent) {
      res.writeHead(404);
      res.end();
    } else res.destroy();
  }
});
try {
  config = await startConfigDiagnostic({
    directory: path.join(privateDirectory, "config"),
    fixturePath: path.join(policy, "configFixture.json"),
    installations: { [platform]: installation[platform] },
  });
  await listen(artifact, 9200);
  await listen(modules, 9100);
  const adminToken = randomBytes(32).toString("hex");
  debug = createDebugService({
    adminToken,
    publicOrigin: "http://127.0.0.1:9300",
    allowHttp: true,
    allowedOrigins: ["http://127.0.0.1:9200", "http://127.0.0.1:9100"],
    hosts: [
      { appId, platform, runtimeId: manifest.runtimeId, sdkVersion: "1.0.0" },
    ],
    databasePath: path.join(privateDirectory, "sessions.sqlite"),
  });
  await listen(debug.server, 9300);
  const response = await fetch("http://127.0.0.1:9300/v1/sessions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + adminToken,
    },
    body: JSON.stringify({
      mode: "bundle",
      appId,
      platform,
      runtimeId: manifest.runtimeId,
      moduleId: "demo_a",
      sdkVersionRange: "^1.0.0",
      entryRoute: "App",
      artifactManifestUrl: "http://127.0.0.1:9200/artifact/" + platform,
      ttlMs: 3600000,
    }),
  });
  if (!response.ok)
    throw Error("Debug fixture session HTTP " + response.status);
  const session = await response.json();
  fs.writeFileSync(
    path.join(directory, "session.json"),
    JSON.stringify(session, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(directory, "qr.png"),
    Buffer.from(session.qrPngBase64, "base64"),
  );
  const fixture = {
    formatVersion: 1,
    appId,
    platform,
    runId: Date.now().toString(36),
    sessionId: session.session.sessionId,
    artifactId: manifest.artifactId,
    entry: manifest.entry,
    slowUrl: "http://127.0.0.1:9100/slow.bin",
    runtimeId: manifest.runtimeId,
  };
  fs.writeFileSync(
    path.join(directory, "qualification.json"),
    JSON.stringify(fixture, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(directory, "services-ready.json"),
    JSON.stringify(
      {
        ready: true,
        ...fixture,
        publicKeySHA256: createHash("sha256").update(publicKey).digest("hex"),
      },
      null,
      2,
    ) + "\n",
  );
  console.log("Debug V3 qualification loopback services ready");
} catch (error) {
  await config?.close();
  await debug?.close();
  artifact.close();
  modules.close();
  fs.rmSync(privateDirectory, { recursive: true, force: true });
  throw error;
}
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  await Promise.allSettled([
    config.close(),
    debug.close(),
    new Promise((r) => artifact.close(r)),
    new Promise((r) => modules.close(r)),
  ]);
  fs.rmSync(privateDirectory, { recursive: true, force: true });
  process.exit(0);
};
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => void close());
