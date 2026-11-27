import assert from 'node:assert/strict';
import test from 'node:test';
import { PerformanceMetricsCollector } from '../../packages/foundation-observability/dist/index.js';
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

test('PlayletStore mock server real H.264 MP4 streaming + IAP order/verify/VIP-upgrade APIs', async (t) => {
  const { server } = createPlayletMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  // 1. Video streaming serves real H.264 demo-playlet.mp4 (> 100 KB) with 206 Partial Content
  const pubUrl = `${base}/assets/video/public/pl-1001/ep-1.mp4`;
  const pubHead = await fetch(pubUrl, { method: 'HEAD' });
  assert.equal(pubHead.status, 200);
  const totalBytes = Number(pubHead.headers.get('content-length'));
  assert.ok(totalBytes > 100 * 1024, `expected real MP4 > 100 KB, got ${totalBytes}`);

  const pubRange = await fetch(pubUrl, { headers: { Range: 'bytes=0-4095' } });
  assert.equal(pubRange.status, 206);
  assert.equal(pubRange.headers.get('content-range'), `bytes 0-4095/${totalBytes}`);
  const pubChunk = Buffer.from(await pubRange.arrayBuffer());
  assert.equal(pubChunk.length, 4096);
  assert.equal(pubChunk.subarray(4, 8).toString('ascii'), 'ftyp');

  // 2. Payment products catalog
  const productsRes = await fetch(`${base}/api/v1/payment/products`);
  assert.equal(productsRes.status, 200);
  const { products } = await productsRes.json();
  assert.equal(products.length, 3);
  assert.deepEqual(
    products.map((p) => p.skuId),
    ['vip_monthly', 'vip_quarterly', 'episode_unlock'],
  );

  // 3. Login alice (VIP) and bob (standard)
  const aliceLogin = await (
    await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'playlet123' }),
    })
  ).json();
  const bobLogin = await (
    await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'playlet123' }),
    })
  ).json();

  const privVideoUrl = `${base}/assets/video/private/pl-1001/ep-6.mp4`;
  const privVideo7Url = `${base}/assets/video/private/pl-1001/ep-7.mp4`;
  const privPosterUrl = `${base}/assets/private/vip-poster-1.png`;

  // 4. bob initially gets 403 VIP_REQUIRED on private video & private poster
  const bobInitVid = await fetch(privVideoUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobInitVid.status, 403);
  assert.equal((await bobInitVid.json()).error.code, 'VIP_REQUIRED');

  const bobInitPoster = await fetch(privPosterUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobInitPoster.status, 403);
  assert.equal((await bobInitPoster.json()).error.code, 'VIP_REQUIRED');

  // 5. Single-episode unlock allows bob to watch only pl-1001 ep-6 (not ep-7 or VIP posters)
  const epOrderRes = await fetch(`${base}/api/v1/payment/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      skuId: 'episode_unlock',
      idempotencyKey: 'idem-ep-unlock-1',
      playletId: 'pl-1001',
      episode: 6,
    }),
  });
  assert.equal(epOrderRes.status, 201);
  const epOrderData = await epOrderRes.json();

  const epVerifyRes = await fetch(`${base}/api/v1/payment/verify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      orderId: epOrderData.orderId,
      receiptToken: 'rcpt_ep6_valid',
      platform: 'ios',
    }),
  });
  assert.equal(epVerifyRes.status, 200);
  const epVerify = await epVerifyRes.json();
  assert.equal(epVerify.ok, true);
  assert.equal(epVerify.effectiveTier, 'standard');
  assert.equal(epVerify.vipUnlocked, false);
  assert.deepEqual(epVerify.unlockedEpisodes, ['pl-1001:ep-6']);

  const bobEp6Res = await fetch(privVideoUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}`, Range: 'bytes=0-1023' },
  });
  assert.equal(bobEp6Res.status, 206);
  assert.equal(bobEp6Res.headers.get('cache-control'), 'no-store');

  const bobEp7Res = await fetch(privVideo7Url, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobEp7Res.status, 403);
  assert.equal((await bobEp7Res.json()).error.code, 'VIP_REQUIRED');

  const bobStillNoPoster = await fetch(privPosterUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobStillNoPoster.status, 403);

  // Reset before VIP upgrade test
  const midReset = await fetch(`${base}/api/v1/test/reset-payment-state`, { method: 'POST' });
  assert.equal(midReset.status, 200);
  assert.equal((await midReset.json()).ok, true);

  // 6. bob creates VIP order twice with same idempotencyKey -> exact same orderId (201 then 200)
  const orderReq1 = await fetch(`${base}/api/v1/payment/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      skuId: 'vip_monthly',
      idempotencyKey: 'idem-vip-monthly-001',
    }),
  });
  assert.equal(orderReq1.status, 201);
  const order1 = await orderReq1.json();
  assert.ok(order1.orderId.startsWith('ord_'));
  assert.equal(order1.status, 'PENDING');
  assert.equal(order1.amountCents, 1990);

  const orderReq2 = await fetch(`${base}/api/v1/payment/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      skuId: 'vip_monthly',
      idempotencyKey: 'idem-vip-monthly-001',
    }),
  });
  assert.equal(orderReq2.status, 200);
  const order2 = await orderReq2.json();
  assert.equal(order2.orderId, order1.orderId);

  // 7. alice attempting to verify bob's order -> 403 FORBIDDEN
  const aliceHijackRes = await fetch(`${base}/api/v1/payment/verify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${aliceLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      orderId: order1.orderId,
      receiptToken: 'rcpt_hijack',
      platform: 'android',
    }),
  });
  assert.equal(aliceHijackRes.status, 403);
  assert.equal((await aliceHijackRes.json()).error.code, 'FORBIDDEN');

  // 8. bob with INVALID_RECEIPT -> 400 INVALID_RECEIPT
  const invalidReceiptRes = await fetch(`${base}/api/v1/payment/verify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      orderId: order1.orderId,
      receiptToken: 'INVALID_RECEIPT',
      platform: 'android',
    }),
  });
  assert.equal(invalidReceiptRes.status, 400);
  assert.equal((await invalidReceiptRes.json()).error.code, 'INVALID_RECEIPT');

  // 9. bob verifies with valid receipt -> FULFILLED, effectiveTier: 'vip'
  const bobVerifyRes = await fetch(`${base}/api/v1/payment/verify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      orderId: order1.orderId,
      receiptToken: 'rcpt_valid_bob_vip_001',
      platform: 'android',
    }),
  });
  assert.equal(bobVerifyRes.status, 200);
  const bobVerify = await bobVerifyRes.json();
  assert.equal(bobVerify.ok, true);
  assert.equal(bobVerify.order.status, 'FULFILLED');
  assert.equal(bobVerify.effectiveTier, 'vip');
  assert.equal(bobVerify.vipUnlocked, true);

  // 10. Immediately after, bob gets 206 on private video (>100KB) and 200 on private poster & profile
  const bobVipVideo = await fetch(privVideoUrl, {
    headers: {
      Authorization: `Bearer ${bobLogin.accessToken}`,
      Range: 'bytes=0-1023',
    },
  });
  assert.equal(bobVipVideo.status, 206);
  assert.equal(bobVipVideo.headers.get('cache-control'), 'no-store');
  assert.equal(bobVipVideo.headers.get('content-range'), `bytes 0-1023/${totalBytes}`);
  assert.equal((await bobVipVideo.arrayBuffer()).byteLength, 1024);

  const bobVipPoster = await fetch(privPosterUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobVipPoster.status, 200);
  assert.equal(bobVipPoster.headers.get('content-type'), 'image/png');

  const bobProfileRes = await fetch(`${base}/api/v1/me/profile`, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobProfileRes.status, 200);
  assert.equal((await bobProfileRes.json()).tier, 'vip');

  // 11. Order isolation: alice's GET /api/v1/payment/orders does NOT contain bob's order
  const aliceOrdersRes = await fetch(`${base}/api/v1/payment/orders`, {
    headers: { Authorization: `Bearer ${aliceLogin.accessToken}` },
  });
  assert.equal(aliceOrdersRes.status, 200);
  const aliceOrders = await aliceOrdersRes.json();
  assert.equal(aliceOrders.orders.some((o) => o.orderId === order1.orderId), false);

  const bobOrdersRes = await fetch(`${base}/api/v1/payment/orders`, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobOrdersRes.status, 200);
  const bobOrders = await bobOrdersRes.json();
  assert.equal(bobOrders.orders.some((o) => o.orderId === order1.orderId && o.status === 'FULFILLED'), true);

  // 12. POST /api/v1/test/reset-payment-state restores bob back to standard (403 VIP_REQUIRED)
  const resetRes = await fetch(`${base}/api/v1/test/reset-payment-state`, { method: 'POST' });
  assert.equal(resetRes.status, 200);
  assert.equal((await resetRes.json()).ok, true);

  const bobAfterResetVid = await fetch(privVideoUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobAfterResetVid.status, 403);
  assert.equal((await bobAfterResetVid.json()).error.code, 'VIP_REQUIRED');

  const bobAfterResetPoster = await fetch(privPosterUrl, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal(bobAfterResetPoster.status, 403);
  assert.equal((await bobAfterResetPoster.json()).error.code, 'VIP_REQUIRED');

  const bobAfterResetProfile = await fetch(`${base}/api/v1/me/profile`, {
    headers: { Authorization: `Bearer ${bobLogin.accessToken}` },
  });
  assert.equal((await bobAfterResetProfile.json()).tier, 'standard');
});

test('PlayletStore mock server OTLP /v1/metrics ingestion, aggregation & zero-plaintext-token redaction', async (t) => {
  const { server } = createPlayletMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const collector = new PerformanceMetricsCollector();
  collector.recordTti(412, {
    screen: 'TheaterFeed',
    accessToken: 'at_alice_super_secret_123',
    password: 'playlet123',
  });
  collector.recordTtff(185, {
    playletId: 'pl-1001',
    authorization: 'Bearer at_alice_super_secret_123',
  });
  for (const ms of [18, 22, 25, 30, 35, 40, 48, 55, 72, 110]) {
    collector.recordApiLatency('/api/v1/playlets', ms, 200);
  }

  const payload = collector.buildOtlpMetricsPayload('playlet-store-mobile', {
    platform: 'ios',
    refreshToken: 'rt_alice_super_secret_456',
    apiKey: 'sk-live-secret-key',
  });

  const postRes = await fetch(`${base}/v1/metrics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(postRes.status, 202);
  const postBody = await postRes.json();
  assert.equal(postBody.ok, true);
  assert.ok(postBody.reportId.startsWith('otlp_m_'));
  assert.equal(postBody.acceptedMetricsCount, 4);

  const inspectRes = await fetch(`${base}/api/v1/test/otlp-metrics`);
  assert.equal(inspectRes.status, 200);
  const inspectBody = await inspectRes.json();
  assert.equal(inspectBody.totalReports, 1);
  assert.equal(inspectBody.reports.length, 1);
  assert.equal(inspectBody.latestSummary['playlet.startup.tti_ms'], 412);
  assert.equal(inspectBody.latestSummary['playlet.video.ttff_ms'], 185);
  assert.equal(inspectBody.latestSummary['playlet.api.latency_p95_ms'], 110);

  const serialized = JSON.stringify(inspectBody);
  assert.ok(!serialized.includes('at_alice_super_secret_123'));
  assert.ok(!serialized.includes('rt_alice_super_secret_456'));
  assert.ok(!serialized.includes('playlet123'));
  assert.ok(!serialized.includes('sk-live-secret-key'));
  assert.ok(serialized.includes('[REDACTED]'));
});

test('PlayletStore mock server serves live H5 JSBridge activity page at GET /h5/vip-activity', async (t) => {
  const { server } = createPlayletMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const res = await fetch(`${base}/h5/vip-activity`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /^text\/html\b/i);
  assert.equal(res.headers.get('cache-control'), 'no-store');

  const html = await res.text();
  assert.ok(html.includes('PlayletStore · H5 活动会场（JSBridge 实测）'));
  assert.ok(html.includes('FoundationBridge.invoke'));
  assert.ok(html.includes('getAppInfo'));
  assert.ok(html.includes('getAuthHeader'));
  assert.ok(html.includes('openDeepLink'));
  assert.ok(html.includes('playletstore://playlet/pl-1001?episode=4'));
  assert.ok(html.includes('closeWebView'));
  assert.ok(html.includes('id="bridge-output"'));
});
