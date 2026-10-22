import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import { createDebugLink, validateDebugSession } from '../../packages/foundation-debug/src/index.ts';

const digest = value => createHash('sha256').update(value).digest('hex');
function fail(status, code) { const error = new Error(code); error.status = status; throw error; }
function origin(value, allowHttp) {
  const url = new URL(value);
  if ((url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) ||
    url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error('Invalid origin');
  return url.origin;
}
async function body(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) fail(415, 'json-required');
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) fail(413, 'body-too-large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'invalid-json'); }
}
/** Independent self-hosted debug sessions. Never executes or fetches an uploaded URL. */
export function createDebugService(config) {
  if (typeof config.adminToken !== 'string' || config.adminToken.length < 32) throw Error('Admin token must have at least 32 characters');
  const base = origin(config.publicOrigin, config.allowHttp === true);
  const allowed = new Set(config.allowedOrigins.map(value => origin(value, config.allowHttp === true)));
  if (!allowed.size || !Array.isArray(config.hosts) || !config.hosts.length) throw Error('Explicit origins and hosts required');
  const maxTTL = config.maxTtlMs ?? 3600000;
  if (!Number.isSafeInteger(maxTTL) || maxTTL < 1000 || maxTTL > 86400000) throw Error('Invalid TTL limit');
  const now = config.now ?? Date.now;
  const db = new DatabaseSync(config.databasePath);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  db.exec(`CREATE TABLE IF NOT EXISTS debug_sessions (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, session_json TEXT NOT NULL,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
  ); CREATE INDEX IF NOT EXISTS debug_expiry ON debug_sessions(expires_at);`);
  const adminHash = Buffer.from(digest(config.adminToken), 'hex');
  function authorize(req) {
    const value = req.headers.authorization;
    if (typeof value !== 'string' || !value.startsWith('Bearer ') || !timingSafeEqual(adminHash, Buffer.from(digest(value.slice(7)), 'hex'))) fail(401, 'unauthorized');
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    try {
      const url = new URL(req.url, base);
      if (req.method === 'GET' && url.pathname === '/health' && !url.search) return send(200, { status: 'ok', service: 'foundation-debug' });
      if (req.method === 'POST' && url.pathname === '/v1/sessions' && !url.search) {
        authorize(req);
        const input = await body(req);
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['mode','appId','moduleId','platform','runtimeId','sdkVersionRange','entryRoute','artifactManifestUrl','devServerUrl','ttlMs'].includes(k))) fail(400, 'invalid-session-input');
        const { ttlMs, ...fields } = input;
        if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > maxTTL) fail(400, 'invalid-ttl');
        const host = config.hosts.find(h => h.appId === fields.appId && h.platform === fields.platform && h.runtimeId === fields.runtimeId);
        if (!host) fail(400, 'host-not-registered');
        const timestamp = now();
        const id = randomBytes(16).toString('hex');
        let session;
        try {
          session = validateDebugSession({ ...fields, schemaVersion: 1, sessionId: id, expiresAt: timestamp + ttlMs }, { ...host, enabled: true }, timestamp);
          const target = new URL(session.mode === 'bundle' ? session.artifactManifestUrl : session.devServerUrl);
          if (!allowed.has(target.origin)) fail(400, 'origin-not-allowed');
        } catch (error) { if (error.status) throw error; fail(400, 'invalid-session'); }
        // Render before storing: QR failure must not leave an inaccessible live session.
        const token = randomBytes(32).toString('base64url');
        const sessionUrl = `${base}/v1/sessions/${id}?token=${token}`;
        const link = createDebugLink(sessionUrl);
        const [qrSvg, qrPng] = await Promise.all([
          QRCode.toString(link, { type: 'svg', errorCorrectionLevel: 'M', margin: 4 }),
          QRCode.toBuffer(link, { type: 'png', errorCorrectionLevel: 'M', margin: 4, scale: 6 }),
        ]);
        if (now() >= session.expiresAt) fail(410, 'session-expired');
        db.prepare('INSERT INTO debug_sessions VALUES (?, ?, ?, ?, ?, NULL)').run(id, digest(token), JSON.stringify(session), timestamp, session.expiresAt);
        return send(201, { session, sessionUrl, link, qrSvg, qrPngBase64: qrPng.toString('base64') });
      }
      if (req.method === 'GET' && url.pathname === '/v1/sessions' && !url.search) {
        authorize(req);
        const records = db.prepare('SELECT id, session_json, expires_at, revoked_at FROM debug_sessions ORDER BY created_at DESC LIMIT 200').all();
        return send(200, { sessions: records.map(row => {
          const s = JSON.parse(row.session_json);
          return { sessionId: row.id, appId: s.appId, moduleId: s.moduleId, platform: s.platform, mode: s.mode, expiresAt: row.expires_at, state: row.revoked_at !== null ? 'revoked' : row.expires_at <= now() ? 'expired' : 'active' };
        }) });
      }
      const match = /^\/v1\/sessions\/([a-f0-9]{32})$/.exec(url.pathname);
      if (!match) fail(404, 'not-found');
      if (req.method === 'DELETE' && !url.search) {
        authorize(req);
        const result = db.prepare('UPDATE debug_sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?').run(now(), match[1]);
        if (!result.changes) fail(404, 'not-found');
        return send(200, { sessionId: match[1], state: 'revoked' });
      }
      if (req.method !== 'GET') fail(405, 'method-not-allowed');
      const tokens = url.searchParams.getAll('token');
      if (tokens.length !== 1 || [...url.searchParams.keys()].some(k => k !== 'token') || !/^[A-Za-z0-9_-]{43}$/.test(tokens[0])) fail(404, 'not-found');
      const row = db.prepare('SELECT * FROM debug_sessions WHERE id = ?').get(match[1]);
      if (!row || !timingSafeEqual(Buffer.from(row.token_hash, 'hex'), Buffer.from(digest(tokens[0]), 'hex'))) fail(404, 'not-found');
      if (row.revoked_at !== null || row.expires_at <= now()) fail(410, 'session-unavailable');
      const session = JSON.parse(row.session_json);
      // Configuration changes revoke compatibility with removed hosts/origins.
      const host = config.hosts.find(h => h.appId === session.appId && h.platform === session.platform && h.runtimeId === session.runtimeId);
      const target = new URL(session.mode === 'bundle' ? session.artifactManifestUrl : session.devServerUrl);
      if (!host || !allowed.has(target.origin)) fail(410, 'session-unavailable');
      validateDebugSession(session, { ...host, enabled: true }, now());
      return send(200, session);
    } catch (error) {
      if (!res.headersSent) send(error.status ?? 500, { error: error.status ? error.message : 'internal-error' });
      else res.destroy();
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return { server, close: async () => { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); db.close(); } };
}
