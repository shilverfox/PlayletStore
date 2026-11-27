#!/usr/bin/env node
/**
 * PlayletStore Local Mock Business Backend (Node 24, zero external dependencies).
 * Implements the frozen API contract in docs/playlet-store/ARCHITECTURE.md.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath, URL } from 'node:url';
import zlib from 'node:zlib';

const DEFAULT_PORT = Number(process.env.PLAYLET_MOCK_PORT || 18080);
const SIGNING_SECRET = 'playletstore-release-hmac-secret-v1';

const DEMO_MP4_PATH = fileURLToPath(new URL('./assets/demo-playlet.mp4', import.meta.url));
let DEMO_MP4_BUFFER = null;
try {
  if (fs.existsSync(DEMO_MP4_PATH)) {
    const loaded = fs.readFileSync(DEMO_MP4_PATH);
    if (loaded.length > 0) {
      DEMO_MP4_BUFFER = loaded;
    }
  }
} catch {
  DEMO_MP4_BUFFER = null;
}

// Deterministic minimal valid 32x32 PNG generator (RGBA solid + stripe pattern)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function generatePng(seedText, width = 32, height = 32) {
  const hash = crypto.createHash('sha256').update(seedText).digest();
  const r = 60 + (hash[0] % 180);
  const g = 60 + (hash[1] % 180);
  const b = 60 + (hash[2] % 180);
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      const accent = (x + y) % 8 < 2 ? 30 : 0;
      raw[px] = Math.min(255, r + accent);
      raw[px + 1] = Math.min(255, g + accent);
      raw[px + 2] = Math.min(255, b + accent);
      raw[px + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Deterministic minimal valid ISO BMFF MP4 buffer generator (~4 KB: ftyp + moov + mdat)
function mp4Box(type, ...payloads) {
  const body = payloads.length === 1 ? payloads[0] : Buffer.concat(payloads);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + body.length, 0);
  header.write(type, 4, 4, 'ascii');
  return Buffer.concat([header, body]);
}

export function buildDemoMp4Buffer(episodeSeed) {
  // ftyp box: major brand 'isom', minor version 512, compatible brands 'isom', 'iso2', 'mp41', 'mp42'
  const ftypPayload = Buffer.alloc(24);
  ftypPayload.write('isom', 0, 4, 'ascii');
  ftypPayload.writeUInt32BE(0x00000200, 4);
  ftypPayload.write('isom', 8, 4, 'ascii');
  ftypPayload.write('iso2', 12, 4, 'ascii');
  ftypPayload.write('mp41', 16, 4, 'ascii');
  ftypPayload.write('mp42', 20, 4, 'ascii');
  const ftyp = mp4Box('ftyp', ftypPayload);

  // mvhd (Movie Header Box, version 0, 100 bytes payload)
  const mvhdPayload = Buffer.alloc(100);
  mvhdPayload.writeUInt32BE(1000, 12); // timescale = 1000
  mvhdPayload.writeUInt32BE(90000, 16); // duration = 90s
  mvhdPayload.writeUInt32BE(0x00010000, 20); // rate = 1.0
  mvhdPayload.writeUInt16BE(0x0100, 24); // volume = 1.0
  // unity matrix (36 bytes at offset 36)
  mvhdPayload.writeUInt32BE(0x00010000, 36);
  mvhdPayload.writeUInt32BE(0x00010000, 52);
  mvhdPayload.writeUInt32BE(0x40000000, 68);
  mvhdPayload.writeUInt32BE(2, 96); // next_track_ID = 2
  const mvhd = mp4Box('mvhd', mvhdPayload);

  // udta box embedding deterministic episode seed tag
  const seedTag = Buffer.from(String(episodeSeed), 'utf8');
  const udta = mp4Box('udta', mp4Box('name', seedTag));
  const moov = mp4Box('moov', mvhd, udta);

  // mdat box: deterministic ~4 KB payload derived from episodeSeed
  const mdatPayloadSize = 4096;
  const mdatPayload = Buffer.alloc(mdatPayloadSize);
  let block = crypto.createHash('sha256').update(`mp4:${episodeSeed}`).digest();
  for (let offset = 0; offset < mdatPayloadSize; offset += block.length) {
    if (offset > 0) {
      block = crypto.createHash('sha256').update(block).digest();
    }
    block.copy(mdatPayload, offset, 0, Math.min(block.length, mdatPayloadSize - offset));
  }
  const mdat = mp4Box('mdat', mdatPayload);

  return Buffer.concat([ftyp, moov, mdat]);
}

const CATEGORIES = ['urban', 'suspense', 'costume', 'scifi'];
const CATEGORY_TITLES = {
  urban: ['逆光总裁的秘密契约', '闪婚后大佬天天宠我', '星光之下重逢你', '霓虹律政风云', '顶楼继承人归来', '云端咖啡馆的约定'],
  suspense: ['暗夜追凶', '第七号证人', '迷雾列车 0 点整', '消失的指纹', '沉默证词', '镜面反转'],
  costume: ['凤鸣长安赋', '锦衣夜行录', '青鸾将军令', '长安诡事簿', '盛唐第一女掌柜', '雪夜归舟'],
  scifi: ['星际回响 2099', '时间折叠者', '量子记忆商店', '赛博轨道侦探', '深空休眠舱', '平行宇宙来信'],
};

function buildPlaylets() {
  const list = [];
  let seq = 1001;
  for (let i = 0; i < 6; i++) {
    for (const category of CATEGORIES) {
      const id = `pl-${seq++}`;
      const title = CATEGORY_TITLES[category][i];
      list.push({
        id,
        title,
        subtitle: `${category === 'suspense' ? '高能反转悬疑短剧' : category === 'urban' ? '都市情感爆款短剧' : category === 'costume' ? '古风权谋精品短剧' : '硬核脑洞科幻短剧'} · 每集 90 秒`,
        category,
        coverUrl: `/assets/public/cover-${id}.png`,
        bannerUrl: seq <= 1004 ? `/assets/public/banner-${id}.png` : undefined,
        totalEpisodes: 20,
        freeEpisodes: 5,
        vipOnly: true,
        rating: Number((8.8 + ((seq % 10) * 0.1)).toFixed(1)),
        hotScore: 99000 - (seq - 1001) * 1850,
        description: `《${title}》是 PlayletStore 独家精品短剧，共 20 集（前 5 集免费试看，6–20 集 VIP 专享）。剧情紧凑、高能不断，全面验证三端短剧基座体验。`,
      });
    }
  }
  return list;
}

const PLAYLETS = buildPlaylets();

const USERS = {
  alice: {
    password: 'playlet123',
    profile: {
      userId: 'u_alice',
      username: 'alice',
      nickname: '爱丽丝（VIP）',
      avatarUrl: '/assets/public/avatar-alice.png',
      tier: 'vip',
      vipExpireAt: '2027-12-31T23:59:59Z',
    },
  },
  bob: {
    password: 'playlet123',
    profile: {
      userId: 'u_bob',
      username: 'bob',
      nickname: '鲍勃（普通用户）',
      avatarUrl: '/assets/public/avatar-bob.png',
      tier: 'standard',
    },
  },
};

const VIP_POSTERS = [
  { id: 'vp-1', title: '暗夜追凶 · 导演手绘典藏海报', imageUrl: '/assets/private/vip-poster-1.png', playletId: 'pl-1002', requiredTier: 'vip' },
  { id: 'vp-2', title: '凤鸣长安赋 · 角色定妆私密剧照', imageUrl: '/assets/private/vip-poster-2.png', playletId: 'pl-1003', requiredTier: 'vip' },
  { id: 'vp-3', title: '星际回响 2099 · 概念艺术原画', imageUrl: '/assets/private/vip-poster-3.png', playletId: 'pl-1004', requiredTier: 'vip' },
  { id: 'vp-4', title: '逆光总裁的秘密契约 · 番外彩蛋海报', imageUrl: '/assets/private/vip-poster-4.png', playletId: 'pl-1001', requiredTier: 'vip' },
];

const PAYMENT_PRODUCTS = [
  {
    skuId: 'vip_monthly',
    title: 'VIP 畅看月卡',
    subtitle: '解锁全部 VIP 剧集与私密高清海报',
    amountCents: 1990,
    currency: 'CNY',
    kind: 'subscription',
  },
  {
    skuId: 'vip_quarterly',
    title: 'VIP 尊享季卡',
    subtitle: '90 天全站短剧无限制畅看',
    amountCents: 4990,
    currency: 'CNY',
    kind: 'subscription',
  },
  {
    skuId: 'episode_unlock',
    title: '单集解锁券',
    subtitle: '永久解锁当前 VIP 剧集',
    amountCents: 190,
    currency: 'CNY',
    kind: 'consumable',
  },
];

const REMOTE_BUNDLE_SOURCE = `// PlayletStore VIP Campaign Remote Module v1.0.0
export const VIP_CAMPAIGN_REMOTE_PAYLOAD = {
  moduleName: "vip-campaign",
  version: "1.0.0",
  campaignTitle: "暑期短剧 VIP 狂欢季",
  subtitle: "全场 20 部独家短剧 VIP 剧集畅看，限量私密海报解锁",
  countdownText: "距活动结束 02 天 14:35:20",
  featuredPlayletIds: ["pl-1001", "pl-1002", "pl-1003", "pl-1004"]
};
`;

const VIP_ACTIVITY_H5_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <title>PlayletStore · H5 活动会场（JSBridge 实测）</title>
  <style>
    :root {
      --bg: #0b1020;
      --card: #141c33;
      --card-border: rgba(255, 255, 255, 0.08);
      --text: #f3f6ff;
      --muted: #98a4c7;
      --gold: #f5c451;
      --gold-soft: rgba(245, 196, 81, 0.14);
      --accent: #5b8cff;
      --ok: #34d399;
      --warn: #fbbf24;
      --err: #f87171;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", Arial, sans-serif;
      background: radial-gradient(circle at top right, rgba(91, 140, 255, 0.2), transparent 45%),
                  radial-gradient(circle at top left, rgba(245, 196, 81, 0.16), transparent 40%),
                  var(--bg);
      color: var(--text);
      padding: calc(16px + env(safe-area-inset-top, 0px)) 16px calc(24px + env(safe-area-inset-bottom, 0px));
    }
    .container {
      max-width: 520px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .hero {
      background: linear-gradient(135deg, rgba(245, 196, 81, 0.18), rgba(91, 140, 255, 0.14));
      border: 1px solid rgba(245, 196, 81, 0.3);
      border-radius: 16px;
      padding: 18px 16px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: var(--gold);
      background: var(--gold-soft);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 10px;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 19px;
      line-height: 1.35;
      letter-spacing: 0.2px;
    }
    .subtitle {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
      color: var(--muted);
    }
    .status-bar {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 12px 14px;
      border-radius: 12px;
      background: var(--card);
      border: 1px solid var(--card-border);
      font-size: 13px;
      line-height: 1.45;
    }
    .status-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      margin-top: 5px;
      flex-shrink: 0;
      background: var(--warn);
      box-shadow: 0 0 0 4px rgba(251, 191, 36, 0.15);
    }
    .status-bar.ready .status-dot {
      background: var(--ok);
      box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.18);
    }
    .card {
      background: var(--card);
      border: 1px solid var(--card-border);
      border-radius: 16px;
      padding: 14px;
    }
    .section-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
      margin: 0 0 12px;
      text-transform: uppercase;
      letter-spacing: 0.6px;
    }
    .actions {
      display: grid;
      grid-template-columns: 1fr;
      gap: 10px;
    }
    button.bridge-btn {
      width: 100%;
      appearance: none;
      border: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(255, 255, 255, 0.04);
      color: var(--text);
      border-radius: 12px;
      padding: 13px 14px;
      text-align: left;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 4px;
      transition: transform 0.12s ease, background 0.15s ease, border-color 0.15s ease;
    }
    button.bridge-btn:active {
      transform: scale(0.985);
      background: rgba(91, 140, 255, 0.16);
      border-color: rgba(91, 140, 255, 0.5);
    }
    button.bridge-btn.primary {
      background: linear-gradient(135deg, rgba(245, 196, 81, 0.22), rgba(245, 196, 81, 0.08));
      border-color: rgba(245, 196, 81, 0.35);
    }
    button.bridge-btn.danger {
      background: rgba(248, 113, 113, 0.1);
      border-color: rgba(248, 113, 113, 0.28);
    }
    .btn-meta {
      font-size: 12px;
      font-weight: 400;
      color: var(--muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      word-break: break-all;
    }
    .console-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 10px;
    }
    .clear-btn {
      appearance: none;
      border: 1px solid var(--card-border);
      background: transparent;
      color: var(--muted);
      border-radius: 8px;
      padding: 4px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    pre#bridge-output {
      margin: 0;
      padding: 12px;
      min-height: 150px;
      max-height: 320px;
      overflow: auto;
      border-radius: 12px;
      background: #070b16;
      border: 1px solid rgba(255, 255, 255, 0.06);
      color: #cfe0ff;
      font-size: 12px;
      line-height: 1.5;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      white-space: pre-wrap;
      word-break: break-word;
    }
  </style>
</head>
<body>
  <main class="container">
    <section class="hero">
      <div class="badge">VIP 活动会场 · Live JSBridge</div>
      <h1>PlayletStore · H5 活动会场（JSBridge 实测）</h1>
      <p class="subtitle">点击下方受控能力按钮，实时验证宿主 WebView 注入的 <code>window.FoundationBridge.invoke</code> 双向通信与权限隔离。</p>
    </section>

    <section id="bridge-status" class="status-bar" role="status" aria-live="polite">
      <span class="status-dot" aria-hidden="true"></span>
      <span id="bridge-status-text">正在检测 window.FoundationBridge 注入状态...</span>
    </section>

    <section class="card">
      <h2 class="section-title">JSBridge 交互测试</h2>
      <div class="actions">
        <button type="button" class="bridge-btn" id="btn-get-app-info" data-method="getAppInfo">
          <span>获取 App 信息 (getAppInfo)</span>
          <span class="btn-meta">FoundationBridge.invoke('getAppInfo', {})</span>
        </button>
        <button type="button" class="bridge-btn" id="btn-get-auth-header" data-method="getAuthHeader">
          <span>获取受控鉴权头 (getAuthHeader)</span>
          <span class="btn-meta">FoundationBridge.invoke('getAuthHeader', {})</span>
        </button>
        <button type="button" class="bridge-btn primary" id="btn-open-deep-link" data-method="openDeepLink">
          <span>直达热剧第 4 集 (openDeepLink)</span>
          <span class="btn-meta">FoundationBridge.invoke('openDeepLink', { uri: 'playletstore://playlet/pl-1001?episode=4' })</span>
        </button>
        <button type="button" class="bridge-btn danger" id="btn-close-webview" data-method="closeWebView">
          <span>关闭当前 H5 (closeWebView)</span>
          <span class="btn-meta">FoundationBridge.invoke('closeWebView', {})</span>
        </button>
      </div>
    </section>

    <section class="card">
      <div class="console-header">
        <h2 class="section-title" style="margin: 0;">实时返回控制台</h2>
        <button type="button" class="clear-btn" id="btn-clear-output">清空</button>
      </div>
      <pre id="bridge-output">等待调用 JSBridge...</pre>
    </section>
  </main>

  <script>
    (function () {
      var outputEl = document.getElementById('bridge-output');
      var statusEl = document.getElementById('bridge-status');
      var statusTextEl = document.getElementById('bridge-status-text');

      function hasBridge() {
        return Boolean(
          window.FoundationBridge &&
          typeof window.FoundationBridge.invoke === 'function'
        );
      }

      function renderOutput(payload) {
        outputEl.textContent = JSON.stringify(payload, null, 2);
      }

      function updateBridgeStatus() {
        if (hasBridge()) {
          statusEl.classList.add('ready');
          statusTextEl.textContent = '已检测到 window.FoundationBridge，可直接点击下方按钮进行实时调用。';
        } else {
          statusEl.classList.remove('ready');
          statusTextEl.textContent = '尚未检测到 window.FoundationBridge 注入（若在普通浏览器中预览属正常现象，请在 PlayletStore App WebView 中打开以实测原生能力）。';
        }
      }

      async function callBridge(method, params) {
        updateBridgeStatus();
        var invokedAt = new Date().toISOString();
        if (!hasBridge()) {
          renderOutput({
            ok: false,
            error: 'BRIDGE_NOT_INJECTED',
            message: 'window.FoundationBridge 尚未注入，请在 PlayletStore 宿主 WebView 容器中运行。',
            method: method,
            params: params,
            invokedAt: invokedAt
          });
          return;
        }
        renderOutput({
          status: 'pending',
          method: method,
          params: params,
          invokedAt: invokedAt
        });
        try {
          var response = await window.FoundationBridge.invoke(method, params);
          renderOutput({
            ok: true,
            method: method,
            params: params,
            invokedAt: invokedAt,
            response: response === undefined ? null : response
          });
        } catch (err) {
          renderOutput({
            ok: false,
            method: method,
            params: params,
            invokedAt: invokedAt,
            error: err && err.message ? err.message : String(err)
          });
        }
      }

      document.getElementById('btn-get-app-info').addEventListener('click', function () {
        callBridge('getAppInfo', {});
      });
      document.getElementById('btn-get-auth-header').addEventListener('click', function () {
        callBridge('getAuthHeader', {});
      });
      document.getElementById('btn-open-deep-link').addEventListener('click', function () {
        callBridge('openDeepLink', { uri: 'playletstore://playlet/pl-1001?episode=4' });
      });
      document.getElementById('btn-close-webview').addEventListener('click', function () {
        callBridge('closeWebView', {});
      });
      document.getElementById('btn-clear-output').addEventListener('click', function () {
        outputEl.textContent = '等待调用 JSBridge...';
      });

      updateBridgeStatus();
      window.addEventListener('FoundationBridgeReady', updateBridgeStatus);
    })();
  </script>
</body>
</html>
`;

function sha256Hex(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function hmacSign(payload) {
  return crypto.createHmac('sha256', SIGNING_SECRET).update(payload).digest('hex');
}

export function createPlayletMockServer() {
  const state = {
    accessTokens: new Map(), // token -> { username, expired: false }
    refreshTokens: new Map(), // token -> { username, expired: false }
    favorites: new Map(), // username -> Map<playletId, createdAt>
    userUnlockedEpisodes: new Map(), // userId -> Set<`${playletId}:ep-${episode}`>
    userUpgradedVip: new Set(), // Set<userId>
    paymentOrders: new Map(), // orderId -> Order
    ordersByIdempotency: new Map(), // `${userId}:${idempotencyKey}` -> orderId
    campaignMode: 'normal', // normal | tampered_hash | invalid_signature
    upgradeMode: 'none', // none | optional | force
    configVersionSeq: 1,
    otlpReports: [],
    otlpMetricsReports: [],
  };

  function resetPaymentState() {
    state.userUpgradedVip.clear();
    state.userUnlockedEpisodes.clear();
    state.paymentOrders.clear();
    state.ordersByIdempotency.clear();
  }

  function resetState() {
    state.accessTokens.clear();
    state.refreshTokens.clear();
    state.favorites.clear();
    state.favorites.set('alice', new Map([['pl-1001', '2026-11-24T12:00:00Z']]));
    state.favorites.set('bob', new Map([['pl-1003', '2026-11-24T13:00:00Z']]));
    resetPaymentState();
    state.campaignMode = 'normal';
    state.upgradeMode = 'none';
    state.configVersionSeq = 1;
    state.otlpReports = [];
    state.otlpMetricsReports = [];
  }

  resetState();

  function getEffectiveUserTier(user) {
    return user.tier === 'vip' || state.userUpgradedVip.has(user.userId) ? 'vip' : 'standard';
  }

  function getEffectiveUserProfile(user) {
    const effectiveTier = getEffectiveUserTier(user);
    return {
      ...user,
      tier: effectiveTier,
      ...(effectiveTier === 'vip' && !user.vipExpireAt ? { vipExpireAt: '2027-12-31T23:59:59Z' } : {}),
    };
  }

  function isEpisodeUnlockedForUser(user, playletId, episode) {
    if (getEffectiveUserTier(user) === 'vip') return true;
    const unlockedSet = state.userUnlockedEpisodes.get(user.userId);
    return Boolean(unlockedSet && unlockedSet.has(`${playletId}:ep-${episode}`));
  }

  function issueTokens(username) {
    const nonce = crypto.randomBytes(8).toString('hex');
    const accessToken = `at_${username}_${nonce}`;
    const refreshToken = `rt_${username}_${nonce}`;
    state.accessTokens.set(accessToken, { username, expired: false });
    state.refreshTokens.set(refreshToken, { username, expired: false });
    return {
      accessToken,
      refreshToken,
      expiresInSec: 3600,
      user: getEffectiveUserProfile(USERS[username].profile),
    };
  }

  function extractBearer(req) {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    const imgTok = req.headers['x-foundation-image-token'];
    if (typeof imgTok === 'string' && imgTok.trim()) return imgTok.trim();
    const videoTok = req.headers['x-foundation-video-token'];
    if (typeof videoTok === 'string' && videoTok.trim()) return videoTok.trim();
    return null;
  }

  function authenticate(req) {
    const token = extractBearer(req);
    if (!token) return { ok: false, status: 401, code: 'UNAUTHORIZED', message: '缺少有效登录凭证' };
    const record = state.accessTokens.get(token);
    if (!record) return { ok: false, status: 401, code: 'UNAUTHORIZED', message: '登录凭证无效或已登出' };
    if (record.expired) return { ok: false, status: 401, code: 'TOKEN_EXPIRED', message: '访问令牌已过期，请刷新会话' };
    return { ok: true, token, username: record.username, user: USERS[record.username].profile };
  }

  function sendJson(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Foundation-Image-Token, X-Foundation-Video-Token, Range',
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
    });
    res.end(payload);
  }

  function sendError(res, status, code, message) {
    sendJson(res, status, { error: { code, message } });
  }

  function sendVideoStream(req, res, buffer, extraHeaders = {}) {
    const total = buffer.length;
    const baseHeaders = {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
      ...extraHeaders,
    };
    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
      const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/);
      if (!match || (!match[1] && !match[2])) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}`, 'Content-Length': 0 });
        res.end();
        return;
      }
      let start;
      let end;
      if (!match[1]) {
        const suffix = Number(match[2]);
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= total || start > end) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}`, 'Content-Length': 0 });
        res.end();
        return;
      }
      const chunk = buffer.subarray(start, end + 1);
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': chunk.length,
      });
      res.end(req.method === 'HEAD' ? undefined : chunk);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': total,
    });
    res.end(req.method === 'HEAD' ? undefined : buffer);
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', (chunk) => {
        data += chunk;
        if (data.length > 1024 * 1024) {
          reject(new Error('Body too large'));
          req.destroy();
        }
      });
      req.on('end', () => {
        if (!data) return resolve({});
        try {
          resolve(JSON.parse(data));
        } catch {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Foundation-Image-Token, X-Foundation-Video-Token, Range',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
        });
        res.end();
        return;
      }

      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const { pathname, searchParams } = url;

      // Health
      if (req.method === 'GET' && pathname === '/health') {
        return sendJson(res, 200, { status: 'ok', service: 'playlet-mock-server' });
      }

      // Live Interactive H5 JSBridge Activity Page
      if (req.method === 'GET' && pathname === '/h5/vip-activity') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(VIP_ACTIVITY_H5_HTML),
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(VIP_ACTIVITY_H5_HTML);
        return;
      }

      // Public PNG assets
      if (req.method === 'GET' && pathname.startsWith('/assets/public/')) {
        const filename = pathname.slice('/assets/public/'.length);
        if (filename === 'missing.png') {
          return sendError(res, 404, 'NOT_FOUND', '图片资源不存在');
        }
        const png = generatePng(`public:${filename}`);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'public, max-age=300' });
        res.end(png);
        return;
      }

      // Private VIP PNG assets (strict auth)
      if (req.method === 'GET' && pathname.startsWith('/assets/private/')) {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        if (getEffectiveUserTier(auth.user) !== 'vip') {
          return sendError(res, 403, 'VIP_REQUIRED', '仅限 VIP 会员访问私密高清海报');
        }
        const filename = pathname.slice('/assets/private/'.length);
        const png = generatePng(`private:${auth.username}:${filename}`, 48, 48);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'no-store' });
        res.end(png);
        return;
      }

      // Public free episode MP4 streaming (episodes 1-5, HTTP Range supported)
      const publicVideoMatch = pathname.match(/^\/assets\/video\/public\/([^/]+)\/ep-(\d+)\.mp4$/);
      if ((req.method === 'GET' || req.method === 'HEAD') && publicVideoMatch) {
        const [, playletId, epStr] = publicVideoMatch;
        const playlet = PLAYLETS.find((p) => p.id === playletId);
        const ep = Number(epStr);
        if (!playlet || !Number.isInteger(ep) || ep < 1 || ep > playlet.freeEpisodes) {
          if (req.method === 'HEAD') {
            res.writeHead(404);
            res.end();
            return;
          }
          return sendError(res, 404, 'NOT_FOUND', '公开剧集视频不存在');
        }
        const mp4 = DEMO_MP4_BUFFER || buildDemoMp4Buffer(`public:${playlet.id}:ep-${ep}`);
        return sendVideoStream(req, res, mp4, { 'Cache-Control': 'public, max-age=300' });
      }

      // Private VIP episode MP4 streaming (episodes 6-20, strict auth + HTTP Range supported)
      const privateVideoMatch = pathname.match(/^\/assets\/video\/private\/([^/]+)\/ep-(\d+)\.mp4$/);
      if ((req.method === 'GET' || req.method === 'HEAD') && privateVideoMatch) {
        const auth = authenticate(req);
        if (!auth.ok) {
          if (req.method === 'HEAD') {
            res.writeHead(auth.status);
            res.end();
            return;
          }
          return sendError(res, auth.status, auth.code, auth.message);
        }
        const [, playletId, epStr] = privateVideoMatch;
        const ep = Number(epStr);
        if (!isEpisodeUnlockedForUser(auth.user, playletId, ep)) {
          if (req.method === 'HEAD') {
            res.writeHead(403);
            res.end();
            return;
          }
          return sendError(res, 403, 'VIP_REQUIRED', '仅限 VIP 会员观看该剧集视频');
        }
        const playlet = PLAYLETS.find((p) => p.id === playletId);
        if (!playlet || !Number.isInteger(ep) || ep <= playlet.freeEpisodes || ep > playlet.totalEpisodes) {
          if (req.method === 'HEAD') {
            res.writeHead(404);
            res.end();
            return;
          }
          return sendError(res, 404, 'NOT_FOUND', 'VIP 剧集视频不存在');
        }
        const mp4 = DEMO_MP4_BUFFER || buildDemoMp4Buffer(`private:${playlet.id}:ep-${ep}`);
        return sendVideoStream(req, res, mp4, { 'Cache-Control': 'no-store' });
      }

      // A. Public Playlets
      if (req.method === 'GET' && pathname === '/api/v1/playlets') {
        const category = (searchParams.get('category') || '').trim().toLowerCase();
        const keyword = (searchParams.get('keyword') || '').trim().toLowerCase();
        const page = Math.max(1, Number(searchParams.get('page') || 1));
        const pageSize = Math.min(50, Math.max(1, Number(searchParams.get('pageSize') || 10)));

        let filtered = PLAYLETS;
        if (category && category !== 'all') {
          filtered = filtered.filter((p) => p.category === category);
        }
        if (keyword) {
          filtered = filtered.filter(
            (p) => p.title.toLowerCase().includes(keyword) || p.subtitle.toLowerCase().includes(keyword),
          );
        }
        const start = (page - 1) * pageSize;
        const items = filtered.slice(start, start + pageSize);
        const banners =
          page === 1 && (!category || category === 'all') && !keyword
            ? PLAYLETS.slice(0, 3).map((p) => ({ id: p.id, title: p.title, bannerUrl: p.bannerUrl || p.coverUrl }))
            : [];
        return sendJson(res, 200, {
          banners,
          items,
          page,
          pageSize,
          total: filtered.length,
          hasMore: start + items.length < filtered.length,
        });
      }

      const playletMatch = pathname.match(/^\/api\/v1\/playlets\/([^/]+)$/);
      if (req.method === 'GET' && playletMatch) {
        const playlet = PLAYLETS.find((p) => p.id === playletMatch[1]);
        if (!playlet) return sendError(res, 404, 'NOT_FOUND', '该剧集已下架或不存在');
        let isFavorited = false;
        const auth = authenticate(req);
        if (auth.ok) {
          const userFavs = state.favorites.get(auth.username);
          isFavorited = Boolean(userFavs && userFavs.has(playlet.id));
        }
        const episodes = Array.from({ length: playlet.totalEpisodes }, (_, idx) => {
          const ep = idx + 1;
          const isVip = ep > playlet.freeEpisodes;
          const videoPolicy = isVip ? 'private' : 'public';
          const unlocked = !isVip || (auth.ok && isEpisodeUnlockedForUser(auth.user, playlet.id, ep));
          return {
            playletId: playlet.id,
            episodeNumber: ep,
            title: `第 ${ep} 集：${ep <= 5 ? '免费试看高能片段' : 'VIP 专享关键反转'}`,
            durationSec: 90,
            isVip,
            unlocked,
            videoPolicy,
            videoUrl: `/assets/video/${videoPolicy}/${playlet.id}/ep-${ep}.mp4`,
            previewImageUrl: playlet.coverUrl,
          };
        });
        return sendJson(res, 200, { playlet, episodes, isFavorited });
      }

      // B. Auth & User Isolation
      if (req.method === 'POST' && pathname === '/api/v1/auth/login') {
        const body = await readJsonBody(req);
        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const account = USERS[username];
        if (!account || account.password !== password) {
          return sendError(res, 401, 'INVALID_CREDENTIALS', '账号或密码错误');
        }
        return sendJson(res, 200, issueTokens(username));
      }

      if (req.method === 'POST' && pathname === '/api/v1/auth/refresh') {
        const body = await readJsonBody(req);
        const rt = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
        const rec = state.refreshTokens.get(rt);
        if (!rec || rec.expired) {
          return sendError(res, 401, 'REFRESH_EXPIRED', '刷新令牌已失效，请重新登录');
        }
        // Revoke old tokens for this user before issuing fresh pair
        state.refreshTokens.delete(rt);
        for (const [k, v] of state.accessTokens.entries()) {
          if (v.username === rec.username) state.accessTokens.delete(k);
        }
        return sendJson(res, 200, issueTokens(rec.username));
      }

      if (req.method === 'POST' && pathname === '/api/v1/auth/logout') {
        const auth = authenticate(req);
        if (auth.ok) {
          state.accessTokens.delete(auth.token);
          for (const [k, v] of state.refreshTokens.entries()) {
            if (v.username === auth.username) state.refreshTokens.delete(k);
          }
        }
        return sendJson(res, 200, { revoked: true });
      }

      if (req.method === 'GET' && pathname === '/api/v1/me/profile') {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        return sendJson(res, 200, getEffectiveUserProfile(auth.user));
      }

      if (req.method === 'GET' && pathname === '/api/v1/me/favorites') {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        const userFavs = state.favorites.get(auth.username) || new Map();
        const items = [];
        for (const [playletId, createdAt] of userFavs.entries()) {
          const playlet = PLAYLETS.find((p) => p.id === playletId);
          if (playlet) items.push({ playletId, createdAt, playlet });
        }
        return sendJson(res, 200, { items });
      }

      const favMatch = pathname.match(/^\/api\/v1\/me\/favorites\/([^/]+)$/);
      if (favMatch && (req.method === 'POST' || req.method === 'DELETE')) {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        const playletId = favMatch[1];
        const playlet = PLAYLETS.find((p) => p.id === playletId);
        if (!playlet) return sendError(res, 404, 'NOT_FOUND', '该剧集不存在');
        if (!state.favorites.has(auth.username)) state.favorites.set(auth.username, new Map());
        const userFavs = state.favorites.get(auth.username);
        if (req.method === 'POST') {
          userFavs.set(playletId, new Date().toISOString());
          return sendJson(res, 200, { playletId, isFavorited: true });
        }
        userFavs.delete(playletId);
        return sendJson(res, 200, { playletId, isFavorited: false });
      }

      if (req.method === 'GET' && pathname === '/api/v1/me/vip-posters') {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        if (getEffectiveUserTier(auth.user) !== 'vip') {
          return sendError(res, 403, 'VIP_REQUIRED', '升级 VIP 解锁私密高清海报画廊');
        }
        return sendJson(res, 200, { posters: VIP_POSTERS });
      }

      // B2. Mock IAP & VIP Monetization
      if (req.method === 'GET' && pathname === '/api/v1/payment/products') {
        return sendJson(res, 200, { products: PAYMENT_PRODUCTS });
      }

      if (req.method === 'POST' && pathname === '/api/v1/payment/orders') {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        const body = await readJsonBody(req);
        const skuId = typeof body.skuId === 'string' ? body.skuId.trim() : '';
        const product = PAYMENT_PRODUCTS.find((p) => p.skuId === skuId);
        if (!product) {
          return sendError(res, 400, 'INVALID_SKU', '无效的商品 SKU');
        }
        const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
        if (idempotencyKey) {
          const scopedKey = `${auth.user.userId}:${idempotencyKey}`;
          const existingOrderId = state.ordersByIdempotency.get(scopedKey);
          if (existingOrderId) {
            const existingOrder = state.paymentOrders.get(existingOrderId);
            if (existingOrder) {
              return sendJson(res, 200, { ...existingOrder, order: existingOrder });
            }
          }
        }
        const playletId = typeof body.playletId === 'string' && body.playletId.trim() ? body.playletId.trim() : undefined;
        const episode =
          body.episode !== undefined && body.episode !== null && Number.isInteger(Number(body.episode))
            ? Number(body.episode)
            : undefined;
        const order = {
          orderId: `ord_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          status: 'PENDING',
          amountCents: product.amountCents,
          currency: product.currency,
          skuId: product.skuId,
          userId: auth.user.userId,
          ...(playletId !== undefined ? { playletId } : {}),
          ...(episode !== undefined ? { episode } : {}),
          ...(idempotencyKey ? { idempotencyKey } : {}),
          createdAt: new Date().toISOString(),
        };
        state.paymentOrders.set(order.orderId, order);
        if (idempotencyKey) {
          state.ordersByIdempotency.set(`${auth.user.userId}:${idempotencyKey}`, order.orderId);
        }
        return sendJson(res, 201, { ...order, order });
      }

      if (req.method === 'POST' && pathname === '/api/v1/payment/verify') {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        const body = await readJsonBody(req);
        const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
        const order = state.paymentOrders.get(orderId);
        if (!order) {
          return sendError(res, 404, 'ORDER_NOT_FOUND', '订单不存在');
        }
        if (order.userId !== auth.user.userId) {
          return sendError(res, 403, 'FORBIDDEN', '无权核验其他用户的订单');
        }
        const receiptToken = typeof body.receiptToken === 'string' ? body.receiptToken.trim() : '';
        if (!receiptToken || receiptToken === 'INVALID_RECEIPT') {
          return sendError(res, 400, 'INVALID_RECEIPT', '支付凭证无效');
        }
        if (order.status !== 'FULFILLED') {
          order.status = 'FULFILLED';
          order.fulfilledAt = new Date().toISOString();
          if (typeof body.platform === 'string' && body.platform.trim()) {
            order.platform = body.platform.trim();
          }
        }
        if (order.skuId.startsWith('vip_')) {
          state.userUpgradedVip.add(auth.user.userId);
        } else if (order.skuId === 'episode_unlock' && order.playletId && order.episode !== undefined) {
          if (!state.userUnlockedEpisodes.has(auth.user.userId)) {
            state.userUnlockedEpisodes.set(auth.user.userId, new Set());
          }
          state.userUnlockedEpisodes.get(auth.user.userId).add(`${order.playletId}:ep-${order.episode}`);
        }
        const effectiveTier = getEffectiveUserTier(auth.user);
        const unlockedEpisodes = Array.from(state.userUnlockedEpisodes.get(auth.user.userId) || []);
        return sendJson(res, 200, {
          ok: true,
          order,
          effectiveTier,
          unlockedEpisodes,
          vipUnlocked: effectiveTier === 'vip',
        });
      }

      if (req.method === 'GET' && pathname === '/api/v1/payment/orders') {
        const auth = authenticate(req);
        if (!auth.ok) return sendError(res, auth.status, auth.code, auth.message);
        const orders = Array.from(state.paymentOrders.values()).filter((o) => o.userId === auth.user.userId);
        return sendJson(res, 200, { orders });
      }

      // C. Remote Module, Config, Upgrade, OTLP
      if (req.method === 'GET' && pathname === '/api/v1/releases/vip-campaign/manifest') {
        const platform = searchParams.get('platform') || 'android';
        const realSha = sha256Hex(REMOTE_BUNDLE_SOURCE);
        const reportedSha = state.campaignMode === 'tampered_hash' ? '0'.repeat(64) : realSha;
        const realSig = hmacSign(`vip-campaign:1.0.0:${platform}:${realSha}`);
        const reportedSig = state.campaignMode === 'invalid_signature' ? 'invalid-signature-deadbeef' : realSig;
        return sendJson(res, 200, {
          moduleName: 'vip-campaign',
          version: '1.0.0',
          platform,
          bundleUrl: `/releases/vip-campaign/${platform}/1.0.0/vip-campaign.bundle.js`,
          sha256: reportedSha,
          signature: reportedSig,
          minHostVersion: '1.0.0',
          campaignTitle: '暑期短剧 VIP 狂欢季',
          featuredPlayletIds: ['pl-1001', 'pl-1002', 'pl-1003', 'pl-1004'],
        });
      }

      if (req.method === 'GET' && pathname.startsWith('/releases/vip-campaign/')) {
        const body =
          state.campaignMode === 'tampered_hash'
            ? `${REMOTE_BUNDLE_SOURCE}\n// TAMPERED_PAYLOAD`
            : REMOTE_BUNDLE_SOURCE;
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
        });
        res.end(body);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/v1/config') {
        return sendJson(res, 200, {
          configVersion: `2026.11.25-r${state.configVersionSeq}`,
          features: {
            theaterBannerEnabled: true,
            vipCampaignEnabled: true,
            maxPageSize: 10,
          },
          updatedAt: new Date().toISOString(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/v1/upgrade/check') {
        const platform = searchParams.get('platform') || 'android';
        const storeUrl =
          platform === 'ios'
            ? 'https://apps.apple.com/app/id000000001'
            : platform === 'harmony'
              ? 'https://appgallery.huawei.com/app/C000000001'
              : 'https://play.google.com/store/apps/details?id=com.boilerplate';
        if (state.upgradeMode === 'optional') {
          return sendJson(res, 200, {
            latestVersion: '1.2.0',
            minSupportedVersion: '1.0.0',
            forceUpgrade: false,
            releaseNotes: '新增剧集倍速模拟预览与 VIP 专属典藏画廊优化，推荐更新体验。',
            storeUrl,
          });
        }
        if (state.upgradeMode === 'force') {
          return sendJson(res, 200, {
            latestVersion: '2.0.0',
            minSupportedVersion: '2.0.0',
            forceUpgrade: true,
            releaseNotes: '包含核心安全协议升级与性能优化，请立即更新至 2.0.0 后继续使用。',
            storeUrl,
          });
        }
        return sendJson(res, 200, {
          latestVersion: '1.0.0',
          minSupportedVersion: '1.0.0',
          forceUpgrade: false,
          releaseNotes: '当前已是最新版本。',
          storeUrl,
        });
      }

      if (req.method === 'POST' && (pathname === '/v1/logs' || pathname === '/api/v1/observability/otlp')) {
        const body = await readJsonBody(req);
        const reportId = `otlp_${Date.now()}_${state.otlpReports.length + 1}`;
        const resourceLogs = Array.isArray(body.resourceLogs) ? body.resourceLogs : [];
        let receivedCount = 0;
        for (const rl of resourceLogs) {
          for (const sl of rl.scopeLogs || []) {
            receivedCount += Array.isArray(sl.logRecords) ? sl.logRecords.length : 0;
          }
        }
        state.otlpReports.push({ reportId, receivedAt: new Date().toISOString(), receivedCount, payload: body });
        return sendJson(res, 200, { reportId, receivedCount });
      }

      if (req.method === 'POST' && pathname === '/v1/metrics') {
        const body = await readJsonBody(req);
        const resourceMetrics = Array.isArray(body.resourceMetrics) ? body.resourceMetrics : [];
        let acceptedMetricsCount = 0;
        const extracted = {};
        for (const rm of resourceMetrics) {
          for (const sm of rm.scopeMetrics || []) {
            const metrics = Array.isArray(sm.metrics) ? sm.metrics : [];
            for (const metric of metrics) {
              acceptedMetricsCount += 1;
              const dataPoints =
                (Array.isArray(metric?.gauge?.dataPoints) && metric.gauge.dataPoints) ||
                (Array.isArray(metric?.sum?.dataPoints) && metric.sum.dataPoints) ||
                [];
              if (metric?.name && dataPoints.length > 0) {
                const lastPoint = dataPoints[dataPoints.length - 1];
                const rawVal =
                  typeof lastPoint?.asDouble === 'number'
                    ? lastPoint.asDouble
                    : lastPoint?.asInt !== undefined
                      ? Number(lastPoint.asInt)
                      : null;
                if (rawVal !== null && Number.isFinite(rawVal)) {
                  extracted[metric.name] = rawVal;
                }
              }
            }
          }
        }
        const reportId = `otlp_m_${Date.now()}_${state.otlpMetricsReports.length + 1}`;
        state.otlpMetricsReports.push({
          reportId,
          receivedAt: new Date().toISOString(),
          acceptedMetricsCount,
          extracted,
          payload: body,
        });
        if (state.otlpMetricsReports.length > 100) {
          state.otlpMetricsReports.splice(0, state.otlpMetricsReports.length - 100);
        }
        return sendJson(res, 202, { ok: true, reportId, acceptedMetricsCount });
      }

      // D. QA Fault-Injection & Inspection Endpoints
      if (req.method === 'POST' && pathname === '/api/v1/test/expire-access-token') {
        const body = await readJsonBody(req);
        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
        let affected = 0;
        for (const rec of state.accessTokens.values()) {
          if (!username || rec.username === username) {
            rec.expired = true;
            affected++;
          }
        }
        return sendJson(res, 200, { expiredAccessTokens: affected });
      }

      if (req.method === 'POST' && pathname === '/api/v1/test/expire-refresh-token') {
        const body = await readJsonBody(req);
        const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
        let affected = 0;
        for (const rec of state.refreshTokens.values()) {
          if (!username || rec.username === username) {
            rec.expired = true;
            affected++;
          }
        }
        return sendJson(res, 200, { expiredRefreshTokens: affected });
      }

      if (req.method === 'POST' && pathname === '/api/v1/test/campaign-mode') {
        const body = await readJsonBody(req);
        if (!['normal', 'tampered_hash', 'invalid_signature'].includes(body.mode)) {
          return sendError(res, 400, 'INVALID_MODE', '无效的 campaign-mode');
        }
        state.campaignMode = body.mode;
        return sendJson(res, 200, { campaignMode: state.campaignMode });
      }

      if (req.method === 'POST' && pathname === '/api/v1/test/upgrade-mode') {
        const body = await readJsonBody(req);
        if (!['none', 'optional', 'force'].includes(body.mode)) {
          return sendError(res, 400, 'INVALID_MODE', '无效的 upgrade-mode');
        }
        state.upgradeMode = body.mode;
        return sendJson(res, 200, { upgradeMode: state.upgradeMode });
      }

      if (req.method === 'GET' && pathname === '/api/v1/test/otlp-reports') {
        return sendJson(res, 200, { reports: state.otlpReports });
      }

      if (req.method === 'GET' && pathname === '/api/v1/test/otlp-metrics') {
        const latestSummary = {
          'playlet.startup.tti_ms': null,
          'playlet.video.ttff_ms': null,
          'playlet.api.latency_p50_ms': null,
          'playlet.api.latency_p95_ms': null,
          ttiMs: null,
          ttffMs: null,
          apiP50Ms: null,
          apiP95Ms: null,
        };
        for (const report of state.otlpMetricsReports) {
          const ex = report.extracted || {};
          if (typeof ex['playlet.startup.tti_ms'] === 'number') {
            latestSummary['playlet.startup.tti_ms'] = ex['playlet.startup.tti_ms'];
            latestSummary.ttiMs = ex['playlet.startup.tti_ms'];
          }
          if (typeof ex['playlet.video.ttff_ms'] === 'number') {
            latestSummary['playlet.video.ttff_ms'] = ex['playlet.video.ttff_ms'];
            latestSummary.ttffMs = ex['playlet.video.ttff_ms'];
          }
          if (typeof ex['playlet.api.latency_p50_ms'] === 'number') {
            latestSummary['playlet.api.latency_p50_ms'] = ex['playlet.api.latency_p50_ms'];
            latestSummary.apiP50Ms = ex['playlet.api.latency_p50_ms'];
          }
          if (typeof ex['playlet.api.latency_p95_ms'] === 'number') {
            latestSummary['playlet.api.latency_p95_ms'] = ex['playlet.api.latency_p95_ms'];
            latestSummary.apiP95Ms = ex['playlet.api.latency_p95_ms'];
          }
        }
        return sendJson(res, 200, {
          totalReports: state.otlpMetricsReports.length,
          latestSummary,
          reports: state.otlpMetricsReports,
        });
      }

      if (req.method === 'POST' && pathname === '/api/v1/test/reset-payment-state') {
        resetPaymentState();
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/v1/test/reset') {
        resetState();
        return sendJson(res, 200, { reset: true });
      }

      return sendError(res, 404, 'NOT_FOUND', `未找到接口: ${req.method} ${pathname}`);
    } catch (err) {
      return sendError(res, 500, 'INTERNAL_ERROR', err instanceof Error ? err.message : '服务器内部错误');
    }
  });

  return { server, state, resetState, resetPaymentState };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { server } = createPlayletMockServer();
  server.listen(DEFAULT_PORT, '127.0.0.1', () => {
    console.log(`[playlet-mock-server] listening on http://127.0.0.1:${DEFAULT_PORT}`);
  });
}
