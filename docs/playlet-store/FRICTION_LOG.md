# PlayletStore × Mobile Foundation — 基座问题台账（Foundation Friction Log）

> **统计汇总（全阶段闭环终版）**：共收集 **20 条实战基座与宿主工程问题**（含阶段 3/4 收集的 17 条 + 三端实机回归阶段新暴露的 3 条关键问题）。其中 **P0 阻断级 5 条已 100% 清零**，**P1 高优先级已修复 11 条**，剩余 **1 条 P1 + 3 条 P2** 已清晰归档至基座下一阶段路线图。

| 汇总维度 | P0（阻断级） | P1（高优先级） | P2（DX 优化） | 已修复关闭 | 遗留至下阶段 |
| --- | :---: | :---: | :---: | :---: | :---: |
| **Android 端** | 1 | 2 | 0 | **3** | 0 |
| **iOS 端** | 2 | 2 | 2 | **3** | 3（`FRIC-007` 跨端, `013`, `014`） |
| **HarmonyOS 端** | 2 | 2 | 1 | **4** | 1（`FRIC-015`） |
| **RN 跨端层 / QA** | 0 | 6 | 0 | **6** | 0 |
| **合计（去重 20 条）** | **5（100% 清零）** | **12（11 条关闭）** | **3（待演进）** | **16 条已闭环** | **4 条规划中** |

---

## 一、P0 阻断级问题（5 条 — 已 100% 清零）

### [FRIC-001] HarmonyOS C++ RNOH 层缺失 `FoundationSessionLite` TurboModule 注册
- **级别**：**P0（运行时阻断）**
- **上报角色**：HarmonyOS Engineer（阶段 3 开发）
- **涉及基座包**：`@foundation/native-session` (`packages/foundation-native-session/harmony/src/main/cpp/FoundationSessionPackage.h`)
- **现象与根因**：ArkTS 侧已注册 `FoundationSessionLitePackage`，但 C++ 侧仅注册 `"FoundationSession"`，未为 `"FoundationSessionLite"` 声明 `ArkTSTurboModule` 及 `methodMap_`，导致 RNOH 运行时解析失败。
- **处理状态**：✅ **已修复关闭**（commit `bc240b8`）— 在 `FoundationSessionPackage.h` 注册 `SessionLiteModule` 及全部 15 个 Protocol 4 异步方法映射，通过 `tests/playlet-store/foundation-upgrades.test.mjs` 回归验证。

### [FRIC-002] Android `AndroidLiteHost` 写死 `{ it.isHttps }`，阻塞本地回环 HTTP 联调
- **级别**：**P0（联调阻断）**
- **上报角色**：Android Engineer（阶段 3 开发）
- **涉及基座包**：`@foundation/native-session` (`packages/foundation-native-session/android/src/main/java/org/foundation/session/lite/android/AndroidLiteHost.kt`)
- **现象与根因**：`AndroidLiteHost.Services.network` 构造 `LiteNetworkDomain` 时无条件写死 `{ it.isHttps }`，且 `Configuration` 未暴露 `networkTransport` 策略钩子，拦截非生产环境 `http://127.0.0.1:18080`。
- **处理状态**：✅ **已修复关闭**（commit `bc240b8` & `28a31c0c`）— 为 `AndroidLiteHost.Configuration` 新增 `networkTransport: (HttpUrl) -> Boolean`（默认 `{ it.isHttps }`），并在 `lite-native-adapter.ts` / `LiteHostRuntime.tsx` 补齐 `allowLoopbackHttp: internalHost`，已在 Android 14 Release APK 实机联调通过。

### [FRIC-003] iOS `FSLCanonicalizeNetworkOrigin` 写死仅允许 `https://`，拒绝非生产回环 `http://127.0.0.1`
- **级别**：**P0（联调阻断）**
- **上报角色**：iOS Engineer（阶段 3 开发）
- **涉及基座包**：`@foundation/native-session` (`packages/foundation-native-session/ios/lite/FoundationSessionLiteHost.mm`)
- **现象与根因**：`FSLCanonicalizeNetworkOrigin()` 强制校验 `https://`，拒绝本地回环 Mock 服务并返回 `FSLErrorProtocol`。
- **处理状态**：✅ **已修复关闭**（commit `bc240b8`）— 当 `transportPolicy` 允许或非生产配置放行时支持 `http://127.0.0.1:<port>` 与 `http://localhost:<port>`，已在 iOS Simulator 实机联调通过。

### [FRIC-018] `BootHostRuntime` 根容器缺少 `flex: 1`，导致 iOS 模拟器整页高度塌陷为 0px
- **级别**：**P0（实机渲染阻断）**
- **上报角色**：Architect / Tri-Platform Verification（三端实机回归阶段）
- **涉及基座包 / 宿主**：`apps/mobile/src/foundation/BootHostRuntime.tsx`
- **现象与根因**：`LegacyBootHost` 根 `<View style={{ gap: 12 }}>` 缺少 `flex: 1`，在 iOS Fabric 布局下将其包裹的 `<PlayletStoreApp />`（内部依赖 `flex: 1` 与 `ScrollView`）高度挤压为 `0px`，导致首屏白屏；该问题在 Jest 快照与纯逻辑单测中无法暴露，仅在 iOS 模拟器视觉截屏时被捕获。
- **处理状态**：✅ **已修复关闭**（commit `09a99327`）— 为 `BootHostRuntime` 根视图补齐 `flex: 1`，已在 iOS Simulator 实机截屏验证首屏完整渲染。

### [FRIC-019] HarmonyOS RNOH 打包契约：`bundle-harmony` 专属管线与 `ZIP_STORED` 强约束
- **级别**：**P0（实机启动阻断）**
- **上报角色**：Architect / Tri-Platform Verification（三端实机回归阶段）
- **涉及基座包 / 工具链**：`apps/harmony/` RNOH 打包工具链
- **现象与根因**：
  1. 若错误复用 `apps/mobile` 的 `--platform android` 产物注入鸿蒙 HAP，RNOH 0.84.4 启动会直接白屏；必须使用 `apps/harmony/` 下 `npx react-native bundle-harmony --dev false`；
  2. HAP 内 `resources/rawfile/bundle.harmony.js` **必须使用无压缩存储（`ZIP_STORED`）**，使用默认 `ZIP_DEFLATED` 会导致 `ResourceManager::GetRawFileDescriptor` 无法 mmap 而渲染白屏。
- **处理状态**：✅ **已修复验证并沉淀规约** — 已在实机回归脚本强制使用 `bundle-harmony` + `ZIP_STORED`，OpenHarmony 6.1 API 23 模拟器实机首屏渲染验证通过；建议下阶段固化进统一 CLI 打包校验。

---

## 二、P1 高优先级问题（12 条 — 已修复 11 条，遗留 1 条）

### [FRIC-004] 三端 `@foundation/permissions` 写死仅支持 `"camera"`，缺失相册权限
- **级别**：P1 | **上报角色**：RN / Android / HarmonyOS Engineer
- **涉及基座包**：`@foundation/permissions`、`@foundation/native-permissions`
- **处理状态**：✅ **已修复关闭**（commit `bc240b8`）— 扩展 `PermissionKind = "camera" | "photos"`，补齐跨端权限契约与单测回归。

### [FRIC-005] `@foundation/native-deeplink` 缺失 HarmonyOS 实现与收件箱桥接
- **级别**：P1 | **上报角色**：Android / iOS / HarmonyOS Engineer
- **涉及基座包**：`@foundation/native-deeplink`、`apps/harmony`
- **处理状态**：✅ **已修复关闭**（commit `28a31c0c`）— 补齐 `packages/foundation-native-deeplink/harmony/src/main/ets/FoundationDeepLinkInbox.ets` 与 `Index.ets`，三端均具备单次消费 DeepLink 收件箱能力。

### [FRIC-006] `@foundation/routing` 的 `parseDeepLink` 不支持 `scheme://host/:param` 参数化模板
- **级别**：P1 | **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/routing`
- **处理状态**：✅ **已修复关闭**（commit `bc240b8`）— 新增 `parseAppDeepLink()`，原生支持 authority 匹配与 `:param` 动态路径段解析。

### [FRIC-007] Android/iOS `LiteAuthenticationRequest` 缺少结构化认证失败码与挑战载体
- **级别**：P1 | **上报角色**：Android / iOS Engineer
- **涉及基座包**：`@foundation/native-session` (`LiteRuntime.kt`, `FoundationSessionLiteTypes.h`)
- **现象与建议**：`complete(null)` 将密码错误、Refresh 过期、断网全部坍缩为 `E_AUTHENTICATION_REJECTED`，建议在下一版协议扩展结构化 `reasonCode` 与原生 OAuth/登录 UI 挑战上下文。
- **处理状态**：⏳ **规划至基座下一阶段（Protocol 5 演进）**（当前业务侧通过 `PlayletAuthProvider` 与 API 错误码映射绕过，不影响 MVP 功能）。

### [FRIC-008] HarmonyOS `SessionLite` `HostSessionService.ets` 写死 `provider: null, network: null`
- **级别**：P1 | **上报角色**：HarmonyOS Engineer
- **涉及基座包**：`apps/harmony` (`HostSessionService.ets`)
- **处理状态**：✅ **已修复关闭**（commit `28a31c0c`）— 参数化 `initializeHostLiteSession(context, options)` 并在 `FoundationBaseAbility.ets` 接入 `PlayletAuthProvider`。

### [FRIC-009] `@foundation/image` 缺少开箱即用的 `<ControlledImage policy="public" | "private" />` 组件
- **级别**：P1 | **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/image` (`packages/foundation-image/src/ControlledImage.tsx`)
- **处理状态**：✅ **已修复关闭**（commit `28a31c0c`）— 导出 `<ControlledImage>` 组件，支持 `public`/`private` 策略与 Session `epoch` 绑定自动失效。

### [FRIC-010] `@foundation/scoped-storage` 缺少轻量 per-user KV 高层封装
- **级别**：P1 | **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/scoped-storage` (`packages/foundation-storage/src/scoped-kv.ts`)
- **处理状态**：✅ **已修复关闭**（commit `28a31c0c`）— 新增 `createScopedKV()`，按 `userId + epoch` 自动隔离读写，显著降低业务接入样板代码。

### [FRIC-011] `@foundation/observability` 的 `redact()` 过度脱敏
- **级别**：P1 | **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/observability`
- **处理状态**：✅ **已修复关闭**（commit `bc240b8`）— 新增键名感知的 `redactSensitiveFields()`，100% 擦除 `token`/`password`/`authorization`/`secret` 等凭据，同时保留安全诊断上下文字段。

### [FRIC-012] `@foundation/ui` 的 `UITokens` 缺少商业级语义色与主题扩展能力
- **级别**：P1 | **上报角色**：RN Engineer
- **涉及基座包**：`@foundation/ui`
- **处理状态**：✅ **已修复关闭**（commit `bc240b8`）— 新增 `UISemanticColors` 与 `extendThemeTokens()`，保持向后兼容。

### [FRIC-017 / QA-FINDING-01] 并发 401 刷新窗口期的旧 Token 轮换竞态
- **级别**：P1 | **上报角色**：QA Automation Engineer（阶段 4 E2E 压测）
- **涉及基座包 / 业务客户端**：`@foundation/network` / `apps/mobile/src/playlet-store/api/playletApi.ts`
- **处理状态**：✅ **已修复关闭**（commit `28a31c0c`）— 收到 401 时比对请求发出的旧令牌与当前最新会话令牌，若已轮换则直接用新令牌无感重放，避免并发误登出。

### [FRIC-020] 三端 SafeArea 状态栏避让与 `LiteHostRuntime` 就绪后调试条残留
- **级别**：P1 | **上报角色**：Architect / Tri-Platform Verification（三端实机回归阶段）
- **涉及文件**：`apps/mobile/src/playlet-store/PlayletStoreApp.tsx`、`apps/mobile/src/foundation/LiteHostRuntime.tsx`
- **现象**：iOS 与 HarmonyOS 顶部状态栏轻微遮挡 `PlayletStore` 标题，Android 启动就绪后仍残留 `ready · session-lite` 调试条。
- **处理状态**：✅ **已修复关闭**（commit `5f300e21`）— 补齐三端 SafeArea 上下留白并在 `services` 就绪后隐藏调试条；建议下阶段将 `SafeAreaContainer` 下沉至 `@foundation/ui`。

---

## 三、P2 工程与开发体验（DX）优化（3 条 — 纳入下阶段演进）

### [FRIC-013] iOS `AppDelegade.swift` 文件名拼写错误及缺少声明式 `FSLAuthenticationProvider` 注册点
- **级别**：P2 | **涉及文件**：`apps/mobile/ios/Boilerplate/AppDelegade.swift`
- **处理状态**：⏳ **规划至基座下一阶段** — 建议重命名为 `AppDelegate.swift` 并提供 `FoundationSessionLiteHostRegistry` 声明式注入点。

### [FRIC-014] iOS 独立 `clang++` 单测头文件路径与 Xcode `<FoundationNativeSession/...>` 不一致
- **级别**：P2 | **涉及包**：`packages/foundation-native-session/ios/`
- **处理状态**：⏳ **规划至基座下一阶段** — 在 `tests/native/mobile-host/` 统一 umbrella include 映射，消除 `#if __has_include` 样板。

### [FRIC-015] HarmonyOS `HostPermissionsConfiguration.ets` 将相机可用性与 `FOUNDATION_INTERNAL_HOST` 强耦合
- **级别**：P2 | **涉及文件**：`apps/harmony/harmony/entry/src/main/ets/foundation/HostPermissionsConfiguration.ets`
- **处理状态**：⏳ **规划至基座下一阶段** — 改为声明式业务能力清单控制，与 `INTERNAL_HOST` 解耦。
