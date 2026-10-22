import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  stat,
  chmod,
  symlink,
  realpath,
  readdir,
  unlink,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPublicKey, verify } from "node:crypto";
import {
  createArtifactManifest,
  canonicalJson,
} from "../module-contracts/artifact-manifest.mjs";
import { startReleaseDiagnostic } from "./release-diagnostic-server.mjs";
const scope = "/v1/apps/foundation-diagnostic/environments/development";
async function input(root, marker = "a") {
  const installations = {},
    artifacts = [];
  for (const platform of ["android", "ios"]) {
    const host = {
      platform,
      engineId: "synthetic-test-engine",
      bundleFormat: "metro-js",
      runtimeId: `${platform}:sha256:${marker.repeat(64)}`,
      runtimeScope: "build-inputs",
      basePackageFingerprint: "b".repeat(64),
      sdkVersion: "1.0.0",
      sdkCapabilities: [],
      modules: {},
    };
    installations[platform] = { host };
    for (const moduleId of ["demo_a", "demo_b"]) {
      const directory = path.join(root, `${platform}-${moduleId}-${marker}`);
      await mkdir(directory);
      await writeFile(
        path.join(directory, "entry.js"),
        `synthetic-only:${moduleId}:${marker}`,
      );
      const { sdkVersion, modules, ...metadata } = host;
      const manifest = createArtifactManifest(directory, {
        ...metadata,
        moduleId,
        moduleVersion: "0.1.0",
        buildId: `${moduleId}-${marker}`,
        sdkVersionRange: "*",
        routes: ["App"],
        dependencies: {},
        entry: "entry.js",
      });
      artifacts.push({ manifest, directory });
    }
  }
  return { installations, artifacts };
}
async function request(service, route, value, token) {
  const r = await fetch(service.fixture.origin + scope + route, {
    method: value === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": "test-request-" + Math.random().toString(36).slice(2),
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  return { status: r.status, data: await r.json() };
}
async function admin(directory) {
  return JSON.parse(
    await readFile(path.join(directory, "access.json"), "utf8"),
  );
}
async function createRoot() {
  return mkdtemp(path.join(await realpath(os.tmpdir()), "release-diagnostic-"));
}
test("real HTTP/SQLite restart preserves key/artifacts/channel and dynamically provisions scoped fresh clients", async () => {
  const root = await createRoot(),
    directory = path.join(root, "private");
  let service;
  try {
    const inputs = await input(root);
    const options = {
      root,
      directory,
      ...inputs,
      apiPort: 0,
      provisionPort: 0,
      writeFixture: false,
    };
    service = await startReleaseDiagnostic(options);
    const first = service.fixture,
      release = service.publication;
    await assert.rejects(
      startReleaseDiagnostic(options),
      /Data directory already in use/,
    );
    assert.equal(release.generation, 1);
    const a = await admin(directory);
    const one = await (await fetch(first.provisionUrl)).json(),
      two = await (await fetch(first.provisionUrl)).json();
    assert.notEqual(one.token, two.token);
    assert.ok(
      one.expiresAt > Date.now() && one.expiresAt <= Date.now() + 600000,
    );
    const decision = await request(
      service,
      "/resolve",
      {
        channel: "internal",
        installationId: "synthetic-only-installation",
        host: first.hosts.android,
        minimumGeneration: 1,
      },
      one.token,
    );
    assert.equal(decision.status, 200);
    assert.equal(
      verify(
        "sha256",
        Buffer.from(canonicalJson(decision.data.payload)),
        createPublicKey({
          key: Buffer.from(
            first.releasePublicKeys[decision.data.signature.keyId],
            "base64",
          ),
          format: "der",
          type: "spki",
        }),
        Buffer.from(decision.data.signature.value, "base64"),
      ),
      true,
    );
    assert.equal(
      (
        await request(
          service,
          "/channels/internal/promote",
          {
            expectedGeneration: 1,
            releaseId: release.releaseId,
            rolloutBps: 10000,
          },
          one.token,
        )
      ).status,
      403,
    );
    const downloaded = await fetch(
      decision.data.payload.artifacts[0].baseUrl + "?path=entry.js",
      { headers: decision.data.payload.artifacts[0].headers },
    );
    assert.equal(downloaded.status, 200);
    assert.match(await downloaded.text(), /synthetic-only/);
    for (const file of ["bootstrap-token", "signing-key.pem", "access.json"])
      assert.equal(
        (await stat(path.join(directory, file))).mode & 0o777,
        0o600,
      );
    assert.equal((await stat(directory)).mode & 0o777, 0o700);
    const publicText = await readFile(service.fixturePath, "utf8");
    assert.ok(
      !publicText.includes(a.token) &&
        !publicText.includes(one.token) &&
        !publicText.includes("PRIVATE KEY"),
    );
    await assert.rejects(
      stat(path.join(root, "apps/mobile/src/foundation/releaseFixture.json")),
      { code: "ENOENT" },
    );
    await service.close();
    service = await startReleaseDiagnostic(options);
    assert.deepEqual(
      service.fixture.releasePublicKeys,
      first.releasePublicKeys,
    );
    assert.equal(service.publication.releaseId, release.releaseId);
    assert.equal(service.publication.generation, 1);
    const current = await admin(directory);
    assert.notEqual(current.token, a.token);
    assert.equal(
      (await request(service, "/channels/internal", undefined, a.token)).status,
      401,
    );
    assert.equal(
      (await request(service, "/artifacts", undefined, current.token)).data
        .artifacts.length,
      4,
    );
    assert.equal(
      (
        await request(
          service,
          "/channels/internal/history",
          undefined,
          current.token,
        )
      ).data.history.length,
      1,
    );
    // Existing channel advancement is retained rather than reset to a hard-coded generation.
    assert.equal(
      (
        await request(
          service,
          "/channels/internal/promote",
          {
            expectedGeneration: 1,
            releaseId: release.releaseId,
            rolloutBps: 10000,
          },
          current.token,
        )
      ).data.generation,
      2,
    );
    await service.close();
    service = await startReleaseDiagnostic(options);
    assert.equal(service.publication.generation, 2);
    await service.close();
    service = await startReleaseDiagnostic({
      ...options,
      ...(await input(root, "c")),
    });
    assert.deepEqual(
      service.fixture.releasePublicKeys,
      first.releasePublicKeys,
    );
    assert.equal(service.publication.generation, 3);
    assert.notEqual(service.publication.releaseId, release.releaseId);
    assert.equal(
      service.fixture.hosts.android.runtimeId,
      "android:sha256:" + "c".repeat(64),
    );
    const latest = await admin(directory);
    const all = (await request(service, "/artifacts", undefined, latest.token))
      .data.artifacts;
    assert.equal(all.length, 8);
    assert.equal(
      all.filter((a) => a.manifest.moduleVersion === "0.1.1").length,
      4,
    );
    assert.equal(
      (
        await request(
          service,
          "/channels/internal/history",
          undefined,
          latest.token,
        )
      ).data.history.length,
      3,
    );
    await service.close();
    service = await startReleaseDiagnostic({
      ...options,
      installations:
        service.fixture.hosts &&
        Object.fromEntries(
          Object.entries(service.fixture.hosts).map(([p, host]) => [
            p,
            { host },
          ]),
        ),
      artifacts: all
        .filter((a) => a.manifest.runtimeId.endsWith("c".repeat(64)))
        .map((a) => ({
          manifest: a.manifest,
          directory: path.join(
            root,
            `${a.manifest.platform}-${a.manifest.moduleId}-c`,
          ),
        })),
    });
    assert.equal(service.publication.generation, 3);
    await service.setOffline(true);
    await assert.rejects(fetch(service.fixture.provisionUrl));
    await service.setOffline(false);
    assert.equal((await fetch(service.fixture.provisionUrl)).status, 200);
    await service.setOffline(true); // Closing an offline service releases the real SQLite lock.
    await service.close();
  } finally {
    await service?.close();
    await rm(root, { recursive: true, force: true });
  }
});
test("reject symlinks, wide permissions and lost identity; preserve historical data-* directories", async () => {
  const root = await createRoot();
  let service;
  try {
    const inputs = await input(root),
      directory = path.join(root, "private");
    const options = {
      root,
      directory,
      ...inputs,
      apiPort: 0,
      provisionPort: 0,
    };
    await mkdir(directory, { mode: 0o700 });
    await mkdir(path.join(directory, "data-historical"), { mode: 0o700 });
    await writeFile(
      path.join(directory, "data-historical", "sentinel"),
      "must-remain",
    );
    // Old disposable access has no credential ID and belongs to an unrelated historical data-* store.
    await writeFile(
      path.join(directory, "access.json"),
      JSON.stringify({
        appId: "foundation-diagnostic",
        token: "expired-legacy-credential",
      }),
      { mode: 0o600 },
    );
    service = await startReleaseDiagnostic(options);
    await service.close();
    await chmod(path.join(directory, "access.json"), 0o644);
    await assert.rejects(
      startReleaseDiagnostic(options),
      /release-private-file-rejected/,
    );
    await chmod(path.join(directory, "access.json"), 0o600);
    await chmod(path.join(directory, "bootstrap-token"), 0o644);
    await assert.rejects(
      startReleaseDiagnostic(options),
      /release-private-file-rejected/,
    );
    await chmod(path.join(directory, "bootstrap-token"), 0o600);
    const key = await readFile(path.join(directory, "signing-key.pem"));
    await unlink(path.join(directory, "signing-key.pem"));
    await assert.rejects(
      startReleaseDiagnostic(options),
      /release-identity-missing-existing-data/,
    );
    await writeFile(path.join(root, "external-key"), key, { mode: 0o600 });
    await symlink(
      path.join(root, "external-key"),
      path.join(directory, "signing-key.pem"),
    );
    await assert.rejects(
      startReleaseDiagnostic(options),
      /ELOOP|release-private-file/,
    );
    await unlink(path.join(directory, "signing-key.pem"));
    await writeFile(path.join(directory, "signing-key.pem"), key, {
      mode: 0o600,
    });
    const bootstrap = await readFile(path.join(directory, "bootstrap-token"));
    await unlink(path.join(directory, "bootstrap-token"));
    await assert.rejects(
      startReleaseDiagnostic(options),
      /release-identity-missing-existing-data/,
    );
    await writeFile(path.join(directory, "bootstrap-token"), bootstrap, {
      mode: 0o600,
    });
    await chmod(directory, 0o755);
    await assert.rejects(
      startReleaseDiagnostic(options),
      /release-private-directory-rejected/,
    );
    await chmod(directory, 0o700);
    const link = path.join(root, "link");
    await symlink(directory, link);
    await assert.rejects(
      startReleaseDiagnostic({ ...options, directory: link }),
      /release-private-directory-rejected/,
    );
    assert.equal(
      await readFile(
        path.join(directory, "data-historical", "sentinel"),
        "utf8",
      ),
      "must-remain",
    );
    assert.ok((await readdir(directory)).includes("data-historical"));
    service = await startReleaseDiagnostic(options);
    assert.equal(service.publication.generation, 1);
  } finally {
    await service?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("resume a completion-to-gate crash but never replace an operator failed gate", async () => {
  const root = await createRoot(),
    directory = path.join(root, "private");
  let service;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const options = {
      root,
      directory,
      ...(await input(root)),
      apiPort: 0,
      provisionPort: 0,
    };
    service = await startReleaseDiagnostic(options);
    const original = service.publication;
    const access = await admin(directory);
    const artifact = (
      await request(service, "/artifacts", undefined, access.token)
    ).data.artifacts[0];
    await service.close();
    // Fault injection only: recreate the durable boundary after normal API complete and before gate.
    let database = new DatabaseSync(
      path.join(directory, "data/release.sqlite"),
    );
    database
      .prepare("DELETE FROM gates WHERE app=? AND artifact=? AND env=?")
      .run(
        "foundation-diagnostic",
        artifact.manifest.artifactId,
        "development",
      );
    database.close();
    service = await startReleaseDiagnostic(options);
    assert.equal(service.publication.generation, original.generation);
    const current = await admin(directory);
    const gate = (
      await request(
        service,
        `/artifacts/${artifact.manifest.artifactId}/gate`,
        undefined,
        current.token,
      )
    ).data.gate;
    assert.equal(gate.status, "passed");
    const rejected = await fetch(
      service.fixture.origin +
        scope +
        `/artifacts/${artifact.manifest.artifactId}/gate`,
      {
        method: "PUT",
        headers: {
          authorization: `Bearer ${current.token}`,
          "content-type": "application/json",
          "idempotency-key": "operator-failed-gate",
        },
        body: JSON.stringify({
          status: "failed",
          kind: "simulator",
          evidence: "synthetic operator rejection",
          buildId: artifact.manifest.buildId,
        }),
      },
    );
    assert.equal(rejected.status, 200);
    await rejected.arrayBuffer();
    await service.close();
    await assert.rejects(
      startReleaseDiagnostic(options),
      (e) => e.code === "platform-gate-missing",
    );
    database = new DatabaseSync(path.join(directory, "data/release.sqlite"), {
      readOnly: true,
    });
    try {
      assert.equal(
        JSON.parse(
          database
            .prepare("SELECT gate FROM gates WHERE artifact=?")
            .get(artifact.manifest.artifactId).gate,
        ).status,
        "failed",
      );
      assert.equal(
        database
          .prepare("SELECT generation FROM channels WHERE name=?")
          .get("internal").generation,
        original.generation,
      );
    } finally {
      database.close();
    }
  } finally {
    await service?.close();
    await rm(root, { recursive: true, force: true });
  }
});
