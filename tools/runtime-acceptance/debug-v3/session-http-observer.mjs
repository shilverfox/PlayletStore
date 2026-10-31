import { createHash } from "node:crypto";

/** Private opt-in telemetry only; never replaces the service request handler. */
export function observeSessionHttp(server, { enabled, record } = {}) {
  if (enabled !== true) return () => {};
  const observe = (request, response) => {
    try {
      if (request.method !== "GET" || typeof request.url !== "string") return;
      const pathname = request.url.split("?", 1)[0];
      const match = /^\/v1\/sessions\/([a-f0-9]{32})$/.exec(pathname);
      if (!match) return;
      const sessionIdSHA256 = createHash("sha256")
        .update(match[1])
        .digest("hex");
      response.once("finish", () => {
        try {
          const pending = record({
            kind: "debug-session-http",
            sessionIdSHA256,
            status: response.statusCode,
          });
          // A diagnostic sink can fail synchronously or asynchronously.
          if (pending && typeof pending.then === "function")
            Promise.resolve(pending).catch(() => {});
        } catch {}
      });
    } catch {}
  };
  server.on("request", observe);
  return () => server.off("request", observe);
}
