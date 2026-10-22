import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, sign, createHash, verify } from "node:crypto";
import {
  createManagedDeployment,
  restoreSnapshot,
  checkDatabases,
  loadDeployment,
  inventory,
  digest,
} from "./ops-deployment.mjs";
import {
  createArtifactManifest,
  canonicalJson,
} from "../module-contracts/artifact-manifest.mjs";
const runtimeId = "android:sha256:" + "a".repeat(64),
  host = {
    platform: "android",
    engineId: "hermes-test",
    bundleFormat: "metro-js",
    runtimeId,
    runtimeScope: "build-inputs",
    basePackageFingerprint: "b".repeat(64),
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    osApi: 34,
  };
const put = (root, relative, data) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    file,
    typeof data === "string" ? data : JSON.stringify(data),
    { mode: 0o600 },
  );
  return file;
};
export function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-ops-")),
    root = path.join(directory, "source");
  fs.mkdirSync(root, { mode: 0o700 });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const name of ["config", "secrets", "data"])
    fs.mkdirSync(path.join(root, name), { mode: 0o700 });
  const config = {
    schemaVersion: 1,
    trustFile: "config/trust.json",
    services: {},
  };
  const profiles = {};
  const tokens = {};
  for (const name of ["release", "config", "upgrade"]) {
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    put(
      root,
      "secrets/" + name + ".pem",
      keys.privateKey.export({ format: "pem", type: "pkcs8" }),
    );
    put(
      root,
      "config/" + name + ".pub.pem",
      keys.publicKey.export({ format: "pem", type: "spki" }),
    );
    tokens[name] = name.padEnd(48, "x");
    put(root, "secrets/" + name + ".token", tokens[name]);
    config.services[name] = {
      dataDirectory: "data/" + name,
      signingPrivateKeyFile: "secrets/" + name + ".pem",
      bootstrapTokenFile: "secrets/" + name + ".token",
      signingKeyId: name + "-v1",
      port: 0,
      host: "127.0.0.1",
    };
    profiles[name] = {
      activeKeyId: name + "-v1",
      keys: { [name + "-v1"]: "config/" + name + ".pub.pem" },
    };
  }
  const artifactKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  put(
    root,
    "config/artifact.pub.pem",
    artifactKey.publicKey.export({ format: "pem", type: "spki" }),
  );
  Object.assign(config.services.release, {
    publicOrigin: "http://127.0.0.1:1",
    allowHttp: true,
    blobStore: "local",
    artifactKeyFiles: { app: { "artifact-v1": "config/artifact.pub.pem" } },
  });
  config.services.upgrade.catalog = {
    targets: [
      {
        id: "internal-android",
        appId: "app",
        binaryAppId: "com.fixture",
        environment: "development",
        channel: "internal",
        platform: "android",
        distribution: "internal",
        label: "Fixture installation",
        uri: "https://install.example.invalid/app",
      },
    ],
    reasons: { compatibility: "Fixture upgrade" },
  };
  tokens.debug = "debug".padEnd(48, "x");
  put(root, "secrets/debug.token", tokens.debug);
  config.services.debug = {
    databasePath: "data/debug/sessions.sqlite",
    adminTokenFile: "secrets/debug.token",
    publicOrigin: "http://127.0.0.1:1",
    allowHttp: true,
    allowedOrigins: ["https://artifacts.example.invalid"],
    hosts: [
      { appId: "app", platform: "android", runtimeId, sdkVersion: "1.0.0" },
    ],
    port: 0,
    host: "127.0.0.1",
  };
  tokens.telemetry = "telemetry".padEnd(48, "x");
  put(root, "secrets/telemetry-policy.json", {
    credentials: [
      {
        id: "ops-fixture",
        tokenHash: digest(tokens.telemetry),
        grants: [
          {
            appId: "app",
            environment: "development",
            runtimeId,
            permissions: [
              "ingest",
              "symbols:write",
              "symbols:read",
              "crashes:write",
              "crashes:read",
              "events:read",
            ],
          },
        ],
      },
    ],
  });
  config.services.telemetry = {
    databasePath: "data/telemetry/telemetry.sqlite",
    credentialsFile: "secrets/telemetry-policy.json",
    port: 0,
    host: "127.0.0.1",
  };
  put(root, "config/trust.json", {
    schemaVersion: 1,
    profiles,
    enrollments: [
      {
        id: "fleet-app-android",
        channels: ["internal"],
        appId: "app",
        environment: "development",
        platform: "android",
        runtimeId,
        keys: {
          release: ["release-v1"],
          config: ["config-v1"],
          upgrade: ["upgrade-v1"],
        },
      },
    ],
  });
  put(root, "deployment.json", config);
  return { directory, root, config, tokens, artifactKey };
}
function client(managed, tokens) {
  let requestId = 0;
  return async (
    name,
    route,
    method = "GET",
    body,
    token = tokens[name],
    headers = {},
  ) => {
    const port = managed.status().services[name].port;
    const response = await fetch("http://127.0.0.1:" + port + route, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        ...(body === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Idempotency-Key": "ops-fixture-" + ++requestId,
            }),
        ...headers,
      },
      ...(body === undefined
        ? {}
        : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }),
    });
    const contentType = response.headers.get("Content-Type") ?? "";
    const value = contentType.includes("json")
      ? await response.json()
      : Buffer.from(await response.arrayBuffer());
    assert.ok(
      response.status < 400,
      name + " " + route + " " + response.status + " " + JSON.stringify(value),
    );
    return value;
  };
}
export async function seed(managed, f) {
  const request = client(managed, f.tokens),
    scope = "/v1/apps/app/environments/development",
    channel = scope + "/channels/internal";
  await request("release", "/v1/apps", "POST", {
    appId: "app",
    displayName: "Ops fixture",
  });
  await request("release", scope + "/modules", "POST", {
    moduleId: "demo_a",
    displayName: "A",
  });
  const moduleDir = path.join(f.directory, "module");
  fs.mkdirSync(moduleDir);
  fs.writeFileSync(
    path.join(moduleDir, "entry.js"),
    'export default "restore bytes";',
  );
  fs.writeFileSync(
    path.join(moduleDir, "asset-wal"),
    "legitimate-module-asset-not-sqlite-sidecar",
  );
  fs.writeFileSync(
    path.join(moduleDir, "config.lock.sqlite"),
    "legitimate-module-asset-not-process-lock",
  );
  const { sdkVersion, osApi, ...metadata } = host;
  const manifest = createArtifactManifest(moduleDir, {
      ...metadata,
      moduleId: "demo_a",
      moduleVersion: "1.0.0",
      buildId: "ops-module-build",
      sdkVersionRange: "^1.0.0",
      routes: ["App"],
      entry: "entry.js",
      dependencies: {},
    }),
    envelope = {
      manifest,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId: "artifact-v1",
        value: sign(
          "sha256",
          Buffer.from(canonicalJson(manifest)),
          f.artifactKey.privateKey,
        ).toString("base64"),
      },
    };
  const upload = await request("release", scope + "/uploads", "POST", envelope);
  for (const file of manifest.files)
    await request(
      "release",
      scope + "/uploads/" + upload.uploadId + "/file",
      "PUT",
      fs.readFileSync(path.join(moduleDir, file.path)),
      undefined,
      {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file.size),
        "X-Artifact-Path": file.path,
      },
    );
  await request(
    "release",
    scope + "/uploads/" + upload.uploadId + "/complete",
    "POST",
    {},
  );
  const mapBytes = Buffer.from(
      JSON.stringify({
        version: 3,
        sources: ["entry.ts"],
        names: [],
        mappings: "AAAA",
      }),
    ),
    map = await request(
      "release",
      scope + "/artifacts/" + manifest.artifactId + "/source-maps",
      "POST",
      {
        path: "entry.js.map",
        size: mapBytes.length,
        sha256: digest(mapBytes),
        buildId: manifest.buildId,
      },
    );
  await request(
    "release",
    scope + "/source-maps/" + map.sourceMapId,
    "PUT",
    mapBytes,
    undefined,
    {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(mapBytes.length),
    },
  );
  await request(
    "release",
    scope + "/artifacts/" + manifest.artifactId + "/gate",
    "PUT",
    {
      status: "passed",
      kind: "simulator",
      evidence: "ops-http-fixture-only-no-device-claim",
      buildId: manifest.buildId,
    },
  );
  const release = await request("release", scope + "/releases", "POST", {
    schemaVersion: 1,
    buildSource: "ops-recovery-fixture",
    variants: {
      android: { runtimeId, host, artifacts: { demo_a: manifest.artifactId } },
    },
  });
  await request(
    "release",
    scope + "/releases/" + release.releaseId + "/publish",
    "POST",
    {},
  );
  await request("release", channel + "/promote", "POST", {
    expectedGeneration: 0,
    releaseId: release.releaseId,
    rolloutBps: 10000,
  });
  const clientCredential = await request(
    "release",
    scope + "/credentials",
    "POST",
    { label: "ops-read", role: "client", ttlMs: 3600000 },
  );
  const declaration = {
    features: { enabled: { type: "boolean", default: false } },
    modules: ["demo_a"],
    protectedModules: [],
  };
  await request("config", "/v1/apps", "POST", {
    appId: "app",
    channels: ["internal"],
    targets: [{ platform: "android", runtimeId, declaration }],
  });
  const configCredential = await request(
    "config",
    channel + "/credentials",
    "POST",
    { role: "client", audienceId: "ops-installation", ttlMs: 3600000 },
  );
  const configWriter = await request(
    "config",
    channel + "/credentials",
    "POST",
    { role: "publisher", audienceId: "ops-publisher", ttlMs: 3600000 },
  );
  await request(
    "config",
    channel + "/configs",
    "POST",
    {
      expectedRevision: 0,
      features: { enabled: true },
      disabledModules: [],
      ttlMs: 3600000,
      platform: "android",
      runtimeId,
    },
    configWriter.token,
  );
  await request("upgrade", "/v1/apps", "POST", {
    appId: "app",
    channels: ["internal"],
    targets: [{ platform: "android", runtimeId }],
  });
  const upgradeCredential = await request(
    "upgrade",
    channel + "/credentials",
    "POST",
    { role: "client", audienceId: "ops-installation", ttlMs: 3600000 },
  );
  const upgradeWriter = await request(
    "upgrade",
    channel + "/credentials",
    "POST",
    { role: "publisher", audienceId: "ops-publisher", ttlMs: 3600000 },
  );
  await request(
    "upgrade",
    channel + "/upgrades",
    "POST",
    {
      expectedRevision: 0,
      platform: "android",
      runtimeId,
      ttlMs: 3600000,
      policy: {
        minimumVersion: "1",
        recommendedVersion: "2",
        minimumBuild: 1,
        recommendedBuild: 2,
        targetId: "internal-android",
        reasonId: "compatibility",
      },
    },
    upgradeWriter.token,
  );
  const debug = await request("debug", "/v1/sessions", "POST", {
    mode: "bundle",
    appId: "app",
    moduleId: "demo_a",
    platform: "android",
    runtimeId,
    sdkVersionRange: "^1.0.0",
    entryRoute: "App",
    artifactManifestUrl: "https://artifacts.example.invalid/a/manifest.json",
    ttlMs: 3600000,
  });
  const telemetryHeaders = {
    "x-foundation-app": "app",
    "x-foundation-environment": "development",
    "x-foundation-runtime": runtimeId,
  };
  await request(
    "telemetry",
    "/v1/batches",
    "POST",
    {
      schemaVersion: 1,
      id: "ops-batch",
      entries: [
        {
          id: "ops-event",
          appId: "app",
          hostVersion: "1",
          runtimeId,
          releaseId: release.releaseId,
          buildId: "ops-module-build",
          time: Date.now(),
          event: "restore",
          level: "info",
          data: { step: 1 },
        },
      ],
    },
    undefined,
    telemetryHeaders,
  );
  const content = Buffer.from("fixture native crash bytes");
  await request(
    "telemetry",
    "/v1/artifacts",
    "POST",
    {
      schemaVersion: 1,
      moduleId: "demo_a",
      buildId: "ops-module-build",
      platform: "android",
      kind: "native-crash",
      assetId: "crash-1",
      sha256: digest(content),
      contentBase64: content.toString("base64"),
      symbolFormat: "tombstone",
    },
    undefined,
    telemetryHeaders,
  );
  return {
    manifest,
    mapId: map.sourceMapId,
    mapSha: digest(mapBytes),
    releaseId: release.releaseId,
    clientToken: clientCredential.token,
    configToken: configCredential.token,
    upgradeToken: upgradeCredential.token,
    debugUrl: debug.sessionUrl,
    telemetryHeaders,
  };
}
export { client, host, runtimeId };
