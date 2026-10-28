# 文档索引

更新：2026-10-27。先从[快速开始](foundation-v2/quick-start.md)接入，从[整改状态](foundation-v2/remediation-status.md)确认缺口，从[测试报告](foundation-v2/testing-report.md)核对验证范围。

“当前有效”表示当前使用、契约或维护入口；其中日期化验收和 ADR 只在各自版本、平台与状态范围内有效，不表示历史证据已在当前源码重新运行。精确版本以[BOM](foundation-v2/BOM.md)及其来源清单为准。原生专项负责人和执行频率、旧手工 CLI 兼容窗口仍待决策；远端 CI 与长期包源维持暂不部署。

## 当前有效

### 接入使用

| 文档 | 用途 |
| --- | --- |
| [Foundation v2 接入入口](foundation-v2/README.md) | 汇总当前交付能力、接入入口与已声明的边界。 |
| [基座：从 checkout 到独立 App](foundation-v2/quick-start.md) | 从 checkout 和精确版本依赖建立独立薄壳 App。 |
| [Core 接入与实例边界](foundation-v2/core-integration.md) | 说明 Core 实例、作用域与多 bundle 共享接入。 |
| [Connectivity 独立原生接入](foundation-v2/connectivity-integration.md) | 说明 Connectivity 三端库安装、权限和网络状态边界。 |
| [AppInfo／Environment 接入](foundation-v2/app-info-integration.md) | 接入 AppInfo／Environment，并区分安装身份和平台信息。 |
| [AppStore 原生能力接入](foundation-v2/app-store-integration.md) | 配置可信分发目标及原生商店打开能力。 |
| [Boot JavaScript SDK 接入](foundation-v2/boot-sdk-integration.md) | 接入 Boot JS 协调器，明确票据、能力和恢复责任。 |
| [NativeBoot 独立原生库接入](foundation-v2/native-boot-integration.md) | 完成 NativeBoot 三端可信初始化及宿主接线。 |
| [Config／Upgrade 公开 SDK 接入](foundation-v2/config-upgrade-integration.md) | 接入 Config／Upgrade SDK、原生准入和旧工程迁移。 |
| [Federation 构建工具与独立薄壳](foundation-v2/federation-build-integration.md) | 使用公开 Federation 构建工具生成和构建独立薄壳。 |
| [iOS 场景宿主接入与迁移](foundation-v2/ios-scene-migration.md) | 为新旧 iOS 应用接入场景宿主，保留 owner 与启动边界。 |
| [Lifecycle 接入](foundation-v2/lifecycle-integration.md) | 接入 Lifecycle SDK 和三端原生事件，区分平台语义。 |
| [模块与发布运行时接入](foundation-v2/module-release-runtime.md) | 组合模块与发布运行时完成安装、激活、健康确认和回退。 |
| [Files 库与文件／网络 SDK 接入](foundation-v2/native-files-integration.md) | 接入 Files 原生库与文件／网络 SDK，保留平台路径和权限差异。 |
| [原生 HTTP 库接入](foundation-v2/native-http-integration.md) | 配置原生 HTTP、移动端桥接及 Harmony HAR 依赖。 |
| [图片与原生持久化库接入](foundation-v2/native-image-integration.md) | 安装图片与持久化能力，核对身份、平台支持及接线。 |
| [NativeSession 接入](foundation-v2/native-session-integration.md) | 配置 NativeSession 初始化、持久化、围栏和恢复。 |
| [Permissions 公开包接入指南](foundation-v2/permissions-integration.md) | 接入权限查询与申请，并按各端实际支持能力处理结果。 |
| [Security 接入与既有数据兼容](foundation-v2/security-integration.md) | 安装匹配的 Security SDK／原生包并核对旧数据兼容与升级限制。 |
| [Session 与 ScopedStorage 公开 SDK](foundation-v2/session-integration.md) | 接入 Session／ScopedStorage 公开入口及身份清理闭包。 |
| [升级、回退与故障定位](foundation-v2/upgrade-and-troubleshooting.md) | 按版本图完成升级、回退和故障定位，区分 JS 与原生变更。 |

### 架构与契约

| 文档 | 用途 |
| --- | --- |
| [Foundation v2 目标架构](foundation-v2/architecture.md) | 定义业务宿主、公开 SDK、平台实现和共享逻辑的目标边界。 |
| [公开契约与升级规则](foundation-v2/public-contracts.md) | 说明公开入口、兼容保证、版本登记与升级规则。 |
| [版本 BOM](foundation-v2/BOM.md) | 读取和维护精确 npm／Gradle／Pod／OHPM 配对清单。 |
| [Federation 的 Core 共享合同](foundation-v2/federation-core.md) | 约束 Federation 场景下 Core 的共享、拒绝和恢复行为。 |
| [模块协议一致性与共享向量](foundation-v2/module-protocol-parity.md) | 说明三端模块协议、共享向量及已证实的一致性差异。 |
| [iOS RN 导出声明合同](foundation-v2/native-bridge-contract.md) | 定义 iOS RN 导出声明合同及桥接方法边界。 |
| [构建输入、产物身份与兼容判断](foundation-v2/runtime-identity.md) | 解释 runtimeId、buildId、artifactId 等字段的保证和局限。 |
| [ADR 0001：版本化包与渐进消费者迁移](foundation-v2/adr/0001-versioned-package-delivery.md) | 记录版本化包交付与渐进消费者迁移的决定。 |
| [ADR 0002：按收益抽取共享纯逻辑](foundation-v2/adr/0002-shared-cpp-core.md) | 规定共享纯逻辑先验证收益，不统一平台敏感操作。 |
| [ADR 0003：统一模块协议，允许平台产物不同](foundation-v2/adr/0003-unified-module-format.md) | 统一模块协议语义，同时允许平台产物和构建器不同。 |
| [ADR 0004：按具体场景分级可靠性](foundation-v2/adr/0004-capability-tiers.md) | 按具体故障后果评估可靠性等级，简化需另有证据。 |
| [ADR 0005：支持矩阵与补丁退出条件](foundation-v2/adr/0005-rn-version-policy.md) | 按实测组合声明支持，并为补丁设置退出条件。 |
| [ADR 0006：共享构建缓存与有界证据保留](foundation-v2/adr/0006-build-cache-and-evidence.md) | 记录共享构建缓存和有界证据留存原则，未宣称远端 CI 已部署。 |
| [ADR 0007：以兼容的安全传输入口修复完整文本](foundation-v2/adr/0007-security-text-transport.md) | 记录 Security 完整文本传输修复及旧数据、降级边界。 |
| [ADR 0008：Federation 构建要求由消费者上下文解析](foundation-v2/adr/0008-federation-context-build-peers.md) | 解释 Federation 构建依赖由消费者上下文解析和校验的决定。 |

### 测试与验收

| 文档 | 用途 |
| --- | --- |
| [当前候选测试报告](foundation-v2/testing-report.md) | 提供当前复现入口，并分别标明冻结版本、工具链和实际执行范围。 |
| [发布前验收续项](foundation-v2/release-acceptance-20261026.md) | 保存当前报告引用的双端认证冷启动续验证据，结论仅覆盖该日期和版本。 |
| [产品、调试与验收的发布边界审计](foundation-v2/product-debug-boundary.md) | 审计产品、调试和验收资源的发布边界及剩余门禁。 |
| [实测支持组合与补丁退出机制](foundation-v2/support-and-patches.md) | 对照实测工具链组合、原生运行范围与补丁退出要求。 |

### 维护与发布

| 文档 | 用途 |
| --- | --- |
| [十项整改状态](foundation-v2/remediation-status.md) | 查询当前整改状态和仍需接入方资源或决策的缺口。 |
| [渐进整改计划](foundation-v2/migration-plan.md) | 说明渐进整改顺序、退出条件和必须保留的保证。 |
| [自研维护责任与替代评估库存](foundation-v2/maintenance-inventory.md) | 列出自研组件维护责任及替代评估输入，不代表已批准替换。 |
| [原生宿主边界与退出清单](foundation-v2/native-host-retirement.md) | 区分宿主职责与能力库职责，并列出兼容入口退出条件。 |
| [正式构建与内部调试隔离](foundation-v2/production-builds.md) | 选择正式构建入口，核对内部调试隔离和发布配置。 |
| [自部署 npm 发布源](foundation-v2/package-registry.md) | 说明自部署包源配置及本机验收，长期部署仍暂缓。 |
| [可靠性机制与故障风险矩阵](foundation-v2/reliability-risk-matrix.md) | 按需求、故障后果和旧数据保证逐项评估可靠性机制。 |
| [验证工具清单与收敛方案](foundation-v2/verification-tooling-inventory.md) | 记录验证工具收敛方案、原型结果及尚待用户决定的事项。 |
| [验证工具逐文件附录](foundation-v2/verification-tooling-inventory-appendix.md) | 逐文件查询验证工具的调用依据、调度、分类和迁移记录。 |

公开声明及原生 API 快照位于 [api/](foundation-v2/api/)，由公开契约检查使用；它们是机器可核对的契约基线，不是接入步骤。

## 历史记录

- [tasks/](tasks/README.md)：逐任务派发、阶段验收和旧待办；文件中的“当前”“完成”只指当时截点，不作为当前项目状态。
- [history/](history/)：根 README、整理回执等已封存记录，保留原日期和范围。
- [foundation-v2/history/](foundation-v2/history/)：旧整改提议、批次和 ADR 版本，用于追溯，不替代上方当前入口。
- [consumer-acceptance.md](foundation-v2/consumer-acceptance.md)：第一轮消费者方案及分批证据；正文已注明历史范围，当前能力以接入指南和测试报告为准。
- [implementation-delivery.md](foundation-v2/implementation-delivery.md)：最初 implementation 交付截点，当时暂缓测试；后续测试不可倒写到该归档。
- [verification-tooling-test-status.tsv](foundation-v2/verification-tooling-test-status.tsv)：首次逐文件测试的冻结基线，保留旧路径和当时调度结果；当前调度应核对工具清单与实际 runner。

本批只新增导航，不移动或删除这些文件；被当前文档引用的历史材料仍是对应结论的依据，不因归为历史而失效。

### docs 根目录逐文件判断

以下依据逐篇内容及 `git grep` 引用核对；旧文档之间互相引用不使它们自动成为当前状态来源。

| 文件 | 判断 | 依据 |
| --- | --- | --- |
| [README.md](README.md) | 当前有效 | 本页是当前导航入口，集中区分使用指南与历史记录。 |
| [app-foundation-integration.md](app-foundation-integration.md) | 历史记录 | 正文停在2026-10-20/21实施截点，旧宿主方案与看板相互引用；当前版本交付边界由 foundation-v2/architecture.md、public-contracts.md 和接入指南承接。 |
| [app-foundation-selection.md](app-foundation-selection.md) | 历史记录 | 文首已声明早期初评及范围修订，原 Expo 首选已被后续调研取代；未发现当前入口或工具直接引用。 |
| [github-platform-research.md](github-platform-research.md) | 历史记录 | 文首标为早期 GitHub 调研，后续结论转到综合验证与完整选型；目前只有旧初评引用。 |
| [comprehensive-validation.md](comprehensive-validation.md) | 历史记录 | 记录2026-10-12—13模块运行和发布专题；现被旧选型文档引用，不是当前完整平台验收。 |
| [full-platform-selection.md](full-platform-selection.md) | 历史记录 | 文首明确保留调研阶段候选比较；当前架构与支持范围由 foundation-v2 文档承接。 |
| [foundation-capability-review.md](foundation-capability-review.md) | 历史记录 | 2026-10-13审查意见已纳入旧整合方案，文首明确保留历史问题；未发现当前入口或工具直接引用。 |
| [development-progress.md](development-progress.md) | 历史记录 | 最新正文为2026-10-21 CI r46截点；根 README 和 foundation-v2/README 已将其标为原开发记录，当前状态看 remediation-status.md。 |
| [foundation-development-backlog.md](foundation-development-backlog.md) | 历史记录 | 保留2026-10-21及以前的 C/H 任务截点，仅旧方案、实施记录和看板引用；当前缺口与顺序看 remediation-status.md、migration-plan.md。 |
| [implementation-status.md](implementation-status.md) | 历史记录 | 记录旧宿主实施和CI r46截点，仅旧整合方案与审查文档引用；当前交付与测试看 foundation-v2 的入口和测试报告。 |
| [p0-version-baseline.json](p0-version-baseline.json) | 历史记录 | P0 JSON仅由旧 implementation-status.md 引用，未发现工具读取；当前版本依据是 foundation.bom.json、catalog 和实际锁文件。 |
