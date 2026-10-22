import { randomBytes, generateKeyPairSync, createPublicKey } from "node:crypto";
import {
  readFile,
  writeFile,
  mkdir,
  lstat,
  chmod,
  rename,
  unlink,
} from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createAppUpgradeService } from "../../services/app-upgrade-api/service.mjs";
import {
  catalog,
  featuresPolicy,
} from "../foundation-app-upgrade/src/schema.ts";
import { runtimeIdentifier } from "../foundation-config/src/schema.ts";
const repository = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const scope = Object.freeze({
  appId: "foundation-diagnostic",
  environment: "development",
  channel: "internal",
});
const audienceId = "foundation-upgrade-synthetic-v1";
const basePath = `/v1/apps/${scope.appId}/environments/${scope.environment}/channels/${scope.channel}`;
/** Explicit OS-open test URL. This page offers no installation and is never a public store target. */
export const diagnosticCatalog = catalog({
  targets: [
    ["android", "com.boilerplate"],
    ["ios", "org.reactjs.native.example.Boilerplate"],
  ].map(([platform, binaryAppId]) => ({
    id: `diagnostic-${platform}`,
    ...scope,
    binaryAppId,
    platform,
    distribution: "internal",
    uri: "https://example.com/",
    label: "系统打开测试页（不提供安装）",
  })),
  reasons: {
    compatibility: "当前为内部宿主兼容性验收。测试页面不提供应用安装。",
  },
});
async function privateDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const s = await lstat(directory);
  if (!s.isDirectory() || s.isSymbolicLink())
    throw Error("upgrade-directory-rejected");
  await chmod(directory, 0o700);
}
async function privateRead(file) {
  const s = await lstat(file);
  if (!s.isFile() || s.isSymbolicLink() || s.mode & 0o077 || s.size > 65536)
    throw Error("upgrade-private-file-rejected");
  return readFile(file, "utf8");
}
async function secret(file, create) {
  try {
    return await privateRead(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    try {
      await writeFile(file, create(), { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    return privateRead(file);
  }
}
async function writeAtomic(file, content, mode) {
  try {
    const current = await lstat(file);
    if (!current.isFile() || current.isSymbolicLink())
      throw Error("upgrade-output-rejected");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const temporary = path.join(
    path.dirname(file),
    ".upgrade-" + randomBytes(16).toString("hex"),
  );
  try {
    await writeFile(temporary, content, { flag: "wx", mode });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}
export async function prepareUpgradeCatalog(
  directory = path.join(repository, "artifacts/upgrade-diagnostic"),
) {
  await privateDirectory(directory);
  const catalogPath = path.join(directory, "trusted-upgrade-catalog.json");
  await writeAtomic(
    catalogPath,
    JSON.stringify(diagnosticCatalog, null, 2) + "\n",
    0o644,
  );
  return catalogPath;
}
const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
async function stop(server) {
  if (!server.listening) return;
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
}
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
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json();
  if (!r.ok)
    throw Object.assign(Error("upgrade-diagnostic-request-rejected"), {
      status: r.status,
      code: data.error,
    });
  return data;
}
const query = (platform, runtimeId) =>
  new URLSearchParams({ platform, runtimeId }).toString();
function runtimeTargets(installations) {
  const targets = {};
  for (const p of ["android", "ios"]) {
    const id = runtimeIdentifier(installations[p]?.host?.runtimeId);
    if (!id.startsWith(p + ":sha256:")) throw Error("upgrade-runtime-rejected");
    targets[p] = id;
  }
  return targets;
}
function baseline(platform, mandatory = false) {
  return {
    minimumVersion: mandatory ? "2.0.0" : "1.0.0",
    recommendedVersion: "2.0.0",
    minimumBuild: mandatory ? 2 : 0,
    recommendedBuild: 2,
    targetId: `diagnostic-${platform}`,
    reasonId: "compatibility",
  };
}
/** Dedicated self-host service. Writes only caller-selected artifact candidates, never native source/current fixtures. */
export async function startUpgradeDiagnostic(options = {}) {
  const root = options.root ?? repository,
    directory =
      options.directory ?? path.join(root, "artifacts/upgrade-diagnostic");
  const fixturePath =
    options.fixturePath ??
    path.join(directory, "upgradeFixture.candidate.json");
  const catalogPath =
    options.catalogPath ?? path.join(directory, "trusted-upgrade-catalog.json");
  const installations =
    options.installations ??
    JSON.parse(
      await readFile(
        path.join(root, "apps/mobile/src/foundation/installationFixture.json"),
        "utf8",
      ),
    );
  const runtimeIds = runtimeTargets(installations);
  await privateDirectory(directory);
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
  const keyId = "upgrade-diagnostic-v1",
    publicKey = createPublicKey(signingPrivateKey)
      .export({ type: "spki", format: "der" })
      .toString("base64");
  const service = await createAppUpgradeService({
    dataDirectory: path.join(directory, "data"),
    bootstrapToken,
    signingPrivateKey,
    signingKeyId: keyId,
    catalog: diagnosticCatalog,
  });
  let origin, fixture;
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
      const c = await request(
        origin,
        bootstrapToken,
        basePath + "/credentials",
        { role: "client", ttlMs: 600000, audienceId },
      );
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(
        JSON.stringify({ token: c.token, expiresAt: c.expiresAt, audienceId }),
      );
    } catch {
      res.writeHead(503, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: "upgrade-provision-unavailable" }));
    }
  });
  try {
    await listen(service.server, options.apiPort ?? 9900);
    origin = `http://127.0.0.1:${service.server.address().port}`;
    const apps = await request(origin, bootstrapToken, "/v1/apps");
    if (!apps.apps.some((a) => a.id === scope.appId))
      await request(origin, bootstrapToken, "/v1/apps", {
        appId: scope.appId,
        channels: [scope.channel],
        targets: Object.entries(runtimeIds).map(([platform, runtimeId]) => ({
          platform,
          runtimeId,
        })),
      });
    else
      for (const [platform, runtimeId] of Object.entries(runtimeIds)) {
        try {
          await request(
            origin,
            bootstrapToken,
            `/v1/apps/${scope.appId}/targets`,
            { platform, runtimeId },
          );
        } catch (e) {
          if (e.code !== "immutable-target") throw e;
        }
      }
    const accessPath = path.join(directory, "access.json");
    try {
      const old = JSON.parse(await privateRead(accessPath));
      if (old.credentialId)
        await request(
          origin,
          bootstrapToken,
          basePath + "/credentials/" + encodeURIComponent(old.credentialId),
          {},
          "DELETE",
        );
    } catch (e) {
      if (!["ENOENT", "credential-not-found"].includes(e.code)) throw e;
    }
    const admin = await request(
      origin,
      bootstrapToken,
      basePath + "/credentials",
      { role: "admin", ttlMs: 86400000, audienceId },
    );
    await writeAtomic(
      accessPath,
      JSON.stringify(
        {
          ...scope,
          audienceId,
          origin,
          token: admin.token,
          credentialId: admin.credentialId,
          expiresAt: admin.expiresAt,
          runtimeIds,
        },
        null,
        2,
      ) + "\n",
      0o600,
    );
    for (const [platform, runtimeId] of Object.entries(runtimeIds)) {
      const history = await request(
        origin,
        admin.token,
        basePath + "/upgrades/history?" + query(platform, runtimeId),
      );
      const last = history.configs[0];
      if (!last)
        await request(origin, admin.token, basePath + "/upgrades", {
          platform,
          runtimeId,
          expectedRevision: 0,
          ttlMs: 3600000,
          policy: baseline(platform),
        });
    }
    await listen(provision, options.provisionPort ?? 9901);
    fixture = {
      enabled: true,
      scope,
      audienceId,
      origin,
      provisionUrl: `http://127.0.0.1:${provision.address().port}/provision`,
      publicKeys: { [keyId]: publicKey },
      runtimeIds,
      catalog: diagnosticCatalog,
    };
    await writeAtomic(
      catalogPath,
      JSON.stringify(diagnosticCatalog, null, 2) + "\n",
      0o644,
    );
    await writeAtomic(
      fixturePath,
      JSON.stringify(fixture, null, 2) + "\n",
      0o644,
    );
  } catch (error) {
    await stop(provision);
    await service.close();
    throw error;
  }
  return {
    fixture,
    async close() {
      await stop(provision);
      await service.close();
    },
  };
}
export async function mutateUpgradeDiagnostic({
  directory = path.join(repository, "artifacts/upgrade-diagnostic"),
  action,
  platform = "all",
  ttlMs = 3600000,
}) {
  if (
    !["mandatory", "current", "renew"].includes(action) ||
    !["all", "android", "ios"].includes(platform) ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs < 1000 ||
    ttlMs > 86400000
  )
    throw Error("upgrade-mutation-rejected");
  const access = JSON.parse(
      await privateRead(path.join(directory, "access.json")),
    ),
    location = new URL(access.origin);
  if (
    location.protocol !== "http:" ||
    location.hostname !== "127.0.0.1" ||
    location.pathname !== "/" ||
    location.username ||
    location.password ||
    location.search ||
    location.hash
  )
    throw Error("upgrade-admin-origin-rejected");
  const results = [];
  for (const [target, runtimeId] of Object.entries(access.runtimeIds)) {
    if (platform !== "all" && platform !== target) continue;
    const history = await request(
      access.origin,
      access.token,
      basePath + "/upgrades/history?" + query(target, runtimeId),
    );
    const last = history.configs[0];
    if (!last) throw Error("upgrade-history-missing");
    const raw =
      typeof last.config === "string" ? JSON.parse(last.config) : last.config;
    const policy =
      action === "renew"
        ? featuresPolicy(raw.features, diagnosticCatalog, {
            ...scope,
            platform: target,
          })
        : baseline(target, action === "mandatory");
    const result = await request(
      access.origin,
      access.token,
      basePath + "/upgrades",
      {
        platform: target,
        runtimeId,
        expectedRevision: last.revision,
        ttlMs,
        policy,
      },
    );
    results.push({ platform: target, revision: result.revision });
  }
  return results;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const action = process.argv[2] ?? "serve";
  const directory =
    process.env.FOUNDATION_UPGRADE_DIAGNOSTIC_DIRECTORY ??
    path.join(repository, "artifacts/upgrade-diagnostic");
  try {
    if (action === "catalog") {
      console.log(
        JSON.stringify({
          catalog: await prepareUpgradeCatalog(directory),
          installationOffered: false,
        }),
      );
    } else if (action === "serve") {
      const service = await startUpgradeDiagnostic({ directory });
      console.log(
        JSON.stringify({
          service: "foundation-upgrade-diagnostic",
          origin: service.fixture.origin,
          provisionUrl: service.fixture.provisionUrl,
          catalog: path.join(directory, "trusted-upgrade-catalog.json"),
          fixture: path.join(directory, "upgradeFixture.candidate.json"),
          installationOffered: false,
        }),
      );
      for (const sig of ["SIGINT", "SIGTERM"])
        process.once(sig, () => {
          void service.close().finally(() => process.exit(0));
        });
    } else
      console.log(
        JSON.stringify(
          await mutateUpgradeDiagnostic({
            directory,
            action,
            platform: process.argv[3] ?? "all",
            ttlMs: Number(process.argv[4] ?? 3600000),
          }),
        ),
      );
  } catch {
    console.error("upgrade-diagnostic-failed");
    process.exitCode = 1;
  }
}
