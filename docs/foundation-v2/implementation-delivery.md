# 本轮实现交付

2026-10-25。以下保留最初 implementation 交付的范围与清单；当时按要求暂缓测试。用户随后要求恢复测试，当前源码候选已更新为 CLI `.10`（仅文档路径修订）／NativeSession `.1`／SessionJS `.2`，实际回归、独立安装和系统运行见[当前测试报告](testing-report.md)。旧 implementation 归档仍保持原样，不能混作测试后的最新归档。长期包源／远端 CI 继续暂不部署。

- [x] 41 个公开版本包完成 ESM／声明或原生发布边界，完整归档位于 `artifacts/sdk-distribution/20261025-implementation/`。
- [x] Android／iOS 完整 NativeSession 抽入 Gradle library／Pod，主宿主改用可信初始化与受限服务；原有数据和密钥身份保留。
- [x] Harmony NativeSession、Boot 原生事务门、HTTP 双围栏、Image 身份 v2、Debug 11 个身份接口及真实五域清理装配完成。
- [x] ModuleContracts、ModuleRuntime、ReleaseRuntime 通过公开依赖提供构建契约、下载、事务安装、激活、健康确认和回退。
- [x] 其余 Debug、NativeDebug JS adapter、ModulePolicy、Observability、Routing、UI 通用能力公开包化；宿主通用引用改为公开入口。
- [x] CLI `.6` 支持 Foundation 基座，Android／iOS 可组合 Federation 多 bundle；支持自部署 registry 与完整本地 `.tgz` 目录。Harmony 保留其 Metro／RNOH 构建方式。
- [x] 公开 API、精确依赖锁、CI／发布配置和使用者文档同步。
- [x] 公开 SDK 严格编译；Android Production、iOS Production 模拟器 arm64、Harmony HAR／default／Production HAP 实际构建完成。
- [ ] 此 implementation 历史截点未执行测试和设备运行；后续测试结果见[当前报告](testing-report.md)。历史生产安装迁移与正式签名仍不在本次证明范围。
- [ ] 私有长期包源、远端 runner 与线上发布按要求暂不部署。

交付清单为 `artifacts/sdk-distribution/20261025-implementation/packages.json`，包含包名、版本、归档路径、大小、npm integrity、构建范围和限制；不是测试通过证书。必要构建日志位于同目录 `build-logs/`。旧封存批次保持不变，其验收不追溯到当前源码。

接入入口：[快速开始](quick-start.md)、[生成器](../../tools/native-consumer/README.md)、[NativeSession](native-session-integration.md)、[模块／发布运行时](module-release-runtime.md)。业务端点、认证 provider、应用身份与签名由消费方提供。上述 10 月 25 日交付截点的 Harmony 图片只有 URI 模式；当前源码已增加 controlled tokenView 和原生发布健康链，实际支持及验证以[当前整改状态](remediation-status.md)为准。Harmony candidate／schema3 业务能力仍不支持。Production 已另有构建输入 profile 与安装包描述文件读取，不能用旧 module-acceptance 身份或构建指纹冒充完整设备／发布资格。
