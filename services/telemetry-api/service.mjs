import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { SourceMapConsumer } from "source-map";
import { redact } from "../../packages/foundation-observability/src/index.ts";
export const hash = (value) => createHash("sha256").update(value).digest("hex");
const fail = (status, code) => {
  throw Object.assign(new Error(code), { status });
};
function id(value) {
  if (
    typeof value !== "string" ||
    value.length > 200 ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:@/-]*$/.test(value)
  )
    fail(400, "invalid-identifier");
  return value;
}
function keys(value, required, optional = []) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    required.some((k) => !Object.hasOwn(value, k)) ||
    Object.keys(value).some((k) => ![...required, ...optional].includes(k))
  )
    fail(400, "invalid-schema");
}
function hex(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    fail(400, "invalid-sha256");
  return value;
}
function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    fail(400, "invalid-number");
  return value;
}
function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
function frame(v) {
  keys(v, ["assetId", "bundleSha256", "line", "column"]);
  id(v.assetId);
  hex(v.bundleSha256);
  integer(v.line, 1, 100000000);
  integer(v.column, 0, 100000000);
  return { ...v };
}
function frames(value) {
  if (!Array.isArray(value) || !value.length || value.length > 64)
    fail(400, "invalid-frames");
  return value.map(frame);
}
function diagnostic(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(400, "invalid-diagnostic");
  if (value.kind === "js-crash") {
    keys(
      value,
      ["kind", "platform", "moduleId", "buildId", "frames"],
      ["errorCode"],
    );
    if (!["android", "ios", "harmony"].includes(value.platform))
      fail(400, "invalid-platform");
    id(value.moduleId);
    id(value.buildId);
    if (value.errorCode !== undefined) id(value.errorCode);
    return { ...value, frames: frames(value.frames) };
  }
  if (value.kind === "performance") {
    keys(value, ["kind", "metric", "value", "unit"]);
    id(value.metric);
    if (
      typeof value.value !== "number" ||
      !Number.isFinite(value.value) ||
      value.value < 0 ||
      value.value > 1e15 ||
      !["ms", "bytes", "count", "ratio"].includes(value.unit)
    )
      fail(400, "invalid-metric");
    return { ...value };
  }
  fail(400, "invalid-diagnostic");
}
async function body(req, max) {
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? ""))
    fail(415, "json-required");
  if (
    req.headers["content-encoding"] &&
    req.headers["content-encoding"] !== "identity"
  )
    fail(415, "encoding-unsupported");
  const length = Number(req.headers["content-length"]);
  if (Number.isFinite(length) && length > max) fail(413, "body-too-large");
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) fail(413, "body-too-large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    fail(400, "invalid-json");
  }
}
export function createTelemetryService(config) {
  const permissions = [
    "ingest",
    "symbols:write",
    "symbols:read",
    "crashes:write",
    "crashes:read",
    "events:read",
  ];
  if (!Array.isArray(config.credentials) || !config.credentials.length)
    throw Error("Credentials required");
  const credentials = config.credentials.map((c) => {
    id(c.id);
    hex(c.tokenHash);
    if (!Array.isArray(c.grants) || !c.grants.length)
      throw Error("Grants required");
    return {
      ...c,
      digest: Buffer.from(c.tokenHash, "hex"),
      grants: c.grants.map((g) => {
        id(g.appId);
        id(g.environment);
        id(g.runtimeId);
        if (
          !Array.isArray(g.permissions) ||
          !g.permissions.length ||
          g.permissions.some((p) => !permissions.includes(p))
        )
          throw Error("Invalid permission");
        return { ...g };
      }),
    };
  });
  if (
    new Set(credentials.map((c) => c.id)).size !== credentials.length ||
    new Set(credentials.map((c) => c.tokenHash)).size !== credentials.length
  )
    throw Error("Duplicate credentials");
  const quota = integer(
    config.maxStoredBytes ?? 64 * 1024 * 1024,
    1024,
    1024 * 1024 * 1024,
  );
  const maxRows = integer(config.maxRows ?? 10000, 1, 1000000);
  const now = config.now ?? Date.now;
  const db = new DatabaseSync(config.databasePath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS batches(scope TEXT NOT NULL,id TEXT NOT NULL,payload_hash TEXT NOT NULL,payload TEXT NOT NULL,bytes INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS artifacts(scope TEXT NOT NULL,identity TEXT NOT NULL,sha TEXT NOT NULL,metadata TEXT NOT NULL,content BLOB NOT NULL,bytes INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(scope,identity));
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,credential TEXT,action TEXT NOT NULL,status INTEGER NOT NULL);
 `);
  function audit(credential, action, status) {
    db.prepare(
      "INSERT INTO audit(at,credential,action,status) VALUES(?,?,?,?)",
    ).run(now(), credential ?? null, action, status);
    db.prepare(
      "DELETE FROM audit WHERE id <= (SELECT COALESCE(MAX(id),0)-1000 FROM audit)",
    ).run();
  }
  function authorize(req, permission) {
    const auth = req.headers.authorization;
    const candidate = hash(
      typeof auth === "string" && auth.startsWith("Bearer ")
        ? auth.slice(7)
        : "",
    );
    let credential;
    for (const c of credentials)
      if (timingSafeEqual(c.digest, Buffer.from(candidate, "hex")))
        credential = c;
    if (!credential) fail(401, "unauthorized");
    const appId = id(req.headers["x-foundation-app"]),
      environment = id(req.headers["x-foundation-environment"]),
      runtimeId = id(req.headers["x-foundation-runtime"]);
    if (
      !credential.grants.some(
        (g) =>
          g.appId === appId &&
          g.environment === environment &&
          g.runtimeId === runtimeId &&
          (Array.isArray(permission) ? permission : [permission]).some((p) =>
            g.permissions.includes(p),
          ),
      )
    )
      fail(403, "forbidden");
    return {
      scope: canonical({ appId, environment, runtimeId }),
      appId,
      environment,
      runtimeId,
      credential: credential.id,
    };
  }
  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function capacity(extra) {
    const current = db
      .prepare(
        "SELECT (SELECT COALESCE(SUM(bytes),0) FROM batches)+(SELECT COALESCE(SUM(bytes),0) FROM artifacts) AS bytes,(SELECT COUNT(*) FROM batches)+(SELECT COUNT(*) FROM artifacts) AS rows",
      )
      .get();
    if (current.bytes + extra > quota || current.rows >= maxRows)
      fail(507, "quota-exceeded");
  }
  let active = 0;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    let action = "unknown",
      principal;
    const send = (status, value) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (active >= 8) {
      send(503, { error: "busy" });
      return;
    }
    active++;
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.search || url.hash) fail(400, "query-forbidden");
      action = url.pathname;
      if (req.method === "GET" && action === "/health")
        return send(200, { status: "ok" });
      if (req.method !== "POST") fail(404, "not-found");
      if (action === "/v1/batches") {
        principal = authorize(req, "ingest");
        const input = await body(req, 262144);
        keys(input, ["schemaVersion", "id", "entries"]);
        if (input.schemaVersion !== 1) fail(400, "unsupported-schema");
        id(input.id);
        if (
          !Array.isArray(input.entries) ||
          !input.entries.length ||
          input.entries.length > 256
        )
          fail(400, "invalid-events");
        const seen = new Set();
        const entries = input.entries.map((e) => {
          keys(
            e,
            [
              "appId",
              "hostVersion",
              "runtimeId",
              "releaseId",
              "buildId",
              "id",
              "time",
              "event",
              "level",
              "data",
            ],
            ["moduleId", "sessionId", "requestId", "diagnostic"],
          );
          for (const k of [
            "appId",
            "hostVersion",
            "runtimeId",
            "releaseId",
            "buildId",
            "id",
            "event",
            "moduleId",
            "sessionId",
            "requestId",
          ])
            if (e[k] !== undefined) id(e[k]);
          if (
            e.appId !== principal.appId ||
            e.runtimeId !== principal.runtimeId
          )
            fail(403, "event-scope-mismatch");
          if (seen.has(e.id)) fail(400, "duplicate-event");
          seen.add(e.id);
          integer(e.time, 0, Number.MAX_SAFE_INTEGER);
          if (!["debug", "info", "warn", "error", "critical"].includes(e.level))
            fail(400, "invalid-level");
          let data;
          try {
            data = redact(e.data);
          } catch {
            fail(400, "invalid-event-data");
          }
          const result = {
            ...e,
            data,
            ...(Object.hasOwn(e, "diagnostic")
              ? { diagnostic: diagnostic(e.diagnostic) }
              : {}),
          };
          if (
            result.diagnostic?.kind === "js-crash" &&
            (result.diagnostic.buildId !== e.buildId ||
              (e.moduleId !== undefined &&
                result.diagnostic.moduleId !== e.moduleId))
          )
            fail(400, "diagnostic-build-mismatch");
          if (Buffer.byteLength(JSON.stringify(result)) > 16384)
            fail(413, "event-too-large");
          return result;
        });
        const payload = canonical({ ...input, entries });
        const fingerprint = hash(canonical(input));
        transaction(() => {
          const existing = db
            .prepare("SELECT payload_hash FROM batches WHERE scope=? AND id=?")
            .get(principal.scope, input.id);
          if (existing) {
            if (existing.payload_hash !== fingerprint)
              fail(409, "batch-conflict");
            return;
          }
          capacity(Buffer.byteLength(payload));
          db.prepare("INSERT INTO batches VALUES(?,?,?,?,?,?)").run(
            principal.scope,
            input.id,
            fingerprint,
            payload,
            Buffer.byteLength(payload),
            now(),
          );
        });
        audit(principal.credential, action, 200);
        return send(200, { ack: input.id });
      }
      if (action === "/v1/artifacts") {
        principal = authorize(req, ["symbols:write", "crashes:write"]);
        // Both capabilities remain distinct; choose based on metadata only after bounded parsing.
        const input = await body(req, 12 * 1024 * 1024);
        keys(
          input,
          [
            "schemaVersion",
            "moduleId",
            "buildId",
            "platform",
            "kind",
            "assetId",
            "sha256",
            "contentBase64",
          ],
          ["bundleSha256", "symbolFormat"],
        );
        principal = authorize(
          req,
          input.kind === "native-crash" ? "crashes:write" : "symbols:write",
        );
        if (
          input.schemaVersion !== 1 ||
          !["source-map", "native-symbols", "native-crash"].includes(
            input.kind,
          ) ||
          !["android", "ios", "harmony"].includes(input.platform)
        )
          fail(400, "invalid-artifact");
        id(input.moduleId);
        id(input.buildId);
        id(input.assetId);
        hex(input.sha256);
        if (
          typeof input.contentBase64 !== "string" ||
          input.contentBase64.length % 4 !== 0
        )
          fail(400, "invalid-base64");
        const content = Buffer.from(input.contentBase64, "base64");
        if (content.toString("base64") !== input.contentBase64)
          fail(400, "invalid-base64");
        if (!content.length || content.length > 8 * 1024 * 1024)
          fail(413, "artifact-size");
        if (hash(content) !== input.sha256) fail(422, "digest-mismatch");
        const { contentBase64, ...metadata } = input;
        if (input.kind === "source-map") {
          hex(input.bundleSha256);
          if (input.symbolFormat !== undefined) fail(400, "invalid-artifact");
          let map;
          try {
            map = JSON.parse(
              new TextDecoder("utf-8", { fatal: true }).decode(content),
            );
          } catch {
            fail(400, "invalid-source-map");
          }
          if (
            map.version !== 3 ||
            map.file !== input.assetId ||
            typeof map.mappings !== "string" ||
            map.mappings.length > 2 * 1024 * 1024 ||
            !Array.isArray(map.sources) ||
            map.sources.length > 10000 ||
            map.sources.some((s) => typeof s !== "string" || s.length > 1024) ||
            map.sections !== undefined ||
            !Array.isArray(map.names) ||
            map.names.length > 10000 ||
            map.names.some((n) => typeof n !== "string" || n.length > 256) ||
            (map.sourceRoot !== undefined &&
              (typeof map.sourceRoot !== "string" ||
                map.sourceRoot.length > 1024))
          )
            fail(400, "invalid-source-map");
          try {
            await SourceMapConsumer.with(map, null, (c) => {
              let count = 0;
              c.eachMapping(() => {
                if (++count > 200000) throw Error("mapping-limit");
              });
            });
          } catch {
            fail(400, "invalid-source-map");
          }
        } else {
          if (
            input.bundleSha256 !== undefined ||
            ![
              "dwarf",
              "dsym",
              "proguard",
              "breakpad",
              "tombstone",
              "ips",
              "minidump",
              "harmony-fault",
            ].includes(input.symbolFormat)
          )
            fail(400, "invalid-native-format");
        }
        const identity = canonical({
          moduleId: input.moduleId,
          buildId: input.buildId,
          platform: input.platform,
          kind: input.kind,
          assetId: input.assetId,
        });
        transaction(() => {
          const existing = db
            .prepare(
              "SELECT sha,metadata FROM artifacts WHERE scope=? AND identity=?",
            )
            .get(principal.scope, identity);
          if (existing) {
            if (
              existing.sha !== input.sha256 ||
              existing.metadata !== canonical(metadata)
            )
              fail(409, "artifact-conflict");
            return;
          }
          capacity(content.length);
          db.prepare("INSERT INTO artifacts VALUES(?,?,?,?,?,?,?)").run(
            principal.scope,
            identity,
            input.sha256,
            canonical(metadata),
            content,
            content.length,
            now(),
          );
        });
        audit(principal.credential, action, 201);
        return send(201, { sha256: input.sha256, archived: true });
      }
      if (action === "/v1/symbolicate") {
        principal = authorize(req, "symbols:read");
        const input = await body(req, 65536);
        keys(input, [
          "schemaVersion",
          "moduleId",
          "buildId",
          "platform",
          "frames",
        ]);
        if (
          input.schemaVersion !== 1 ||
          !["android", "ios", "harmony"].includes(input.platform)
        )
          fail(400, "invalid-symbolication");
        id(input.moduleId);
        id(input.buildId);
        const result = [];
        for (const f of frames(input.frames)) {
          const identity = canonical({
            moduleId: input.moduleId,
            buildId: input.buildId,
            platform: input.platform,
            kind: "source-map",
            assetId: f.assetId,
          });
          const artifact = db
            .prepare(
              "SELECT sha,metadata,content FROM artifacts WHERE scope=? AND identity=?",
            )
            .get(principal.scope, identity);
          if (!artifact) {
            result.push({ ...f, status: "missing-symbols" });
            continue;
          }
          if (JSON.parse(artifact.metadata).bundleSha256 !== f.bundleSha256)
            fail(409, "bundle-mismatch");
          if (hash(artifact.content) !== artifact.sha)
            fail(500, "archive-corrupt");
          const original = await SourceMapConsumer.with(
            JSON.parse(Buffer.from(artifact.content).toString("utf8")),
            null,
            (c) => c.originalPositionFor({ line: f.line, column: f.column }),
          );
          result.push({
            ...f,
            status: original.source === null ? "unmapped" : "mapped",
            original,
          });
        }
        audit(principal.credential, action, 200);
        return send(200, { frames: result });
      }
      if (action === "/v1/events/read") {
        principal = authorize(req, "events:read");
        const input = await body(req, 1024);
        keys(input, ["batchId"]);
        id(input.batchId);
        const row = db
          .prepare("SELECT payload FROM batches WHERE scope=? AND id=?")
          .get(principal.scope, input.batchId);
        if (!row) fail(404, "not-found");
        audit(principal.credential, action, 200);
        return send(200, JSON.parse(row.payload));
      }
      if (action === "/v1/artifacts/read") {
        principal = authorize(req, ["symbols:read", "crashes:read"]);
        const input = await body(req, 2048);
        keys(input, ["moduleId", "buildId", "platform", "kind", "assetId"]);
        principal = authorize(
          req,
          input.kind === "native-crash" ? "crashes:read" : "symbols:read",
        );
        for (const key of Object.keys(input)) id(input[key]);
        const row = db
          .prepare(
            "SELECT sha,metadata,content FROM artifacts WHERE scope=? AND identity=?",
          )
          .get(principal.scope, canonical(input));
        if (!row) fail(404, "not-found");
        if (hash(row.content) !== row.sha) fail(500, "archive-corrupt");
        audit(principal.credential, action, 200);
        return send(200, {
          ...JSON.parse(row.metadata),
          contentBase64: Buffer.from(row.content).toString("base64"),
        });
      }
      fail(404, "not-found");
    } catch (error) {
      const status = error.status ?? 500;
      try {
        audit(
          principal?.credential,
          [
            "/v1/batches",
            "/v1/artifacts",
            "/v1/symbolicate",
            "/v1/events/read",
            "/v1/artifacts/read",
          ].includes(action)
            ? action
            : "unknown",
          status,
        );
      } catch {}
      if (!res.headersSent)
        send(status, {
          error: status === 500 ? "internal-error" : error.message,
        });
      else res.destroy();
    } finally {
      active--;
    }
  });
  server.maxConnections = 32;
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.maxRequestsPerSocket = 100;
  return {
    server,
    close: async () => {
      server.closeIdleConnections();
      await new Promise((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
      db.close();
    },
  };
}
