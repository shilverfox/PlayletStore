import test from "node:test";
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
test("five actual HTTP/SQLite services quiesce, coherent snapshot, isolated restore and durable reads", async (t) => {
  const f = fixture(t),
    managed = await createManagedDeployment(f.root);
  t.after(() => managed.close());
  await managed.start();
  const original = await seed(managed, f);
  await assert.rejects(
    managed.backup(path.join(f.directory, "active-backup")),
    /active-database-copy/,
  );
  await managed.quiesce();
  const snapshot = await managed.backup(path.join(f.directory, "snapshot"));
  assert.equal(snapshot.quiesced, true);
  const restored = path.join(f.directory, "restored");
  restoreSnapshot(snapshot.destination, restored, {
    expectedDigest: snapshot.digest,
  });
  assert.deepEqual(inventory(restored), inventory(snapshot.destination));
  const second = await createManagedDeployment(restored);
  t.after(() => second.close());
  await second.start();
  const req = client(second, f.tokens),
    scope = "/v1/apps/app/environments/development",
    channel = scope + "/channels/internal";
  const resolved = await req(
    "release",
    scope + "/resolve",
    "POST",
    {
      channel: "internal",
      installationId: "ops-installation",
      host,
      minimumGeneration: 1,
    },
    original.clientToken,
  );
  const artifact = resolved.payload.artifacts[0],
    file = artifact.manifest.files[0];
  const bytes = await req(
    "release",
    new URL(artifact.baseUrl).pathname +
      "?path=" +
      encodeURIComponent(file.path),
    "GET",
    undefined,
    artifact.headers.Authorization.slice(7),
  );
  assert.equal(digest(bytes), file.sha256);
  const mapBytes = await req(
    "release",
    scope + "/source-maps/" + original.mapId,
  );
  assert.equal(digest(mapBytes), original.mapSha);
  const cfg = await req(
    "config",
    channel + "/configs/current?platform=android&runtimeId=" + runtimeId,
    "GET",
    undefined,
    original.configToken,
  );
  assert.equal(cfg.payload.config.features.enabled, true);
  const upgrade = await req(
    "upgrade",
    channel + "/upgrades/current?platform=android&runtimeId=" + runtimeId,
    "GET",
    undefined,
    original.upgradeToken,
  );
  assert.equal(upgrade.payload.revision, 1);
  for (const [domain, envelope] of [
    ["release", resolved],
    ["config", cfg],
    ["upgrade", upgrade],
  ])
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonicalJson(envelope.payload)),
        fs.readFileSync(path.join(restored, "config/" + domain + ".pub.pem")),
        Buffer.from(envelope.signature.value, "base64"),
      ),
      true,
    );
  const debug = await req(
    "debug",
    new URL(original.debugUrl).pathname + new URL(original.debugUrl).search,
  );
  assert.equal(debug.moduleId, "demo_a");
  const events = await req(
    "telemetry",
    "/v1/events/read",
    "POST",
    { batchId: "ops-batch" },
    undefined,
    original.telemetryHeaders,
  );
  assert.equal(events.entries[0].event, "restore");
  const crash = await req(
    "telemetry",
    "/v1/artifacts/read",
    "POST",
    {
      moduleId: "demo_a",
      buildId: "ops-module-build",
      platform: "android",
      assetId: "crash-1",
      kind: "native-crash",
    },
    undefined,
    original.telemetryHeaders,
  );
  assert.equal(
    Buffer.from(crash.contentBase64, "base64").toString(),
    "fixture native crash bytes",
  );
  await second.quiesce();
  assert.equal(Object.keys(checkDatabases(restored)).length, 5);
});
test("trust/private-key mismatch and active manager are rejected", async (t) => {
  const f = fixture(t),
    manager = await createManagedDeployment(f.root);
  t.after(() => manager.close());
  await assert.rejects(createManagedDeployment(f.root), /already-managed/);
  const trust = JSON.parse(
    fs.readFileSync(path.join(f.root, "config/trust.json")),
  );
  trust.profiles.config.keys["config-v1"] = "config/release.pub.pem";
  put(f.root, "config/trust.json", trust);
  assert.throws(() => loadDeployment(f.root), /signing-enrollment-mismatch/);
});

test("snapshot corruption, symlinks, wrong trusted digest and existing restore target reject", async (t) => {
  const f = fixture(t),
    managed = await createManagedDeployment(f.root);
  t.after(() => managed.close());
  await managed.start();
  await seed(managed, f);
  await managed.quiesce();
  const snap = await managed.backup(path.join(f.directory, "snapshot"));
  assert.throws(
    () => restoreSnapshot(snap.destination, path.join(f.directory, "restore")),
    /out-of-band/,
  );
  assert.throws(
    () =>
      restoreSnapshot(snap.destination, f.root, {
        expectedDigest: snap.digest,
      }),
    /must-be-new/,
  );
  fs.symlinkSync("/tmp", path.join(snap.destination, "config", "escape"));
  assert.throws(
    () =>
      restoreSnapshot(snap.destination, path.join(f.directory, "bad"), {
        expectedDigest: snap.digest,
      }),
    /symlink/,
  );
  fs.unlinkSync(path.join(snap.destination, "config", "escape"));
  fs.appendFileSync(
    path.join(
      snap.destination,
      "data/release/blobs/app",
      seedArtifactLeaf(snap.destination),
      "entry.js",
    ),
    "tamper",
  );
  assert.throws(
    () =>
      restoreSnapshot(snap.destination, path.join(f.directory, "bad"), {
        expectedDigest: snap.digest,
      }),
    /snapshot-inventory-mismatch/,
  );
});
function seedArtifactLeaf(root) {
  return fs.readdirSync(path.join(root, "data/release/blobs/app"))[0];
}
test("actual supervisor child process control quiesces listeners and snapshots empty five-service state", async (t) => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { control } = await import("./ops-supervisor.mjs");
  const f = fixture(t);
  const child = spawn(
    process.execPath,
    ["packages/tooling/ops-supervisor.mjs", "serve", f.root],
    { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (b) => (stdout += b));
  child.stderr.on("data", (b) => (stderr += b));
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await once(child, "exit");
    }
  });
  const deadline = Date.now() + 10000;
  while (!stdout.includes('"state":"active"')) {
    if (child.exitCode !== null)
      throw Error("supervisor-child-failed " + stderr);
    assert.ok(Date.now() < deadline);
    await new Promise((r) => setTimeout(r, 20));
  }
  const status = await control(f.root, { command: "status" });
  assert.equal(status.state, "active");
  assert.equal(Object.keys(status.services).length, 5);
  for (const { port } of Object.values(status.services)) {
    assert.ok(port > 0);
    assert.ok(![9500, 9800, 9900, 9428].includes(port));
    const health = await fetch("http://127.0.0.1:" + port + "/health");
    assert.equal(health.status, 200);
    await health.text();
  }
  await assert.rejects(
    control(f.root, {
      command: "backup",
      destination: path.join(f.directory, "live-copy"),
    }),
    /active-database/,
  );
  await control(f.root, { command: "quiesce" });
  const backup = await control(f.root, {
    command: "backup",
    destination: path.join(f.directory, "child-snapshot"),
  });
  assert.equal(backup.quiesced, true);
  child.kill("SIGTERM");
  await once(child, "exit");
  assert.equal(child.exitCode, 0);
});

async function rotationFixture(t, { history = false } = {}) {
  const { rotateCandidate } = await import("./ops-rotation.mjs");
  const { createPublicKey } = await import("node:crypto");
  const f = fixture(t),
    managed = await createManagedDeployment(f.root);
  t.after(() => managed.close());
  await managed.start();
  if (history) await seed(managed, f);
  await managed.quiesce();
  const snapshot = await managed.backup(path.join(f.directory, "snapshot")),
    candidate = path.join(f.directory, "candidate");
  restoreSnapshot(snapshot.destination, candidate, {
    expectedDigest: snapshot.digest,
  });
  const attestor = generateKeyPairSync("ed25519"),
    trust = JSON.parse(
      fs.readFileSync(path.join(candidate, "config/trust.json")),
    );
  put(
    candidate,
    "config/fleet-attestor.pub.pem",
    attestor.publicKey.export({ type: "spki", format: "pem" }),
  );
  trust.rotationAttestors = {
    "fleet-fixture": "config/fleet-attestor.pub.pem",
  };
  const profiles = {},
    nextKeys = {},
    priorKeys = {};
  for (const domain of ["release", "config", "upgrade"]) {
    const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
      keyId = domain + "-v2",
      privateKeyFile = "secrets/" + domain + "-v2.pem",
      publicKeyFile = "config/" + domain + "-v2.pub.pem";
    put(
      candidate,
      privateKeyFile,
      keys.privateKey.export({ type: "pkcs8", format: "pem" }),
    );
    put(
      candidate,
      publicKeyFile,
      keys.publicKey.export({ type: "spki", format: "pem" }),
    );
    profiles[domain] = { keyId, privateKeyFile, publicKeyFile };
    nextKeys[domain] = {
      keyId,
      fingerprint: digest(
        keys.publicKey.export({ type: "spki", format: "der" }),
      ),
    };
    priorKeys[domain] = domain + "-v1";
    for (const enrollment of trust.enrollments)
      enrollment.keys[domain].push(keyId);
  }
  put(candidate, "config/trust.json", trust);
  const proof = (stage, extra = {}, now = Date.now()) => {
    const payload = {
      schemaVersion: 1,
      stage,
      status: "passed",
      observedAt: now,
      enrollmentIds: trust.enrollments.map((e) => e.id),
      enrollmentDigest: digest(canonicalJson(trust.enrollments)),
      priorKeys,
      nextKeys,
      ...extra,
    };
    put(candidate, "config/" + stage + "-proof.json", {
      payload,
      keyId: "fleet-fixture",
      signature: sign(
        null,
        Buffer.from(canonicalJson(payload)),
        attestor.privateKey,
      ).toString("base64"),
    });
    return "config/" + stage + "-proof.json";
  };
  return { ...f, candidate, profiles, proof, rotateCandidate };
}
test("offline restored candidate performs signed overlap then delayed revoke without touching source", async (t) => {
  const f = await rotationFixture(t),
    now = Date.now(),
    before = digest(fs.readFileSync(path.join(f.root, "deployment.json")));
  const overlap = f.rotateCandidate(
    f.candidate,
    "overlap",
    { profiles: f.profiles, proofFile: f.proof("overlap", {}, now) },
    { now },
  );
  assert.equal(overlap.stage, "overlap");
  assert.equal(
    loadDeployment(f.candidate).config.services.config.signingKeyId,
    "config-v2",
  );
  assert.equal(
    digest(fs.readFileSync(path.join(f.root, "deployment.json"))),
    before,
  );
  assert.throws(
    () =>
      f.rotateCandidate(
        f.candidate,
        "revoke",
        { proofFile: "config/not-present.json" },
        { now },
      ),
    /overlap-not-expired/,
  );
  const later = overlap.earliestRevokeAt + 1,
    revoked = f.rotateCandidate(
      f.candidate,
      "revoke",
      {
        proofFile: f.proof(
          "revoke",
          { earliestRevokeAt: overlap.earliestRevokeAt },
          later,
        ),
      },
      { now: later },
    );
  assert.equal(revoked.stage, "revoked");
  assert.equal(
    fs.existsSync(path.join(f.candidate, "secrets/config.pem")),
    false,
  );
  loadDeployment(f.candidate);
});
test("rotation refuses empty fleet proof and retained historical release signatures", async (t) => {
  const f = await rotationFixture(t, { history: true }),
    now = Date.now(),
    proofFile = f.proof("overlap", {}, now),
    raw = JSON.parse(fs.readFileSync(path.join(f.candidate, proofFile)));
  raw.payload.enrollmentIds = [];
  put(f.candidate, proofFile, raw);
  assert.throws(
    () =>
      f.rotateCandidate(
        f.candidate,
        "overlap",
        { profiles: f.profiles, proofFile },
        { now },
      ),
    /signature/,
  );
  assert.throws(
    () =>
      f.rotateCandidate(
        f.candidate,
        "overlap",
        {
          profiles: f.profiles,
          proofFile: f.proof("overlap", { enrollmentIds: [] }, now),
        },
        { now },
      ),
    /fleet-coverage-incomplete/,
  );
  const overlap = f.rotateCandidate(
      f.candidate,
      "overlap",
      { profiles: f.profiles, proofFile: f.proof("overlap", {}, now) },
      { now },
    ),
    later = overlap.earliestRevokeAt + 1;
  assert.throws(
    () =>
      f.rotateCandidate(
        f.candidate,
        "revoke",
        {
          proofFile: f.proof(
            "revoke",
            { earliestRevokeAt: overlap.earliestRevokeAt },
            later,
          ),
        },
        { now: later },
      ),
    /historical-release-key-still-referenced/,
  );
  assert.ok(fs.existsSync(path.join(f.candidate, "secrets/release.pem")));
});

test("container policy denies mutable image/root owner and compose has one correctly quoted tmpfs", async () => {
  const { checkContainerPolicy } = await import("./ops-check.mjs");
  const env = {
    FOUNDATION_NODE_IMAGE: "node:24@sha256:" + "a".repeat(64),
    FOUNDATION_UID: "501",
    FOUNDATION_GID: "20",
    FOUNDATION_STATE_ROOT: "/srv/state",
    FOUNDATION_BACKUP_ROOT: "/srv/backups",
  };
  assert.equal(checkContainerPolicy(env).imagePinned, true);
  assert.throws(
    () => checkContainerPolicy({ ...env, FOUNDATION_NODE_IMAGE: "node:24" }),
    /immutable/,
  );
  assert.throws(
    () => checkContainerPolicy({ ...env, FOUNDATION_UID: "0" }),
    /non-root/,
  );
  for(const backup of ['/srv/state','/srv/state/','/srv/state/.','/srv/state/backup','/srv'])
    assert.throws(()=>checkContainerPolicy({...env,FOUNDATION_BACKUP_ROOT:backup}),/separate-backup-mount-required/,backup);
  assert.throws(()=>checkContainerPolicy({...env,FOUNDATION_STATE_ROOT:'/srv/state,target=/' }),/absolute-private-mount-required/);
  const { createRequire } = await import("node:module");
  const yaml = createRequire(
    new URL("../../apps/mobile/package.json", import.meta.url),
  )("yaml");
  const compose = yaml.parse(fs.readFileSync("ops/compose.yaml", "utf8"))
    .services["foundation-control"];
  assert.deepEqual(compose.tmpfs, ["/tmp:rw,noexec,nosuid,size=64m"]);
  assert.equal(compose.read_only, true);
  assert.ok(compose.ports.every((p) => p.startsWith("127.0.0.1:")));
  assert.deepEqual(compose.cap_drop, ["ALL"]);
});

test("failed OS lock acquisition refuses backup and releases all acquired handles for retry", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const f = fixture(t),
    managed = await createManagedDeployment(f.root);
  t.after(() => managed.close());
  await managed.start();
  await managed.quiesce();
  const held = new DatabaseSync(
    path.join(f.root, "data/config/config.lock.sqlite"),
  );
  held.exec("BEGIN EXCLUSIVE");
  try {
    await assert.rejects(
      managed.backup(path.join(f.directory, "locked-snapshot")),
      /locked/,
    );
  } finally {
    held.exec("ROLLBACK");
    held.close();
  }
  const snapshot = await managed.backup(
    path.join(f.directory, "after-lock-released"),
  );
  assert.equal(snapshot.quiesced, true);
});
test("foreign key damage is detected before snapshot publication", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const f = fixture(t),
    managed = await createManagedDeployment(f.root);
  t.after(() => managed.close());
  await managed.start();
  await managed.quiesce();
  const db = new DatabaseSync(path.join(f.root, "data/config/config.sqlite"));
  db.exec(
    "PRAGMA foreign_keys=OFF; INSERT INTO channels VALUES('missing-app','internal')",
  );
  db.close();
  await assert.rejects(
    managed.backup(path.join(f.directory, "bad-fk")),
    /sqlite-foreign-key-config/,
  );
  assert.equal(
    fs.existsSync(path.join(f.directory, "bad-fk/snapshot.json")),
    false,
  );
});
