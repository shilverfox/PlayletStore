import {
  randomBytes,
  generateKeyPairSync,
  createPublicKey,
  sign,
  createHash,
} from "node:crypto";
import {
  readFile,
  mkdir,
  writeFile,
  lstat,
  open,
  rename,
  unlink,
} from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  canonicalJson,
  validateArtifactManifest,
} from "../module-contracts/artifact-manifest.mjs";
import { createReleaseService } from "../../services/release-api/service.mjs";

const repository = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const appId = "foundation-diagnostic",
  environment = "development",
  keyId = "local-release-test";
const scope = `/v1/apps/${appId}/environments/${environment}`;
const hash = (value) => createHash("sha256").update(value).digest("hex");
async function privateDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const s = await lstat(directory);
  if (!s.isDirectory() || s.isSymbolicLink() || s.mode & 0o077)
    throw Error("release-private-directory-rejected");
  // Reject symlink ancestors as well: an apparently private final directory must not escape through a link.
  let parent = path.resolve(directory);
  while (parent !== path.dirname(parent)) {
    if ((await lstat(parent)).isSymbolicLink())
      throw Error("release-private-directory-rejected");
    parent = path.dirname(parent);
  }
}
async function privateRead(file) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = await handle.stat();
    if (!s.isFile() || s.mode & 0o077 || s.size > 65536)
      throw Error("release-private-file-rejected");
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}
async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return false;
  }
}
async function secret(file, create, allowCreate) {
  try {
    return await privateRead(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    if (!allowCreate) throw Error("release-identity-missing-existing-data");
    try {
      await writeFile(file, create(), { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    return privateRead(file);
  }
}
async function atomic(file, content, privateFile = false) {
  try {
    const s = await lstat(file);
    if (!s.isFile() || s.isSymbolicLink() || (privateFile && s.mode & 0o077))
      throw Error("release-output-rejected");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const temporary = path.join(
    path.dirname(file),
    ".release-" + randomBytes(16).toString("hex"),
  );
  try {
    const handle = await open(temporary, "wx", privateFile ? 0o600 : 0o644);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}
const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
const stop = async (server) => {
  if (!server.listening) return;
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
};
async function request(
  origin,
  token,
  route,
  value,
  method = value === undefined ? "GET" : "POST",
) {
  const r = await fetch(origin + route, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": "diagnostic-" + randomBytes(16).toString("hex"),
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json();
  if (!r.ok)
    throw Object.assign(Error("release-diagnostic-request-rejected"), {
      status: r.status,
      code: data.error,
    });
  return data;
}
const contentIdentity = (m) => {
  const { moduleVersion: _version, artifactId: _id, ...content } = m;
  return canonicalJson(content);
};
function candidateManifest(source, completed) {
  validateArtifactManifest(source);
  // Manifest generators may reuse 0.1.0 across native runtime changes. Never overwrite an immutable server version.
  const same = completed.find(
    (a) => contentIdentity(a.manifest) === contentIdentity(source),
  );
  if (same) return { artifact: same, present: true };
  const versions = new Set(
    completed
      .filter(
        (a) =>
          a.manifest.moduleId === source.moduleId &&
          a.manifest.platform === source.platform,
      )
      .map((a) => a.manifest.moduleVersion),
  );
  const manifest = structuredClone(source);
  const [major, minor, initialPatch] = source.moduleVersion
    .split(".")
    .map(Number);
  let patch = initialPatch;
  while (versions.has(`${major}.${minor}.${patch}`)) {
    patch++;
    if (!Number.isSafeInteger(patch))
      throw Error("release-diagnostic-version-exhausted");
  }
  manifest.moduleVersion = `${major}.${minor}.${patch}`;
  const { artifactId: _id, ...payload } = manifest;
  manifest.artifactId = "sha256:" + hash(canonicalJson(payload));
  validateArtifactManifest(manifest);
  return { artifact: { manifest }, present: false };
}

/** Localhost-only diagnostic host. No production service behavior or current native fixture changes by default. */
export async function startReleaseDiagnostic(options = {}) {
  const root = options.root ?? repository;
  const directory = path.resolve(
    options.directory ?? path.join(root, "artifacts/release-diagnostic"),
  );
  await privateDirectory(directory);
  const dataDirectory = path.join(directory, "data");
  const dataExists = await exists(dataDirectory);
  const accessPath = path.join(directory, "access.json");
  const previousAccess = (await exists(accessPath))
    ? JSON.parse(await privateRead(accessPath))
    : undefined;
  if (
    dataExists &&
    previousAccess &&
    (typeof previousAccess.credentialId !== "string" ||
      !/^[a-f0-9]{32}$/.test(previousAccess.credentialId))
  )
    throw Error("release-access-rejected");
  // An existing store must never acquire a replacement identity after a missing secret.
  const bootstrapToken = await secret(
    path.join(directory, "bootstrap-token"),
    () => randomBytes(32).toString("base64url"),
    !dataExists,
  );
  const signingPrivateKey = await secret(
    path.join(directory, "signing-key.pem"),
    () =>
      generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export(
        { type: "pkcs8", format: "pem" },
      ),
    !dataExists,
  );
  const releasePublic = createPublicKey(signingPrivateKey)
    .export({ type: "spki", format: "der" })
    .toString("base64");
  const artifactPublicKeys = { [keyId]: releasePublic };
  const installations =
    options.installations ??
    JSON.parse(
      await readFile(
        path.join(root, "apps/mobile/src/foundation/installationFixture.json"),
        "utf8",
      ),
    );
  const inputs =
    options.artifacts ??
    (await Promise.all(
      ["android", "ios"].flatMap((platform) =>
        ["demo_a", "demo_b"].map(async (moduleId) => ({
          manifest: JSON.parse(
            await readFile(
              path.join(
                root,
                `artifacts/modules/${platform}/${moduleId}/foundation-manifest.json`,
              ),
              "utf8",
            ),
          ),
          directory: path.join(
            root,
            `artifacts/modules/${platform}/${moduleId}`,
          ),
        })),
      ),
    ));
  for (const platform of ["android", "ios"]) {
    const selected = inputs.filter((i) => i.manifest.platform === platform);
    if (
      selected.length !== 2 ||
      new Set(selected.map((i) => i.manifest.moduleId)).size !== 2 ||
      !selected.every(
        (i) =>
          ["demo_a", "demo_b"].includes(i.manifest.moduleId) &&
          i.manifest.runtimeId === installations[platform]?.host?.runtimeId,
      )
    )
      throw Error("release-diagnostic-input-scope-rejected");
  }
  if (inputs.length !== 4)
    throw Error("release-diagnostic-input-scope-rejected");
  for (const input of inputs) validateArtifactManifest(input.manifest);
  // Port zero is supported for isolated real HTTP tests; reserve the actual loopback listener before service creation.
  let listener = createServer();
  await listen(listener, options.apiPort ?? 9500);
  const apiPort = listener.address().port,
    origin = `http://127.0.0.1:${apiPort}`;
  let service,
    provision,
    offline = false,
    closed = false,
    transitioning = Promise.resolve();
  const fixturePath =
    options.fixturePath ??
    path.join(directory, "releaseFixture.candidate.json");
  const publicationReport =
    options.publicationReport ?? path.join(directory, "publication.json");
  let fixture, publication;
  try {
    service = await createReleaseService({
      dataDirectory,
      bootstrapToken,
      publicOrigin: origin,
      allowHttp: true,
      artifactKeys: {
        [appId]: {
          [keyId]: createPublicKey(signingPrivateKey).export({
            type: "spki",
            format: "pem",
          }),
        },
      },
      signingKeyId: keyId,
      signingPrivateKey,
    });
    await stop(listener);
    listener = service.server;
    await listen(listener, apiPort);
    const api = (route, value, method) =>
      request(origin, bootstrapToken, route, value, method);
    const apps = await api("/v1/apps");
    if (!apps.apps.some((a) => a.appId === appId))
      await api("/v1/apps", {
        appId,
        displayName: "Local RN foundation diagnostic",
      });
    const modules = await api(scope + "/modules");
    for (const moduleId of ["demo_a", "demo_b"])
      if (!modules.modules.some((m) => m.moduleId === moduleId))
        await api(scope + "/modules", {
          moduleId,
          displayName: `Actual Re.Pack ${moduleId}`,
        });
    const completed = (await api(scope + "/artifacts")).artifacts,
      variants = {};
    for (const input of inputs) {
      const { artifact, present } = candidateManifest(
        input.manifest,
        completed,
      );
      const m = artifact.manifest;
      if (!present) {
        artifact.signature = {
          algorithm: "ecdsa-p256-sha256",
          keyId,
          value: sign(
            "sha256",
            Buffer.from(canonicalJson(m)),
            signingPrivateKey,
          ).toString("base64"),
        };
        const pending = (await api(scope + "/uploads")).uploads.find(
          (u) => u.artifactId === m.artifactId && u.status === "pending",
        );
        const upload = pending ?? (await api(scope + "/uploads", artifact));
        for (const file of m.files) {
          const r = await fetch(
            origin + scope + `/uploads/${upload.uploadId}/file`,
            {
              method: "PUT",
              duplex: "half",
              headers: {
                authorization: `Bearer ${bootstrapToken}`,
                "content-type": "application/octet-stream",
                "content-length": String(file.size),
                "x-artifact-path": file.path,
              },
              body: createReadStream(path.join(input.directory, file.path)),
              signal: AbortSignal.timeout(15000),
            },
          );
          await r.arrayBuffer();
          if (!r.ok) throw Error("release-diagnostic-upload-rejected");
        }
        await api(scope + `/uploads/${upload.uploadId}/complete`, {});
        completed.push(artifact);
      }
      const gate = await api(scope + `/artifacts/${m.artifactId}/gate`);
      // Resume a crash between completion and attestation, without overwriting an operator's failed gate.
      if (!gate.gate)
        await api(
          scope + `/artifacts/${m.artifactId}/gate`,
          {
            status: "passed",
            kind: "simulator",
            evidence:
              "internal diagnostic integration only; independent device gate remains pending",
            buildId: m.buildId,
          },
          "PUT",
        );
      const platform = m.platform;
      variants[platform] ??= {
        runtimeId: installations[platform].host.runtimeId,
        host: {
          ...installations[platform].host,
          osApi: platform === "android" ? 34 : 26,
        },
        artifacts: {},
      };
      variants[platform].artifacts[m.moduleId] = m.artifactId;
    }
    const release = await api(scope + "/releases", {
      schemaVersion: 1,
      buildSource: "local-actual-repack-combo",
      variants,
    });
    await api(scope + `/releases/${release.releaseId}/validate`, {});
    if (release.status !== "published")
      await api(scope + `/releases/${release.releaseId}/publish`, {});
    let channel = await api(scope + "/channels/internal");
    if (channel.current !== release.releaseId)
      channel = await api(scope + "/channels/internal/promote", {
        expectedGeneration: channel.generation,
        releaseId: release.releaseId,
        rolloutBps: 10000,
      });
    // Legacy data-* used ephemeral in-memory identities. Never import its credentials into the new store.
    if (dataExists && previousAccess?.credentialId)
      await api(
        scope + "/credentials/" + previousAccess.credentialId,
        {},
        "DELETE",
      );
    const credential = await api(scope + "/credentials", {
      label: "Local browser review",
      role: "admin",
      ttlMs: 86400000,
    });
    await atomic(
      accessPath,
      JSON.stringify(
        {
          appId,
          environment,
          origin,
          token: credential.token,
          credentialId: credential.credentialId,
          expiresAt: credential.expiresAt,
        },
        null,
        2,
      ) + "\n",
      true,
    );
    provision = createServer(async (req, res) => {
      if (
        req.method !== "GET" ||
        req.url !== "/provision" ||
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
          req.socket.remoteAddress,
        )
      ) {
        res.writeHead(404);
        res.end();
        return;
      }
      try {
        const client = await api(scope + "/credentials", {
          label: "Disposable internal simulator",
          role: "client",
          ttlMs: 600000,
        });
        res.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(
          JSON.stringify({ token: client.token, expiresAt: client.expiresAt }),
        );
      } catch {
        res.writeHead(503, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify({ error: "release-provision-unavailable" }));
      }
    });
    await listen(provision, options.provisionPort ?? 9501);
    fixture = {
      enabled: true,
      scope: { appId, environment, channel: "internal" },
      origin,
      provisionUrl: `http://127.0.0.1:${provision.address().port}/provision`,
      releasePublicKeys: { [keyId]: releasePublic },
      artifactPublicKeys,
      hosts: { android: variants.android.host, ios: variants.ios.host },
      expectedIdentities: { demo_a: "demo_a:v1", demo_b: "demo_b:v1" },
    };
    publication = {
      appId,
      environment,
      releaseId: release.releaseId,
      platforms: ["android", "ios"],
      modules: ["demo_a", "demo_b"],
      channel: "internal",
      generation: channel.generation,
      gateKind: "simulator-diagnostic",
      clientConsumptionVerified: false,
    };
    await atomic(fixturePath, JSON.stringify(fixture, null, 2) + "\n");
    await atomic(
      publicationReport,
      JSON.stringify(publication, null, 2) + "\n",
    );
    if (options.writeFixture === true)
      await atomic(
        path.join(root, "apps/mobile/src/foundation/releaseFixture.json"),
        JSON.stringify(fixture, null, 2) + "\n",
      );
  } catch (error) {
    if (provision) await stop(provision);
    if (service) {
      if (!listener.listening) await listen(service.server, 0);
      await service.close();
    } else await stop(listener);
    throw error;
  }
  const ports = { api: apiPort, provision: provision.address().port };
  return {
    fixture,
    publication,
    fixturePath,
    publicationReport,
    setOffline(value) {
      transitioning = transitioning.then(async () => {
        if (closed || offline === value) return;
        if (value) {
          await stop(provision);
          await stop(listener);
        } else {
          await listen(listener, ports.api);
          try {
            await listen(provision, ports.provision);
          } catch (e) {
            await stop(listener);
            throw e;
          }
        }
        offline = value;
      });
      return transitioning;
    },
    async close() {
      await transitioning;
      if (closed) return;
      closed = true;
      await stop(provision);
      if (!service.server.listening) await listen(service.server, 0);
      service.server.closeAllConnections();
      await service.close();
    },
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const reportName = process.env.FOUNDATION_DIAGNOSTIC_PUBLICATION_REPORT;
    if (reportName && !/^artifacts\/[a-z0-9._-]+\.json$/.test(reportName))
      throw Error("release-publication-path-rejected");
    const diagnostic = await startReleaseDiagnostic({
      directory: process.env.FOUNDATION_RELEASE_DIAGNOSTIC_DIRECTORY,
      ...(reportName
        ? { publicationReport: path.join(repository, reportName) }
        : {}),
      apiPort: Number(
        process.env.FOUNDATION_RELEASE_DIAGNOSTIC_API_PORT ?? 9500,
      ),
      provisionPort: Number(
        process.env.FOUNDATION_RELEASE_DIAGNOSTIC_PROVISION_PORT ?? 9501,
      ),
    });
    console.log(
      JSON.stringify({
        service: "foundation-release-diagnostic",
        origin: diagnostic.fixture.origin,
        provisionUrl: diagnostic.fixture.provisionUrl,
        fixture: diagnostic.fixturePath,
        publication: diagnostic.publicationReport,
        generation: diagnostic.publication.generation,
      }),
    );
    process.on("SIGUSR2", () => {
      void diagnostic
        .setOffline(true)
        .catch(() => console.error("release-offline-transition-failed"));
    });
    process.on("SIGUSR1", () => {
      void diagnostic
        .setOffline(false)
        .catch(() => console.error("release-online-transition-failed"));
    });
    for (const signal of ["SIGTERM", "SIGINT"])
      process.once(signal, () => {
        void diagnostic.close().finally(() => process.exit(0));
      });
  } catch (error) {
    console.error(
      "release-diagnostic-start-failed",
      error.code ?? error.message,
    );
    process.exitCode = 1;
  }
}
