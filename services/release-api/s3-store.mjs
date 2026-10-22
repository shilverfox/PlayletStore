import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream, constants } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { validateArtifactPath } from '../../packages/module-contracts/artifact-manifest.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hmac = (key, bytes) => createHmac('sha256', key).update(bytes).digest();
const EMPTY = hash('');
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export class S3StoreError extends Error {
  constructor(code, status = 502) { super(code); this.name = 'S3StoreError'; this.code = code; this.status = status; }
}
const fail = (code, status) => { throw new S3StoreError(code, status); };

function address(input, maxBytes) {
  if (!input || typeof input.appId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(input.appId) || !/^sha256:[a-f0-9]{64}$/.test(input.artifactId ?? '')) fail('s3-invalid-address', 400);
  const { file } = input;
  if (!file || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > maxBytes || !/^[a-f0-9]{64}$/.test(file.sha256 ?? '')) fail('s3-invalid-file', 400);
  try { validateArtifactPath(file.path); } catch { fail('s3-invalid-file-path', 400); }
  if (file.path.length > 2048) fail('s3-invalid-file-path', 400);
  if (!['artifact', 'source-map'].includes(input.kind ?? 'artifact')) fail('s3-invalid-kind', 400);
  const kind = input.kind ?? 'artifact';
  if (kind === 'source-map' && !/^[a-f0-9]{64}$/.test(input.sourceMapId ?? '')) fail('s3-invalid-source-map', 400);
  // Raw artifact paths never become object keys. This also avoids URL normalization,
  // Unicode escaping differences and file/directory prefix conflicts in S3 providers.
  const key = `foundation/v1/${encode(input.appId)}/${kind}/${input.artifactId.slice(7)}/${kind === 'source-map' ? `${input.sourceMapId}/` : ''}${hash(file.path)}`;
  return Object.freeze({ appId: input.appId, artifactId: input.artifactId, kind, ...(kind === 'source-map' ? { sourceMapId: input.sourceMapId } : {}), file: Object.freeze({ path: file.path, size: file.size, sha256: file.sha256 }), key });
}

/** Path-style SigV4, fixed s3 service, full payload hash; no unsigned uploads or URL credentials. */
function signedHeaders({ method, url, region, credentials, now, sha256, extra }) {
  const timestamp = new Date(now).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = timestamp.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const headers = { ...extra, host: url.host, 'x-amz-date': timestamp, 'x-amz-content-sha256': sha256 };
  if (credentials.sessionToken) headers['x-amz-security-token'] = credentials.sessionToken;
  const names = Object.keys(headers).sort();
  const canonical = `${method}\n${url.pathname}\n\n${names.map(name => `${name}:${String(headers[name]).trim().replace(/\s+/g, ' ')}\n`).join('')}\n${names.join(';')}\n${sha256}`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), 's3'), 'aws4_request');
  const signature = hmac(signingKey, `AWS4-HMAC-SHA256\n${timestamp}\n${scope}\n${hash(canonical)}`).toString('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return headers;
}

/**
 * Private immutable S3 objects. The caller owns manifest trust, completed inventory,
 * environment membership and credential/grant revocation. authorize must enforce
 * those rules and explicitly return true. No key, bearer or credential is logged.
 */
export async function createS3Store(options) {
  let endpoint;
  try { endpoint = new URL(options.endpoint); } catch { fail('s3-invalid-endpoint', 400); }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/' || !(endpoint.protocol === 'https:' || options.allowHttp === true && endpoint.protocol === 'http:')) fail('s3-invalid-endpoint', 400);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(options.bucket ?? '') || options.bucket.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(options.bucket) || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(options.region ?? '') || typeof options.credentialProvider !== 'function' || typeof options.authorize !== 'function') fail('s3-invalid-config', 400);
  const maxBytes = options.maxBytes ?? 512 * 1024 * 1024, timeoutMs = options.timeoutMs ?? 120_000;
  const maxSpoolBytes = options.maxSpoolBytes ?? 1024 * 1024 * 1024, maxConcurrent = options.maxConcurrent ?? 4;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 512 * 1024 * 1024 || !Number.isSafeInteger(maxSpoolBytes) || maxSpoolBytes < maxBytes || !Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 64 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000 || typeof options.spoolDirectory !== 'string') fail('s3-invalid-config', 400);
  const now = options.now ?? Date.now;
  await fs.mkdir(options.spoolDirectory, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(options.spoolDirectory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('s3-unsafe-spool', 409);
  const root = await fs.realpath(options.spoolDirectory);
  await fs.chmod(root, 0o700);
  // OS-held lock survives no process death. It prevents startup recovery from
  // deleting another process's in-flight spool and has no stale PID/lease race.
  const lockPath = path.join(root, 's3-spool-lock.sqlite');
  try { const s = await fs.lstat(lockPath); if (!s.isFile() || s.isSymbolicLink()) fail('s3-unsafe-spool-lock', 409); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const lock = new DatabaseSync(lockPath);
  try {
    lock.exec('PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS process_lock (id INTEGER); BEGIN EXCLUSIVE;');
    await fs.chmod(lockPath, 0o600);
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!/^s3-incoming-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
      if (!entry.isDirectory() || entry.isSymbolicLink()) fail('s3-unsafe-spool', 409);
      await fs.rm(path.join(root, entry.name), { recursive: true, force: true });
    }
  } catch (error) { lock.close(); if (error instanceof S3StoreError) throw error; fail('s3-spool-in-use', 409); }
  let closed = false, reservedBytes = 0, running = 0;
  const active = new Set();
  async function permit(action, target, context, signal) {
    if (closed) fail('s3-store-closed', 503);
    if (signal?.aborted) fail('s3-aborted', 499);
    if (context?.expiresAt !== undefined && (!Number.isSafeInteger(context.expiresAt) || context.expiresAt <= now())) fail('s3-authorization-expired', 403);
    let allowed;
    try { allowed = await options.authorize(action, target, context); } catch { fail('s3-forbidden', 403); }
    if (allowed !== true) fail('s3-forbidden', 403);
    // Async authorizers can cross a grant's expiry boundary.
    if (context?.expiresAt !== undefined && context.expiresAt <= now()) fail('s3-authorization-expired', 403);
  }
  async function temporary(size) {
    if (reservedBytes + size > maxSpoolBytes) fail('s3-spool-capacity', 503);
    reservedBytes += size;
    let dir;
    try {
      dir = await fs.mkdtemp(path.join(root, 's3-incoming-')); await fs.chmod(dir, 0o700);
      const file = path.join(dir, 'content');
      const handle = await fs.open(file, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
      let disposed = false;
      const dispose = async () => { if (disposed) return; disposed = true; await handle.close().catch(() => {}); await fs.rm(dir, { recursive: true, force: true }); active.delete(dispose); reservedBytes -= size; };
      active.add(dispose);
      return { path: file, handle, dispose };
    } catch { reservedBytes -= size; if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); fail('s3-spool-failed', 507); }
  }
  async function spool(body, expected, signal) {
    const temp = await temporary(expected.size); let size = 0;
    const digest = createHash('sha256');
    const abort = () => body.destroy?.();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      if (!body || typeof body[Symbol.asyncIterator] !== 'function') fail('s3-stream-required', 400);
      for await (const bytes of body) {
        if (signal?.aborted) fail('s3-aborted', 499);
        if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) fail('s3-binary-stream-required', 400);
        size += bytes.byteLength;
        if (size > expected.size || size > maxBytes) fail('s3-file-size-mismatch', 409);
        digest.update(bytes); await temp.handle.writeFile(bytes);
      }
      if (signal?.aborted) fail('s3-aborted', 499);
      if (size !== expected.size) fail('s3-file-size-mismatch', 409);
      if (digest.digest('hex') !== expected.sha256) fail('s3-file-digest-mismatch', 409);
      await temp.handle.sync(); await temp.handle.close();
      return temp;
    } catch (error) {
      body?.destroy?.(); await temp.dispose();
      if (error instanceof S3StoreError) throw error;
      if (['ENOSPC', 'EDQUOT'].includes(error?.code)) fail('s3-spool-failed', 507);
      fail(signal?.aborted ? 's3-aborted' : 's3-stream-failed', signal?.aborted ? 499 : 502);
    } finally { signal?.removeEventListener('abort', abort); }
  }
  async function request(method, target, bodyPath, signal) {
    let credentials;
    try { credentials = await options.credentialProvider(); } catch { fail('s3-credentials-unavailable', 503); }
    if (!credentials || !/^[A-Za-z0-9_-]{1,128}$/.test(credentials.accessKeyId ?? '') || typeof credentials.secretAccessKey !== 'string' || !credentials.secretAccessKey || /[\r\n]/.test(credentials.secretAccessKey) || credentials.sessionToken !== undefined && (typeof credentials.sessionToken !== 'string' || !credentials.sessionToken || /[\x00-\x20\x7f]/.test(credentials.sessionToken))) fail('s3-invalid-credentials', 503);
    if (credentials.expiration !== undefined && (!Number.isFinite(new Date(credentials.expiration).getTime()) || new Date(credentials.expiration).getTime() <= now())) fail('s3-credentials-expired', 503);
    const url = new URL(`/${options.bucket}/${target.key}`, endpoint);
    const extra = method === 'PUT' ? { 'content-length': String(target.file.size), 'content-type': 'application/octet-stream', 'if-none-match': '*', 'x-amz-checksum-sha256': Buffer.from(target.file.sha256, 'hex').toString('base64') } : {};
    const headers = signedHeaders({ method, url, region: options.region, credentials, now: now(), sha256: method === 'PUT' ? target.file.sha256 : EMPTY, extra });
    const timeout = AbortSignal.timeout(timeoutMs), combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let req, upload;
    try {
      const response = new Promise((resolve, reject) => {
        req = (url.protocol === 'https:' ? https : http).request(url, { method, headers, signal: combined }, resolve);
        req.on('error', reject);
      });
      if (bodyPath) {
        upload = pipeline(createReadStream(bodyPath, { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), req);
        // Attach immediately; errors can precede an HTTP response.
        upload.catch(() => {});
      } else req.end();
      const res = await response;
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.destroy(); req.destroy(); await upload?.catch(() => {});
        if (res.statusCode === 412) fail('s3-object-exists', 409);
        if (res.statusCode === 409) fail('s3-conditional-conflict', 409);
        if (res.statusCode === 403 || res.statusCode === 401) fail('s3-access-denied', 502);
        if (res.statusCode === 404) fail('s3-object-missing', 404);
        fail('s3-upstream-failed', 502);
      }
      if (upload) await upload;
      return res;
    } catch (error) {
      req?.destroy(); await upload?.catch(() => {});
      if (error instanceof S3StoreError) throw error;
      fail(signal?.aborted ? 's3-aborted' : timeout.aborted ? 's3-timeout' : 's3-transport-failed', signal?.aborted ? 499 : 502);
    }
  }
  async function readTarget(target, context, signal, action = 'read') {
    await permit(action, target, context, signal);
    const response = await request('GET', target, undefined, signal);
    let temp;
    try {
      if (response.statusCode !== 200 || response.headers['content-encoding'] || response.headers['content-range'] || response.headers['content-length'] !== String(target.file.size)) fail('s3-file-size-mismatch', 409);
      temp = await spool(response, target.file, signal);
      await permit(action, target, context, signal);
      return { path: temp.path, size: target.file.size, sha256: target.file.sha256,
        stream: () => createReadStream(temp.path, { flags: constants.O_RDONLY | constants.O_NOFOLLOW }), dispose: temp.dispose };
    } catch (error) {
      response.destroy(); await temp?.dispose();
      if (error instanceof S3StoreError) throw error;
      fail(signal?.aborted ? 's3-aborted' : 's3-read-failed', signal?.aborted ? 499 : 502);
    }
  }
  async function operation(work) {
    if (closed) fail('s3-store-closed', 503);
    if (running >= maxConcurrent) fail('s3-concurrency-limit', 503);
    running++;
    try { return await work(); } finally { running--; }
  }
  return Object.freeze({
    kind: 's3-compatible',
    locationFingerprint: hash(JSON.stringify([endpoint.origin, options.bucket, options.region])),
    async putVerified(input) { return operation(async () => {
      const target = address(input, maxBytes);
      await permit('write', target, input.context, input.signal);
      const temp = await spool(input.body, target.file, input.signal);
      try {
        await permit('write', target, input.context, input.signal);
        let reused = false;
        try {
          const response = await request('PUT', target, temp.path, input.signal);
          if (response.statusCode !== 200) { response.destroy(); fail('s3-upstream-failed', 502); }
          response.destroy();
        } catch (error) {
          if (error.code !== 's3-object-exists') throw error;
          reused = true;
        }
        // A digest metadata header or ETag is not proof. Fully read back the
        // object even after 200. Real-provider conditional behavior must also be
        // acceptance-tested before deployment; readback cannot fix a broken CAS.
        const verified = await readTarget(target, input.context, input.signal, 'write');
        await verified.dispose();
        return { key: target.key, size: target.file.size, sha256: target.file.sha256, reused };
      } finally { await temp.dispose(); }
    }); },
    async readVerified(input) { return operation(() => readTarget(address(input, maxBytes), input.context, input.signal)); },
    async close() { if (closed) return; if (running) fail('s3-operations-active', 409); closed = true; await Promise.all([...active].map(dispose => dispose())); lock.exec('ROLLBACK'); lock.close(); },
  });
}

/** File-based credentials reload on every request, for self-hosted secret rotation. */
export function fileCredentialProvider(filename) {
  return async () => {
    let handle;
    try {
      handle = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 16 * 1024) fail('s3-unsafe-credential-file', 503);
      return JSON.parse(await handle.readFile('utf8'));
    } catch { fail('s3-credentials-unavailable', 503); }
    finally { await handle?.close(); }
  };
}
