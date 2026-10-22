# 完整 App 项目基座：能力选型与验证
> 后续路线已确定为 TCM 原生工程 + Re.Pack + 自部署发布体系，详见 [基座整合方案](app-foundation-integration.md)。本文保留调研阶段的候选比较和验证边界。

日期：2026-10-13。需求依据：提供可直接开发业务的 Android/iOS + React Native 最小项目基座；多 bundle、模块管理、发布和 CI 是基座能力的一部分；发布及模块管理系统必须可自部署。

## 选型范围修正

此前的 Re.Pack 结论只适用于模块打包/运行层，不是完整基础平台选型。已有双端 Release 原型证据继续有效，详见 [模块运行与发布专题验证](comprehensive-validation.md)。完整体系的推荐以本文为准。

“最小化”指业务依赖和示例尽量少，基础能力要完整、连通、可验证。交付物应是一套统一工程、宿主 SDK、模块模板、发布管理和流水线；不能只交一个 Hello World，也不能只列若干库名。

没有证据要求所有能力来自同一仓库；但多个开源组件拼接后，只有整体验证通过才能称为可用基座。组件分别成熟不等于组合自动成熟。

## 完整能力与验收标准

| 能力域 | 必须具备的第一版能力 | 最小验收 |
| --- | --- | --- |
| 双端宿主 | 原生源码/可重建工程、启动、生命周期、前后台、RN 原生互通 | 同一工程生成 Android/iOS Release，启动不依赖开发服务 |
| 页面与路由 | 页面栈、返回、深链、安全区、键盘、原生/RN 页面接入规则 | 深链冷/热启动、Android 返回、跨页面状态恢复 |
| 数据访问 | 请求入口、超时/取消、错误模型、认证扩展、网络状态、配置 | 请求成功、超时、取消、断网、恢复；不把业务登录强制放入基座 |
| 持久化 | 普通 KV、敏感信息存储、版本迁移和清理边界 | 重启后保留；敏感存储走 Keychain/Keystore 等对应实现 |
| UI 与海外基础 | 主题、字体、国际化/RTL、日期时区、屏幕适配 | 主题切换、语言切换、RTL 页面、长文本、大字号 |
| 原生能力 SDK | 应用/设备信息、权限状态与申请、自定义 Kotlin/Swift 模块、事件/错误 | 双端异步调用、事件回传、拒绝权限及恢复 |
| 模块体系 | moduleId、入口/路由、宿主 SDK、依赖约束、按需/多 bundle 加载 | 两模块并存、原生能力通过 SDK 调用、错误有兜底 |
| 安装和升级 | 不可变资源、摘要/签名、兼容、原子安装、离线、回滚 | 下载中断保留旧版，不匹配拒绝，旧版可恢复 |
| 自部署管理 | 模块/产物、环境/渠道、发布组合、权限、审计、灰度和回滚 | 从自建服务完成上传、发布、选择、回滚，不依赖托管管理面 |
| 工程与 CI | 创建/改名、依赖检查、测试、双端构建、模块发布、source map | 新建第二个 App；自建 runner 执行原生和模块两条流水线 |
| 可观测 | JS/native 错误、日志、启动/模块加载指标、版本关联 | 错误可定位到 host/module/release/source map |

相机、媒体、定位、推送等需要有成熟接入方式，可按产品需要选择安装；不要求最小安装包预装所有硬件模块。支付、登录业务、视频业务及业务后端不属于基座默认实现。

## 本轮新增 GitHub 源码核验

本轮先核验 7 个仓库的元数据、完整目录树和固定 revision，再读取 158 个源码/配置文件；另外查看 rnx-kit 与 Wix Navigation 官方仓库作为局部能力补充。不是只依据搜索摘要。

| 仓库 | 固定 revision | 实际角色 |
| --- | --- | --- |
| [Expo](https://github.com/expo/expo) | `3450e10adbf593a759a70f99d655edc017ed49e8` | 原生能力库、Modules API、开发/配置/构建工具 |
| [Ignite](https://github.com/infinitered/ignite) | `e829d2f922c5568a59a77bfb6232aeb500be3f13` | 带应用结构、组件和生成器的 RN/Expo 基础工程 |
| [Obytes](https://github.com/obytes/react-native-template-obytes) | `fd9b358ed11913d2a49fd9ffa6582fe03ba130e7` | RN/Expo 应用模板、环境与测试/CI 配置 |
| [TheCodingMachine](https://github.com/thecodingmachine/react-native-boilerplate) | `1a8b1d5b3cc1140e6fbcb5d3ded06324e6703387` | 带 Android/iOS 原生工程的应用模板 |
| [Rock](https://github.com/callstackincubator/rock) | `ae00c3e88113b556c8f5c884caa5cdbac0190476` | CLI、双端构建、缓存与插件工具链 |
| [OpenMini](https://github.com/BoumouzounaBrahimVall/openmini) | `1989dce1d6e14c0ab7406df509506076cb311a71` | WebView Web MiniApp 运行/分发 SDK |
| [RN Sandbox](https://github.com/callstackincubator/react-native-sandbox) | `738b7ae68b7b79178285fe68048e93b3470a1a21` | 多 RN 实例、消息通信与原生模块访问边界 |

元数据、源码和结果保存在 [platform-audit](../research/platform-audit/source-index.json)。固定 revision 是当次默认分支，不自动等于稳定发行版。

## 候选的完整能力覆盖

下表的“已有”主要指源码或配置核验，不能视作本轮已经在双端运行全部功能。

| 候选 | 原生/设备能力 | RN 应用开发框架 | 多 bundle | 自建模块发布管理 | 工程交付 | 定位 |
| --- | --- | --- | --- | --- | --- | --- |
| Expo + Ignite | Expo 原生模块，按需接入 | 导航、网络、KV、主题、i18n、错误边界、生成器 | 默认模板未实现独立模块治理 | 需另接控制面 | 开发工具/检查/测试已有；发布 CI 需适配 | 完整应用工程主候选 |
| TCM 原生模板 | 双端原生工程；硬件能力另接 | 导航、Query、网络、KV、主题、i18n、错误组件 | 模板未提供 | 需另接控制面 | JS 检查已有；双端发布 CI 需补 | 原生工程主候选 |
| Obytes | Expo 原生模块，按需接入 | Router、Query、状态、表单、主题、i18n、环境 | 模板未提供 | 需另接控制面 | 多条 CI；部分依赖 EAS/Cloud，存在脚本契约问题 | 次级候选 |
| Rock | 原生平台/构建插件 | 默认模板只有基础 RN 工程 | 有 Re.Pack 插件，模块治理另做 | 无完整模块控制面 | 原生构建、缓存、S3/provider、brownfield | 工程工具候选 |
| Re.Pack | 宿主负责 | 不提供完整网络/存储/UI 框架 | 已有且双端 Release 原型通过 | 无完整控制面 | JS 构建工具，不是整套 CI | 模块运行工具候选 |
| Nebula | 原生宿主与 MiniApp API | MiniApp 路由等已有，需检查全部基础 SDK | 独立实例路线 | 参考实现可运行，但有已复现缺口 | CLI 有；业务发布 CI 不完整 | 整体结构参考 |
| Hot Updater | OTA 原生客户端 | 不提供应用开发框架 | 本项目多模块组合未证明 | 自建应用级 OTA 服务测试通过 | OTA CLI/插件 | 发布治理候选 |

因此，Expo 不能因为默认单 bundle 就从“基础能力”候选淘汰；Re.Pack 也不能因为多 bundle 优秀就成为完整基座的唯一推荐。

## 核验发现

### Expo：完整原生能力的主要候选

核验 SecureStore、FileSystem、Linking、Localization、Network、Application、Device、Notifications、Camera、SQLite 十类包，都存在 Android 主源码和 iOS 原生源码。不是 JS 薄封装或仅原生示例；但各 API 平台差异仍应按所选稳定 SDK 文档逐项验收。[检查结果](../research/platform-audit/contract-checks.json)

Modules API 提供 Kotlin/Swift 模块开发方式。既可采用 Expo 生成原生工程，也可维护现有原生工程并集成 Expo 工具。[Modules API](https://docs.expo.dev/modules/overview/)、[原生工程集成](https://docs.expo.dev/brownfield/overview/)

SDK 包存在不意味着项目默认安装所有能力，也不意味着用户权限、数据模型和模块访问策略已经统一封装。

**自部署边界需要区分。**Expo 原生工程可以用本地 Gradle/Xcode 构建；`eas build --local` 的官方流程仍要求 Expo 身份及项目存在校验，不能仅凭 --local 宣称完全脱离 EAS。`expo-updates` 支持自定义更新协议服务器，但官方 custom server 是简化示例，不是完整开源 EAS 管理平台。[本地构建说明](https://docs.expo.dev/build-reference/local-builds/)、[自定义更新服务](https://docs.expo.dev/versions/latest/sdk/updates/)、[服务器示例](https://github.com/expo/custom-expo-updates-server)

### Ignite：应用框架覆盖比较完整

实际模板为 Expo 55.0.5、RN 0.83.2、React 19.2.0、React Navigation 7、MMKV 3；README 版本表与实际 package.json 有差异，选型依据依赖文件。[模板依赖](../research/platform-audit/source/infinitered/ignite/boilerplate/package.json)

源码已有导航/导航持久化工具、API 类及 10 秒超时/错误归类、主题、语言/RTL 相关工具、KV 封装、错误边界、调试和 Maestro 示例。可以减少从空工程逐个接库的工作。

缺口：默认 MMKV 初始化没有配置密钥，AuthContext 示例也使用 MMKV，不应视为已经完成敏感信息存储；ErrorBoundary 的崩溃上报位置是注释接入口，不是已经接好的日志/崩溃平台。CircleCI 主要验证 CLI/JS 工程，不是我们的双端业务发布流水线。

模板里大量业务 Demo 有可移除标记，裁剪时应保留基础能力及对应验收，不能只留下首页。

### TheCodingMachine：直接原生工程的主候选

模板包含真实 Android/iOS 工程，实际 RN 0.84.0、React 19.2.3。已有 React Navigation、TanStack Query、ky、MMKV、主题、国际化、SafeScreen、错误组件及 Reactotron 配置。[依赖](../research/platform-audit/source/thecodingmachine/react-native-boilerplate/template/package.json)

它适合直接掌握宿主原生源码的路线，但不自带完整设备能力 SDK、模块发布管理、原生构建发布 CI。仓库 CI 主要是 ESLint/Prettier/TS/Jest；不应由此推断双端发布已通过。

本轮已克隆固定 revision，使用 Yarn 1.22.22 冻结锁文件安装通过；TypeScript 检查和应用源码 ESLint 检查通过。原 Jest 三个套件在 Worklets 初始化阶段失败，补充 Worklets 与 MMKV 的上游 mock 接入后，三个套件、8 项原有测试通过。只修改测试配置，没有将 mock 结果当作原生存储运行证据。

Android 原模板 Debug 和 Release 构建通过；iOS Pods 安装通过（83 个）。iOS 原始 Release 构建被 RNSVGFilters 的 12.4 deployment target 与 Xcode 27 的最低范围冲突阻断；命令行统一 IPHONEOS_DEPLOYMENT_TARGET=15.1 后 Release 构建通过。Android 使用模板自带 debug keystore 签名，仅用于本地验证。

两端 Release 已安装到模拟器并启动，截图均确认模板 Example 页面真实渲染。Android 为 API 34 arm64，iOS 为 iOS 26.5；这证明所测环境下基础工程可构建、可运行，不代表真机、权限、网络、存储、安全或发布体系全部通过。Android 首屏只显示图片和部分标题，操作区不在当前视口，屏幕适配仍待专项验收。

[Android Release 日志](../research/evidence/foundation-tcm-android-release.log)、[Android 运行截图](../research/evidence/foundation-tcm-android-release-runtime/android-screenshot.png)、[Android View 树](../research/evidence/foundation-tcm-android-release-runtime/android-uiautomator.xml)、[iOS 修正后 Release 日志](../research/evidence/foundation-tcm-ios-release-deployment-target.log)、[iOS 运行截图](../research/evidence/foundation-tcm-ios-release-runtime.png)、[结构化验证结果](../research/evidence/foundation-tcm-validation.json)。

[安装日志](../research/evidence/foundation-tcm-install.log)、[TS 检查](../research/evidence/foundation-tcm-typecheck.log)、[应用源码 Lint](../research/evidence/foundation-tcm-source-lint.log)、[原始 Jest](../research/evidence/foundation-tcm-tests.log)、[修补后的 Jest](../research/evidence/foundation-tcm-tests-native-mocks.log)、[研究测试配置](../research/evidence/foundation-tcm-jest-setup-research.js)、[Android 原始构建](../research/evidence/foundation-tcm-android-original.log)、[iOS 原始构建](../research/evidence/foundation-tcm-ios-release-build.log)。Worklets mock 接法参考 [上游测试说明](https://docs.swmansion.com/react-native-worklets/docs/guides/testing/)。

### Obytes：覆盖广，但 CI 不能照搬

实际模板 RN 0.81.5/Expo 54，含 Router、Query、Zustand、表单、MMKV、国际化、主题和环境校验。存在 EAS 发布、Gradle+本地 Maestro、Maestro Cloud 等不同 workflow。

实际发现：Android E2E workflow/composite action 传入 staging 并执行 `pnpm prebuild:staging`，当前 package.json 只有 development/preview/production 对应脚本；env.ts 也只列这三种环境。该流程按当前源码契约不能直接工作。[静态检查](../research/platform-audit/contract-checks.json)、[动作源码](../research/platform-audit/source/obytes/react-native-template-obytes/.github/actions/setup-jdk-generate-apk/action.yml)

默认生产构建 action 要求 EXPO_TOKEN；token 示例通过普通 MMKV 存储。必须分别补齐自建发布流程和敏感存储，不能把 workflow 数量当作完整度。

### Rock：补齐工程工具，而不是替代应用框架

源码有 platform-ios/android、provider-s3、plugin-repack、plugin-expo-config-plugins 和 brownfield 插件。S3 provider 实际接受 endpoint 并构造 S3Client，具备接自建 S3 兼容存储的实现路径；本轮没有运行该 provider 上传验收。[实现](../research/platform-audit/source/callstackincubator/rock/packages/provider-s3/src/lib/providerS3.ts)

Re.Pack 插件实际注册 start/bundle 命令并支持 Hermes 编译；Expo config plugin 有应用与重建原生工程路径。它们的存在不证明任意 Expo Module/Re.Pack/RN 版本组合可用。

默认 Rock 模板只有 RN/React 等基础依赖，不能代替 Ignite/TCM 的应用层基础框架。采用时需要选择一套应用模板，避免叠加多个项目生成器和互相覆盖的配置。

### 新增候选的排除/保留理由

OpenMini 的业务模块是 React Web + WebView，虽然 registry 可自建，但不是当前 RN 原生渲染业务模块的替代。

RN Sandbox 提供多实例/通信/原生模块访问边界；Re.Pack 集成仍列在 roadmap，不能假定它与已测试 Federation 原型直接组合，也不是完整平台。

[rnx-kit](https://github.com/microsoft/rnx-kit)提供依赖一致性、Metro 等工程工具，可用于多模块依赖检查；[Wix Navigation](https://github.com/wix/react-native-navigation)是原生导航局部候选。二者均不替代完整基座；本轮未做其原生集成验证。

## 维护与版本依据

GitHub release API 本次查看最新 10 条记录：Ignite 稳定 v11.5.0（2026-03-18）、Obytes v9.0.0（2026-01-27）、TCM 4.11.1（2026-03-09）；Rock 返回的最新稳定条目 v0.14.1（2026-07-10），默认分支模板已写 0.15.2。不能直接把默认分支依赖当作稳定组合。

这只是 GitHub release/源码快照，不替代 npm 分发渠道或完整维护响应分析。Stars 不作为选型得分。

## 当前完整体系候选与决策

保留两条完整基座路线进行比较，而不是将 Re.Pack 单项直接升级为平台选择：

| 路线 | 已有基础 | 要补齐的主要部分 |
| --- | --- | --- |
| Expo + Ignite 应用框架 | 原生能力生态、应用结构、路由/网络/主题/i18n、开发工具 | 独立模块运行/治理、自建发布、跨模块宿主契约、离线故障恢复、业务双端 CI |
| TCM 原生应用框架 + 按需原生能力库 | 原生工程掌控、应用框架；硬件能力采用现成模块 | 原生 SDK 接入验证、统一开发/构建工具、模块运行/治理、自建发布、离线故障恢复、业务双端 CI |

Expo Modules 可作为第二条路线的原生能力库候选，但已检查的 TCM RN 0.84 与 Ignite/Expo 55 的 RN 0.83.2 并非同一版本基线，不能未经兼容验证直接拼装。

Rock、Re.Pack、Hot Updater 应分别作为这两条路线的工程、模块、发布候选评估。它们之间的版本和数据模型必须实测，不能在图上连线就算通过。

**当前没有完整体系可以宣称全部需求已验收。**有足够证据确认成熟基础能力不需要从零手写；但独立多模块发布与完整治理的组合仍是主要集成工作。推荐应由完整基座验收决定，而不是只看多 bundle。

## 完整基座原型的交付与门槛

原型至少有一个宿主、一个基础能力测试模块和两个独立业务模块，以及自建管理服务。基础能力测试模块包含路由/深链、网络、普通/安全存储、主题/语言、权限/原生调用、错误与日志页面。

验收分为五组，不能只通过最后一组就宣布选型完成：

1. 工程可复用：改名/标识、依赖锁定、清理后重建、本地和 CI 构建。
2. 双端基础：路由/深链/返回/安全区/键盘、主题/语言/RTL、生命周期。
3. 数据与原生：网络失败、普通/安全存储、权限拒绝、Kotlin/Swift 异步和事件。
4. 运行保障：错误边界、日志/source map、离线、安装失败、启动失败恢复。
5. 模块发布：独立 bundle、兼容、依赖组合、独立升级、灰度/回滚、自建管理与双流水线。

前轮完成了第五组的部分客户端原型验证和部分后端测试。本轮补齐全体系源码核验，完成 TCM 应用框架的类型/源码检查、修补测试配置后的原有测试，以及双端 Release 构建和页面运行观察；未验证项继续显式保留。
