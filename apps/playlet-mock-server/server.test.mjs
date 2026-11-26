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
  assert.equal(detail.episodes[0].videoPolicy, 'public');
  assert.equal(detail.episodes[0].videoUrl, '/assets/video/public/pl-1001/ep-1.mp4');
  assert.equal(detail.episodes[0].durationSec, 90);
  assert.equal(detail.episodes[5].videoPolicy, 'private');
  assert.equal(detail.episodes[5].videoUrl, '/assets/video/private/pl-1001/ep-6.mp4');
  assert.equal(detail.episodes[5].durationSec, 90);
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

  // 8. Public MP4 episode streaming (HEAD, full GET with ftyp magic bytes, Range 206, 404)
  const pubUrl = `${base}/assets/video/public/pl-1001/ep-1.mp4`;
  const pubHead = await fetch(pubUrl, { method: 'HEAD' });
  assert.equal(pubHead.status, 200);
  assert.equal(pubHead.headers.get('content-type'), 'video/mp4');
  assert.equal(pubHead.headers.get('accept-ranges'), 'bytes');
  const totalBytes = Number(pubHead.headers.get('content-length'));
  assert.ok(totalBytes >= 4096);
  assert.equal((await pubHead.arrayBuffer()).byteLength, 0);

  const pubFull = await fetch(pubUrl);
  assert.equal(pubFull.status, 200);
  assert.equal(pubFull.headers.get('content-type'), 'video/mp4');
  const fullBuf = Buffer.from(await pubFull.arrayBuffer());
  assert.equal(fullBuf.length, totalBytes);
  assert.equal(fullBuf.subarray(4, 8).toString('ascii'), 'ftyp');
  assert.equal(fullBuf.subarray(8, 12).toString('ascii'), 'isom');

  const pubRange = await fetch(pubUrl, { headers: { Range: 'bytes=0-1023' } });
  assert.equal(pubRange.status, 206);
  assert.equal(pubRange.headers.get('content-type'), 'video/mp4');
  assert.equal(pubRange.headers.get('accept-ranges'), 'bytes');
  assert.equal(pubRange.headers.get('content-range'), `bytes 0-1023/${totalBytes}`);
  assert.equal(pubRange.headers.get('content-length'), '1024');
  const rangeBuf = Buffer.from(await pubRange.arrayBuffer());
  assert.equal(rangeBuf.length, 1024);
  assert.deepEqual(rangeBuf, fullBuf.subarray(0, 1024));

  assert.equal((await fetch(`${base}/assets/video/public/pl-1001/ep-6.mp4`)).status, 404);
  assert.equal((await fetch(`${base}/assets/video/public/pl-9999/ep-1.mp4`)).status, 404);

  // 9. Private VIP MP4 episode streaming & auth isolation
  const privUrl = `${base}/assets/video/private/pl-1001/ep-6.mp4`;

  // Anonymous -> 401 UNAUTHORIZED
  const anonPriv = await fetch(privUrl);
  assert.equal(anonPriv.status, 401);
  assert.equal((await anonPriv.json()).error.code, 'UNAUTHORIZED');

  // Non-VIP user (bob) -> 403 VIP_REQUIRED
  const bobPriv = await fetch(privUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobPriv.status, 403);
  assert.equal((await bobPriv.json()).error.code, 'VIP_REQUIRED');

  // VIP user (alice) via Authorization: Bearer -> 206 Partial Content + Cache-Control: no-store
  const aliceBearerPriv = await fetch(privUrl, {
    headers: {
      Authorization: `Bearer ${refreshed.accessToken}`,
      Range: 'bytes=0-1023',
    },
  });
  assert.equal(aliceBearerPriv.status, 206);
  assert.equal(aliceBearerPriv.headers.get('content-type'), 'video/mp4');
  assert.equal(aliceBearerPriv.headers.get('accept-ranges'), 'bytes');
  assert.equal(aliceBearerPriv.headers.get('cache-control'), 'no-store');
  assert.match(aliceBearerPriv.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);
  const aliceBearerChunk = Buffer.from(await aliceBearerPriv.arrayBuffer());
  assert.equal(aliceBearerChunk.length, 1024);
  assert.equal(aliceBearerChunk.subarray(4, 8).toString('ascii'), 'ftyp');

  // VIP user (alice) via X-Foundation-Video-Token -> 206 Partial Content + Cache-Control: no-store
  const aliceHeaderPriv = await fetch(privUrl, {
    headers: {
      'X-Foundation-Video-Token': refreshed.accessToken,
      Range: 'bytes=1024-2047',
    },
  });
  assert.equal(aliceHeaderPriv.status, 206);
  assert.equal(aliceHeaderPriv.headers.get('cache-control'), 'no-store');
  assert.match(aliceHeaderPriv.headers.get('content-range') || '', /^bytes 1024-2047\/\d+$/);
  assert.equal((await aliceHeaderPriv.arrayBuffer()).byteLength, 1024);

  // Post-logout revoked token -> 401 UNAUTHORIZED
  const logoutRes = await fetch(`${base}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${refreshed.accessToken}` },
  });
  assert.equal(logoutRes.status, 200);
  const revokedPriv = await fetch(privUrl, {
    headers: { Authorization: `Bearer ${refreshed.accessToken}` },
  });
  assert.equal(revokedPriv.status, 401);
  assert.equal((await revokedPriv.json()).error.code, 'UNAUTHORIZED');
});
