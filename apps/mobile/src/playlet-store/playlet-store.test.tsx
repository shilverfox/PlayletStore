import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  PerformanceMetricsCollector,
  calculatePercentile,
} from '@foundation/observability';
import { SafeAreaContainer, resolveSafeAreaInsets } from '@foundation/ui';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import {
  type AuthSession,
  type FetchLike,
  type Playlet,
  PlayletApiClient,
  PlayletApiError,
  type PrivatePoster,
  resolvePlayletVideoUrl,
} from './api/playletApi';
import { PlayletStoreApp } from './PlayletStoreApp';
import { PlayletDetailScreen } from './screens/PlayletDetailScreen';
import { SettingsDiagnosticsScreen } from './screens/SettingsDiagnosticsScreen';
import { TheaterFeedScreen } from './screens/TheaterFeedScreen';
import {
  DeepLinkInbox,
  PlayletStoreProvider,
  ScopedUserStorage,
  VIP_CAMPAIGN_SIGNING_SECRET,
  VipCampaignLoader,
  hmacSha256Hex,
  parsePlayletDeepLink,
  sha256Hex,
  usePlayletStore,
} from './state/playletStore';

// Isolate Jest unit tests from any live local Mock Server running on :18080
const ORIGINAL_GLOBAL_FETCH = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    status: 206,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-length' ? '1024' : null,
    },
    json: async () => ({}),
    text: async () => '',
  })) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = ORIGINAL_GLOBAL_FETCH;
});

// ============================================================================
// Deterministic In-Memory Mock Backend matching apps/playlet-mock-server
// ============================================================================

const SAMPLE_PLAYLETS: Playlet[] = Array.from({ length: 12 }, (_, idx) => {
  const id = `pl-${1001 + idx}`;
  const categories = ['urban', 'suspense', 'costume', 'scifi'] as const;
  const category = categories[idx % 4];
  return {
    id,
    title: idx === 0 ? '暗夜追凶' : `精选短剧 ${idx + 1}`,
    subtitle: '高能反转精品短剧 · 每集 90 秒',
    category,
    coverUrl: `/assets/public/cover-${id}.png`,
    bannerUrl: idx < 3 ? `/assets/public/banner-${id}.png` : undefined,
    totalEpisodes: 20,
    freeEpisodes: 5,
    vipOnly: true,
    rating: 9.4,
    hotScore: 98500 - idx * 1000,
    description: '剧情紧凑、高能不断，全面验证三端短剧基座体验。',
  };
});

const SAMPLE_VIP_POSTERS: PrivatePoster[] = [
  {
    id: 'vp-1',
    title: '暗夜追凶 · 导演手绘典藏海报',
    imageUrl: '/assets/private/vip-poster-1.png',
    playletId: 'pl-1001',
    requiredTier: 'vip',
  },
  {
    id: 'vp-2',
    title: '凤鸣长安赋 · 角色定妆私密剧照',
    imageUrl: '/assets/private/vip-poster-2.png',
    playletId: 'pl-1002',
    requiredTier: 'vip',
  },
];

const SAMPLE_BUNDLE_SOURCE =
  'export const VIP_CAMPAIGN_REMOTE_PAYLOAD = { moduleName: "vip-campaign", version: "1.0.0" };';

const SAMPLE_PAYMENT_PRODUCTS = [
  {
    skuId: 'vip_monthly',
    title: 'VIP 畅看月卡',
    subtitle: '解锁全部 VIP 剧集与私密高清海报',
    amountCents: 1990,
    currency: 'CNY',
    kind: 'subscription' as const,
  },
  {
    skuId: 'vip_quarterly',
    title: 'VIP 尊享季卡',
    subtitle: '90 天全站短剧无限制畅看',
    amountCents: 4990,
    currency: 'CNY',
    kind: 'subscription' as const,
  },
  {
    skuId: 'episode_unlock',
    title: '单集解锁券',
    subtitle: '永久解锁当前 VIP 剧集',
    amountCents: 190,
    currency: 'CNY',
    kind: 'consumable' as const,
  },
];

function createMockFetchHarness() {
  const state = {
    accessTokens: new Map<string, { username: string; expired: boolean }>(),
    refreshTokens: new Map<string, { username: string; expired: boolean }>(),
    favorites: new Map<string, Set<string>>([
      ['alice', new Set(['pl-1001'])],
      ['bob', new Set(['pl-1003'])],
    ]),
    userUpgradedVip: new Set<string>(),
    userUnlockedEpisodes: new Map<string, Set<string>>(),
    paymentOrders: new Map<
      string,
      {
        orderId: string;
        idempotencyKey: string;
        skuId: string;
        userId: string;
        amountCents: number;
        currency: string;
        status: 'PENDING' | 'FULFILLED' | 'FAILED';
        playletId?: string;
        episode?: number;
        createdAt: string;
      }
    >(),
    ordersByIdempotency: new Map<string, string>(),
    orderSeq: 0,
    campaignMode: 'normal' as 'normal' | 'tampered_hash' | 'invalid_signature',
    upgradeMode: 'optional' as 'none' | 'optional' | 'force',
    refreshCallCount: 0,
    otlpReports: [] as unknown[],
    otlpMetricsReports: [] as unknown[],
    tokenSeq: 0,
  };

  function getUserId(username: string): string {
    return username === 'alice' ? 'u_alice' : 'u_bob';
  }

  function getEffectiveTier(username: string): 'vip' | 'standard' {
    return username === 'alice' || state.userUpgradedVip.has(getUserId(username))
      ? 'vip'
      : 'standard';
  }

  function makeSession(username: 'alice' | 'bob'): AuthSession {
    state.tokenSeq += 1;
    const accessToken = `at_${username}_${state.tokenSeq}`;
    const refreshToken = `rt_${username}_${state.tokenSeq}`;
    state.accessTokens.set(accessToken, { username, expired: false });
    state.refreshTokens.set(refreshToken, { username, expired: false });
    const tier = getEffectiveTier(username);
    return {
      accessToken,
      refreshToken,
      expiresInSec: 3600,
      user:
        username === 'alice'
          ? {
              userId: 'u_alice',
              username: 'alice',
              nickname: '爱丽丝（VIP）',
              avatarUrl: '/assets/public/avatar-alice.png',
              tier,
              vipExpireAt: '2027-12-31T23:59:59Z',
            }
          : {
              userId: 'u_bob',
              username: 'bob',
              nickname: '鲍勃（普通用户）',
              avatarUrl: '/assets/public/avatar-bob.png',
              tier,
              ...(tier === 'vip' ? { vipExpireAt: '2027-12-31T23:59:59Z' } : {}),
            },
    };
  }

  function jsonRes(status: number, body: unknown) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  }

  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const url = new URL(input);
    const { pathname, searchParams } = url;
    const authHeader = init?.headers?.Authorization ?? '';
    const bearer = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7)
      : null;

    const authRecord = bearer ? state.accessTokens.get(bearer) : undefined;
    const checkAuth = () => {
      if (!authRecord) {
        return jsonRes(401, {
          error: { code: 'UNAUTHORIZED', message: '缺少有效登录凭证' },
        });
      }
      if (authRecord.expired) {
        return jsonRes(401, {
          error: { code: 'TOKEN_EXPIRED', message: '访问令牌已过期' },
        });
      }
      return null;
    };

    if (method === 'GET' && pathname === '/api/v1/playlets') {
      const category = searchParams.get('category') ?? '';
      const keyword = (searchParams.get('keyword') ?? '').toLowerCase();
      const page = Number(searchParams.get('page') ?? '1');
      const pageSize = Number(searchParams.get('pageSize') ?? '10');
      let list = SAMPLE_PLAYLETS;
      if (category && category !== 'all') {
        list = list.filter((p) => p.category === category);
      }
      if (keyword) {
        list = list.filter((p) => p.title.toLowerCase().includes(keyword));
      }
      const start = (page - 1) * pageSize;
      const items = list.slice(start, start + pageSize);
      return jsonRes(200, {
        banners:
          page === 1 && !category && !keyword
            ? SAMPLE_PLAYLETS.slice(0, 3).map((p) => ({
                id: p.id,
                title: p.title,
                bannerUrl: p.bannerUrl ?? p.coverUrl,
              }))
            : [],
        items,
        page,
        pageSize,
        total: list.length,
        hasMore: start + items.length < list.length,
      });
    }

    const detailMatch = pathname.match(/^\/api\/v1\/playlets\/([^/]+)$/);
    if (method === 'GET' && detailMatch) {
      const playlet = SAMPLE_PLAYLETS.find((p) => p.id === detailMatch[1]);
      if (!playlet) {
        return jsonRes(404, {
          error: { code: 'NOT_FOUND', message: '该剧集已下架或不存在' },
        });
      }
      const episodes = Array.from({ length: 20 }, (_, i) => {
        const epNum = i + 1;
        const isVip = epNum > 5;
        const videoPolicy: 'public' | 'private' = isVip ? 'private' : 'public';
        return {
          playletId: playlet.id,
          episodeNumber: epNum,
          title: `第 ${epNum} 集：${isVip ? 'VIP 专享' : '免费试看'}`,
          durationSec: 90,
          isVip,
          videoPolicy,
          videoUrl: `/assets/video/${videoPolicy}/${playlet.id}/ep-${epNum}.mp4`,
          previewImageUrl: playlet.coverUrl,
        };
      });
      const isFavorited =
        authRecord && !authRecord.expired
          ? Boolean(state.favorites.get(authRecord.username)?.has(playlet.id))
          : false;
      return jsonRes(200, { playlet, episodes, isFavorited });
    }

    if (method === 'POST' && pathname === '/api/v1/auth/login') {
      const body = JSON.parse(init?.body ?? '{}') as {
        username?: string;
        password?: string;
      };
      if (
        (body.username === 'alice' || body.username === 'bob') &&
        body.password === 'playlet123'
      ) {
        return jsonRes(200, makeSession(body.username));
      }
      return jsonRes(401, {
        error: { code: 'INVALID_CREDENTIALS', message: '账号或密码错误' },
      });
    }

    if (method === 'POST' && pathname === '/api/v1/auth/refresh') {
      state.refreshCallCount += 1;
      const body = JSON.parse(init?.body ?? '{}') as { refreshToken?: string };
      const rec = body.refreshToken
        ? state.refreshTokens.get(body.refreshToken)
        : undefined;
      if (!rec || rec.expired) {
        return jsonRes(401, {
          error: { code: 'REFRESH_EXPIRED', message: '刷新令牌已失效' },
        });
      }
      state.refreshTokens.delete(body.refreshToken!);
      return jsonRes(200, makeSession(rec.username as 'alice' | 'bob'));
    }

    if (method === 'POST' && pathname === '/api/v1/auth/logout') {
      if (bearer) state.accessTokens.delete(bearer);
      return jsonRes(200, { revoked: true });
    }

    if (method === 'GET' && pathname === '/api/v1/me/profile') {
      const err = checkAuth();
      if (err) return err;
      const tier = getEffectiveTier(authRecord!.username);
      return jsonRes(
        200,
        authRecord!.username === 'alice'
          ? {
              userId: 'u_alice',
              username: 'alice',
              nickname: '爱丽丝（VIP）',
              avatarUrl: '/assets/public/avatar-alice.png',
              tier,
              vipExpireAt: '2027-12-31T23:59:59Z',
            }
          : {
              userId: 'u_bob',
              username: 'bob',
              nickname: '鲍勃（普通用户）',
              avatarUrl: '/assets/public/avatar-bob.png',
              tier,
              ...(tier === 'vip' ? { vipExpireAt: '2027-12-31T23:59:59Z' } : {}),
            },
      );
    }

    if (method === 'GET' && pathname === '/api/v1/me/favorites') {
      const err = checkAuth();
      if (err) return err;
      const favIds = Array.from(state.favorites.get(authRecord!.username) ?? []);
      return jsonRes(200, {
        items: favIds.map((pid) => ({
          playletId: pid,
          createdAt: '2026-11-25T00:00:00Z',
          playlet: SAMPLE_PLAYLETS.find((p) => p.id === pid) ?? SAMPLE_PLAYLETS[0],
        })),
      });
    }

    const favMatch = pathname.match(/^\/api\/v1\/me\/favorites\/([^/]+)$/);
    if (favMatch && (method === 'POST' || method === 'DELETE')) {
      const err = checkAuth();
      if (err) return err;
      const set = state.favorites.get(authRecord!.username) ?? new Set();
      state.favorites.set(authRecord!.username, set);
      if (method === 'POST') {
        set.add(favMatch[1]);
        return jsonRes(200, { playletId: favMatch[1], isFavorited: true });
      }
      set.delete(favMatch[1]);
      return jsonRes(200, { playletId: favMatch[1], isFavorited: false });
    }

    if (method === 'GET' && pathname === '/api/v1/me/vip-posters') {
      const err = checkAuth();
      if (err) return err;
      if (getEffectiveTier(authRecord!.username) !== 'vip') {
        return jsonRes(403, {
          error: { code: 'VIP_REQUIRED', message: '升级 VIP 解锁私密高清海报画廊' },
        });
      }
      return jsonRes(200, { posters: SAMPLE_VIP_POSTERS });
    }

    if (method === 'GET' && pathname === '/api/v1/payment/products') {
      return jsonRes(200, { products: SAMPLE_PAYMENT_PRODUCTS });
    }

    if (method === 'POST' && pathname === '/api/v1/payment/orders') {
      const err = checkAuth();
      if (err) return err;
      const body = JSON.parse(init?.body ?? '{}') as {
        skuId?: string;
        idempotencyKey?: string;
        playletId?: string;
        episode?: number;
      };
      const product = SAMPLE_PAYMENT_PRODUCTS.find((p) => p.skuId === body.skuId);
      if (!product) {
        return jsonRes(400, {
          error: { code: 'INVALID_SKU', message: '无效的商品 SKU' },
        });
      }
      const userId = getUserId(authRecord!.username);
      const idempotencyKey = (body.idempotencyKey ?? '').trim();
      if (idempotencyKey) {
        const existingId = state.ordersByIdempotency.get(`${userId}:${idempotencyKey}`);
        if (existingId) {
          const existing = state.paymentOrders.get(existingId);
          if (existing) {
            return jsonRes(200, { ...existing, order: existing });
          }
        }
      }
      state.orderSeq += 1;
      const order = {
        orderId: `ord_test_${state.orderSeq}`,
        idempotencyKey,
        skuId: product.skuId,
        userId,
        amountCents: product.amountCents,
        currency: product.currency,
        status: 'PENDING' as const,
        ...(body.playletId !== undefined ? { playletId: body.playletId } : {}),
        ...(body.episode !== undefined ? { episode: body.episode } : {}),
        createdAt: '2026-11-26T00:00:00Z',
      };
      state.paymentOrders.set(order.orderId, order);
      if (idempotencyKey) {
        state.ordersByIdempotency.set(`${userId}:${idempotencyKey}`, order.orderId);
      }
      return jsonRes(201, { ...order, order });
    }

    if (method === 'POST' && pathname === '/api/v1/payment/verify') {
      const err = checkAuth();
      if (err) return err;
      const body = JSON.parse(init?.body ?? '{}') as {
        orderId?: string;
        receiptToken?: string;
        platform?: string;
      };
      const order = body.orderId ? state.paymentOrders.get(body.orderId) : undefined;
      if (!order) {
        return jsonRes(404, {
          error: { code: 'ORDER_NOT_FOUND', message: '订单不存在' },
        });
      }
      const userId = getUserId(authRecord!.username);
      if (order.userId !== userId) {
        return jsonRes(403, {
          error: { code: 'FORBIDDEN', message: '无权核验其他用户的订单' },
        });
      }
      if (!body.receiptToken || body.receiptToken === 'INVALID_RECEIPT') {
        return jsonRes(400, {
          error: { code: 'INVALID_RECEIPT', message: '支付凭证无效' },
        });
      }
      order.status = 'FULFILLED';
      if (order.skuId.startsWith('vip_')) {
        state.userUpgradedVip.add(userId);
      } else if (
        order.skuId === 'episode_unlock' &&
        order.playletId &&
        order.episode !== undefined
      ) {
        if (!state.userUnlockedEpisodes.has(userId)) {
          state.userUnlockedEpisodes.set(userId, new Set());
        }
        state.userUnlockedEpisodes
          .get(userId)!
          .add(`${order.playletId}:ep-${order.episode}`);
      }
      const effectiveTier = getEffectiveTier(authRecord!.username);
      const unlockedEpisodes = Array.from(
        state.userUnlockedEpisodes.get(userId) ?? [],
      );
      return jsonRes(200, {
        ok: true,
        order,
        effectiveTier,
        unlockedEpisodes,
        vipUnlocked: effectiveTier === 'vip',
      });
    }

    if (method === 'GET' && pathname === '/api/v1/payment/orders') {
      const err = checkAuth();
      if (err) return err;
      const userId = getUserId(authRecord!.username);
      const orders = Array.from(state.paymentOrders.values()).filter(
        (o) => o.userId === userId,
      );
      return jsonRes(200, { orders });
    }

    if (method === 'GET' && pathname === '/api/v1/releases/vip-campaign/manifest') {
      const platform = searchParams.get('platform') ?? 'ios';
      const realSha = sha256Hex(SAMPLE_BUNDLE_SOURCE);
      const realSig = hmacSha256Hex(
        VIP_CAMPAIGN_SIGNING_SECRET,
        `vip-campaign:1.0.0:${platform}:${realSha}`,
      );
      return jsonRes(200, {
        moduleName: 'vip-campaign',
        version: '1.0.0',
        platform,
        bundleUrl: `/releases/vip-campaign/${platform}/1.0.0/vip-campaign.bundle.js`,
        sha256: state.campaignMode === 'tampered_hash' ? '0'.repeat(64) : realSha,
        signature:
          state.campaignMode === 'invalid_signature'
            ? 'invalid-sig-deadbeef'
            : realSig,
        minHostVersion: '1.0.0',
        campaignTitle: '暑期短剧 VIP 狂欢季',
        featuredPlayletIds: ['pl-1001', 'pl-1002'],
      });
    }

    if (method === 'GET' && pathname.startsWith('/releases/vip-campaign/')) {
      const body =
        state.campaignMode === 'tampered_hash'
          ? `${SAMPLE_BUNDLE_SOURCE}\n// TAMPERED`
          : SAMPLE_BUNDLE_SOURCE;
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        text: async () => body,
      };
    }

    if (method === 'GET' && pathname === '/api/v1/config') {
      return jsonRes(200, {
        configVersion: '2026.11.25-r2',
        features: {
          theaterBannerEnabled: true,
          vipCampaignEnabled: true,
          maxPageSize: 10,
        },
        updatedAt: '2026-11-25T10:00:00Z',
      });
    }

    if (method === 'GET' && pathname === '/api/v1/upgrade/check') {
      if (state.upgradeMode === 'force') {
        return jsonRes(200, {
          latestVersion: '2.0.0',
          minSupportedVersion: '2.0.0',
          forceUpgrade: true,
          releaseNotes: '包含核心安全协议升级，请立即更新至 2.0.0。',
          storeUrl: 'https://apps.apple.com/app/id000000001',
        });
      }
      return jsonRes(200, {
        latestVersion: '1.2.0',
        minSupportedVersion: '1.0.0',
        forceUpgrade: false,
        releaseNotes: '新增剧集倍速模拟预览与 VIP 画廊优化。',
        storeUrl: 'https://apps.apple.com/app/id000000001',
      });
    }

    if (method === 'POST' && pathname === '/v1/logs') {
      const payload = JSON.parse(init?.body ?? '{}');
      state.otlpReports.push(payload);
      return jsonRes(200, { reportId: 'otlp_test_1', receivedCount: 2 });
    }

    if (method === 'POST' && pathname === '/v1/metrics') {
      const payload = JSON.parse(init?.body ?? '{}');
      state.otlpMetricsReports.push(payload);
      return jsonRes(202, {
        ok: true,
        reportId: `otlp_m_test_${state.otlpMetricsReports.length}`,
        acceptedMetricsCount: 4,
      });
    }

    if (method === 'POST' && pathname === '/api/v1/test/expire-access-token') {
      for (const rec of state.accessTokens.values()) {
        rec.expired = true;
      }
      return jsonRes(200, { expiredAccessTokens: state.accessTokens.size });
    }

    return jsonRes(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
  };

  return { fetchImpl, state };
}

// ============================================================================
// 1. API Client & Single-Flight 401 Silent Refresh Tests
// ============================================================================

describe('PlayletApiClient single-flight 401 token refresh', () => {
  it('coalesces concurrent 401 TOKEN_EXPIRED responses into ONE /auth/refresh and replays queued requests', async () => {
    const harness = createMockFetchHarness();
    let currentAccess: string | null = null;
    let currentRefresh: string | null = null;
    const onExpired = jest.fn();

    const client = new PlayletApiClient({
      fetchImpl: harness.fetchImpl,
      tokenProvider: {
        getAccessToken: () => currentAccess,
        getRefreshToken: () => currentRefresh,
        onTokensRefreshed: (s) => {
          currentAccess = s.accessToken;
          currentRefresh = s.refreshToken;
        },
        onAuthExpired: onExpired,
      },
    });

    const session = await client.login('alice', 'playlet123');
    currentAccess = session.accessToken;
    currentRefresh = session.refreshToken;

    // Expire current accessToken on server
    await client.expireAccessToken('alice');

    // Fire 3 concurrent protected requests
    const [profile, favs, posters] = await Promise.all([
      client.fetchProfile(),
      client.fetchFavorites(),
      client.fetchVipPosters(),
    ]);

    expect(profile.userId).toBe('u_alice');
    expect(favs.items).toHaveLength(1);
    expect(posters.posters).toHaveLength(2);
    expect(harness.state.refreshCallCount).toBe(1);
    expect(client.getRefreshCount()).toBe(1);
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('triggers clean logout callback when /auth/refresh fails with 401 REFRESH_EXPIRED', async () => {
    const harness = createMockFetchHarness();
    let currentAccess: string | null = null;
    let currentRefresh: string | null = null;
    const onExpired = jest.fn(() => {
      currentAccess = null;
      currentRefresh = null;
    });

    const client = new PlayletApiClient({
      fetchImpl: harness.fetchImpl,
      tokenProvider: {
        getAccessToken: () => currentAccess,
        getRefreshToken: () => currentRefresh,
        onTokensRefreshed: (s) => {
          currentAccess = s.accessToken;
          currentRefresh = s.refreshToken;
        },
        onAuthExpired: onExpired,
      },
    });

    const session = await client.login('alice', 'playlet123');
    currentAccess = session.accessToken;
    currentRefresh = session.refreshToken;

    // Expire both access and refresh tokens
    for (const rec of harness.state.accessTokens.values()) rec.expired = true;
    for (const rec of harness.state.refreshTokens.values()) rec.expired = true;

    await expect(client.fetchFavorites()).rejects.toThrow(PlayletApiError);
    expect(onExpired).toHaveBeenCalledWith('REFRESH_EXPIRED');
    expect(currentAccess).toBeNull();
  });
});

// ============================================================================
// 2. Scoped Storage Zero Cross-Account Leakage Tests
// ============================================================================

describe('ScopedUserStorage zero cross-account leakage', () => {
  it('strictly isolates watch progress and favorites cache between alice, bob, and anonymous', () => {
    const storage = new ScopedUserStorage();

    // Anonymous cannot persist watch progress
    expect(
      storage.setWatchProgress({
        playletId: 'pl-1001',
        episodeNumber: 3,
        positionSec: 25,
        updatedAt: 1000,
      }),
    ).toBe(false);
    expect(storage.getWatchProgress('pl-1001')).toBeNull();

    // Alice saves progress & favorites
    const aliceEpoch = storage.activateUser('u_alice');
    storage.setWatchProgress({
      playletId: 'pl-1001',
      episodeNumber: 10,
      positionSec: 45,
      updatedAt: 2000,
    });
    storage.setFavoritesCache(['pl-1001', 'pl-1002']);

    expect(storage.getWatchProgress('pl-1001')?.episodeNumber).toBe(10);
    expect(storage.getFavoritesCache()).toEqual(['pl-1001', 'pl-1002']);

    // Switch to Bob: epoch increments & ZERO alice data is visible
    const bobEpoch = storage.activateUser('u_bob');
    expect(bobEpoch).toBeGreaterThan(aliceEpoch);
    expect(storage.getWatchProgress('pl-1001')).toBeNull();
    expect(storage.getFavoritesCache()).toEqual([]);

    // Bob saves his own progress
    storage.setWatchProgress({
      playletId: 'pl-1001',
      episodeNumber: 2,
      positionSec: 15,
      updatedAt: 3000,
    });
    expect(storage.getWatchProgress('pl-1001')?.episodeNumber).toBe(2);

    // Logout: anonymous sees nothing and epoch increments again
    const logoutEpoch = storage.deactivateUser(false);
    expect(logoutEpoch).toBeGreaterThan(bobEpoch);
    expect(storage.getWatchProgress('pl-1001')).toBeNull();
    expect(storage.getFavoritesCache()).toEqual([]);
  });
});

// ============================================================================
// 3. DeepLink Parser & Single-Consumption Inbox Tests
// ============================================================================

describe('DeepLink parser & single-consumption inbox', () => {
  it('parses valid DeepLink URIs and clamps invalid episode numbers to 1', () => {
    expect(parsePlayletDeepLink('playletstore://playlet/pl-1001?episode=4')).toEqual({
      ok: true,
      uri: 'playletstore://playlet/pl-1001?episode=4',
      playletId: 'pl-1001',
      episode: 4,
      clamped: false,
    });

    expect(
      parsePlayletDeepLink('playletstore://playlet/pl-1001?episode=99', 20),
    ).toEqual({
      ok: true,
      uri: 'playletstore://playlet/pl-1001?episode=99',
      playletId: 'pl-1001',
      episode: 1,
      clamped: true,
    });

    expect(
      parsePlayletDeepLink('playletstore://playlet/pl-1001?episode=-2', 20),
    ).toEqual({
      ok: true,
      uri: 'playletstore://playlet/pl-1001?episode=-2',
      playletId: 'pl-1001',
      episode: 1,
      clamped: true,
    });

    expect(parsePlayletDeepLink('https://example.com/playlet/pl-1001')).toEqual({
      ok: false,
      uri: 'https://example.com/playlet/pl-1001',
      reason: 'INVALID_SCHEME',
    });
  });

  it('consumes each DeepLink eventId strictly once', () => {
    const inbox = new DeepLinkInbox();
    const first = inbox.consume(
      'evt-1',
      'playletstore://playlet/pl-1001?episode=4',
    );
    const second = inbox.consume(
      'evt-1',
      'playletstore://playlet/pl-1001?episode=4',
    );
    expect(first?.ok).toBe(true);
    expect(second).toBeNull();
  });
});

// ============================================================================
// 4. Remote VIP Campaign SHA-256 / Signature Verification & Auto-Rollback Tests
// ============================================================================

describe('VipCampaignLoader SHA-256/signature verification & LKG rollback', () => {
  it('blocks tampered hash and invalid signature when no LKG exists, and auto-rolls back to LKG when present', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    // Case 1: Tampered hash without LKG -> blocked
    const freshLoader = new VipCampaignLoader();
    harness.state.campaignMode = 'tampered_hash';
    const blockedHash = await freshLoader.load(api, 'ios');
    expect(blockedHash.status).toBe('blocked');
    if (blockedHash.status === 'blocked') {
      expect(blockedHash.errorCode).toBe('ERR_SHA256_MISMATCH');
    }

    // Case 2: Invalid signature without LKG -> blocked
    harness.state.campaignMode = 'invalid_signature';
    const blockedSig = await freshLoader.load(api, 'ios');
    expect(blockedSig.status).toBe('blocked');
    if (blockedSig.status === 'blocked') {
      expect(blockedSig.errorCode).toBe('ERR_INVALID_SIGNATURE');
    }

    // Case 3: Normal load succeeds and establishes LKG v1.0.0
    harness.state.campaignMode = 'normal';
    const loaded = await freshLoader.load(api, 'ios');
    expect(loaded.status).toBe('loaded');
    expect(freshLoader.getLastKnownGood()?.manifest.version).toBe('1.0.0');

    // Case 4: Subsequent tampered hash automatically rolls back to LKG v1.0.0
    harness.state.campaignMode = 'tampered_hash';
    const rolledBack = await freshLoader.load(api, 'ios');
    expect(rolledBack.status).toBe('rolled_back');
    if (rolledBack.status === 'rolled_back') {
      expect(rolledBack.errorCode).toBe('ERR_SHA256_MISMATCH');
      expect(rolledBack.release.manifest.version).toBe('1.0.0');
    }
  });
});

// ============================================================================
// 5. Screen Rendering & Interaction Tests (P1, P2, P4, P6 + Full App)
// ============================================================================

describe('PlayletStore UI screens & end-to-end interactions', () => {
  it('TheaterFeedScreen renders banners, 5 category tabs, playlet cards, and offline banner', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });
    const onSelect = jest.fn();

    const { getByTestId, findByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <TheaterFeedScreen onSelectPlaylet={onSelect} onOpenLogin={jest.fn()} />
      </PlayletStoreProvider>,
    );

    expect(await findByTestId('playlet-card-pl-1001')).toBeTruthy();
    expect(getByTestId('theater-banner-pl-1001')).toBeTruthy();
    expect(getByTestId('category-tab-all')).toBeTruthy();
    expect(getByTestId('category-tab-suspense')).toBeTruthy();

    fireEvent.press(getByTestId('playlet-card-pl-1001'));
    expect(onSelect).toHaveBeenCalledWith('pl-1001', 1);

    // Offline banner renders when offline
    const offlineView = render(
      <PlayletStoreProvider apiClient={api} initialOnline={false}>
        <TheaterFeedScreen onSelectPlaylet={onSelect} onOpenLogin={jest.fn()} />
      </PlayletStoreProvider>,
    );
    expect(await offlineView.findByTestId('theater-offline-banner')).toBeTruthy();
  });

  it('PlayletDetailScreen renders 1-20 episodes, VIP lock for anonymous, seek +15s, and copy DeepLink', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });
    const onRequireLogin = jest.fn();

    const { getByTestId, findByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <PlayletDetailScreen
          playletId="pl-1001"
          initialEpisode={1}
          onBack={jest.fn()}
          onRequireLogin={onRequireLogin}
          onOpenVipCampaign={jest.fn()}
        />
      </PlayletStoreProvider>,
    );

    expect(await findByTestId('episode-cell-20')).toBeTruthy();
    expect(getByTestId('player-time-text').props.children.join('')).toContain(
      '00:00 / 01:30',
    );

    // Seek +15s on free episode 1
    fireEvent.press(getByTestId('player-seek-15s-btn'));
    expect(getByTestId('player-time-text').props.children.join('')).toContain(
      '00:15 / 01:30',
    );

    // Copy DeepLink
    fireEvent.press(getByTestId('detail-copy-deeplink-btn'));
    expect(getByTestId('copied-deeplink-box')).toBeTruthy();

    // Select VIP episode 6 while anonymous -> shows VIP lock overlay
    fireEvent.press(getByTestId('episode-cell-6'));
    expect(getByTestId('vip-lock-anonymous')).toBeTruthy();

    // Clicking Favorite while anonymous intercepts to login
    fireEvent.press(getByTestId('detail-favorite-btn'));
    expect(onRequireLogin).toHaveBeenCalledTimes(1);
  });

  it('ProfileScreen enforces zero cross-account leakage when switching alice -> bob and logging out', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreApp apiClient={api} initialTab="profile" />,
    );

    // Starts in guest state
    expect(getByTestId('profile-guest-screen')).toBeTruthy();
    fireEvent.press(getByTestId('profile-guest-login-btn'));

    // Quick login Alice (VIP)
    fireEvent.press(await findByTestId('quick-login-alice'));
    expect(await findByTestId('profile-authenticated-screen')).toBeTruthy();
    expect(await findByTestId('profile-favorite-item-pl-1001')).toBeTruthy();
    expect(await findByTestId('vip-posters-grid')).toBeTruthy();

    // Switch account to Bob (Standard)
    fireEvent.press(getByTestId('profile-switch-account-btn'));
    await waitFor(() => {
      expect(getByTestId('profile-user-id').props.children.join('')).toContain(
        'u_bob',
      );
    });

    // Zero cross-account leakage: alice's favorite & VIP posters are completely gone
    expect(queryByTestId('profile-favorite-item-pl-1001')).toBeNull();
    expect(queryByTestId('vip-posters-grid')).toBeNull();
    expect(await findByTestId('vip-posters-locked')).toBeTruthy();
    expect(await findByTestId('profile-favorite-item-pl-1003')).toBeTruthy();

    // Logout reverts to guest state
    fireEvent.press(getByTestId('profile-logout-btn'));
    expect(await findByTestId('profile-guest-screen')).toBeTruthy();
  });

  it('SettingsDiagnosticsScreen renders permissions, remote config, upgrade modal, sanitized Session Lite snapshot (zero plaintext tokens), and OTLP report', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, findByTestId, toJSON } = render(
      <PlayletStoreProvider apiClient={api}>
        <SettingsDiagnosticsScreen />
      </PlayletStoreProvider>,
    );

    // Permissions: camera denied -> granted -> blocked -> OS settings -> granted
    expect(getByTestId('permission-status-camera').props.children).toBe('denied');
    fireEvent.press(getByTestId('permission-action-camera'));
    expect(getByTestId('permission-status-camera').props.children).toBe('granted');
    fireEvent.press(getByTestId('permission-action-camera'));
    expect(getByTestId('permission-status-camera').props.children).toBe('blocked');
    fireEvent.press(getByTestId('permission-action-camera'));
    expect(getByTestId('permission-status-camera').props.children).toBe('granted');

    // Remote Config refresh
    fireEvent.press(getByTestId('settings-refresh-config-btn'));
    await waitFor(() => {
      expect(getByTestId('config-version-text').props.children.join('')).toContain(
        '2026.11.25-r2',
      );
    });

    // Upgrade check (optional modal)
    fireEvent.press(getByTestId('settings-check-upgrade-btn'));
    expect(await findByTestId('upgrade-policy-modal')).toBeTruthy();
    fireEvent.press(getByTestId('upgrade-later-btn'));

    // OTLP diagnostic report
    fireEvent.press(getByTestId('settings-report-otlp-btn'));
    expect(await findByTestId('otlp-report-receipt')).toBeTruthy();

    // Verify ZERO plaintext token leakage in rendered tree
    const serialized = JSON.stringify(toJSON());
    expect(serialized).not.toContain('at_alice_');
    expect(serialized).not.toContain('rt_alice_');
    expect(serialized).toContain('hasAccessToken');
  });

  it('FRIC-020: SafeAreaContainer uses real SafeAreaProvider insets and falls back gracefully per platform', () => {
    // Pure inset resolution checks
    expect(resolveSafeAreaInsets('ios', { top: 59, bottom: 34 })).toEqual({
      top: 59,
      bottom: 34,
    });
    expect(resolveSafeAreaInsets('android', { top: 0, bottom: 0 })).toEqual({
      top: 0,
      bottom: 0,
    });
    expect(resolveSafeAreaInsets('android', { top: 28, bottom: 48 })).toEqual({
      top: 28,
      bottom: 48,
    });
    expect(resolveSafeAreaInsets('ios', null)).toEqual({ top: 54, bottom: 20 });
    expect(resolveSafeAreaInsets('harmony', { top: 0, bottom: 0 })).toEqual({
      top: 44,
      bottom: 16,
    });

    // Rendered inside SafeAreaProvider with real non-zero metrics
    const { getByTestId } = render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 47, bottom: 34, left: 0, right: 0 },
        }}
      >
        <SafeAreaContainer
          testID="safe-area-box"
          edges={['top', 'bottom']}
          backgroundColor="#FFFFFF"
        />
      </SafeAreaProvider>,
    );
    const flat = StyleSheet.flatten(getByTestId('safe-area-box').props.style);
    expect(flat.paddingTop).toBe(47);
    expect(flat.paddingBottom).toBe(34);
    expect(flat.backgroundColor).toBe('#FFFFFF');
  });

  it('P2 ControlledVideoPlayer renders and supports play/pause, seek, rate toggle, and next episode with VIP lock gating', async () => {
    expect(
      resolvePlayletVideoUrl('/assets/video/public/pl-1001/ep-1.mp4'),
    ).toBe('http://127.0.0.1:18080/assets/video/public/pl-1001/ep-1.mp4');
    expect(
      resolvePlayletVideoUrl(
        '/assets/video/private/pl-1001/ep-6.mp4',
        'http://127.0.0.1:19999/',
      ),
    ).toBe('http://127.0.0.1:19999/assets/video/private/pl-1001/ep-6.mp4');

    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, findByTestId, queryByTestId, getByText } = render(
      <PlayletStoreProvider apiClient={api}>
        <PlayletDetailScreen
          playletId="pl-1001"
          initialEpisode={1}
          onBack={jest.fn()}
          onRequireLogin={jest.fn()}
          onOpenVipCampaign={jest.fn()}
        />
      </PlayletStoreProvider>,
    );

    // ControlledVideoPlayer mounts for free episode 1
    expect(await findByTestId('playlet-video-player')).toBeTruthy();

    // Play / Pause toggle
    fireEvent.press(getByTestId('playlet-video-player-play-toggle'));
    expect(getByText('暂停')).toBeTruthy();
    fireEvent.press(getByTestId('playlet-video-player-play-toggle'));
    expect(getByText('播放')).toBeTruthy();

    // Seek forward (+10s) and back (-10s)
    fireEvent.press(getByTestId('playlet-video-player-seek-forward'));
    expect(getByTestId('player-time-text').props.children.join('')).toContain(
      '00:10 / 01:30',
    );
    fireEvent.press(getByTestId('playlet-video-player-seek-back'));
    expect(getByTestId('player-time-text').props.children.join('')).toContain(
      '00:00 / 01:30',
    );

    // Rate toggle cycles 1.0x -> 1.25x
    expect(getByText('1.0x')).toBeTruthy();
    fireEvent.press(getByTestId('playlet-video-player-rate'));
    expect(getByText('1.25x')).toBeTruthy();

    // Next episode switches ep 1 -> ep 2
    fireEvent.press(getByTestId('playlet-video-player-next'));
    expect(getByText('暗夜追凶 · 第 2 集')).toBeTruthy();

    // Advancing from ep 5 to VIP ep 6 while anonymous respects VIP lock
    fireEvent.press(getByTestId('episode-cell-5'));
    expect(getByText('暗夜追凶 · 第 5 集')).toBeTruthy();
    fireEvent.press(getByTestId('playlet-video-player-next'));
    expect(getByTestId('vip-lock-anonymous')).toBeTruthy();
    expect(queryByTestId('playlet-video-player')).toBeNull();
  });

  it('P2 ControlledVideoPlayer resets private VIP playback cleanly when switching alice -> bob', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    function AccountSwitchHarness() {
      const { login, switchAccount } = usePlayletStore();
      return (
        <>
          <Pressable
            testID="test-login-alice-btn"
            onPress={() => {
              void login('alice', 'playlet123');
            }}
          >
            <Text>login-alice</Text>
          </Pressable>
          <Pressable
            testID="test-switch-bob-btn"
            onPress={() => {
              void switchAccount('bob', 'playlet123');
            }}
          >
            <Text>switch-bob</Text>
          </Pressable>
          <PlayletDetailScreen
            playletId="pl-1001"
            initialEpisode={6}
            onBack={jest.fn()}
            onRequireLogin={jest.fn()}
            onOpenVipCampaign={jest.fn()}
          />
        </>
      );
    }

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <AccountSwitchHarness />
      </PlayletStoreProvider>,
    );

    // Initially anonymous on VIP episode 6 -> locked
    expect(await findByTestId('vip-lock-anonymous')).toBeTruthy();
    expect(queryByTestId('playlet-video-player')).toBeNull();

    // Log in as Alice (VIP) -> private ControlledVideoPlayer renders & seeks
    fireEvent.press(getByTestId('test-login-alice-btn'));
    expect(await findByTestId('playlet-video-player')).toBeTruthy();
    expect(
      getByTestId('playlet-video-player-badge').props.children.props.children,
    ).toContain('VIP 私密流');

    fireEvent.press(getByTestId('playlet-video-player-seek-forward'));
    expect(getByTestId('player-time-text').props.children.join('')).toContain(
      '00:10 / 01:30',
    );

    // Switch Alice -> Bob (Standard) -> private player immediately resets to VIP lock & progress resets to 00:00
    fireEvent.press(getByTestId('test-switch-bob-btn'));
    expect(await findByTestId('vip-lock-standard')).toBeTruthy();
    expect(queryByTestId('playlet-video-player')).toBeNull();
    expect(getByTestId('player-time-text').props.children.join('')).toContain(
      '00:00 / 01:30',
    );
    expect(queryByTestId('saved-progress-badge')).toBeNull();
  });

  it('P3 Payment: bob tapping purchase-vip-monthly-btn upgrades to VIP and unlocks episode 6 immediately', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    function BobDetailHarness() {
      const { login, user, paymentOrders } = usePlayletStore();
      return (
        <>
          <Pressable
            testID="test-login-bob-btn"
            onPress={() => {
              void login('bob', 'playlet123');
            }}
          >
            <Text>login-bob</Text>
          </Pressable>
          <Text testID="test-user-tier">{user?.tier ?? 'anonymous'}</Text>
          <Text testID="test-orders-count">{paymentOrders.length}</Text>
          <PlayletDetailScreen
            playletId="pl-1001"
            initialEpisode={6}
            onBack={jest.fn()}
            onRequireLogin={jest.fn()}
            onOpenVipCampaign={jest.fn()}
          />
        </>
      );
    }

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <BobDetailHarness />
      </PlayletStoreProvider>,
    );

    // Log in as Bob (standard) -> episode 6 is VIP-locked with purchase buttons
    fireEvent.press(getByTestId('test-login-bob-btn'));
    expect(await findByTestId('vip-lock-standard')).toBeTruthy();
    expect(getByTestId('purchase-vip-monthly-btn')).toBeTruthy();
    expect(getByTestId('purchase-episode-unlock-btn')).toBeTruthy();
    expect(queryByTestId('playlet-video-player')).toBeNull();

    // Tap VIP monthly purchase -> upgrades bob to VIP and immediately unlocks episode 6
    fireEvent.press(getByTestId('purchase-vip-monthly-btn'));
    expect(await findByTestId('playlet-video-player')).toBeTruthy();
    expect(queryByTestId('vip-lock-standard')).toBeNull();
    await waitFor(() => {
      expect(getByTestId('test-user-tier').props.children).toBe('vip');
      expect(getByTestId('test-orders-count').props.children).toBe(1);
    });
  });

  it('P3 Payment: episode_unlock unlocks ONLY the purchased episode while other VIP episodes stay locked, and account switch clears orders/unlocks cleanly', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    function EpisodeUnlockAndSwitchHarness() {
      const { login, switchAccount, unlockedEpisodes, paymentOrders } =
        usePlayletStore();
      return (
        <>
          <Pressable
            testID="test-login-bob-btn"
            onPress={() => {
              void login('bob', 'playlet123');
            }}
          >
            <Text>login-bob</Text>
          </Pressable>
          <Pressable
            testID="test-switch-alice-btn"
            onPress={() => {
              void switchAccount('alice', 'playlet123');
            }}
          >
            <Text>switch-alice</Text>
          </Pressable>
          <Text testID="test-unlocked-count">{unlockedEpisodes.length}</Text>
          <Text testID="test-orders-count">{paymentOrders.length}</Text>
          <PlayletDetailScreen
            playletId="pl-1001"
            initialEpisode={6}
            onBack={jest.fn()}
            onRequireLogin={jest.fn()}
            onOpenVipCampaign={jest.fn()}
          />
        </>
      );
    }

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <EpisodeUnlockAndSwitchHarness />
      </PlayletStoreProvider>,
    );

    fireEvent.press(getByTestId('test-login-bob-btn'));
    expect(await findByTestId('vip-lock-standard')).toBeTruthy();

    // Unlock ONLY episode 6
    fireEvent.press(getByTestId('purchase-episode-unlock-btn'));
    expect(await findByTestId('playlet-video-player')).toBeTruthy();
    expect(queryByTestId('vip-lock-standard')).toBeNull();
    await waitFor(() => {
      expect(getByTestId('test-unlocked-count').props.children).toBe(1);
      expect(getByTestId('test-orders-count').props.children).toBe(1);
    });

    // Episode 7 must still be VIP-locked for bob
    fireEvent.press(getByTestId('episode-cell-7'));
    expect(await findByTestId('vip-lock-standard')).toBeTruthy();
    expect(queryByTestId('playlet-video-player')).toBeNull();

    // Switching back to episode 6 plays immediately
    fireEvent.press(getByTestId('episode-cell-6'));
    expect(await findByTestId('playlet-video-player')).toBeTruthy();

    // Switch account bob -> alice: bob's orders & single-episode unlocks are cleared cleanly
    fireEvent.press(getByTestId('test-switch-alice-btn'));
    await waitFor(() => {
      expect(getByTestId('test-unlocked-count').props.children).toBe(0);
      expect(getByTestId('test-orders-count').props.children).toBe(0);
    });
  });

  it('P3 Payment: ProfileScreen shows VIP upgrade card for standard user, unlocks VIP gallery on purchase, and isolates purchase history across account switch', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreApp apiClient={api} initialTab="profile" />,
    );

    // Log in as Bob (standard)
    fireEvent.press(getByTestId('profile-guest-login-btn'));
    fireEvent.press(await findByTestId('quick-login-bob'));
    expect(await findByTestId('profile-authenticated-screen')).toBeTruthy();
    expect(await findByTestId('profile-upgrade-vip-btn')).toBeTruthy();
    expect(queryByTestId('profile-payment-orders-section')).toBeNull();
    expect(await findByTestId('vip-posters-locked')).toBeTruthy();

    // Upgrade Bob to VIP from ProfileScreen
    fireEvent.press(getByTestId('profile-upgrade-vip-btn'));
    expect(await findByTestId('vip-posters-grid')).toBeTruthy();
    expect(await findByTestId('profile-payment-orders-section')).toBeTruthy();
    expect(queryByTestId('profile-upgrade-vip-btn')).toBeNull();

    // Switch to Alice -> Bob's purchase history must NOT leak to Alice
    fireEvent.press(getByTestId('profile-switch-account-btn'));
    await waitFor(() => {
      expect(getByTestId('profile-user-id').props.children.join('')).toContain(
        'u_alice',
      );
    });
    expect(queryByTestId('profile-payment-orders-section')).toBeNull();
  });

  it('T3-1 OTLP Metrics: calculatePercentile, PerformanceMetricsCollector redaction, and SettingsDiagnosticsScreen perf dashboard reporting', async () => {
    // 1. Unit checks for calculatePercentile & PerformanceMetricsCollector
    expect(calculatePercentile([], 95)).toBe(0);
    expect(calculatePercentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(
      calculatePercentile(
        Array.from({ length: 100 }, (_, i) => i + 1),
        95,
      ),
    ).toBe(95);
    expect(
      calculatePercentile(
        Array.from({ length: 100 }, (_, i) => i + 1),
        99,
      ),
    ).toBe(99);

    const collector = new PerformanceMetricsCollector();
    collector.recordTti(350, {
      accessToken: 'at_secret_leak_check',
      password: 'secret_password_123',
    });
    collector.recordTtff(140, {
      authorization: 'Bearer at_secret_leak_check',
    });
    collector.recordApiLatency('/api/v1/playlets', 20, 200);
    collector.recordApiLatency('/api/v1/playlets', 80, 200);
    collector.recordApiLatency('/api/v1/playlets', 150, 200);

    const summary = collector.getSummary();
    expect(summary.ttiMs).toBe(350);
    expect(summary.ttffMs).toBe(140);
    expect(summary.ttffSamples).toBe(1);
    expect(summary.apiSampleCount).toBe(3);
    expect(summary.apiP50Ms).toBe(80);
    expect(summary.apiP95Ms).toBe(150);
    expect(summary.maxApiMs).toBe(150);

    const otlpPayload = collector.buildOtlpMetricsPayload(
      'playlet-store-mobile',
      {
        refreshToken: 'rt_secret_leak_check',
        platform: 'ios',
      },
    );
    const serializedPayload = JSON.stringify(otlpPayload);
    expect(serializedPayload).toContain('playlet.startup.tti_ms');
    expect(serializedPayload).toContain('playlet.video.ttff_ms');
    expect(serializedPayload).toContain('playlet.api.latency_p50_ms');
    expect(serializedPayload).toContain('playlet.api.latency_p95_ms');
    expect(serializedPayload).not.toContain('at_secret_leak_check');
    expect(serializedPayload).not.toContain('rt_secret_leak_check');
    expect(serializedPayload).not.toContain('secret_password_123');

    // 2. SettingsDiagnosticsScreen renders perf dashboard and reports OTLP metrics
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    function PerfSettingsHarness() {
      const { login, markTtiReady, recordVideoTtff } = usePlayletStore();
      return (
        <>
          <Pressable
            testID="test-seed-perf-btn"
            onPress={() => {
              markTtiReady(280);
              recordVideoTtff(125, { playletId: 'pl-1001' });
              void login('alice', 'playlet123');
            }}
          >
            <Text>seed-perf</Text>
          </Pressable>
          <SettingsDiagnosticsScreen />
        </>
      );
    }

    const { getByTestId, findByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <PerfSettingsHarness />
      </PlayletStoreProvider>,
    );

    expect(getByTestId('settings-perf-dashboard')).toBeTruthy();
    fireEvent.press(getByTestId('test-seed-perf-btn'));

    await waitFor(() => {
      expect(getByTestId('perf-metric-tti').props.children).toBe('280 ms');
      expect(getByTestId('perf-metric-ttff').props.children).toBe('125 ms');
      expect(Number(getByTestId('perf-metric-samples').props.children)).toBeGreaterThan(0);
    });

    fireEvent.press(getByTestId('report-otlp-metrics-btn'));
    expect(await findByTestId('otlp-metrics-receipt')).toBeTruthy();
    expect(harness.state.otlpMetricsReports).toHaveLength(1);

    const reportedSerialized = JSON.stringify(harness.state.otlpMetricsReports[0]);
    expect(reportedSerialized).toContain('playlet.startup.tti_ms');
    expect(reportedSerialized).toContain('playlet.video.ttff_ms');
    expect(reportedSerialized).toContain('playlet.api.latency_p95_ms');
    expect(reportedSerialized).not.toContain('at_alice_');
    expect(reportedSerialized).not.toContain('rt_alice_');
  });

  it('ControlledWebView: opens H5 JSBridge activity page from Settings and returns cleanly', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreApp apiClient={api} initialTab="settings" />,
    );

    expect(await findByTestId('open-h5-webview-btn')).toBeTruthy();
    fireEvent.press(getByTestId('open-h5-webview-btn'));

    expect(await findByTestId('playlet-webview-screen')).toBeTruthy();
    expect(getByTestId('controlled-webview-fallback')).toBeTruthy();

    fireEvent.press(getByTestId('webview-back-btn'));
    expect(queryByTestId('playlet-webview-screen')).toBeNull();
    expect(getByTestId('open-h5-webview-btn')).toBeTruthy();
  });

  it('LM-2 Privacy Consent Gate: initialConsentGranted={false} shows privacy-consent-modal, blocks GeTui push & analytics before acceptance, and activates both on accept', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, queryByTestId } = render(
      <PlayletStoreApp
        apiClient={api}
        initialTab="settings"
        initialConsentGranted={false}
      />,
    );

    // Privacy consent modal is displayed immediately
    expect(getByTestId('privacy-consent-modal')).toBeTruthy();
    expect(getByTestId('privacy-consent-accept-btn')).toBeTruthy();
    expect(getByTestId('privacy-consent-decline-btn')).toBeTruthy();

    // Before acceptance: GeTui push is NOT initialized and analytics has 0 tracked events
    expect(getByTestId('push-channel-status').props.children.join('')).toContain(
      'initialized: false',
    );
    expect(getByTestId('analytics-event-count').props.children).toBe(0);

    // Clicking decline keeps privacy modal and keeps push/analytics blocked
    fireEvent.press(getByTestId('privacy-consent-decline-btn'));
    await waitFor(() => {
      expect(getByTestId('privacy-consent-modal')).toBeTruthy();
      expect(getByTestId('push-channel-status').props.children.join('')).toContain(
        'initialized: false',
      );
      expect(getByTestId('analytics-event-count').props.children).toBe(0);
    });

    // Clicking accept dismisses modal and activates both GeTui push & analytics cleanly
    fireEvent.press(getByTestId('privacy-consent-accept-btn'));
    await waitFor(() => {
      expect(queryByTestId('privacy-consent-modal')).toBeNull();
      expect(getByTestId('push-channel-status').props.children.join('')).toContain(
        'initialized: true',
      );
      expect(
        Number(getByTestId('analytics-event-count').props.children),
      ).toBeGreaterThan(0);
    });
  });

  it('LM-2 Settings Commercial Panel: toggles zh-CN <-> en-US, renders deterministic A/B bucket, routes GeTui push click to pl-1001 ep 4, and disables push on revoke', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    const { getByTestId, findByTestId, queryByTestId } = render(
      <PlayletStoreApp apiClient={api} initialTab="settings" />,
    );

    expect(getByTestId('settings-commercial-capabilities-card')).toBeTruthy();

    // Initial zh-CN locale & CNY price
    expect(getByTestId('i18n-sample-title').props.children).toBe(
      '暗夜追凶 · VIP 月卡',
    );
    expect(getByTestId('i18n-formatted-price').props.children.join('')).toContain(
      'zh-CN',
    );
    expect(getByTestId('i18n-formatted-price').props.children.join('')).toContain(
      '19.90',
    );

    // Toggle locale -> en-US & USD price
    fireEvent.press(getByTestId('toggle-locale-btn'));
    expect(getByTestId('i18n-sample-title').props.children).toBe(
      'Night Chase · VIP Monthly',
    );
    expect(getByTestId('i18n-formatted-price').props.children.join('')).toContain(
      'en-US',
    );
    expect(getByTestId('i18n-formatted-price').props.children.join('')).toContain(
      '$19.90',
    );

    // Toggle back -> zh-CN
    fireEvent.press(getByTestId('toggle-locale-btn'));
    expect(getByTestId('i18n-sample-title').props.children).toBe(
      '暗夜追凶 · VIP 月卡',
    );

    // A/B experiment renders deterministic bucket for vip_cta_style
    const abText = getByTestId('ab-experiment-variant').props.children.join('');
    expect(abText).toContain('vip_cta_style:');
    expect(abText).toMatch(/(control|gold_highlight)/);
    expect(abText).toContain('bucket #');

    // Simulate GeTui push click -> routes straight to pl-1001 episode 4
    fireEvent.press(getByTestId('simulate-getui-push-btn'));
    expect(await findByTestId('playlet-detail-screen')).toBeTruthy();
    expect(await findByTestId('playlet-video-player')).toBeTruthy();
    expect(getByTestId('episode-cell-4')).toBeTruthy();

    // Return to Settings and revoke privacy consent -> GeTui push immediately disabled
    fireEvent.press(getByTestId('detail-back-btn'));
    expect(queryByTestId('playlet-detail-screen')).toBeNull();
    fireEvent.press(getByTestId('toggle-privacy-consent-btn'));
    await waitFor(() => {
      expect(getByTestId('push-channel-status').props.children.join('')).toContain(
        'initialized: false',
      );
    });
  });

  it('LM-2 PlayletDetailScreen Share: pressing detail-share-btn invokes @foundation/share and increments analytics & ring-log counters', async () => {
    const harness = createMockFetchHarness();
    const api = new PlayletApiClient({ fetchImpl: harness.fetchImpl });

    function ShareCountersHarness() {
      const { analyticsTrackedCount, ringLogCount } = usePlayletStore();
      return (
        <>
          <Text testID="test-analytics-count">{analyticsTrackedCount}</Text>
          <Text testID="test-ring-log-count">{ringLogCount}</Text>
          <PlayletDetailScreen
            playletId="pl-1001"
            initialEpisode={2}
            onBack={jest.fn()}
            onRequireLogin={jest.fn()}
            onOpenVipCampaign={jest.fn()}
          />
        </>
      );
    }

    const { getByTestId, findByTestId } = render(
      <PlayletStoreProvider apiClient={api}>
        <ShareCountersHarness />
      </PlayletStoreProvider>,
    );

    expect(await findByTestId('detail-share-btn')).toBeTruthy();
    const beforeAnalytics = Number(
      getByTestId('test-analytics-count').props.children,
    );
    const beforeRingLogs = Number(
      getByTestId('test-ring-log-count').props.children,
    );

    fireEvent.press(getByTestId('detail-share-btn'));

    await waitFor(() => {
      expect(getByTestId('copied-deeplink-box')).toBeTruthy();
      expect(
        Number(getByTestId('test-analytics-count').props.children),
      ).toBe(beforeAnalytics + 1);
      expect(
        Number(getByTestId('test-ring-log-count').props.children),
      ).toBe(beforeRingLogs + 1);
    });
  });
});
