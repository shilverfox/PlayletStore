# CHANGELOG

## v2.3.0-media3-and-native-ci — Media3 工业级视频引擎、9 关真编译门禁与 Hermes 真机修复 — 2026-12-07

- **Android 视频内核升级至 AndroidX Media3 (`ExoPlayer 1.5.1`) + `SimpleCache` 磁盘预加载**：
  - `apps/mobile/android/app/build.gradle` 正式接入 `media3-exoplayer`、`media3-exoplayer-hls`、`media3-datasource`、`media3-common`（`1.5.1`），单 `arm64-v8a` Release APK 体积 **34.29 MB**（仅增 `+1.90 MB`，远低于 45 MB 红线）。
  - 新增 `FoundationVideoCache.kt`（64 MB LRU `SimpleCache` + 后台 `CacheWriter` 预拉取下一集前 1.5 MB 首帧块 + 切号 `evictPrivateSession` 磁盘私有分片即刻吊销），全面升级 `FoundationVideoViewManager.kt` 为低延迟 `DefaultLoadControl`（400ms 起播 / 800ms 重缓冲）。
  - Android 14 模拟器 `adb logcat` 真机实测：第 1 集冷加载 `TTFF=192ms (cacheHit=false)` → 点击「下一集」切第 2 集 **`TTFF=99ms (cacheHit=true)`（−48.4%）**，0 Crash / 0 ANR。
- **三端滑动窗口预加载池 (`VideoPreloadPool`)**：`@foundation/video` 新增 `VideoPreloadPool` 与 `preloadUri` 透传（Android Media3 磁盘预拉取、iOS `AVURLAsset` 异步预热、HarmonyOS `FoundationVideoSurface`），并在 `PlayletDetailScreen` 端到端接线。
- **Hermes 真机 P0 闪退修复**：真机实测揪出 `EncryptedRingLogger`（`@foundation/observability`）与 `OfflineMedia`（`@foundation/offline-media`）依赖 Node 全局 `TextEncoder`/`TextDecoder` 导致 Android Hermes 启动抛出 `ReferenceError` 的问题，已全部替换为零依赖纯 JS UTF-8 编解码。
- **发布质量门禁升级至 9 / 9 PASS & 双语 README**：新增 Gate 8（Android Kotlin 2.1.20 `-Werror` 13/13 真实编译）与 Gate 9（HarmonyOS ArkTS 15/15 严格编译，并修复 `FoundationBackgroundScheduler.ets` 中 `WorkInfo.isCharged` → `isCharging` 真实 SDK 字段 Bug）；默认 `README.md` 升级为英文版并配套 `README.zh-CN.md`。

## v1.0.0-playlet-foundation — PlayletStore 全链路实战与基座演进里程碑 — 2026-11-26

- **基座扩展至 45 个公开包**：在原有 43 包基础上新增三端原生视频播放基座 `@foundation/video`（Android `TextureView + MediaPlayer`、iOS `AVURLAsset + AVPlayerLayer`、HarmonyOS `XComponent + AVPlayer`，切号 `sessionEpoch` 即刻吊销重置，Android 14 实测 H.264 `TTFF = 87 ms`）与三端支付基座 `@foundation/payment`（并发单飞防重下单、本地防掉单凭证队列 `PendingReceiptStore`、跨账号零串单隔离）。
- **20 / 20 实战基座台账清零**（[FRICTION_LOG.md](docs/playlet-store/FRICTION_LOG.md)）：修复鸿蒙 C++ `FoundationSessionLite` 注册、Android/iOS 非生产回环策略、iOS `BootHostRuntime` `flex: 1` 高度塌陷、鸿蒙 `bundle-harmony + ZIP_STORED` 打包守卫（`apps/harmony/tooling/verify-rnoh-hap.cjs`）、`@foundation/ui` `<SafeAreaContainer>` 与语义色扩展、Session Lite 结构化认证 `reasonCode`、iOS `AppDelegate.swift` 重命名与声明式 `FoundationSessionLiteHostRegistry`、统一 `clang++` umbrella include、鸿蒙权限与 `INTERNAL_HOST` 解耦、`<ControlledImage>`、`createScopedKV`、`parseAppDeepLink`、`redactSensitiveFields` 及 401 令牌轮换竞态。
- **OTLP 性能可观测 & 一键 CI 发布门禁**：`@foundation/observability` 新增 `PerformanceMetricsCollector`（TTI / TTFF / API P50·P95·P99，脱敏上报 `/v1/metrics`）；新增 `npm run gate:playlet-release`（[scripts/ci/playlet-release-gate.mjs](scripts/ci/playlet-release-gate.mjs)）一键执行 7 关发布门禁（45 包 Catalog、TypeScript、Jest、三端原生与 iOS 双 SDK `clang++`、M1–M7 E2E、鸿蒙 `ZIP_STORED` 守卫、包体积红线）。
- **PlayletStore 商业化闭环与三端实机验证**：完成 M1–M7（剧场首页、真 H.264 播放与进度、多账号零串号、VIP 动态模块验签与 LKG 回滚、权限/配置/OTLP 诊断与性能看板、VIP 订阅与单集解锁）及 `scripts/playlet-verify/` 三端标准化模拟器验证（Android Release 冷启 425–451 ms、iOS 496 ms、HarmonyOS 888 ms）。

## DevTools 执行前 URI 准备候选 — 2026-11-02

- NativeDebug `.next.11` 将每次 launch 的受控文件 URI 准备移到实际执行／ready 前，execute 只读该 launch 的 URI map 并保留 fresh native eval／身份／文件校验，原 15 秒预算不增加。内部 Android 桥增加有限脱敏错误定位，不把 URI 当授权缓存、不改 JS 拒绝语义。
- R13 仅 NativeDebug 与 NativeConsumer `.next.24` 两包新坐标，40 份 R12 归档原字节复用。实际 SDK 运行／健康确认待验；R12 的正常 RN 自动重载与 UIAutomation instrumentation 崩溃分开记录，不能将后者误称 owned App 崩溃。

## V3 请求真实结算候选 — 2026-11-02

- NativeNetwork `.next.5` 保留原始 requestV3 Promise，观察超时后仍等真实回复和 cancel ACK；不把 ACK 当作 worker／FD 物理排空。NativeDebug `.next.10` 让 close 等待该结算，并串行新 open；metadata 请求对齐已有 Core 15 秒预算，外层预算、provider 默认与原生 deadline 不增加。
- R12 精确五包闭包还包含 Session `.next.10`、ReleaseRuntime `.next.8` 与 NativeConsumer `.next.23`，其余 37 包保持 R11 字节。公开接口不变；实际模块健康和本候选端上恢复另验，不改变旧 R11 实证。

## Debug 安全阶段诊断候选 — 2026-11-02

- Debug `.next.3` 与 NativeDebug `.next.9` 增加可选有限 phase／causeCode，NativeConsumer `.next.22` 在内部 DevTools 状态中展示；旧调用兼容，不公开原异常或凭据，不修改 Production 入口。
- R11 仅三包使用新坐标，其余 39 包复用 R10 字节。当前 pre-envelope 故障仍待真实诊断；新增字段不代表根因修复、模块健康执行或原生资格。

## Session 原生域串行派发候选 — 2026-11-01

- Session `.next.9` 串行派发 cleanup begin／complete 与 candidate admit，观察超时后仍等待原生原 Promise 真实结算再派下一域；迟到成功不能抹掉原失败。非取消失败继续尝试其余域并聚合，取消停止新派发；预算、原生校验、票据与 ACK 不变。
- R10 仅 2 包新坐标：Session `.next.9`、NativeConsumer `.next.21`，其余 40 包按 R9 原字节复用；不重发旧坐标，不更新无关原生／HAR／Pod 图。真实 bundle 升级与保留数据运行仍待验证。

## RecoverableCommit Base64 解析候选 — 2026-11-01

- NativeStorage `.next.3` 仅优化 Android canonical Base64 纯解析，保留接受／拒绝语义、边界、逐次密钥／加解密与恢复校验；源码差分 17,072,095 输入及 42 恢复回归通过，不代替实际 App 恢复。
- 相对 R8 的 19 包精确闭包使用新坐标，NativeConsumer `.next.20`；23 份未变归档复用，旧归档／staging 不变，不以旧 tar 改名冒充新坐标。
- iOS 实现未改不等于跨平台包未变：原最小 19 包中 13 包坐标／Pod图改变，R9 重建／运行待验。完整 Android 恢复、A/B 健康执行与生产资格仍按实证分别记录。

## Debug 执行／健康阶段修复候选 — 2026-11-01

- Debug `.next.2` 增加可选 prepareExecution／confirmExecution，将原执行预算用于实际 execute／ready，并等待取消后的真实任务排空；不提高预算、不删完整校验。ModuleRuntime `.next.2` 为 markHealthy 增加可选第四参数 signal，在完整验证后、健康写前拒绝取消。
- NativeDebug `.next.7` 接线真实三阶段和迟到防护，ReleaseRuntime `.next.6` 配对新 ModuleRuntime，NativeConsumer `.next.19` 生成精确依赖；相对 R7 仅 5 包升版，37 包按原字节复用。
- R7 曾完成 51 个文件安装但未进入 healthy，随后原数据恢复超时；这是一项尚待本轮实际回归的 SDK 产品化缺陷，不能归为只剩真机。保留原安装、数据、密钥和失败证据，不用重新安装或清状态替代修复。

## NativeHTTP 无订阅进度优化候选 — 2026-11-01

- NativeHTTP `.next.3` 在 Android／iOS 无进度订阅者时跳过仅用于进度发布的 Session 校验，保留实际 emit、dispatch、结果发布、取消与原调用预算，不扩展权限或超时。
- 相对 R6 的 9 包精确依赖闭包使用 R7 新坐标，NativeConsumer `.next.18` 生成匹配依赖；其余 33 包保留原坐标。R6 staging 和旧归档保持原字节。
- FederationBuild `.next.3` 将生成器已明确选取的真实 `.pbxproj`／`.entitlements` 纳入 iOS 构建输入，修复外仓 Xcode 构建时的 E_RUNTIME_EMPTY_INPUT；没有移除必需输入或声称新 ABI／设备资格。
- 升级须正常更新完整依赖图并重建原生宿主；独立回归、库编译与新 SDK 端上完整扫码／运行分别验收，鸿蒙 HAR 不在本修复范围。

## NativeFiles Android stage 修复候选 — 2026-11-01

- NativeFiles `.next.2` 在 SELinux 拒绝硬链接时复用既有 no-replace 移动发布；保留哈希、fsync、模块锁和已存在目标保护，不改变公开接口。
- 精确依赖／可选 peer 的 14 包闭包使用新坐标，NativeConsumer `.next.17` 生成匹配依赖；其余 28 包坐标保持，历史 SDK 归档不改写。
- 升级须正常更新完整依赖图并重建原生宿主，保留 app ID、签名身份和数据。鸿蒙 HAR 不随 npm 坐标升版；本轮版本同步不代表原生扫码／下载／执行已验收。

## 当前开发候选 — 2026-11-01（尚未封版）

- 交付目录增加 NativeDeepLink，共 42 个公开包；原 RC3 的 41 包归档保持不变。变更包及精确依赖闭包使用新坐标，npm／Pod 与 Harmony HAR 分别记录版本，未变内容不以旧坐标重新发行。
- Boot／Session 新增 Android／iOS candidate3 和 schema3 恢复、Source2 原生认证迁入接口、四资源域准入和清理回执。迁入需接入方提供真实只读认证 provider；缺少 provider 的登录态默认拒绝。Harmony 保留协议2，不声明 candidate3 或 V3 资源域等价。
- 公开 Release 控制器、V3 原生 IO 适配与 NativeSession 类型声明；双端原生实现受控下载、同步执行、取消排空和当前启动健康后的懒加载。主宿主使用公开接口；生成器通过显式 `--release-runtime true` 接线，接入方仍需配置可信服务、身份及公钥。
- 公开原生扫码与 Debug 工具；Debug／Release 共用 ScriptManager 路由，避免两个加载钩子互相截获。正式包与调试依赖分别准入。
- 修复业务 WAL 被错误限制为侧车 64 KiB 的发布问题，保留各类型的独立边界。减少 Attach 同次证明的重复解析并预编译恒定正则；Android 保留数据冷恢复仍约 160.5 秒，性能未达标。
- 原生公开 API 校验覆盖同时提供 JS 与原生实现的包；Session 类型入口、源码白名单和有界包体预算分别验证。新 SDK 的封包、仓库外升级和完整端上下载／执行／健康／回退仍待完成。

升级须重建原生宿主并使用匹配的 BOM。Android Image／HTTP 配置构造器新增带默认值的参数，Kotlin 源码调用可重编译，但旧已编译构造器与默认参数描述符不保证二进制兼容；不能只替换 AAR。这些开发候选不能以 RC3 的历史通过记录作为完整验收。长期包源和远端 CI 按用户要求暂不部署。

## Lifecycle 版本化交付 — 2026-10-25

- 完整三端 Lifecycle 原生能力抽为独立 `.0` 库，移除宿主重复实现，保留原有协议、平台差异和鸿蒙 owner／stage／page／generation 准入。
- Lifecycle RN SDK 公开编译 ESM／完整声明，精确依赖 Core；宿主改用公开包入口。
- 先复现再修复事件重入倒序、旧事件误清理新资源和关闭期间订阅重放旧状态，增加有界同步处理与幂等关闭回归。
- 薄壳生成器 `.3` 增加可选鸿蒙 Lifecycle HAR 与标准原生回调适配；默认原生壳和移动双端输出保持，状态核心仍单份 HAR。
- 十八包、安装后 SDK、原生编译和实际系统运行分别验收。长期包源／远程 runner 按用户要求暂缓，整体整改继续推进。

## iOS 场景宿主与模板修复 — 2026-10-25

- 主宿主接入 UIScene，窗口由场景拥有；Boot 一次准备、早到 Recovery、同窗口 retry 和过期回调围栏继续生效。
- 独立复核发现并修复同 delegate 下错误物理 scene 回调可拆新窗口的问题，使用实际 Swift ports 先红后绿验证。
- 薄壳生成器独立升级 `.1`，原生能力依赖版本各自保持；既有 App 需显式迁移 Swift／plist／target Sources 并重建。
- Simulator 测试签名入口支持明确的 Release／Production 配置与实际嵌入 entitlements 核验，不替代真机签名。
- 新验证批次按控制流替身、原生构建、实际系统运行分别记录；不以编译通过宣称完整三端整改完成。
- 主宿主双系统原始入口、测试副本的生命周期／链接／恢复重试及双身份薄壳实际运行通过。并行补齐鸿蒙 AppInfo 真实 RN 初启／冷启，安装身份保持，冻结包不变；自然场景断开、真机和完整业务验收继续单列。

## AppInfo 原生库与 Environment／AppInfo SDK — 2026-10-25

- 完整 AppInfo 抽为 Android library、iOS Pod、Harmony HAR；宿主只接线或转发，安装身份目录、格式、锁和原提交语义保留。
- 新增公开 Environment／AppInfo `.0`，精确依赖、完整声明和安装后消费者；AppInfo 使用公开 Environment 版本接口。
- 真实 OS FIFO 复现确认旧 iOS 身份读取在类型检查前阻塞，最小添加 O_NONBLOCK，使既有检查快速拒绝且不改文件。
- module-acceptance 输入增加实际 SDK dist 和 metadata，防止编译输出变化沿用旧身份；不签发 Production runtimeId。
- 新交付共十六包；三端构建、外部安装和运行／升级范围在本批验收单列，完整整改仍在推进，长期包源／远端 CI 暂不部署。

## Files 原生库与文件／网络 SDK — 2026-10-25

- 新增 NativeFiles `.0`，完整抽取三端文件、installer metadata 和 OS 锁；默认禁止内部清理，由可信 native policy 注入。
- 新增 Files／NativeNetwork JS `.0`；完整 fenced 接入和 durable identity 序列化迁出宿主，保留 Zod 严格校验与取消／退休行为。
- 公开 Files 共通 16 方法与独立 Inspection 合同，保留双端 Security／鸿蒙 Files 的实际差异。
- 第三方运行依赖须精确登记并核对安装版本；完整消费者检查首方包物理身份唯一，版本图升级与孤立合成升降级分开验证。
- 修复实际 RN CLI 对构造注解的自动链接遗漏，三端与仓库外构建及 SDK 回归通过；设备和其他整改继续推进。
- 本机隔离包源实际发布、读取全部十三包并供两个完整消费者安装；为 HTTP 源码归档设置有界 20 MB 请求上限，保留超限拒绝和第三方依赖只读代理。长期服务暂不部署。

## HTTP 原生库与 Image SDK 交付切片 — 2026-10-25

- 新增 native-only HTTP `.0`：Android／iOS 保留 v1 传输与 v2 requestFenced，默认无 Session provider 时拒绝 v2；Harmony 保留 v1，明确拒绝缺失的原生 Session v2。
- 回调校验覆盖同步范围、线程、次数及 work 正常完成；保留原 Session gate 和原生凭证注入，退休 receipt 在校验后发布。
- Storage `.1` 独立拥有固定 namespace 的 Android no-replace JNI；native-image `.1` 精确依赖它，Image 原生实现不变。
- Image JS `.0` 交付编译 ESM、React 组件、原生 adapter、身份清理与完整声明子路径；根目录独立锁定工具链，新增真实安装后的组件／adapter 与类型检查。
- Harmony HTTP 固定源码、CA 与许可证按版本交付，明确包体预算；构建指纹纳入真实 vendor 字节。公开 native API 基线补齐全部宿主使用及重导出源。
- 三端正式构建与仓库外安装构建通过；设备、原生修复升级、其余包化及完整发布验收继续推进。长期包源与远端 runner 暂不部署。

## 0.1.0-next.0 原生 Image／Storage 交付切片 — 2026-10-25

- Image 抽为独立 Android library、iOS Pod 与 Harmony HAR；共享移动端提交／crypto primitive 改为单份 Storage 库，宿主保留可信初始化。
- 默认 HTTPS；移动双端缺有效原生安装材料时拒绝私有图片，保留旧持久格式和清理协议。Harmony 继续旧 URI 桥，不声明 token／identity cleanup v2 等价。
- 原生包不声明 JS 根入口；增加 native API 基线、文件白名单和安装后消费者验证。图片 TS／React facade 仍待公开交付。
- 修复旧图片绑定缺少 capabilities 时的错误映射；回归明确拒绝未支持的身份清理，不调用旧 clearPrivate。
- 三端构建与专项验证分别归档；设备图片渲染／取消竞态、原生修复升级、正式发布及其余十项整改继续推进。

本批接在三端 Production 构建隔离之后；长期包源与独立 runner 继续按用户要求暂不部署。

## 0.1.0-next.0 Connectivity 原生交付切片 — 2026-10-24

- 抽取独立 Android library、iOS Pod 与 Harmony HAR／C++ delegate，原宿主改为库接线并去除重复实现。
- 增加静态薄壳生成器；Android／iOS 和 Harmony 分别使用已说明的依赖组合，不复制基座实现。
- 两个外部应用身份完成三端模拟器原生状态与进程冷启动；设备验收修复 Harmony RNApp 加载时序模板问题，原白屏证据保留。
- 增加精确原生文件发布边界、Connectivity 声明基线、生成器与安装后消费者的快速 CI 检查。
- 修复交付工具从 stdin 导入以及相对打包目录解析问题。

仍未发布 registry、完成修复版本升级、独立 runner、完整网络／进程内销毁或真机验收。

## 0.1.0-next.0 SDK 交付切片 — 2026-10-24

- 增加 Core、Network、SDK 与 CLI 的精确版本交付清单、npm workspace 及锁文件。
- 构建 ESM 和类型声明，校验 API 基线、发布依赖与文件白名单。
- 增加只生成代码与依赖清单的 `create-consumer`，使用实际 npm tarball 验证独立消费者。
- 增加独立无签名权限的 SDK CI 配置；部署状态单独记录。
- 重整当前文档入口，原 2026-10-22 提案与旧 README 归档；保留既有缓存修复与安全／恢复实现。

这是首批 SDK 预发布交付，尚未完成原生宿主迁移、三端设备、真实注册表发布和全部十项整改。
