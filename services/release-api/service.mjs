import { createServer, Server } from 'node:http';
import { randomBytes, createPrivateKey, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, constants } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assertHostCompatibility, validateArtifactPath } from "@foundation/module-contracts";
import { assertPlatformArtifactPaths } from "@foundation/module-contracts/platform-policy";
import { createStore } from './store.mjs';
import { createListPagination, paginationRoute } from './pagination.mjs';
import { createS3Store, fileCredentialProvider } from './s3-store.mjs';
import { digest, secret, fail, object, id, artifactId, environment, integer, text, equalHash, signedArtifact, signEnvelope, stableBucket, jsonBody, validateGrants, canonicalJson, PLATFORMS } from './primitives.mjs';

const rowJson = row => row ? JSON.parse(row.state) : { current: null, previous: null, baseline: null, rolloutBps: 0, stopped: false };
const scopePattern = /^\/v1\/apps\/([A-Za-z0-9._-]+)\/environments\/(development|staging|production)(\/.*)?$/;
const artifactLeaf = value => artifactId(value).slice(7);
async function syncDirectory(directory) { const h = await fs.open(directory, 'r'); try { await h.sync(); } finally { await h.close(); } }
async function regularFile(file) { const stat = await fs.lstat(file); if (!stat.isFile() || stat.isSymbolicLink()) fail(409, 'unsafe-file'); return stat; }
async function checkParents(root, relative, create = false) {
  validateArtifactPath(relative); let current = root;
  for (const part of relative.split('/').slice(0, -1)) {
    current = path.join(current, part); if (create) await fs.mkdir(current, { recursive: false, mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e; });
    const stat = await fs.lstat(current); if (!stat.isDirectory() || stat.isSymbolicLink()) fail(409, 'unsafe-directory');
  }
  return path.join(root, relative);
}
async function verifyFile(file, expected) {
  const stat = await regularFile(file); if (stat.size !== expected.size) fail(409, 'file-size-mismatch');
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file, { flags: constants.O_RDONLY | constants.O_NOFOLLOW })) hash.update(bytes);
  if (hash.digest('hex') !== expected.sha256) fail(409, 'file-digest-mismatch');
}
async function verifyInventory(directory, manifest) {
  const rootStat = await fs.lstat(directory); if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail(409, 'unsafe-directory');
  const names = [];
  async function walk(dir, prefix = '') {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const name = prefix + entry.name; validateArtifactPath(name);
      if (entry.isSymbolicLink()) fail(409, 'unsafe-file');
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), `${name}/`);
      else if (entry.isFile()) names.push(name); else fail(409, 'unsafe-file');
    }
  }
  await walk(directory);
  const expected = new Set(manifest.files.map(f => f.path));
  if (names.length !== expected.size || names.some(n => !expected.has(n))) fail(409, 'inventory-mismatch');
  for (const file of manifest.files) await verifyFile(await checkParents(directory, file.path), file);
  if (manifest.federationManifest) {
    const descriptor = manifest.files.find(f => f.path === manifest.federationManifest);
    if (descriptor.size > 1024 * 1024) fail(413, 'federation-manifest-too-large');
    let federation;
    try { federation = JSON.parse(await fs.readFile(path.join(directory, descriptor.path), 'utf8')); } catch { fail(409, 'invalid-federation-manifest'); }
    const entry = `${federation.metaData?.remoteEntry?.path ?? ''}${federation.metaData?.remoteEntry?.name ?? ''}`;
    if (federation.name !== manifest.moduleId || entry !== manifest.entry) fail(409, 'federation-identity-mismatch');
    for (const group of ['shared', 'exposes']) {
      if (federation[group] !== undefined && !Array.isArray(federation[group])) fail(409, 'invalid-federation-manifest');
      for (const item of federation[group] ?? []) for (const kind of ['js', 'css']) for (const loading of ['sync', 'async']) {
        const assets = item.assets?.[kind]?.[loading] ?? [];
        if (!Array.isArray(assets) || assets.some(name => !expected.has(name))) fail(409, 'unregistered-federation-reference');
      }
    }
  }
}

/** Single process per data directory; no external service or hosted control plane required. */
export async function createReleaseService(config) {
  const existingServer=config.existingServer;
  if(existingServer!==undefined){
    const bound=existingServer instanceof Server ? existingServer.address() : null;
    if(!existingServer.listening || !bound || typeof bound==='string' || bound.address!=='127.0.0.1' || bound.family!=='IPv4' || config.publicOrigin!==`http://127.0.0.1:${bound.port}` || existingServer.listenerCount('request')!==0 || existingServer.listenerCount('upgrade')!==0)throw Error('Existing listener is not an unused exact loopback origin');
  }

  if (typeof config.bootstrapToken !== 'string' || !/^[A-Za-z0-9._~-]{32,256}$/.test(config.bootstrapToken)) throw Error('Bootstrap token must have 32 to 256 portable bearer characters');
  const publicURL = new URL(config.publicOrigin);
  if (publicURL.username || publicURL.password || publicURL.search || publicURL.hash || publicURL.pathname !== '/' || !(publicURL.protocol === 'https:' || config.allowHttp === true && publicURL.protocol === 'http:')) throw Error('Explicit HTTPS public origin required');
  const privateKey = createPrivateKey(config.signingPrivateKey);
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw Error('Release signing key must be P-256');
  id(config.signingKeyId);
  const storageKind = config.blobStore ?? (config.s3Store || config.s3 ? 's3' : 'local');
  if (!['local', 's3'].includes(storageKind) || storageKind === 'local' && (config.s3Store || config.s3) || config.s3Store && config.s3) throw Error('Invalid blob store configuration');
  const store = await createStore(config.dataDirectory);
  const { db, transaction, mutate, audit } = store;
  const now = config.now ?? Date.now;
  const listPage = createListPagination(db, now);
  const bootstrapHash = digest(config.bootstrapToken);
  const uploadRoot = upload => path.join(store.root, 'staging', upload);
  const blobRoot = (app, artifact) => path.join(store.root, 'blobs', app, artifactLeaf(artifact));
  function actor(req) {
    const authorization = req.headers.authorization;
    if (typeof authorization !== 'string' || !/^Bearer [A-Za-z0-9._~-]{32,256}$/.test(authorization)) fail(401, 'unauthorized');
    const hash = digest(authorization.slice(7));
    if (equalHash(hash, bootstrapHash)) return { id: 'bootstrap', bootstrap: true, grants: [] };
    const c = db.prepare('SELECT * FROM credentials WHERE token_hash=?').get(hash);
    if (!c || c.revoked || c.expires <= now()) fail(401, 'unauthorized');
    return { id: c.id, grants: JSON.parse(c.grants), bootstrap: false };
  }
  function permit(a, app, env, permission) {
    if (!a.bootstrap && !a.grants.some(g => g.appId === app && g.environment === env && g.permissions.includes(permission))) fail(403, 'forbidden');
  }
  function hasApp(app) { if (!db.prepare('SELECT 1 FROM apps WHERE id=?').get(app)) fail(404, 'app-not-found'); }
  function artifact(app, value, env) {
    if (env && !db.prepare('SELECT 1 FROM artifact_environments WHERE app=? AND artifact=? AND env=?').get(app, value, env)) fail(409, 'artifact-not-in-environment'); const r = db.prepare('SELECT * FROM artifacts WHERE app=? AND id=?').get(app, artifactId(value)); if (!r) fail(409, 'artifact-not-complete'); return signedArtifact(JSON.parse(r.envelope), config.artifactKeys?.[app]); }
  function release(app, env, value, published = true) {
    const r = db.prepare('SELECT * FROM releases WHERE app=? AND env=? AND id=?').get(app, env, id(value));
    if (!r || published && r.status !== 'published') fail(409, 'release-unavailable'); return r;
  }
  function platformPaths(manifest) {
    try { assertPlatformArtifactPaths(manifest); } catch { fail(400, 'platform-path-incompatible'); }
  }
  function validateRelease(app, env, spec, requireGates = true) {
    object(spec, ['schemaVersion', 'variants', 'buildSource']);
    if (spec.schemaVersion !== 1) fail(400, 'unsupported-schema'); text(spec.buildSource);
    object(spec.variants, PLATFORMS); if (!Object.keys(spec.variants).length) fail(400, 'empty-release');
    for (const [platform, variant] of Object.entries(spec.variants)) {
      object(variant, ['runtimeId', 'host', 'artifacts']);
      if (variant.host?.platform !== platform || variant.host?.runtimeId !== variant.runtimeId) fail(400, 'variant-host-mismatch');
      object(variant.artifacts, Object.keys(variant.artifacts ?? {}));
      const modules = {};
      const manifests = Object.entries(variant.artifacts).map(([module, value]) => {
        id(module); const signed = artifact(app, value, env); const m = signed.manifest;
        platformPaths(m);
        if (m.platform !== platform || m.moduleId !== module || m.runtimeId !== variant.runtimeId) fail(400, 'variant-artifact-mismatch');
        modules[module] = m.moduleVersion;
        if (requireGates) {
          const gate = db.prepare('SELECT gate FROM gates WHERE app=? AND artifact=? AND env=?').get(app, m.artifactId, env);
          const g = gate && JSON.parse(gate.gate);
          if (!g || g.status !== 'passed' || env === 'production' && g.kind !== 'device') fail(409, 'platform-gate-missing');
        }
        return m;
      });
      if (!manifests.length || manifests.length > 128) fail(400, 'invalid-module-count');
      for (const manifest of manifests) try { assertHostCompatibility(manifest, { ...variant.host, modules }); } catch { fail(400, 'incompatible-release'); }
      const visited = new Set(), visiting = new Set();
      function visit(name) {
        if (visiting.has(name)) fail(400, 'dependency-cycle'); if (visited.has(name)) return;
        visiting.add(name);
        for (const dependency of Object.keys(manifests.find(m => m.moduleId === name).dependencies)) visit(dependency);
        visiting.delete(name); visited.add(name);
      }
      for (const name of Object.keys(modules)) visit(name);
    }
    return true;
  }
  function issueGrant(app, env, artifacts, actorId) {
    const token = secret(), expiresAt = now() + 300000;
    db.prepare('INSERT INTO grants VALUES(?,?,?,?,?,?)').run(digest(token), app, env, JSON.stringify(artifacts), expiresAt, actorId);
    return { token, expiresAt };
  }
  function choose(app, env, channel, state, installationId) {
    if (!state.current) return null;
    if (state.stopped) return state.baseline;
    return stableBucket({ appId: app, environment: env, channel, releaseId: state.current, installationId }) < state.rolloutBps ? state.current : state.baseline;
  }
  let objects;
  const storageContexts = new WeakSet();
  function storageContext(address, check, expiresAt) {
    const context = { address: canonicalJson(address), check, ...(expiresAt === undefined ? {} : { expiresAt }) };
    storageContexts.add(context); return Object.freeze(context);
  }
  function storageAddress(input) {
    return { appId: input.appId, artifactId: input.artifactId, kind: input.kind ?? 'artifact', ...(input.kind === 'source-map' ? { sourceMapId: input.sourceMapId } : {}), file: { path: input.file.path, size: input.file.size, sha256: input.file.sha256 } };
  }
  try {
    if (storageKind === 's3') {
      if (config.s3Store) {
        if (typeof config.s3Store.putVerified !== 'function' || typeof config.s3Store.readVerified !== 'function') throw Error('Invalid injected S3 store');
        objects = config.s3Store;
      } else {
        const s3 = config.s3;
        if (!s3 || typeof s3 !== 'object' || Array.isArray(s3) || Object.keys(s3).some(key => !['endpoint', 'bucket', 'region', 'credentialFile', 'credentialProvider', 'allowHttp', 'maxBytes', 'maxSpoolBytes', 'maxConcurrent', 'timeoutMs'].includes(key)) || Boolean(s3.credentialFile) === Boolean(s3.credentialProvider) || s3.credentialFile !== undefined && typeof s3.credentialFile !== 'string') throw Error('Invalid S3 options');
        objects = await createS3Store({ ...s3, now, spoolDirectory: path.join(store.root, 's3-spool'), credentialProvider: s3.credentialProvider ?? fileCredentialProvider(s3.credentialFile),
          authorize: async (action, target, context) => {
            if (!storageContexts.has(context) || context.address !== canonicalJson(storageAddress(target))) return false;
            context.check(action); return true;
          },
        });
      }
    }
    store.configureBlobStore(storageKind, objects?.locationFingerprint);
    if (objects) await cleanCompletedPayloads();
  } catch (error) {
    try { await objects?.close?.(); } catch { /* Preserve init failure while still releasing the service OS lock. */ }
    await store.close(); throw error;
  }
  async function removeCompletedArtifact(app, value, uploadId) {
    id(app); artifactId(value);
    // Do not follow an injected app directory symlink during cleanup.
    const parent = path.dirname(blobRoot(app, value));
    try { const s = await fs.lstat(parent); if (!s.isDirectory() || s.isSymbolicLink()) fail(409, 'unsafe-directory'); await fs.rm(blobRoot(app, value), { recursive: true, force: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (uploadId) { if (!/^[a-f0-9]{32}$/.test(uploadId)) fail(409, 'unsafe-upload'); await fs.rm(uploadRoot(uploadId), { recursive: true, force: true }); }
  }
  async function cleanCompletedPayloads() {
    for (const a of db.prepare('SELECT app,id FROM artifacts').all()) await removeCompletedArtifact(a.app, a.id);
    for (const u of db.prepare("SELECT id,app,envelope FROM uploads WHERE status='complete'").all()) {
      const value = JSON.parse(u.envelope).manifest.artifactId;
      if (db.prepare('SELECT 1 FROM artifacts WHERE app=? AND id=?').get(u.app, value)) await removeCompletedArtifact(u.app, value, u.id);
    }
    for (const m of db.prepare("SELECT id FROM source_maps WHERE status='complete'").all()) {
      if (!/^[a-f0-9]{64}$/.test(m.id)) fail(409, 'unsafe-source-map');
      await fs.rm(path.join(store.root, 'source-maps', m.id), { force: true });
    }
  }
  function livePermit(req, expectedActor, app, env, permission) {
    const current = actor(req); if (current.id !== expectedActor.id) fail(403, 'storage-forbidden'); permit(current, app, env, permission);
  }
  async function writeObject(address, body, check, signal) {
    try {
      check('write'); const context = storageContext(storageAddress(address), check);
      await objects.putVerified({ ...address, body, context, signal }); check('write');
    } catch (error) { body.destroy(); throw error; }
  }
  async function readObject(address, check, expiresAt, signal) {
    check('read'); const context = storageContext(storageAddress(address), check, expiresAt);
    const result = await objects.readVerified({ ...address, context, signal });
    try { check('read'); return result; } catch (error) { await result.dispose(); throw error; }
  }
  const requestTasks = new Set();
  const server = existingServer ?? createServer();
  const requestHandler = (req,res) => {
    const task = handle(req, res); requestTasks.add(task);
    task.finally(() => requestTasks.delete(task)).catch(() => {});
  };
  server.on('request',requestHandler);
  async function handle(req, res) {
    const controller = new AbortController();
    req.once('aborted', () => controller.abort());
    res.once('close', () => { if (!res.writableFinished) controller.abort(); });
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    const mutated = result => { if (result.replayed) res.setHeader('Idempotency-Replayed', 'true'); return send(result.status ?? 200, result.value); };
    let acting, app, env;
    try {
      if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//') || req.url.length > 4096 || /[\x00-\x20\\]/.test(req.url)) fail(400, 'invalid-url');
      const url = new URL(req.url, publicURL);
      if (req.method === 'GET' && url.pathname === '/health' && !url.search) return send(200, { status: 'ok', service: 'foundation-release', storage: storageKind === 's3' ? 'sqlite-s3-compatible' : 'sqlite-local-files' });
      // Client download credentials are short-lived and narrower than environment credentials.
      const blob = /^\/v1\/blobs\/([A-Za-z0-9._-]+)\/(sha256:[a-f0-9]{64})$/.exec(url.pathname);
      if (blob && req.method === 'GET') {
        if (req.headers.range || req.headers['content-range']) fail(416, 'range-not-supported');
        if ([...url.searchParams.keys()].some(k => k !== 'path') || url.searchParams.getAll('path').length !== 1) fail(400, 'invalid-file-query');
        const authorization = req.headers.authorization;
        const grantHash = typeof authorization === 'string' && authorization.startsWith('Bearer ') ? digest(authorization.slice(7)) : null;
        function validGrant() {
          const grant = grantHash && db.prepare('SELECT * FROM grants WHERE hash=?').get(grantHash);
          if (grant && grant.actor !== 'bootstrap') { const c = db.prepare('SELECT revoked,expires FROM credentials WHERE id=?').get(grant.actor); if (!c || c.revoked || c.expires <= now()) fail(403, 'download-forbidden'); }
          if (!grant || grant.app !== blob[1] || grant.expires <= now() || !JSON.parse(grant.artifacts).includes(blob[2])) fail(403, 'download-forbidden');
          return grant;
        }
        const grant = validGrant(), signed = artifact(blob[1], blob[2], grant.env), relative = url.searchParams.get('path');
        const file = signed.manifest.files.find(f => f.path === relative); if (!file) fail(404, 'file-not-found');
        let target, verified;
        if (objects) verified = await readObject({ appId: blob[1], artifactId: blob[2], file }, () => { const live = validGrant(); const a = artifact(blob[1], blob[2], live.env); if (!a.manifest.files.some(f => canonicalJson(f) === canonicalJson(file))) fail(403, 'download-forbidden'); }, grant.expires, controller.signal);
        else { target = await checkParents(blobRoot(blob[1], blob[2]), file.path); await verifyFile(target, file); }
        try {
          audit({ id: grant.actor }, grant.app, grant.env, 'artifact.download.authorized', blob[2], undefined, { path: file.path, size: file.size }, now());
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, 'ETag': `"${file.sha256}"` });
          return await pipeline(verified ? verified.stream() : createReadStream(target, { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), res);
        } finally { await verified?.dispose(); }
      }
      if (url.search && !(req.method === 'GET' && paginationRoute(scopePattern.exec(url.pathname)?.[3]))) fail(400, 'query-not-supported');
      acting = actor(req);
      if (req.method === 'GET' && url.pathname === '/v1/apps') {
        const allowed = acting.bootstrap ? null : new Set(acting.grants.map(g => g.appId));
        return send(200, { apps: db.prepare('SELECT id,metadata FROM apps ORDER BY id').all().filter(a => !allowed || allowed.has(a.id)).map(a => ({ appId: a.id, ...JSON.parse(a.metadata) })) });
      }
      if (req.method === 'POST' && url.pathname === '/v1/apps') {
        if (!acting.bootstrap) fail(403, 'bootstrap-required');
        const input = object(await jsonBody(req), ['appId', 'displayName']); id(input.appId); text(input.displayName, 128);
        return mutated(mutate(req, acting, input, 'app.create', () => {
          if (db.prepare('SELECT 1 FROM apps WHERE id=?').get(input.appId)) fail(409, 'app-exists');
          db.prepare('INSERT INTO apps VALUES(?,?)').run(input.appId, JSON.stringify({ displayName: input.displayName }));
          audit(acting, input.appId, null, 'app.create', input.appId, undefined, input, now()); return { status: 201, value: input };
        }));
      }
      const scoped = scopePattern.exec(url.pathname); if (!scoped) fail(404, 'not-found');
      app = id(scoped[1]); env = environment(scoped[2]); hasApp(app); const route = scoped[3] ?? '/';
      if (route === '/credentials' && req.method === 'GET') {
        permit(acting, app, env, 'credentials');
        return send(200, { credentials: db.prepare('SELECT id,label,grants,expires,revoked FROM credentials ORDER BY expires DESC').all().filter(c => JSON.parse(c.grants).every(g => g.appId === app && g.environment === env)).map(c => ({ credentialId: c.id, label: c.label, grants: JSON.parse(c.grants), expiresAt: c.expires, revoked: !!c.revoked })) });
      }
      if (route === '/credentials' && req.method === 'POST') {
        permit(acting, app, env, 'credentials');
        const input = object(await jsonBody(req), ['label', 'role', 'permissions', 'ttlMs']); text(input.label, 128); integer(input.ttlMs, 1000, 31536000000);
        const grants = validateGrants([{ appId: app, environment: env, role: input.role, ...(input.permissions ? { permissions: input.permissions } : {}) }]);
        // Issuance never escalates issuer permissions, even for an admin with reduced grants.
        if (!acting.bootstrap && grants[0].permissions.some(p => !acting.grants.some(g => g.appId === app && g.environment === env && g.permissions.includes(p)))) fail(403, 'credential-escalation');
        // Secrets are deliberately NOT put into the general idempotency/audit rows.
        const token = secret(), credentialId = randomBytes(16).toString('hex'), expiresAt = now() + input.ttlMs;
        transaction(() => {
          db.prepare('INSERT INTO credentials(id,token_hash,label,grants,expires) VALUES(?,?,?,?,?)').run(credentialId, digest(token), input.label, JSON.stringify(grants), expiresAt);
          audit(acting, app, env, 'credential.create', credentialId, undefined, { label: input.label, grants, expiresAt }, now());
        });
        return send(201, { credentialId, token, expiresAt, grants });
      }
      const credentialRoute = /^\/credentials\/([a-f0-9]{32})$/.exec(route);
      if (credentialRoute && req.method === 'DELETE') {
        permit(acting, app, env, 'credentials'); const input = object(await jsonBody(req), []);
        return mutated(mutate(req, acting, input, 'credential.revoke', () => {
          const c = db.prepare('SELECT * FROM credentials WHERE id=?').get(credentialRoute[1]);
          if (!c || JSON.parse(c.grants).some(g => g.appId !== app || g.environment !== env)) fail(404, 'credential-not-found');
          db.prepare('UPDATE credentials SET revoked=1 WHERE id=?').run(c.id); audit(acting, app, env, 'credential.revoke', c.id, { revoked: !!c.revoked }, { revoked: true }, now());
          return { value: { credentialId: c.id, revoked: true } };
        }));
      }
      if (route === '/modules' && req.method === 'POST') {
        permit(acting, app, env, 'upload'); const input = object(await jsonBody(req), ['moduleId', 'displayName']); id(input.moduleId); text(input.displayName, 128);
        return mutated(mutate(req, acting, input, 'module.register', () => {
          if (db.prepare('SELECT 1 FROM modules WHERE app=? AND id=?').get(app, input.moduleId)) fail(409, 'module-exists');
          db.prepare('INSERT INTO modules VALUES(?,?,?)').run(app, input.moduleId, JSON.stringify(input)); audit(acting, app, env, 'module.register', input.moduleId, undefined, input, now()); return { status: 201, value: input };
        }));
      }
      if (route === '/modules' && req.method === 'GET') { permit(acting, app, env, 'read'); return send(200, { modules: db.prepare('SELECT metadata FROM modules WHERE app=? ORDER BY id').all(app).map(r => JSON.parse(r.metadata)) }); }
      if (route === '/uploads' && req.method === 'POST') {
        permit(acting, app, env, 'upload'); const input = signedArtifact(await jsonBody(req), config.artifactKeys?.[app]);
        platformPaths(input.manifest);
        if (!db.prepare('SELECT 1 FROM modules WHERE app=? AND id=?').get(app, input.manifest.moduleId)) fail(409, 'module-not-registered');
        const files = input.manifest.files.map(f => f.path).sort();
        if (files.some((f, n) => n && f.startsWith(`${files[n - 1]}/`))) fail(400, 'file-directory-conflict');
        return mutated(mutate(req, acting, input, 'upload.create', () => {
          if (db.prepare("SELECT COUNT(*) AS count FROM uploads WHERE app=? AND env=? AND status IN ('pending','verifying')").get(app, env).count >= 64) fail(429, 'too-many-pending-uploads');
          if (db.prepare('SELECT 1 FROM artifacts WHERE app=? AND module=? AND version=? AND platform=?').get(app, input.manifest.moduleId, input.manifest.moduleVersion, input.manifest.platform)) fail(409, 'version-immutable');
          const uploadId = randomBytes(16).toString('hex');
          db.prepare('INSERT INTO uploads VALUES(?,?,?,?,?,?,?)').run(uploadId, app, env, acting.id, JSON.stringify(input), 'pending', now());
          const insert = db.prepare('INSERT INTO upload_files VALUES(?,?,?)'); for (const f of files) insert.run(uploadId, f, 'pending');
          audit(acting, app, env, 'upload.create', uploadId, undefined, { artifactId: input.manifest.artifactId, buildId: input.manifest.buildId }, now()); return { status: 201, value: { uploadId, artifactId: input.manifest.artifactId, files: input.manifest.files } };
        }));
      }
      if (route === '/uploads' && req.method === 'GET') {
        permit(acting, app, env, 'upload'); const {rows, page} = listPage({params:url.searchParams, app, env, route, actor:acting});
        return send(200, { uploads: rows.map(u => ({ uploadId: u.id, artifactId: JSON.parse(u.envelope).manifest.artifactId, status: u.status, createdAt: u.created })), page });
      }
      const uploadRoute = /^\/uploads\/([a-f0-9]{32})(\/file|\/complete)?$/.exec(route);
      if (uploadRoute) {
        permit(acting, app, env, 'upload'); const uploadId = uploadRoute[1];
        const u = db.prepare('SELECT * FROM uploads WHERE id=? AND app=? AND env=?').get(uploadId, app, env);
        if (!u || !acting.bootstrap && u.actor !== acting.id) fail(404, 'upload-not-found');
        const envelope = signedArtifact(JSON.parse(u.envelope), config.artifactKeys?.[app]);
        if (req.method === 'GET' && !uploadRoute[2]) return send(200, { uploadId, artifactId: envelope.manifest.artifactId, status: u.status, files: db.prepare('SELECT path,status FROM upload_files WHERE upload=?').all(uploadId) });
        if (req.method === 'DELETE' && !uploadRoute[2]) {
          const input = object(await jsonBody(req), []);
          const result = mutate(req, acting, input, 'upload.cancel', () => {
            if (!['pending', 'cancelled'].includes(u.status) || db.prepare("SELECT 1 FROM upload_files WHERE upload=? AND status='writing'").get(uploadId)) fail(409, 'upload-busy-or-complete');
            db.prepare("UPDATE uploads SET status='cancelled' WHERE id=?").run(uploadId); audit(acting, app, env, 'upload.cancel', uploadId, { status: u.status }, { status: 'cancelled' }, now()); return { value: { uploadId, status: 'cancelled' } };
          });
          await fs.rm(uploadRoot(uploadId), { recursive: true, force: true }); await syncDirectory(path.join(store.root, 'staging'));
          return mutated(result);
        }
        if (req.method === 'PUT' && uploadRoute[2] === '/file') {
          if (u.status !== 'pending') fail(409, 'upload-not-pending');
          if (req.headers['content-range'] || req.headers.range) fail(416, 'range-not-supported');
          const relative = req.headers['x-artifact-path']; const file = envelope.manifest.files.find(f => f.path === relative);
          if (!file) fail(400, 'unregistered-file');
          if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-length'] !== String(file.size)) fail(400, 'exact-file-length-required');
          const reserved = transaction(() => {
            const updated = db.prepare("UPDATE upload_files SET status='writing' WHERE upload=? AND path=? AND status IN ('pending','complete') AND EXISTS(SELECT 1 FROM uploads WHERE id=? AND status='pending')").run(uploadId, file.path, uploadId);
            if (!updated.changes) fail(409, 'file-busy'); return true;
          });
          let temp, h, completed = false;
          try {
            await fs.mkdir(uploadRoot(uploadId), { recursive: true, mode: 0o700 });
            const target = await checkParents(uploadRoot(uploadId), file.path, true);
            temp = `${target}.incoming-${secret()}`; h = await fs.open(temp, 'wx', 0o600);
            const hash = createHash('sha256'); let count = 0;
            for await (const chunk of req) { count += chunk.length; if (count > file.size) fail(400, 'file-size-mismatch'); hash.update(chunk); await h.writeFile(chunk); }
            if (count !== file.size || hash.digest('hex') !== file.sha256) fail(400, 'file-digest-mismatch');
            await h.sync(); await h.close(); h = null; await fs.rename(temp, target); temp = null; await syncDirectory(path.dirname(target));
            db.prepare("UPDATE upload_files SET status='complete' WHERE upload=? AND path=?").run(uploadId, file.path); completed = true;
            return send(200, { path: file.path, size: file.size, sha256: file.sha256, status: 'complete' });
          } finally {
            if (h) await h.close(); if (temp) await fs.rm(temp, { force: true });
            if (reserved && !completed) db.prepare("UPDATE upload_files SET status='pending' WHERE upload=? AND path=? AND status='writing'").run(uploadId, file.path);
          }
        }
        if (req.method === 'POST' && uploadRoute[2] === '/complete') {
          const input = object(await jsonBody(req), []);
          if (u.status === 'complete') return send(200, { artifactId: envelope.manifest.artifactId, status: 'complete' });
          if (u.status !== 'pending') fail(409, 'upload-not-pending');
          transaction(() => {
            if (db.prepare("SELECT 1 FROM upload_files WHERE upload=? AND status != 'complete'").get(uploadId)) fail(409, 'upload-incomplete');
            if (!db.prepare("UPDATE uploads SET status='verifying' WHERE id=? AND status='pending'").run(uploadId).changes) fail(409, 'upload-busy');
          });
          try {
            const target = blobRoot(app, envelope.manifest.artifactId); let source = uploadRoot(uploadId);
            try { await fs.access(source); } catch { source = target; }
            await verifyInventory(source, envelope.manifest);
            if (objects) for (const file of envelope.manifest.files) {
              const check = () => { livePermit(req, acting, app, env, 'upload'); const pending = db.prepare('SELECT status FROM uploads WHERE id=? AND app=? AND env=?').get(uploadId, app, env); if (pending?.status !== 'verifying') fail(409, 'upload-not-verifying'); signedArtifact(envelope, config.artifactKeys?.[app]); };
              await writeObject({ appId: app, artifactId: envelope.manifest.artifactId, file }, createReadStream(await checkParents(source, file.path), { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), check, controller.signal);
            }
            if (!objects) await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
            if (!objects && source !== target) {
              try { await fs.access(target); fail(409, 'artifact-already-stored'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
              await fs.rename(source, target); await syncDirectory(path.dirname(target)); await syncDirectory(path.join(store.root, 'staging'));
            }
            transaction(() => {
              const m = envelope.manifest;
              if (db.prepare('SELECT 1 FROM artifacts WHERE app=? AND module=? AND version=? AND platform=?').get(app, m.moduleId, m.moduleVersion, m.platform)) fail(409, 'version-immutable');
              db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?,?)').run(app, m.artifactId, m.moduleId, m.moduleVersion, m.platform, JSON.stringify(envelope), now());
              db.prepare('INSERT INTO artifact_environments VALUES(?,?,?)').run(app, m.artifactId, env);
              db.prepare("UPDATE uploads SET status='complete' WHERE id=?").run(uploadId);
              audit(acting, app, env, 'artifact.complete', m.artifactId, undefined, { moduleId: m.moduleId, moduleVersion: m.moduleVersion, platform: m.platform, buildId: m.buildId }, now());
            });
            if (objects) {
              try { await removeCompletedArtifact(app, envelope.manifest.artifactId, uploadId); }
              catch { audit(acting, app, env, 'storage.cleanup.deferred', envelope.manifest.artifactId, undefined, { storage: 's3', status: 'retry-on-startup' }, now()); }
            }
            return send(201, { artifactId: envelope.manifest.artifactId, status: 'complete' });
          } catch (e) { db.prepare("UPDATE uploads SET status='pending' WHERE id=? AND status='verifying'").run(uploadId); throw e; }
        }
      }
      if (route === '/artifacts' && req.method === 'GET') { permit(acting, app, env, 'read'); const {rows, page} = listPage({params:url.searchParams, app, env, route, actor:acting}); return send(200, { artifacts: rows.map(r => ({ ...JSON.parse(r.envelope), createdAt: r.created })), page }); }
      const artifactRoute = /^\/artifacts\/(sha256:[a-f0-9]{64})$/.exec(route);
      if (artifactRoute && req.method === 'GET') { permit(acting, app, env, 'read'); return send(200, artifact(app, artifactRoute[1], env)); }
      const mapsRoute = /^\/artifacts\/(sha256:[a-f0-9]{64})\/source-maps$/.exec(route);
      if (mapsRoute) {
        permit(acting, app, env, req.method === 'POST' ? 'upload' : 'read'); const a = artifact(app, mapsRoute[1], env);
        if (req.method === 'GET') return send(200, { sourceMaps: db.prepare("SELECT id,metadata FROM source_maps WHERE app=? AND artifact=? AND status='complete'").all(app, mapsRoute[1]).map(m => ({ sourceMapId: m.id, ...JSON.parse(m.metadata) })) });
        if (req.method === 'POST') {
          const input = object(await jsonBody(req), ['path', 'size', 'sha256', 'buildId']);
          try { validateArtifactPath(input.path); } catch { fail(400, 'invalid-map-path'); }
          integer(input.size, 1, 256 * 1024 * 1024); if (!/^[a-f0-9]{64}$/.test(input.sha256)) fail(400, 'invalid-map-digest');
          if (input.buildId !== a.manifest.buildId || !input.path.endsWith('.map')) fail(400, 'source-map-build-mismatch');
          return mutated(mutate(req, acting, input, 'source-map.register', () => {
            const sourceMapId = digest(canonicalJson([app, mapsRoute[1], input]));
            const old = db.prepare('SELECT id FROM source_maps WHERE id=?').get(sourceMapId);
            if (!old) {
              db.prepare('INSERT INTO source_maps VALUES(?,?,?,?,?,?,?)').run(sourceMapId, app, mapsRoute[1], JSON.stringify(input), acting.id, 'pending', now());
              audit(acting, app, env, 'source-map.register', sourceMapId, undefined, { artifactId: mapsRoute[1], ...input }, now());
            }
            return { status: old ? 200 : 201, value: { sourceMapId, artifactId: mapsRoute[1], ...input } };
          }));
        }
      }
      const mapRoute = /^\/source-maps\/([a-f0-9]{64})$/.exec(route);
      if (mapRoute) {
        permit(acting, app, env, req.method === 'PUT' ? 'upload' : 'read');
        const m = db.prepare('SELECT * FROM source_maps WHERE app=? AND id=?').get(app, mapRoute[1]); if (!m) fail(404, 'source-map-not-found');
        artifact(app, m.artifact, env); const metadata = JSON.parse(m.metadata), target = path.join(store.root, 'source-maps', m.id);
        if (req.method === 'GET') {
          if (m.status !== 'complete') fail(404, 'source-map-not-complete'); if (req.headers.range || req.headers['content-range']) fail(416, 'range-not-supported');
          if (objects) {
            const check = () => { livePermit(req, acting, app, env, 'read'); artifact(app, m.artifact, env); if (db.prepare('SELECT status FROM source_maps WHERE id=? AND app=?').get(m.id, app)?.status !== 'complete') fail(404, 'source-map-not-complete'); };
            const verified = await readObject({ appId: app, artifactId: m.artifact, kind: 'source-map', sourceMapId: m.id, file: metadata }, check, undefined, controller.signal);
            try { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': metadata.size }); return await pipeline(verified.stream(), res); } finally { await verified.dispose(); }
          }
          await verifyFile(target, metadata); res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': metadata.size }); return await pipeline(createReadStream(target, { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), res);
        }
        if (req.method === 'PUT') {
          if (!acting.bootstrap && m.actor !== acting.id) fail(403, 'source-map-owner-required');
          if (req.headers.range || req.headers['content-range']) fail(416, 'range-not-supported');
          if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-length'] !== String(metadata.size)) fail(400, 'exact-file-length-required');
          if (!db.prepare("UPDATE source_maps SET status='writing' WHERE id=? AND status='pending'").run(m.id).changes) fail(409, 'source-map-immutable-or-busy');
          let temp = `${target}.incoming-${secret()}`, h, completed = false;
          try {
            h = await fs.open(temp, 'wx', 0o600); const hash = createHash('sha256'); let count = 0;
            for await (const chunk of req) { count += chunk.length; if (count > metadata.size) fail(400, 'file-size-mismatch'); hash.update(chunk); await h.writeFile(chunk); }
            if (count !== metadata.size || hash.digest('hex') !== metadata.sha256) fail(400, 'file-digest-mismatch');
            await h.sync(); await h.close(); h = null; await fs.rename(temp, target); temp = null; await syncDirectory(path.dirname(target));
            if (objects) await writeObject({ appId: app, artifactId: m.artifact, kind: 'source-map', sourceMapId: m.id, file: metadata }, createReadStream(target, { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), () => {
              livePermit(req, acting, app, env, 'upload'); artifact(app, m.artifact, env); if (db.prepare('SELECT status FROM source_maps WHERE id=? AND app=?').get(m.id, app)?.status !== 'writing') fail(409, 'source-map-not-writing');
            }, controller.signal);
            transaction(() => { db.prepare("UPDATE source_maps SET status='complete' WHERE id=?").run(m.id); audit(acting, app, env, 'source-map.complete', m.id, undefined, { artifactId: m.artifact, buildId: metadata.buildId }, now()); }); completed = true;
            if (objects) { try { await fs.rm(target, { force: true }); } catch { audit(acting, app, env, 'storage.cleanup.deferred', m.id, undefined, { storage: 's3', status: 'retry-on-startup' }, now()); } }
            return send(201, { sourceMapId: m.id, status: 'complete' });
          } finally { if (h) await h.close(); if (temp) await fs.rm(temp, { force: true }); if (!completed) db.prepare("UPDATE source_maps SET status='pending' WHERE id=? AND status='writing'").run(m.id); }
        }
      }
      const importRoute = /^\/artifacts\/(sha256:[a-f0-9]{64})\/import$/.exec(route);
      if (importRoute && req.method === 'POST') {
        permit(acting, app, env, 'upload'); const input = object(await jsonBody(req), ['sourceEnvironment']); environment(input.sourceEnvironment); permit(acting, app, input.sourceEnvironment, 'read'); artifact(app, importRoute[1], input.sourceEnvironment);
        return mutated(mutate(req, acting, input, 'artifact.import', () => {
          db.prepare('INSERT OR IGNORE INTO artifact_environments VALUES(?,?,?)').run(app, importRoute[1], env); audit(acting, app, env, 'artifact.import', importRoute[1], undefined, { sourceEnvironment: input.sourceEnvironment }, now()); return { value: { artifactId: importRoute[1], environment: env } };
        }));
      }
      const gateRoute = /^\/artifacts\/(sha256:[a-f0-9]{64})\/gate$/.exec(route);
      if (gateRoute && req.method === 'GET') {
        permit(acting, app, env, 'read'); artifact(app, gateRoute[1], env); const gate = db.prepare('SELECT gate FROM gates WHERE app=? AND artifact=? AND env=?').get(app, gateRoute[1], env); return send(200, { artifactId: gateRoute[1], gate: gate ? JSON.parse(gate.gate) : null });
      }
      if (gateRoute && req.method === 'PUT') {
        permit(acting, app, env, 'gate'); const input = object(await jsonBody(req), ['status', 'kind', 'evidence', 'buildId']);
        if (!['passed', 'failed'].includes(input.status) || !['device', 'simulator'].includes(input.kind)) fail(400, 'invalid-gate'); text(input.evidence); id(input.buildId);
        const a = artifact(app, gateRoute[1], env); if (a.manifest.buildId !== input.buildId) fail(400, 'gate-build-mismatch');
        return mutated(mutate(req, acting, input, 'gate.attest', () => {
          const prior = db.prepare('SELECT gate FROM gates WHERE app=? AND artifact=? AND env=?').get(app, gateRoute[1], env);
          const gate = { ...input, actor: acting.id, recordedAt: now() };
          db.prepare('INSERT INTO gates VALUES(?,?,?,?) ON CONFLICT(app,artifact,env) DO UPDATE SET gate=excluded.gate').run(app, gateRoute[1], env, JSON.stringify(gate));
          audit(acting, app, env, 'gate.attest', gateRoute[1], prior && JSON.parse(prior.gate), gate, now()); return { value: gate };
        }));
      }
      if (route === '/releases' && req.method === 'POST') {
        permit(acting, app, env, 'release'); const input = await jsonBody(req); validateRelease(app, env, input, false);
        return mutated(mutate(req, acting, input, 'release.draft', () => {
          const releaseId = `r-${digest(canonicalJson(input))}`, signature = signEnvelope({ schemaVersion: 1, appId: app, environment: env, releaseId, spec: input }, privateKey, config.signingKeyId).signature;
          const existing = db.prepare('SELECT * FROM releases WHERE app=? AND env=? AND id=?').get(app, env, releaseId);
          if (!existing) {
            db.prepare('INSERT INTO releases VALUES(?,?,?,?,?,?,?)').run(app, env, releaseId, canonicalJson(input), JSON.stringify(signature), 'draft', now()); audit(acting, app, env, 'release.draft', releaseId, undefined, { buildSource: input.buildSource, platforms: Object.keys(input.variants) }, now());
          }
          return { status: existing ? 200 : 201, value: { releaseId, status: existing?.status ?? 'draft', spec: input, signature: existing ? JSON.parse(existing.signature) : signature } };
        }));
      }
      if (route === '/releases' && req.method === 'GET') { permit(acting, app, env, 'read'); const {rows, page} = listPage({params:url.searchParams, app, env, route, actor:acting}); return send(200, { releases: rows.map(r => ({ releaseId: r.id, spec: JSON.parse(r.spec), status: r.status, createdAt: r.created })), page }); }
      const releaseRoute = /^\/releases\/([A-Za-z0-9._-]+)(\/validate|\/publish|\/diff)?$/.exec(route);
      if (releaseRoute) {
        permit(acting, app, env, req.method === 'GET' ? 'read' : 'release'); const r = release(app, env, releaseRoute[1], false), spec = JSON.parse(r.spec);
        if (req.method === 'GET' && !releaseRoute[2]) return send(200, { releaseId: r.id, status: r.status, spec, signature: JSON.parse(r.signature) });
        if (req.method === 'POST' && releaseRoute[2] === '/diff') {
          const input = object(await jsonBody(req), ['baseReleaseId']); const base = JSON.parse(release(app, env, input.baseReleaseId, false).spec); const changes = [];
          for (const platform of PLATFORMS) {
            const previous = base.variants[platform]?.artifacts ?? {}, next = spec.variants[platform]?.artifacts ?? {};
            for (const module of new Set([...Object.keys(previous), ...Object.keys(next)])) if (previous[module] !== next[module]) changes.push({ platform, moduleId: module, before: previous[module] ?? null, after: next[module] ?? null });
          }
          return send(200, { releaseId: r.id, baseReleaseId: input.baseReleaseId, changes });
        }
        if (req.method === 'POST' && releaseRoute[2] === '/validate') { object(await jsonBody(req), []); validateRelease(app, env, spec); return send(200, { releaseId: r.id, valid: true, platforms: Object.keys(spec.variants) }); }
        if (req.method === 'POST' && releaseRoute[2] === '/publish') {
          const input = object(await jsonBody(req), []);
          return mutated(mutate(req, acting, input, 'release.publish', () => {
            validateRelease(app, env, spec); db.prepare("UPDATE releases SET status='published' WHERE app=? AND env=? AND id=?").run(app, env, r.id); audit(acting, app, env, 'release.publish', r.id, { status: r.status }, { status: 'published' }, now()); return { value: { releaseId: r.id, status: 'published' } };
          }));
        }
      }
      const channelRoute = /^\/channels\/([A-Za-z0-9._-]+)(\/promote|\/stop|\/rollback|\/history|\/health)?$/.exec(route);
      if (route === '/channels' && req.method === 'GET') {
        permit(acting, app, env, 'read'); return send(200, { channels: db.prepare('SELECT name,generation,state FROM channels WHERE app=? AND env=? ORDER BY name').all(app, env).map(c => ({ channel: c.name, generation: c.generation, ...rowJson(c) })) });
      }
      if (channelRoute) {
        const name = id(channelRoute[1]), action = channelRoute[2];
        if (req.method === 'GET') {
          permit(acting, app, env, 'read');
          if (action === '/history') { const {rows, page} = listPage({params:url.searchParams, app, env, route, actor:acting, channel:name}); return send(200, { history:rows.map(r => ({ generation:r.generation, ...JSON.parse(r.state) })), page }); }
          if (action === '/health') return send(200, { health: db.prepare('SELECT release,platform,generation,outcome,COUNT(*) AS launches,COUNT(DISTINCT installation_hash) AS installations FROM health WHERE app=? AND env=? AND channel=? GROUP BY release,platform,generation,outcome').all(app, env, name) });
          if (!action) { const c = db.prepare('SELECT * FROM channels WHERE app=? AND env=? AND name=?').get(app, env, name); return send(200, { channel: name, generation: c?.generation ?? 0, ...rowJson(c) }); }
        }
        if (req.method === 'POST' && ['/promote', '/stop', '/rollback'].includes(action)) {
          permit(acting, app, env, 'promote'); const input = object(await jsonBody(req), action === '/stop' ? ['expectedGeneration'] : action === '/promote' ? ['expectedGeneration', 'releaseId', 'rolloutBps'] : ['expectedGeneration', 'releaseId']); integer(input.expectedGeneration, 0, Number.MAX_SAFE_INTEGER - 1);
          if (action === '/promote') integer(input.rolloutBps, 1, 10000);
          return mutated(mutate(req, acting, input, `channel${action}`, () => {
            const c = db.prepare('SELECT * FROM channels WHERE app=? AND env=? AND name=?').get(app, env, name);
            if ((c?.generation ?? 0) !== input.expectedGeneration) fail(409, 'generation-conflict');
            const before = rowJson(c); let after;
            if (action === '/stop') {
              if (!before.current || !before.baseline || before.rolloutBps === 10000) fail(409, 'no-active-rollout');
              validateRelease(app, env, JSON.parse(release(app, env, before.baseline).spec));
              after = { ...before, stopped: true };
            } else {
              const target = release(app, env, input.releaseId); validateRelease(app, env, JSON.parse(target.spec));
              if (action === '/rollback') {
                const existed = db.prepare('SELECT state FROM history WHERE app=? AND env=? AND channel=?').all(app, env, name).some(r => JSON.parse(r.state).current === input.releaseId);
                if (!existed) fail(409, 'rollback-target-not-in-channel-history');
                after = { current: input.releaseId, previous: before.current, baseline: null, rolloutBps: 10000, stopped: false };
              } else {
                const same = before.current === input.releaseId;
                if (!same && before.current && !before.stopped && before.rolloutBps < 10000) fail(409, 'rollout-in-progress');
                const baseline = input.rolloutBps < 10000 ? same ? before.baseline : before.stopped ? before.baseline : before.current : null;
                if (input.rolloutBps < 10000 && !baseline) fail(409, 'rollout-baseline-required');
                // Baseline must cover every platform of a partial target; no platform is silently routed to an incompatible target.
                if (baseline) {
                  const b = JSON.parse(release(app, env, baseline).spec), t = JSON.parse(target.spec);
                  validateRelease(app, env, b);
                  if (Object.keys(t.variants).some(p => !b.variants[p] || b.variants[p].runtimeId !== t.variants[p].runtimeId)) fail(409, 'incompatible-rollout-baseline');
                }
                after = { current: input.releaseId, previous: same ? before.previous : before.current, baseline, rolloutBps: input.rolloutBps, stopped: false };
              }
            }
            const generation = input.expectedGeneration + 1;
            db.prepare('INSERT INTO channels VALUES(?,?,?,?,?) ON CONFLICT(app,env,name) DO UPDATE SET generation=excluded.generation,state=excluded.state').run(app, env, name, generation, JSON.stringify(after));
            db.prepare('INSERT INTO history VALUES(?,?,?,?,?)').run(app, env, name, generation, JSON.stringify(after)); audit(acting, app, env, `channel${action}`, name, { generation: input.expectedGeneration, ...before }, { generation, ...after }, now()); return { value: { channel: name, generation, ...after } };
          }));
        }
      }
      if (route === '/resolve' && req.method === 'POST') {
        permit(acting, app, env, 'resolve'); const input = object(await jsonBody(req), ['channel', 'installationId', 'host', 'minimumGeneration']); id(input.channel); text(input.installationId, 128); integer(input.minimumGeneration, 0, Number.MAX_SAFE_INTEGER);
        const c = db.prepare('SELECT * FROM channels WHERE app=? AND env=? AND name=?').get(app, env, input.channel);
        if (!c) fail(404, 'channel-not-found'); if (c.generation < input.minimumGeneration) fail(409, 'stale-generation');
        const targetId = choose(app, env, input.channel, rowJson(c), input.installationId);
        if (!targetId) fail(409, 'no-release-for-installation');
        const r = release(app, env, targetId), spec = JSON.parse(r.spec), variant = spec.variants[input.host?.platform];
        if (!variant || input.host?.runtimeId !== variant.runtimeId) fail(409, 'host-incompatible');
        const artifacts = Object.values(variant.artifacts).map(a => artifact(app, a, env)); const modules = Object.fromEntries(artifacts.map(a => [a.manifest.moduleId, a.manifest.moduleVersion]));
        for (const a of artifacts) try { assertHostCompatibility(a.manifest, { ...input.host, modules }); } catch { fail(409, 'host-incompatible'); }
        // Re-check gates at resolution; a failed attestation cannot keep serving a release.
        validateRelease(app, env, { ...spec, variants: { [input.host.platform]: variant } });
        const grant = issueGrant(app, env, artifacts.map(a => a.manifest.artifactId), acting.id);
        audit(acting, app, env, 'artifact.grant.issue', targetId, undefined, { channel: input.channel, generation: c.generation, platform: input.host.platform, artifacts: artifacts.map(a => a.manifest.artifactId), expiresAt: grant.expiresAt }, now());
        const payload = { schemaVersion: 1, appId: app, environment: env, channel: input.channel, generation: c.generation, releaseId: targetId, platform: input.host.platform, runtimeId: variant.runtimeId, spec, releaseSignature: JSON.parse(r.signature), issuedAt: now(), expiresAt: grant.expiresAt, artifacts: artifacts.map(a => ({ ...a, baseUrl: `${publicURL.origin}/v1/blobs/${app}/${a.manifest.artifactId}`, headers: { Authorization: `Bearer ${grant.token}` } })) };
        return send(200, signEnvelope(payload, privateKey, config.signingKeyId));
      }
      if (route === '/health' && req.method === 'POST') {
        permit(acting, app, env, 'health'); const input = object(await jsonBody(req), ['channel', 'releaseId', 'platform', 'generation', 'installationId', 'launchId', 'outcome']); id(input.channel); id(input.releaseId); id(input.launchId); text(input.installationId, 128); integer(input.generation, 1, Number.MAX_SAFE_INTEGER);
        if (!PLATFORMS.includes(input.platform) || !['healthy', 'failed'].includes(input.outcome)) fail(400, 'invalid-health');
        const historic = db.prepare('SELECT state FROM history WHERE app=? AND env=? AND channel=? AND generation=?').get(app, env, input.channel, input.generation);
        if (!historic || choose(app, env, input.channel, JSON.parse(historic.state), input.installationId) !== input.releaseId || !JSON.parse(release(app, env, input.releaseId).spec).variants[input.platform]) fail(409, 'health-decision-mismatch');
        const installationHash = digest(canonicalJson([app, env, input.installationId]));
        return send(200, transaction(() => {
          const prior = db.prepare('SELECT * FROM health WHERE app=? AND env=? AND channel=? AND installation_hash=? AND launch_id=?').get(app, env, input.channel, installationHash, input.launchId);
          if (prior && (prior.release !== input.releaseId || prior.platform !== input.platform || prior.generation !== input.generation || prior.outcome !== input.outcome)) fail(409, 'health-idempotency-conflict');
          if (!prior) db.prepare('INSERT INTO health VALUES(?,?,?,?,?,?,?,?,?,?)').run(app, env, input.channel, input.releaseId, input.platform, input.generation, installationHash, input.launchId, input.outcome, now());
          return { accepted: true, duplicate: !!prior };
        }));
      }
      if (route === '/audit' && req.method === 'POST') {
        permit(acting, app, env, 'audit'); const input = object(await jsonBody(req), ['afterSequence', 'limit']); integer(input.afterSequence, 0, Number.MAX_SAFE_INTEGER); integer(input.limit, 1, 500);
        return send(200, { events: db.prepare('SELECT * FROM audit WHERE app=? AND (env=? OR env IS NULL) AND sequence>? ORDER BY sequence LIMIT ?').all(app, env, input.afterSequence, input.limit).map(r => ({ sequence: r.sequence, actor: r.actor, appId: r.app, environment: r.env, action: r.action, target: r.target, before: r.before_json && JSON.parse(r.before_json), after: r.after_json && JSON.parse(r.after_json), createdAt: r.created })) });
      }
      fail(404, 'not-found');
    } catch (error) {
      if (acting && error.status === 403) {
        try { audit(acting, app, env, 'access.denied', req.method + ' ' + new URL(req.url, publicURL).pathname, undefined, { code: error.message }, now()); } catch { /* Preserve denial even when auditing is unavailable. */ }
      }
      if (!res.headersSent && !res.destroyed) send(error.status ?? 500, { error: error.status ? error.message : 'internal-error' }); else res.destroy();
    }
  }
  server.requestTimeout = 120000; server.headersTimeout = 10000;
  // Expired download grants are bounded by periodic removal; health/audit retention is an operator policy.
  const cleanup = setInterval(() => db.prepare('DELETE FROM grants WHERE expires<=?').run(now()), 60000); cleanup.unref();
  return { server, async close() { clearInterval(cleanup); await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); await Promise.allSettled([...requestTasks]); try { await objects?.close?.(); } finally { await store.close(); } } };
}
