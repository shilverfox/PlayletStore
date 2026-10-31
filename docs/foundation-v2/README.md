# Foundation v2 接入入口

状态：2026-10-29（原生库维护）。当前能力与未完成开发见[整改看板](remediation-status.md)，执行范围见[测试报告](testing-report.md)。定位：通用 Android / iOS / HarmonyOS 基座，短剧是首个接入场景。

## 当前交付

当前登记 42 个公开版本包：12 个 native-only 能力包（含 NativeSession，以及已由 Android/iOS 主 App 显式引用、仅支持 Android/iOS 的 P1 DeepLink/Inbox 候选包），Connectivity 三端库，RN 基础 SDK，ModuleContracts／ModuleRuntime／ReleaseRuntime，Federation 构建工具，以及两个用途不同的 CLI。新增 Debug／NativeDebug JS adapter、ModulePolicy、Observability、Routing、UI 通用组件均通过公开包入口交付；仓内诊断页面与展示资源不进入 UI 产品包。

当前源码候选采用 CLI `.10`（仅文档路径修订）、NativeBoot／BootJS／NativeHTTP／NativeNetworkJS `.1`、NativeImage `.2`、ImageJS `.1`、SessionJS `.2`、NativeSession `.1`；Security SDK／原生库为 `.3`，其余精确坐标以 `foundation.packages.json` 为准。生成器支持 `--base foundation` 的原生会话基座；完整说明见[生成器 README](../../tools/native-consumer/README.md)。

冻结 RC3 在开启原生 opt-in、具备相应原生工具链及 HTTP HAR 时完成 1209 项回归；默认回归与原生 opt-in 的执行前提见[复现入口](testing-report.md#复现入口)。41 个最终候选归档的 644 个成员与当前公开发布文件一致；原生端口与系统运行分开验收。历史封存验收保留原范围，长期包源及远端 runner 暂不部署。

- [本轮实现交付清单](implementation-delivery.md)
- [测试结果与复现](testing-report.md)：当前包版本、回归范围、原生端口与系统运行证据、已修复问题及剩余边界。
- [发布前续验](release-acceptance-20261026.md)：移动双端已登录状态跨进程恢复、实际发布条件与接入文档修正。
- [测试后 SDK 归档](../../releases/foundation-sdk-20261025-tested-r3/foundation-sdk-20261025-tested-r3.tgz)：CLI `.9`／NativeSession `.1`／SessionJS `.2`，共 41 个包。
- [快速开始](quick-start.md)：干净 checkout、构建、打包、仓库外消费者与升级机制。
- [模块和发布运行时](module-release-runtime.md)：可版本化安装的下载、事务安装、组合发布与健康回执能力。
- [iOS 场景宿主迁移](ios-scene-migration.md)：新模板与既有工程迁移、Boot／Recovery 和链接门禁。
- [NativeBoot 原生库接入](native-boot-integration.md)：可信宿主配置、完整方法、三端归档与旧数据升级边界。
- [Boot JavaScript SDK 接入](boot-sdk-integration.md)：八个协调方法、共享发布契约与最小安装闭包。
- [iOS RN 桥声明合同](native-bridge-contract.md)：方法、模块名称与视图属性的独立基线和 CI 检查范围。
- [公开契约与兼容规则](public-contracts.md)：允许的入口、预发布版本、API 基线、存储与行为保留。
- [BOM 与支持组合](BOM.md)：当前精确包坐标、原生依赖关系和工具链边界。
- [十项整改看板](remediation-status.md)：当前实现、功能真缺口与待验事项。
- [第一轮完整消费者验收](consumer-acceptance.md)：一个原生能力、两个独立薄壳、三端运行及修复版本升级；当前 JS 消费者只是子项。
- [Connectivity 接入与验收](connectivity-integration.md)：包依赖、三端薄壳、已验证组合及当前限制。
- [Core 接入与实例边界](core-integration.md)：公开消费入口、取消与资源生命周期、实际类身份及多 bundle 共享边界。
- [Federation Core 共享合同](federation-core.md)：宿主唯一 provider、remote 禁止本地 fallback、精确版本准入、构建身份与实际运行边界。
- [Federation 构建工具与独立薄壳](federation-build-integration.md)：版本依赖、显式构建组合、正常 npm 安装与仓库外宿主／模块构建。
- [Image／Storage 原生接入](native-image-integration.md)：独立库边界、可信配置、安装材料和三端协议差异。
- [Files 与文件／网络 SDK 接入](native-files-integration.md)：原生文件／锁、平台检查器差异、公开 fenced 接入与版本图升级。
- [Lifecycle 接入](lifecycle-integration.md)：三端生命周期、公开 RN 协调器、资源释放与原生准入边界。
- [Security 接入](security-integration.md)：完整原生库、公开 RN SDK、既有密钥／记录 ABI 与平台差异。
- [Permissions 接入](permissions-integration.md)：公开 SDK 与三端独立原生库、camera／qr-scan、可信配置、物理 broker 与各端 Production 差异。
- [AppStore 原生接入](app-store-integration.md)：原生可信 catalog、平台渠道差异、三端实体消费构建及默认拒绝运行范围。
- [Config／Upgrade 公开 SDK](config-upgrade-integration.md)：八个公开入口、可信存储／签名注入、实体消费与宿主图迁移验收。
- [Session／ScopedStorage 公开 SDK](session-integration.md)：完整协调器与清理入口、公开依赖闭包、旧记录保留和原生权威边界。
- [NativeSession 原生库接入](native-session-integration.md)：三端 owner、可信初始化、持久化／围栏与恢复边界。
- [AppInfo／Environment 接入](app-info-integration.md)：应用信息、安装身份、平台持久化边界与真实 FIFO 修复。
- [HTTP 原生接入](native-http-integration.md)：完整传输库、Session provider 事务约定、共享 JNI、vendor 与三端协议差异。
- [自部署包源与升级验证](package-registry.md)：Verdaccio、权限、版本发布与完整 App 依赖安装；原生生成器已作为独立版本包交付。
- [构建输入与兼容身份](runtime-identity.md)：runtimeId／buildId／artifactId、鸿蒙 legacy 边界与生成输入漂移排障。
- [模块协议与共享向量](module-protocol-parity.md)：实际共用层、版本范围修复及原生一致性缺口。
- [可靠性风险矩阵](reliability-risk-matrix.md)：按数据和故障场景评估机制，保留必要恢复保证。
- [维护责任库存](maintenance-inventory.md)／[支持组合与补丁](support-and-patches.md)：维护收益、实际验证组合及补丁退出条件。
- [升级与排障](upgrade-and-troubleshooting.md)：版本依赖、三端重建、回退边界和真实故障定位。
- [正式构建接入](production-builds.md)：三端 Production 配置、独立 JS 入口、身份清理与升级准入、构建及证据。
- [产品与调试发布边界](product-debug-boundary.md)：实际配置发现、现有保护及正式产物检查缺口。
- [目标架构](architecture.md)／[迁移计划](migration-plan.md)：渐进迁移与退出标准。
- [ADR](adr/)：当前决策。原 2026-10-22 提案已原样归档在 [history](history/20261022/README.md)，不再作为删除实现或强制换栈的执行依据。

## 历史记录

- [整改批次归档](../history/foundation-v2-remediation-20261026.md)。
- [Federation 薄壳原生验收归档](../history/foundation-federation-native-consumers-20261026.md)。
- [原开发记录](../development-progress.md)：相应源码截点的历史证据。
