import type {
  PaymentOrder,
  PaymentProduct,
} from '@foundation/payment';

export type PlayletCategory = 'all' | 'urban' | 'suspense' | 'costume' | 'scifi';

export type Playlet = Readonly<{
  id: string;
  title: string;
  subtitle: string;
  category: Exclude<PlayletCategory, 'all'>;
  coverUrl: string;
  bannerUrl?: string;
  totalEpisodes: number;
  freeEpisodes: number;
  vipOnly: boolean;
  rating: number;
  hotScore: number;
  description: string;
}>;

export type PlayletBanner = Readonly<{
  id: string;
  title: string;
  bannerUrl: string;
}>;

export type PlayletFeedResponse = Readonly<{
  banners: PlayletBanner[];
  items: Playlet[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}>;

export type Episode = Readonly<{
  playletId: string;
  episodeNumber: number;
  title: string;
  durationSec?: number;
  isVip: boolean;
  unlocked?: boolean;
  videoUrl?: string;
  videoPolicy?: 'public' | 'private';
  previewImageUrl: string;
}>;

export type EpisodeSummary = Episode;

export type PlayletDetailResponse = Readonly<{
  playlet: Playlet;
  episodes: Episode[];
  isFavorited: boolean;
}>;

export type UserTier = 'standard' | 'vip';

export type UserProfile = Readonly<{
  userId: string;
  username: string;
  nickname: string;
  avatarUrl: string;
  tier: UserTier;
  vipExpireAt?: string;
}>;

export type AuthSession = Readonly<{
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
  user: UserProfile;
}>;

export type FavoriteItem = Readonly<{
  playletId: string;
  createdAt: string;
  playlet: Playlet;
}>;

export type PrivatePoster = Readonly<{
  id: string;
  title: string;
  imageUrl: string;
  playletId: string;
  requiredTier: 'vip';
}>;

export type VipCampaignManifest = Readonly<{
  moduleName: string;
  version: string;
  platform: string;
  bundleUrl: string;
  sha256: string;
  signature: string;
  minHostVersion: string;
  campaignTitle: string;
  featuredPlayletIds: string[];
}>;

export type RemoteConfigPayload = Readonly<{
  configVersion: string;
  features: {
    theaterBannerEnabled: boolean;
    vipCampaignEnabled: boolean;
    maxPageSize: number;
  };
  updatedAt: string;
}>;

export type AppUpgradePolicy = Readonly<{
  latestVersion: string;
  minSupportedVersion: string;
  forceUpgrade: boolean;
  releaseNotes: string;
  storeUrl: string;
}>;

export type OtlpLogRecord = Readonly<{
  timeUnixNano?: string;
  severityText: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  body: string;
  attributes?: Record<string, string | number | boolean>;
}>;

export type OtlpReportResponse = Readonly<{
  reportId: string;
  receivedCount: number;
}>;

export type OtlpMetricsReportResponse = Readonly<{
  ok: boolean;
  reportId: string;
  acceptedMetricsCount: number;
}>;

export type PaymentProductsResponse = Readonly<{
  products: PaymentProduct[];
}>;

export type CreatePaymentOrderInput = Readonly<{
  skuId: string;
  idempotencyKey: string;
  playletId?: string;
  episode?: number;
}>;

export type CreatePaymentOrderResponse = PaymentOrder &
  Readonly<{
    currency?: string;
    order?: PaymentOrder;
  }>;

export type VerifyPaymentOrderInput = Readonly<{
  orderId: string;
  receiptToken: string;
  platform: string;
}>;

export type VerifyPaymentOrderResponse = Readonly<{
  ok: boolean;
  order: PaymentOrder;
  effectiveTier: UserTier;
  unlockedEpisodes: string[];
  vipUnlocked: boolean;
}>;

export type PaymentOrdersResponse = Readonly<{
  orders: PaymentOrder[];
}>;

export type PlayletErrorCode =
  | 'TOKEN_EXPIRED'
  | 'REFRESH_EXPIRED'
  | 'INVALID_CREDENTIALS'
  | 'VIP_REQUIRED'
  | 'INVALID_SKU'
  | 'ORDER_NOT_FOUND'
  | 'INVALID_RECEIPT'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

export class PlayletApiError extends Error {
  readonly status: number;
  readonly code: PlayletErrorCode | string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PlayletApiError';
    this.status = status;
    this.code = code;
  }
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;

export type TokenProvider = {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokensRefreshed: (session: AuthSession) => void;
  onAuthExpired: (reason: string) => void;
};

export type OnApiLatencyHook = (
  endpoint: string,
  durationMs: number,
  statusCode: number,
) => void;

export type PlayletApiClientOptions = {
  baseUrl?: string;
  fetchImpl?: FetchLike;
  tokenProvider?: TokenProvider;
  onApiLatency?: OnApiLatencyHook;
};

export const DEFAULT_PLAYLET_API_BASE_URL = 'http://127.0.0.1:18080';

export function resolvePlayletVideoUrl(
  videoUrlOrPath: string,
  baseUrl = DEFAULT_PLAYLET_API_BASE_URL,
): string {
  const trimmed = videoUrlOrPath.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${cleanBase}${normalized}`;
}

function defaultFetch(): FetchLike {
  if (typeof globalThis.fetch !== 'function') {
    throw new Error('Global fetch is unavailable; inject fetchImpl');
  }
  return (input, init) => globalThis.fetch(input, init);
}

export class PlayletApiClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private tokenProvider: TokenProvider;
  private onApiLatency?: OnApiLatencyHook;
  private refreshInFlight: Promise<AuthSession> | null = null;
  private refreshCount = 0;

  constructor(options: PlayletApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_PLAYLET_API_BASE_URL).replace(
      /\/+$/,
      '',
    );
    this.fetchImpl = options.fetchImpl ?? defaultFetch();
    this.onApiLatency = options.onApiLatency;
    this.tokenProvider = options.tokenProvider ?? {
      getAccessToken: () => null,
      getRefreshToken: () => null,
      onTokensRefreshed: () => {},
      onAuthExpired: () => {},
    };
  }

  setTokenProvider(provider: TokenProvider): void {
    this.tokenProvider = provider;
  }

  setOnApiLatency(hook?: OnApiLatencyHook): void {
    this.onApiLatency = hook;
  }

  getRefreshCount(): number {
    return this.refreshCount;
  }

  resolveAssetUrl(pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) {
      return pathOrUrl;
    }
    const normalized = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
    return `${this.baseUrl}${normalized}`;
  }

  resolveVideoUrl(pathOrUrl: string): string {
    return resolvePlayletVideoUrl(pathOrUrl, this.baseUrl);
  }

  private async performSingleFlightRefresh(): Promise<AuthSession> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const refreshToken = this.tokenProvider.getRefreshToken();
    if (!refreshToken) {
      this.tokenProvider.onAuthExpired('REFRESH_EXPIRED');
      throw new PlayletApiError(
        401,
        'REFRESH_EXPIRED',
        '刷新令牌缺失，请重新登录',
      );
    }

    const refreshTask = (async () => {
      this.refreshCount += 1;
      try {
        const nextSession = await this.refresh(refreshToken);
        this.tokenProvider.onTokensRefreshed(nextSession);
        return nextSession;
      } catch (err) {
        const code =
          err instanceof PlayletApiError ? err.code : 'REFRESH_EXPIRED';
        this.tokenProvider.onAuthExpired(code);
        throw err;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    this.refreshInFlight = refreshTask;
    return refreshTask;
  }

  private async requestJson<T>(
    path: string,
    init: {
      method?: string;
      body?: unknown;
      auth?: 'none' | 'optional' | 'required';
      retryOn401?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const method = init.method ?? 'GET';
    const authMode = init.auth ?? 'none';
    const retryOn401 = init.retryOn401 ?? authMode === 'required';

    const execute = async (tokenOverride?: string): Promise<T> => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (init.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const token =
        tokenOverride ??
        (authMode !== 'none' ? this.tokenProvider.getAccessToken() : null);
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const endpoint = path.split('?')[0] ?? path;
      const startedAt = Date.now();
      let response: Awaited<ReturnType<FetchLike>>;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
          signal: init.signal,
        });
      } catch (error) {
        this.onApiLatency?.(endpoint, Math.max(0, Date.now() - startedAt), 0);
        throw new PlayletApiError(
          0,
          'NETWORK_ERROR',
          error instanceof Error ? error.message : '网络请求失败，请检查网络连接',
        );
      }
      this.onApiLatency?.(
        endpoint,
        Math.max(0, Date.now() - startedAt),
        response.status,
      );

      if (response.ok) {
        return (await response.json()) as T;
      }

      let errCode = 'UNKNOWN_ERROR';
      let errMessage = `HTTP ${response.status}`;
      try {
        const payload = (await response.json()) as {
          error?: { code?: string; message?: string };
        };
        if (payload?.error?.code) errCode = payload.error.code;
        if (payload?.error?.message) errMessage = payload.error.message;
      } catch {
        // Fallback to HTTP status message
      }

      if (
        response.status === 401 &&
        retryOn401 &&
        !tokenOverride &&
        this.tokenProvider.getRefreshToken()
      ) {
        // FRIC-017: If another concurrent request already rotated accessToken while
        // this request was in flight, replay directly with the newer token.
        const latestToken = this.tokenProvider.getAccessToken();
        if (latestToken && token && latestToken !== token) {
          return execute(latestToken);
        }
        const refreshed = await this.performSingleFlightRefresh();
        return execute(refreshed.accessToken);
      }

      throw new PlayletApiError(response.status, errCode, errMessage);
    };

    return execute();
  }

  // A. Public Playlets
  async fetchPlaylets(params: {
    category?: PlayletCategory;
    keyword?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<PlayletFeedResponse> {
    const query: string[] = [];
    if (params.category && params.category !== 'all') {
      query.push(`category=${encodeURIComponent(params.category)}`);
    }
    if (params.keyword && params.keyword.trim()) {
      query.push(`keyword=${encodeURIComponent(params.keyword.trim())}`);
    }
    query.push(`page=${encodeURIComponent(String(params.page ?? 1))}`);
    query.push(`pageSize=${encodeURIComponent(String(params.pageSize ?? 10))}`);
    return this.requestJson<PlayletFeedResponse>(
      `/api/v1/playlets?${query.join('&')}`,
      { auth: 'none' },
    );
  }

  async fetchPlayletDetail(id: string): Promise<PlayletDetailResponse> {
    return this.requestJson<PlayletDetailResponse>(
      `/api/v1/playlets/${encodeURIComponent(id)}`,
      { auth: 'optional', retryOn401: false },
    );
  }

  // B. Auth & Account-Scoped Endpoints
  async login(username: string, password: string): Promise<AuthSession> {
    return this.requestJson<AuthSession>('/api/v1/auth/login', {
      method: 'POST',
      body: { username, password },
      auth: 'none',
      retryOn401: false,
    });
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    return this.requestJson<AuthSession>('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
      auth: 'none',
      retryOn401: false,
    });
  }

  async logout(): Promise<{ revoked: boolean }> {
    return this.requestJson<{ revoked: boolean }>('/api/v1/auth/logout', {
      method: 'POST',
      auth: 'optional',
      retryOn401: false,
    });
  }

  async fetchProfile(): Promise<UserProfile> {
    return this.requestJson<UserProfile>('/api/v1/me/profile', {
      auth: 'required',
    });
  }

  async fetchFavorites(): Promise<{ items: FavoriteItem[] }> {
    return this.requestJson<{ items: FavoriteItem[] }>('/api/v1/me/favorites', {
      auth: 'required',
    });
  }

  async addFavorite(
    id: string,
  ): Promise<{ playletId: string; isFavorited: boolean }> {
    return this.requestJson<{ playletId: string; isFavorited: boolean }>(
      `/api/v1/me/favorites/${encodeURIComponent(id)}`,
      { method: 'POST', auth: 'required' },
    );
  }

  async removeFavorite(
    id: string,
  ): Promise<{ playletId: string; isFavorited: boolean }> {
    return this.requestJson<{ playletId: string; isFavorited: boolean }>(
      `/api/v1/me/favorites/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: 'required' },
    );
  }

  async fetchVipPosters(): Promise<{ posters: PrivatePoster[] }> {
    return this.requestJson<{ posters: PrivatePoster[] }>(
      '/api/v1/me/vip-posters',
      { auth: 'required' },
    );
  }

  // B2. Mock IAP & VIP Monetization
  async fetchPaymentProducts(): Promise<PaymentProductsResponse> {
    return this.requestJson<PaymentProductsResponse>(
      '/api/v1/payment/products',
      { auth: 'none' },
    );
  }

  async createPaymentOrder(
    input: CreatePaymentOrderInput,
  ): Promise<CreatePaymentOrderResponse> {
    return this.requestJson<CreatePaymentOrderResponse>(
      '/api/v1/payment/orders',
      {
        method: 'POST',
        body: input,
        auth: 'required',
      },
    );
  }

  async verifyPaymentOrder(
    input: VerifyPaymentOrderInput,
  ): Promise<VerifyPaymentOrderResponse> {
    return this.requestJson<VerifyPaymentOrderResponse>(
      '/api/v1/payment/verify',
      {
        method: 'POST',
        body: input,
        auth: 'required',
      },
    );
  }

  async fetchPaymentOrders(): Promise<PaymentOrdersResponse> {
    return this.requestJson<PaymentOrdersResponse>('/api/v1/payment/orders', {
      auth: 'required',
    });
  }

  // C. Remote Module, Config, Upgrade & OTLP
  async fetchCampaignManifest(
    platform: string,
    hostVersion = '1.0.0',
  ): Promise<VipCampaignManifest> {
    return this.requestJson<VipCampaignManifest>(
      `/api/v1/releases/vip-campaign/manifest?platform=${encodeURIComponent(platform)}&hostVersion=${encodeURIComponent(hostVersion)}`,
      { auth: 'none' },
    );
  }

  async fetchCampaignBundle(url: string): Promise<string> {
    const fullUrl = this.resolveAssetUrl(url);
    const endpoint = url.split('?')[0] ?? url;
    const startedAt = Date.now();
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await this.fetchImpl(fullUrl, { method: 'GET' });
    } catch (error) {
      this.onApiLatency?.(endpoint, Math.max(0, Date.now() - startedAt), 0);
      throw new PlayletApiError(
        0,
        'NETWORK_ERROR',
        error instanceof Error ? error.message : '远程模块下载失败',
      );
    }
    this.onApiLatency?.(
      endpoint,
      Math.max(0, Date.now() - startedAt),
      response.status,
    );
    if (!response.ok) {
      throw new PlayletApiError(
        response.status,
        'BUNDLE_DOWNLOAD_FAILED',
        `远程模块下载失败 (${response.status})`,
      );
    }
    return response.text();
  }

  async fetchRemoteConfig(
    platform: string,
    appVersion = '1.0.0',
  ): Promise<RemoteConfigPayload> {
    return this.requestJson<RemoteConfigPayload>(
      `/api/v1/config?platform=${encodeURIComponent(platform)}&appVersion=${encodeURIComponent(appVersion)}`,
      { auth: 'none' },
    );
  }

  async checkUpgrade(
    platform: string,
    currentVersion: string,
  ): Promise<AppUpgradePolicy> {
    return this.requestJson<AppUpgradePolicy>(
      `/api/v1/upgrade/check?platform=${encodeURIComponent(platform)}&currentVersion=${encodeURIComponent(currentVersion)}`,
      { auth: 'none' },
    );
  }

  async sendOtlpLogs(records: readonly OtlpLogRecord[]): Promise<OtlpReportResponse> {
    const nowNano = `${Date.now()}000000`;
    const payload = {
      resourceLogs: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'playlet-store-mobile' } },
            ],
          },
          scopeLogs: [
            {
              scope: { name: 'playlet.diagnostics', version: '1.0.0' },
              logRecords: records.map((rec) => ({
                timeUnixNano: rec.timeUnixNano ?? nowNano,
                severityText: rec.severityText,
                body: { stringValue: rec.body },
                attributes: Object.entries(rec.attributes ?? {}).map(
                  ([key, value]) => ({
                    key,
                    value:
                      typeof value === 'boolean'
                        ? { boolValue: value }
                        : typeof value === 'number'
                          ? { intValue: String(value) }
                          : { stringValue: String(value) },
                  }),
                ),
              })),
            },
          ],
        },
      ],
    };

    return this.requestJson<OtlpReportResponse>('/v1/logs', {
      method: 'POST',
      body: payload,
      auth: 'none',
      retryOn401: false,
    });
  }

  async reportOtlpMetrics(payload: unknown): Promise<OtlpMetricsReportResponse> {
    return this.requestJson<OtlpMetricsReportResponse>('/v1/metrics', {
      method: 'POST',
      body: payload,
      auth: 'none',
      retryOn401: false,
    });
  }

  // D. QA Fault-Injection helpers
  async expireAccessToken(username: string): Promise<{ expiredAccessTokens: number }> {
    return this.requestJson<{ expiredAccessTokens: number }>(
      '/api/v1/test/expire-access-token',
      { method: 'POST', body: { username }, auth: 'none' },
    );
  }
}
