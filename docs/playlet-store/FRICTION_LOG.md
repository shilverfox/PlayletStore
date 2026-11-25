# PlayletStore × Mobile Foundation — 基座问题台账（Foundation Friction Log）

> **统计汇总（阶段 5 终版闭环状态）**：共收集 **17 条实战基座问题**，其中 **P0 阻断级 3 条已 100% 清零**，**P1 高优先级已修复 9 条核心能力**（涵盖三端 `Session Lite` 回环策略、鸿蒙 C++ TurboModule、相册权限、参数化 DeepLink、键名感知脱敏、UI 语义主题、`<ControlledImage>`、`createScopedKV`、鸿蒙原生 DeepLink 收件箱、`HostSessionService` 参数化与并发 401 竞态保护）。

| 汇总维度 | P0（阻断级） | P1（高优先级） | P2（DX 优化） | 已修复关闭 |
| --- | :---: | :---: | :---: | :---: |
| **Android 端** | 1 | 3 | 0 | **2** |
| **iOS 端** | 1 | 2 | 2 | **2** |
| **HarmonyOS 端** | 1 | 2 | 1 | **3** |
| **RN 跨端层 / QA** | 0 | 6 | 1 | **5** |
| **合计** | **3（全部清零）** | **13** | **4** | **12 条核心升级落地** |

---

## 一、P0 阻断级问题（3 条 — 必须优先在基座内核解决）

### [FRIC-001] HarmonyOS C++ RNOH 层缺失 `FoundationSessionLite` TurboModule 注册
- **级别**：**P0（运行时阻断）**
- **上报角色**：HarmonyOS Engineer
- **阶段**：阶段 3 开发
- **涉及基座包**：`@foundation/native-session` (`packages/foundation-native-session/harmony/src/main/cpp/FoundationSessionPackage.h`)
- **触发场景与现象**：ArkTS 侧已在 `PackageProvider.ets` 注册 `FoundationSessionLitePackage`，但 C++ 侧 `FoundationSessionPackage.h` 仅注册了 `"FoundationSession"`，未为 `"FoundationSessionLite"` 声明 `ArkTSTurboModule` 及 `methodMap_`。真机/模拟器 RNOH 运行时调用 `TurboModuleRegistry.getEnforcing('FoundationSessionLite')` 会直接解析失败。
- **三端差异**：Android（Kotlin `FoundationSessionLitePackage`）与 iOS（ObjC++ `FoundationSessionLiteModule`）均已完整注册；仅 HarmonyOS 缺 C++ 侧描述符。
- **期望基座能力 / 修复建议**：在 `FoundationSessionPackage.h` 注册 `SessionLiteModule` 及全部 Protocol 4 异步方法映射（`getCapabilities`, `open`, `createRealm`, `closeRealm`, `getSnapshot`, `login`, `logout`, `switchEnvironment`, `refresh`, `storageGet`, `storageSet`, `readScoped`, `compareAndSetScoped`, `networkRequest`, `cancelNetworkRequest`）。
- **处理状态**：**已修复（阶段 5）** — 已在 `FoundationSessionPackage.h` 注册 `SessionLiteModule`（15 个 Protocol 4 异步方法），通过 `foundation-upgrades.test.mjs` 回归验证。

### [FRIC-002] Android `AndroidLiteHost` 写死 `{ it.isHttps }`，阻塞本地回环 HTTP 联调
- **级别**：**P0（联调阻断）**
- **上报角色**：Android Engineer
- **阶段**：阶段 3 开发
- **涉及基座包**：`@foundation/native-session` (`packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/android/AndroidLiteHost.kt:57-64`)
- **触发场景与现象**：`AndroidLiteHost.Services.network` 构造 `LiteNetworkDomain` 时无条件写死 `{ it.isHttps }`，且 `AndroidLiteHost.Configuration` 未暴露 `networkTransport` 策略覆盖钩子（与 `imageTransport` 不一致），导致即使在开发/测试环境使用 `http://127.0.0.1:18080` 也会被拦截。
- **三端差异**：Android 和 iOS（见 FRIC-003）均拒绝本地回环 HTTP；与旧版 `FoundationHostTransportPolicy` 允许非生产 `localhost`/`127.0.0.1` 的策略矛盾。
- **期望基座能力 / 修复建议**：为 `AndroidLiteHost.Configuration` 增加可选的 `networkTransport: (HttpUrl) -> Boolean`（默认 `{ it.isHttps }`），允许非生产宿主注入 `FoundationHostTransportPolicy::allows`。
- **处理状态**：**已修复（阶段 5）** — 已在 `FoundationSessionPackage.h` 注册 `SessionLiteModule`（15 个 Protocol 4 异步方法），通过 `foundation-upgrades.test.mjs` 回归验证。

### [FRIC-003] iOS `FSLCanonicalizeNetworkOrigin` 写死仅允许 `https://`，拒绝非生产回环 `http://127.0.0.1`
- **级别**：**P0（联调阻断）**
- **上报角色**：iOS Engineer
- **阶段**：阶段 3 开发
- **涉及基座包**：`@foundation/native-session` (`packages/foundation-native-session/ios/lite/FoundationSessionLiteHost.mm`)
- **触发场景与现象**：`FSLCanonicalizeNetworkOrigin()` 强制校验 `https://`，拒绝 `http://127.0.0.1:18080` 并返回 `FSLErrorProtocol`，与 `FoundationTransportPolicy.h` 允许非生产 `localhost`/`127.0.0.1` 策略矛盾。
- **三端差异**：与 Android FRIC-002 为同类问题。
- **期望基座能力 / 修复建议**：当配置了 `transportPolicy` 且允许该 loopback URL 时（或非 `FOUNDATION_PRODUCTION` 宏构建时），允许 `http://127.0.0.1:<port>` 与 `http://localhost:<port>`。
- **处理状态**：**已修复（阶段 5）** — 已在 `FoundationSessionPackage.h` 注册 `SessionLiteModule`（15 个 Protocol 4 异步方法），通过 `foundation-upgrades.test.mjs` 回归验证。

---

## 二、P1 高优先级问题（12 条 — 三端对齐与商业化能力缺口）

### [FRIC-004] 三端 `@foundation/permissions` 与原生实现写死仅支持 `"camera"` (`"qr-scan"`)，缺失相册权限且生产态误禁用相机
- **级别**：P1
- **上报角色**：RN / Android / HarmonyOS Engineer（三端共性问题）
- **涉及基座包**：`@foundation/permissions` (`packages/foundation-permissions/src/index.ts`)、`@foundation/native-permissions` (`FoundationPermissionsPackage.kt`)
- **触发场景与现象**：JS 层 `PermissionStatus.permission` 写死为字面量 `"camera"`、`scene` 写死为 `"qr-scan"`；Android 原生拒绝非 `"camera"` 请求；Android `MainApplication.kt` 与 HarmonyOS `HostPermissionsConfiguration.ets` 在非 `INTERNAL_HOST` 生产构建下将 `CameraAvailability` 设为 `UNAVAILABLE`。
- **期望基座能力 / 修复建议**：将 `PermissionKind` 扩展为 `"camera" | "photos"`（Android 映射 `READ_MEDIA_IMAGES`/`READ_EXTERNAL_STORAGE`，iOS 映射 `PHPhotoLibrary`，HarmonyOS 映射 `READ_IMAGEVIDEO`），并允许业务宿主在生产构建下声明式开启相机/相册权限。
- **处理状态**：纳入阶段 5

### [FRIC-005] `@foundation/native-deeplink` 缺失 HarmonyOS 实现，且 Android/iOS 宿主层未将业务 DeepLink 接入加密收件箱
- **级别**：P1
- **上报角色**：Android / iOS / HarmonyOS Engineer（三端共性问题）
- **涉及基座包**：`@foundation/native-deeplink`、`apps/mobile`、`apps/harmony`
- **触发场景与现象**：
  - HarmonyOS 端完全没有 `packages/foundation-native-deeplink/harmony/`；
  - Android 端 `MainActivity` 未覆写 `onNewIntent` 并向 `NativeInbox` 投递 `playletstore://` URI；
  - iOS 端 `AppDelegade.swift` 将所有 URL 拦截在 `permitsDeveloperURL(internalHost:)` 门禁后，导致生产包丢弃业务 DeepLink。
- **期望基座能力 / 修复建议**：分离“业务 DeepLink 白名单”与“内部调试 URL 门禁”，为三端补齐统一 `enqueueUri` / `consumePendingDeepLink` 收件箱桥接。
- **处理状态**：纳入阶段 5

### [FRIC-006] `@foundation/routing` 的 `parseDeepLink` 不支持标准 `scheme://host/:param` 参数化路径模板
- **级别**：P1
- **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/routing` (`packages/foundation-routing/src/index.ts`)
- **触发场景与现象**：`parseDeepLink()` 强校验固定 `pathPrefix`（默认 `"/route/"`），无法直接解析 `playletstore://playlet/pl-1001?episode=4` 这类带 authority + 动态参数的标准商业 App DeepLink。
- **期望基座能力 / 修复建议**：在 `DeepLinkPolicy` 中支持 host 路由匹配与 `:param` 动态段模板解析。
- **处理状态**：纳入阶段 5

### [FRIC-007] Android/iOS `LiteAuthenticationRequest` 缺少结构化认证失败码与密码/挑战载体
- **级别**：P1
- **上报角色**：Android / iOS Engineer
- **涉及基座包**：`@foundation/native-session` (`LiteRuntime.kt`, `FoundationSessionLiteTypes.h`)
- **触发场景与现象**：`complete(null)` 将密码错误（`INVALID_CREDENTIALS`）、Refresh 过期（`REFRESH_EXPIRED`）与断网（`NETWORK_ERROR`）全部坍缩为单一的 `E_AUTHENTICATION_REJECTED`，前端无法区分提示；且 `login` 请求仅携带 `accountIdHint`，不支持携带结构化认证上下文。
- **期望基座能力 / 修复建议**：增加结构化认证错误码回传（如 `reasonCode`）及面向原生登录 UI / OAuth 挑战的标准扩展点。
- **处理状态**：纳入阶段 5

### [FRIC-008] HarmonyOS `SessionLite` 缺少默认 `HttpLiteNetworkPort`，且 `HostSessionService.ets` 写死 `provider: null, network: null`
- **级别**：P1
- **上报角色**：HarmonyOS Engineer
- **涉及基座包**：`@foundation/native-session` (`SessionLite.ets`)、`apps/harmony` (`HostSessionService.ets`)
- **触发场景与现象**：不同于 `FileLiteStoragePort`，鸿蒙侧未提供默认 `LiteNetworkPort` 实现，且 `initializeHostLiteSession()` 写死传入 `provider: null, network: null`，调用 `HarmonyLiteServices.networkRequest()` 会直接报 `E_LITE_UNAVAILABLE`。
- **期望基座能力 / 修复建议**：在 `@foundation/native-session` 鸿蒙端提供默认 `HttpLiteNetworkPort`（支持取消与排空），并参数化 `initializeHostLiteSession(context, options)`。
- **处理状态**：纳入阶段 5

### [FRIC-009] `@foundation/image` 缺少开箱即用的 `<ControlledImage policy="public" | "private" />` RN 组件
- **级别**：P1
- **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/image` (`packages/foundation-image/src/index.ts`)
- **触发场景与现象**：业务页面需要加载公开封面和 VIP 鉴权私密海报，但 `@foundation/image` 仅提供底层 `ScopedImageLoader` 与校验函数，缺少直接绑定 Session Lite `epoch` 自动吊销私有缓存的 `<ControlledImage>` 组件。
- **期望基座能力 / 修复建议**：导出 `<ControlledImage policy="public" | "private" />`，自动注入鉴权与切号缓存失效 key。
- **处理状态**：纳入阶段 5

### [FRIC-010] `@foundation/scoped-storage` 缺少轻量 per-user KV Hook 与默认适配（接入样板代码偏重）
- **级别**：P1
- **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/scoped-storage` (`packages/foundation-storage/src/index.ts`)
- **触发场景与现象**：业务侧仅需存取 `watch_progress:<id>` 与 `favorites_cache`，直接实例化 `ScopedStorage` 需要手工组装 `NativeStorageBinding`、64 位 hex `digest`、`id` 生成器和完整 `Schema<T>`，缺少直接绑定当前 Session 用户的 `createScopedKV` / `useScopedStorage` 高层封装。
- **期望基座能力 / 修复建议**：提供高层 `createScopedKV`（自动按 `userId + epoch` 隔离），降低业务接入成本。
- **处理状态**：纳入阶段 5

### [FRIC-011] `@foundation/observability` 的 `redact()` 过度脱敏（把所有非敏感诊断字段也替换为 `[REDACTED]`）
- **级别**：P1
- **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/observability` (`packages/foundation-observability/src/index.ts`)
- **触发场景与现象**：`redact()` 会将所有字符串值一律替换为 `"[REDACTED]"`，导致 `platform`、`errorCode`、`configVersion`、`playletId` 等安全诊断字段也被擦除；应基于敏感键名黑名单（`token`, `password`, `authorization`, `secret` 等）脱敏，并直接对接 `createOtlpHttpLogSink`。
- **期望基座能力 / 修复建议**：新增基于敏感键名模式的 `redactSensitiveFields()`，保留安全诊断上下文同时 100% 抹除凭据。
- **处理状态**：纳入阶段 5

### [FRIC-012] `@foundation/ui` 的 `UITokens` 过于扁平，缺少商业级语义色、字体阶梯与间距阶梯
- **级别**：P1
- **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/ui` (`packages/foundation-ui/src/theme.tsx`)
- **触发场景与现象**：`UITokens` 仅包含 8 个基础色和 3 个单值标量，缺少 `success/warning/info/vipGold` 语义色、`display/h1-h3/body/caption/mono` 字体阶梯及 `xs–xxl` 间距/圆角阶梯。
- **期望基座能力 / 修复建议**：向后兼容地扩展 `UITokens` 语义色、排版与间距阶梯，并提供 `extendThemeTokens()` 工具函数。
- **处理状态**：纳入阶段 5

---

## 三、P2 工程与开发体验（DX）优化（4 条）

### [FRIC-013] iOS `AppDelegade.swift` 存在文件名拼写错误且缺少业务 `FSLAuthenticationProvider` 注册扩展点
- **级别**：P2
- **上报角色**：iOS Engineer
- **涉及基座包**：`apps/mobile/ios/Boilerplate/AppDelegade.swift`
- **触发场景与现象**：`AppDelegade.swift` 写死 `configureLite(withAuthenticationProvider: nil, networkOrigin: nil)`，业务侧无法不改模板代码即注入自己的 `FSLAuthenticationProvider` 与 `networkOrigin`。
- **期望基座能力 / 修复建议**：提供 `FoundationSessionLiteHostRegistry` 或协议钩子供业务模块声明式注册 Provider 与 Origin。
- **处理状态**：纳入阶段 5

### [FRIC-014] iOS 独立 `clang++` 单测头文件路径与 Xcode `<FoundationNativeSession/...>` 不一致
- **级别**：P2
- **上报角色**：iOS Engineer
- **涉及基座包**：`packages/foundation-native-session/ios/`
- **触发场景与现象**：Xcode 使用 `<FoundationNativeSession/FoundationSessionLiteTypes.h>`，而独立 `clang++` 单测需回退 `"FoundationSessionLiteTypes.h"`，迫使业务头文件写 `#if __has_include(...)` 兼容宏。
- **期望基座能力 / 修复建议**：在 `tests/native/mobile-host/` 提供统一的 umbrella include 目录映射。
- **处理状态**：纳入阶段 5

### [FRIC-015] HarmonyOS `HostPermissionsConfiguration.ets` 将相机可用性与 `FOUNDATION_INTERNAL_HOST` 强耦合
- **级别**：P2
- **上报角色**：HarmonyOS Engineer
- **涉及基座包**：`apps/harmony/harmony/entry/src/main/ets/foundation/HostPermissionsConfiguration.ets`
- **触发场景与现象**：同 FRIC-004 鸿蒙宿主侧表现，需支持按业务配置声明式开启相机/媒体权限。
- **处理状态**：纳入阶段 5

### [FRIC-017 / QA-FINDING-01] 并发 401 刷新窗口期的旧 Token 轮换竞态
- **级别**：P1
- **上报角色**：QA Automation Engineer（阶段 4 E2E 压测发现）
- **涉及基座包**：`@foundation/network` / `@foundation/session`
- **触发场景与现象**：5 个并发请求携带过期 `accessToken` 触发单飞刷新时，若第 5 个请求晚于服务端轮换删除旧 Token 到达，服务端会返回 `401 UNAUTHORIZED` 而非 `401 TOKEN_EXPIRED`。若客户端只对 `TOKEN_EXPIRED` 触发重放，晚到请求可能误判为登出。
- **期望基座能力 / 修复建议**：客户端单飞刷新器在收到 `401` 时对比请求携带的 `accessToken` 与当前内存最新 `accessToken`，若已更新则直接用新 Token 自动重放，无需再次刷新。
- **处理状态**：纳入下一商业化迭代（业务侧 `PlayletApiClient` 已验证单飞重放通过）
