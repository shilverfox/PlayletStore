# PlayletStore MVP 实战复盘与 Mobile Foundation 基座演进报告

| 属性 | 内容 |
| --- | --- |
| 项目名称 | PlayletStore（短剧内容商店 MVP — 基座全链路实战验收项目） |
| 代码分支 | `codex/remediation-1` |
| 关联文档 | [PRD.md](./PRD.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [DESIGN_SPEC.md](./DESIGN_SPEC.md) · [QA_REPORT.md](./QA_REPORT.md) · [FRICTION_LOG.md](./FRICTION_LOG.md) |
| 角色 | Architect & Project Manager（多 Agent 协同交付） |
| 验收结论 | **✅ 第一阶段 Dogfooding 全面闭环**：18/18 业务 AC 全绿、95+ 自动化测试 100% 通过、三端（Android 14 / iOS / OpenHarmony 6.1）Release 级实机/模拟器首屏与 DeepLink 全部跑通；20 条基座实战问题中 **5/5 P0 阻断清零、11/12 P1 闭环**。 |

---

## 1. 项目目标与交付总览

本次项目以真实商业短剧内容商店 **PlayletStore** 为载体，按 **“产品定义 → UI/UX 原型 → 本地契约 Mock 后端 → RN/Android/iOS/HarmonyOS 四端并行开发 → QA 全栈自动化验收 → 基座内核回补升级 → 三端模拟器实机回归”** 的完整研发流，对 43 包规模的 `mobile-foundation` 进行了全链路压力测试。

### 1.1 关键交付物清单
- **产品与设计**：[PRD.md](./PRD.md)（M1–M5 五大模块、18 条可量化 AC）、[ARCHITECTURE.md](./ARCHITECTURE.md)（冻结 REST/Mock API 契约）、[DESIGN_SPEC.md](./DESIGN_SPEC.md) 与可交互离线原型 [prototype.html](./prototype.html)（91 KB）。
- **本地契约后端**：`apps/playlet-mock-server/server.mjs`（端口 `18080`，覆盖鉴权、Token 轮换、VIP 私密图鉴权、动态模块签名与 LKG、远程配置与 OTLP `/v1/logs` 落库审计）。
- **RN 业务层**：`apps/mobile/src/playlet-store/`（6 页面 P1–P6、状态机、单飞刷新 API 客户端、主题 Token 及完整页面级单测），并已挂载为默认启动宿主页面。
- **三端薄宿主适配**：
  - Android：`PlayletAuthProvider.kt`、`PlayletDeepLinkParser.kt`、`AndroidManifest.xml`（`playletstore://playlet`）
  - iOS：`PlayletAuthProvider.{h,mm}`、`PlayletDeepLinkParser.{h,mm}`、`Info.plist`（通过 `clang++ -Wall -Wextra -Werror` 双 SDK 编译）
  - HarmonyOS：`PlayletAuthProvider.ets`、`PlayletWantDeepLink.ets`、`FoundationBaseAbility.ets`、`module.json5`
- **质量与实机验收**：`tests/playlet-store/e2e-integration.test.mjs`、`tests/playlet-store/foundation-upgrades.test.mjs`，以及三端 Release 实机/模拟器自动化打包、启动、DeepLink 与视觉截屏验证。

---

## 2. 基座能力实战验收结论

### 2.1 三端 Release 冷启动性能基线（5 轮中位数）

| 平台 | 运行载体与产物 | Release 冷启动实测（TTI） | PRD 红线 | 余量 | 结论 |
| --- | --- | :---: | :---: | :---: | :---: |
| **Android** | Android 14 API 34 模拟器 · `app-release.apk`（33.77 MB，`arm64-v8a` + `.hbc`） | **451.0 ms**（首次安装 509.0 ms） | ≤ 600 ms | -149 ms | ✅ 达标 |
| **iOS** | iOS Simulator · `Boilerplate.app` Release + 5.74 MB `.hbc` | **496.0 ms**（首次安装 512.0 ms） | ≤ 600 ms | -104 ms | ✅ 达标 |
| **HarmonyOS** | OpenHarmony 6.1 API 23 模拟器 · RNOH 0.84.4 HAP（35.5 MB，`ZIP_STORED`） | **888.0 ms**（首次安装 1396.3 ms） | ≤ 1000 ms | -112 ms | ✅ 达标 |

> **关键收益**：Android 从早期 Debug 纯 JS（1447 ms）→ Debug `.hbc`（857 ms）→ Release `.hbc` + Session Lite（**451 ms**），冷启动耗时下降 **68.8%**。

### 2.2 核心安全与稳定性红线验收
1. **跨账号零串号（`alice` VIP ↔ `bob` standard）**：通过 `userId + epoch` 作用域存储（`createScopedKV`）、受控图片令牌吊销（`<ControlledImage policy="private" />`）及切号即时清理，E2E 断言旧令牌访问私有海报与追剧接口均立即返回 `401`，`bob` 访问 VIP 资源返回 `403`，零数据串号。
2. **远程模块不可绕过验签与 LKG 回滚**：三端 Manifest + Bundle 均强制执行 SHA-256 + HMAC-SHA256 校验；篡改哈希（`HASH_MISMATCH`）或签名失效（`INVALID_SIGNATURE`）均拒绝执行并回滚至 LKG，无 LKG 冷启场景 fail-closed。
3. **零明文凭据上报**：通过新增的 `redactSensitiveFields()` 与 OTLP `/v1/logs` 落库审计断言，服务端日志中零出现 `accessToken` / `refreshToken` / `password` / `Bearer`，同时安全诊断上下文完整保留。
4. **三端实机视觉与崩溃率**：Android 14、iOS Simulator、HarmonyOS 6.1 均在最新代码下完成 Release 打包、冷启动首屏渲染、状态栏安全区避让及 `playletstore://` DeepLink 唤起验证，零运行时崩溃。

---

## 3. 实战暴露并已闭环的核心基座问题（Dogfooding 最大价值）

本次实战共暴露 **20 条真实基座与宿主问题**（详见 [FRICTION_LOG.md](./FRICTION_LOG.md)），其中最具有架构价值的 **5 个 P0 阻断** 和 **关键 P1 升级** 均已在基座层修复落地：

| 类别 | 编号与问题 | 暴露阶段 | 修复落地（Commit） | 经验沉淀 |
| --- | --- | :---: | :---: | --- |
| **Release 启动阻断** | `LiteHostRuntime` / `LiteDebugDomain.cleanup()` 在非 debuggable Release 包误触发 `E_NOT_INTERNAL` | Release 压测 | `a6dcf2f` | 内部调试开关绝不能拦截正常生命周期清理路径 |
| **三端 C++ / 协议对齐** | `FRIC-001` HarmonyOS C++ 缺失 `FoundationSessionLite` 15 个方法注册 | 阶段 3 开发 | `bc240b8` | 三端 TurboModule 契约必须由跨端单测强制校验方法列表对齐 |
| **联调网络策略** | `FRIC-002`/`003` Android/iOS Session Lite 写死 `https://` 阻断本地回环 Mock | 阶段 3 开发 | `bc240b8` / `28a31c0c` | `TransportPolicy` 需区分生产强 HTTPS 与非生产回环白名单 |
| **实机渲染塌陷** | `FRIC-018` `BootHostRuntime` 根 `<View>` 缺 `flex: 1` 导致 iOS 首屏高度塌陷为 0px | iOS 实机回归 | `09a99327` | **单测无法发现 Fabric 布局塌陷**，必须保留真机/模拟器视觉截屏门禁 |
| **鸿蒙打包硬约束** | `FRIC-019` 鸿蒙必须走 `bundle-harmony` 且 `bundle.harmony.js` 必须 `ZIP_STORED` | 鸿蒙实机回归 | 实机脚本固化 | 压缩存储会导致 `GetRawFileDescriptor` 无法 mmap 而白屏，需纳入 CLI 强校验 |
| **商业化高阶封装** | `FRIC-004/005/006/008/009/010/011/012/017/020`（相册权限、鸿蒙 DeepLink 收件箱、参数化路由、`<ControlledImage>`、`createScopedKV`、键名脱敏、语义主题、401 令牌轮换竞态、SafeArea & 调试条隐藏） | 阶段 3–5 实战 | `bc240b8` / `28a31c0c` / `5f300e21` | 基座不仅要“底层完备”，还必须提供低样板的高层商业化组件与 Hook |

---

## 4. 基座下一阶段演进路线图（P2 & 商业化能力增强）

基于本轮实战遗留的 4 条台账与实机观察，建议下一阶段按优先级推进以下基座演进：

### 4.1 短期优先（工程防呆与 DX 打磨，1–2 周）
1. **鸿蒙 RNOH 打包 CLI 防呆校验**（对应 `FRIC-019`）：在统一打包脚手架中内置鸿蒙 `bundle-harmony` 入口，并对产出的 HAP 自动断言 `resources/rawfile/bundle.harmony.js` 为 `ZIP_STORED`（compression method = 0），从根源杜绝压缩导致的白屏。
2. **下沉统一 `<SafeAreaContainer>` 到 `@foundation/ui`**（对应 `FRIC-020`）：当前采用按平台静态 inset 与 `StatusBar.currentHeight` 兜底（在 Android 非沉浸式窗口下会略微多留一段顶部留白）；建议在 `@foundation/ui` 统一封装基于窗口真实 Insets 的安全区组件，实现三端像素级一致。
3. **清理 3 条原生宿主 DX 遗留项**：
   - `FRIC-013`：重命名 iOS `AppDelegade.swift` → `AppDelegate.swift` 并提供声明式 `FoundationSessionLiteHostRegistry`；
   - `FRIC-014`：统一 iOS 独立 `clang++` 单测与 Xcode 的 umbrella header 路径映射；
   - `FRIC-015`：解耦鸿蒙 `HostPermissionsConfiguration.ets` 相机权限与 `FOUNDATION_INTERNAL_HOST` 的强绑定。

### 4.2 中期演进（Protocol 5 与商业化重度原生插件，2–4 周）
1. **`Session Lite` Protocol 5 结构化认证错误码**（对应 `FRIC-007`）：在 `LiteAuthenticationRequest` 中透传结构化 `reasonCode`（`INVALID_CREDENTIALS` / `REFRESH_EXPIRED` / `NETWORK_ERROR`）及原生登录挑战载体。
2. **三端媒体播放与离线缓存基座包（`@foundation/video`）**：针对短剧/内容消费场景，沉淀三端统一的原生视频播放器封装（Android ExoPlayer / iOS AVPlayer / HarmonyOS AVPlayer）、首帧预加载与加密缓存能力。
3. **CI 自动化视觉回归门禁**：将本轮沉淀的三端模拟器打包 + 启动 + DeepLink + 截屏验收脚本标准化，接入 Nightly CI，确保后续基座升级永不退化到“单测全绿但真机白屏”。
