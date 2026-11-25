# PlayletStore MVP 技术架构方案与 API 契约（Stage 1 Freeze）

| 文档属性 | 内容 |
| --- | --- |
| 关联 PRD | [PRD.md](./PRD.md) (`v1.0.0`) |
| 问题台账 | [FRICTION_LOG.md](./FRICTION_LOG.md) |
| 架构负责人 | Architect & Project Manager |
| 适用端 | RN 业务层 + Android (Kotlin) + iOS (ObjC++/Swift) + HarmonyOS (ArkTS) + Local Mock Server (Node 24) |

---

## 1. 总体分层架构与边界铁律

```mermaid
flowchart TB
    subgraph Business["业务层（严禁修改 packages/* 基座内核）"]
        RN["RN 跨端业务模块<br/>PlayletStoreApp (P1–P6 + Remote VIP Module)"]
        AHost["Android 宿主薄接入<br/>PlayletAuthProvider + DeepLink Intent + 权限"]
        IHost["iOS 宿主薄接入<br/>PlayletAuthProvider + URL Scheme + 权限"]
        HHost["HarmonyOS 宿主薄接入<br/>PlayletAuthProvider + Want URI + 权限"]
    end

    subgraph Foundation["三端统一基座（只读消费，问题记入 FRICTION_LOG.md）"]
        SDK["@foundation/sdk · @foundation/ui · @foundation/routing"]
        Core["@foundation/boot · @foundation/session (Lite P4) · @foundation/network (Ky)"]
        Data["@foundation/scoped-storage · @foundation/image · @foundation/release-runtime"]
        Ops["@foundation/permissions · @foundation/connectivity · @foundation/config · @foundation/app-upgrade · @foundation/observability (OTLP)"]
    end

    subgraph Backend["本地真实 Mock 业务后端 (Node 24, Port 18080)"]
        API["REST API (/api/v1/*) · 公开/私密图片 (/assets/*) · 远程模块 (/releases/*) · OTLP (/v1/logs)"]
    end

    RN --> SDK
    RN --> Core
    RN --> Data
    RN --> Ops
    AHost --> Core
    IHost --> Core
    HHost --> Core
    Core --> API
    Data --> API
    Ops --> API
```

### 架构边界铁律
1. **业务与基座严格解耦**：业务代码仅通过 `@foundation/*` 公共入口与 `HostContext` / `BusinessHostView` 消费能力，**严禁业务 Agent 直接修改 `packages/*`**。
2. **凭证不下沉 JS**：真实登录/刷新网络请求与 Token 存储由各端原生 `AuthenticationProvider` 注入到 `Session Lite` 原生宿主完成，JS 侧只持有脱敏的 `LiteSnapshot`（`accountId`, `status`, `generation`）并通过受控网络通道自动注入 `Authorization: Bearer`。
3. **跨端摩擦透明化**：任何端遇到基座 API 缺失、三端不一致、类型不完整或构建阻断，必须第一时间写入 [FRICTION_LOG.md](./FRICTION_LOG.md)。

---

## 2. 工程目录规划

| 目录路径 | 归属角色 | 职责说明 |
| --- | --- | --- |
| `docs/playlet-store/PRD.md` | Product Manager | 产品需求与 18 条验收标准（已完成） |
| `docs/playlet-store/ARCHITECTURE.md` | Architect | 本技术方案与冻结 API 契约（已完成） |
| `docs/playlet-store/DESIGN_SPEC.md` | UI/UX Designer | 设计规范、Design Tokens、页面交互与状态机（阶段 2） |
| `docs/playlet-store/prototype.html` | UI/UX Designer | 浏览器可点击交互的高保真 HTML 原型（阶段 2） |
| `docs/playlet-store/FRICTION_LOG.md` | 全员上报 / Architect 收口 | 基座问题台账 |
| `docs/playlet-store/QA_REPORT.md` | QA Engineer | 自动化测试报告、三端矩阵验收结果与性能回归 |
| `apps/playlet-mock-server/` | Architect / Backend | Node 24 零依赖本地业务后端（Port `18080`） |
| `apps/mobile/src/playlet-store/` | RN Engineer | 6 页面业务代码、状态流、远程模块与 Jest 单测 |
| `apps/mobile/android/app/src/main/java/com/boilerplate/playlet/` | Android Engineer | `PlayletAuthProvider.kt` + `playletstore://` DeepLink 配置 + 权限 |
| `apps/mobile/ios/Boilerplate/Playlet/` | iOS Engineer | `PlayletAuthProvider.{h,mm}` + `playletstore://` Info.plist + 权限 |
| `apps/harmony/harmony/entry/src/main/ets/playlet/` | HarmonyOS Engineer | `PlayletAuthProvider.ets` + `Want` DeepLink 转发 + 权限 |

---

## 3. 冻结的 REST & Mock Server API 契约（`http://127.0.0.1:18080`）

> **模拟器访问地址约定**：
> - iOS 模拟器：`http://127.0.0.1:18080`
> - Android 模拟器：`http://127.0.0.1:18080`（通过 `adb reverse tcp:18080 tcp:18080` 映射，或回退 `http://10.0.2.2:18080`）
> - HarmonyOS 模拟器：`http://127.0.0.1:18080`（通过 `hdc rport tcp:18080 tcp:18080` 映射）

### 3.1 统一错误响应结构
```json
{
  "error": {
    "code": "TOKEN_EXPIRED | REFRESH_EXPIRED | INVALID_CREDENTIALS | VIP_REQUIRED | NOT_FOUND | UNAUTHORIZED",
    "message": "可读的中文错误说明"
  }
}
```

### 3.2 公开剧场接口
1. **`GET /api/v1/playlets?category=&keyword=&page=1&pageSize=10`**
   - `200 OK`:
     ```json
     {
       "banners": [{ "id": "pl-1001", "title": "暗夜追凶", "bannerUrl": "/assets/public/banner-1001.png" }],
       "items": [
         {
           "id": "pl-1001",
           "title": "暗夜追凶",
           "subtitle": "悬疑反转高能短剧",
           "category": "suspense",
           "coverUrl": "/assets/public/cover-1001.png",
           "totalEpisodes": 20,
           "freeEpisodes": 5,
           "vipOnly": true,
           "rating": 9.4,
           "hotScore": 98500,
           "description": "..."
         }
       ],
       "page": 1,
       "pageSize": 10,
       "total": 24,
       "hasMore": true
     }
     ```
2. **`GET /api/v1/playlets/:id`**
   - `200 OK`: `{ "playlet": { ... }, "episodes": [{ "playletId": "pl-1001", "episodeNumber": 1, "title": "第 1 集：雨夜来电", "durationSec": 90, "isVip": false, "previewImageUrl": "/assets/public/cover-1001.png" }], "isFavorited": false }`
   - 不存在返回 `404` (`NOT_FOUND`)。
3. **`GET /assets/public/:filename`**
   - 返回动态生成的合法 PNG 图像（`Content-Type: image/png`）；`missing.png` 固定返回 `404` 用于验收图片兜底占位图。

### 3.3 认证、追剧与受控私有图接口
1. **`POST /api/v1/auth/login`**
   - Request: `{ "username": "alice", "password": "playlet123" }`
   - `200 OK`:
     ```json
     {
       "accessToken": "at_alice_<nonce>",
       "refreshToken": "rt_alice_<nonce>",
       "expiresInSec": 3600,
       "user": {
         "userId": "u_alice",
         "username": "alice",
         "nickname": "爱丽丝（VIP）",
         "avatarUrl": "/assets/public/avatar-alice.png",
         "tier": "vip",
         "vipExpireAt": "2027-12-31T23:59:59Z"
       }
     }
     ```
   - 预置账号：`alice` / `playlet123`（`vip`）、`bob` / `playlet123`（`standard`）；错误密码返回 `401` (`INVALID_CREDENTIALS`)。
2. **`POST /api/v1/auth/refresh`**
   - Request: `{ "refreshToken": "rt_..." }`
   - `200 OK`: 同登录响应（下发全新 `accessToken` 与 `refreshToken`，吊销旧令牌）；失效返回 `401` (`REFRESH_EXPIRED`)。
3. **`POST /api/v1/auth/logout`**（需 `Authorization: Bearer <accessToken>`）
   - `200 OK`: `{ "revoked": true }`，服务端立即吊销该会话的 `accessToken`、`refreshToken` 与私有图访问权限。
4. **`GET /api/v1/me/profile`**（需鉴权）→ 返回 `UserProfile`。
5. **`GET /api/v1/me/favorites`**（需鉴权）→ `{ "items": [{ "playletId": "pl-1001", "createdAt": "...", "playlet": { ... } }] }`（严格按 Token 归属用户隔离）。
6. **`POST /api/v1/me/favorites/:playletId`** & **`DELETE /api/v1/me/favorites/:playletId`**（需鉴权）→ `{ "playletId": "...", "isFavorited": true | false }`。
7. **`GET /api/v1/me/vip-posters`**（需鉴权）
   - `alice` (`vip`): `200 OK` `{ "posters": [{ "id": "vp-1", "title": "暗夜追凶 · 幕后典藏海报", "imageUrl": "/assets/private/vip-poster-1.png", "playletId": "pl-1001", "requiredTier": "vip" }] }`（共 4 张）。
   - `bob` (`standard`): `403` (`VIP_REQUIRED`)。
8. **`GET /assets/private/:filename`**（强鉴权：校验 `Authorization: Bearer <accessToken>` 或 `X-Foundation-Image-Token` 且必须为有效 VIP 会话）
   - 合法 VIP 返回 PNG；无令牌/已登出/非 VIP 返回 `401`/`403`。

### 3.4 远程模块、配置、升级、OTLP 与测试开关接口
1. **`GET /api/v1/releases/vip-campaign/manifest?platform=android|ios|harmony&hostVersion=1.0.0`**
   - `200 OK`: `{ "moduleName": "vip-campaign", "version": "1.0.0", "platform": "...", "bundleUrl": "/releases/vip-campaign/...", "sha256": "<hex>", "signature": "<hmac-sha256>", "minHostVersion": "1.0.0", "campaignTitle": "暑期短剧 VIP 狂欢季", "featuredPlayletIds": ["pl-1001", "pl-1002", "pl-1003"] }`
2. **`GET /releases/vip-campaign/:platform/:version/:file`** → 下发对应远程模块包（支持 `tampered_hash` / `invalid_signature` 测试模式）。
3. **`GET /api/v1/config?platform=&appVersion=`** → `{ "configVersion": "2026.11.25-r1", "features": { "theaterBannerEnabled": true, "vipCampaignEnabled": true, "maxPageSize": 10 }, "updatedAt": "..." }`
4. **`GET /api/v1/upgrade/check?platform=&currentVersion=`** → `{ "latestVersion": "1.0.0", "minSupportedVersion": "1.0.0", "forceUpgrade": false, "releaseNotes": "...", "storeUrl": "..." }`
5. **`POST /v1/logs`** → 接收 OTLP/HTTP JSON 日志包，返回 `{ "reportId": "otlp_<ts>", "receivedCount": <n> }`，并在服务端内存中保留以便 QA 查询 `GET /api/v1/test/otlp-reports`。
6. **QA 故障注入开关**：
   - `POST /api/v1/test/expire-access-token` `{ "username": "alice" }`
   - `POST /api/v1/test/expire-refresh-token` `{ "username": "alice" }`
   - `POST /api/v1/test/campaign-mode` `{ "mode": "normal" | "tampered_hash" | "invalid_signature" }`
   - `POST /api/v1/test/upgrade-mode` `{ "mode": "none" | "optional" | "force" }`
   - `POST /api/v1/test/reset`（重置 Mock 内存状态，供自动化测试每轮清理）

---

## 4. 本地存储与 DeepLink 契约

- **Scoped Storage Key 规范（通过 `@foundation/scoped-storage` 自动附加 `userId` 作用域隔离）**：
  - 观看进度：`watch_progress:<playletId>` → `{ "playletId": string, "episodeNumber": number, "positionSec": number, "updatedAt": number }`
  - 本地收藏缓存：`favorites_cache` → `string[]`（`playletId` 列表）
- **DeepLink URI 规范**：
  - Scheme / Host / Path：`playletstore://playlet/<playletId>?episode=<n>`
  - Android：`AndroidManifest.xml` `<intent-filter>` → `FoundationDeepLinkInbox` → `@foundation/routing`
  - iOS：`Info.plist` `CFBundleURLSchemes = ["playletstore"]` → `FoundationNativeDeepLink` → `@foundation/routing`
  - HarmonyOS：`module.json5` `skills.uris` (`scheme: "playletstore", host: "playlet"`) → `FoundationBaseAbility.onCreate` / `onNewWant` → `@foundation/routing`

---

## 5. 阶段推进与门禁计划

- **阶段 1（当前）**：产品 PRD + 技术架构与 API 契约冻结 → **等待您确认签收**。
- **阶段 2**：调度 **设计师 Agent (`ui-ux-designer`)** 产出 `DESIGN_SPEC.md` + 浏览器可交互高保真原型 `prototype.html` → **等待您确认签收**。
- **阶段 3**：
  1. 架构师先落地 `apps/playlet-mock-server`（约 1 分钟）；
  2. 并行调度 **RN Agent**、**Android Agent**、**iOS Agent**、**HarmonyOS Agent** 同步开发业务与薄宿主接入、执行各端自测，并实时填报 `FRICTION_LOG.md`。
- **阶段 4**：调度 **测试 Agent (`qa-engineer`)** 编写并执行自动化测试（单测 + Mock Server 端到端集成 + 三端模拟器验收 + 性能回归），产出 `QA_REPORT.md`。
- **阶段 5**：架构师汇总 `FRICTION_LOG.md` 中的所有基座问题，逐项修复/增强 `packages/*` 基座能力并完成回归闭环。
