# ADR 0006：共享构建缓存与有界证据保留

状态：缓存约束已实施；正式 CI 部署待完成（2026-10-24）。

2026-10-22 清理记录与原提案保存在 [历史文档](../history/20261022/adr/0006-build-cache-and-evidence.md)。当前沿用 root CLAUDE.md 的共享 Gradle、固定 iOS DerivedData、APFS 克隆及临时工程清理规则。

CI 自动汇总源码版本、锁文件、环境、日志、测试报告和必要产物；不能仅以绿色状态代替原始记录。包内不保留开发环境、node_modules、工程副本和原生构建缓存；有持续价值的故障回归继续进主干。

新增 SDK 暂存编译／消费者目录在 finally 清理；保留摘要和小型 tarball。已有正式发布流水线不被 SDK 快速任务取代，未部署 runner 不声称正式 CI 已上线。
