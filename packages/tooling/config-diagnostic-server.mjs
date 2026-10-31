import { randomBytes, generateKeyPairSync, createPublicKey } from "node:crypto";
import { readFile, writeFile, mkdir, lstat, chmod } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createConfigService } from "../../services/config-api/service.mjs";
import {
  canonical,
  declaration,
  runtimeIdentifier,
} from "@foundation/config/schema";

const repository = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const diagnosticDeclaration = declaration({
  features: {
    diagnosticBanner: { type: "boolean", default: false },
    density: {
      type: "string",
      default: "normal",
      values: ["normal", "compact"],
    },
  },
  modules: ["demo_a", "demo_b", "host-recovery"],
  protectedModules: ["host-recovery"],
});
const scope = Object.freeze({
  appId: "foundation-diagnostic",
  environment: "development",
  channel: "internal",
});
const audienceId = "foundation-config-synthetic-v1";
const credentialTtlMs = 600000;
const basePath = `/v1/apps/${scope.appId}/environments/${scope.environment}/channels/${scope.channel}`;
async function privateDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error("Invalid diagnostic private directory");
  await chmod(directory, 0o700);
}
async function privateRead(file) {
  const stat = await lstat(file);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.mode & 0o077 ||
    stat.size > 65536
  )
    throw Error("Diagnostic private file permissions/shape rejected");
  return readFile(file, "utf8");
}
async function secret(file, create) {
  try {
    return await privateRead(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    const content = create();
    try {
      await writeFile(file, content, { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    return privateRead(file);
  }
}
async function request(
  origin,
  token,
  route,
  value,
  method = value === undefined ? "GET" : "POST",
) {
  const response = await fetch(origin + route, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(
      Error(
        `Diagnostic config HTTP ${response.status}: ${data.error ?? "request"}`,
      ),
      { status: response.status, code: data.error },
    );
  return data;
}
const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
const stopListener = (server) =>
  new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(resolve);
    server.closeAllConnections();
  });
const targetQuery = (platform, runtimeId) =>
  new URLSearchParams({ platform, runtimeId }).toString();
function actualTargets(installations) {
  const result = {};
  for (const platform of ["android", "ios", "harmony"])
    if (installations[platform]) {
      const runtimeId = runtimeIdentifier(
        installations[platform].host?.runtimeId,
      );
      if (!runtimeId.startsWith(platform + ":sha256:"))
        throw Error("Diagnostic target must use actual ABI digest identity");
      result[platform] = runtimeId;
    }
  if (!Object.keys(result).length)
    throw Error("No diagnostic installation targets");
  return result;
}
/** Real Node24 HTTP/SQLite fixture. Public fixture contains compiled trust only. */
export async function startConfigDiagnostic(options = {}) {
  const root = options.root ?? repository;
  const directory =
    options.directory ?? path.join(root, "artifacts/config-diagnostic");
  const fixturePath =
    options.fixturePath ??
    path.join(root, "apps/mobile/src/foundation/configFixture.json");
  const installations =
    options.installations ??
    JSON.parse(
      await readFile(
        path.join(root, "apps/mobile/src/foundation/installationFixture.json"),
        "utf8",
      ),
    );
  const runtimeIds = actualTargets(installations);
  const apiPort = options.apiPort ?? 9800,
    provisionPort = options.provisionPort ?? 9801;
  await privateDirectory(directory);
  const fixedDeclaration = await secret(
    path.join(directory, "declaration.json"),
    () => canonical(diagnosticDeclaration),
  );
  if (fixedDeclaration !== canonical(diagnosticDeclaration))
    throw Error(
      "Diagnostic declaration changed; explicit storage migration required",
    );
  const bootstrapToken = await secret(
    path.join(directory, "bootstrap-token"),
    () => randomBytes(32).toString("base64url"),
  );
  const signingPrivateKey = await secret(
    path.join(directory, "signing-key.pem"),
    () =>
      generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export(
        { type: "pkcs8", format: "pem" },
      ),
  );
  const keyId = "config-diagnostic-v1";
  const publicKey = createPublicKey(signingPrivateKey)
    .export({ type: "spki", format: "der" })
    .toString("base64");
  if (options.readOnlyFixture) {
    // V3 qualification freezes these public fields before native compilation.
    // runtimeIds are historical discovery hints; actual native descriptor targets
    // are registered below without rewriting the compiled fixture.
    const compiled = JSON.parse(await readFile(fixturePath, "utf8"));
    const { runtimeIds: _discoveryHints, ...trust } = compiled;
    const expected = {
      enabled: true,
      scope,
      audienceId,
      origin: `http://127.0.0.1:${apiPort}`,
      provisionUrl: `http://127.0.0.1:${provisionPort}/provision`,
      publicKeys: { [keyId]: publicKey },
      declaration: diagnosticDeclaration,
    };
    if (canonical(trust) !== canonical(expected))
      throw Error(
        "Compiled diagnostic public trust differs from prepared issuer",
      );
  }
  const service = await createConfigService({
    dataDirectory: path.join(directory, "data"),
    bootstrapToken,
    signingPrivateKey,
    signingKeyId: keyId,
  });
  const provision = createServer(async (req, res) => {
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
      const credential = await request(
        origin,
        bootstrapToken,
        basePath + "/credentials",
        { role: "client", ttlMs: credentialTtlMs, audienceId },
      );
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({
          token: credential.token,
          expiresAt: credential.expiresAt,
          audienceId,
        }),
      );
    } catch {
      res.writeHead(503, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: "diagnostic-provision-unavailable" }));
    }
  });
  let origin, publicFixture, access;
  try {
    await listen(service.server, apiPort);
    origin = `http://127.0.0.1:${service.server.address().port}`;
    const apps = await request(origin, bootstrapToken, "/v1/apps");
    if (!apps.apps.some((a) => a.id === scope.appId)) {
      await request(origin, bootstrapToken, "/v1/apps", {
        appId: scope.appId,
        channels: [scope.channel],
        targets: Object.entries(runtimeIds).map(([platform, runtimeId]) => ({
          platform,
          runtimeId,
          declaration: diagnosticDeclaration,
        })),
      });
    } else {
      // ABI updates add immutable targets; a conflicting declaration is never silently replaced.
      for (const [platform, runtimeId] of Object.entries(runtimeIds)) {
        try {
          await request(
            origin,
            bootstrapToken,
            `/v1/apps/${scope.appId}/targets`,
            { platform, runtimeId, declaration: diagnosticDeclaration },
          );
        } catch (e) {
          if (e.code !== "immutable-target") throw e;
        }
      }
    }
    const accessPath = path.join(directory, "access.json");
    try {
      const previous = JSON.parse(await privateRead(accessPath));
      if (previous.credentialId)
        await request(
          origin,
          bootstrapToken,
          basePath +
            "/credentials/" +
            encodeURIComponent(previous.credentialId),
          undefined,
          "DELETE",
        );
    } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "credential-not-found") throw e;
    }
    const admin = await request(
      origin,
      bootstrapToken,
      basePath + "/credentials",
      { role: "admin", ttlMs: 86400000, audienceId },
    );
    access = {
      ...scope,
      audienceId,
      origin,
      token: admin.token,
      credentialId: admin.credentialId,
      expiresAt: admin.expiresAt,
      runtimeIds,
    };
    await writeFile(accessPath, JSON.stringify(access, null, 2) + "\n", {
      mode: 0o600,
    });
    for (const [platform, runtimeId] of Object.entries(runtimeIds)) {
      const history = await request(
        origin,
        access.token,
        basePath + "/configs/history?" + targetQuery(platform, runtimeId),
      );
      const last = history.configs[0];
      if (!last || last.expires <= Date.now())
        await request(origin, access.token, basePath + "/configs", {
          platform,
          runtimeId,
          expectedRevision: last?.revision ?? 0,
          ttlMs: 3600000,
          features: last
            ? last.config.features
            : { diagnosticBanner: true, density: "normal" },
          disabledModules: last ? last.config.disabledModules : [],
        });
    }
    await listen(provision, provisionPort);
    publicFixture = {
      enabled: true,
      scope,
      audienceId,
      origin,
      provisionUrl: `http://127.0.0.1:${provision.address().port}/provision`,
      publicKeys: { [keyId]: publicKey },
      declaration: diagnosticDeclaration,
      runtimeIds,
    };
    if (!options.readOnlyFixture)
      await writeFile(
        fixturePath,
        JSON.stringify(publicFixture, null, 2) + "\n",
      );
  } catch (e) {
    await stopListener(provision);
    await service.close();
    throw e;
  }
  let offline = false;
  const controller = {
    fixture: publicFixture,
    async offline() {
      if (offline) return;
      offline = true;
      await Promise.all([
        stopListener(service.server),
        stopListener(provision),
      ]);
    },
    async online() {
      if (!offline) return;
      await listen(service.server, Number(new URL(origin).port));
      await listen(provision, Number(new URL(publicFixture.provisionUrl).port));
      offline = false;
    },
    async close() {
      await stopListener(provision);
      await service.close();
    },
  };
  return controller;
}
/** Authorized test operator CLI uses private admin access and normal config CAS API. */
export async function mutateDiagnostic({
  directory = path.join(repository, "artifacts/config-diagnostic"),
  action,
  platform = "all",
  ttlMs = 3600000,
}) {
  if (
    !["disable", "restore", "renew"].includes(action) ||
    !["all", "android", "ios", "harmony"].includes(platform) ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs < 1000 ||
    ttlMs > 86400000
  )
    throw Error("Invalid diagnostic mutation");
  const access = JSON.parse(
    await privateRead(path.join(directory, "access.json")),
  );
  const location = new URL(access.origin);
  if (
    location.protocol !== "http:" ||
    location.hostname !== "127.0.0.1" ||
    location.username ||
    location.password ||
    location.pathname !== "/"
  )
    throw Error("Diagnostic admin access must remain loopback");
  const results = [];
  for (const [target, runtimeId] of Object.entries(access.runtimeIds)) {
    if (platform !== "all" && platform !== target) continue;
    const history = await request(
      access.origin,
      access.token,
      basePath + "/configs/history?" + targetQuery(target, runtimeId),
    );
    const last = history.configs[0];
    if (!last) throw Error("Diagnostic config missing");
    const current =
      typeof last.config === "string" ? JSON.parse(last.config) : last.config;
    const disabledModules = new Set(current.disabledModules);
    if (action === "disable") disabledModules.add("demo_a");
    if (action === "restore") disabledModules.delete("demo_a");
    const published = await request(
      access.origin,
      access.token,
      basePath + "/configs",
      {
        platform: target,
        runtimeId,
        expectedRevision: last.revision,
        ttlMs,
        features: current.features,
        disabledModules: [...disabledModules],
      },
    );
    results.push({
      platform: target,
      revision: published.revision,
      disabledModules: [...disabledModules],
    });
  }
  if (!results.length) throw Error("Diagnostic platform absent");
  return results;
}
async function main() {
  const [command = "serve", moduleId, ...rest] = process.argv.slice(2);
  const directory =
    process.env.FOUNDATION_CONFIG_DIAGNOSTIC_DIRECTORY ??
    path.join(repository, "artifacts/config-diagnostic");
  if (command === "serve") {
    if (moduleId !== undefined) throw Error("serve takes no arguments");
    const controller = await startConfigDiagnostic({ directory });
    console.log(
      "Internal-only config diagnostic ready on loopback 9800/9801; public trust fixture enabled.",
    );
    let transition = Promise.resolve();
    const keepAlive = setInterval(() => {}, 60000);
    for (const [signal, action] of [
      ["SIGUSR2", "offline"],
      ["SIGUSR1", "online"],
    ])
      process.on(signal, () => {
        transition = transition
          .then(() => controller[action]())
          .then(() => {
            console.log(`Config diagnostic ${action}.`);
          })
          .catch(() => {
            console.error("Config diagnostic listener transition failed.");
          });
      });
    for (const signal of ["SIGTERM", "SIGINT"])
      process.once(signal, () => {
        clearInterval(keepAlive);
        void transition
          .then(() => controller.close())
          .catch(() => {
            process.exitCode = 1;
          });
      });
  } else {
    if (
      !["disable", "restore", "renew"].includes(command) ||
      moduleId !== "demo_a"
    )
      throw Error(
        "Use serve | disable/restore/renew demo_a [--platform android|ios|harmony|all] [--ttl-ms 1000..86400000]",
      );
    let platform = "all",
      ttlMs = 3600000;
    for (let i = 0; i < rest.length; i += 2) {
      if (rest[i] === "--platform" && rest[i + 1]) platform = rest[i + 1];
      else if (rest[i] === "--ttl-ms" && rest[i + 1])
        ttlMs = Number(rest[i + 1]);
      else throw Error("Unknown diagnostic argument");
    }
    console.log(
      JSON.stringify(
        await mutateDiagnostic({ directory, action: command, platform, ttlMs }),
      ),
    );
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch(() => {
    console.error(
      "Config diagnostic failed; check private local setup and port availability.",
    );
    process.exitCode = 1;
  });
