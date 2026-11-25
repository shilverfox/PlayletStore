import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlayletMockServer } from './server.mjs';

test('PlayletStore mock server end-to-end API contract', async (t) => {
  const { server } = createPlayletMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  // 1. Public playlets & pagination
  const feedRes = await fetch(`${base}/api/v1/playlets?page=1&pageSize=10`);
  assert.equal(feedRes.status, 200);
  const feed = await feedRes.json();
  assert.equal(feed.items.length, 10);
  assert.equal(feed.banners.length, 3);
  assert.equal(feed.hasMore, true);

  // 2. Detail & 404
  const detailRes = await fetch(`${base}/api/v1/playlets/pl-1001`);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.episodes.length, 20);
  assert.equal((await fetch(`${base}/api/v1/playlets/pl-9999`)).status, 404);

  // 3. Login alice (VIP) and bob (standard)
  const aliceLogin = await (
    await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'playlet123' }),
    })
  ).json();
  assert.equal(aliceLogin.user.tier, 'vip');

  const bobLogin = await (
    await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'playlet123' }),
    })
  ).json();
  assert.equal(bobLogin.user.tier, 'standard');

  // 4. VIP Private posters & private PNG auth isolation
  const alicePostersRes = await fetch(`${base}/api/v1/me/vip-posters`, {
    headers: { Authorization: `Bearer ${aliceLogin.accessToken}` },
  });
  assert.equal(alicePostersRes.status, 200);
  const alicePngRes = await fetch(`${base}/assets/private/vip-poster-1.png`, {
    headers: { Authorization: `Bearer ${aliceLogin.accessToken}` },
  });
  assert.equal(alicePngRes.status, 200);
  assert.equal(alicePngRes.headers.get('content-type'), 'image/png');

  const bobPostersRes = await fetch(`${base}/api/v1/me/vip-posters`, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobPostersRes.status, 403);

  // 5. 401 access token expiry + silent refresh
  await fetch(`${base}/api/v1/test/expire-access-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice' }),
  });
  const expiredRes = await fetch(`${base}/api/v1/me/favorites`, {
    headers: { Authorization: `Bearer ${aliceLogin.accessToken}` },
  });
  assert.equal(expiredRes.status, 401);
  assert.equal((await expiredRes.json()).error.code, 'TOKEN_EXPIRED');

  const refreshRes = await fetch(`${base}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: aliceLogin.refreshToken }),
  });
  assert.equal(refreshRes.status, 200);
  const refreshed = await refreshRes.json();
  assert.notEqual(refreshed.accessToken, aliceLogin.accessToken);

  // 6. Remote campaign manifest & tampered mode
  const m1 = await (await fetch(`${base}/api/v1/releases/vip-campaign/manifest?platform=android`)).json();
  assert.equal(m1.moduleName, 'vip-campaign');
  await fetch(`${base}/api/v1/test/campaign-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'tampered_hash' }),
  });
  const m2 = await (await fetch(`${base}/api/v1/releases/vip-campaign/manifest?platform=android`)).json();
  assert.equal(m2.sha256, '0'.repeat(64));

  // 7. OTLP log report
  const otlpRes = await fetch(`${base}/v1/logs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ body: { stringValue: 'diag' } }] }] }] }),
  });
  assert.equal(otlpRes.status, 200);
  const otlpBody = await otlpRes.json();
  assert.equal(otlpBody.receivedCount, 1);
  assert.ok(otlpBody.reportId.startsWith('otlp_'));
});
