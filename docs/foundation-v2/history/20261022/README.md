# Foundation v2：多端基座目标方案与改造计划

状态：草案（2026-10-22）　适用范围：Android / iOS / HarmonyOS 三端 RN 基座

本目录是基座下一阶段的设计与改造依据，独立于既有验收记录（`docs/tasks/`、`artifacts/`）。既有记录保留为历史证据，不再作为当前状态来源。

## 定位

Foundation 是**通用的多端 App 基座**，向业务 App 提供三端一致的基础能力和 RN 动态模块能力。短剧是第一个落地业务，用于驱动和检验基座，但基座不包含任何业务代码。

## 文档

| 文档 | 内容 |
|---|---|
| [目标架构](architecture.md) | 原则、分层、包结构、动态模块、能力分级、技术选型、工程化与文档体系 |
| [改造计划](migration-plan.md) | 现状问题、分阶段计划、现有包到新包的映射、退出标准、风险 |
| [ADR 0001 以版本化包交付](adr/0001-versioned-package-delivery.md) | 基座通过依赖而非工程复制交付 |
| [ADR 0002 共享 C++ 核心](adr/0002-shared-cpp-core.md) | 与平台无关的关键逻辑只实现一份 |
| [ADR 0003 统一动态模块格式](adr/0003-unified-module-format.md) | 三端同一种模块格式与加载协议 |
| [ADR 0004 能力分级](adr/0004-capability-tiers.md) | 按数据重要性投入可靠性 |
| [ADR 0005 RN 版本策略](adr/0005-rn-version-policy.md) | 三端统一 RN 版本，不修改 RN 本体 |
| [ADR 0006 构建缓存与验收证据](adr/0006-build-cache-and-evidence.md) | 共享缓存，CI 报告取代本地证据包 |

## 决策流程

- 重大技术决策先写 ADR（`adr/NNNN-标题.md`），状态为"提议 → 接受 / 否决 / 被替代"。
- 本目录文档变更需评审；方案与实际实现不一致时，以修订文档为前置步骤。
