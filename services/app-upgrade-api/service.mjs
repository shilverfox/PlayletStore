import { createServer, request } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import path from "node:path";
import { createConfigService } from "../config-api/service.mjs";
import {
  canonical,
  identifier,
  record,
  runtimeIdentifier,
} from "../../packages/foundation-config/src/schema.ts";
import {
  catalog,
  policy,
  policyFeatures,
  upgradeDeclaration,
} from "../../packages/foundation-app-upgrade/src/schema.ts";

const fail = (code, status = 400) => {
  throw Object.assign(Error(code), { code, status });
};
async function jsonBody(req) {
  if (
    !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "") ||
    (req.headers["content-encoding"] &&
      req.headers["content-encoding"] !== "identity")
  )
    fail("json-required", 415);
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 65536) fail("body-too-large", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    fail("invalid-json");
  }
}
/** Dedicated C30 database, signing profile, catalog and listener; C29 instance/state is never modified. */
export async function createAppUpgradeService(options) {
  const directory = path.resolve(options.dataDirectory);
  if (
    existsSync(path.join(directory, "config.sqlite")) &&
    !existsSync(path.join(directory, "upgrade-catalog.sha256"))
  )
    throw Error(
      "Upgrade storage profile missing; existing config database is not adopted",
    );
  const compiled = catalog(options.catalog),
    declaration = upgradeDeclaration(compiled),
    core = createConfigService(options);
  const pin = path.join(
    path.resolve(options.dataDirectory),
    "upgrade-catalog.sha256",
  );
  try {
    const fingerprint = createHash("sha256")
      .update(canonical(compiled))
      .digest("hex");
    try {
      writeFileSync(pin, fingerprint + "\n", { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const stat = lstatSync(pin);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        stat.size !== 65 ||
        readFileSync(pin, "utf8") !== fingerprint + "\n"
      )
        throw Error("Upgrade catalog changed without migration");
    }
    await new Promise((resolve, reject) => {
      core.server.once("error", reject);
      core.server.listen(0, "127.0.0.1", resolve);
    });
  } catch {
    await core.close();
    throw Error("Upgrade storage or trusted catalog rejected");
  }
  const corePort = core.server.address().port;
  const map = async (req) => {
    const url = new URL(req.url, "http://upgrade.local"),
      pathname = url.pathname;
    if (url.username || url.password || /%/.test(pathname))
      fail("invalid-route");
    if (url.search && !/\/upgrades\/(current|history)$/.test(pathname))
      fail("unexpected-query");
    let body,
      mapped = pathname;
    if (pathname === "/health" && req.method === "GET")
      return { pathname: mapped, search: "", body };
    if (pathname === "/v1/apps") {
      if (req.method === "POST") {
        const raw = record(await jsonBody(req), [
            "appId",
            "channels",
            "targets",
          ]),
          appId = identifier(raw.appId);
        if (
          !Array.isArray(raw.channels) ||
          !raw.channels.length ||
          raw.channels.length > 64 ||
          !Array.isArray(raw.targets) ||
          !raw.targets.length ||
          raw.targets.length > 64
        )
          fail("invalid-registration");
        const channels = raw.channels.map(identifier);
        if (
          channels.some(
            (channel) =>
              !compiled.targets.some(
                (t) => t.appId === appId && t.channel === channel,
              ),
          )
        )
          fail("unregistered-upgrade-channel");
        const targets = raw.targets.map((value) => {
          const t = record(value, ["platform", "runtimeId"]);
          if (
            !compiled.targets.some(
              (v) =>
                v.appId === appId &&
                v.platform === t.platform &&
                channels.includes(v.channel),
            )
          )
            fail("unregistered-upgrade-platform");
          return {
            platform: t.platform,
            runtimeId: runtimeIdentifier(t.runtimeId),
            declaration,
          };
        });
        body = { appId, channels, targets };
      } else if (req.method !== "GET") fail("route-not-found", 404);
    } else if (
      /^\/v1\/apps\/[A-Za-z0-9._-]+\/targets$/.test(pathname) &&
      req.method === "POST"
    ) {
      const appId = identifier(pathname.split("/")[3]),
        t = record(await jsonBody(req), ["platform", "runtimeId"]);
      if (
        !compiled.targets.some(
          (v) => v.appId === appId && v.platform === t.platform,
        )
      )
        fail("unregistered-upgrade-platform");
      body = {
        platform: t.platform,
        runtimeId: runtimeIdentifier(t.runtimeId),
        declaration,
      };
    } else {
      const match =
        /^\/v1\/apps\/([A-Za-z0-9._-]+)\/environments\/(development|staging|production)\/channels\/([A-Za-z0-9._-]+)\/(.+)$/.exec(
          pathname,
        );
      if (!match) fail("route-not-found", 404);
      const [, appId, environment, channel, suffix] = match;
      if (
        !compiled.targets.some(
          (t) =>
            t.appId === appId &&
            t.environment === environment &&
            t.channel === channel,
        )
      )
        fail("unregistered-upgrade-scope");
      if (suffix === "upgrades" && req.method === "POST") {
        const r = record(await jsonBody(req), [
          "platform",
          "runtimeId",
          "expectedRevision",
          "ttlMs",
          "policy",
        ]);
        const fixed = policy(r.policy, compiled, {
          appId,
          environment,
          channel,
          platform: r.platform,
        });
        mapped = pathname.replace(/upgrades$/, "configs");
        body = {
          platform: r.platform,
          runtimeId: r.runtimeId,
          expectedRevision: r.expectedRevision,
          ttlMs: r.ttlMs,
          features: policyFeatures(fixed),
          disabledModules: [],
        };
      } else if (suffix === "upgrades/rollback" && req.method === "POST") {
        mapped = pathname.replace(/upgrades\/rollback$/, "configs/rollback");
        body = await jsonBody(req);
      } else if (
        (suffix === "upgrades/current" || suffix === "upgrades/history") &&
        req.method === "GET"
      )
        mapped = pathname.replace("/upgrades/", "/configs/");
      else if (
        (suffix === "credentials" && ["POST", "GET"].includes(req.method)) ||
        (/^credentials\/[A-Za-z0-9._-]+$/.test(suffix) &&
          req.method === "DELETE") ||
        (suffix === "audit" && req.method === "GET")
      ) {
        if (req.method === "POST" || req.method === "DELETE")
          body = await jsonBody(req);
      } else fail("route-not-found", 404);
    }
    return { pathname: mapped, search: url.search, body };
  };
  const upstreams = new Set();
  const server = createServer(async (req, res) => {
    req.setTimeout(15_000, () => req.destroy());
    try {
      const route = await map(req),
        bytes =
          route.body === undefined
            ? undefined
            : Buffer.from(JSON.stringify(route.body));
      const upstream = request({
        hostname: "127.0.0.1",
        port: corePort,
        path: route.pathname + route.search,
        method: req.method,
        agent: false,
        headers: {
          ...(req.headers.authorization
            ? { authorization: req.headers.authorization }
            : {}),
          ...(bytes
            ? {
                "content-type": "application/json",
                "content-length": bytes.length,
              }
            : {}),
        },
      });
      upstreams.add(upstream);
      upstream.setTimeout(15_000, () => upstream.destroy());
      upstream.on("response", (response) => {
        res.writeHead(response.statusCode ?? 502, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        response.on("error", () => res.destroy());
        response.pipe(res);
      });
      upstream.on("error", () => {
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(503, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "upgrade-service-unavailable" }));
        } else res.destroy();
      });
      upstream.on("close", () => upstreams.delete(upstream));
      res.on("close", () => {
        if (!res.writableFinished) upstream.destroy();
      });
      upstream.end(bytes);
    } catch (error) {
      if (res.destroyed) return;
      const code =
        typeof error.code === "string" && /^[a-z0-9-]{1,64}$/.test(error.code)
          ? error.code
          : "invalid-upgrade-request";
      res.writeHead(error.status ?? 400, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: code }));
    }
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  let closed = false;
  return Object.freeze({
    server,
    async close() {
      if (closed) return;
      closed = true;
      for (const req of upstreams) req.destroy();
      await new Promise((resolve) => {
        if (server.listening) {
          server.close(resolve);
          server.closeIdleConnections();
        } else resolve();
      });
      await core.close();
    },
  });
}
