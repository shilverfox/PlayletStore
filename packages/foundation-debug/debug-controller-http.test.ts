import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { generateKeyPairSync, sign } from "node:crypto";
import { createDebugService } from "../../services/debug-api/service.mjs";
import {
  createArtifactManifest,
  sha256,
} from "../module-contracts/artifact-manifest.mjs";
import {
  ModuleInstaller,
  canonicalJson,
} from "../foundation-module-runtime/src/index.ts";
import {
  NodeModuleStorage,
  NodeDownloader,
  nodeManifestValidator,
  nodeSignatureVerifier,
} from "../foundation-module-runtime/src/node.ts";
import { ModuleScope } from "../foundation-core/src/index.ts";
import { DebugSessionController } from "./src/debug-controller.ts";
import { createDebugLink } from "./src/index.ts";
test("self-hosted debug API to signed HTTP artifact to isolated disk installation", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "debug-controller-http-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  await fs.writeFile(
    path.join(source, "entry.bundle"),
    'module.exports = "debug";',
  );
  const hash = sha256("runtime");
  const manifest = createArtifactManifest(source, {
    moduleId: "demo",
    moduleVersion: "1.0.0",
    buildId: "test",
    platform: "android",
    engineId: "hermes",
    bundleFormat: "metro-js",
    runtimeId: `android:sha256:${hash}`,
    runtimeScope: "build-inputs",
    basePackageFingerprint: hash,
    sdkVersionRange: "^1.0.0",
    sdkCapabilities: [],
    routes: ["App"],
    entry: "entry.bundle",
    dependencies: {},
  });
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const envelope = {
    manifest,
    signature: {
      algorithm: "ecdsa-p256-sha256" as const,
      keyId: "test",
      value: sign(
        "sha256",
        Buffer.from(canonicalJson(manifest)),
        privateKey,
      ).toString("base64"),
    },
  };
  const artifacts = createServer(async (req, res) => {
    if (req.url === "/envelope.json") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(envelope));
    } else if (req.url === "/files/entry.bundle") {
      res.end(await fs.readFile(path.join(source, "entry.bundle")));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) =>
    artifacts.listen(0, "127.0.0.1", resolve),
  );
  t.after(() => {
    artifacts.closeAllConnections();
    artifacts.close();
  });
  const artifactOrigin = `http://127.0.0.1:${(artifacts.address() as { port: number }).port}`;
  const host = {
    appId: "test.app",
    platform: "android",
    runtimeId: manifest.runtimeId,
    sdkVersion: "1.0.0",
    enabled: true,
  };
  const adminToken = "internal-test-token-more-than-thirty-two-characters";
  const service = createDebugService({
    adminToken,
    publicOrigin: "http://127.0.0.1:9300",
    allowHttp: true,
    allowedOrigins: [artifactOrigin],
    hosts: [host],
    databasePath: path.join(root, "sessions.sqlite"),
  });
  await new Promise<void>((resolve) =>
    service.server.listen(0, "127.0.0.1", resolve),
  );
  t.after(() => service.close());
  const serviceOrigin = `http://127.0.0.1:${(service.server.address() as { port: number }).port}`;
  const response = await fetch(serviceOrigin + "/v1/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${adminToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      mode: "bundle",
      appId: host.appId,
      moduleId: "demo",
      platform: "android",
      runtimeId: host.runtimeId,
      sdkVersionRange: "^1.0.0",
      entryRoute: "App",
      artifactManifestUrl: artifactOrigin + "/envelope.json",
      ttlMs: 60000,
    }),
  });
  assert.equal(response.status, 201);
  const created = await response.json();
  const advertised = new URL(created.sessionUrl);
  const actualSession = serviceOrigin + advertised.pathname + advertised.search;
  const storage = new NodeModuleStorage(path.join(root, "cache"));
  const installer = new ModuleInstaller({
    storage,
    downloader: new NodeDownloader(storage),
    host: { ...manifest, sdkVersion: "1.0.0" },
    validate: nodeManifestValidator,
    verifier: nodeSignatureVerifier({
      test: publicKey.export({ format: "pem", type: "spki" }).toString(),
    }),
  });
  let executedNamespace = "";
  const owner = new ModuleScope({ moduleId: "host", sessionId: "test" });
  const controller = new DebugSessionController({
    host,
    owner,
    trustedSessionOrigins: [serviceOrigin],
    trustedArtifactOrigins: [artifactOrigin],
    allowHttp: true,
    fetchJson: async (url, signal) => {
      const result = await fetch(url, { signal, redirect: "error" });
      if (!result.ok) throw Error("fetch failed");
      return { url: result.url, value: await result.json() };
    },
    artifactBaseUrl: () => artifactOrigin + "/files/",
    install: (...args) => installer.install(...args),
    execute: async ({ namespace }) => {
      executedNamespace = namespace;
      const launch = await installer.beginLaunch(namespace);
      assert.equal(launch?.artifactId, manifest.artifactId);
    },
    cleanup: async () => {},
    reload: async () => {},
  });
  t.after(() => controller.close());
  assert.equal(
    (await controller.open(createDebugLink(actualSession))).status,
    "active",
  );
  assert.match(executedNamespace, /^debug\//);
  assert.equal(await storage.readPointer("release/demo"), null);
  assert.doesNotMatch(JSON.stringify(controller.snapshot()), /token=|http:/);
  await controller.close();
});
