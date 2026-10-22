import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fail, digest, canonicalJson } from './primitives.mjs';

export async function createStore(directory) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const root = await fs.realpath(directory);
  if ((await fs.lstat(directory)).isSymbolicLink()) throw Error('Data directory must not be a symbolic link');
  await fs.chmod(root, 0o700);
  // A separate SQLite connection holds an OS-backed exclusive lock for this
  // process lifetime. The kernel releases it on SIGKILL; no stale PID race or lease expiry.
  const lockPath = path.join(root, 'service-lock.sqlite');
  try { const stat = await fs.lstat(lockPath); if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Unsafe lock database'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const instanceLock = new DatabaseSync(lockPath);
  try { instanceLock.exec('PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS process_lock (id INTEGER); BEGIN EXCLUSIVE;'); }
  catch (error) { instanceLock.close(); throw Error('Data directory already in use', { cause: error }); }
  await fs.chmod(lockPath, 0o600);
  let db;
  try {
  const dbPath = path.join(root, 'release.sqlite');
  try { const stat = await fs.lstat(dbPath); if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Unsafe release database'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  db = new DatabaseSync(dbPath);
  await fs.chmod(dbPath, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS service_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, metadata TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS modules (app TEXT NOT NULL, id TEXT NOT NULL, metadata TEXT NOT NULL, PRIMARY KEY(app,id));
    CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, label TEXT NOT NULL, grants TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, app TEXT NOT NULL, env TEXT NOT NULL, actor TEXT NOT NULL, envelope TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS upload_files (upload TEXT NOT NULL, path TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(upload,path));
    CREATE TABLE IF NOT EXISTS artifacts (app TEXT NOT NULL, id TEXT NOT NULL, module TEXT NOT NULL, version TEXT NOT NULL, platform TEXT NOT NULL, envelope TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(app,id), UNIQUE(app,module,version,platform));
    CREATE TABLE IF NOT EXISTS artifact_environments (app TEXT NOT NULL, artifact TEXT NOT NULL, env TEXT NOT NULL, PRIMARY KEY(app,artifact,env));
    CREATE TABLE IF NOT EXISTS source_maps (id TEXT PRIMARY KEY, app TEXT NOT NULL, artifact TEXT NOT NULL, metadata TEXT NOT NULL, actor TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(app,artifact,id));
    CREATE TABLE IF NOT EXISTS gates (app TEXT NOT NULL, artifact TEXT NOT NULL, env TEXT NOT NULL, gate TEXT NOT NULL, PRIMARY KEY(app,artifact,env));
    CREATE TABLE IF NOT EXISTS releases (app TEXT NOT NULL, env TEXT NOT NULL, id TEXT NOT NULL, spec TEXT NOT NULL, signature TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(app,env,id));
    CREATE TABLE IF NOT EXISTS channels (app TEXT NOT NULL, env TEXT NOT NULL, name TEXT NOT NULL, generation INTEGER NOT NULL, state TEXT NOT NULL, PRIMARY KEY(app,env,name));
    CREATE TABLE IF NOT EXISTS history (app TEXT NOT NULL, env TEXT NOT NULL, channel TEXT NOT NULL, generation INTEGER NOT NULL, state TEXT NOT NULL, PRIMARY KEY(app,env,channel,generation));
    CREATE TABLE IF NOT EXISTS idempotency (actor TEXT NOT NULL, key TEXT NOT NULL, request_hash TEXT NOT NULL, status INTEGER NOT NULL, response TEXT NOT NULL, PRIMARY KEY(actor,key));
    CREATE TABLE IF NOT EXISTS grants (hash TEXT PRIMARY KEY, app TEXT NOT NULL, env TEXT NOT NULL, artifacts TEXT NOT NULL, expires INTEGER NOT NULL, actor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS health (app TEXT NOT NULL, env TEXT NOT NULL, channel TEXT NOT NULL, release TEXT NOT NULL, platform TEXT NOT NULL, generation INTEGER NOT NULL, installation_hash TEXT NOT NULL, launch_id TEXT NOT NULL, outcome TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(app,env,channel,installation_hash,launch_id));
    CREATE TABLE IF NOT EXISTS audit (sequence INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, app TEXT, env TEXT, action TEXT NOT NULL, target TEXT NOT NULL, before_json TEXT, after_json TEXT, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS uploads_list ON uploads(app,env,created DESC,id DESC);
    CREATE INDEX IF NOT EXISTS uploads_actor_list ON uploads(app,env,actor,created DESC,id DESC);
    CREATE INDEX IF NOT EXISTS artifacts_list ON artifacts(app,created DESC,id DESC);
    CREATE INDEX IF NOT EXISTS artifact_environment_list ON artifact_environments(app,env,artifact);
    CREATE INDEX IF NOT EXISTS releases_list ON releases(app,env,created DESC,id DESC);`);
  // This directory has a single elected process. Interrupted streams are never committed.
  db.exec("UPDATE upload_files SET status='pending' WHERE status='writing'; UPDATE uploads SET status='pending' WHERE status='verifying'; UPDATE source_maps SET status='pending' WHERE status='writing';");
  for (const name of ['staging', 'blobs', 'source-maps']) {
    const target = path.join(root, name); await fs.mkdir(target, { recursive: true, mode: 0o700 });
    if ((await fs.lstat(target)).isSymbolicLink()) throw Error('Storage subdirectory must not be a symbolic link');
  }
  const stage = path.join(root, 'staging');
  for (const entry of await fs.readdir(stage)) {
    if (/^[a-f0-9]{32}$/.test(entry) && !db.prepare('SELECT 1 FROM uploads WHERE id=?').get(entry)) await fs.rm(path.join(stage, entry), { recursive: true, force: true });
  }
  // Temp streams left by SIGKILL are not inventory files and must never make a candidate visible.
  async function cleanInterrupted(dir) {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) throw Error('Unsafe storage symlink');
      if (item.isDirectory()) await cleanInterrupted(file);
      else if (/\.incoming-[A-Za-z0-9_-]{43}$/.test(item.name)) await fs.unlink(file);
    }
  }
  await cleanInterrupted(stage); await cleanInterrupted(path.join(root, 'source-maps'));
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function mutate(req, actor, input, action, work) {
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !/^[A-Za-z0-9._-]{8,128}$/.test(key)) fail(400, 'idempotency-key-required');
    const requestHash = digest(canonicalJson({ method: req.method, path: req.url, input }));
    return transaction(() => {
      const existing = db.prepare('SELECT * FROM idempotency WHERE actor=? AND key=?').get(actor.id, key);
      if (existing) {
        if (existing.request_hash !== requestHash) fail(409, 'idempotency-conflict');
        return { status: existing.status, value: JSON.parse(existing.response), replayed: true };
      }
      const result = work();
      db.prepare('INSERT INTO idempotency VALUES (?,?,?,?,?)').run(actor.id, key, requestHash, result.status ?? 200, JSON.stringify(result.value));
      return result;
    });
  }
  function audit(actor, app, env, action, target, before, after, timestamp) {
    db.prepare('INSERT INTO audit(actor,app,env,action,target,before_json,after_json,created) VALUES(?,?,?,?,?,?,?,?)').run(actor.id, app ?? null, env ?? null, action, target, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), timestamp);
  }
  function configureBlobStore(kind, locationFingerprint) {
    if (!['local', 's3'].includes(kind)) throw Error('Invalid blob store kind');
    if (kind === 's3' && !/^[a-f0-9]{64}$/.test(locationFingerprint ?? '')) throw Error('S3 location fingerprint required');
    transaction(() => {
      const prior = db.prepare("SELECT value FROM service_settings WHERE key='blob_store'").get();
      const legacyLocal = !prior && (db.prepare('SELECT 1 FROM artifacts LIMIT 1').get() || db.prepare("SELECT 1 FROM source_maps WHERE status='complete' LIMIT 1").get());
      if (prior && prior.value !== kind || legacyLocal && kind !== 'local') throw Error('Blob store migration required; use a new or correctly restored data directory');
      if (kind === 's3') {
        const location = db.prepare("SELECT value FROM service_settings WHERE key='blob_location'").get();
        if (location && location.value !== locationFingerprint) throw Error('S3 location migration required');
        if (!location && prior && db.prepare('SELECT 1 FROM artifacts LIMIT 1').get()) throw Error('S3 location pin missing; verified migration required');
        if (!location) db.prepare("INSERT INTO service_settings VALUES('blob_location',?)").run(locationFingerprint);
      }
      if (!prior) db.prepare("INSERT INTO service_settings VALUES('blob_store',?)").run(kind);
    });
  }
  return { root, db, transaction, mutate, audit, configureBlobStore, async close() { db.close(); instanceLock.exec('ROLLBACK'); instanceLock.close(); } };
  } catch (error) {
    if (db) db.close(); instanceLock.exec('ROLLBACK'); instanceLock.close(); throw error;
  }
}
