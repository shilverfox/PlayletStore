import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
function parseUpstreamOrigin(value, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === "")) {
    return null;
  }
  const upstream = new URL(value);
  if (
    !["http:", "https:"].includes(upstream.protocol) ||
    upstream.username ||
    upstream.password ||
    upstream.pathname !== "/" ||
    upstream.search ||
    upstream.hash
  )
    throw Error("Invalid upstream origin");
  return upstream;
}
function proxyToUpstream(req, res, targetUrl, upstream, headerAllowlist) {
  const headers = {};
  for (const key of headerAllowlist)
    if (req.headers[key] !== undefined) headers[key] = req.headers[key];
  const request = (
    upstream.protocol === "https:" ? httpsRequest : httpRequest
  )(
    targetUrl,
    { method: req.method, headers, timeout: 120000 },
    (response) => {
      res.writeHead(response.statusCode, {
        "Content-Type": response.headers["content-type"] ?? "application/json",
      });
      response.pipe(res);
    },
  );
  request.on("timeout", () => request.destroy());
  request.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end('{"error":"upstream-unavailable"}');
    } else res.destroy();
  });
  req.on("aborted", () => request.destroy());
  res.on("close", () => request.destroy());
  req.pipe(request);
}
export function createConsoleServer({
  target = "http://127.0.0.1:9500",
  configUpstream,
  upgradeUpstream,
  telemetryUpstream,
} = {}) {
  const upstream = parseUpstreamOrigin(target);
  const opsUpstreams = {
    config: parseUpstreamOrigin(configUpstream, { optional: true }),
    upgrade: parseUpstreamOrigin(upgradeUpstream, { optional: true }),
    telemetry: parseUpstreamOrigin(telemetryUpstream, { optional: true }),
  };
  const root = path.dirname(fileURLToPath(import.meta.url));
  const allowed = {
    "/": "index.html",
    "/index.html": "index.html",
    "/app.mjs": "app.mjs",
    "/api.mjs": "api.mjs",
    "/ops-hub.mjs": "ops-hub.mjs",
    "/style.css": "style.css",
  };
  return createServer(async (req, res) => {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (req.url.startsWith("/api/")) {
      const route = req.url.slice(4);
      if (!/^\/(?:v1\/|health$)/.test(route)) {
        res.writeHead(400);
        res.end("Invalid API path");
        return;
      }
      const targetUrl = new URL(route, upstream);
      if (targetUrl.origin !== upstream.origin) {
        res.writeHead(400);
        res.end("Invalid API origin");
        return;
      }
      proxyToUpstream(req, res, targetUrl, upstream, [
        "authorization",
        "content-type",
        "content-length",
        "idempotency-key",
        "x-artifact-path",
      ]);
      return;
    }
    if (req.url === "/ops-api/status") {
      if (req.method !== "GET") {
        res.writeHead(405, { "Content-Type": "application/json" });
        res.end('{"error":"method-not-allowed"}');
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          services: {
            release: true,
            config: Boolean(opsUpstreams.config),
            upgrade: Boolean(opsUpstreams.upgrade),
            telemetry: Boolean(opsUpstreams.telemetry),
          },
        }),
      );
      return;
    }
    if (req.url.startsWith("/ops-api/")) {
      const match = /^\/ops-api\/(config|upgrade|telemetry)(\/.*)$/.exec(
        req.url,
      );
      if (!match) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end('{"error":"not-found"}');
        return;
      }
      const [, serviceKey, route] = match;
      if (
        route.startsWith("//") ||
        route.includes("\\") ||
        /(?:^|\/)\.\.(?:\/|$|\?)/.test(route) ||
        /%2e%2e/i.test(route)
      ) {
        res.writeHead(400);
        res.end("Invalid API path");
        return;
      }
      const serviceUpstream = opsUpstreams[serviceKey];
      if (!serviceUpstream) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end('{"error":"upstream-not-configured"}');
        return;
      }
      let targetUrl;
      try {
        targetUrl = new URL(route, serviceUpstream);
      } catch {
        res.writeHead(400);
        res.end("Invalid API path");
        return;
      }
      if (targetUrl.origin !== serviceUpstream.origin) {
        res.writeHead(400);
        res.end("Invalid API origin");
        return;
      }
      proxyToUpstream(req, res, targetUrl, serviceUpstream, [
        "authorization",
        "content-type",
        "content-length",
        "accept",
        "idempotency-key",
        "x-foundation-app",
        "x-foundation-environment",
        "x-foundation-runtime",
      ]);
      return;
    }
    if (req.method !== "GET" || !Object.hasOwn(allowed, req.url)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    try {
      const filename = allowed[req.url];
      res.setHeader(
        "Content-Type",
        filename.endsWith(".html")
          ? "text/html; charset=utf-8"
          : filename.endsWith(".css")
            ? "text/css; charset=utf-8"
            : "text/javascript; charset=utf-8",
      );
      res.end(await readFile(path.join(root, filename)));
    } catch {
      res.writeHead(500);
      res.end("Static file unavailable");
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createConsoleServer({
    target: process.env.RELEASE_UPSTREAM ?? "http://127.0.0.1:9500",
    configUpstream: process.env.CONFIG_UPSTREAM,
    upgradeUpstream: process.env.UPGRADE_UPSTREAM,
    telemetryUpstream: process.env.TELEMETRY_UPSTREAM,
  });
  server.listen(
    Number(process.env.PORT ?? 9600),
    process.env.HOST ?? "127.0.0.1",
    () => console.log("Foundation release console listening"),
  );
}
