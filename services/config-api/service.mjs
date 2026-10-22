import { createServer, Server } from "node:http";
import {
  createHash,
  createPrivateKey,
  randomBytes,
  sign,
  timingSafeEqual,
} from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import path from "node:path";
import {
  canonical,
  declaration,
  configuration,
  identifier,
  runtimeIdentifier,
  integer,
  record,
} from "../../packages/foundation-config/src/schema.ts";
const hash = (v) => createHash("sha256").update(v).digest("hex");
const fail = (status, code) => {
  throw Object.assign(Error(code), { status });
};
const TOKEN = /^[A-Za-z0-9._~-]{32,256}$/;
const ROLES = {
  admin: ["read", "write", "history", "credentials", "audit"],
  publisher: ["read", "write", "history"],
  reader: ["read", "history"],
  client: ["read"],
};
const env = (v) => {
  if (!["development", "staging", "production"].includes(v))
    fail(400, "invalid-environment");
  return v;
};
const platform = (v) => {
  if (!["android", "ios", "harmony"].includes(v)) fail(400, "invalid-platform");
  return v;
};
async function body(req) {
  if (
    !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "") ||
    (req.headers["content-encoding"] &&
      req.headers["content-encoding"] !== "identity")
  )
    fail(415, "json-required");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) fail(413, "body-too-large");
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
export function createConfigService(config) {
  const existingServer=config.existingServer;
  if(existingServer!==undefined){
    const bound=existingServer instanceof Server ? existingServer.address() : null;
    if(!existingServer.listening || !bound || typeof bound==='string' || bound.address!=='127.0.0.1' || bound.family!=='IPv4' || config.publicOrigin!==`http://127.0.0.1:${bound.port}` || existingServer.listenerCount('request')!==0 || existingServer.listenerCount('upgrade')!==0)throw Error('Existing listener is not an unused exact loopback origin');
  }

  const privateKey = createPrivateKey(config.signingPrivateKey);
  if (
    privateKey.asymmetricKeyType !== "ec" ||
    privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1" ||
    !TOKEN.test(config.bootstrapToken)
  )
    throw Error("Invalid config service key or bootstrap token");
  const keyId = identifier(config.signingKeyId),
    clock = config.now ?? Date.now;
  const maxTtlMs = integer(config.maxTtlMs ?? 86400000, 1000, 86400000),
    maxCredentialTtlMs = integer(
      config.maxCredentialTtlMs ?? 86400000,
      1000,
      86400000,
    );
  const directory = path.resolve(config.dataDirectory);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const lock = new DatabaseSync(path.join(directory, "config.lock.sqlite"));
  let db;
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
    db = new DatabaseSync(path.join(directory, "config.sqlite"));
    db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS apps(id TEXT PRIMARY KEY,created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS channels(app TEXT NOT NULL,channel TEXT NOT NULL,PRIMARY KEY(app,channel),FOREIGN KEY(app) REFERENCES apps(id));
 CREATE TABLE IF NOT EXISTS targets(app TEXT NOT NULL,platform TEXT NOT NULL,runtime TEXT NOT NULL,declaration TEXT NOT NULL,PRIMARY KEY(app,platform,runtime),FOREIGN KEY(app) REFERENCES apps(id));
 CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY,hash TEXT NOT NULL UNIQUE,app TEXT NOT NULL,env TEXT NOT NULL,channel TEXT NOT NULL,role TEXT NOT NULL,permissions TEXT NOT NULL,audience TEXT NOT NULL,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS policies(app TEXT NOT NULL,env TEXT NOT NULL,channel TEXT NOT NULL,platform TEXT NOT NULL,runtime TEXT NOT NULL,revision INTEGER NOT NULL,issued INTEGER NOT NULL,expires INTEGER NOT NULL,config TEXT NOT NULL,source INTEGER,PRIMARY KEY(app,env,channel,platform,runtime,revision));
 CREATE TABLE IF NOT EXISTS pointers(app TEXT NOT NULL,env TEXT NOT NULL,channel TEXT NOT NULL,platform TEXT NOT NULL,runtime TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(app,env,channel,platform,runtime));
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,actor TEXT NOT NULL,app TEXT,env TEXT,channel TEXT,action TEXT NOT NULL,detail TEXT NOT NULL);
 `);
    chmodSync(path.join(directory, "config.sqlite"), 0o600);
    chmodSync(path.join(directory, "config.lock.sqlite"), 0o600);
  } catch {
    try {
      db?.close();
    } catch {}
    try {
      lock.exec("ROLLBACK");
    } catch {}
    try {
      lock.close();
    } catch {}
    throw Error("Config data directory unavailable or already locked");
  }
  const bootstrapHash = hash(config.bootstrapToken);
  const now = () => integer(clock());
  const tx = (work) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const audit = (actor, scope, action, detail = {}) =>
    db
      .prepare(
        "INSERT INTO audit(at,actor,app,env,channel,action,detail)VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        now(),
        actor.id,
        scope?.app ?? null,
        scope?.env ?? null,
        scope?.channel ?? null,
        action,
        canonical(detail),
      );
  const authenticate = (req) => {
    const auth = req.headers.authorization;
    if (
      typeof auth !== "string" ||
      !auth.startsWith("Bearer ") ||
      !TOKEN.test(auth.slice(7))
    )
      fail(401, "unauthorized");
    const digest = hash(auth.slice(7));
    if (timingSafeEqual(Buffer.from(digest), Buffer.from(bootstrapHash)))
      return { id: "bootstrap", bootstrap: true };
    const actor = db
      .prepare("SELECT * FROM credentials WHERE hash=?")
      .get(digest);
    if (!actor || actor.revoked || actor.expires <= now())
      fail(401, "unauthorized");
    return actor;
  };
  const permit = (actor, s, permission) => {
    if (actor.bootstrap) {
      if (permission === "credentials") return;
      fail(403, "scoped-credential-required");
    }
    const current = db
      .prepare("SELECT * FROM credentials WHERE id=?")
      .get(actor.id);
    if (!current || current.revoked || current.expires <= now())
      fail(401, "unauthorized");
    if (
      current.app !== s.app ||
      current.env !== s.env ||
      current.channel !== s.channel ||
      !JSON.parse(current.permissions).includes(permission)
    )
      fail(403, "forbidden");
  };
  const registered = (s) => {
    if (
      !db
        .prepare("SELECT 1 FROM channels WHERE app=? AND channel=?")
        .get(s.app, s.channel)
    )
      fail(404, "scope-not-found");
  };
  const target = (s, p, r) => {
    const found = db
      .prepare(
        "SELECT declaration FROM targets WHERE app=? AND platform=? AND runtime=?",
      )
      .get(s.app, platform(p), runtimeIdentifier(r));
    if (!found) fail(404, "target-not-found");
    return declaration(JSON.parse(found.declaration));
  };
  const latest = (s, p, r) =>
    db
      .prepare(
        "SELECT p.* FROM pointers x JOIN policies p USING(app,env,channel,platform,runtime,revision) WHERE app=? AND env=? AND channel=? AND platform=? AND runtime=?",
      )
      .get(s.app, s.env, s.channel, p, r);
  const signing = (row, actor) => {
    const payload = {
      schemaVersion: 1,
      declarationSha256: hash(
        canonical(target({ app: row.app }, row.platform, row.runtime)),
      ),
      appId: row.app,
      environment: row.env,
      channel: row.channel,
      platform: row.platform,
      runtimeId: row.runtime,
      audienceId: actor.audience,
      revision: row.revision,
      issuedAt: row.issued,
      expiresAt: Math.min(row.expires, actor.expires),
      config: JSON.parse(row.config),
    };
    return {
      payload,
      signature: {
        algorithm: "ecdsa-p256-sha256",
        keyId,
        value: sign(
          "sha256",
          Buffer.from(canonical(payload)),
          privateKey,
        ).toString("base64"),
      },
    };
  };
  const publish = (s, p, r, input, actor, from) =>
    tx(() => {
      permit(actor, s, "write");
      const old = latest(s, p, r),
        expected = integer(input.expectedRevision);
      if (expected !== (old?.revision ?? 0)) fail(409, "revision-conflict");
      if (expected >= Number.MAX_SAFE_INTEGER) fail(409, "revision-exhausted");
      const declared = target(s, p, r);
      let value;
      if (from) {
        const source = integer(input.sourceRevision, 1),
          row = db
            .prepare(
              "SELECT config FROM policies WHERE app=? AND env=? AND channel=? AND platform=? AND runtime=? AND revision=?",
            )
            .get(s.app, s.env, s.channel, p, r, source);
        if (!row) fail(404, "revision-not-found");
        value = configuration(JSON.parse(row.config), declared);
      } else
        value = configuration(
          { features: input.features, disabledModules: input.disabledModules },
          declared,
          true,
        );
      const ttl = integer(input.ttlMs, 1000, maxTtlMs),
        revision = expected + 1,
        issued = now(),
        expires = issued + ttl;
      db.prepare("INSERT INTO policies VALUES(?,?,?,?,?,?,?,?,?,?)").run(
        s.app,
        s.env,
        s.channel,
        p,
        r,
        revision,
        issued,
        expires,
        canonical(value),
        from ? input.sourceRevision : null,
      );
      db.prepare(
        "INSERT INTO pointers VALUES(?,?,?,?,?,?) ON CONFLICT(app,env,channel,platform,runtime) DO UPDATE SET revision=excluded.revision",
      ).run(s.app, s.env, s.channel, p, r, revision);
      audit(actor, s, from ? "config.rollback" : "config.publish", {
        revision,
        sourceRevision: from ? input.sourceRevision : null,
        sha256: hash(canonical(value)),
        platform: p,
        runtimeId: r,
      });
      return { revision, issuedAt: issued, expiresAt: expires, config: value };
    });
  const server = existingServer ?? createServer();
  const requestHandler = async (req, res) => {
    const send = (status, value) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(JSON.stringify(value));
    };
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/health" && !url.search)
        return send(200, {
          service: "foundation-config",
          status: "ok",
          storage: "sqlite",
          schemaVersion: 1,
        });
      const actor = authenticate(req);
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.some((v) => /%/.test(v))) fail(400, "invalid-path");
      if (parts[0] !== "v1") fail(404, "not-found");
      if (parts.length === 2 && parts[1] === "apps") {
        if (!actor.bootstrap) fail(403, "bootstrap-required");
        if (url.search) fail(400, "query-rejected");
        if (req.method === "GET")
          return send(200, {
            apps: db
              .prepare("SELECT id,created FROM apps ORDER BY id LIMIT 200")
              .all(),
          });
        if (req.method !== "POST") fail(405, "method-not-allowed");
        const v = record(await body(req), ["appId", "channels", "targets"]);
        const app = identifier(v.appId);
        if (
          !Array.isArray(v.channels) ||
          !v.channels.length ||
          v.channels.length > 32 ||
          new Set(v.channels).size !== v.channels.length ||
          !Array.isArray(v.targets) ||
          !v.targets.length ||
          v.targets.length > 64
        )
          fail(400, "invalid-app");
        const channels = v.channels.map(identifier),
          targets = v.targets.map((raw) => {
            const t = record(raw, ["platform", "runtimeId", "declaration"]);
            return {
              platform: platform(t.platform),
              runtime: runtimeIdentifier(t.runtimeId),
              declaration: declaration(t.declaration),
            };
          });
        if (
          new Set(targets.map((t) => `${t.platform}/${t.runtime}`)).size !==
          targets.length
        )
          fail(400, "duplicate-target");
        tx(() => {
          if (db.prepare("SELECT 1 FROM apps WHERE id=?").get(app))
            fail(409, "app-exists");
          db.prepare("INSERT INTO apps VALUES(?,?)").run(app, now());
          for (const channel of channels)
            db.prepare("INSERT INTO channels VALUES(?,?)").run(app, channel);
          for (const t of targets)
            db.prepare("INSERT INTO targets VALUES(?,?,?,?)").run(
              app,
              t.platform,
              t.runtime,
              canonical(t.declaration),
            );
          audit(actor, { app }, "app.create", {
            channels,
            targets: targets.map((t) => ({
              platform: t.platform,
              runtimeId: t.runtime,
            })),
          });
        });
        return send(201, { appId: app });
      }
      if (parts.length === 4 && parts[1] === "apps" && parts[3] === "targets") {
        if (!actor.bootstrap) fail(403, "bootstrap-required");
        const appId = identifier(parts[2]);
        if (req.method === "GET") {
          const query = [...url.searchParams];
          if (
            query.length !== 2 ||
            new Set(query.map(([key]) => key)).size !== 2 ||
            query.some(([key]) => !["platform", "runtimeId"].includes(key)) ||
            req.headers["transfer-encoding"] !== undefined ||
            (req.headers["content-length"] !== undefined &&
              req.headers["content-length"] !== "0")
          )
            fail(400, "invalid-request");
          const p = platform(url.searchParams.get("platform"));
          const r = runtimeIdentifier(url.searchParams.get("runtimeId"));
          if (!db.prepare("SELECT 1 FROM apps WHERE id=?").get(appId))
            fail(404, "app-not-found");
          return send(200, {
            appId,
            platform: p,
            runtimeId: r,
            declaration: target({ app: appId }, p, r),
          });
        }
        if (req.method !== "POST" || url.search) fail(400, "invalid-request");
        const app = appId,
          v = record(await body(req), ["platform", "runtimeId", "declaration"]);
        const p = platform(v.platform),
          r = runtimeIdentifier(v.runtimeId),
          d = declaration(v.declaration);
        tx(() => {
          if (!db.prepare("SELECT 1 FROM apps WHERE id=?").get(app))
            fail(404, "app-not-found");
          if (
            db
              .prepare(
                "SELECT 1 FROM targets WHERE app=? AND platform=? AND runtime=?",
              )
              .get(app, p, r)
          )
            fail(409, "immutable-target");
          db.prepare("INSERT INTO targets VALUES(?,?,?,?)").run(
            app,
            p,
            r,
            canonical(d),
          );
          audit(actor, { app }, "target.create", { platform: p, runtimeId: r });
        });
        return send(201, { platform: p, runtimeId: r });
      }
      if (
        parts.length < 8 ||
        parts[1] !== "apps" ||
        parts[3] !== "environments" ||
        parts[5] !== "channels"
      )
        fail(404, "not-found");
      const s = {
        app: identifier(parts[2]),
        env: env(parts[4]),
        channel: identifier(parts[6]),
      };
      registered(s);
      const route = parts[7];
      if (route === "credentials") {
        permit(actor, s, "credentials");
        if (url.search) fail(400, "query-rejected");
        if (parts.length === 9 && req.method === "DELETE") {
          const cid = identifier(parts[8]);
          tx(() => {
            permit(actor, s, "credentials");
            const found = db
              .prepare("SELECT * FROM credentials WHERE id=?")
              .get(cid);
            if (
              !found ||
              found.app !== s.app ||
              found.env !== s.env ||
              found.channel !== s.channel
            )
              fail(404, "credential-not-found");
            db.prepare("UPDATE credentials SET revoked=1 WHERE id=?").run(cid);
            audit(actor, s, "credential.revoke", { credentialId: cid });
          });
          return send(200, { revoked: true });
        }
        if (parts.length !== 8) fail(404, "not-found");
        if (req.method === "GET")
          return send(200, {
            credentials: db
              .prepare(
                "SELECT id,role,permissions,audience,expires,revoked FROM credentials WHERE app=? AND env=? AND channel=? ORDER BY id LIMIT 200",
              )
              .all(s.app, s.env, s.channel)
              .map((row) => ({
                ...row,
                permissions: JSON.parse(row.permissions),
              })),
          });
        if (req.method !== "POST") fail(405, "method-not-allowed");
        const v = record(
          await body(req),
          ["role", "ttlMs", "audienceId"],
          ["permissions"],
        );
        if (typeof v.role !== "string" || !Object.hasOwn(ROLES, v.role))
          fail(400, "invalid-role");
        const permissions = v.permissions ?? ROLES[v.role];
        if (
          !Array.isArray(permissions) ||
          !permissions.length ||
          new Set(permissions).size !== permissions.length ||
          permissions.some((p) => !ROLES[v.role].includes(p))
        )
          fail(400, "invalid-permissions");
        const audience = identifier(v.audienceId),
          ttl = integer(v.ttlMs, 1000, maxCredentialTtlMs),
          expires = now() + ttl;
        if (
          !actor.bootstrap &&
          (expires > actor.expires ||
            permissions.some((p) => !JSON.parse(actor.permissions).includes(p)))
        )
          fail(403, "grant-exceeds-issuer");
        const token = randomBytes(32).toString("base64url"),
          id = "c-" + randomBytes(16).toString("hex");
        tx(() => {
          permit(actor, s, "credentials");
          db.prepare(
            "INSERT INTO credentials(id,hash,app,env,channel,role,permissions,audience,expires) VALUES(?,?,?,?,?,?,?,?,?)",
          ).run(
            id,
            hash(token),
            s.app,
            s.env,
            s.channel,
            v.role,
            canonical(permissions),
            audience,
            expires,
          );
          audit(actor, s, "credential.create", {
            credentialId: id,
            role: v.role,
            permissions,
            audienceId: audience,
            expiresAt: expires,
          });
        });
        return send(201, {
          credentialId: id,
          token,
          expiresAt: expires,
          permissions,
          audienceId: audience,
        });
      }
      if (
        route === "audit" &&
        parts.length === 8 &&
        req.method === "GET" &&
        !url.search
      ) {
        permit(actor, s, "audit");
        return send(200, {
          entries: db
            .prepare(
              "SELECT * FROM audit WHERE app=? AND env=? AND channel=? ORDER BY id DESC LIMIT 200",
            )
            .all(s.app, s.env, s.channel)
            .map((row) => ({ ...row, detail: JSON.parse(row.detail) })),
        });
      }
      if (route !== "configs") fail(404, "not-found");
      if (
        (req.method === "POST" && parts.length === 8) ||
        (req.method === "POST" && parts.length === 9 && parts[8] === "rollback")
      ) {
        if (url.search) fail(400, "query-rejected");
        permit(actor, s, "write");
        const rollback = parts[8] === "rollback";
        const v = record(
          await body(req),
          rollback
            ? [
                "expectedRevision",
                "sourceRevision",
                "ttlMs",
                "platform",
                "runtimeId",
              ]
            : [
                "expectedRevision",
                "ttlMs",
                "platform",
                "runtimeId",
                "features",
                "disabledModules",
              ],
        );
        const p = platform(v.platform),
          r = runtimeIdentifier(v.runtimeId);
        return send(201, publish(s, p, r, v, actor, rollback));
      }
      if (
        req.method === "GET" &&
        parts.length === 9 &&
        ["current", "history"].includes(parts[8])
      ) {
        const query = [...url.searchParams];
        if (
          query.length !== 2 ||
          new Set(query.map(([k]) => k)).size !== 2 ||
          query.some(([k]) => !["platform", "runtimeId"].includes(k))
        )
          fail(400, "invalid-query");
        const p = platform(url.searchParams.get("platform")),
          r = runtimeIdentifier(url.searchParams.get("runtimeId"));
        target(s, p, r);
        if (parts[8] === "history") {
          permit(actor, s, "history");
          return send(200, {
            configs: db
              .prepare(
                "SELECT revision,issued,expires,source,config FROM policies WHERE app=? AND env=? AND channel=? AND platform=? AND runtime=? ORDER BY revision DESC LIMIT 200",
              )
              .all(s.app, s.env, s.channel, p, r)
              .map((row) => ({ ...row, config: JSON.parse(row.config) })),
          });
        }
        permit(actor, s, "read");
        if (actor.bootstrap) fail(403, "scoped-credential-required");
        const row = latest(s, p, r);
        if (!row) fail(404, "config-not-published");
        if (row.expires <= now()) fail(410, "config-expired");
        return send(200, signing(row, actor));
      }
      fail(404, "not-found");
    } catch (error) {
      send(
        Number.isInteger(error.status)
          ? error.status
          : error.name === "ConfigError"
            ? 400
            : 500,
        {
          error:
            Number.isInteger(error.status) || error.name === "ConfigError"
              ? error.message
              : "internal-error",
        },
      );
    }
  };
  server.on('request',requestHandler);
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;
  let closed = false;
  return {
    server,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve, reject) => {
        if (!server.listening) return resolve();
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeIdleConnections();
      });
      db.close();
      lock.exec("ROLLBACK");
      lock.close();
    },
  };
}
