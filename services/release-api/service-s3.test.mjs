import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, createHash, createHmac, sign } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createArtifactManifest, canonicalJson } from '../../packages/module-contracts/artifact-manifest.mjs';
import { createReleaseService } from './service.mjs';
import { createS3Store } from './s3-store.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const creds = { accessKeyId: 'S3SERVICEFIXTURE', secretAccessKey: 'private-http-fixture-secret', sessionToken: 'short-lived-fixture-session' };
const host = { platform: 'android', engineId: 'hermes-http-test', bundleFormat: 'metro-js', runtimeId: `android:sha256:${'a'.repeat(64)}`, runtimeScope: 'build-inputs', basePackageFingerprint: 'b'.repeat(64), sdkVersion: '1.0.0', sdkCapabilities: ['network'], osApi: 34 };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) { for (let i = 0; i < 200; i++) { if (await check()) return; await pause(5); } throw Error('test fixture state timed out'); }
async function availablePort() { const server = http.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port; await new Promise(r => server.close(r)); return port; }

// Independent HTTP S3 protocol fixture; not a real MinIO/Garage/SeaweedFS server.
async function protocolMock() {
  const state = { objects: new Map(), requests: [], puts: 0, failPutAt: 0, holdGet: false, held: [], authFailures: 0 };
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const bytes of req) chunks.push(bytes); const body = Buffer.concat(chunks);
      const authorization = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
      let valid = false;
      if (authorization) {
        const [, access, day, region, signed, signature] = authorization, names = signed.split(';');
        const canonical = [req.method, req.url, '', names.map(name => `${name}:${String(req.headers[name]).trim().replace(/\s+/g, ' ')}\n`).join(''), signed, sha(body)].join('\n');
        let key = Buffer.from(`AWS4${creds.secretAccessKey}`);
        for (const value of [day, region, 's3', 'aws4_request']) key = createHmac('sha256', key).update(value).digest();
        const computed = createHmac('sha256', key).update(`AWS4-HMAC-SHA256\n${req.headers['x-amz-date']}\n${day}/${region}/s3/aws4_request\n${sha(canonical)}`).digest('hex');
        valid = access === creds.accessKeyId && region === 'us-east-1' && day === req.headers['x-amz-date']?.slice(0, 8) && req.headers['x-amz-security-token'] === creds.sessionToken && req.headers['x-amz-content-sha256'] === sha(body) && computed === signature && names.includes('host') && names.includes('x-amz-content-sha256') && names.join(';') === [...names].sort().join(';');
        if (req.method === 'PUT') valid &&= names.includes('if-none-match') && req.headers['if-none-match'] === '*' && req.headers['x-amz-checksum-sha256'] === Buffer.from(sha(body), 'hex').toString('base64');
      }
      if (!valid) { state.authFailures++; res.writeHead(403); res.end('private auth diagnostics'); return; }
      state.requests.push({ method: req.method, key: req.url });
      if (req.method === 'PUT') {
        state.puts++;
        if (state.puts === state.failPutAt) { res.writeHead(500); res.end('private fixture storage failure'); return; }
        if (state.objects.has(req.url)) { res.writeHead(412); res.end(); return; }
        state.objects.set(req.url, body); res.writeHead(200); res.end(); return;
      }
      const bytes = state.objects.get(req.url);
      if (!bytes) { res.writeHead(404); res.end(); return; }
      if (state.holdGet) { state.held.push({ res, bytes }); return; }
      res.writeHead(200, { 'content-length': bytes.length }); res.end(bytes);
    } catch { req.socket.destroy(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { state, endpoint: `http://127.0.0.1:${server.address().port}`, async close() { for (const held of state.held) held.res.destroy(); server.closeAllConnections(); await new Promise(r => server.close(r)); } };
}

async function setup(t, { cli = false, injected = false } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'release-s3-http-')), mock = await protocolMock(), port = await availablePort();
  const moduleKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), signingKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const credentialFile = path.join(directory, 's3-key.json'); await fs.writeFile(credentialFile, JSON.stringify(creds), { mode: 0o600 });
  let clock = Date.now(), service, child, sequence = 0;
  const config = { dataDirectory: path.join(directory, 'data'), publicOrigin: `http://127.0.0.1:${port}`, allowHttp: true, bootstrapToken: 's3-http-bootstrap-'.padEnd(64, 'x'), signingKeyId: 'release-test', signingPrivateKey: signingKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }), artifactKeys: { app: { 'module-test': moduleKeys.publicKey.export({ type: 'spki', format: 'pem' }) } }, blobStore: 's3', s3: { endpoint: mock.endpoint, bucket: 'private-artifacts', region: 'us-east-1', allowHttp: true, credentialFile, timeoutMs: 3000 }, now: () => clock };
  async function start() {
    if (cli) {
      for (const [name, value] of [['bootstrap', config.bootstrapToken], ['signing', config.signingPrivateKey], ['module-public', config.artifactKeys.app['module-test']]]) await fs.writeFile(path.join(directory, name), value, { mode: 0o600 });
      const { bootstrapToken, signingPrivateKey, artifactKeys, now, ...publicConfig } = config;
      await fs.writeFile(path.join(directory, 'release.json'), JSON.stringify({ ...publicConfig, port, bootstrapTokenFile: './bootstrap', signingPrivateKeyFile: './signing', artifactKeyFiles: { app: { 'module-test': './module-public' } }, s3: { ...config.s3, credentialFile: './s3-key.json' } }));
      child = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], { env: { ...process.env, RELEASE_CONFIG_FILE: path.join(directory, 'release.json'), RELEASE_DATA_DIR: config.dataDirectory, PORT: String(port), BIND_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '', stderr = ''; child.stdout.on('data', bytes => { stdout += bytes; }); child.stderr.on('data', bytes => { stderr += bytes; });
      await until(() => { if (child.exitCode !== null) throw Error(`CLI exited: ${stderr}`); return stdout.includes('Foundation release API listening'); });
      assert.equal(stdout.includes(creds.secretAccessKey), false); assert.equal(stderr.includes(creds.secretAccessKey), false);
    } else {
      if (injected) {
        const s3Store = await createS3Store({ ...config.s3, credentialProvider: async () => creds, spoolDirectory: path.join(directory, 'injected-spool'), authorize: async () => true });
        service = await createReleaseService({ ...config, s3: undefined, s3Store });
      } else service = await createReleaseService(config);
      await new Promise(resolve => service.server.listen(port, '127.0.0.1', resolve));
    }
  }
  async function stop() { if (child) { const stopped = once(child, 'exit'); child.kill('SIGTERM'); const [code] = await stopped; assert.equal(code, 0); child = undefined; } if (service) { await service.close(); service = undefined; } }
  t.after(async () => { for (const held of mock.state.held) held.res.destroy(); await stop(); await mock.close(); await fs.rm(directory, { recursive: true, force: true }); });
  await start();
  const scope = '/v1/apps/app/environments/staging';
  async function req(route, { method = 'POST', value, token = config.bootstrapToken } = {}) {
    const res = await fetch(config.publicOrigin + route, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': `s3-http-request-${++sequence}` }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
    return { status: res.status, value: await res.json() };
  }
  assert.equal((await req('/v1/apps', { value: { appId: 'app', displayName: 'S3 HTTP fixture app' } })).status, 201);
  assert.equal((await req(scope + '/modules', { value: { moduleId: 'a', displayName: 'a' } })).status, 201);
  async function artifact(version = '1.0.0') {
    const root = path.join(directory, `input-${version}`); await fs.mkdir(root); await fs.writeFile(path.join(root, 'entry.js'), `export default ${JSON.stringify(version)};`); await fs.writeFile(path.join(root, 'asset.png'), 'synthetic-http-fixture-image');
    const { sdkVersion, osApi, ...h } = host;
    const manifest = createArtifactManifest(root, { ...h, moduleId: 'a', moduleVersion: version, buildId: `s3-test-${version}`, sdkVersionRange: '^1.0.0', routes: ['App'], entry: 'entry.js', dependencies: {} });
    const envelope = { manifest, signature: { algorithm: 'ecdsa-p256-sha256', keyId: 'module-test', value: sign('sha256', Buffer.from(canonicalJson(manifest)), moduleKeys.privateKey).toString('base64') } };
    const opened = await req(scope + '/uploads', { value: envelope }); assert.equal(opened.status, 201, JSON.stringify(opened.value));
    for (const file of manifest.files) {
      const res = await fetch(config.publicOrigin + scope + `/uploads/${opened.value.uploadId}/file`, { method: 'PUT', headers: { Authorization: `Bearer ${config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size), 'X-Artifact-Path': file.path }, body: await fs.readFile(path.join(root, file.path)) }); assert.equal(res.status, 200, await res.text());
    }
    return { root, manifest, uploadId: opened.value.uploadId, complete: () => req(scope + `/uploads/${opened.value.uploadId}/complete`, { value: {} }) };
  }
  async function credential(role, permissions) { const r = await req(scope + '/credentials', { value: { label: 'http-test', role, ttlMs: 3600000, ...(permissions ? { permissions } : {}) } }); assert.equal(r.status, 201); return r.value; }
  async function publish(a) {
    assert.equal((await req(scope + `/artifacts/${a.manifest.artifactId}/gate`, { method: 'PUT', value: { status: 'passed', kind: 'simulator', evidence: 'synthetic-http-only-no-device', buildId: a.manifest.buildId } })).status, 200);
    const r = await req(scope + '/releases', { value: { schemaVersion: 1, buildSource: 'self-hosted-test', variants: { android: { runtimeId: host.runtimeId, host, artifacts: { a: a.manifest.artifactId } } } } }); assert.equal(r.status, 201, JSON.stringify(r.value));
    assert.equal((await req(scope + `/releases/${r.value.releaseId}/publish`, { value: {} })).status, 200);
    assert.equal((await req(scope + '/channels/stable/promote', { value: { expectedGeneration: 0, releaseId: r.value.releaseId, rolloutBps: 10000 } })).status, 200);
    return r.value.releaseId;
  }
  async function resolve(client) { const r = await req(scope + '/resolve', { token: client.token, value: { channel: 'stable', installationId: 'anonymous-s3-fixture', host, minimumGeneration: 1 } }); assert.equal(r.status, 200, JSON.stringify(r.value)); return r.value.payload.artifacts[0]; }
  return { directory, mock, config, scope, req, artifact, credential, publish, resolve, async restart() { await stop(); await start(); }, stop, start, clock(value) { clock = value; } };
}

test('release HTTP S3 upload→complete→publish→grant download and private source maps, restart payload purge', async t => {
  const s = await setup(t), a = await s.artifact();
  assert.equal(s.mock.state.objects.size, 0); assert.equal((await a.complete()).status, 201);
  assert.equal(s.mock.state.objects.size, a.manifest.files.length);
  await assert.rejects(fs.stat(path.join(s.directory, 'data', 'staging', a.uploadId)), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(s.directory, 'data', 'blobs', 'app', a.manifest.artifactId.slice(7))), { code: 'ENOENT' });
  await s.publish(a); const client = await s.credential('client'), reader = await s.credential('reader'), uploader = await s.credential('publisher', ['upload']);
  const grant = await s.resolve(client), url = grant.baseUrl + '?path=entry.js';
  const download = await fetch(url, { headers: grant.headers }); assert.equal(download.status, 200); assert.equal(await download.text(), await fs.readFile(path.join(a.root, 'entry.js'), 'utf8'));
  const beforeDenied = s.mock.state.requests.length;
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${reader.token}` } })).status, 403);
  assert.equal((await fetch(url, { headers: { ...grant.headers, Range: 'bytes=0-1' } })).status, 416);
  assert.equal(s.mock.state.requests.length, beforeDenied);
  const bytes = Buffer.from('{"version":3,"sources":["s3-fixture.ts"],"mappings":"AAAA"}');
  const registration = await s.req(s.scope + `/artifacts/${a.manifest.artifactId}/source-maps`, { token: uploader.token, value: { path: 'entry.js.map', size: bytes.length, sha256: sha(bytes), buildId: a.manifest.buildId } }); assert.equal(registration.status, 201);
  const mapId = registration.value.sourceMapId, mapURL = s.config.publicOrigin + s.scope + `/source-maps/${mapId}`;
  const uploaded = await fetch(mapURL, { method: 'PUT', headers: { Authorization: `Bearer ${uploader.token}`, 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) }, body: bytes }); assert.equal(uploaded.status, 201, await uploaded.text());
  const map = await fetch(mapURL, { headers: { Authorization: `Bearer ${reader.token}` } }); assert.equal(map.status, 200); assert.deepEqual(Buffer.from(await map.arrayBuffer()), bytes);
  assert.equal((await fetch(mapURL, { headers: grant.headers })).status, 401);
  assert.equal((await fetch(mapURL, { headers: { Authorization: `Bearer ${client.token}` } })).status, 403);
  await assert.rejects(fs.stat(path.join(s.directory, 'data', 'source-maps', mapId)), { code: 'ENOENT' });
  // Model a crash after DB commit but before cleanup; restart removes only
  // completed payloads and retains all immutable metadata and pending streams.
  const residual = path.join(s.directory, 'data', 'staging', a.uploadId); await fs.mkdir(residual); await fs.writeFile(path.join(residual, 'entry.js'), 'residual');
  const pending = await s.artifact('2.0.0');
  await fs.writeFile(path.join(s.directory, 'data', 'source-maps', mapId), bytes);
  await s.restart(); await assert.rejects(fs.stat(residual), { code: 'ENOENT' });
  assert.ok((await fs.stat(path.join(s.directory, 'data', 'staging', pending.uploadId, 'entry.js'))).isFile());
  assert.equal((await s.req(s.scope + '/artifacts', { method: 'GET' })).value.artifacts.length, 1);
  assert.equal((await fetch(url, { headers: grant.headers })).status, 200);
  const key = [...s.mock.state.objects.keys()].find(key => key.endsWith(sha('entry.js')));
  s.mock.state.objects.set(key, Buffer.alloc(a.manifest.files.find(f => f.path === 'entry.js').size, 120));
  const corrupt = await fetch(url, { headers: grant.headers }); assert.equal(corrupt.status, 409); assert.equal((await corrupt.json()).error, 's3-file-digest-mismatch');
  assert.equal(s.mock.state.authFailures, 0);
});

test('partial remote failure blocks registration, preserves retry across restart and concurrent completion has one winner', async t => {
  const s = await setup(t), a = await s.artifact(); s.mock.state.failPutAt = 2;
  const failed = await a.complete(); assert.equal(failed.status, 502); assert.equal(failed.value.error, 's3-upstream-failed'); assert.equal(s.mock.state.objects.size, 1);
  assert.equal((await s.req(s.scope + '/artifacts', { method: 'GET' })).value.artifacts.length, 0);
  assert.equal((await s.req(s.scope + `/uploads/${a.uploadId}`, { method: 'GET' })).value.status, 'pending');
  const spec = { schemaVersion: 1, buildSource: 'incomplete-fixture', variants: { android: { runtimeId: host.runtimeId, host, artifacts: { a: a.manifest.artifactId } } } };
  assert.equal((await s.req(s.scope + '/releases', { value: spec })).value.error, 'artifact-not-in-environment');
  const orphan = `${s.config.publicOrigin}/v1/blobs/app/${a.manifest.artifactId}?path=entry.js`;
  assert.equal((await fetch(orphan, { headers: { Authorization: `Bearer ${s.config.bootstrapToken}` } })).status, 403);
  assert.ok((await fs.stat(path.join(s.directory, 'data', 'staging', a.uploadId, 'entry.js'))).isFile());
  await s.restart(); s.mock.state.failPutAt = 0;
  const outcomes = await Promise.all([a.complete(), a.complete()]); assert.deepEqual(outcomes.map(r => r.status).sort(), [201, 409]);
  assert.equal(s.mock.state.objects.size, 2); assert.equal((await s.req(s.scope + '/artifacts', { method: 'GET' })).value.artifacts.length, 1);
  const release = await s.req(s.scope + '/releases', { value: spec }); assert.equal(release.status, 201);
  assert.equal((await s.req(s.scope + `/releases/${release.value.releaseId}/publish`, { value: {} })).value.error, 'platform-gate-missing');
  assert.equal(s.mock.state.authFailures, 0);
});

test('release grant revocation and expiry during remote retrieval block output, missing remote never falls back', async t => {
  const s = await setup(t), a = await s.artifact(); await a.complete(); await s.publish(a); const client = await s.credential('client'), grant = await s.resolve(client), url = grant.baseUrl + '?path=entry.js';
  s.mock.state.holdGet = true; const pending = fetch(url, { headers: grant.headers }); await until(() => s.mock.state.held.length === 1);
  assert.equal((await s.req(s.scope + `/credentials/${client.credentialId}`, { method: 'DELETE', value: {} })).status, 200);
  const held = s.mock.state.held.pop(); held.res.writeHead(200, { 'content-length': held.bytes.length }); held.res.end(held.bytes);
  const revoked = await pending; assert.equal(revoked.status, 403); await revoked.arrayBuffer();
  s.mock.state.holdGet = false; const next = await s.credential('client'), nextGrant = await s.resolve(next); s.clock(Date.now() + 300001);
  const requests = s.mock.state.requests.length; assert.equal((await fetch(url, { headers: nextGrant.headers })).status, 403); assert.equal(s.mock.state.requests.length, requests);
  s.clock(Date.now()); const live = await s.resolve(next), key = [...s.mock.state.objects.keys()].find(key => key.endsWith(sha('entry.js'))); s.mock.state.objects.delete(key);
  // A local stale copy cannot rescue an unavailable authoritative object.
  const local = path.join(s.directory, 'data', 'blobs', 'app', a.manifest.artifactId.slice(7)); await fs.mkdir(local, { recursive: true }); await fs.copyFile(path.join(a.root, 'entry.js'), path.join(local, 'entry.js'));
  const missing = await fetch(url, { headers: live.headers }); assert.equal(missing.status, 404); assert.equal((await missing.json()).error, 's3-object-missing');
  assert.equal((await fs.readdir(path.join(s.directory, 'data', 's3-spool'))).some(n => n.startsWith('s3-incoming-')), false);
});

test('CLI credential-file configuration starts a real release server and storage location/type drift fails closed', async t => {
  const s = await setup(t, { cli: true }), a = await s.artifact(); assert.equal((await a.complete()).status, 201); await s.publish(a);
  const grant = await s.resolve(await s.credential('client')); const downloaded = await fetch(grant.baseUrl + '?path=entry.js', { headers: grant.headers }); assert.equal(downloaded.status, 200); await downloaded.arrayBuffer();
  await s.restart(); assert.equal((await s.req('/health', { method: 'GET' })).value.storage, 'sqlite-s3-compatible');
  await s.stop();
  await assert.rejects(createReleaseService({ ...s.config, s3: undefined, blobStore: 'local' }), /Blob store migration required/);
  await assert.rejects(createReleaseService({ ...s.config, s3: { ...s.config.s3, bucket: 'different-bucket' } }), /S3 location migration required/);
  await assert.rejects(createReleaseService({ ...s.config, s3: { ...s.config.s3, endpoint: 'http://127.0.0.1:1' } }), /S3 location migration required/);
  const db = new DatabaseSync(path.join(s.directory, 'data', 'release.sqlite'));
  assert.equal(db.prepare("SELECT value FROM service_settings WHERE key='blob_store'").get().value, 's3');
  assert.match(db.prepare("SELECT value FROM service_settings WHERE key='blob_location'").get().value, /^[a-f0-9]{64}$/); db.close();
  await s.start(); assert.equal(s.mock.state.authFailures, 0);
});

test('injected real S3 adapter follows release HTTP authorization and completion gates', async t => {
  const s = await setup(t, { injected: true }), a = await s.artifact(); assert.equal((await a.complete()).status, 201); await s.publish(a);
  const grant = await s.resolve(await s.credential('client')), downloaded = await fetch(grant.baseUrl + '?path=entry.js', { headers: grant.headers }); assert.equal(downloaded.status, 200); await downloaded.arrayBuffer();
  assert.equal((await s.req('/health', { method: 'GET' })).value.storage, 'sqlite-s3-compatible');
});
