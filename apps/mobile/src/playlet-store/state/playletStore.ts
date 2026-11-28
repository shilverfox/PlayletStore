import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import {
  type AnalyticsEventSchema,
  AnalyticsTracker,
} from '@foundation/analytics';
import { ExperimentEngine } from '@foundation/experiments';
import { I18nEngine, formatCurrency } from '@foundation/i18n';
import {
  EncryptedRingLogger,
  PerformanceMetricsCollector,
  type PerformanceMetricsSummary,
} from '@foundation/observability';
import {
  PaymentCoordinator,
  type PaymentOrder,
  type PaymentPlatform,
  type PaymentResult,
  PendingReceiptStore,
} from '@foundation/payment';
import { ConsentGate } from '@foundation/privacy';
import {
  type GeTuiPushBridge,
  PushCoordinator,
  createGeTuiPushBridge,
} from '@foundation/push';
import { ShareCoordinator, buildPlayletShareCard } from '@foundation/share';

import {
  type AppUpgradePolicy,
  type AuthSession,
  type FavoriteItem,
  type OtlpLogRecord,
  type OtlpMetricsReportResponse,
  type OtlpReportResponse,
  PlayletApiClient,
  PlayletApiError,
  type PrivatePoster,
  type RemoteConfigPayload,
  type UserProfile,
  type VipCampaignManifest,
} from '../api/playletApi';

// ============================================================================
// 1. Pure-JS SHA-256 & HMAC-SHA256 (Hermes + Node compatible, zero deps)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8ToBytes(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let codePoint = str.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = ((codePoint - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Bytes(data: Uint8Array): Uint8Array {
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function sha256Hex(content: string): string {
  return bytesToHex(sha256Bytes(utf8ToBytes(content)));
}

export function hmacSha256Hex(secret: string, message: string): string {
  const blockSize = 64;
  let keyBytes = utf8ToBytes(secret);
  if (keyBytes.length > blockSize) {
    keyBytes = sha256Bytes(keyBytes);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i += 1) {
    oKeyPad[i] = paddedKey[i] ^ 0x5c;
    iKeyPad[i] = paddedKey[i] ^ 0x36;
  }

  const msgBytes = utf8ToBytes(message);
  const innerInput = new Uint8Array(blockSize + msgBytes.length);
  innerInput.set(iKeyPad);
  innerInput.set(msgBytes, blockSize);
  const innerHash = sha256Bytes(innerInput);

  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(oKeyPad);
  outerInput.set(innerHash, blockSize);
  return bytesToHex(sha256Bytes(outerInput));
}

// ============================================================================
// 2. Per-User Scoped Storage Adapter (Strict userId + epoch isolation)
// ============================================================================

export type WatchProgress = Readonly<{
  playletId: string;
  episodeNumber: number;
  positionSec: number;
  updatedAt: number;
}>;

export interface KeyValueBackend {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  getAllKeys: () => string[];
}

export class MemoryKeyValueBackend implements KeyValueBackend {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  getAllKeys(): string[] {
    return Array.from(this.map.keys());
  }
}

export class ScopedUserStorage {
  private readonly backend: KeyValueBackend;
  private activeUserId: string | null = null;
  private epoch = 0;
  private readonly userEpochs = new Map<string, number>();

  constructor(backend: KeyValueBackend = new MemoryKeyValueBackend()) {
    this.backend = backend;
  }

  getActiveUserId(): string | null {
    return this.activeUserId;
  }

  getEpoch(): number {
    return this.epoch;
  }

  /**
   * Activates a user scope. Switching accounts or logging out increments the
   * monotonic epoch and prevents any cross-account reads.
   */
  activateUser(userId: string): number {
    this.epoch += 1;
    this.activeUserId = userId;
    if (!this.userEpochs.has(userId)) {
      this.userEpochs.set(userId, this.epoch);
    }
    return this.epoch;
  }

  /**
   * Clears the active user session and bumps the monotonic epoch.
   * Optionally purges the outgoing user's stored keys on explicit logout/switch.
   */
  deactivateUser(purgeUserKeys = false): number {
    const previousUser = this.activeUserId;
    this.activeUserId = null;
    this.epoch += 1;
    if (purgeUserKeys && previousUser) {
      const prefix = `scoped:${previousUser}:`;
      for (const key of this.backend.getAllKeys()) {
        if (key.startsWith(prefix)) {
          this.backend.removeItem(key);
        }
      }
      this.userEpochs.delete(previousUser);
    }
    return this.epoch;
  }

  private buildKey(rawKey: string): string | null {
    if (!this.activeUserId) {
      return null;
    }
    const userEpoch = this.userEpochs.get(this.activeUserId) ?? this.epoch;
    return `scoped:${this.activeUserId}:e${userEpoch}:${rawKey}`;
  }

  setWatchProgress(progress: WatchProgress): boolean {
    const key = this.buildKey(`watch_progress:${progress.playletId}`);
    if (!key) return false;
    this.backend.setItem(key, JSON.stringify(progress));
    return true;
  }

  getWatchProgress(playletId: string): WatchProgress | null {
    const key = this.buildKey(`watch_progress:${playletId}`);
    if (!key) return null;
    const raw = this.backend.getItem(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as WatchProgress;
    } catch {
      return null;
    }
  }

  getAllWatchProgress(): Record<string, WatchProgress> {
    if (!this.activeUserId) return {};
    const userEpoch = this.userEpochs.get(this.activeUserId) ?? this.epoch;
    const prefix = `scoped:${this.activeUserId}:e${userEpoch}:watch_progress:`;
    const result: Record<string, WatchProgress> = {};
    for (const key of this.backend.getAllKeys()) {
      if (key.startsWith(prefix)) {
        const raw = this.backend.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as WatchProgress;
            result[parsed.playletId] = parsed;
          } catch {
            // Ignore corrupt entry
          }
        }
      }
    }
    return result;
  }

  setFavoritesCache(playletIds: readonly string[]): boolean {
    const key = this.buildKey('favorites_cache');
    if (!key) return false;
    this.backend.setItem(key, JSON.stringify([...new Set(playletIds)]));
    return true;
  }

  getFavoritesCache(): string[] {
    const key = this.buildKey('favorites_cache');
    if (!key) return [];
    const raw = this.backend.getItem(key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  }
}

// ============================================================================
// 3. DeepLink Parser & Single-Consumption Inbox
// ============================================================================

export type ParsedPlayletDeepLink =
  | Readonly<{
      ok: true;
      uri: string;
      playletId: string;
      episode: number;
      clamped: boolean;
    }>
  | Readonly<{
      ok: false;
      uri: string;
      reason: 'INVALID_SCHEME' | 'INVALID_PATH' | 'EMPTY_PLAYLET_ID';
    }>;

export function parsePlayletDeepLink(
  uri: string,
  totalEpisodes = 20,
): ParsedPlayletDeepLink {
  const trimmed = (uri ?? '').trim();
  const match = /^playletstore:\/\/playlet\/([^/?#]+)(?:\?([^#]*))?$/i.exec(
    trimmed,
  );
  if (!match) {
    if (!/^playletstore:\/\//i.test(trimmed)) {
      return { ok: false, uri: trimmed, reason: 'INVALID_SCHEME' };
    }
    return { ok: false, uri: trimmed, reason: 'INVALID_PATH' };
  }

  const playletId = decodeURIComponent(match[1]).trim();
  if (!playletId) {
    return { ok: false, uri: trimmed, reason: 'EMPTY_PLAYLET_ID' };
  }

  let episode = 1;
  let clamped = false;
  const query = match[2] ?? '';
  if (query) {
    for (const pair of query.split('&')) {
      const [k, v] = pair.split('=');
      if (k === 'episode' && v !== undefined) {
        const parsed = Number(decodeURIComponent(v));
        if (
          !Number.isInteger(parsed) ||
          parsed < 1 ||
          parsed > Math.max(1, totalEpisodes)
        ) {
          episode = 1;
          clamped = true;
        } else {
          episode = parsed;
        }
      }
    }
  }

  return { ok: true, uri: trimmed, playletId, episode, clamped };
}

export class DeepLinkInbox {
  private readonly consumedEvents = new Set<string>();

  consume(
    eventId: string,
    uri: string,
    totalEpisodes = 20,
  ): ParsedPlayletDeepLink | null {
    if (!eventId || this.consumedEvents.has(eventId)) {
      return null;
    }
    this.consumedEvents.add(eventId);
    return parsePlayletDeepLink(uri, totalEpisodes);
  }

  hasConsumed(eventId: string): boolean {
    return this.consumedEvents.has(eventId);
  }
}

// ============================================================================
// 4. Remote VIP Campaign Loader (SHA-256 + HMAC Signature + Auto-Rollback LKG)
// ============================================================================

export const VIP_CAMPAIGN_SIGNING_SECRET =
  'playletstore-release-hmac-secret-v1';

export type VerifiedCampaignRelease = Readonly<{
  manifest: VipCampaignManifest;
  bundleSource: string;
  verifiedAt: number;
  sha256: string;
}>;

export type CampaignLoadResult =
  | Readonly<{
      status: 'loaded';
      release: VerifiedCampaignRelease;
    }>
  | Readonly<{
      status: 'rolled_back';
      release: VerifiedCampaignRelease;
      attemptedVersion: string;
      errorCode: 'ERR_SHA256_MISMATCH' | 'ERR_INVALID_SIGNATURE';
      message: string;
    }>
  | Readonly<{
      status: 'blocked';
      errorCode: 'ERR_SHA256_MISMATCH' | 'ERR_INVALID_SIGNATURE';
      message: string;
    }>
  | Readonly<{
      status: 'offline';
      message: string;
    }>;

export class VipCampaignLoader {
  private lastKnownGood: VerifiedCampaignRelease | null = null;
  private readonly signingSecret: string;

  constructor(signingSecret = VIP_CAMPAIGN_SIGNING_SECRET) {
    this.signingSecret = signingSecret;
  }

  getLastKnownGood(): VerifiedCampaignRelease | null {
    return this.lastKnownGood;
  }

  seedLastKnownGood(release: VerifiedCampaignRelease): void {
    this.lastKnownGood = release;
  }

  async load(
    api: Pick<PlayletApiClient, 'fetchCampaignManifest' | 'fetchCampaignBundle'>,
    platform: string,
    hostVersion = '1.0.0',
  ): Promise<CampaignLoadResult> {
    let manifest: VipCampaignManifest;
    let bundleSource: string;
    try {
      manifest = await api.fetchCampaignManifest(platform, hostVersion);
      bundleSource = await api.fetchCampaignBundle(manifest.bundleUrl);
    } catch (err) {
      return {
        status: 'offline',
        message:
          err instanceof Error
            ? err.message
            : '当前处于离线状态，无法拉取远程活动模块',
      };
    }

    const computedSha = sha256Hex(bundleSource);
    if (computedSha !== manifest.sha256) {
      const errorCode = 'ERR_SHA256_MISMATCH' as const;
      const message = `远程模块 SHA-256 完整性校验失败（版本 ${manifest.version}）`;
      if (this.lastKnownGood) {
        return {
          status: 'rolled_back',
          release: this.lastKnownGood,
          attemptedVersion: manifest.version,
          errorCode,
          message,
        };
      }
      return { status: 'blocked', errorCode, message };
    }

    const expectedSig = hmacSha256Hex(
      this.signingSecret,
      `${manifest.moduleName}:${manifest.version}:${manifest.platform}:${computedSha}`,
    );
    if (expectedSig !== manifest.signature) {
      const errorCode = 'ERR_INVALID_SIGNATURE' as const;
      const message = `远程模块签名验证失败（版本 ${manifest.version}）`;
      if (this.lastKnownGood) {
        return {
          status: 'rolled_back',
          release: this.lastKnownGood,
          attemptedVersion: manifest.version,
          errorCode,
          message,
        };
      }
      return { status: 'blocked', errorCode, message };
    }

    const verified: VerifiedCampaignRelease = {
      manifest,
      bundleSource,
      verifiedAt: Date.now(),
      sha256: computedSha,
    };
    this.lastKnownGood = verified;
    return { status: 'loaded', release: verified };
  }
}

// ============================================================================
// 5. Pending Intent Coordinator (Anonymous Intercept -> Login -> Auto-Return)
// ============================================================================

export type PendingIntent = Readonly<{
  redirectRoute: 'PlayletDetail';
  playletId: string;
  episode: number;
  action: 'favorite' | 'watch_vip';
  playletTitle?: string;
}>;

export class PendingIntentCoordinator {
  private pending: PendingIntent | null = null;

  set(intent: PendingIntent): void {
    this.pending = intent;
  }

  peek(): PendingIntent | null {
    return this.pending;
  }

  consume(): PendingIntent | null {
    const current = this.pending;
    this.pending = null;
    return current;
  }

  clear(): void {
    this.pending = null;
  }
}

// ============================================================================
// 6. Session-Aware Business Store & React Context
// ============================================================================

export type SessionLiteSnapshot = Readonly<{
  status: 'anonymous' | 'authenticated';
  accountId: string;
  epoch: number;
  hasAccessToken: boolean;
}>;

export type ConnectivityState = Readonly<{
  online: boolean;
  type: 'Wi-Fi' | 'Cellular' | 'None';
  updatedAt: string;
}>;

export type PermissionKind = 'camera' | 'photos';
export type PermissionStatusValue =
  | 'granted'
  | 'denied'
  | 'blocked'
  | 'unavailable';

export type PlayletStoreContextValue = {
  api: PlayletApiClient;
  scopedStorage: ScopedUserStorage;
  campaignLoader: VipCampaignLoader;
  pendingIntent: PendingIntent | null;
  setPendingIntent: (intent: PendingIntent | null) => void;
  consumePendingIntent: () => PendingIntent | null;

  // Session (sanitized)
  user: UserProfile | null;
  sessionStatus: 'anonymous' | 'authenticated';
  epoch: number;
  privateImageTokenEpoch: number;
  getSessionLiteSnapshot: () => SessionLiteSnapshot;
  getPrivateImageHeaders: () => Record<string, string> | null;
  getVideoAuthToken: () => string | null;
  login: (username: string, password: string) => Promise<UserProfile>;
  logout: (reason?: string) => Promise<void>;
  switchAccount: (targetUsername: string, password?: string) => Promise<UserProfile>;
  simulate401Refresh: () => Promise<{ refreshed: boolean; refreshCount: number }>;

  // Favorites & Watch Progress (strictly isolated per user)
  favorites: FavoriteItem[];
  favoriteIds: ReadonlySet<string>;
  refreshFavorites: () => Promise<FavoriteItem[]>;
  toggleFavorite: (playletId: string) => Promise<boolean>;
  saveWatchProgress: (playletId: string, episodeNumber: number, positionSec: number) => void;
  getWatchProgress: (playletId: string) => WatchProgress | null;

  // VIP Posters
  vipPosters: PrivatePoster[];
  vipPostersLockedReason: string | null;
  refreshVipPosters: () => Promise<void>;

  // Payment & Entitlements (strictly isolated per user)
  unlockedEpisodes: string[];
  paymentOrders: PaymentOrder[];
  paymentBusy: boolean;
  paymentMessage: string | null;
  purchaseProduct: (
    skuId: 'vip_monthly' | 'vip_quarterly' | 'episode_unlock',
    options?: { playletId?: string; episode?: number },
  ) => Promise<PaymentResult>;
  isEpisodeUnlocked: (
    playletId: string,
    episode: number,
    isVip: boolean,
  ) => boolean;

  // Connectivity
  connectivity: ConnectivityState;
  setConnectivityOnline: (online: boolean, type?: 'Wi-Fi' | 'Cellular' | 'None') => void;

  // Permissions (P6)
  permissions: Record<PermissionKind, PermissionStatusValue>;
  requestPermission: (kind: PermissionKind) => PermissionStatusValue;
  openOsSettings: (kind: PermissionKind) => void;

  // Remote Config & Upgrade (P6)
  remoteConfig: RemoteConfigPayload | null;
  refreshRemoteConfig: () => Promise<RemoteConfigPayload>;
  upgradePolicy: AppUpgradePolicy | null;
  checkAppUpgrade: () => Promise<AppUpgradePolicy>;
  dismissUpgradeModal: () => void;

  // Observability / OTLP (P6)
  diagnosticLogs: readonly OtlpLogRecord[];
  lastOtlpReport: OtlpReportResponse | null;
  recordDiagnosticEvent: (
    severityText: OtlpLogRecord['severityText'],
    body: string,
    attributes?: Record<string, string | number | boolean>,
  ) => void;
  reportOtlpLogs: () => Promise<OtlpReportResponse>;

  // Performance Metrics / OTLP Metrics (T3-1)
  perfSummary: PerformanceMetricsSummary;
  lastMetricsReportId: string | null;
  markTtiReady: (durationMs?: number) => void;
  recordVideoTtff: (
    durationMs: number,
    attributes?: Record<string, unknown>,
  ) => void;
  reportPerformanceMetrics: () => Promise<OtlpMetricsReportResponse>;

  // Commercial Foundation Capabilities (Phase 4)
  privacyConsentGranted: boolean;
  grantPrivacyConsent: () => Promise<void>;
  revokePrivacyConsent: () => Promise<void>;
  locale: 'zh-CN' | 'en-US';
  setLocale: (locale: 'zh-CN' | 'en-US') => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  formatPrice: (amountCents: number) => string;
  vipCtaVariant: { variantKey: string; source: string; bucket: number };
  pushStatus: {
    channel: string;
    initialized: boolean;
    boundUserId: string | null;
    cid: string | null;
  };
  simulateGeTuiPushClick: (
    uri: string,
    targetUserId?: string,
  ) => { routed: boolean; deepLinkUri?: string; reason?: string };
  analyticsTrackedCount: number;
  ringLogCount: number;
  sharePlaylet: (input: {
    playletId: string;
    title: string;
    episode: number;
    channel?: 'copy_link' | 'system_sheet' | 'save_poster';
  }) => Promise<{ ok: boolean; errorCode?: string; shareUrl?: string }>;

  // Toast
  toastMessage: string | null;
  showToast: (message: string) => void;
};

const PRIVACY_POLICY_VERSION = '2026-11-v1';

const PLAYLET_ANALYTICS_SCHEMAS: AnalyticsEventSchema[] = [
  {
    name: 'playlet_view',
    requiredProps: { playletId: 'string' },
    optionalProps: { episode: 'number' },
  },
  {
    name: 'playlet_share',
    requiredProps: {
      playletId: 'string',
      episode: 'number',
      channel: 'string',
    },
  },
  {
    name: 'playlet_favorite',
    requiredProps: {
      playletId: 'string',
      action: 'string',
    },
  },
  {
    name: 'vip_purchase',
    requiredProps: {
      skuId: 'string',
      ok: 'boolean',
    },
    optionalProps: { orderId: 'string' },
  },
  {
    name: 'experiment_exposure',
    requiredProps: {
      experimentKey: 'string',
      variantKey: 'string',
      layerKey: 'string',
    },
    optionalProps: {
      unitId: 'string',
      sessionEpoch: 'number',
    },
  },
];

const PLAYLET_EXPERIMENT_DEFINITIONS = [
  {
    key: 'vip_cta_style',
    layerKey: 'vip_conversion',
    salt: 'playlet_vip_cta_v1',
    enabled: true,
    trafficPercent: 100,
    variants: [
      { key: 'control', weight: 5000, payload: { style: 'brand' } },
      { key: 'gold_highlight', weight: 5000, payload: { style: 'gold' } },
    ],
    defaultVariantKey: 'control',
  },
];

const PLAYLET_I18N_DICTIONARIES: Record<'zh-CN' | 'en-US', Record<string, string>> = {
  'zh-CN': {
    'commercial.panelTitle': '商业化基座能力实时面板',
    'commercial.sampleTitle': '暗夜追凶 · VIP 月卡',
    'commercial.localeLabel': '当前语言：简体中文',
    'commercial.privacyGranted': '已授权（合规模组已激活）',
    'commercial.privacyRevoked': '未授权（埋点与推送已阻断）',
  },
  'en-US': {
    'commercial.panelTitle': 'Commercial Foundation Live Panel',
    'commercial.sampleTitle': 'Night Chase · VIP Monthly',
    'commercial.localeLabel': 'Locale: English (US)',
    'commercial.privacyGranted': 'Granted (SDKs active)',
    'commercial.privacyRevoked': 'Revoked (Analytics & Push blocked)',
  },
};

const PlayletStoreContext = createContext<PlayletStoreContextValue | null>(null);

export type PlayletStoreProviderProps = {
  apiClient?: PlayletApiClient;
  scopedStorage?: ScopedUserStorage;
  campaignLoader?: VipCampaignLoader;
  initialOnline?: boolean;
  initialConsentGranted?: boolean;
  children: React.ReactNode;
};

export function PlayletStoreProvider({
  apiClient,
  scopedStorage: providedStorage,
  campaignLoader: providedCampaignLoader,
  initialOnline = true,
  initialConsentGranted = true,
  children,
}: PlayletStoreProviderProps) {
  const apiRef = useRef<PlayletApiClient>(apiClient ?? new PlayletApiClient());
  const storageRef = useRef<ScopedUserStorage>(
    providedStorage ?? new ScopedUserStorage(),
  );
  const campaignLoaderRef = useRef<VipCampaignLoader>(
    providedCampaignLoader ?? new VipCampaignLoader(),
  );
  const pendingIntentRef = useRef<PendingIntentCoordinator>(
    new PendingIntentCoordinator(),
  );
  const pendingReceiptStoreRef = useRef<PendingReceiptStore>(
    new PendingReceiptStore(),
  );
  const paymentCoordinatorRef = useRef<PaymentCoordinator>(
    new PaymentCoordinator({
      receiptStore: pendingReceiptStoreRef.current,
      createOrder: async (params) => {
        const res = await apiRef.current.createPaymentOrder({
          skuId: params.skuId,
          idempotencyKey: params.idempotencyKey,
          ...(params.playletId !== undefined
            ? { playletId: params.playletId }
            : {}),
          ...(params.episode !== undefined ? { episode: params.episode } : {}),
        });
        const order = res.order ?? res;
        return {
          ...order,
          idempotencyKey: order.idempotencyKey ?? params.idempotencyKey,
        };
      },
      nativePay: async (params) => ({
        ok: true,
        receiptToken: `rcpt_${params.platform}_${params.orderId}`,
        platform: params.platform,
      }),
      verifyReceipt: async (receipt) => {
        const verifyRes = await apiRef.current.verifyPaymentOrder({
          orderId: receipt.orderId,
          receiptToken: receipt.receiptToken,
          platform: receipt.platform,
        });
        const order = verifyRes.order;
        const unlockedEpisodeKey =
          order.skuId === 'episode_unlock' &&
          order.playletId &&
          order.episode !== undefined
            ? `${order.playletId}:ep-${order.episode}`
            : undefined;
        return {
          ok: verifyRes.ok,
          status: order.status,
          tierUpgradedTo: verifyRes.effectiveTier,
          ...(unlockedEpisodeKey !== undefined ? { unlockedEpisodeKey } : {}),
        };
      },
    }),
  );

  // Tokens stay strictly in a non-exported ref (never exposed to SessionLiteSnapshot or OTLP)
  const credentialsRef = useRef<{
    accessToken: string | null;
    refreshToken: string | null;
  }>({ accessToken: null, refreshToken: null });

  const [user, setUser] = useState<UserProfile | null>(null);
  const [epoch, setEpoch] = useState<number>(0);
  const [privateImageTokenEpoch, setPrivateImageTokenEpoch] = useState<number>(0);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [vipPosters, setVipPosters] = useState<PrivatePoster[]>([]);
  const [vipPostersLockedReason, setVipPostersLockedReason] = useState<
    string | null
  >(null);
  const [unlockedEpisodes, setUnlockedEpisodes] = useState<string[]>([]);
  const [paymentOrders, setPaymentOrders] = useState<PaymentOrder[]>([]);
  const [paymentBusy, setPaymentBusy] = useState<boolean>(false);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [pendingIntentState, setPendingIntentState] =
    useState<PendingIntent | null>(null);

  const [connectivity, setConnectivity] = useState<ConnectivityState>({
    online: initialOnline,
    type: initialOnline ? 'Wi-Fi' : 'None',
    updatedAt: new Date().toISOString(),
  });

  const [permissions, setPermissions] = useState<
    Record<PermissionKind, PermissionStatusValue>
  >({
    camera: 'denied',
    photos: 'denied',
  });
  const permissionsRef = useRef(permissions);
  permissionsRef.current = permissions;

  // Phase 4 Commercial Foundation Instances (strictly initialized once)
  const consentGateRef = useRef<ConsentGate | null>(null);
  if (!consentGateRef.current) {
    const gate = new ConsentGate({
      requiredPolicyVersion: PRIVACY_POLICY_VERSION,
    });
    if (initialConsentGranted) {
      gate.grant(PRIVACY_POLICY_VERSION);
    }
    consentGateRef.current = gate;
  }

  const analyticsRef = useRef<AnalyticsTracker | null>(null);
  if (!analyticsRef.current) {
    analyticsRef.current = new AnalyticsTracker({
      userId: 'anonymous',
      sessionEpoch: 0,
      consentGranted: initialConsentGranted,
      schemas: PLAYLET_ANALYTICS_SCHEMAS,
    });
  }

  const geTuiBridgeRef = useRef<GeTuiPushBridge | null>(null);
  if (!geTuiBridgeRef.current) {
    const bridge = createGeTuiPushBridge({
      appId: 'playlet_demo_app',
      appKey: 'playlet_demo_key',
    });
    if (initialConsentGranted) {
      bridge.setConsentGranted(true);
    }
    geTuiBridgeRef.current = bridge;
  }

  const pushCoordinatorRef = useRef<PushCoordinator | null>(null);
  if (!pushCoordinatorRef.current) {
    pushCoordinatorRef.current = new PushCoordinator({
      nativeBridge: geTuiBridgeRef.current.nativeBridge,
      backendAdapter: geTuiBridgeRef.current.backendAdapter,
      initialConsentGranted,
    });
  }

  const ringLoggerRef = useRef<EncryptedRingLogger | null>(null);
  if (!ringLoggerRef.current) {
    ringLoggerRef.current = new EncryptedRingLogger({ sessionEpoch: 0 });
  }

  const experimentEngineRef = useRef<ExperimentEngine | null>(null);
  if (!experimentEngineRef.current) {
    experimentEngineRef.current = new ExperimentEngine({
      initialSessionEpoch: 0,
      definitions: PLAYLET_EXPERIMENT_DEFINITIONS,
      onExposure: (evt) => {
        analyticsRef.current?.track('experiment_exposure', {
          experimentKey: evt.experimentKey,
          variantKey: evt.variantKey,
          layerKey: evt.layerKey,
          unitId: evt.unitId,
          sessionEpoch: evt.sessionEpoch,
        });
        ringLoggerRef.current?.info('experiment', 'Experiment exposure tracked', {
          experimentKey: evt.experimentKey,
          variantKey: evt.variantKey,
          sessionEpoch: evt.sessionEpoch,
        });
      },
    });
  }

  const i18nEngineRef = useRef<I18nEngine | null>(null);
  if (!i18nEngineRef.current) {
    i18nEngineRef.current = new I18nEngine({
      defaultLocale: 'zh-CN',
      fallbackLocale: 'zh-CN',
      bundledLocales: PLAYLET_I18N_DICTIONARIES,
    });
  }

  const shareCoordinatorRef = useRef<ShareCoordinator | null>(null);
  if (!shareCoordinatorRef.current) {
    shareCoordinatorRef.current = new ShareCoordinator(
      {
        share: async () => ({ completed: true, cancelled: false }),
        copyToClipboard: async () => {},
        savePosterToGallery: async () => {},
      },
      {
        checkPhotosPermission: async () =>
          permissionsRef.current.photos === 'granted' ? 'granted' : 'denied',
      },
    );
  }

  const buildPushStatus = useCallback(() => {
    const bridge = geTuiBridgeRef.current!;
    const coord = pushCoordinatorRef.current!;
    const reg = coord.getActiveRegistration();
    const initialized = bridge.isInitialized();
    return {
      channel: bridge.nativeBridge.getChannel(),
      initialized,
      boundUserId: reg?.userId ?? null,
      cid: reg?.deviceToken ?? (initialized ? 'getui_cid_in_memory_001' : null),
    };
  }, []);

  const [privacyConsentGranted, setPrivacyConsentGranted] = useState<boolean>(
    initialConsentGranted,
  );
  const [locale, setLocaleState] = useState<'zh-CN' | 'en-US'>('zh-CN');
  const [vipCtaVariant, setVipCtaVariant] = useState<{
    variantKey: string;
    source: string;
    bucket: number;
  }>(() => {
    const assignment = experimentEngineRef.current!.evaluate('vip_cta_style', {
      unitId: 'guest_device',
      sessionEpoch: 0,
      platform: Platform.OS,
      appVersion: '1.0.0',
    });
    return {
      variantKey: assignment.variantKey,
      source: assignment.source,
      bucket: assignment.bucket,
    };
  });
  const [pushStatus, setPushStatus] = useState<{
    channel: string;
    initialized: boolean;
    boundUserId: string | null;
    cid: string | null;
  }>(() => buildPushStatus());
  const [analyticsTrackedCount, setAnalyticsTrackedCount] = useState<number>(
    () => analyticsRef.current!.getQueueSize(),
  );
  const [ringLogCount, setRingLogCount] = useState<number>(
    () => ringLoggerRef.current!.size,
  );

  const userRef = useRef<UserProfile | null>(user);
  userRef.current = user;
  const epochRef = useRef<number>(epoch);
  epochRef.current = epoch;

  const syncCommercialCounters = useCallback(() => {
    setAnalyticsTrackedCount(analyticsRef.current!.getQueueSize());
    setRingLogCount(ringLoggerRef.current!.size);
  }, []);

  const syncPushStatus = useCallback(() => {
    setPushStatus(buildPushStatus());
  }, [buildPushStatus]);

  const evaluateVipCta = useCallback(
    (
      nextUserId: string | null,
      nextEpoch: number,
      nextTier?: 'standard' | 'vip',
    ) => {
      const assignment = experimentEngineRef.current!.evaluate('vip_cta_style', {
        unitId: nextUserId ?? 'guest_device',
        ...(nextUserId ? { userId: nextUserId } : {}),
        sessionEpoch: nextEpoch,
        platform: Platform.OS,
        appVersion: '1.0.0',
        ...(nextTier ? { tier: nextTier } : {}),
      });
      setVipCtaVariant({
        variantKey: assignment.variantKey,
        source: assignment.source,
        bucket: assignment.bucket,
      });
    },
    [],
  );

  const [remoteConfig, setRemoteConfig] = useState<RemoteConfigPayload | null>(
    null,
  );
  const [upgradePolicy, setUpgradePolicy] = useState<AppUpgradePolicy | null>(
    null,
  );
  const [diagnosticLogs, setDiagnosticLogs] = useState<OtlpLogRecord[]>([
    {
      severityText: 'INFO',
      body: 'PlayletStore session runtime initialized',
      attributes: { platform: Platform.OS },
    },
  ]);
  const [lastOtlpReport, setLastOtlpReport] =
    useState<OtlpReportResponse | null>(null);
  const perfCollectorRef = useRef<PerformanceMetricsCollector>(
    new PerformanceMetricsCollector(),
  );
  const mountStartedAtRef = useRef<number>(Date.now());
  const ttiRecordedRef = useRef<boolean>(false);
  const [perfSummary, setPerfSummary] = useState<PerformanceMetricsSummary>(() =>
    perfCollectorRef.current.getSummary(),
  );
  const [lastMetricsReportId, setLastMetricsReportId] = useState<string | null>(
    null,
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const recordDiagnosticEvent = useCallback(
    (
      severityText: OtlpLogRecord['severityText'],
      body: string,
      attributes?: Record<string, string | number | boolean>,
    ) => {
      // Privacy guardrail: strip any sensitive keys if accidentally passed
      const sanitized: Record<string, string | number | boolean> = {};
      if (attributes) {
        for (const [k, v] of Object.entries(attributes)) {
          if (/(token|password|secret|authorization|cookie)/i.test(k)) {
            continue;
          }
          sanitized[k] = v;
        }
      }
      setDiagnosticLogs((prev) => [
        ...prev.slice(-49),
        {
          timeUnixNano: `${Date.now()}000000`,
          severityText,
          body,
          attributes: sanitized,
        },
      ]);
    },
    [],
  );

  const clearAccountStateAtomically = useCallback(
    (purgeStorage = false) => {
      credentialsRef.current = { accessToken: null, refreshToken: null };
      const nextEpoch = storageRef.current.deactivateUser(purgeStorage);
      pendingReceiptStoreRef.current.clearForUserSwitch(null, nextEpoch);
      void analyticsRef.current!.switchUser('anonymous', nextEpoch);
      void pushCoordinatorRef.current!
        .onSessionChanged(null, nextEpoch)
        .then(() => {
          syncPushStatus();
        });
      experimentEngineRef.current!.resetForUserSwitch(nextEpoch);
      ringLoggerRef.current!.clearForUserSwitch(nextEpoch);
      evaluateVipCta(null, nextEpoch);
      syncCommercialCounters();
      syncPushStatus();
      setEpoch(nextEpoch);
      setPrivateImageTokenEpoch((prev) => prev + 1);
      setUser(null);
      setFavorites([]);
      setVipPosters([]);
      setVipPostersLockedReason(null);
      setUnlockedEpisodes([]);
      setPaymentOrders([]);
      setPaymentBusy(false);
      setPaymentMessage(null);
    },
    [evaluateVipCta, syncCommercialCounters, syncPushStatus],
  );

  // Wire single-flight token provider to PlayletApiClient
  useEffect(() => {
    apiRef.current.setTokenProvider({
      getAccessToken: () => credentialsRef.current.accessToken,
      getRefreshToken: () => credentialsRef.current.refreshToken,
      onTokensRefreshed: (session: AuthSession) => {
        credentialsRef.current = {
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
        };
        setUser(session.user);
        setPrivateImageTokenEpoch((prev) => prev + 1);
        recordDiagnosticEvent('INFO', 'Session token silently refreshed', {
          accountId: session.user.userId,
        });
      },
      onAuthExpired: (reason: string) => {
        clearAccountStateAtomically(false);
        recordDiagnosticEvent('WARN', 'Session expired, reverted to anonymous', {
          reason,
        });
        showToast('登录状态已过期，请重新登录');
      },
    });
  }, [clearAccountStateAtomically, recordDiagnosticEvent, showToast]);

  const markTtiReady = useCallback((durationMs?: number) => {
    if (ttiRecordedRef.current) return;
    ttiRecordedRef.current = true;
    const elapsed =
      durationMs ?? Math.max(1, Date.now() - mountStartedAtRef.current);
    perfCollectorRef.current.recordTti(elapsed, { platform: Platform.OS });
    setPerfSummary(perfCollectorRef.current.getSummary());
  }, []);

  const recordVideoTtff = useCallback(
    (durationMs: number, attributes?: Record<string, unknown>) => {
      perfCollectorRef.current.recordTtff(durationMs, attributes);
      setPerfSummary(perfCollectorRef.current.getSummary());
    },
    [],
  );

  // Wire automatic API latency measurement & initial feed TTI capture
  useEffect(() => {
    const client = apiRef.current;
    client.setOnApiLatency((endpoint, durationMs, statusCode) => {
      perfCollectorRef.current.recordApiLatency(endpoint, durationMs, statusCode);
      if (
        !ttiRecordedRef.current &&
        endpoint === '/api/v1/playlets' &&
        statusCode >= 200 &&
        statusCode < 300
      ) {
        ttiRecordedRef.current = true;
        perfCollectorRef.current.recordTti(
          Math.max(1, Date.now() - mountStartedAtRef.current),
          { platform: Platform.OS, trigger: 'initial_feed' },
        );
      }
      setPerfSummary(perfCollectorRef.current.getSummary());
    });
    return () => {
      client.setOnApiLatency(undefined);
    };
  }, []);

  const refreshFavorites = useCallback(async (): Promise<FavoriteItem[]> => {
    if (!credentialsRef.current.accessToken) {
      setFavorites([]);
      return [];
    }
    const res = await apiRef.current.fetchFavorites();
    setFavorites(res.items);
    storageRef.current.setFavoritesCache(res.items.map((f) => f.playletId));
    return res.items;
  }, []);

  const refreshVipPosters = useCallback(async (): Promise<void> => {
    if (!credentialsRef.current.accessToken) {
      setVipPosters([]);
      setVipPostersLockedReason(null);
      return;
    }
    try {
      const res = await apiRef.current.fetchVipPosters();
      setVipPosters(res.posters);
      setVipPostersLockedReason(null);
    } catch (err) {
      setVipPosters([]);
      if (err instanceof PlayletApiError && err.code === 'VIP_REQUIRED') {
        setVipPostersLockedReason(err.message);
      } else {
        setVipPostersLockedReason('无法加载 VIP 私密画廊');
      }
    }
  }, []);

  const refreshPaymentOrders = useCallback(async (): Promise<PaymentOrder[]> => {
    if (!credentialsRef.current.accessToken) {
      setPaymentOrders([]);
      return [];
    }
    try {
      const res = await apiRef.current.fetchPaymentOrders();
      const orders = Array.isArray(res.orders) ? res.orders : [];
      setPaymentOrders(orders);
      const unlockedFromOrders = orders
        .filter(
          (o) =>
            o.status === 'FULFILLED' &&
            o.skuId === 'episode_unlock' &&
            o.playletId &&
            o.episode !== undefined,
        )
        .map((o) => `${o.playletId}:ep-${o.episode}`);
      if (unlockedFromOrders.length > 0) {
        setUnlockedEpisodes((prev) =>
          Array.from(new Set([...prev, ...unlockedFromOrders])),
        );
      }
      return orders;
    } catch {
      setPaymentOrders([]);
      return [];
    }
  }, []);

  const login = useCallback(
    async (username: string, password: string): Promise<UserProfile> => {
      const session = await apiRef.current.login(username, password);
      credentialsRef.current = {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
      };
      const nextEpoch = storageRef.current.activateUser(session.user.userId);
      pendingReceiptStoreRef.current.clearForUserSwitch(
        session.user.userId,
        nextEpoch,
      );
      void analyticsRef.current!.switchUser(session.user.userId, nextEpoch);
      void pushCoordinatorRef.current!
        .onSessionChanged(session.user.userId, nextEpoch)
        .then(() => {
          syncPushStatus();
        });
      experimentEngineRef.current!.resetForUserSwitch(nextEpoch);
      ringLoggerRef.current!.clearForUserSwitch(nextEpoch);
      evaluateVipCta(session.user.userId, nextEpoch, session.user.tier);
      syncCommercialCounters();
      syncPushStatus();
      setEpoch(nextEpoch);
      setPrivateImageTokenEpoch((prev) => prev + 1);
      setUser(session.user);
      setFavorites([]);
      setVipPosters([]);
      setVipPostersLockedReason(null);
      setUnlockedEpisodes([]);
      setPaymentOrders([]);
      setPaymentBusy(false);
      setPaymentMessage(null);
      recordDiagnosticEvent('INFO', 'User authenticated via Session Lite', {
        accountId: session.user.userId,
        tier: session.user.tier,
        epoch: nextEpoch,
      });

      // Hydrate account-scoped resources after activation
      try {
        await Promise.all([
          refreshFavorites(),
          refreshVipPosters(),
          refreshPaymentOrders(),
        ]);
      } catch {
        // Non-blocking hydration
      }
      return session.user;
    },
    [
      evaluateVipCta,
      recordDiagnosticEvent,
      refreshFavorites,
      refreshPaymentOrders,
      refreshVipPosters,
      syncCommercialCounters,
      syncPushStatus,
    ],
  );

  const logout = useCallback(
    async (reason = 'user_logout'): Promise<void> => {
      try {
        if (credentialsRef.current.accessToken) {
          await apiRef.current.logout();
        }
      } catch {
        // Always complete local cleanup even if network fails
      } finally {
        clearAccountStateAtomically(false);
        recordDiagnosticEvent('INFO', 'User logged out and scoped artifacts cleared', {
          reason,
        });
      }
    },
    [clearAccountStateAtomically, recordDiagnosticEvent],
  );

  const switchAccount = useCallback(
    async (targetUsername: string, password = 'playlet123'): Promise<UserProfile> => {
      // Step 1: Atomically clear old account before rendering or fetching new account
      try {
        if (credentialsRef.current.accessToken) {
          await apiRef.current.logout();
        }
      } catch {
        // Ignore network errors on old logout
      }
      clearAccountStateAtomically(false);

      // Step 2: Authenticate target account (if this fails, app remains safely anonymous)
      return login(targetUsername, password);
    },
    [clearAccountStateAtomically, login],
  );

  const simulate401Refresh = useCallback(async () => {
    if (!user) {
      throw new PlayletApiError(401, 'UNAUTHORIZED', '请先登录账号');
    }
    const beforeCount = apiRef.current.getRefreshCount();
    await apiRef.current.expireAccessToken(user.username);
    // Trigger concurrent protected requests to verify single-flight 401 refresh
    await Promise.all([
      apiRef.current.fetchProfile(),
      refreshFavorites(),
    ]);
    const afterCount = apiRef.current.getRefreshCount();
    showToast(`401 静默刷新成功（刷新次数 +${afterCount - beforeCount}）`);
    return {
      refreshed: afterCount > beforeCount,
      refreshCount: afterCount - beforeCount,
    };
  }, [refreshFavorites, showToast, user]);

  const favoriteIds = useMemo(
    () => new Set(favorites.map((item) => item.playletId)),
    [favorites],
  );

  const toggleFavorite = useCallback(
    async (playletId: string): Promise<boolean> => {
      if (!credentialsRef.current.accessToken) {
        throw new PlayletApiError(401, 'UNAUTHORIZED', '请先登录后追剧');
      }
      const currentlyFavorited = favoriteIds.has(playletId);
      const res = currentlyFavorited
        ? await apiRef.current.removeFavorite(playletId)
        : await apiRef.current.addFavorite(playletId);
      await refreshFavorites();
      analyticsRef.current!.track('playlet_favorite', {
        playletId,
        action: res.isFavorited ? 'add' : 'remove',
      });
      ringLoggerRef.current!.info('favorite', 'Playlet favorite toggled', {
        playletId,
        isFavorited: res.isFavorited,
      });
      syncCommercialCounters();
      return res.isFavorited;
    },
    [favoriteIds, refreshFavorites, syncCommercialCounters],
  );

  const saveWatchProgress = useCallback(
    (playletId: string, episodeNumber: number, positionSec: number) => {
      if (!user) return;
      storageRef.current.setWatchProgress({
        playletId,
        episodeNumber,
        positionSec,
        updatedAt: Date.now(),
      });
    },
    [user],
  );

  const getWatchProgress = useCallback(
    (playletId: string): WatchProgress | null => {
      if (!user) return null;
      return storageRef.current.getWatchProgress(playletId);
    },
    [user],
  );

  const getSessionLiteSnapshot = useCallback((): SessionLiteSnapshot => {
    return Object.freeze({
      status: user ? 'authenticated' : 'anonymous',
      accountId: user ? user.userId : 'none',
      epoch,
      hasAccessToken: Boolean(credentialsRef.current.accessToken),
    });
  }, [epoch, user]);

  const getPrivateImageHeaders = useCallback((): Record<string, string> | null => {
    const token = credentialsRef.current.accessToken;
    if (!user || !token) return null;
    return {
      Authorization: `Bearer ${token}`,
      'X-Foundation-Image-Token': token,
    };
  }, [user]);

  const getVideoAuthToken = useCallback((): string | null => {
    const token = credentialsRef.current.accessToken;
    if (!user || !token) return null;
    return token;
  }, [user]);

  const setPendingIntent = useCallback((intent: PendingIntent | null) => {
    if (intent) {
      pendingIntentRef.current.set(intent);
    } else {
      pendingIntentRef.current.clear();
    }
    setPendingIntentState(intent);
  }, []);

  const consumePendingIntent = useCallback((): PendingIntent | null => {
    const consumed = pendingIntentRef.current.consume();
    setPendingIntentState(null);
    return consumed;
  }, []);

  const setConnectivityOnline = useCallback(
    (online: boolean, type?: 'Wi-Fi' | 'Cellular' | 'None') => {
      setConnectivity({
        online,
        type: type ?? (online ? 'Wi-Fi' : 'None'),
        updatedAt: new Date().toISOString(),
      });
    },
    [],
  );

  const requestPermission = useCallback(
    (kind: PermissionKind): PermissionStatusValue => {
      let nextStatus: PermissionStatusValue = 'granted';
      setPermissions((prev) => {
        const current = prev[kind];
        if (current === 'denied') {
          nextStatus = 'granted';
        } else if (current === 'granted') {
          nextStatus = 'blocked';
        } else {
          nextStatus = 'granted';
        }
        return { ...prev, [kind]: nextStatus };
      });
      recordDiagnosticEvent('INFO', `Permission updated: ${kind}`, {
        permission: kind,
        status: nextStatus,
      });
      return nextStatus;
    },
    [recordDiagnosticEvent],
  );

  const openOsSettings = useCallback(
    (kind: PermissionKind) => {
      setPermissions((prev) => ({ ...prev, [kind]: 'granted' }));
      showToast(`已从系统设置返回并刷新${kind === 'camera' ? '相机' : '相册'}权限`);
    },
    [showToast],
  );

  const refreshRemoteConfig = useCallback(async (): Promise<RemoteConfigPayload> => {
    const cfg = await apiRef.current.fetchRemoteConfig(Platform.OS, '1.0.0');
    setRemoteConfig(cfg);
    recordDiagnosticEvent('INFO', 'Remote config refreshed', {
      configVersion: cfg.configVersion,
    });
    return cfg;
  }, [recordDiagnosticEvent]);

  const checkAppUpgrade = useCallback(async (): Promise<AppUpgradePolicy> => {
    const policy = await apiRef.current.checkUpgrade(Platform.OS, '1.0.0');
    setUpgradePolicy(policy);
    recordDiagnosticEvent('INFO', 'Upgrade policy checked', {
      latestVersion: policy.latestVersion,
      forceUpgrade: policy.forceUpgrade,
    });
    return policy;
  }, [recordDiagnosticEvent]);

  const dismissUpgradeModal = useCallback(() => {
    setUpgradePolicy((prev) => (prev?.forceUpgrade ? prev : null));
  }, []);

  const reportOtlpLogs = useCallback(async (): Promise<OtlpReportResponse> => {
    const snapshot = getSessionLiteSnapshot();
    const records: OtlpLogRecord[] = [
      ...diagnosticLogs,
      {
        severityText: 'INFO',
        body: 'Manual OTLP diagnostic report',
        attributes: {
          accountId: snapshot.accountId,
          sessionStatus: snapshot.status,
          epoch: snapshot.epoch,
          hasAccessToken: snapshot.hasAccessToken,
          online: connectivity.online,
        },
      },
    ];
    const res = await apiRef.current.sendOtlpLogs(records);
    setLastOtlpReport(res);
    showToast(`诊断日志上报成功 (${res.reportId})`);
    return res;
  }, [connectivity.online, diagnosticLogs, getSessionLiteSnapshot, showToast]);

  const reportPerformanceMetrics =
    useCallback(async (): Promise<OtlpMetricsReportResponse> => {
      const snapshot = getSessionLiteSnapshot();
      const payload = perfCollectorRef.current.buildOtlpMetricsPayload(
        'playlet-store-mobile',
        {
          platform: Platform.OS,
          accountId: snapshot.accountId,
          sessionStatus: snapshot.status,
          epoch: snapshot.epoch,
          hasAccessToken: snapshot.hasAccessToken,
        },
      );
      const res = await apiRef.current.reportOtlpMetrics(payload);
      setLastMetricsReportId(res.reportId);
      showToast(`性能指标上报成功 (${res.reportId})`);
      return res;
    }, [getSessionLiteSnapshot, showToast]);

  const purchaseProduct = useCallback(
    async (
      skuId: 'vip_monthly' | 'vip_quarterly' | 'episode_unlock',
      options?: { playletId?: string; episode?: number },
    ): Promise<PaymentResult> => {
      setPaymentBusy(true);
      setPaymentMessage(null);
      try {
        const paymentPlatform: PaymentPlatform =
          Platform.OS === 'ios'
            ? 'ios'
            : Platform.OS === 'android'
              ? 'android'
              : 'mock';
        const scopeKey =
          skuId === 'episode_unlock' &&
          options?.playletId &&
          options?.episode !== undefined
            ? `${options.playletId}:ep-${options.episode}`
            : undefined;

        const result = await paymentCoordinatorRef.current.purchase({
          userId: user?.userId ?? null,
          sessionEpoch: epoch,
          skuId,
          platform: paymentPlatform,
          ...(scopeKey !== undefined ? { scopeKey } : {}),
          ...(options?.playletId !== undefined
            ? { playletId: options.playletId }
            : {}),
          ...(options?.episode !== undefined
            ? { episode: options.episode }
            : {}),
        });

        if (result.ok) {
          analyticsRef.current!.track('vip_purchase', {
            skuId,
            ok: true,
            ...(result.orderId ? { orderId: result.orderId } : {}),
          });
          ringLoggerRef.current!.info('payment', 'Payment purchase fulfilled', {
            skuId,
            orderId: result.orderId ?? '',
          });
          syncCommercialCounters();
          if (result.tierUpgradedTo === 'vip') {
            setUser((prev) =>
              prev
                ? {
                    ...prev,
                    tier: 'vip',
                    vipExpireAt: prev.vipExpireAt ?? '2027-12-31T23:59:59Z',
                  }
                : prev,
            );
            await Promise.all([refreshVipPosters(), refreshPaymentOrders()]);
            const msg = 'VIP 开通成功，已立即解锁全站 VIP 剧集与私密画廊';
            setPaymentMessage(msg);
            showToast(msg);
          } else if (result.unlockedEpisodeKey) {
            const unlockedKey = result.unlockedEpisodeKey;
            setUnlockedEpisodes((prev) =>
              prev.includes(unlockedKey) ? prev : [...prev, unlockedKey],
            );
            await refreshPaymentOrders();
            const msg = '单集解锁成功，已立即开启播放';
            setPaymentMessage(msg);
            showToast(msg);
          } else {
            await refreshPaymentOrders();
            const msg = '订单已完成';
            setPaymentMessage(msg);
            showToast(msg);
          }
          recordDiagnosticEvent('INFO', 'Payment purchase fulfilled', {
            skuId,
            orderId: result.orderId ?? '',
          });
        } else {
          const errMsg = result.errorMessage ?? '支付未完成，请稍后重试';
          setPaymentMessage(errMsg);
          showToast(errMsg);
          recordDiagnosticEvent('WARN', 'Payment purchase failed', {
            skuId,
            errorCode: result.errorCode ?? 'UNKNOWN',
          });
        }

        return result;
      } finally {
        setPaymentBusy(false);
      }
    },
    [
      epoch,
      recordDiagnosticEvent,
      refreshPaymentOrders,
      refreshVipPosters,
      showToast,
      syncCommercialCounters,
      user,
    ],
  );

  const isEpisodeUnlocked = useCallback(
    (playletId: string, episode: number, isVip: boolean): boolean => {
      if (!isVip) return true;
      if (!user) return false;
      if (user.tier === 'vip') return true;
      return unlockedEpisodes.includes(`${playletId}:ep-${episode}`);
    },
    [unlockedEpisodes, user],
  );

  const grantPrivacyConsent = useCallback(async (): Promise<void> => {
    consentGateRef.current!.grant(PRIVACY_POLICY_VERSION);
    analyticsRef.current!.setConsentGranted(true);
    geTuiBridgeRef.current!.setConsentGranted(true);
    pushCoordinatorRef.current!.setConsentGranted(true);

    const activeUser = userRef.current;
    const activeEpoch = epochRef.current;
    if (activeUser) {
      await pushCoordinatorRef.current!.onSessionChanged(
        activeUser.userId,
        Math.max(1, activeEpoch),
      );
    }

    experimentEngineRef.current!.resetForUserSwitch(activeEpoch);
    evaluateVipCta(activeUser?.userId ?? null, activeEpoch, activeUser?.tier);
    ringLoggerRef.current!.info('privacy', 'Privacy consent granted', {
      policyVersion: PRIVACY_POLICY_VERSION,
    });
    setPrivacyConsentGranted(true);
    syncPushStatus();
    syncCommercialCounters();
  }, [evaluateVipCta, syncCommercialCounters, syncPushStatus]);

  const revokePrivacyConsent = useCallback(async (): Promise<void> => {
    consentGateRef.current!.revoke();
    analyticsRef.current!.setConsentGranted(false);
    await pushCoordinatorRef.current!.revokeConsent();
    await geTuiBridgeRef.current!.revokeConsent();
    ringLoggerRef.current!.warn('privacy', 'Privacy consent revoked', {
      policyVersion: PRIVACY_POLICY_VERSION,
    });
    setPrivacyConsentGranted(false);
    syncPushStatus();
    syncCommercialCounters();
  }, [syncCommercialCounters, syncPushStatus]);

  const setLocale = useCallback((nextLocale: 'zh-CN' | 'en-US') => {
    i18nEngineRef.current!.setLocale(nextLocale);
    setLocaleState(nextLocale);
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      // Reference `locale` so memoized consumers re-evaluate on language change
      void locale;
      return i18nEngineRef.current!.t(key, params);
    },
    [locale],
  );

  const formatPrice = useCallback(
    (amountCents: number): string => {
      const currency = locale === 'en-US' ? 'USD' : 'CNY';
      return formatCurrency({ amountCents, currency, locale });
    },
    [locale],
  );

  const simulateGeTuiPushClick = useCallback(
    (
      uri: string,
      targetUserId?: string,
    ): { routed: boolean; deepLinkUri?: string; reason?: string } => {
      if (
        !consentGateRef.current!.isGranted('push') ||
        !geTuiBridgeRef.current!.isInitialized()
      ) {
        ringLoggerRef.current!.warn('push', 'GeTui push click blocked (no consent)', {
          uri,
        });
        syncCommercialCounters();
        return { routed: false, reason: 'E_CONSENT_REQUIRED' };
      }

      const result = pushCoordinatorRef.current!.handleNotificationClick(
        {
          notificationId: `getui_${Date.now()}`,
          title: 'PlayletStore 剧集更新',
          body: '点击直达精选短剧',
          deepLinkUri: uri,
          receivedAt: new Date().toISOString(),
          ...(targetUserId ? { targetUserId } : {}),
        },
        () => {},
      );

      if (result.routed) {
        ringLoggerRef.current!.info('push', 'GeTui push click processed', {
          routed: true,
          uri,
        });
        syncCommercialCounters();
        return { routed: true, deepLinkUri: result.deepLinkUri };
      }

      ringLoggerRef.current!.info('push', 'GeTui push click processed', {
        routed: false,
        uri,
        reason: result.reason,
      });
      syncCommercialCounters();
      return { routed: false, reason: result.reason };
    },
    [syncCommercialCounters],
  );

  const sharePlaylet = useCallback(
    async (input: {
      playletId: string;
      title: string;
      episode: number;
      channel?: 'copy_link' | 'system_sheet' | 'save_poster';
    }): Promise<{ ok: boolean; errorCode?: string; shareUrl?: string }> => {
      const card = buildPlayletShareCard({
        playletId: input.playletId,
        title: input.title,
        episode: input.episode,
        channel: input.channel ?? 'copy_link',
      });
      const result = await shareCoordinatorRef.current!.share({
        title: card.title,
        text: card.text,
        url: card.url,
        deepLinkUri: card.deepLinkUri,
        channel: card.channel,
      });

      if (result.ok) {
        analyticsRef.current!.track('playlet_share', {
          playletId: input.playletId,
          episode: input.episode,
          channel: card.channel,
        });
        ringLoggerRef.current!.info('share', 'Playlet shared via ShareCoordinator', {
          playletId: input.playletId,
          episode: input.episode,
          channel: card.channel,
        });
        syncCommercialCounters();
        return { ok: true, shareUrl: card.deepLinkUri };
      }

      ringLoggerRef.current!.warn('share', 'Playlet share failed', {
        playletId: input.playletId,
        errorCode: result.errorCode ?? 'UNKNOWN',
      });
      syncCommercialCounters();
      return {
        ok: false,
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      };
    },
    [syncCommercialCounters],
  );

  const value = useMemo<PlayletStoreContextValue>(
    () => ({
      api: apiRef.current,
      scopedStorage: storageRef.current,
      campaignLoader: campaignLoaderRef.current,
      pendingIntent: pendingIntentState,
      setPendingIntent,
      consumePendingIntent,
      user,
      sessionStatus: user ? 'authenticated' : 'anonymous',
      epoch,
      privateImageTokenEpoch,
      getSessionLiteSnapshot,
      getPrivateImageHeaders,
      getVideoAuthToken,
      login,
      logout,
      switchAccount,
      simulate401Refresh,
      favorites,
      favoriteIds,
      refreshFavorites,
      toggleFavorite,
      saveWatchProgress,
      getWatchProgress,
      vipPosters,
      vipPostersLockedReason,
      refreshVipPosters,
      unlockedEpisodes,
      paymentOrders,
      paymentBusy,
      paymentMessage,
      purchaseProduct,
      isEpisodeUnlocked,
      connectivity,
      setConnectivityOnline,
      permissions,
      requestPermission,
      openOsSettings,
      remoteConfig,
      refreshRemoteConfig,
      upgradePolicy,
      checkAppUpgrade,
      dismissUpgradeModal,
      diagnosticLogs,
      lastOtlpReport,
      recordDiagnosticEvent,
      reportOtlpLogs,
      perfSummary,
      lastMetricsReportId,
      markTtiReady,
      recordVideoTtff,
      reportPerformanceMetrics,
      privacyConsentGranted,
      grantPrivacyConsent,
      revokePrivacyConsent,
      locale,
      setLocale,
      t,
      formatPrice,
      vipCtaVariant,
      pushStatus,
      simulateGeTuiPushClick,
      analyticsTrackedCount,
      ringLogCount,
      sharePlaylet,
      toastMessage,
      showToast,
    }),
    [
      pendingIntentState,
      setPendingIntent,
      consumePendingIntent,
      user,
      epoch,
      privateImageTokenEpoch,
      getSessionLiteSnapshot,
      getPrivateImageHeaders,
      getVideoAuthToken,
      login,
      logout,
      switchAccount,
      simulate401Refresh,
      favorites,
      favoriteIds,
      refreshFavorites,
      toggleFavorite,
      saveWatchProgress,
      getWatchProgress,
      vipPosters,
      vipPostersLockedReason,
      refreshVipPosters,
      unlockedEpisodes,
      paymentOrders,
      paymentBusy,
      paymentMessage,
      purchaseProduct,
      isEpisodeUnlocked,
      connectivity,
      setConnectivityOnline,
      permissions,
      requestPermission,
      openOsSettings,
      remoteConfig,
      refreshRemoteConfig,
      upgradePolicy,
      checkAppUpgrade,
      dismissUpgradeModal,
      diagnosticLogs,
      lastOtlpReport,
      recordDiagnosticEvent,
      reportOtlpLogs,
      perfSummary,
      lastMetricsReportId,
      markTtiReady,
      recordVideoTtff,
      reportPerformanceMetrics,
      privacyConsentGranted,
      grantPrivacyConsent,
      revokePrivacyConsent,
      locale,
      setLocale,
      t,
      formatPrice,
      vipCtaVariant,
      pushStatus,
      simulateGeTuiPushClick,
      analyticsTrackedCount,
      ringLogCount,
      sharePlaylet,
      toastMessage,
      showToast,
    ],
  );

  return React.createElement(
    PlayletStoreContext.Provider,
    { value },
    children,
  );
}

export function usePlayletStore(): PlayletStoreContextValue {
  const ctx = useContext(PlayletStoreContext);
  if (!ctx) {
    throw new Error('usePlayletStore must be used inside PlayletStoreProvider');
  }
  return ctx;
}
