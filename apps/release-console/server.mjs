import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
export function createConsoleServer({ target = "http://127.0.0.1:9500" } = {}) {
  const upstream = new URL(target);
  if (
    !["http:", "https:"].includes(upstream.protocol) ||
    upstream.username ||
    upstream.password ||
    upstream.pathname !== "/" ||
    upstream.search ||
    upstream.hash
  )
    throw Error("Invalid upstream origin");
  const root = path.dirname(fileURLToPath(import.meta.url));
  const allowed = {
    "/": "index.html",
    "/index.html": "index.html",
    "/app.mjs": "app.mjs",
    "/api.mjs": "api.mjs",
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
      const headers = {};
      for (const key of [
        "authorization",
        "content-type",
        "content-length",
        "idempotency-key",
        "x-artifact-path",
      ])
        if (req.headers[key] !== undefined) headers[key] = req.headers[key];
      const request = (
        upstream.protocol === "https:" ? httpsRequest : httpRequest
      )(
        targetUrl,
        { method: req.method, headers, timeout: 120000 },
        (response) => {
          res.writeHead(response.statusCode, {
            "Content-Type":
              response.headers["content-type"] ?? "application/json",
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
  });
  server.listen(
    Number(process.env.PORT ?? 9600),
    process.env.HOST ?? "127.0.0.1",
    () => console.log("Foundation release console listening"),
  );
}
