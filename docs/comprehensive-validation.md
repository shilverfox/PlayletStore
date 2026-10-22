> 用户已明确：多 bundle 只是完整 App 基座的一项能力。本文记录模块专题的运行证据，不代表完整平台选型已完成。完整能力选型以 [完整 App 基座报告](full-platform-selection.md) 为准。

# RN 模块运行与发布专题验证

调研与验证日期：2026-10-12—13。用户约束：Android/iOS 双端、RN 基础开发框架、多 bundle、独立模块管理与发布、CI/CD；发布管理系统必须可自部署。

## 当前结论

没有发现一个已经验证、能直接覆盖所有要求的开源整套方案。应把客户端模块运行时、模块控制面和发布流水线分别选型，再验证组合契约。

Re.Pack 是共享运行时/Module Federation 路线的主要候选；Nebula 是原生宿主/独立 MiniApp 实例路线的对照。Nebula 控制面基本功能可运行，但不能直接视作生产级模块发布系统。Hot Updater 的自建 OTA 服务及测试覆盖更完整，但不能未经验证把应用级 OTA 接到 Re.Pack 上当作多模块控制面。Electrode Native 的标准 MiniApp 交付会生成 composite bundle，与本项目要求的独立 bundle 运行交付不完全匹配。

这不是“Re.Pack + Hot Updater 已可直接采用”的结论。最终采用仍受双端、版本兼容、离线、失败恢复和发布链路的验证门槛约束。

## 证据口径

- 文档：项目作者描述，不能代替实现和运行结果。
- 源码：读取固定 revision 的实际实现，可证明路径存在，不能代替运行兼容。
- 自动测试：注明测试边界、真实/模拟依赖，不由通过数量推断全部功能。
- 原生运行：注明平台、系统、Debug/Release、是否使用 Metro 或开发服务。
- 未验证：没有运行通过的证据；与明确不支持、失败不同。

所有日志和脚本位于 `research/evidence/` 与 `research/`，候选源码克隆在 `research/checkouts/`。原始仓库 revision 记录见 [revisions.json](../research/evidence/revisions.json)。本次未向外部仓库推送、未运行远程生产发布。

## 固定源码与环境

| 项目 | 检查 revision | 版本信息 |
| --- | --- | --- |
| Nebula | `9c0239c8651cac64fca99ed0f0124ae021ae23be` | SDK/CLI/host 0.1.0；示例 RN 0.83.1、React 19.2.0 |
| Re.Pack 源码 | `1dd17f61a6ea4485cb750a4ebe382b21c34953a3` | GitHub 稳定 release 5.4.2 |
| Super App Showcase | `b94be55e2417925240a56027a0feb69c602f5ad0` | 实际安装 Re.Pack 5.4.2、RN 0.87.1、Rspack 2.2.6 |
| Hot Updater | `bc4427cc835bd6ac73c387725666ca26c61c6f9c` | 1.0.1；1.0 系列刚发布，需关注升级迁移 |
| Electrode Native | `bd4c1186c801eae4270119b42179608e13c32273` | 稳定 release v0.54.2，不是 RN 的版本号 |

本地：Node 24.19.0、pnpm 11.25.0、Xcode 27.0、CocoaPods 1.17.0；iPhone 17 Pro 模拟器，iOS 26.5 runtime；Android SDK 和 arm64 API34 模拟器。为执行验证补装 CocoaPods、PostgreSQL、CMake/Ninja；JDK 17、NDK 27.1.12297006、Gradle 9.4.1 和 SDK Platform 37；Android Debug/Release 构建完成。

依赖下载遇到本机代理和中断问题，已区分网络错误与工程缺陷。没有把依赖下载失败计作项目不支持双端。

## 架构对照

| 项目 | 运行模型 | 管理面 | 主要适配点 |
| --- | --- | --- | --- |
| Re.Pack | 多 bundle/remote 在宿主 JS 运行环境加载；共享 singleton 依赖 | 无完整开源模块控制面 | 版本清单、路由契约、原生能力版本、缓存与发布策略 |
| Nebula | Android 以 appId 保存 ReactHost/HermesInstance；iOS 使用 MiniApp ReactNativeFactory 与容器池 | 有后端与管理台参考实现 | 实例成本、升级安装事务、回滚、兼容约束与 CI |
| Hot Updater | 应用级 OTA 客户端/服务端，发布策略与兼容选择 | 可自部署 Console/Server | 独立模块模型与 Federation 资源图的适配未证明 |
| Electrode Native | MiniApp 包组合生成 composite，由容器交付 | Cauldron、Manifest、BundleStore、Pipeline | 独立模块交付语义与现代理念的差异 |

独立 RN 实例不自动等于安全沙箱；共享运行时也不能假定任意卸载旧代码。内存、启动时间、崩溃影响范围必须用真实模块测量，本次没有制造性能评分。

## Nebula：通过与缺口

### 已实际通过

1. SDK 原有 4 个测试套件、27 个测试通过。[日志](../research/evidence/nebula-unit-tests.log)
2. CLI TypeScript 构建、Cloud NestJS 构建、Prisma schema 与本地 PostgreSQL 部署通过。
3. 真正的 HTTP+PostgreSQL 验证通过 9 项：登录注册、双端上传、A 独立发布、B 不变、已发布版本不能覆盖、回滚旧版本、双端下载、管理接口鉴权。[结果](../research/evidence/nebula-service-validation.json)
4. 创建两个仅使用 RN 原生 Text 的最小业务模块，使用原 CLI 分别打包出 Android/iOS bundle。每个约 1 MB，说明当前实例路线包含 RN/React 公共 JS，而不是由该 CLI 自动生成公共基础 bundle。[A 日志](../research/evidence/nebula-module-a-build-final.log)、[B 日志](../research/evidence/nebula-module-b-build-final.log)
5. iOS 宿主编译成功，在模拟器从自建 Cloud 下载实际 RN 产物并显示 A、B。[构建日志](../research/evidence/nebula-ios-build-correct-scheme.log)、[A 截图](../research/evidence/nebula-ios-module-a.png)、[B 截图](../research/evidence/nebula-ios-module-b-clean.png)
6. 停止 Cloud 后重启 App，已安装 B 仍显示。[截图](../research/evidence/nebula-ios-service-offline.png) 注意：宿主仍由 Metro 提供 JS，这只证明模块不依赖发布服务在线，不能视作整个 Release App 断网冷启动通过。

第一轮后端测试使用合成 JS 文件，验证服务行为；后续另上传了真实 CLI 生成的双端模块用于 iOS 运行。两者证据没有混用。

### 复现的问题

**更新安装不保留原版本。**Android `NebulaConfig.kt` 先将下载内容直接写入当前 `index.android.bundle`，随后才下载 manifest/assets。抽取未改动的下载方法，在 JVM 执行“旧包存在 → 新 bundle 成功 → manifest 失败”，旧包已被替换。iOS 源码同样先移除/替换 bundle，再完成 manifest/assets；本次未对 iOS 同一失败场景做原生复现。[探针](../research/evidence/NebulaDownloadProbe.kt)、[结果](../research/evidence/nebula-download-probe.log)

**Android ZIP 解包缺少目录边界校验。**同一原始方法的 JVM 测试中，`../escaped.txt` 被写到模块资产目录外。该问题发生在资产安装环节，不是虚构风险。探针是源码方法级运行，不能写成 Android App 整体测试通过或失败。

**Cloud 与 SDK 的更新 URL 约定不一致。**Cloud 返回 `/versions/:id/bundles/ios`，SDK 推导为 `/versions/:id/bundles/app.json`。实际 HTTP 返回 200，但内容是 JavaScript，不能解析为 manifest；正确 manifest URL 是 `/versions/:id/manifest`。[生产函数+HTTP 探针](../research/verify-nebula-update-routing.cjs)、[结果](../research/evidence/nebula-update-routing.json)

**后台回滚不等于客户端回滚。**`checkMiniAppUpdate` 仅将更高版本认作更新，`1.0.1 → 1.0.0` 返回 false。SDK 更新读取安装时的 sourceUrl，没有以 Cloud 当前 release 指针作为统一选择依据。已验证后台指针回滚，但不能宣称终端自动回滚已经成立。

**未找到强制宿主兼容拒绝和产物签名验签路径。**能力查询/降级存在，但与加载前的 RN/Hermes/Host API 兼容门禁不是同一机制。以未验证/需补齐记录，不因字符串检索未命中声称所有路径绝对不存在。

### 默认工程与交付成本

- 原 sample-miniapp 打包无法解析 carousel 的 reanimated 依赖；最小模块打包通过，说明示例依赖组合需要修复，不能把问题泛化到全部 CLI。
- Android RN 0.83.1 的 Gradle/Foojay 配置出现 `IBM_SEMERU` 错误；安装匹配的本地 JDK 17 后已越过该错误，不再需要修改依赖插件；后续 Android 原生构建单独记录。
- iOS shared scheme 实际名称为 RNTest，按项目名 SuperApp 构建失败，切换真实 scheme 后构建成功。
- 配置本地端口时需同时设置 `PUBLIC_API_BASE_URL`；只设 PORT 会返回默认 3001 的资产 URL。
- Nebula Cloud 文档明确自己是 reference implementation，未提供 staged rollout、CDN、完整团队权限、监控等。
- 仓库 CI 是 JS 包检查；release workflow 发布 npm 包，不是业务 MiniApp 到环境的完整流水线。

GitHub 最近 20 个提交集中在同一作者名字的两个拼写，未发现 GitHub release 列表；这只是该时间窗口的维护面证据，不代表没有 npm 发布。[维护快照](../research/evidence/Hector-Zhuang__nebula-maintenance.json)

## Re.Pack：通过与缺口

官方 Showcase 包含 Skia、动画、导航等业务示例依赖，本次保留依赖做运行验证，不能直接视作最终最小基座；后续需裁剪并重新验证。

原 Showcase 类型检查、唯一现有宿主渲染测试、宿主 Android/iOS JS 构建通过；原交易/钱包模块双平台生产 bundle 构建通过。现有测试没有覆盖独立发布，不能由单个渲染测试推出模块发布可靠性。

iOS 原生宿主编译成功。在保留官方共享依赖配置的原型中，新增两个最小 remote 暴露入口，宿主实际显示 A、B。[iOS 构建](../research/evidence/showcase-ios-build.log)、[运行截图](../research/evidence/showcase-ios-modules-loaded.png)

随后将远程模块改为 `--dev false` 的静态 bundle，通过本地 HTTP 服务分发。开发宿主仍依赖开发服务，模块资源来自静态目录；这验证的是远程生产 JS 产物加载，而不是整包 Release 验收。[静态 V1 截图](../research/evidence/showcase-ios-static-v1-loaded.png)

实际只重建并替换 A 的静态远程产物后，重启同一个已安装宿主显示 A V2、B V1；恢复 A V1 产物后显示 A V1、B V1。B 产物摘要保持不变，期间未重建宿主。[升级截图](../research/evidence/showcase-ios-static-v2.png)、[回滚截图](../research/evidence/showcase-ios-static-rollback.png)、[摘要记录](../research/evidence/showcase-independent-update.json)。这里使用简单静态目录替换，不代表原子渠道指针、并发发布、灰度或崩溃回滚已经实现。

源码具有 ScriptManager 预取、缓存、失效与代码签名插件/原生验签实现。本次没有完整验证签名、原生内置兼容门禁和跨缓存周期离线恢复；版本化选择与显式兼容拒绝的自定义原型结果见下文。

官方 Showcase 的 MiniApp 发布章节仍有施工占位；workflow 主要做格式、lint、类型和测试。源码工具成熟度与完整管理平台成熟度必须分开评价。

测试静态部署时发现，manifest publicPath 设置为版本目录后，当前加载器仍请求 manifest 同级的 container/chunk 路径。原型需要正确部署这些实际路径；生产应明确 URL resolver 与版本目录契约，不能仅改 publicPath 就声称已实现不可变版本发布。

进一步完成了 iOS Release 构建与运行，关闭宿主开发服务和两个模块 HTTP 服务后，重启仍显示已缓存的 A/B。[Release 构建](../research/evidence/showcase-ios-release-build.log)、[服务关闭后截图](../research/evidence/showcase-ios-release-offline-settled.png)。测试未关闭整台设备的外网，也未等待 HTTP 缓存过期；仅证明这个最小原型在本次缓存条件下不依赖这三个服务。

**Release 下直接覆盖相同 URL 的模块不会自动完成更新。**恢复模块服务并替换 A V2 后，Release 冷启动仍显示 A V1，没有请求新的远程脚本。[截图](../research/evidence/showcase-ios-release-update.png)。源码 Script.shouldRefetch 在 URL/cache/query/body/headers 变化时重新下载；同 URL 覆盖不构成可靠的更新契约。因此此前 Debug 独立升级通过不能推广为 Release 自动升级通过。生产必须实现不可变版本 URL、更新选择与缓存失效，并验证 manifest HTTP 缓存策略。

### iOS Release：版本清单原型验证

为验证独立发布契约，在宿主加入最小版本选择逻辑：启动读取自建 HTTP 上的 release 清单，注册版本化 remote manifest，缓存上一份兼容清单；模块分别保存在不可变的 v1/v2 路径。宿主 Release 原生构建一次，后续仅修改清单指针。

实际通过以下场景：

| 场景 | 观察 | 证据 |
| --- | --- | --- |
| generation 1 | A V1、B V1 | [截图](../research/evidence/showcase-ios-versioned-v1.png) |
| generation 2，A 指向 v2 | A V2、B V1 | [截图](../research/evidence/showcase-ios-versioned-v2.png) |
| generation 3，A 指回 v1 | A V1、B V1 | [截图](../research/evidence/showcase-ios-versioned-rollback.png) |
| 清单 runtime 不匹配 | 显示 INCOMPATIBLE_RUNTIME，拒绝模块加载 | [截图](../research/evidence/showcase-ios-versioned-incompatible.png) |

[原生 Release 构建日志](../research/evidence/showcase-ios-versioned-release-build.log)、[版本选择代码快照](../research/evidence/repack-version-selector-App.tsx)、[V2 清单](../research/evidence/repack-release-v2.json)。代码快照随后增加 Android 平台路径转换，iOS 测试构建使用相同选择流程的此前版本。

**这些是我们补充的原型逻辑，不能计为 Re.Pack 自带发布后台。**runtime 门禁仅比较显式标识，不覆盖完整原生 API、Hermes、共享依赖范围。此原型也没有签名清单、下载事务、灰度、权限审批和崩溃自动恢复。它证明 Re.Pack 可作为独立模块发布的客户端运行基础，完整模块治理仍需建设。

### 版本化原型离线补测：失败

2026-10-13 停止两个远程模块服务，重启上述版本化 Release 原型：清单本地回退成功后，Federation 仍请求 `ios/v2/mf-manifest.json`，请求失败报 RUNTIME-003；原型没有 ErrorBoundary，最终触发 RN fatal exception。恢复服务后同一 App 重新正常显示 A V2/B V1。

[错误日志](../research/evidence/showcase-ios-offline-errors.log)、[崩溃记录](../research/evidence/showcase-ios-versioned-offline-crash.ips)、[恢复截图](../research/evidence/showcase-ios-versioned-online-recheck.png)。因此固定地址缓存冷启动的早期通过结果不能覆盖当前版本化原型。需要持久化 Federation manifest/资源图、明确离线解析路径与过期策略，并处理模块加载失败；本次不将离线能力判定为完成。

### Android 原生 Debug：已实际通过

JDK 17、NDK 27.1 和 SDK Platform 37 安装后，官方 Showcase 宿主 Android 原生构建成功，arm64 API34 模拟器安装运行通过；保留官方 native 依赖，使用前述最小版本选择原型。

- 同时显示 A V2/B V1：[截图与 View 树](../research/evidence/repack-android-v2/android-uiautomator.xml)、[截图](../research/evidence/repack-android-v2/android-screenshot.png)。
- 清单回滚 generation 3 后显示 A V1/B V1：[截图](../research/evidence/repack-android-rollback/android-screenshot.png)。
- 不匹配 runtime 显示拒绝并不加载模块：[截图](../research/evidence/repack-android-incompatible/android-screenshot.png)。
- [原生构建日志](../research/evidence/showcase-android-build-direct.log)、[安装及捕获日志](../research/evidence/showcase-android-runtime-capture.log)。

Android 还复现了可变清单的 HTTP 缓存导致指针变更未及时生效：原型对清单请求追加变化参数后才读取到 generation 3。生产服务需要明确 Cache-Control/no-store 或强制重新验证策略，并验证双端客户端行为。该补充在 [Android 原型代码](../research/evidence/repack-version-selector-App-android.tsx) 中，未将其计为原始库自动提供的能力。

本段为 Debug 宿主、静态生产模块资源运行；宿主仍依赖 8081 开发服务。Android Release 结果见下一节。

### Android Release：已实际通过

原示例 Release 打包最初因缺少 storeFile 失败；传入示例 debug.keystore 作为本地测试签名后构建成功。为访问自建 localhost HTTP 服务，额外配置仅 localhost/127.0.0.1 的明文例外；其余域名仍要求加密。这些是本地验证配置，不是商店发布配置。

关闭 8081 宿主开发服务后，Release APK 安装运行，版本清单原型三项验收通过：回滚到 A V1/B V1、再升级到 A V2/B V1、不匹配 runtime 拒绝。使用 UIAutomator 提取原生 TextView 文本逐项断言；全程没有重新构建宿主，APK SHA256 前后一致。

[最终 Release 构建](../research/evidence/showcase-android-release-build-verified.log)、[验收脚本](../research/verify-repack-android-release.py)、[结构化结果](../research/evidence/repack-android-release-validation.json)、[V2 截图](../research/evidence/repack-android-release-v2/android-screenshot.png)、[回滚截图](../research/evidence/repack-android-release-v1/android-screenshot.png)、[兼容拒绝截图](../research/evidence/repack-android-release-incompatible/android-screenshot.png)、[本地网络配置](../research/evidence/showcase-android-research-network-security.xml)。

这证明当前 RN 0.87.1/Re.Pack 5.4.2 组合在本次双端模拟器 Release 原型中可以加载多个独立产物，并支持版本化切换；不证明完整控制面、灰度、签名资源和故障恢复已经完成。

### Android Release 服务不可达：短期缓存条件通过

关闭 8081/9001/9002 三个本地服务，确认端口不可达后重启 Release APK，仍显示 release 2、A V2/B V1。[端口与 UI 文本断言](../research/evidence/repack-android-release-offline/validation.json)、[截图](../research/evidence/repack-android-release-offline/android-screenshot.png)。这是刚加载后的缓存条件；没有关闭设备外网、等待缓存过期或清空缓存，不能作为完整离线恢复验收。

与前述 iOS 版本化原型的 manifest 失败相比，测试发生时间和 HTTP 缓存条件不同，不可据此判定某个平台绝对支持/不支持离线。生产需要独立、可控的 manifest/资源图持久化，而不能依赖默认 HTTP 缓存碰巧有效。

## Hot Updater：通过与边界

先构建内部依赖后，27 个内部项目 build 通过；417 个测试文件全部通过，4387 个测试通过、15 个跳过。第一次未先构建时出现大量模块解析失败，记录为验证步骤问题，不算功能缺陷。[构建](../research/evidence/hot-updater-build.log)、[单测](../research/evidence/hot-updater-unit-tests-after-build.log)

Hono+Drizzle+PGlite 自建示例启动真实 loopback HTTP server，并完成 61 项集成测试。[日志](../research/evidence/hot-updater-server-integration.log) 不需要托管供应商账号，证明至少存在可本地自建的服务端路线。

源码与测试覆盖渠道/版本管理、灰度 cohort、兼容选择与回滚路径；测试是否涉及原生客户端须按套件边界判断。此次没有安装 Hot Updater App 到设备，不能宣称其原生失败恢复和多模块组合已验证。

仓库实际还有 RN 0.80.1 的 Rock/Re.Pack 示例，修正前轮“只发现 0.74.1 示例”的不完整观察。但这仍不是当前 RN 0.87/Re.Pack 5.4/Federation 多模块发布契约已通过的证据。

若用于本项目，需要回答模块 ID、依赖图、每模块 native runtime 约束如何映射到该 OTA 数据模型；不可把 whole-app OTA 简单改个 appId 就当作模块治理完成。

## Electrode Native：不进入当前运行原型

`ern-container-gen/src/bundleMiniApps.ts` 先 generateComposite，再调用平台 Metro bundle，标准路径将 MiniApp 组合成统一产物。它有 Cauldron、Manifest、兼容检查及 pipeline 工具，仍有 2026 年稳定 release，不能以“老项目”直接淘汰。

但标准交付单位与本项目独立 bundle 装载/升级要求不符，因此在源码门槛阶段降级为治理参考，没有花时间构建其完整历史工具链。RN 新架构整体可用性未验证，不能以旧 README 简单认定不支持。

## 平台需要补齐的契约

模块记录至少应包含 moduleId、版本/构建号、平台、宿主能力版本范围、RN/Hermes runtime 标识、共享依赖范围、入口、资源清单/摘要、签名、source map、Git revision。

客户端安装应走“临时目录下载 → 完整校验 → 兼容检查 → 原子切换 → 启动确认 → 保留上一可用版”；发布回滚与崩溃恢复要定义 release generation，不能仅比较语义版本大小。

发布记录需要区分不可变产物与可变渠道指针，记录谁在何时将哪组模块版本发布给哪组设备。模块间依赖需要校验整组 release 组合，不能让每个模块分别取 latest。

共享运行时模块通常在下一次安全重启生效；不默认支持运行中的任意卸载和换版。独立实例路线也要定义实例销毁/重建及页面数据恢复。

## 最小项目基座的边界

第一版基座应提供以下可复用接口和工程约束，业务模块只通过宿主 SDK 使用它们。这里列的是建设要求，不表示所有开源候选已经提供或本次全部验收。

| 层次 | 第一版必要能力 | 交付边界 |
| --- | --- | --- |
| iOS/Android 宿主 | 应用启动、生命周期、模块入口、原生页面/RN 页面切换、深链、权限、安全区/键盘、原生能力桥接 | 两端原生源码和固定构建版本纳入仓库 |
| RN 基础框架 | TypeScript、路由、网络/超时/错误模型、存储、国际化、主题、日志与错误边界、统一宿主 SDK | 与业务组件分离；公共依赖由宿主管理 |
| 模块运行 | 多模块注册、版本选择、兼容拒绝、按需加载、离线资源图、加载失败兜底 | 第一版以冷启动换版为主；不承诺运行中任意热替换 |
| 模块治理 | moduleId、双平台产物、依赖关系、环境/渠道、发布组合、审核/审计、回滚 generation | 服务、数据库、对象存储均可自部署 |
| 可观测与交付 | release/module/host 版本关联日志、source map、崩溃定位、双端构建、模块上传/晋级/回滚 | 自建 runner；原生与 JS 发布分别管理 |

登录、支付、视频、推送等业务或服务集成应保留宿主扩展接口；是否预装具体依赖由后续产品范围决定，避免最小基座提前承载整套业务。

技术选型应分别决定三件事：原生宿主及 RN 版本、客户端多 bundle 运行时、模块管理/CI 系统。当前优先路线是原生 RN 宿主结合 Re.Pack；可以按需要引入 Expo Modules 提供某些原生能力，但 Expo/EAS 是否承担本项目控制面需要另有匹配证据，不能由其跨端能力推导出独立多 bundle 治理。

## CI/CD 应按两条流水线建设

| 流水线 | 步骤 | 验证边界 |
| --- | --- | --- |
| 原生宿主 | 固定工具链 → 静态检查 → Android/iOS 构建 → 原生能力契约 → 模块组合验收 → 安装包分发 | 原生依赖变化必须新宿主版本 |
| 业务模块 | 变更范围 → 契约/依赖检查 → 双平台 bundle → 签名与摘要 → 上传不可变产物 → 测试环境装载 → 渠道晋级/灰度 → 回滚 | 模块升级不得隐含引入宿主没有的原生能力 |

可用 GitLab CI/Jenkins 或自建 Actions runner 编排，存储与 CDN 按现有基础设施选择。工具本身不是模块发布管理后台。本次在本地执行了部分流水线阶段，没有创建外部 CI 项目，也没有验证远程 runner 凭据、权限和并发发布。

## 选型门槛与剩余项

| 门槛 | 当前状态 |
| --- | --- |
| 自建模块管理与上传/发布/回滚 API | Nebula 后端通过；终端更新链路有缺口 |
| 两个独立模块双平台 JS 产物 | Nebula/Re.Pack 均通过 |
| iOS 原生宿主运行两个模块 | Nebula Debug 通过；Re.Pack Release 通过 |
| Android 原生宿主运行两个模块 | Re.Pack Debug/Release 通过；Nebula 未完成 |
| A 升级、B 与宿主不变 | Re.Pack Android/iOS Release 版本清单原型通过；非完整生产控制面 |
| 原生 runtime 不匹配拒绝 | 自定义双端 Release 原型显式标识门禁通过；完整兼容契约未完成 |
| 模块安装断网/中断保留旧版 | Nebula 原始 Android 方法探针失败 |
| Release 服务不可达后冷启动 | Android 短期缓存条件通过；iOS 版本化原型 manifest 离线加载失败；跨缓存周期恢复未完成 |
| 终端灰度/回滚/崩溃恢复 | Hot Updater 有测试；本项目组合未完成 |
| 完整自建业务发布 CI | 需要补齐；本地阶段不等于生产 CI |

## 选型决定

**就模块打包/运行这一能力域，Re.Pack 保留为优先候选；完整客户端基座还需与应用框架、原生能力 SDK、运行保障和工程体系一起选型。**本次双端 Release 原型通过了独立模块加载、A 升级而 B 不变、回滚和自定义显式 runtime 拒绝；因此该路线已经有实际组合运行证据。

Nebula 降为架构/管理面参考，修复已复现的安装事务、解包边界、更新 URL 与回滚契约之前，不作为生产基座。Hot Updater 保留为自部署 OTA 服务/发布治理的对照，不将其视作已经适配本项目的现成多模块后台。Electrode Native 保留其治理模型参考，标准 composite 交付与本项目独立 bundle 目标不同。

这次调查可以支持技术路线选择，但尚不足以批准生产上线。下一阶段基座验收应优先补齐离线 manifest/资源图、模块加载错误兜底、签名与原子安装、完整兼容契约，再贯通自建管理台及双流水线。正式业务基座需裁剪 Showcase 业务依赖，并对裁剪后的双端版本重新验证。
