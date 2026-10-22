import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDebugService } from './service.mjs';
import { parseDebugLink, validateDebugSession } from '../../packages/foundation-debug/src/index.ts';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

const adminToken = 'test-only-admin-token-at-least-32-characters';
const host = { appId: 'com.foundation.internal', platform: 'android', runtimeId: 'android:sha256:test', sdkVersion: '1.0.0' };
const request = { mode: 'bundle', appId: host.appId, platform: host.platform, runtimeId: host.runtimeId, moduleId: 'demo_a', sdkVersionRange: '^1.0.0', entryRoute: 'DemoA', artifactManifestUrl: 'http://127.0.0.1:9100/demo_a/manifest.json', ttlMs: 10000 };
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'foundation-debug-'));
  let clock = 1000000;
  let service;
  let base;
  const databasePath = path.join(root, 'sessions.sqlite');
  const start = async () => {
    service = createDebugService({ adminToken, databasePath, publicOrigin: 'http://127.0.0.1:9300', allowHttp: true, allowedOrigins: ['http://127.0.0.1:9100'], hosts: [host], now: () => clock });
    await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${service.server.address().port}`;
  };
  await start();
  const http = (url, options) => fetch(base + url, options);
  const create = (data = request, token = adminToken) => http('/v1/sessions', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const local = url => { const parsed = new URL(url); return http(parsed.pathname + parsed.search); };
  return { create, http, local, databasePath, advance: value => { clock += value; }, restart: async () => { await service.close(); await start(); }, close: async () => { await service.close(); await rm(root, { recursive: true, force: true }); } };
}
test('authenticated creation produces scannable-session link and client-compatible metadata', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.create(request, 'wrong')).status, 401);
    const response = await f.create();
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(parseDebugLink(result.link, { enabled: true }), result.sessionUrl);
    assert.match(result.qrSvg, /^<svg/);
    const png = PNG.sync.read(Buffer.from(result.qrPngBase64, 'base64'));
    const scanned = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    assert.equal(scanned?.data, result.link, 'Actual QR pixels must decode into the same protocol link');
    const sessionResponse = await f.local(result.sessionUrl);
    assert.equal(sessionResponse.headers.get('cache-control'), 'no-store');
    assert.equal(sessionResponse.headers.get('referrer-policy'), 'no-referrer');
    const session = await sessionResponse.json();
    assert.equal(validateDebugSession(session, { ...host, enabled: true }, 1000000).moduleId, 'demo_a');
    const token = new URL(result.sessionUrl).searchParams.get('token');
    assert.equal((await f.local(result.sessionUrl.replace(token, 'x'.repeat(43)))).status, 404);
    assert.equal((await f.local(result.sessionUrl + '&token=' + token)).status, 404);
    const listing = await f.http('/v1/sessions', { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal((await listing.json()).sessions[0].state, 'active');
    assert.equal((await readFile(f.databasePath)).includes(Buffer.from(token)), false);
  } finally { await f.close(); }
});
test('session persists across restart, revocation persists, expiry denies access', async () => {
  const f = await fixture();
  try {
    const first = await (await f.create()).json();
    const second = await (await f.create()).json();
    await f.restart();
    assert.equal((await f.local(first.sessionUrl)).status, 200);
    const revokePath = `/v1/sessions/${first.session.sessionId}`;
    assert.equal((await f.http(revokePath, { method: 'DELETE' })).status, 401);
    assert.equal((await f.http(revokePath, { method: 'DELETE', headers: { authorization: `Bearer ${adminToken}` } })).status, 200);
    await f.restart();
    assert.equal((await f.local(first.sessionUrl)).status, 410);
    assert.equal((await f.local(second.sessionUrl)).status, 200);
    f.advance(10000);
    assert.equal((await f.local(second.sessionUrl)).status, 410);
  } finally { await f.close(); }
});
test('unregistered hosts, external origins, unsafe mode/TTL and oversized requests rejected', async () => {
  const f = await fixture();
  try {
    for (const change of [{ appId: 'other' }, { runtimeId: 'old' }, { platform: 'ios' }, { sdkVersionRange: '^2.0.0' }, { ttlMs: 86400000 }, { ttlMs: 0 }, { artifactManifestUrl: 'https://evil.example/manifest.json' }, { artifactManifestUrl: 'http://user:password@127.0.0.1:9100/a' }, { devServerUrl: 'http://127.0.0.1:9100/' }, { arbitrary: true }]) {
      assert.equal((await f.create({ ...request, ...change })).status, 400, JSON.stringify(change));
    }
    assert.equal((await f.create({ ...request, entryRoute: 'X'.repeat(20000) })).status, 413);
    const dev = { ...request, mode: 'dev-server', devServerUrl: 'http://127.0.0.1:9100/' };
    delete dev.artifactManifestUrl;
    assert.equal((await f.create(dev)).status, 201);
    assert.equal((await f.http('/v1/sessions')).status, 401);
  } finally { await f.close(); }
});
