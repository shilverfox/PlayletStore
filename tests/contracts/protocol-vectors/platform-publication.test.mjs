import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createArtifactManifest, validateArtifactManifest, canonicalJson, sha256 } from '../../../packages/module-contracts/artifact-manifest.mjs';
import { createReleaseService } from '../../../services/release-api/service.mjs';
import { signedArtifact } from '../../../services/release-api/primitives.mjs';
import { assertPlatformArtifactPaths } from '../../../packages/module-contracts/platform-artifact-policy.mjs';

const fixtures = JSON.parse(await fs.readFile(new URL('./fixtures/artifacts.json', import.meta.url), 'utf8'));
const vectors = [
  { id: 'ascii', file: 'assets/icon.png', harmony: true },
  { id: 'unicode-inventory', file: '资源/icon.png', harmony: false },
  { id: 'leading-dot-segment', file: 'assets/.hidden', harmony: false },
  { id: 'length-512', file: `${'a'.repeat(200)}/${'b'.repeat(200)}/${'c'.repeat(110)}`, harmony: true },
  { id: 'length-513', file: `${'a'.repeat(200)}/${'b'.repeat(200)}/${'c'.repeat(111)}`, harmony: false },
  { id: 'depth-32', file: Array(32).fill('a').join('/'), harmony: true },
  { id: 'depth-33', file: Array(33).fill('a').join('/'), harmony: false },
];
const planDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'platform-native-path-'));
let nativePath;
try {
  await fs.copyFile(new URL('../../../apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleasePlan.ets', import.meta.url), path.join(planDirectory, 'Plan.ts'));
  nativePath = (await import(pathToFileURL(path.join(planDirectory, 'Plan.ts')).href)).releasePath;
} finally { await fs.rm(planDirectory, { recursive: true, force: true }); }
for (const vector of vectors) test(`publication-policy/native-plan-pure-parity/${vector.id}`, () => {
  const input = { platform: 'harmony', entry: 'entry.js', files: [{ path: vector.file }] };
  if (vector.harmony) {
    assert.doesNotThrow(() => nativePath(vector.file));
    assert.doesNotThrow(() => assertPlatformArtifactPaths(input));
  } else {
    assert.throws(() => nativePath(vector.file), /E_RELEASE_PATH/);
    assert.throws(() => assertPlatformArtifactPaths(input), /Unsupported Harmony artifact path/);
  }
});
function metadata(platform) {
  const { artifactId, files, schemaVersion, ...value } = structuredClone(fixtures.artifacts.find(f => f.host.platform === platform).artifact.manifest);
  return { ...value, moduleId: 'a', dependencies: {} };
}
// Generate a correctly hashed/signed legacy input without the NEW creator gate.
// The existing general identity validator must continue to accept it for reads.
function legacyEnvelope(platform, vector, keys) {
  const manifest = { ...metadata(platform), moduleVersion: vector.version ?? '1.0.0', schemaVersion: 1, files: [{ path: 'entry.js', size: 1, sha256: sha256('x') }, { path: vector.file, size: 1, sha256: sha256('y') }] };
  manifest.artifactId = `sha256:${sha256(canonicalJson(manifest))}`;
  validateArtifactManifest(manifest);
  return { manifest, signature: { algorithm: 'ecdsa-p256-sha256', keyId: 'test', value: crypto.sign('sha256', Buffer.from(canonicalJson(manifest)), keys.privateKey).toString('base64') } };
}
for (const platform of ['android', 'ios', 'harmony']) for (const vector of vectors) {
  test(`publication-creator/${platform}/${vector.id}/full-inventory`, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'platform-path-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.writeFile(path.join(root, 'entry.js'), 'x');
    await fs.mkdir(path.dirname(path.join(root, vector.file)), { recursive: true });
    await fs.writeFile(path.join(root, vector.file), 'y');
    const run = () => createArtifactManifest(root, metadata(platform));
    if (platform === 'harmony' && !vector.harmony) assert.throws(run, /Unsupported Harmony artifact path/);
    else assert.equal(run().files.length, 2);
  });
}

async function serviceFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'platform-publication-api-'));
  const keys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const config = { dataDirectory: path.join(root, 'data'), bootstrapToken: 'path-preflight-test-'.padEnd(64, 'x'), publicOrigin: 'http://127.0.0.1:1', allowHttp: true, signingKeyId: 'test', signingPrivateKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), artifactKeys: { app: { test: keys.publicKey.export({ type: 'spki', format: 'pem' }) } } };
  const service = await createReleaseService(config);
  await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${service.server.address().port}`;
  const db = new DatabaseSync(path.join(root, 'data', 'release.sqlite'));
  t.after(async () => { db.close(); await service.close(); await fs.rm(root, { recursive: true, force: true }); });
  let sequence = 0;
  async function request(route, value, method = 'POST') {
    const res = await fetch(base + route, { method, headers: { Authorization: `Bearer ${config.bootstrapToken}`, 'Content-Type': 'application/json', 'Idempotency-Key': `platform-test-${++sequence}` }, ...(method === 'GET' ? {} : {body: JSON.stringify(value)}) });
    return { status: res.status, value: await res.json() };
  }
  const scope = '/v1/apps/app/environments/staging';
  assert.equal((await request('/v1/apps', { appId: 'app', displayName: 'Path fixture' })).status, 201);
  assert.equal((await request(scope + '/modules', { moduleId: 'a', displayName: 'a' })).status, 201);
  return { db, request, scope, keys, config };
}

for (const vector of vectors.filter(v => !v.harmony)) {
  test(`publication-http/harmony/${vector.id}/legacy-activation-cannot-bypass`, async t => {
    const s = await serviceFixture(t);
    const envelope = legacyEnvelope('harmony', vector, s.keys);
    const spec = seed(s, envelope);
    const releaseId = `r-${sha256(canonicalJson(spec))}`;
    const signature = { algorithm: 'ecdsa-p256-sha256', keyId: 'test', value: crypto.sign('sha256', Buffer.from(canonicalJson({ schemaVersion: 1, appId: 'app', environment: 'staging', releaseId, spec })), s.keys.privateKey).toString('base64') };
    s.db.prepare('INSERT INTO releases VALUES(?,?,?,?,?,?,?)').run('app', 'staging', releaseId, canonicalJson(spec), JSON.stringify(signature), 'draft', Date.now());
    s.db.prepare('INSERT INTO gates VALUES(?,?,?,?)').run('app', envelope.manifest.artifactId, 'staging', JSON.stringify({ status: 'passed', kind: 'simulator', buildId: envelope.manifest.buildId }));
    assert.equal((await s.request(s.scope + `/artifacts/${envelope.manifest.artifactId}`, undefined, 'GET')).status, 200);
    assert.equal((await s.request(s.scope + `/releases/${releaseId}`, undefined, 'GET')).status, 200);
    const published = await s.request(s.scope + `/releases/${releaseId}/publish`, {});
    assert.equal(published.status, 400);
    assert.equal(published.value.error, 'platform-path-incompatible');
    assert.equal(s.db.prepare('SELECT status FROM releases WHERE id=?').get(releaseId).status, 'draft');
    // Model an already-published legacy record; active writes still must gate it.
    s.db.prepare("UPDATE releases SET status='published' WHERE id=?").run(releaseId);
    s.db.prepare('INSERT INTO history VALUES(?,?,?,?,?)').run('app', 'staging', 'stable', 0, JSON.stringify({ current: releaseId }));
    for (const [action, input] of [['promote', { expectedGeneration: 0, releaseId, rolloutBps: 10000 }], ['rollback', { expectedGeneration: 0, releaseId }]]) {
      const result = await s.request(s.scope + `/channels/stable/${action}`, input);
      assert.equal(result.status, 400);
      assert.equal(result.value.error, 'platform-path-incompatible');
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM channels').get().n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM history').get().n, 1);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action IN ('release.publish','channel/promote','channel/rollback')").get().n, 0);
  });
}

test('publication-http/partial-rollout-cannot-route-to-incompatible-legacy-baseline', async t => {
  const s = await serviceFixture(t);
  const baseline = legacyEnvelope('harmony', vectors.find(v => v.id === 'unicode-inventory'), s.keys);
  const target = legacyEnvelope('harmony', { ...vectors[0], version: '1.0.1' }, s.keys);
  const ids = [];
  for (const envelope of [baseline, target]) {
    const spec = seed(s, envelope);
    const releaseId = `r-${sha256(canonicalJson(spec))}`;
    ids.push(releaseId);
    const signature = { algorithm: 'ecdsa-p256-sha256', keyId: 'test', value: crypto.sign('sha256', Buffer.from(canonicalJson({ schemaVersion: 1, appId: 'app', environment: 'staging', releaseId, spec })), s.keys.privateKey).toString('base64') };
    s.db.prepare('INSERT INTO releases VALUES(?,?,?,?,?,?,?)').run('app', 'staging', releaseId, canonicalJson(spec), JSON.stringify(signature), 'published', Date.now());
    s.db.prepare('INSERT INTO gates VALUES(?,?,?,?)').run('app', envelope.manifest.artifactId, 'staging', JSON.stringify({ status: 'passed', kind: 'simulator', buildId: envelope.manifest.buildId }));
  }
  const state = JSON.stringify({ current: ids[0], previous: null, baseline: null, rolloutBps: 10000, stopped: false });
  s.db.prepare('INSERT INTO channels VALUES(?,?,?,?,?)').run('app', 'staging', 'stable', 1, state);
  const result = await s.request(s.scope + '/channels/stable/promote', { expectedGeneration: 1, releaseId: ids[1], rolloutBps: 5000 });
  assert.equal(result.status, 400);
  assert.equal(result.value.error, 'platform-path-incompatible');
  assert.equal(s.db.prepare('SELECT state FROM channels').get().state, state);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM history').get().n, 0);
  // Stopping a legacy rollout routes traffic to baseline too; it is not merely
  // a metadata write and must not revive an incompatible baseline.
  const legacyGray = JSON.stringify({ current: ids[1], previous: ids[0], baseline: ids[0], rolloutBps: 5000, stopped: false });
  s.db.prepare('UPDATE channels SET state=?').run(legacyGray);
  const stopped = await s.request(s.scope + '/channels/stable/stop', { expectedGeneration: 1 });
  assert.equal(stopped.status, 400);
  assert.equal(stopped.value.error, 'platform-path-incompatible');
  assert.equal(s.db.prepare('SELECT state FROM channels').get().state, legacyGray);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM history').get().n, 0);
});
function seed(s, envelope) {
  const m = envelope.manifest;
  s.db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?,?)').run('app', m.artifactId, 'a', m.moduleVersion, m.platform, JSON.stringify(envelope), Date.now());
  s.db.prepare('INSERT INTO artifact_environments VALUES(?,?,?)').run('app', m.artifactId, 'staging');
  const host = structuredClone(fixtures.artifacts.find(f => f.host.platform === m.platform).host);
  return { schemaVersion: 1, buildSource: 'legacy-path-fixture', variants: { [m.platform]: { host, runtimeId: host.runtimeId, artifacts: { a: m.artifactId } } } };
}

test('publication-http/legacy-published-channel-resolve-rejects-before-grant-and-signature', async t => {
  const s = await serviceFixture(t);
  const envelope = legacyEnvelope('harmony', vectors.find(v => v.id === 'unicode-inventory'), s.keys);
  const spec = seed(s, envelope);
  const releaseId = `r-${sha256(canonicalJson(spec))}`;
  const signature = { algorithm: 'ecdsa-p256-sha256', keyId: 'test', value: crypto.sign('sha256', Buffer.from(canonicalJson({ schemaVersion: 1, appId: 'app', environment: 'staging', releaseId, spec })), s.keys.privateKey).toString('base64') };
  s.db.prepare('INSERT INTO releases VALUES(?,?,?,?,?,?,?)').run('app', 'staging', releaseId, canonicalJson(spec), JSON.stringify(signature), 'published', Date.now());
  s.db.prepare('INSERT INTO gates VALUES(?,?,?,?)').run('app', envelope.manifest.artifactId, 'staging', JSON.stringify({ status: 'passed', kind: 'simulator', buildId: envelope.manifest.buildId }));
  const state = JSON.stringify({ current: releaseId, previous: null, baseline: null, rolloutBps: 10000, stopped: false });
  s.db.prepare('INSERT INTO channels VALUES(?,?,?,?,?)').run('app', 'staging', 'stable', 1, state);
  const grantsBefore = s.db.prepare('SELECT COUNT(*) AS n FROM grants').get().n;
  const channelBefore = s.db.prepare('SELECT generation,state FROM channels').get();
  assert.equal((await s.request(s.scope + `/artifacts/${envelope.manifest.artifactId}`, undefined, 'GET')).status, 200);
  let signatureCalls = 0;
  const realSign = crypto.sign;
  t.mock.method(crypto, 'sign', (...args) => { signatureCalls++; return realSign(...args); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const result = await s.request(s.scope + '/resolve', { channel: 'stable', installationId: 'legacy-client-installation', host: spec.variants.harmony.host, minimumGeneration: 1 });
  assert.equal(result.status, 400);
  assert.equal(result.value.error, 'platform-path-incompatible');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM grants').get().n, grantsBefore);
  assert.equal(signatureCalls, 0, 'resolve decision must not be signed');
  assert.deepEqual(s.db.prepare('SELECT generation,state FROM channels').get(), channelBefore);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='artifact.grant.issue'").get().n, 0);
});

for (const platform of ['android', 'ios', 'harmony']) for (const vector of vectors) {
  test(`publication-http/${platform}/${vector.id}/new-upload-and-legacy-draft`, async t => {
    const s = await serviceFixture(t);
    const envelope = legacyEnvelope(platform, vector, s.keys);
    // General reads and trust verification must remain compatible.
    assert.equal(signedArtifact(envelope, s.config.artifactKeys.app), envelope);
    let signatureCalls = 0;
    const realSign = crypto.sign;
    t.mock.method(crypto, 'sign', (...args) => { signatureCalls++; return realSign(...args); });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    const blocked = platform === 'harmony' && !vector.harmony;
    const uploaded = await s.request(s.scope + '/uploads', envelope);
    assert.equal(uploaded.status, blocked ? 400 : 201, JSON.stringify(uploaded));
    if (blocked) {
      assert.equal(uploaded.value.error, 'platform-path-incompatible');
      assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n, 0);
      assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM upload_files').get().n, 0);
    }
    // Direct DB seed models an artifact registered by a PREVIOUS service, not
    // successful new ingestion. Draft creation must independently gate it.
    const spec = seed(s, envelope);
    const created = await s.request(s.scope + '/releases', spec);
    assert.equal(created.status, blocked ? 400 : 201, JSON.stringify(created));
    if (blocked) {
      assert.equal(created.value.error, 'platform-path-incompatible');
      assert.equal(signatureCalls, 0, 'release signer must not run');
      assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM releases').get().n, 0);
      assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action IN ('upload.create','release.draft')").get().n, 0);
    } else assert.equal(signatureCalls, 1, 'success uses actual release signer');
  });
}
