import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createArtifactManifest, canonicalJson } from '../../packages/module-contracts/artifact-manifest.mjs';
import { createReleaseService } from './service.mjs';
import { stableBucket } from './primitives.mjs';

const nodePrivate = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const hosts = Object.fromEntries(['android', 'ios', 'harmony'].map(platform => [platform, { platform, engineId: 'hermes-test', bundleFormat: 'metro-js', runtimeId: `${platform}:sha256:${'a'.repeat(64)}`, runtimeScope: 'build-inputs', basePackageFingerprint: 'b'.repeat(64), sdkVersion: '1.0.0', sdkCapabilities: ['network'], osApi: 34 }]));
async function fixture(directory, keys, { platform = 'android', module = 'a', version = '1.0.0', dependencies = {}, contents = 'export default 1;' } = {}) {
  const d = path.join(directory, `${platform}-${module}-${version}-${Math.random()}`); await fs.mkdir(d, { recursive: true }); await fs.writeFile(path.join(d, 'entry.js'), contents); await fs.mkdir(path.join(d, 'assets')); await fs.writeFile(path.join(d, 'assets', 'icon.png'), 'synthetic-image-not-runtime-proof');
  const { sdkVersion, osApi, ...h } = hosts[platform];
  const manifest = createArtifactManifest(d, { ...h, moduleId: module, moduleVersion: version, buildId: `test-${module}-${version}`, sdkVersionRange: '^1.0.0', routes: ['App'], entry: 'entry.js', dependencies });
  return { envelope: { manifest, signature: { algorithm: 'ecdsa-p256-sha256', keyId: 'artifact-test', value: sign('sha256', Buffer.from(canonicalJson(manifest)), keys.privateKey).toString('base64') } }, directory: d };
}
async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'foundation-release-test-'));
  const keys = nodePrivate(), releaseKeys = nodePrivate();
  const portProbe = http.createServer(); await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve)); const port = portProbe.address().port; await new Promise(resolve => portProbe.close(resolve));
  const config = { dataDirectory: path.join(directory, 'data'), bootstrapToken: 'test-bootstrap-'.padEnd(64, 'x'), publicOrigin: `http://127.0.0.1:${port}`, allowHttp: true, artifactKeys: { app: { 'artifact-test': keys.publicKey.export({ type: 'spki', format: 'pem' }) } }, signingPrivateKey: releaseKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }), signingKeyId: 'release-test' };
  let service, base, requestNumber = 0;
  async function start() { service = await createReleaseService(config); await new Promise(resolve => service.server.listen(port, '127.0.0.1', resolve)); base = config.publicOrigin; }
  await start();
  t.after(async () => { if (service) await service.close(); await fs.rm(directory, { recursive: true, force: true }); });
  async function req(route, { method = 'POST', value, token = config.bootstrapToken, key = `test-request-${++requestNumber}`, headers = {} } = {}) {
    const response = await fetch(base + route, { method, headers: { Authorization: `Bearer ${token}`, ...(method === 'GET' ? {} : { 'Content-Type': 'application/json', 'Idempotency-Key': key }), ...headers }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
    const result = await response.json(); return { status: response.status, value: result, headers: response.headers };
  }
  const scope = (env = 'staging') => `/v1/apps/app/environments/${env}`;
  assert.equal((await req('/v1/apps', { value: { appId: 'app', displayName: 'Synthetic test app' } })).status, 201);
  for (const moduleId of ['a', 'b']) assert.equal((await req(scope() + '/modules', { value: { moduleId, displayName: moduleId } })).status, 201);
  async function upload(f, env = 'staging', token = config.bootstrapToken) {
    const opened = await req(scope(env) + '/uploads', { token, value: f.envelope }); assert.equal(opened.status, 201, JSON.stringify(opened.value)); const uploadId = opened.value.uploadId;
    for (const file of f.envelope.manifest.files) {
      const response = await fetch(base + scope(env) + `/uploads/${uploadId}/file`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size), 'X-Artifact-Path': file.path }, body: await fs.readFile(path.join(f.directory, file.path)) }); assert.equal(response.status, 200, await response.text());
    }
    const done = await req(scope(env) + `/uploads/${uploadId}/complete`, { token, value: {} }); assert.equal(done.status, 201, JSON.stringify(done.value)); return f.envelope.manifest.artifactId;
  }
  async function gate(f, env = 'staging', kind = 'simulator', status = 'passed') {
    return req(scope(env) + `/artifacts/${f.envelope.manifest.artifactId}/gate`, { method: 'PUT', value: { status, kind, evidence: 'synthetic-http-test-only-no-device-claim', buildId: f.envelope.manifest.buildId } });
  }
  async function release(fixtures, env = 'staging', extra = {}) {
    const variants = {};
    for (const f of fixtures) { const m = f.envelope.manifest; variants[m.platform] ??= { runtimeId: hosts[m.platform].runtimeId, host: hosts[m.platform], artifacts: {} }; variants[m.platform].artifacts[m.moduleId] = m.artifactId; }
    return req(scope(env) + '/releases', { value: { schemaVersion: 1, variants, buildSource: 'test-runner-fixtures', ...extra } });
  }
  async function credential(role, env = 'staging', permissions) { return req(scope(env) + '/credentials', { value: { label: 'test-service', role, ttlMs: 3600000, ...(permissions ? { permissions } : {}) } }); }
  return { directory, keys, releaseKeys, config, get base() { return base; }, req, scope, upload, gate, release, credential, async stop() { await service.close(); service = null; }, async start() { await start(); }, async restart() { await service.close(); await start(); } };
}

test('stream uploads remain unpublished until whole verified inventory completes, reject forgery/path/range/short/digest, persist restart', async t => {
  const s = await setup(t), f = await fixture(s.directory, s.keys);
  const forged = structuredClone(f.envelope); forged.signature.value = Buffer.from('invalid').toString('base64');
  assert.equal((await s.req(s.scope() + '/uploads', { value: forged })).status, 400);
  const opened = await s.req(s.scope() + '/uploads', { value: f.envelope }), u = opened.value.uploadId;
  assert.equal((await s.req(s.scope() + `/uploads/${u}/complete`, { value: {} })).value.error, 'upload-incomplete');
  assert.equal((await s.release([f])).value.error, 'artifact-not-in-environment');
  async function put(relative, bytes, headers = {}) {
    const r = await fetch(s.base + s.scope() + `/uploads/${u}/file`, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length), 'X-Artifact-Path': relative, ...headers }, body: bytes }); return { status: r.status, value: await r.json() };
  }
  assert.equal((await put('../entry.js', Buffer.from('x'))).status, 400);
  assert.equal((await put('entry.js', Buffer.from('x'))).value.error, 'exact-file-length-required');
  const entry = f.envelope.manifest.files.find(file => file.path === 'entry.js');
  assert.equal((await put('entry.js', Buffer.alloc(entry.size), { 'Content-Range': `bytes 0-${entry.size - 1}/${entry.size}` })).status, 416);
  assert.equal((await put('entry.js', Buffer.alloc(entry.size))).value.error, 'file-digest-mismatch');
  for (const file of f.envelope.manifest.files) assert.equal((await put(file.path, await fs.readFile(path.join(f.directory, file.path)))).status, 200);
  await s.restart();
  assert.equal((await s.req(s.scope() + `/uploads/${u}/complete`, { value: {} })).status, 201);
  assert.equal((await s.req(s.scope() + '/uploads', { value: f.envelope })).value.error, 'version-immutable');
  assert.equal((await s.req(s.scope() + '/artifacts', { method: 'GET' })).value.artifacts.length, 1);
  assert.equal((await s.req(s.scope('production') + '/artifacts', { method: 'GET' })).value.artifacts.length, 0);
});

test('HTTP upload socket abort cleans partial file and remains retryable; second writer rejected', async t => {
  const s = await setup(t), f = await fixture(s.directory, s.keys, { contents: 'x'.repeat(16384) });
  const opened = await s.req(s.scope() + '/uploads', { value: f.envelope }), u = opened.value.uploadId;
  const url = new URL(s.base + s.scope() + `/uploads/${u}/file`), file = f.envelope.manifest.files.find(f => f.path === 'entry.js');
  const request = http.request(url, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, 'X-Artifact-Path': file.path } }); request.on('error', () => {}); request.write(Buffer.alloc(20));
  async function status() { return s.req(s.scope() + `/uploads/${u}`, { method: 'GET' }); }
  for (let i = 0; i < 100; i++) { if ((await status()).value.files.find(f => f.path === 'entry.js').status === 'writing') break; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.equal((await status()).value.files.find(f => f.path === 'entry.js').status, 'writing');
  const conflict = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, 'X-Artifact-Path': file.path }, body: await fs.readFile(path.join(f.directory, file.path)) }); assert.equal(conflict.status, 409); await conflict.arrayBuffer();
  request.destroy();
  for (let i = 0; i < 100; i++) { if ((await status()).value.files.find(f => f.path === 'entry.js').status === 'pending') break; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.equal((await status()).value.files.find(f => f.path === 'entry.js').status, 'pending');
  const staged = path.join(s.directory, 'data', 'staging', u); assert.deepEqual(await fs.readdir(staged), []);
  for (const file of f.envelope.manifest.files) {
    const r = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, 'X-Artifact-Path': file.path }, body: await fs.readFile(path.join(f.directory, file.path)) }); assert.equal(r.status, 200); await r.arrayBuffer();
  }
  assert.equal((await s.req(s.scope() + `/uploads/${u}/complete`, { value: {} })).status, 201);
});

test('immutable release validates exact module dependencies, cycle and host compatibility; production gates separately enforced on all three platforms', async t => {
  const s = await setup(t), fixtures = [];
  for (const platform of ['android', 'ios', 'harmony']) {
    const a = await fixture(s.directory, s.keys, { platform, dependencies: { b: '1.0.0' } }), b = await fixture(s.directory, s.keys, { platform, module: 'b' });
    await s.upload(a); await s.upload(b); fixtures.push(a, b);
  }
  assert.equal((await s.release([fixtures[0]])).value.error, 'incompatible-release');
  const created = await s.release(fixtures); assert.equal(created.status, 201); const r = created.value;
  assert.equal(verify('sha256', Buffer.from(canonicalJson({ schemaVersion: 1, appId: 'app', environment: 'staging', releaseId: r.releaseId, spec: r.spec })), s.releaseKeys.publicKey, Buffer.from(r.signature.value, 'base64')), true);
  assert.equal((await s.req(s.scope() + `/releases/${r.releaseId}/publish`, { value: {} })).value.error, 'platform-gate-missing');
  for (const f of fixtures) assert.equal((await s.gate(f)).status, 200);
  assert.equal((await s.req(s.scope() + `/releases/${r.releaseId}/publish`, { value: {} })).status, 200);
  for (const f of fixtures) {
    assert.equal((await s.req(s.scope('production') + `/artifacts/${f.envelope.manifest.artifactId}/import`, { value: { sourceEnvironment: 'staging' } })).status, 200);
    assert.equal((await s.gate(f, 'production')).status, 200);
  }
  const prod = await s.release(fixtures, 'production'); assert.equal(prod.status, 201);
  assert.equal((await s.req(s.scope('production') + `/releases/${prod.value.releaseId}/publish`, { value: {} })).value.error, 'platform-gate-missing');
  for (const f of fixtures) await s.gate(f, 'production', 'device');
  assert.equal((await s.req(s.scope('production') + `/releases/${prod.value.releaseId}/publish`, { value: {} })).status, 200);
  const cycleA = await fixture(s.directory, s.keys, { version: '2.0.0', dependencies: { b: '2.0.0' } }), cycleB = await fixture(s.directory, s.keys, { module: 'b', version: '2.0.0', dependencies: { a: '2.0.0' } }); await s.upload(cycleA); await s.upload(cycleB);
  assert.equal((await s.release([cycleA, cycleB])).value.error, 'dependency-cycle');
  const badHost = structuredClone(r.spec); badHost.variants.android.host.sdkVersion = '2.0.0'; assert.equal((await s.req(s.scope() + '/releases', { value: badHost })).value.error, 'incompatible-release');
});

test('channel concurrent CAS has one winner; idempotency retries persist; gray buckets stable, stop and historical rollback advance generations', async t => {
  const s = await setup(t), a1 = await fixture(s.directory, s.keys), a2 = await fixture(s.directory, s.keys, { version: '2.0.0' }); await s.upload(a1); await s.upload(a2); await s.gate(a1); await s.gate(a2);
  const r1 = (await s.release([a1])).value.releaseId, r2 = (await s.release([a2])).value.releaseId;
  for (const r of [r1, r2]) assert.equal((await s.req(s.scope() + `/releases/${r}/publish`, { value: {} })).status, 200);
  const channel = s.scope() + '/channels/beta';
  const races = await Promise.all([r1, r2].map(releaseId => s.req(channel + '/promote', { value: { expectedGeneration: 0, releaseId, rolloutBps: 10000 } })));
  assert.deepEqual(races.map(r => r.status).sort(), [200, 409]);
  const baseline = races.find(r => r.status === 200).value.current, target = baseline === r1 ? r2 : r1;
  const idemValue = { expectedGeneration: 1, releaseId: target, rolloutBps: 5000 };
  assert.equal((await s.req(channel + '/promote', { value: idemValue, key: 'same-promote-key' })).status, 200);
  const replay = await s.req(channel + '/promote', { value: idemValue, key: 'same-promote-key' }); assert.equal(replay.status, 200); assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
  assert.equal((await s.req(channel + '/promote', { value: { ...idemValue, rolloutBps: 9000 }, key: 'same-promote-key' })).value.error, 'idempotency-conflict');
  const client = (await s.credential('client')).value.token;
  const sample = Array.from({ length: 200 }, (_, n) => `anonymous-${n}`), buckets = sample.map(installationId => stableBucket({ appId: 'app', environment: 'staging', channel: 'beta', releaseId: target, installationId })); assert.ok(buckets.some(b => b < 5000)); assert.ok(buckets.some(b => b >= 5000));
  const chosen = [];
  for (const installationId of sample.slice(0, 12)) {
    const result = await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'beta', installationId, host: hosts.android, minimumGeneration: 2 } }); assert.equal(result.status, 200); const d = result.value;
    assert.equal(verify('sha256', Buffer.from(canonicalJson(d.payload)), s.releaseKeys.publicKey, Buffer.from(d.signature.value, 'base64')), true);
    assert.equal(d.payload.releaseId, stableBucket({ appId: 'app', environment: 'staging', channel: 'beta', releaseId: target, installationId }) < 5000 ? target : baseline); chosen.push(d.payload.releaseId);
  }
  await s.restart();
  assert.equal((await s.req(channel + '/promote', { value: idemValue, key: 'same-promote-key' })).value.generation, 2);
  const stopped = await s.req(channel + '/stop', { value: { expectedGeneration: 2 } }); assert.equal(stopped.value.generation, 3);
  const stoppedResolve = await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'beta', installationId: 'anonymous-5', host: hosts.android, minimumGeneration: 3 } }); assert.equal(stoppedResolve.value.payload.releaseId, baseline);
  assert.equal((await s.req(channel + '/rollback', { value: { expectedGeneration: 2, releaseId: baseline } })).value.error, 'generation-conflict');
  assert.equal((await s.req(channel + '/rollback', { value: { expectedGeneration: 3, releaseId: baseline } })).value.generation, 4);
  assert.equal((await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'beta', installationId: 'anonymous-5', host: { ...hosts.android, runtimeId: `${'android'}:sha256:${'c'.repeat(64)}` }, minimumGeneration: 4 } })).value.error, 'host-incompatible');
  assert.equal((await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'beta', installationId: 'anonymous-5', host: hosts.android, minimumGeneration: 5 } })).value.error, 'stale-generation');
  const history = await s.req(channel + '/history', { method: 'GET' }); assert.deepEqual(history.value.history.map(h => h.generation), [4, 3, 2, 1]);
});

test('RBAC environment isolation, uploader minimal permissions, scoped short artifact grants, revoked credentials, hash-only storage and audited denial', async t => {
  const s = await setup(t), reader = (await s.credential('reader')).value, uploader = (await s.credential('publisher', 'staging', ['upload'])).value, prodPublisher = (await s.credential('publisher', 'production')).value;
  assert.equal((await s.req(s.scope() + '/modules', { token: reader.token, value: { moduleId: 'evil', displayName: 'evil' } })).status, 403);
  assert.equal((await s.req(s.scope('production') + '/artifacts', { token: reader.token, method: 'GET' })).status, 403);
  assert.equal((await s.req(s.scope() + '/credentials', { token: uploader.token, value: { label: 'escalate', role: 'admin', ttlMs: 10000 } })).status, 403);
  const f = await fixture(s.directory, s.keys); await s.upload(f, 'staging', uploader.token);
  assert.equal((await s.req(s.scope('production') + `/artifacts/${f.envelope.manifest.artifactId}/import`, { token: prodPublisher.token, value: { sourceEnvironment: 'staging' } })).status, 403);
  assert.equal((await s.release([f])).status, 201); await s.gate(f);
  const r = (await s.release([f])).value.releaseId; await s.req(s.scope() + `/releases/${r}/publish`, { value: {} }); await s.req(s.scope() + '/channels/stable/promote', { value: { expectedGeneration: 0, releaseId: r, rolloutBps: 10000 } });
  const client = (await s.credential('client')).value;
  const d = await s.req(s.scope() + '/resolve', { token: client.token, value: { channel: 'stable', installationId: 'anonymous-install', host: hosts.android, minimumGeneration: 1 } }); assert.equal(d.status, 200);
  const grant = d.value.payload.artifacts[0].headers.Authorization;
  const fileURL = d.value.payload.artifacts[0].baseUrl + '?path=entry.js';
  const file = await fetch(fileURL, { headers: { Authorization: grant } }); assert.equal(file.status, 200); assert.equal(await file.text(), 'export default 1;');
  assert.equal((await fetch(fileURL, { headers: { Authorization: `Bearer ${reader.token}` } })).status, 403);
  assert.equal((await fetch(fileURL, { headers: { Authorization: grant, Range: 'bytes=0-1' } })).status, 416);
  assert.equal((await fetch(fileURL.replace('path=entry.js', 'path=../release.sqlite'), { headers: { Authorization: grant } })).status, 404);
  const db = new DatabaseSync(path.join(s.directory, 'data', 'release.sqlite'));
  const stored = JSON.stringify(db.prepare('SELECT * FROM credentials').all()) + JSON.stringify(db.prepare('SELECT * FROM grants').all()) + JSON.stringify(db.prepare('SELECT * FROM audit').all()) + JSON.stringify(db.prepare('SELECT * FROM idempotency').all()); db.close();
  for (const token of [reader.token, uploader.token, client.token, grant.slice(7), s.config.bootstrapToken]) assert.equal(stored.includes(token), false);
  const audit = await s.req(s.scope() + '/audit', { token: reader.token, value: { afterSequence: 0, limit: 500 } }); assert.equal(audit.status, 200); assert.ok(audit.value.events.some(e => e.action === 'access.denied'));
  assert.equal((await s.req(s.scope() + `/credentials/${client.credentialId}`, { method: 'DELETE', value: {} })).status, 200);
  assert.equal((await fetch(fileURL, { headers: { Authorization: grant } })).status, 403);
  assert.equal((await s.req(s.scope() + '/resolve', { token: client.token, value: {} })).status, 401);
});

test('health receipts are deduplicated and require actual historical bucket decision; they never authorize promotion', async t => {
  const s = await setup(t), f = await fixture(s.directory, s.keys); await s.upload(f); await s.gate(f); const r = (await s.release([f])).value.releaseId;
  await s.req(s.scope() + `/releases/${r}/publish`, { value: {} }); await s.req(s.scope() + '/channels/stable/promote', { value: { expectedGeneration: 0, releaseId: r, rolloutBps: 10000 } });
  const client = (await s.credential('client')).value.token;
  const input = { channel: 'stable', releaseId: r, platform: 'android', generation: 1, installationId: 'anonymous-install', launchId: 'launch-one', outcome: 'healthy' };
  assert.equal((await s.req(s.scope() + '/health', { token: client, value: input })).value.duplicate, false);
  assert.equal((await s.req(s.scope() + '/health', { token: client, value: input })).value.duplicate, true);
  assert.equal((await s.req(s.scope() + '/health', { token: client, value: { ...input, outcome: 'failed' } })).value.error, 'health-idempotency-conflict');
  assert.equal((await s.req(s.scope() + '/health', { token: client, value: { ...input, launchId: 'launch-two', generation: 99 } })).value.error, 'health-decision-mismatch');
  assert.equal((await s.req(s.scope() + '/channels/stable/promote', { token: client, value: { expectedGeneration: 1, releaseId: r, rolloutBps: 10000 } })).status, 403);
  const statistics = await s.req(s.scope() + '/channels/stable/health', { method: 'GET' }); assert.equal(statistics.value.health[0].launches, 1); assert.equal(statistics.value.health[0].installations, 1);
});

test('source maps associate buildId, stream digest verification and immutable private reader-only retrieval', async t => {
  const s = await setup(t), f = await fixture(s.directory, s.keys); await s.upload(f);
  const bytes = Buffer.from('{"version":3,"sources":["App.tsx"],"mappings":"AAAA"}');
  const hash = await import('node:crypto').then(c => c.createHash('sha256').update(bytes).digest('hex'));
  const route = s.scope() + `/artifacts/${f.envelope.manifest.artifactId}/source-maps`, input = { path: 'entry.js.map', size: bytes.length, sha256: hash, buildId: f.envelope.manifest.buildId };
  assert.equal((await s.req(route, { value: { ...input, buildId: 'incorrect-build' } })).status, 400);
  const registered = await s.req(route, { value: input }); assert.equal(registered.status, 201);
  const fileURL = s.base + s.scope() + `/source-maps/${registered.value.sourceMapId}`;
  assert.equal((await fetch(fileURL, { headers: { Authorization: `Bearer ${s.config.bootstrapToken}` } })).status, 404);
  async function put(body) { const response = await fetch(fileURL, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': body.length }, body }); await response.arrayBuffer(); return response.status; }
  assert.equal(await put(Buffer.alloc(bytes.length)), 400); assert.equal(await put(bytes), 201); assert.equal(await put(bytes), 409);
  const reader = (await s.credential('reader')).value.token, client = (await s.credential('client')).value.token;
  const r = await fetch(fileURL, { headers: { Authorization: `Bearer ${reader}` } }); assert.equal(r.status, 200); assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes);
  assert.equal((await fetch(fileURL, { headers: { Authorization: `Bearer ${client}` } })).status, 403);
  assert.equal((await s.req(route, { method: 'GET', token: reader })).value.sourceMaps.length, 1);
});

test('SIGKILL during streaming releases the OS process lock and drops uncommitted temp bytes across real process restart', async t => {
  const s = await setup(t), f = await fixture(s.directory, s.keys, { contents: 'x'.repeat(32768) });
  const opened = await s.req(s.scope() + '/uploads', { value: f.envelope }), uploadId = opened.value.uploadId; await s.stop();
  const configPath = path.join(s.directory, 'release.json');
  for (const [name, bytes] of [['bootstrap.txt', s.config.bootstrapToken], ['signing.pem', s.config.signingPrivateKey], ['artifact.pem', s.config.artifactKeys.app['artifact-test']]]) await fs.writeFile(path.join(s.directory, name), bytes, { mode: 0o600 });
  await fs.writeFile(configPath, JSON.stringify({ ...s.config, port: new URL(s.base).port, bindHost: '127.0.0.1', bootstrapTokenFile: './bootstrap.txt', signingPrivateKeyFile: './signing.pem', artifactKeyFiles: { app: { 'artifact-test': './artifact.pem' } } }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], { env: { ...process.env, RELEASE_CONFIG_FILE: configPath }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  let output = '';
  await new Promise((resolve, reject) => { child.stdout.on('data', chunk => { output += chunk; if (output.includes('listening')) resolve(); }); child.stderr.on('data', chunk => { output += chunk; }); child.on('exit', code => reject(Error(`Child exited ${code}: ${output}`))); });
  const file = f.envelope.manifest.files.find(file => file.path === 'entry.js');
  const request = http.request(s.base + s.scope() + `/uploads/${uploadId}/file`, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, 'X-Artifact-Path': file.path } }); request.on('error', () => {}); request.write(Buffer.alloc(128));
  for (let i = 0; i < 100; i++) { const state = await s.req(s.scope() + `/uploads/${uploadId}`, { method: 'GET' }); if (state.value.files.some(f => f.status === 'writing')) break; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.equal((await s.req(s.scope() + `/uploads/${uploadId}`, { method: 'GET' })).value.files.find(f => f.path === 'entry.js').status, 'writing');
  for (let i = 0; i < 100; i++) { if ((await fs.readdir(path.join(s.directory, 'data', 'staging', uploadId)).catch(() => [])).some(name => name.includes('.incoming-'))) break; await new Promise(resolve => setTimeout(resolve, 5)); }
  const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGKILL'); await exited; request.destroy();
  const interrupted = await fs.readdir(path.join(s.directory, 'data', 'staging', uploadId)); assert.ok(interrupted.some(name => name.includes('.incoming-')));
  await s.start();
  assert.deepEqual(await fs.readdir(path.join(s.directory, 'data', 'staging', uploadId)), []);
  const state = await s.req(s.scope() + `/uploads/${uploadId}`, { method: 'GET' }); assert.equal(state.value.files.find(f => f.path === 'entry.js').status, 'pending');
  assert.equal((await s.req(s.scope() + `/uploads/${uploadId}/complete`, { value: {} })).value.error, 'upload-incomplete');
  for (const file of f.envelope.manifest.files) {
    const r = await fetch(s.base + s.scope() + `/uploads/${uploadId}/file`, { method: 'PUT', headers: { Authorization: `Bearer ${s.config.bootstrapToken}`, 'Content-Type': 'application/octet-stream', 'Content-Length': file.size, 'X-Artifact-Path': file.path }, body: await fs.readFile(path.join(f.directory, file.path)) }); assert.equal(r.status, 200); await r.arrayBuffer();
  }
  assert.equal((await s.req(s.scope() + `/uploads/${uploadId}/complete`, { value: {} })).status, 201);
});

test('OS-backed data-directory election rejects a live second process/service and upload cancellation cannot publish', async t => {
  const s = await setup(t); await assert.rejects(createReleaseService(s.config), /already in use/);
  const f = await fixture(s.directory, s.keys), opened = await s.req(s.scope() + '/uploads', { value: f.envelope }), uploadId = opened.value.uploadId;
  assert.equal((await s.req(s.scope() + `/uploads/${uploadId}`, { method: 'DELETE', value: {}, key: 'cancel-upload-key' })).value.status, 'cancelled');
  assert.equal((await s.req(s.scope() + `/uploads/${uploadId}`, { method: 'DELETE', value: {}, key: 'cancel-upload-key' })).headers.get('Idempotency-Replayed'), 'true');
  assert.equal((await s.req(s.scope() + `/uploads/${uploadId}/complete`, { value: {} })).value.error, 'upload-not-pending');
  await s.restart(); assert.equal((await s.req(s.scope() + `/uploads/${uploadId}`, { method: 'GET' })).value.status, 'cancelled');
});

test('revoked platform gate affects that platform independently; short download grant expiry and bytes tampering fail closed', async t => {
  const s = await setup(t), android = await fixture(s.directory, s.keys), ios = await fixture(s.directory, s.keys, { platform: 'ios' }); await s.upload(android); await s.upload(ios); await s.gate(android); await s.gate(ios);
  const releaseId = (await s.release([android, ios])).value.releaseId; await s.req(s.scope() + `/releases/${releaseId}/publish`, { value: {} }); await s.req(s.scope() + '/channels/stable/promote', { value: { expectedGeneration: 0, releaseId, rolloutBps: 10000 } });
  await s.gate(ios, 'staging', 'simulator', 'failed'); const client = (await s.credential('client')).value.token;
  const androidDecision = await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'stable', installationId: 'anonymous-id', host: hosts.android, minimumGeneration: 1 } }); assert.equal(androidDecision.status, 200);
  assert.equal((await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'stable', installationId: 'anonymous-id', host: hosts.ios, minimumGeneration: 1 } })).value.error, 'platform-gate-missing');
  const authorization = androidDecision.value.payload.artifacts[0].headers.Authorization, fileURL = androidDecision.value.payload.artifacts[0].baseUrl + '?path=entry.js';
  const db = new DatabaseSync(path.join(s.directory, 'data', 'release.sqlite')); db.prepare('UPDATE grants SET expires=0').run(); db.close();
  assert.equal((await fetch(fileURL, { headers: { Authorization: authorization } })).status, 403);
  const next = await s.req(s.scope() + '/resolve', { token: client, value: { channel: 'stable', installationId: 'anonymous-id', host: hosts.android, minimumGeneration: 1 } });
  const entry = path.join(s.directory, 'data', 'blobs', 'app', android.envelope.manifest.artifactId.slice(7), 'entry.js'); await fs.writeFile(entry, 'tampered-content');
  assert.equal((await fetch(fileURL, { headers: next.value.payload.artifacts[0].headers })).status, 409);
});
