# Foundation 接入入口

更新：2026-11-03。通用 Android／iOS RN 与 HarmonyOS 基座；业务 App 通过版本依赖使用能力库，宿主只负责初始化、配置和业务接线。当前 R27 候选 43 包／931 成员已冻结，仓库外消费及实际生成器验证通过；默认全库回归及 Android 六阶段运行验收已通过，最终 SDK 已封存。准确状态见[整改看板](remediation-status.md)，实际资格见[测试报告](testing-report.md)。

## 开始接入

1. 按[快速开始](quick-start.md)安装 SDK、生成仓库外薄壳并构建；不要复制能力实现。
2. 使用所选SDK归档内的[BOM](BOM.md)和锁文件，按生成器 profile选择依赖。当前源码生成器为 `.37`；完整参数见[生成器README](../../tools/native-consumer/README.md)。不同归档的坐标不能混配。
3. 配置真实业务端点、认证、签名和平台标识；需要调试／远程模块时再显式提供可信原生策略。[模块运行时](module-release-runtime.md)说明构建、签发、安装、健康和回退。
4. 升级和故障处理见[升级排障](upgrade-and-troubleshooting.md)及[正式构建](production-builds.md)。

当前[可下载 R27 功能候选](../../releases/foundation-sdk-20261102-candidate-r27/release.json)含 43 包／931 成员；旧 R21 等归档保持各自原资格，不混用 BOM。长期私有包源／远端runner按约定暂不部署。历史RC3计数与已清理产物不作为当前通过依据。

## 能力指南

| 需要的能力 | 接入说明 |
| --- | --- |
| Boot／Session与恢复 | [NativeBoot](native-boot-integration.md)、[Boot SDK](boot-sdk-integration.md)、[Session SDK](session-integration.md)、[NativeSession](native-session-integration.md) |
| 网络、文件、图片 | [HTTP](native-http-integration.md)、[Files／Network](native-files-integration.md)、[Image／Storage](native-image-integration.md) |
| 环境、生命周期和安全 | [AppInfo／Environment](app-info-integration.md)、[Lifecycle](lifecycle-integration.md)、[Security](security-integration.md)、[Permissions](permissions-integration.md) |
| 模块与发布 | [Federation构建](federation-build-integration.md)、[Core共享](federation-core.md)、[模块协议](module-protocol-parity.md)、[运行时身份](runtime-identity.md) |
| 配置和升级 | [Config／Upgrade](config-upgrade-integration.md)、[AppStore](app-store-integration.md) |
| 原生诊断与符号定位 | [Native Observability](../../packages/foundation-native-observability/README.md)、[JS Observability](../../packages/foundation-observability/README.md)、[自部署接收服务](../../services/telemetry-api/README.md) |
| 独立消费者与分发 | [Connectivity](connectivity-integration.md)、[消费者验收合同](consumer-acceptance.md)、[自部署包源](package-registry.md) |

## 契约与维护

[公开契约](public-contracts.md)、[RN桥声明](native-bridge-contract.md)、[支持组合和补丁](support-and-patches.md)、[宿主退出条件](native-host-retirement.md)、[可靠性矩阵](reliability-risk-matrix.md)及[维护库存](maintenance-inventory.md)记录升级边界。平台产物、HAR坐标和可用能力可以不同，不能从统一接口推断三端完全等价。

[ADR](adr/)记录决策；[历史记录](../history/)及Git保留原截点，旧提案／阶段复选框不自动成为今天的缺失功能或重写指令。
