import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { createServer as createSocketServer, createConnection } from "node:net";
import {
  randomBytes,
  generateKeyPairSync,
  createPublicKey,
  sign,
  verify,
  timingSafeEqual,
} from "node:crypto";
import { createReleaseService } from "../../services/release-api/service.mjs";
import { createConfigService } from "../../services/config-api/service.mjs";
import { validateHostAcceptance } from "@foundation/module-runtime/host-acceptance";
import { declaration as validateConfigurationDeclaration } from "@foundation/config/schema";
import { readHostModuleDeclarations } from "./host-module-declarations.mjs";
import { readHostAcceptanceSnapshot } from "./host-acceptance.mjs";
import { compileHostAcceptance } from "./compile-host-acceptance.mjs";
import { verifyModuleBuildReceipt } from "./module-build-receipt.mjs";
import {
  canonicalJson,
  validateArtifactManifest,
  assertHostCompatibility,
} from "@foundation/module-contracts";
import {
  bytes,
  plain,
  ownedDirectory,
  sameDirectory,
  syncDirectory,
  writeJSON,
  json,
  atomic,
  missing,
  digest,
  exact,
  port,
} from "./module-host-acceptance-files.mjs";

const managerRoot = path.resolve(import.meta.dirname, "../..");
const MANAGER_SOURCES = [
  "packages/tooling/module-host-acceptance-files.mjs",
  "packages/tooling/module-host-acceptance-lifecycle.mjs",
  "packages/tooling/module-host-acceptance-cli.mjs",
  "packages/tooling/host-acceptance.mjs",
  "packages/tooling/compile-host-acceptance.mjs",
  "packages/tooling/host-module-declarations.mjs",
  "packages/tooling/module-definitions.mjs",
  "packages/tooling/module-build-receipt.mjs",
  "packages/tooling/runtime-baseline.mjs",
  "packages/foundation-module-runtime/src/host-declarations.ts",
  "packages/foundation-module-runtime/src/host-acceptance.ts",
  "packages/foundation-config/src/schema.ts",
  "packages/foundation-config/package.json",
  "packages/foundation-config/dist/schema.js",
  "packages/module-contracts/artifact-manifest.mjs",
  "packages/module-contracts/platform-artifact-policy.mjs",
  "packages/module-contracts/validate-artifacts.mjs",
  "services/config-api/service.mjs",
  "services/release-api/service.mjs",
  "services/release-api/store.mjs",
  "services/release-api/pagination.mjs",
  "services/release-api/primitives.mjs",
  "services/release-api/s3-store.mjs",
];
export function captureAcceptanceManagerInputs() {
  return {
    formatVersion: 1,
    nodeVersion: process.versions.node,
    opensslVersion: process.versions.openssl,
    files: MANAGER_SOURCES.map((relative) => {
      const raw = bytes(path.join(managerRoot, relative), 2097152);
      return { path: relative, size: raw.length, sha256: digest(raw) };
    }),
  };
}
function assertManager(plan) {
  if (
    canonicalJson(captureAcceptanceManagerInputs()) !==
    canonicalJson(plan.managerInputs)
  )
    throw Error("acceptance-platform-manager-input-drift");
}
const KEY_IDS = {
    release: "generic-host-release-v1",
    configuration: "generic-host-config-v1",
  },
  FORMAT = 1;
const PORT_KEYS = [
  "releaseApi",
  "releaseProvision",
  "configurationApi",
  "configurationProvision",
];
const token = () => randomBytes(32).toString("base64url");
const publicKey = (pem) =>
  createPublicKey(pem)
    .export({ type: "spki", format: "der" })
    .toString("base64");
const pem = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  });
const listen = (server, value, host = "127.0.0.1") =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(value, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
const stop = (server) =>
  new Promise((resolve, reject) => {
    if (!server?.listening) return resolve();
    server.close((e) => (e ? reject(e) : resolve()));
    server.closeAllConnections?.();
  });
const origin = (server) => "http://127.0.0.1:" + server.address().port;
function response(res, status, value) {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(value));
}
async function request(
  base,
  secret,
  route,
  value,
  method = value === undefined ? "GET" : "POST",
) {
  const r = await fetch(base + route, {
    method,
    headers: {
      authorization: "Bearer " + secret,
      ...(value === undefined ? {} : { "content-type": "application/json" }),
      ...(["POST", "PUT", "DELETE"].includes(method)
        ? {
            "Idempotency-Key": route.endsWith("/credentials")
              ? token()
              : digest(
                  Buffer.from(canonicalJson([method, route, value ?? null])),
                ),
          }
        : {}),
    },
    body: value === undefined ? undefined : JSON.stringify(value),
    signal: AbortSignal.timeout(15000),
  });
  const result = await r.json();
  if (!r.ok)
    throw Object.assign(
      Error(
        typeof result.error === "string"
          ? result.error
          : "acceptance-http-failed",
      ),
      { status: r.status },
    );
  return result;
}
function input(options) {
  exact(options, [
    "project",
    "publicConfigPath",
    "privateDirectory",
    "scope",
    "expectedIdentities",
    "platforms",
    "configuration",
    "ports",
  ]);
  const project = options.project,
    privateDirectory = options.privateDirectory,
    publicConfigPath = options.publicConfigPath;
  if (
    typeof project !== "string" ||
    typeof privateDirectory !== "string" ||
    typeof publicConfigPath !== "string" ||
    publicConfigPath !==
      path.join(project, "apps/mobile/module-host-acceptance.json") ||
    privateDirectory === project ||
    privateDirectory.startsWith(project + path.sep) ||
    project.startsWith(privateDirectory + path.sep) ||
    Buffer.byteLength(path.join(privateDirectory, "control.sock")) > 100
  )
    throw Error("acceptance-isolated-path-required");
  const p = plain(project, true);
  if (p.uid !== process.getuid())
    throw Error("acceptance-project-owner-rejected");
  const marker = JSON.parse(
    bytes(path.join(project, "foundation-project.json")),
  );
  if (marker.schemaVersion !== 1 || marker.internalHost !== false)
    throw Error("acceptance-generated-project-required");
  plain(path.dirname(privateDirectory), true);
  exact(options.configuration, ["audienceId", "declaration"]);
  exact(options.ports, PORT_KEYS);
  for (const key of PORT_KEYS) port(options.ports[key]);
  // Schema validation uses a disposable software public point, never a stored or compiled trust key.
  const sampleKey = publicKey(pem());
  const raw = {
    schemaVersion: 1,
    enabled: true,
    profile: "diagnostic-services",
    scope: options.scope,
    expectedIdentities: options.expectedIdentities,
    platforms: options.platforms,
    release: {
      origin: "http://127.0.0.1:19500",
      provisionOrigin: "http://127.0.0.1:19501",
      releasePublicKeys: { [KEY_IDS.release]: sampleKey },
      artifactPublicKeys: { [KEY_IDS.release]: sampleKey },
    },
    configuration: {
      ...options.configuration,
      origin: "http://127.0.0.1:19800",
      provisionOrigin: "http://127.0.0.1:19801",
      publicKeys: { [KEY_IDS.configuration]: sampleKey },
    },
  };
  validateHostAcceptance(raw, readHostModuleDeclarations(project));
  return JSON.parse(
    canonicalJson({
      ...options,
      scope: raw.scope,
      expectedIdentities: raw.expectedIdentities,
      platforms: raw.platforms,
      configuration: options.configuration,
    }),
  );
}
function assertSnapshot(plan) {
  assertManager(plan);
  const current = readHostAcceptanceSnapshot(plan.options.project);
  if (current.rawSha256 !== plan.publicConfigHash || !current.configuration)
    throw Error("acceptance-public-input-drift");
  return current.configuration;
}
function privateFile(base, name) {
  return path.join(base, name);
}
function lockDirectory(base) {
  let fd;
  const lock = path.join(base, "controller.lock");
  try {
    fd = fs.openSync(
      lock,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        fs.constants.O_NOFOLLOW,
      0o600,
    );
  } catch (e) {
    if (e.code === "EEXIST")
      throw Error(
        "acceptance-controller-locked; inspect interrupted owner before explicit recovery",
      );
    throw e;
  }
  const raw = Buffer.from(
    canonicalJson({ formatVersion: 1, pid: process.pid, lockId: token() }) +
      "\n",
  );
  let identity;
  try {
    fs.writeFileSync(fd, raw);
    fs.fsyncSync(fd);
    identity = fs.fstatSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  syncDirectory(base);
  let removed = false;
  return () => {
    if (removed) {
      syncDirectory(base);
      return;
    }
    const s = plain(lock);
    if (
      s.ino !== identity.ino ||
      s.dev !== identity.dev ||
      !bytes(lock, 4096, true).equals(raw)
    )
      throw Error("acceptance-controller-lock-changed");
    fs.unlinkSync(lock);
    removed = true;
    syncDirectory(base);
  };
}

/** Native service factories/actual HTTP, public compile policy, and private keys stay distinct. */
export async function prepareAcceptance(options) {
  const normalized = input(options),
    base = normalized.privateDirectory,
    configPath = normalized.publicConfigPath;
  const managerInputs = captureAcceptanceManagerInputs();
  const beforeRaw = bytes(configPath),
    before = readHostAcceptanceSnapshot(normalized.project);
  if (missing(base) && before.configuration)
    throw Error("acceptance-existing-identity-required");
  let created = false;
  if (missing(base)) {
    fs.mkdirSync(base, { mode: 0o700 });
    created = true;
    syncDirectory(path.dirname(base));
  }
  const directory = ownedDirectory(base),
    unlock = lockDirectory(base),
    servers = [],
    services = [];
  let socketServer,
    closed = false,
    transportsClosed = false,
    phaseDurable = false,
    stoppedDurable = false,
    phase = "starting",
    published = false,
    publishedFixture = false,
    plan,
    credentials,
    controlIdentity,
    tail = Promise.resolve();
  const record = (status) => {
    sameDirectory(base, directory);
    writeJSON(
      path.join(base, "phase.json"),
      { formatVersion: 1, status },
      { secret: true },
    );
    phase = status;
  };
  const readSecret = (name) =>
    bytes(privateFile(base, name), 16384, true).toString("utf8");
  const publicSnapshot = () =>
    Object.freeze({
      formatVersion: 1,
      status: phase,
      project: normalized.project,
      publicConfigHash: plan?.publicConfigHash,
      managerInputsHash: plan
        ? digest(Buffer.from(canonicalJson(plan.managerInputs)))
        : undefined,
      origins: plan?.origins,
      // Only this controller's fully completed publication grants a display mode.
      // A persisted plan/publication is never restart admission evidence.
      internalSimulatorFixture:
        published && phase === "published" && publishedFixture,
      productionReady: false,
    });
  const close = async () => {
    if (stoppedDurable) return;
    sameDirectory(base, directory);
    if (!transportsClosed) {
      if (closed) throw Error("acceptance-resource-cleanup-unknown");
      if (socketServer?.listening && controlIdentity) {
        const stat = fs.lstatSync(path.join(base, "control.sock"));
        if (
          !stat.isSocket() ||
          stat.uid !== process.getuid() ||
          (stat.mode & 0o777) !== 0o600 ||
          stat.ino !== controlIdentity.ino ||
          stat.dev !== controlIdentity.dev
        )
          throw Error("acceptance-control-owner-rejected");
      }
      closed = true;
      published = false;
      publishedFixture = false;
      if (socketServer) await stop(socketServer);
      for (const service of [...services].reverse()) await service.close();
      for (const server of [...servers].reverse()) await stop(server);
      transportsClosed = true;
    }
    sameDirectory(base, directory);
    if (!phaseDurable) {
      record("stopped");
      phaseDurable = true;
    }
    unlock();
    stoppedDurable = true;
  };
  try {
    const identityPath = path.join(base, "identity.json");
    if (missing(identityPath)) {
      if (!created || before.configuration)
        throw Error("acceptance-existing-identity-required");
      for (const name of ["release-key.pem", "config-key.pem"])
        atomic(path.join(base, name), Buffer.from(pem()), { secret: true });
      for (const name of [
        "release-bootstrap",
        "config-bootstrap",
        "control-nonce",
      ])
        atomic(path.join(base, name), Buffer.from(token()), { secret: true });
      writeJSON(
        identityPath,
        {
          formatVersion: 1,
          options: normalized,
          sourceDisabledHash: digest(beforeRaw),
          managerInputs,
        },
        { secret: true },
      );
      record("identity-created");
    }
    const identity = json(identityPath, 131072, true);
    exact(identity, [
      "formatVersion",
      "options",
      "sourceDisabledHash",
      "managerInputs",
    ]);
    if (canonicalJson(identity.managerInputs) !== canonicalJson(managerInputs))
      throw Error("acceptance-platform-manager-input-drift");
    if (
      identity.formatVersion !== FORMAT ||
      typeof identity.sourceDisabledHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(identity.sourceDisabledHash) ||
      canonicalJson(identity.options) !== canonicalJson(normalized)
    )
      throw Error("acceptance-identity-mismatch");
    credentials = {
      releaseKey: readSecret("release-key.pem"),
      configKey: readSecret("config-key.pem"),
      releaseToken: readSecret("release-bootstrap"),
      configToken: readSecret("config-bootstrap"),
      nonce: readSecret("control-nonce"),
    };
    for (const key of ["releaseToken", "configToken", "nonce"])
      if (!/^[A-Za-z0-9_-]{43}$/.test(credentials[key]))
        throw Error("acceptance-private-material-rejected");
    const preparedPath = path.join(base, "prepared.json");
    if (!missing(preparedPath)) {
      plan = json(preparedPath, 131072, true);
      exact(plan, [
        "formatVersion",
        "options",
        "publicConfig",
        "publicConfigHash",
        "origins",
        "managerInputs",
      ]);
      if (
        plan.formatVersion !== FORMAT ||
        canonicalJson(plan.options) !== canonicalJson(normalized) ||
        digest(Buffer.from(canonicalJson(plan.publicConfig) + "\n")) !==
          plan.publicConfigHash
      )
        throw Error("acceptance-prepared-state-rejected");
      if (before.rawSha256 !== plan.publicConfigHash)
        throw Error("acceptance-public-input-drift");
    } else if (
      !created ||
      before.configuration ||
      before.rawSha256 !== identity.sourceDisabledHash
    )
      throw Error(
        "acceptance-incomplete-prepare; preserve state for explicit inspection",
      );
    for (const key of PORT_KEYS) {
      const server = createServer();
      servers.push(server);
      const fixed = plan
        ? Number(new URL(plan.origins[key]).port)
        : normalized.ports[key];
      await listen(server, fixed);
    }
    const [releaseServer, releaseProvision, configServer, configProvision] =
      servers;
    const origins = Object.fromEntries(
      PORT_KEYS.map((key, i) => [key, origin(servers[i])]),
    );
    if (plan && canonicalJson(origins) !== canonicalJson(plan.origins))
      throw Error("acceptance-port-identity-drift");
    const pub = {
      schemaVersion: 1,
      enabled: true,
      profile: "diagnostic-services",
      scope: normalized.scope,
      expectedIdentities: normalized.expectedIdentities,
      platforms: normalized.platforms,
      release: {
        origin: origins.releaseApi,
        provisionOrigin: origins.releaseProvision,
        releasePublicKeys: {
          [KEY_IDS.release]: publicKey(credentials.releaseKey),
        },
        artifactPublicKeys: {
          [KEY_IDS.release]: publicKey(credentials.releaseKey),
        },
      },
      configuration: {
        ...normalized.configuration,
        origin: origins.configurationApi,
        provisionOrigin: origins.configurationProvision,
        publicKeys: {
          [KEY_IDS.configuration]: publicKey(credentials.configKey),
        },
      },
    };
    validateHostAcceptance(pub, readHostModuleDeclarations(normalized.project));
    if (plan && canonicalJson(pub) !== canonicalJson(plan.publicConfig))
      throw Error("acceptance-public-key-or-source-mismatch");
    const release = await createReleaseService({
      dataDirectory: path.join(base, "release-data"),
      bootstrapToken: credentials.releaseToken,
      publicOrigin: origins.releaseApi,
      allowHttp: true,
      artifactKeys: {
        [normalized.scope.appId]: {
          [KEY_IDS.release]: createPublicKey(credentials.releaseKey).export({
            type: "spki",
            format: "pem",
          }),
        },
      },
      signingKeyId: KEY_IDS.release,
      signingPrivateKey: credentials.releaseKey,
      existingServer: releaseServer,
    });
    services.push(release);
    const config = createConfigService({
      dataDirectory: path.join(base, "config-data"),
      bootstrapToken: credentials.configToken,
      signingKeyId: KEY_IDS.configuration,
      signingPrivateKey: credentials.configKey,
      existingServer: configServer,
      publicOrigin: origins.configurationApi,
    });
    services.push(config);
    const scope =
        "/v1/apps/" +
        normalized.scope.appId +
        "/environments/" +
        normalized.scope.environment,
      configScope = scope + "/channels/" + normalized.scope.channel;
    const api = (route, value, method) =>
        request(
          origins.releaseApi,
          credentials.releaseToken,
          route,
          value,
          method,
        ),
      cfg = (route, value, method) =>
        request(
          origins.configurationApi,
          credentials.configToken,
          route,
          value,
          method,
        );
    const provision = (kind) => async (req, res) => {
      const index = kind === "release" ? 1 : 3;
      if (
        req.method !== "GET" ||
        req.url !== "/provision" ||
        req.headers.host !== new URL(origin(servers[index])).host ||
        req.socket.remoteAddress !== "127.0.0.1"
      ) {
        response(res, 404, { error: "not-found" });
        return;
      }
      if (!published || closed) {
        response(res, 503, { error: "acceptance-not-published" });
        return;
      }
      try {
        assertSnapshot(plan);
        const result =
          kind === "release"
            ? await api(scope + "/credentials", {
                label: "Explicit local module acceptance",
                role: "client",
                ttlMs: 600000,
              })
            : await cfg(configScope + "/credentials", {
                role: "client",
                ttlMs: 600000,
                audienceId: normalized.configuration.audienceId,
              });
        response(res, 200, {
          token: result.token,
          expiresAt: result.expiresAt,
          ...(kind === "configuration"
            ? { audienceId: normalized.configuration.audienceId }
            : {}),
        });
      } catch {
        response(res, 503, { error: "acceptance-provision-unavailable" });
      }
    };
    releaseProvision.on("request", provision("release"));
    configProvision.on("request", provision("configuration"));
    if (!plan) {
      const raw = Buffer.from(canonicalJson(pub) + "\n");
      plan = {
        formatVersion: 1,
        options: normalized,
        publicConfig: pub,
        publicConfigHash: digest(raw),
        origins,
        managerInputs,
      };
      writeJSON(preparedPath, plan, { secret: true });
      atomic(configPath, raw, { expectedHash: before.rawSha256 });
    }
    assertSnapshot(plan);
    record("prepared");
    async function publish(options = {}) {
      if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options) ||
        Object.keys(options).some((key) => key !== "internalSimulatorFixture")
      )
        throw Error("acceptance-publish-options-rejected");
      const internalSimulatorFixture =
        options.internalSimulatorFixture ?? false;
      if (typeof internalSimulatorFixture !== "boolean")
        throw Error("acceptance-publish-options-rejected");
      if (closed) throw Error("acceptance-controller-closed");
      const deadline = performance.now() + 540000,
        checkpoint = () => {
          if (performance.now() > deadline)
            throw Error("acceptance-publication-timeout");
        };
      publishedFixture = false;
      try {
        const frozen = capturePublication(plan);
        published = false;
        record("publishing");
        const app = normalized.scope.appId;
        const targets = Object.entries(frozen.hosts).map(
          ([platform, host]) => ({
            platform,
            runtimeId: host.runtimeId,
            declaration: validateConfigurationDeclaration(
              normalized.configuration.declaration,
            ),
          }),
        );
        // Read every exact registration before any release/configuration write.
        // Immutable target mismatches are not repairable by replaying publication.
        const inspectTargets = async () => {
          const absent = [];
          for (const target of targets) {
            const query = new URLSearchParams({
              platform: target.platform,
              runtimeId: target.runtimeId,
            });
            let stored;
            try {
              stored = await cfg("/v1/apps/" + app + "/targets?" + query);
            } catch (error) {
              if (
                error.status === 404 &&
                error.message === "target-not-found"
              ) {
                absent.push(target);
                continue;
              }
              throw error;
            }
            exact(stored, ["appId", "platform", "runtimeId", "declaration"]);
            if (
              stored.appId !== app ||
              stored.platform !== target.platform ||
              stored.runtimeId !== target.runtimeId ||
              canonicalJson(
                validateConfigurationDeclaration(stored.declaration),
              ) !== canonicalJson(target.declaration)
            )
              throw Error("acceptance-configuration-target-mismatch");
          }
          return absent;
        };
        const initialConfigApps = await cfg("/v1/apps");
        if (initialConfigApps.apps.some((a) => a.id === app))
          await inspectTargets();
        const apps = await api("/v1/apps");
        if (!apps.apps.some((a) => a.appId === app))
          await api("/v1/apps", {
            appId: app,
            displayName: "Explicit generic module acceptance",
          });
        const known = (await api(scope + "/modules")).modules;
        for (const id of Object.keys(normalized.expectedIdentities))
          if (!known.some((m) => m.moduleId === id))
            await api(scope + "/modules", {
              moduleId: id,
              displayName: "Explicit " + id,
            });
        const variants = {};
        let needsGate = false;
        for (const item of frozen.artifacts) {
          checkpoint();
          const manifest = item.manifest;
          const envelope = {
            manifest,
            signature: {
              algorithm: "ecdsa-p256-sha256",
              keyId: KEY_IDS.release,
              value: sign(
                "sha256",
                Buffer.from(canonicalJson(manifest)),
                credentials.releaseKey,
              ).toString("base64"),
            },
          };
          const completed = (await api(scope + "/artifacts")).artifacts;
          if (
            !completed.some(
              (a) => a.manifest.artifactId === manifest.artifactId,
            )
          ) {
            const pending = (await api(scope + "/uploads")).uploads.find(
              (u) =>
                u.artifactId === manifest.artifactId && u.status === "pending",
            );
            const upload = pending ?? (await api(scope + "/uploads", envelope));
            for (const f of manifest.files) {
              checkpoint();
              const raw = bytes(path.join(item.directory, f.path), f.size);
              if (raw.length !== f.size || digest(raw) !== f.sha256)
                throw Error("acceptance-output-drift");
              const put = await fetch(
                origins.releaseApi +
                  scope +
                  "/uploads/" +
                  upload.uploadId +
                  "/file",
                {
                  method: "PUT",
                  headers: {
                    authorization: "Bearer " + credentials.releaseToken,
                    "content-type": "application/octet-stream",
                    "content-length": String(f.size),
                    "x-artifact-path": f.path,
                  },
                  body: raw,
                  signal: AbortSignal.timeout(15000),
                },
              );
              await put.arrayBuffer();
              if (!put.ok) throw Error("acceptance-upload-failed");
            }
            await api(scope + "/uploads/" + upload.uploadId + "/complete", {});
          }
          const gate = await api(
            scope + "/artifacts/" + manifest.artifactId + "/gate",
          );
          if (!gate.gate) {
            if (internalSimulatorFixture)
              await api(
                scope + "/artifacts/" + manifest.artifactId + "/gate",
                {
                  status: "passed",
                  kind: "simulator",
                  evidence:
                    "Explicit internal simulator fixture; not device or production evidence",
                  buildId: manifest.buildId,
                },
                "PUT",
              );
            else needsGate = true;
          } else if (
            gate.gate.status !== "passed" ||
            (gate.gate.kind !== "device" &&
              !(internalSimulatorFixture && gate.gate.kind === "simulator"))
          )
            needsGate = true;
          const platform = manifest.platform;
          variants[platform] ??= {
            runtimeId: item.host.runtimeId,
            host: item.host,
            artifacts: {},
          };
          variants[platform].artifacts[manifest.moduleId] = manifest.artifactId;
          // Read actual HTTP metadata and private immutable bytes before combo publication; HTTP grants follow normal resolve.
          const meta = await api(scope + "/artifacts/" + manifest.artifactId);
          if (canonicalJson(meta.manifest) !== canonicalJson(manifest))
            throw Error("acceptance-metadata-readback-failed");
          for (const f of manifest.files) {
            const stored = bytes(
              path.join(
                base,
                "release-data",
                "blobs",
                app,
                manifest.artifactId.slice(7),
                f.path,
              ),
              f.size,
            );
            if (stored.length !== f.size || digest(stored) !== f.sha256)
              throw Error("acceptance-blob-readback-failed");
          }
        }
        assertPublication(plan, frozen);
        if (needsGate) {
          record("awaiting-gate");
          return {
            ...publicSnapshot(),
            promoted: false,
            reason: "actual-gate-required",
          };
        }
        const release = await api(scope + "/releases", {
          schemaVersion: 1,
          buildSource: "explicit-generic-host-acceptance",
          variants,
        });
        await api(scope + "/releases/" + release.releaseId + "/validate", {});
        if (release.status !== "published")
          await api(scope + "/releases/" + release.releaseId + "/publish", {});
        const configApps = await cfg("/v1/apps");
        if (!configApps.apps.some((a) => a.id === app))
          await cfg("/v1/apps", {
            appId: app,
            channels: [normalized.scope.channel],
            targets,
          });
        else
          for (const target of await inspectTargets())
            await cfg("/v1/apps/" + app + "/targets", target);
        const publisher = await cfg(configScope + "/credentials", {
          role: "publisher",
          ttlMs: 600000,
          audienceId: normalized.configuration.audienceId,
        });
        const publishConfig = (route, value) =>
          request(origins.configurationApi, publisher.token, route, value);
        const features = Object.fromEntries(
          Object.entries(normalized.configuration.declaration.features).map(
            ([key, feature]) => [key, feature.default],
          ),
        );
        try {
          for (const target of targets) {
            const query = new URLSearchParams({
              platform: target.platform,
              runtimeId: target.runtimeId,
            });
            const history = await publishConfig(
              configScope + "/configs/history?" + query,
            );
            const last = history.configs[0];
            await publishConfig(configScope + "/configs", {
              platform: target.platform,
              runtimeId: target.runtimeId,
              expectedRevision: last?.revision ?? 0,
              ttlMs: 3600000,
              features,
              disabledModules: [],
            });
          }
        } finally {
          await cfg(
            configScope + "/credentials/" + publisher.credentialId,
            undefined,
            "DELETE",
          );
        }
        checkpoint();
        assertPublication(plan, frozen);
        const current = await api(
          scope + "/channels/" + normalized.scope.channel,
        );
        assertPublication(plan, frozen);
        const channel =
          current.current === release.releaseId
            ? current
            : await api(
                scope + "/channels/" + normalized.scope.channel + "/promote",
                {
                  expectedGeneration: current.generation,
                  releaseId: release.releaseId,
                  rolloutBps: 10000,
                },
              );
        for (const [platform, host] of Object.entries(frozen.hosts)) {
          const resolved = await api(scope + "/resolve", {
            channel: normalized.scope.channel,
            installationId: "explicit-generic-acceptance-readback",
            host,
            minimumGeneration: channel.generation,
          });
          if (
            resolved.signature?.algorithm !== "ecdsa-p256-sha256" ||
            resolved.signature.keyId !== KEY_IDS.release ||
            !verify(
              "sha256",
              Buffer.from(canonicalJson(resolved.payload)),
              createPublicKey(credentials.releaseKey),
              Buffer.from(resolved.signature.value, "base64"),
            ) ||
            resolved.payload.releaseId !== release.releaseId ||
            resolved.payload.platform !== platform ||
            resolved.payload.runtimeId !== host.runtimeId ||
            resolved.payload.generation !== channel.generation
          )
            throw Error("acceptance-envelope-readback-failed");
          if (
            canonicalJson(
              resolved.payload.artifacts.map((a) => a.manifest.moduleId).sort(),
            ) !==
            canonicalJson(Object.keys(normalized.expectedIdentities).sort())
          )
            throw Error("acceptance-envelope-module-set");
          for (const artifact of resolved.payload.artifacts) {
            const local = frozen.artifacts.find(
              (a) =>
                a.manifest.artifactId === artifact.manifest.artifactId &&
                a.manifest.platform === platform,
            );
            if (
              !local ||
              canonicalJson(local.manifest) !==
                canonicalJson(artifact.manifest) ||
              artifact.baseUrl !==
                origins.releaseApi +
                  "/v1/blobs/" +
                  app +
                  "/" +
                  artifact.manifest.artifactId
            )
              throw Error("acceptance-envelope-artifact-rejected");
            for (const f of local.manifest.files) {
              checkpoint();
              const result = await fetch(
                artifact.baseUrl + "?path=" + encodeURIComponent(f.path),
                {
                  headers: artifact.headers,
                  signal: AbortSignal.timeout(15000),
                },
              );
              const raw = Buffer.from(await result.arrayBuffer());
              if (
                result.status !== 200 ||
                raw.length !== f.size ||
                digest(raw) !== f.sha256
              )
                throw Error("acceptance-http-readback-failed");
            }
          }
        }
        assertPublication(plan, frozen);
        publishedFixture = internalSimulatorFixture;
        published = true;
        record("published");
        const report = {
          ...publicSnapshot(),
          releaseId: release.releaseId,
          generation: channel.generation,
          promoted: true,
          productionReady: false,
          clientConsumptionVerified: false,
          projectInputsHash: digest(Buffer.from(canonicalJson(frozen.inputs))),
        };
        writeJSON(
          path.join(base, "publication.json"),
          {
            ...report,
            managerInputs,
            projectInputs: frozen.inputs,
            hosts: frozen.hosts,
          },
          { secret: true },
        );
        return report;
      } catch (error) {
        // A failure may follow a committed server-side CAS. Clear diagnostics
        // only; retain the existing provisioning lifecycle and do not claim rollback.
        publishedFixture = false;
        phase = "failed";
        try {
          record("failed");
        } catch {
          /* retain the original publication error */
        }
        throw error;
      }
    }
    let queued = 0;
    const serialize = (work) => {
      if (queued >= 4) return Promise.reject(Error("acceptance-control-busy"));
      queued++;
      const next = tail.then(work);
      tail = next
        .catch(() => {})
        .finally(() => {
          queued--;
        });
      return next;
    };
    const controlPath = path.join(base, "control.sock");
    if (!missing(controlPath)) throw Error("acceptance-control-path-exists");
    socketServer = createSocketServer((socket) => {
      socket.on("error", () => {});
      let raw = Buffer.alloc(0),
        settled = false;
      socket.setTimeout(3000, () => socket.destroy());
      socket.on("data", (chunk) => {
        if (settled) return;
        raw = Buffer.concat([raw, chunk]);
        if (raw.length > 4096) {
          settled = true;
          socket.destroy();
          return;
        }
        if (raw.includes(10)) {
          settled = true;
          socket.setTimeout(0);
          void (async () => {
            try {
              sameDirectory(base, directory);
              const s = fs.lstatSync(controlPath);
              if (
                !s.isSocket() ||
                s.uid !== process.getuid() ||
                (s.mode & 0o777) !== 0o600 ||
                s.ino !== controlIdentity.ino ||
                s.dev !== controlIdentity.dev
              )
                throw Error("acceptance-control-owner-rejected");
              if (raw.at(-1) !== 10 || raw.indexOf(10) !== raw.length - 1)
                throw Error("acceptance-control-frame-rejected");
              const req = JSON.parse(
                new TextDecoder("utf-8", { fatal: true }).decode(raw),
              );
              exact(req, ["formatVersion", "nonce", "command", "options"]);
              if (!raw.equals(Buffer.from(canonicalJson(req) + "\n")))
                throw Error("acceptance-control-frame-rejected");
              if (
                req.formatVersion !== 1 ||
                typeof req.nonce !== "string" ||
                req.nonce.length !== credentials.nonce.length ||
                !timingSafeEqual(
                  Buffer.from(req.nonce),
                  Buffer.from(credentials.nonce),
                )
              )
                throw Error("acceptance-control-unauthorized");
              if (!["inspect", "publish", "stop"].includes(req.command))
                throw Error("acceptance-control-command-rejected");
              exact(
                req.options,
                req.command === "publish" ? ["internalSimulatorFixture"] : [],
              );
              let result;
              if (req.command === "inspect") result = publicSnapshot();
              else if (req.command === "publish")
                result = await serialize(() => publish(req.options));
              else {
                if (queued >= 4) throw Error("acceptance-control-busy");
                const disconnected = new Promise((resolve) =>
                  socket.once("close", resolve),
                );
                void serialize(async () => {
                  await disconnected;
                  await close();
                }).catch(() => {});
                result = {
                  ...publicSnapshot(),
                  status: "stopping",
                  internalSimulatorFixture: false,
                };
              }
              socket.end(JSON.stringify({ ok: true, result }) + "\n");
            } catch {
              socket.end(
                JSON.stringify({
                  ok: false,
                  error: "acceptance-control-rejected",
                }) + "\n",
              );
            }
          })();
        }
      });
    });
    await new Promise((resolve, reject) => {
      socketServer.once("error", reject);
      socketServer.listen(controlPath, () => {
        socketServer.off("error", reject);
        resolve();
      });
    });
    fs.chmodSync(controlPath, 0o600);
    controlIdentity = fs.lstatSync(controlPath);
    syncDirectory(base);
    return Object.freeze({
      inspect: publicSnapshot,
      publish: (options) => serialize(() => publish(options)),
      close: () => serialize(close),
    });
  } catch (error) {
    try {
      record("failed");
    } catch {}
    if (socketServer) await stop(socketServer).catch(() => {});
    for (const service of [...services].reverse())
      await service.close().catch(() => {});
    for (const server of [...servers].reverse())
      await stop(server).catch(() => {});
    try {
      unlock();
    } catch {}
    throw error;
  }
}

export function capturePublication(plan) {
  const raw = assertSnapshot(plan),
    project = plan.options.project,
    hosts = {},
    artifacts = [],
    inputs = [];
  for (const platform of ["android", "ios"]) {
    const resolved = compileHostAcceptance(platform, project);
    hosts[platform] = resolved.host;
    for (const id of Object.keys(raw.expectedIdentities).sort()) {
      const verified = verifyModuleBuildReceipt(project, id, platform),
        directory = path.join(project, "artifacts/modules", platform, id),
        file = path.join(directory, "foundation-manifest.json"),
        manifest = JSON.parse(bytes(file, 1048576));
      validateArtifactManifest(manifest);
      assertHostCompatibility(manifest, resolved.host);
      if (
        manifest.buildId !== verified.receipt.buildId ||
        manifest.runtimeId !== resolved.host.runtimeId ||
        manifest.moduleId !== id ||
        !manifest.routes.includes("App") ||
        canonicalJson(manifest.files) !==
          canonicalJson(verified.receipt.outputs)
      )
        throw Error("acceptance-manifest-provenance-rejected");
      artifacts.push({ manifest, directory, host: resolved.host });
      inputs.push({
        platform,
        moduleId: id,
        receipt: verified.receipt,
        manifestHash: digest(bytes(file, 1048576)),
      });
    }
  }
  return { hosts, artifacts, inputs };
}
function assertPublication(plan, prior) {
  if (canonicalJson(capturePublication(plan)) !== canonicalJson(prior))
    throw Error("acceptance-publication-input-drift");
}

export async function controlAcceptance(
  privateDirectory,
  command,
  options = {},
) {
  ownedDirectory(privateDirectory);
  const file = path.join(privateDirectory, "control.sock"),
    stat = fs.lstatSync(file);
  if (
    !stat.isSocket() ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o777) !== 0o600
  )
    throw Error("acceptance-control-owner-rejected");
  const nonce = bytes(
    path.join(privateDirectory, "control-nonce"),
    128,
    true,
  ).toString("utf8");
  return new Promise((resolve, reject) => {
    const socket = createConnection(file),
      chunks = [];
    let length = 0;
    socket.setTimeout(600000, () =>
      socket.destroy(Error("acceptance-control-timeout")),
    );
    socket.on("error", reject);
    socket.on("connect", () =>
      socket.write(
        canonicalJson({ formatVersion: 1, nonce, command, options }) + "\n",
      ),
    );
    socket.on("data", (chunk) => {
      length += chunk.length;
      if (length > 65536)
        socket.destroy(Error("acceptance-control-response-too-large"));
      else chunks.push(chunk);
    });
    socket.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks));
        if (v.ok !== true) throw Error("acceptance-control-rejected");
        resolve(v.result);
      } catch (e) {
        reject(e);
      }
    });
  });
}
