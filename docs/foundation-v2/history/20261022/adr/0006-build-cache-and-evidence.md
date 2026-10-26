# ADR 0006：共享构建缓存，以 CI 报告取代本地证据包

状态：提议　日期：2026-10-22

## 背景

既有验收为保证隔离，每轮使用独立的 DerivedData 与私有 Gradle home，并将构建现场整体保留为证据。约 10 天内 `artifacts/` 与 `research/` 累计约 91G，其中约 72G 是可再生的构建中间产物（已于 2026-10-22 清理）。证据依赖本机环境与 agent 工作流，他人难以复现。

## 决策

1. 本地与 CI 构建复用共享缓存：Gradle 使用默认 `~/.gradle` 并开启 build cache；iOS 使用固定 DerivedData；CocoaPods 使用全局缓存。CI 可增加远程缓存。
2. 干净构建通过 `clean` 实现，不通过新建缓存目录实现。依赖一致性由锁文件和预编译包哈希保证。
3. 质量证据以 CI 报告为准：测试结果、覆盖率、构建日志、产物哈希、`.xcresult`、截图。产物包（APK/IPA/HAP、模块 bundle）随发布归档。
4. 本地临时验证结束后删除 DerivedData、Gradle home、工程副本与 `node_modules`，不作为证据保存。需要隔离副本时用 APFS 克隆（`cp -c`）。
5. 规则同时写入根目录 `CLAUDE.md`，约束 agent 执行的构建。

## 影响

- 正面：构建速度提升，磁盘占用可控；证据可由任何人在 CI 中复现。
- 负面：需要搭建正式 CI runner；历史验收方式下的部分"逐轮冻结"证据不再产生。
