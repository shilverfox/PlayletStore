/**
 * PlayletStore Stage 4 End-to-End Integration & Security Isolation Test Suite.
 *
 * Boots the real `createPlayletMockServer()` from `apps/playlet-mock-server/server.mjs`
 * and exercises all 5 PRD modules (M1-M5), single-flight 401 refresh, REFRESH_EXPIRED
 * forced logout, zero cross-account leakage (alice <-> bob), DeepLink cold/warm parsing,
 * Remote VIP Campaign SHA-256/HMAC verification & LKG rollback, Remote Config / Upgrade
 * policies, and OTLP /v1/logs zero-plaintext-token sanitization.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { createPlayletMockServer } from '../../apps/playlet-mock-server/server.mjs';
import { PerformanceMetricsCollector } from '../../packages/foundation-observability/dist/index.js';

const SIGNING_SECRET = 'playletstore-release-hmac-secret-v1';
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// --- Helpers mirroring PlayletStore client contracts ---

function parsePlayletDeepLink(uri, totalEpisodes = 20) {
  if (typeof uri !== 'string' || !uri.startsWith('playletstore://')) return null;
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'playletstore:' || parsed.hostname !== 'playlet') return null;
  const playletId = parsed.pathname.replace(/^\/+/, '').split('/')[0];
  if (!playletId) return null;
  const rawEp = parsed.searchParams.get('episode');
  if (rawEp === null || rawEp === '') {
    return { playletId, episode: 1, clamped: false };
  }
  const epNum = Number(rawEp);
  if (!Number.isInteger(epNum) || epNum < 1 || epNum > totalEpisodes) {
    return { playletId, episode: 1, clamped: true };
  }
  return { playletId, episode: epNum, clamped: false };
}

function createDeepLinkInbox() {
  let pendingUri = null;
  return {
    enqueue(uri) {
      pendingUri = uri;
    },
    consumeOnce() {
      const uri = pendingUri;
      pendingUri = null;
      return uri;
    },
  };
}

function createScopedStorage() {
  const scopes = new Map(); // userId -> Map<key, value>
  return {
    set(userId, key, value) {
      if (!userId) throw new Error('Anonymous scope cannot persist watch progress');
      if (!scopes.has(userId)) scopes.set(userId, new Map());
      scopes.get(userId).set(key, structuredClone(value));
    },
    get(userId, key) {
      if (!userId) return undefined;
      return scopes.get(userId)?.get(key);
    },
    clearScope(userId) {
      scopes.delete(userId);
    },
  };
}

function createSingleFlightClient(base) {
  let session = null; // { accessToken, refreshToken, user, epoch }
  let epoch = 0;
  let inFlightRefresh = null;
  let refreshCallCount = 0;
  let forcedLogoutCount = 0;

  async function login(username, password) {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const body = await res.json();
    if (!res.ok) return { ok: false, status: res.status, body };
    epoch += 1;
    session = { ...body, epoch };
    return { ok: true, status: res.status, session };
  }

  async function logout() {
    if (session?.accessToken) {
      await fetch(`${base}/api/v1/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
    }
    session = null;
    inFlightRefresh = null;
    epoch += 1;
  }

  async function refreshSingleFlight() {
    if (inFlightRefresh) return inFlightRefresh;
    inFlightRefresh = (async () => {
      refreshCallCount += 1;
      const rt = session?.refreshToken;
      if (!rt) throw new Error('NO_REFRESH_TOKEN');
      const res = await fetch(`${base}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: rt }),
      });
      const body = await res.json();
      if (!res.ok) {
        // Forced logout on REFRESH_EXPIRED
        session = null;
        epoch += 1;
        forcedLogoutCount += 1;
        const err = new Error(body?.error?.code || 'REFRESH_EXPIRED');
        err.code = body?.error?.code || 'REFRESH_EXPIRED';
        throw err;
      }
      session = { ...body, epoch };
      return session;
    })();
    try {
      return await inFlightRefresh;
    } finally {
      inFlightRefresh = null;
    }
  }

  async function authedFetch(path, options = {}) {
    const doFetch = (token) =>
      fetch(`${base}${path}`, {
        ...options,
        headers: {
          ...(options.headers || {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

    const firstToken = session?.accessToken;
    let res = await doFetch(firstToken);
    if (res.status === 401 && session?.refreshToken) {
      // If another concurrent request already rotated the token while this request was in-flight,
      // replay immediately with the fresh token without issuing a duplicate refresh.
      if (session.accessToken && session.accessToken !== firstToken) {
        res = await doFetch(session.accessToken);
      } else {
        const cloned = res.clone();
        let errCode = null;
        try {
          errCode = (await cloned.json())?.error?.code;
        } catch {
          errCode = null;
        }
        if (errCode === 'TOKEN_EXPIRED') {
          const refreshed = await refreshSingleFlight();
          res = await doFetch(refreshed.accessToken);
        }
      }
    }
    return res;
  }

  return {
    login,
    logout,
    authedFetch,
    getSession: () => session,
    getEpoch: () => epoch,
    getRefreshCallCount: () => refreshCallCount,
    getForcedLogoutCount: () => forcedLogoutCount,
    resetMetrics: () => {
      refreshCallCount = 0;
      forcedLogoutCount = 0;
    },
  };
}

function createReleaseRuntimeVerifier(base) {
  let lkg = null; // Last Known Good verified release

  async function loadVipCampaign(platform) {
    const manifestRes = await fetch(
      `${base}/api/v1/releases/vip-campaign/manifest?platform=${platform}&hostVersion=1.0.0`,
    );
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();

    const bundleRes = await fetch(`${base}${manifest.bundleUrl}`);
    assert.equal(bundleRes.status, 200);
    const bundleText = await bundleRes.text();

    const actualSha = crypto.createHash('sha256').update(bundleText).digest('hex');
    if (actualSha !== manifest.sha256) {
      return {
        verified: false,
        reason: 'HASH_MISMATCH',
        rolledBackTo: lkg,
      };
    }

    const expectedSig = crypto
      .createHmac('sha256', SIGNING_SECRET)
      .update(`${manifest.moduleName}:${manifest.version}:${platform}:${actualSha}`)
      .digest('hex');

    const sigBuf = Buffer.from(manifest.signature, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    const sigValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    if (!sigValid) {
      return {
        verified: false,
        reason: 'INVALID_SIGNATURE',
        rolledBackTo: lkg,
      };
    }

    lkg = {
      moduleName: manifest.moduleName,
      version: manifest.version,
      platform,
      sha256: actualSha,
      campaignTitle: manifest.campaignTitle,
      featuredPlayletIds: manifest.featuredPlayletIds,
    };
    return { verified: true, release: lkg };
  }

  return { loadVipCampaign, getLkg: () => lkg };
}

const SENSITIVE_KEY_RE = /(token|password|secret|authorization|cookie|credential)/i;
const SENSITIVE_VALUE_RE = /(at_[a-z0-9_]+|rt_[a-z0-9_]+|Bearer\s+\S+)/i;

function sanitizeDiagnosticPayload(input) {
  if (Array.isArray(input)) return input.map(sanitizeDiagnosticPayload);
  if (input && typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      if (SENSITIVE_KEY_RE.test(k) && typeof v === 'string') {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeDiagnosticPayload(v);
      }
    }
    return out;
  }
  if (typeof input === 'string' && SENSITIVE_VALUE_RE.test(input)) {
    return '[REDACTED]';
  }
  return input;
}

// --- Test Suite ---

test('PlayletStore E2E Integration & Security Isolation Suite', async (t) => {
  const { server, resetState } = createPlayletMockServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));

  await t.test('M1: Feed pagination (24 unique items), category filter, keyword search & 404 cover fallback', async () => {
    resetState();

    // Page 1, 2, 3 full pagination
    const p1 = await (await fetch(`${base}/api/v1/playlets?page=1&pageSize=10`)).json();
    const p2 = await (await fetch(`${base}/api/v1/playlets?page=2&pageSize=10`)).json();
    const p3 = await (await fetch(`${base}/api/v1/playlets?page=3&pageSize=10`)).json();

    assert.equal(p1.total, 24);
    assert.equal(p1.items.length, 10);
    assert.equal(p1.banners.length, 3);
    assert.equal(p1.hasMore, true);

    assert.equal(p2.items.length, 10);
    assert.equal(p2.banners.length, 0);
    assert.equal(p2.hasMore, true);

    assert.equal(p3.items.length, 4);
    assert.equal(p3.banners.length, 0);
    assert.equal(p3.hasMore, false);

    const allIds = [...p1.items, ...p2.items, ...p3.items].map((i) => i.id);
    assert.equal(new Set(allIds).size, 24, 'all 24 paginated playlet IDs must be unique');

    // Category filter
    const suspense = await (await fetch(`${base}/api/v1/playlets?category=suspense&page=1&pageSize=10`)).json();
    assert.equal(suspense.total, 6);
    assert.equal(suspense.items.length, 6);
    assert.equal(suspense.banners.length, 0);
    assert.equal(suspense.hasMore, false);
    assert.ok(suspense.items.every((i) => i.category === 'suspense'));

    // Keyword search (hit & miss)
    const hit = await (await fetch(`${base}/api/v1/playlets?keyword=${encodeURIComponent('暗夜追凶')}`)).json();
    assert.equal(hit.items.length, 1);
    assert.equal(hit.items[0].title, '暗夜追凶');

    const miss = await (await fetch(`${base}/api/v1/playlets?keyword=${encodeURIComponent('不存在短剧xyz')}`)).json();
    assert.equal(miss.items.length, 0);
    assert.equal(miss.total, 0);
    assert.equal(miss.hasMore, false);

    // Public cover PNG & 404 missing.png fallback
    const okPng = await fetch(`${base}/assets/public/cover-pl-1001.png`);
    assert.equal(okPng.status, 200);
    assert.equal(okPng.headers.get('content-type'), 'image/png');
    const pngBytes = Buffer.from(await okPng.arrayBuffer());
    assert.deepEqual(pngBytes.subarray(0, 8), PNG_MAGIC);

    const missingPng = await fetch(`${base}/assets/public/missing.png`);
    assert.equal(missingPng.status, 404);
    assert.equal((await missingPng.json()).error.code, 'NOT_FOUND');
  });

  await t.test('M2: Playlet detail (20 eps: 1-5 free, 6-20 VIP), 404 unknown, DeepLink cold/warm parsing & clamping', async () => {
    resetState();

    const detailRes = await fetch(`${base}/api/v1/playlets/pl-1001`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.playlet.id, 'pl-1001');
    assert.equal(detail.episodes.length, 20);
    assert.equal(detail.isFavorited, false);

    const freeEps = detail.episodes.filter((e) => !e.isVip);
    const vipEps = detail.episodes.filter((e) => e.isVip);
    assert.deepEqual(
      freeEps.map((e) => e.episodeNumber),
      [1, 2, 3, 4, 5],
    );
    assert.equal(vipEps.length, 15);
    assert.equal(vipEps[0].episodeNumber, 6);
    assert.equal(vipEps[14].episodeNumber, 20);

    // Unknown playlet -> 404
    const unknownRes = await fetch(`${base}/api/v1/playlets/pl-does-not-exist`);
    assert.equal(unknownRes.status, 404);
    assert.equal((await unknownRes.json()).error.code, 'NOT_FOUND');

    // DeepLink cold-start inbox single consumption + parsing
    const inbox = createDeepLinkInbox();
    inbox.enqueue('playletstore://playlet/pl-1001?episode=4');
    const coldUri = inbox.consumeOnce();
    assert.equal(coldUri, 'playletstore://playlet/pl-1001?episode=4');
    assert.equal(inbox.consumeOnce(), null, 'cold-start DeepLink must be consumed only once');

    const parsedValid = parsePlayletDeepLink(coldUri, detail.episodes.length);
    assert.deepEqual(parsedValid, { playletId: 'pl-1001', episode: 4, clamped: false });
    assert.equal(detail.episodes[parsedValid.episode - 1].isVip, false);

    // Warm-start DeepLink with out-of-range clamping
    inbox.enqueue('playletstore://playlet/pl-1001?episode=99');
    const warmUri = inbox.consumeOnce();
    assert.equal(inbox.consumeOnce(), null, 'warm-start DeepLink must be consumed only once');
    assert.deepEqual(parsePlayletDeepLink(warmUri, 20), { playletId: 'pl-1001', episode: 1, clamped: true });
    assert.deepEqual(parsePlayletDeepLink('playletstore://playlet/pl-1001?episode=0', 20), {
      playletId: 'pl-1001',
      episode: 1,
      clamped: true,
    });
    assert.deepEqual(parsePlayletDeepLink('playletstore://playlet/pl-1001', 20), {
      playletId: 'pl-1001',
      episode: 1,
      clamped: false,
    });
    assert.equal(parsePlayletDeepLink('https://evil.example/playlet/pl-1001?episode=2', 20), null);
  });

  await t.test('M3: Single-flight concurrent 401 refresh & REFRESH_EXPIRED forced logout', async () => {
    resetState();
    const client = createSingleFlightClient(base);

    // Invalid credentials rejected
    const badLogin = await client.login('alice', 'wrong-password');
    assert.equal(badLogin.ok, false);
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.body.error.code, 'INVALID_CREDENTIALS');

    // Valid login as alice (VIP)
    const okLogin = await client.login('alice', 'playlet123');
    assert.equal(okLogin.ok, true);
    assert.equal(okLogin.session.user.tier, 'vip');
    const originalAccessToken = okLogin.session.accessToken;

    // Expire alice's access token on backend
    const expireRes = await fetch(`${base}/api/v1/test/expire-access-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice' }),
    });
    assert.equal(expireRes.status, 200);

    // Fire 5 concurrent authenticated requests -> all hit 401 TOKEN_EXPIRED simultaneously
    client.resetMetrics();
    const responses = await Promise.all([
      client.authedFetch('/api/v1/me/profile'),
      client.authedFetch('/api/v1/me/favorites'),
      client.authedFetch('/api/v1/me/vip-posters'),
      client.authedFetch('/api/v1/playlets/pl-1001'),
      client.authedFetch('/assets/private/vip-poster-1.png'),
    ]);

    assert.equal(client.getRefreshCallCount(), 1, 'concurrent 401s must trigger exactly ONE refresh call');
    for (const r of responses) {
      assert.equal(r.status, 200, 'all queued requests must succeed after single-flight refresh');
    }
    assert.notEqual(client.getSession().accessToken, originalAccessToken);

    // Now expire BOTH accessToken and refreshToken -> REFRESH_EXPIRED forces logout
    await fetch(`${base}/api/v1/test/expire-access-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice' }),
    });
    await fetch(`${base}/api/v1/test/expire-refresh-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice' }),
    });

    await assert.rejects(() => client.authedFetch('/api/v1/me/favorites'), (err) => err.code === 'REFRESH_EXPIRED');
    assert.equal(client.getForcedLogoutCount(), 1);
    assert.equal(client.getSession(), null, 'session must fall back to anonymous after REFRESH_EXPIRED');
  });

  await t.test('M3 Security Isolation: Zero cross-account leakage (alice -> bob) across favorites, progress & private VIP PNGs', async () => {
    resetState();
    const client = createSingleFlightClient(base);
    const storage = createScopedStorage();

    // 1. Alice logs in, favorites pl-1002, saves watch progress, loads private VIP PNG
    const aliceRes = await client.login('alice', 'playlet123');
    assert.equal(aliceRes.ok, true);
    const aliceOldToken = aliceRes.session.accessToken;
    const aliceEpoch = client.getEpoch();

    const favAdd = await client.authedFetch('/api/v1/me/favorites/pl-1002', { method: 'POST' });
    assert.equal(favAdd.status, 200);
    assert.equal((await favAdd.json()).isFavorited, true);

    storage.set('u_alice', 'watch_progress:pl-1002', {
      playletId: 'pl-1002',
      episodeNumber: 10,
      positionSec: 45,
      updatedAt: Date.now(),
    });

    // Alice VIP posters & private PNG via Bearer and X-Foundation-Image-Token
    const alicePosters = await client.authedFetch('/api/v1/me/vip-posters');
    assert.equal(alicePosters.status, 200);
    assert.equal((await alicePosters.json()).posters.length, 4);

    const alicePrivatePng = await fetch(`${base}/assets/private/vip-poster-1.png`, {
      headers: { Authorization: `Bearer ${aliceOldToken}` },
    });
    assert.equal(alicePrivatePng.status, 200);
    assert.equal(alicePrivatePng.headers.get('content-type'), 'image/png');
    assert.equal(alicePrivatePng.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await alicePrivatePng.arrayBuffer()).subarray(0, 8), PNG_MAGIC);

    const aliceImgHeaderPng = await fetch(`${base}/assets/private/vip-poster-2.png`, {
      headers: { 'X-Foundation-Image-Token': aliceOldToken },
    });
    assert.equal(aliceImgHeaderPng.status, 200);

    // 2. Atomic account switch: logout alice -> login bob
    await client.logout();
    const bobRes = await client.login('bob', 'playlet123');
    assert.equal(bobRes.ok, true);
    assert.equal(bobRes.session.user.tier, 'standard');
    assert.ok(client.getEpoch() > aliceEpoch, 'session epoch must monotonically increase on account switch');

    // 3. Old alice token is IMMEDIATELY revoked on private PNG & favorites
    const staleBearerPng = await fetch(`${base}/assets/private/vip-poster-1.png`, {
      headers: { Authorization: `Bearer ${aliceOldToken}` },
    });
    assert.equal(staleBearerPng.status, 401);
    assert.equal((await staleBearerPng.json()).error.code, 'UNAUTHORIZED');

    const staleImgTokenPng = await fetch(`${base}/assets/private/vip-poster-1.png`, {
      headers: { 'X-Foundation-Image-Token': aliceOldToken },
    });
    assert.equal(staleImgTokenPng.status, 401);

    const staleFavs = await fetch(`${base}/api/v1/me/favorites`, {
      headers: { Authorization: `Bearer ${aliceOldToken}` },
    });
    assert.equal(staleFavs.status, 401);

    // Unauthenticated private PNG rejected
    const anonPng = await fetch(`${base}/assets/private/vip-poster-1.png`);
    assert.equal(anonPng.status, 401);

    // 4. Bob gets 403 VIP_REQUIRED on VIP posters AND private VIP PNG
    const bobPosters = await client.authedFetch('/api/v1/me/vip-posters');
    assert.equal(bobPosters.status, 403);
    assert.equal((await bobPosters.json()).error.code, 'VIP_REQUIRED');

    const bobPng = await client.authedFetch('/assets/private/vip-poster-1.png');
    assert.equal(bobPng.status, 403);
    assert.equal((await bobPng.json()).error.code, 'VIP_REQUIRED');

    // 5. Bob sees ONLY bob's favorites (pl-1003), NEVER alice's (pl-1001, pl-1002)
    const bobFavs = await (await client.authedFetch('/api/v1/me/favorites')).json();
    const bobFavIds = bobFavs.items.map((item) => item.playletId);
    assert.deepEqual(bobFavIds, ['pl-1003']);
    assert.ok(!bobFavIds.includes('pl-1001'));
    assert.ok(!bobFavIds.includes('pl-1002'));

    // 6. Scoped storage isolation: bob cannot read alice's watch progress
    assert.equal(storage.get('u_bob', 'watch_progress:pl-1002'), undefined);
    assert.deepEqual(storage.get('u_alice', 'watch_progress:pl-1002').episodeNumber, 10);
  });

  await t.test('M4: VIP Campaign remote module SHA-256 + HMAC verification, tamper rejection & LKG auto-rollback', async () => {
    resetState();
    const runtime = createReleaseRuntimeVerifier(base);

    // Normal mode across all 3 platforms
    for (const platform of ['android', 'ios', 'harmony']) {
      const result = await runtime.loadVipCampaign(platform);
      assert.equal(result.verified, true, `normal mode must verify on ${platform}`);
      assert.equal(result.release.moduleName, 'vip-campaign');
      assert.equal(result.release.version, '1.0.0');
      assert.equal(result.release.platform, platform);
      assert.equal(result.release.featuredPlayletIds.length, 4);
    }

    // Tampered hash mode -> rejected + auto-rollback to LKG
    await fetch(`${base}/api/v1/test/campaign-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'tampered_hash' }),
    });
    const tampered = await runtime.loadVipCampaign('android');
    assert.equal(tampered.verified, false);
    assert.equal(tampered.reason, 'HASH_MISMATCH');
    assert.ok(tampered.rolledBackTo, 'must auto-rollback to Last Known Good release');
    assert.equal(tampered.rolledBackTo.version, '1.0.0');

    // Invalid signature mode -> rejected + auto-rollback to LKG
    await fetch(`${base}/api/v1/test/campaign-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'invalid_signature' }),
    });
    const badSig = await runtime.loadVipCampaign('ios');
    assert.equal(badSig.verified, false);
    assert.equal(badSig.reason, 'INVALID_SIGNATURE');
    assert.equal(badSig.rolledBackTo.version, '1.0.0');

    // Fresh runtime with no LKG fails closed (rolledBackTo === null)
    const coldRuntime = createReleaseRuntimeVerifier(base);
    const coldBadSig = await coldRuntime.loadVipCampaign('harmony');
    assert.equal(coldBadSig.verified, false);
    assert.equal(coldBadSig.reason, 'INVALID_SIGNATURE');
    assert.equal(coldBadSig.rolledBackTo, null);
  });

  await t.test('M5: Remote Config, Upgrade Check (none/optional/force) & OTLP /v1/logs zero-plaintext-token check', async () => {
    resetState();

    // Remote Config
    const cfgRes = await fetch(`${base}/api/v1/config?platform=android&appVersion=1.0.0`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.configVersion, '2026.11.25-r1');
    assert.equal(cfg.features.theaterBannerEnabled, true);
    assert.equal(cfg.features.vipCampaignEnabled, true);
    assert.equal(cfg.features.maxPageSize, 10);

    // Upgrade Check: none
    const upNone = await (await fetch(`${base}/api/v1/upgrade/check?platform=android&currentVersion=1.0.0`)).json();
    assert.equal(upNone.latestVersion, '1.0.0');
    assert.equal(upNone.forceUpgrade, false);

    // Upgrade Check: optional across all 3 platform store URLs
    await fetch(`${base}/api/v1/test/upgrade-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'optional' }),
    });
    const upOptAndroid = await (await fetch(`${base}/api/v1/upgrade/check?platform=android&currentVersion=1.0.0`)).json();
    const upOptIos = await (await fetch(`${base}/api/v1/upgrade/check?platform=ios&currentVersion=1.0.0`)).json();
    const upOptHarmony = await (await fetch(`${base}/api/v1/upgrade/check?platform=harmony&currentVersion=1.0.0`)).json();
    assert.equal(upOptAndroid.latestVersion, '1.2.0');
    assert.equal(upOptAndroid.forceUpgrade, false);
    assert.ok(upOptAndroid.storeUrl.includes('play.google.com'));
    assert.ok(upOptIos.storeUrl.includes('apps.apple.com'));
    assert.ok(upOptHarmony.storeUrl.includes('appgallery.huawei.com'));

    // Upgrade Check: force
    await fetch(`${base}/api/v1/test/upgrade-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'force' }),
    });
    const upForce = await (await fetch(`${base}/api/v1/upgrade/check?platform=ios&currentVersion=1.0.0`)).json();
    assert.equal(upForce.latestVersion, '2.0.0');
    assert.equal(upForce.minSupportedVersion, '2.0.0');
    assert.equal(upForce.forceUpgrade, true);

    // OTLP /v1/logs reporting + zero plaintext token sanitization verification
    const loginData = await (
      await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'playlet123' }),
      })
    ).json();

    const rawDiagRecord = {
      platform: 'android',
      appVersion: '1.0.0',
      configVersion: cfg.configVersion,
      userId: loginData.user.userId,
      hasAccessToken: true,
      accessToken: loginData.accessToken,
      refreshToken: loginData.refreshToken,
      password: 'playlet123',
      authorization: `Bearer ${loginData.accessToken}`,
      rawNote: `debug header Bearer ${loginData.accessToken}`,
    };

    const sanitized = sanitizeDiagnosticPayload(rawDiagRecord);
    const otlpBody = {
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'playlet-store' } },
              { key: 'os.type', value: { stringValue: sanitized.platform } },
            ],
          },
          scopeLogs: [
            {
              scope: { name: 'playlet.diagnostics', version: '1.0.0' },
              logRecords: [
                {
                  timeUnixNano: String(Date.now() * 1e6),
                  severityText: 'INFO',
                  body: { stringValue: JSON.stringify(sanitized) },
                },
              ],
            },
          ],
        },
      ],
    };

    const otlpRes = await fetch(`${base}/v1/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(otlpBody),
    });
    assert.equal(otlpRes.status, 200);
    const otlpAck = await otlpRes.json();
    assert.ok(otlpAck.reportId.startsWith('otlp_'));
    assert.equal(otlpAck.receivedCount, 1);

    // Inspect stored reports on server and assert ZERO plaintext tokens/passwords
    const reportsRes = await fetch(`${base}/api/v1/test/otlp-reports`);
    assert.equal(reportsRes.status, 200);
    const { reports } = await reportsRes.json();
    assert.equal(reports.length, 1);

    const serialized = JSON.stringify(reports);
    assert.ok(!serialized.includes(loginData.accessToken), 'OTLP report must NEVER contain plaintext accessToken');
    assert.ok(!serialized.includes(loginData.refreshToken), 'OTLP report must NEVER contain plaintext refreshToken');
    assert.ok(!serialized.includes('playlet123'), 'OTLP report must NEVER contain plaintext password');
    assert.ok(!serialized.includes('Bearer at_'), 'OTLP report must NEVER contain raw Bearer token');
    // Safe diagnostic fields MUST be preserved
    assert.ok(serialized.includes('u_alice'));
    assert.ok(serialized.includes('2026.11.25-r1'));
    assert.ok(serialized.includes('[REDACTED]'));
  });

  await t.test('M2/M3 Video Streaming: public 206 Partial Content & private VIP 206 (alice) vs 403 VIP_REQUIRED (bob) vs 401 (post-logout)', async () => {
    resetState();
    const client = createSingleFlightClient(base);

    // 1. Public free episode ep-1 supports HTTP Range (206 Partial Content) without auth
    const pubRangeRes = await fetch(`${base}/assets/video/public/pl-1001/ep-1.mp4`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(pubRangeRes.status, 206);
    assert.equal(pubRangeRes.headers.get('content-type'), 'video/mp4');
    assert.equal(pubRangeRes.headers.get('accept-ranges'), 'bytes');
    assert.match(pubRangeRes.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);
    const pubChunk = Buffer.from(await pubRangeRes.arrayBuffer());
    assert.equal(pubChunk.length, 1024);
    assert.equal(pubChunk.subarray(4, 8).toString('ascii'), 'ftyp');

    // 2. Private VIP episode ep-6 requires auth (anonymous -> 401)
    const anonPrivateRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(anonPrivateRes.status, 401);
    assert.equal((await anonPrivateRes.json()).error.code, 'UNAUTHORIZED');

    // 3. Alice (VIP) gets 206 Partial Content with no-store on private ep-6
    const aliceLogin = await client.login('alice', 'playlet123');
    assert.equal(aliceLogin.ok, true);
    const aliceToken = aliceLogin.session.accessToken;

    const aliceVideoRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        'X-Foundation-Video-Token': aliceToken,
        Range: 'bytes=0-1023',
      },
    });
    assert.equal(aliceVideoRes.status, 206);
    assert.equal(aliceVideoRes.headers.get('content-type'), 'video/mp4');
    assert.equal(aliceVideoRes.headers.get('cache-control'), 'no-store');
    assert.match(aliceVideoRes.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);
    const aliceChunk = Buffer.from(await aliceVideoRes.arrayBuffer());
    assert.equal(aliceChunk.length, 1024);
    assert.equal(aliceChunk.subarray(4, 8).toString('ascii'), 'ftyp');

    // 4. Post-logout: Alice's revoked token immediately returns 401
    await client.logout();
    const postLogoutRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        'X-Foundation-Video-Token': aliceToken,
        Range: 'bytes=0-1023',
      },
    });
    assert.equal(postLogoutRes.status, 401);
    assert.equal((await postLogoutRes.json()).error.code, 'UNAUTHORIZED');

    // 5. Bob (standard user) receives 403 VIP_REQUIRED on private ep-6
    const bobLogin = await client.login('bob', 'playlet123');
    assert.equal(bobLogin.ok, true);
    const bobToken = bobLogin.session.accessToken;

    const bobVideoRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: {
        Authorization: `Bearer ${bobToken}`,
        'X-Foundation-Video-Token': bobToken,
        Range: 'bytes=0-1023',
      },
    });
    assert.equal(bobVideoRes.status, 403);
    assert.equal((await bobVideoRes.json()).error.code, 'VIP_REQUIRED');
  });

  await t.test('M6: Payment & VIP Unlock E2E (idempotent orders, bob VIP upgrade -> 206 video & 200 poster, alice order isolation, state reset)', async () => {
    resetState();
    const client = createSingleFlightClient(base);

    // 1. Public payment product catalog
    const productsRes = await fetch(`${base}/api/v1/payment/products`);
    assert.equal(productsRes.status, 200);
    const { products } = await productsRes.json();
    assert.equal(products.length, 3);
    assert.deepEqual(
      products.map((p) => p.skuId),
      ['vip_monthly', 'vip_quarterly', 'episode_unlock'],
    );

    // 2. Bob (standard) logs in and is initially blocked from private video & private VIP poster
    const bobLogin = await client.login('bob', 'playlet123');
    assert.equal(bobLogin.ok, true);
    assert.equal(bobLogin.session.user.tier, 'standard');
    const bobToken = bobLogin.session.accessToken;

    const preVideoRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: {
        Authorization: `Bearer ${bobToken}`,
        'X-Foundation-Video-Token': bobToken,
        Range: 'bytes=0-1023',
      },
    });
    assert.equal(preVideoRes.status, 403);
    assert.equal((await preVideoRes.json()).error.code, 'VIP_REQUIRED');

    const prePosterRes = await fetch(`${base}/assets/private/vip-poster-1.png`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    assert.equal(prePosterRes.status, 403);
    assert.equal((await prePosterRes.json()).error.code, 'VIP_REQUIRED');

    // 3. Idempotent order creation for vip_monthly
    const idemKey = 'pay:u_bob:vip_monthly:e2e-1';
    const orderRes1 = await client.authedFetch('/api/v1/payment/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skuId: 'vip_monthly', idempotencyKey: idemKey }),
    });
    assert.equal(orderRes1.status, 201);
    const order1 = await orderRes1.json();
    assert.ok(order1.orderId.startsWith('ord_'));
    assert.equal(order1.status, 'PENDING');
    assert.equal(order1.amountCents, 1990);

    const orderRes2 = await client.authedFetch('/api/v1/payment/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skuId: 'vip_monthly', idempotencyKey: idemKey }),
    });
    assert.equal(orderRes2.status, 200);
    const order2 = await orderRes2.json();
    assert.equal(order2.orderId, order1.orderId, 'idempotent order creation must return the same orderId');

    // 4. Bob verifies receipt -> immediate VIP upgrade
    const verifyRes = await client.authedFetch('/api/v1/payment/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: order1.orderId,
        receiptToken: `rcpt_mock_${order1.orderId}`,
        platform: 'mock',
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.ok, true);
    assert.equal(verifyData.order.status, 'FULFILLED');
    assert.equal(verifyData.effectiveTier, 'vip');
    assert.equal(verifyData.vipUnlocked, true);

    // 5. Immediate 206 Partial Content on private video & 200 on private VIP poster
    const postVideoRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: {
        Authorization: `Bearer ${bobToken}`,
        'X-Foundation-Video-Token': bobToken,
        Range: 'bytes=0-1023',
      },
    });
    assert.equal(postVideoRes.status, 206);
    assert.equal(postVideoRes.headers.get('content-type'), 'video/mp4');
    assert.equal(postVideoRes.headers.get('cache-control'), 'no-store');
    assert.match(postVideoRes.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);

    const postPosterRes = await fetch(`${base}/assets/private/vip-poster-1.png`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    assert.equal(postPosterRes.status, 200);
    assert.equal(postPosterRes.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await postPosterRes.arrayBuffer()).subarray(0, 8), PNG_MAGIC);

    // 6. Bob sees his order; Alice is strictly isolated from Bob's orders
    const bobOrdersRes = await client.authedFetch('/api/v1/payment/orders');
    assert.equal(bobOrdersRes.status, 200);
    const { orders: bobOrders } = await bobOrdersRes.json();
    assert.equal(bobOrders.length, 1);
    assert.equal(bobOrders[0].orderId, order1.orderId);

    await client.logout();
    const aliceLogin = await client.login('alice', 'playlet123');
    assert.equal(aliceLogin.ok, true);
    const aliceOrdersRes = await client.authedFetch('/api/v1/payment/orders');
    assert.equal(aliceOrdersRes.status, 200);
    const { orders: aliceOrders } = await aliceOrdersRes.json();
    assert.equal(aliceOrders.length, 0, 'alice must never see bob payment orders');

    // 7. Reset payment state and verify Bob reverts to standard (403 VIP_REQUIRED)
    const resetRes = await fetch(`${base}/api/v1/test/reset-payment-state`, {
      method: 'POST',
    });
    assert.equal(resetRes.status, 200);
    assert.equal((await resetRes.json()).ok, true);

    await client.logout();
    const bobReLogin = await client.login('bob', 'playlet123');
    assert.equal(bobReLogin.ok, true);
    assert.equal(bobReLogin.session.user.tier, 'standard');
    const postResetVideoRes = await fetch(`${base}/assets/video/private/pl-1001/ep-6.mp4`, {
      headers: {
        Authorization: `Bearer ${bobReLogin.session.accessToken}`,
        'X-Foundation-Video-Token': bobReLogin.session.accessToken,
        Range: 'bytes=0-1023',
      },
    });
    assert.equal(postResetVideoRes.status, 403);
    assert.equal((await postResetVideoRes.json()).error.code, 'VIP_REQUIRED');
  });

  await t.test('M7: OTLP Performance Metrics ingestion (/v1/metrics -> 202), aggregation & zero-plaintext-secret check', async () => {
    resetState();

    const loginRes = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'playlet123' }),
    });
    const loginData = await loginRes.json();

    const collector = new PerformanceMetricsCollector();
    collector.recordTti(320, {
      platform: 'android',
      accessToken: loginData.accessToken,
      password: 'playlet123',
    });
    collector.recordTtff(165, {
      playletId: 'pl-1001',
      authorization: `Bearer ${loginData.accessToken}`,
    });
    for (const ms of [12, 18, 25, 30, 42, 55, 68, 84, 95, 140]) {
      collector.recordApiLatency('/api/v1/playlets', ms, 200);
    }

    const metricsPayload = collector.buildOtlpMetricsPayload('playlet-store-mobile', {
      platform: 'android',
      accountId: loginData.user.userId,
      refreshToken: loginData.refreshToken,
      secret: 'top-secret-value',
    });

    const ingestRes = await fetch(`${base}/v1/metrics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metricsPayload),
    });
    assert.equal(ingestRes.status, 202);
    const ingestBody = await ingestRes.json();
    assert.equal(ingestBody.ok, true);
    assert.ok(ingestBody.reportId.startsWith('otlp_m_'));
    assert.equal(ingestBody.acceptedMetricsCount, 4);

    const inspectRes = await fetch(`${base}/api/v1/test/otlp-metrics`);
    assert.equal(inspectRes.status, 200);
    const inspectBody = await inspectRes.json();
    assert.equal(inspectBody.totalReports, 1);
    assert.equal(inspectBody.latestSummary['playlet.startup.tti_ms'], 320);
    assert.equal(inspectBody.latestSummary['playlet.video.ttff_ms'], 165);
    assert.equal(inspectBody.latestSummary['playlet.api.latency_p95_ms'], 140);

    const serialized = JSON.stringify(inspectBody);
    assert.ok(!serialized.includes(loginData.accessToken), 'OTLP metrics must NEVER contain plaintext accessToken');
    assert.ok(!serialized.includes(loginData.refreshToken), 'OTLP metrics must NEVER contain plaintext refreshToken');
    assert.ok(!serialized.includes('playlet123'), 'OTLP metrics must NEVER contain plaintext password');
    assert.ok(!serialized.includes('top-secret-value'), 'OTLP metrics must NEVER contain plaintext secret');
    assert.ok(serialized.includes('u_alice'));
    assert.ok(serialized.includes('[REDACTED]'));
  });
});
