import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable, PassThrough } from 'node:stream';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createS3Store, fileCredentialProvider } from './s3-store.mjs';

const sha = body => createHash('sha256').update(body).digest('hex');
const digest = { path: 'chunks/中文 bundle!.js', size: 12, sha256: sha('hello world!') };
const location = { appId: 'app.one', artifactId: `sha256:${'a'.repeat(64)}`, file: digest };
const credentials = { accessKeyId: 'LOCALTESTKEY', secretAccessKey: 'local-test-secret-not-for-production', sessionToken: 'session-one' };
const buffer = async stream => { const chunks = []; for await (const bytes of stream) chunks.push(bytes); return Buffer.concat(chunks); };

// An independently implemented HTTP protocol fixture. It is not a MinIO server.
// It validates signing against received bytes and models atomic conditional PUT.
async function fixture(t, overrides = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'foundation-s3-test-'));
  const state = { objects: new Map(), requests: [], keys: new Map([[credentials.accessKeyId, credentials]]), putStatus: null, getMode: null, holds: [], authFailures: 0 };
  const server = createServer(async (req, res) => {
    try {
      const body = await buffer(req);
      const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
      let authenticated = Boolean(match);
      if (match) {
        const [, accessKey, day, region, signed, signature] = match;
        const cred = state.keys.get(accessKey);
        const names = signed.split(';');
        authenticated = Boolean(cred) && day === req.headers['x-amz-date']?.slice(0, 8) && region === 'us-east-1' && names.includes('host') && names.includes('x-amz-content-sha256') && names.includes('x-amz-date') && names.join(';') === [...names].sort().join(';') && names.every(n => req.headers[n] !== undefined) && req.headers['x-amz-content-sha256'] === sha(body) && req.headers['x-amz-security-token'] === cred?.sessionToken;
        if (authenticated) {
          const canonicalHeaders = names.map(n => `${n}:${String(req.headers[n]).trim().replace(/\s+/g, ' ')}\n`).join('');
          const canonical = [req.method, req.url, '', canonicalHeaders, signed, sha(body)].join('\n');
          const scope = `${day}/${region}/s3/aws4_request`;
          let key = Buffer.from(`AWS4${cred.secretAccessKey}`);
          for (const input of [day, region, 's3', 'aws4_request']) key = createHmac('sha256', key).update(input).digest();
          const calculated = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', req.headers['x-amz-date'], scope, sha(canonical)].join('\n')).digest('hex');
          authenticated = calculated === signature;
        }
      }
      if (!authenticated) { state.authFailures++; res.writeHead(403); res.end('secret internal signature failure'); return; }
      state.requests.push({ method: req.method, key: req.url, body });
      if (req.method === 'PUT') {
        if (req.headers['if-none-match'] !== '*' || !match[4].split(';').includes('if-none-match') || req.headers['x-amz-checksum-sha256'] !== createHash('sha256').update(body).digest('base64')) { res.writeHead(400); res.end(); return; }
        if (state.putStatus === 'drop') { req.socket.destroy(); return; }
        if (state.putStatus) { res.writeHead(state.putStatus); res.end(credentials.secretAccessKey); return; }
        if (state.objects.has(req.url)) { res.writeHead(412); res.end(); return; }
        state.objects.set(req.url, Buffer.from(body)); res.writeHead(200); res.end(); return;
      }
      const object = state.objects.get(req.url);
      if (!object) { res.writeHead(404); res.end(); return; }
      if (state.getMode === 'hold') { state.holds.push(res); return; }
      if (state.getMode === 'status500') { res.writeHead(500); res.end(credentials.secretAccessKey); return; }
      if (state.getMode === 'truncated') { res.writeHead(200, { 'content-length': object.length }); res.write(object.subarray(0, 1)); setImmediate(() => res.destroy()); return; }
      if (state.getMode === 'wrong-size') { res.writeHead(200, { 'content-length': object.length + 1 }); res.end(object); return; }
      if (state.getMode === 'encoding') { res.writeHead(200, { 'content-length': object.length, 'content-encoding': 'gzip' }); res.end(object); return; }
      res.writeHead(200, { 'content-length': object.length, etag: 'untrusted-etag' });
      res.end(state.getMode === 'corrupt' ? Buffer.alloc(object.length, 120) : object);
    } catch { req.socket.destroy(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = { endpoint: `http://127.0.0.1:${server.address().port}`, bucket: 'private-artifacts', region: 'us-east-1', allowHttp: true, spoolDirectory: path.join(directory, 'spool'), credentialProvider: async () => credentials, authorize: async () => true, ...overrides };
  let store;
  t.after(async () => { for (const res of state.holds) res.destroy(); await store?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true }); });
  store = await createS3Store(config);
  return { store, state, config, directory, put: (input = {}) => store.putVerified({ ...location, body: Readable.from([Buffer.from('hello '), Buffer.from('world!')]), ...input }), incoming: async () => (await fs.readdir(config.spoolDirectory)).filter(name => name.startsWith('s3-incoming-')) };
}

test('streamed conditional upload, full readback, private verified download and controlled keys', async t => {
  const { store, state, put, incoming, config } = await fixture(t);
  const result = await put();
  assert.equal(result.reused, false); assert.equal(result.sha256, digest.sha256);
  assert.equal(result.key, `foundation/v1/app.one/artifact/${'a'.repeat(64)}/${sha(digest.path)}`);
  assert.deepEqual(state.requests.map(r => r.method), ['PUT', 'GET']);
  const download = await store.readVerified(location);
  assert.equal((await fs.stat(download.path)).mode & 0o777, 0o600);
  assert.equal((await fs.stat(config.spoolDirectory)).mode & 0o777, 0o700);
  assert.equal((await buffer(download.stream())).toString(), 'hello world!');
  await download.dispose(); await download.dispose();
  assert.deepEqual(await incoming(), []); assert.equal(state.authFailures, 0);
  const sourceMap = { kind: 'source-map', sourceMapId: 'b'.repeat(64), file: { ...digest, path: 'bundle.js.map' } };
  const map = await put(sourceMap); assert.match(map.key, /\/source-map\/a+\/b+\//);
  assert.notEqual(map.key, result.key);
});

test('reject size, digest, interrupted stream and unsafe address before any HTTP publication', async t => {
  const { store, state, put, incoming } = await fixture(t);
  for (const body of ['short', 'hello world!!', 'HELLO WORLD!']) await assert.rejects(put({ body: Readable.from([Buffer.from(body)]) }), /s3-file-(size|digest)-mismatch/);
  const interrupted = Readable.from((async function* () { yield Buffer.from('hello '); throw new Error('private input token'); })());
  await assert.rejects(put({ body: interrupted }), error => error.message === 's3-stream-failed' && !error.cause);
  for (const unsafe of ['../file', '/absolute', 'a\\b', 'a%20b', 'a?b', 'a/./b']) await assert.rejects(put({ file: { ...digest, path: unsafe } }), /s3-invalid-file-path/);
  await assert.rejects(store.readVerified({ ...location, appId: '../app' }), /s3-invalid-address/);
  await assert.rejects(put({ kind: 'source-map', sourceMapId: '../map' }), /s3-invalid-source-map/);
  assert.equal(state.requests.length, 0); assert.deepEqual(await incoming(), []);
});

test('authorization, revocation and expiry are enforced before upload and after full read', async t => {
  let clock = 10, authorized = true;
  const { store, put, state, incoming } = await fixture(t, { now: () => clock, authorize: async () => authorized });
  authorized = false; await assert.rejects(put(), /s3-forbidden/); authorized = true;
  await assert.rejects(put({ context: { expiresAt: 10 } }), /s3-authorization-expired/);
  const input = Readable.from((async function* () { yield Buffer.from('hello '); clock = 100; yield Buffer.from('world!'); })());
  await assert.rejects(put({ context: { expiresAt: 50 }, body: input }), /s3-authorization-expired/);
  assert.equal(state.requests.length, 0);
  clock = Date.now(); await put();
  const read = await store.readVerified({ ...location, context: { expiresAt: clock + 1 } }); await read.dispose();
  // The callback is consulted again once the response is verified, so live
  // credential revocation during network I/O blocks returning the spool.
  state.getMode = 'hold'; const pending = store.readVerified(location);
  while (!state.holds.length) await new Promise(resolve => setTimeout(resolve, 5));
  authorized = false; const res = state.holds.pop(); res.writeHead(200, { 'content-length': 12 }); res.end('hello world!');
  await assert.rejects(pending, /s3-forbidden/); assert.deepEqual(await incoming(), []);
});

test('concurrent identical uploads are idempotent and conflicting content cannot overwrite', async t => {
  const { state, put, store, incoming } = await fixture(t);
  const results = await Promise.all([put(), put()]);
  assert.deepEqual(results.map(r => r.reused).sort(), [false, true]);
  const altered = Buffer.from('CHANGED DATA');
  await assert.rejects(put({ file: { ...digest, size: altered.length, sha256: sha(altered) }, body: Readable.from([altered]) }), /s3-file-digest-mismatch/);
  assert.equal([...state.objects.values()][0].toString(), 'hello world!');
  const download = await store.readVerified(location); await download.dispose(); assert.deepEqual(await incoming(), []);
});

test('conditional conflict, failures, truncation and corrupt responses never return verified content', async t => {
  const { put, state, store, incoming } = await fixture(t);
  for (const [mode, error] of [[409, 's3-conditional-conflict'], [500, 's3-upstream-failed'], [403, 's3-access-denied'], ['drop', 's3-transport-failed']]) {
    state.putStatus = mode;
    await assert.rejects(put(), e => e.message === error && !JSON.stringify(e).includes(credentials.secretAccessKey));
    assert.equal(state.objects.size, 0); assert.deepEqual(await incoming(), []);
  }
  state.putStatus = null; await put();
  for (const mode of ['corrupt', 'truncated', 'wrong-size', 'encoding', 'status500']) {
    state.getMode = mode; await assert.rejects(store.readVerified(location), /s3-(file-(digest|size)-mismatch|stream-failed|upstream-failed)/); assert.deepEqual(await incoming(), []);
  }
  state.getMode = null;
  await assert.rejects(store.readVerified({ ...location, file: { ...digest, path: 'missing.js' } }), /s3-object-missing/);
});

test('abort and transport timeout remove temporary files and leave inventory unchanged', async t => {
  const { put, store, state, incoming } = await fixture(t, { timeoutMs: 100 });
  const controller = new AbortController(), body = new PassThrough();
  const upload = put({ body, signal: controller.signal });
  body.write(Buffer.from('hello '));
  while (!(await incoming()).length) await new Promise(resolve => setTimeout(resolve, 5));
  controller.abort(); await assert.rejects(upload, /s3-aborted/); assert.equal(state.objects.size, 0); assert.deepEqual(await incoming(), []);
  await put(); state.getMode = 'hold';
  await assert.rejects(store.readVerified(location), /s3-timeout/); assert.deepEqual(await incoming(), []);
  const aborted = new AbortController(); aborted.abort(); await assert.rejects(put({ signal: aborted.signal }), /s3-aborted/);
});

test('total spool quota, concurrent operations and lock prevent resource amplification', async t => {
  const { put, store, config, incoming } = await fixture(t, { maxBytes: 12, maxSpoolBytes: 24, maxConcurrent: 1 });
  const body = new PassThrough(); const pending = put({ body }); body.write(Buffer.from('hello '));
  while (!(await incoming()).length) await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(put(), /s3-concurrency-limit/);
  await assert.rejects(store.close(), /s3-operations-active/);
  await assert.rejects(createS3Store(config), /s3-spool-in-use/);
  body.end(Buffer.from('world!')); await pending;
  const one = await store.readVerified(location), two = await store.readVerified(location);
  await assert.rejects(store.readVerified(location), /s3-spool-capacity/);
  await one.dispose(); await two.dispose(); assert.deepEqual(await incoming(), []);
});

test('credential files are private, rotate without restart, and expired credentials fail safely', async t => {
  const { directory, config, state, store, put } = await fixture(t);
  const filename = path.join(directory, 'credentials.json'); await fs.writeFile(filename, JSON.stringify(credentials), { mode: 0o600 });
  const provider = fileCredentialProvider(filename);
  assert.deepEqual(await provider(), credentials);
  const rotated = { accessKeyId: 'ROTATEDKEY', secretAccessKey: 'rotated-test-secret', sessionToken: 'new-session' };
  const staged = `${filename}.new`; await fs.writeFile(staged, JSON.stringify(rotated), { mode: 0o600 }); await fs.rename(staged, filename);
  assert.deepEqual(await provider(), rotated);
  const other = await createS3Store({ ...config, spoolDirectory: path.join(directory, 'rotation-spool'), credentialProvider: provider });
  t.after(() => other.close()); state.keys.set(rotated.accessKeyId, rotated);
  await put(); const download = await other.readVerified(location); await download.dispose();
  await fs.writeFile(filename, JSON.stringify({ ...rotated, expiration: new Date(0).toISOString() }));
  await assert.rejects(other.readVerified(location), /s3-credentials-expired/);
  await fs.chmod(filename, 0o644); await assert.rejects(provider(), /s3-credentials-unavailable/);
  await fs.chmod(filename, 0o600); const link = path.join(directory, 'credentials-link'); await fs.symlink(filename, link); await assert.rejects(fileCredentialProvider(link)(), /s3-credentials-unavailable/);
  assert.equal(state.authFailures, 0); assert.equal(store.kind, 's3-compatible');
});

test('SIGKILL releases the OS spool lock and startup removes interrupted unpublished streams', async t => {
  const { directory, config, state } = await fixture(t);
  const crashConfig = { ...config, spoolDirectory: path.join(directory, 'crash-spool') };
  const script = path.join(directory, 'child.mjs');
  await fs.writeFile(script, `import {createS3Store} from ${JSON.stringify(new URL('./s3-store.mjs', import.meta.url).href)};
    import {PassThrough} from 'node:stream'; import fs from 'node:fs/promises';
    const config = JSON.parse(process.env.CRASH_CONFIG);
    const store = await createS3Store({...config, authorize:async()=>true, credentialProvider:async()=>(${JSON.stringify(credentials)})});
    const body = new PassThrough(); store.putVerified({...${JSON.stringify(location)}, body}).catch(()=>{}); body.write(Buffer.from('hello '));
    while (!(await fs.readdir(config.spoolDirectory)).some(n=>n.startsWith('s3-incoming-'))) await new Promise(r=>setTimeout(r,5));
    process.send('spooling'); setInterval(()=>{},1000);`);
  const child = fork(script, { env: { ...process.env, CRASH_CONFIG: JSON.stringify(crashConfig) }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  t.after(() => child.kill('SIGKILL'));
  const ready = await once(child, 'message'); assert.equal(ready[0], 'spooling');
  child.kill('SIGKILL'); await once(child, 'exit');
  assert.ok((await fs.readdir(crashConfig.spoolDirectory)).some(n => n.startsWith('s3-incoming-')));
  const restarted = await createS3Store(crashConfig); await restarted.close();
  assert.equal((await fs.readdir(crashConfig.spoolDirectory)).some(n => n.startsWith('s3-incoming-')), false);
  assert.equal(state.objects.size, 0); assert.equal(state.requests.length, 0);
});

test('unsafe endpoints and storage config are rejected without including credentials', async () => {
  for (const endpoint of ['http://user:secret@example.com', 'http://example.com', 'https://example.com/path', 'https://example.com?token=secret']) await assert.rejects(createS3Store({ endpoint }), /s3-invalid-endpoint/);
  await assert.rejects(createS3Store({ endpoint: 'https://example.com', bucket: '../bucket' }), /s3-invalid-config/);
});
