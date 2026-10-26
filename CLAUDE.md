# 项目约定

## 原生构建与缓存复用

依赖由 `yarn.lock`、`Podfile.lock`、Gradle 与 RN 预编译包 SHA 锁定，共享缓存不影响验收可信度。构建一律复用以下位置，不要为单次验收另建缓存：

- Gradle：使用默认 `~/.gradle`（已开启 `org.gradle.caching`）。不要设置私有 `GRADLE_USER_HOME` 或 `--project-cache-dir`。
- iOS 主工程：固定 `-derivedDataPath artifacts/ios-derived`（`npm run ios:simulator:build` 已使用，部分可选测试读取其中的编译响应文件）。需要干净构建时用 `clean build`，不要换新目录。
- 新工程/第三方工程试验：使用 Xcode 默认 DerivedData，或在临时目录构建、结束即删。
- 需要隔离工程副本时用 APFS 克隆 `cp -c`，不要整份复制 `node_modules`、Pods 或 Gradle 缓存。

## 验收证据归档

`artifacts/<批次>/` 只保留：构建/测试日志、`.xcresult`、产物包（`.app.tgz`、APK、HAP）、截图、报告 JSON 与 SHA256 清单。DerivedData、Gradle home、工程副本和 `node_modules` 在验收结束后删除，不作为证据保存。

`research/checkouts` 中的第三方仓库不保留 `node_modules` 和构建输出，需要时重新安装。

## 产物留存与容量门禁

同一能力、应用身份和构建配置只长期保留最终通过轮的安装包；确需验证升级/回退的 old/new、当前工具显式读取的二进制及正式 SDK 为例外。旧日志、报告与 SHA 保留，中间包删除时记录原路径/SHA、替代最终路径及理由，不能将跨能力批次直接视为替代。

`artifacts/foundation-v2` 由 `tools/artifacts-retention/policy.json` 管理。先运行 `python3 tools/artifacts-retention/retain.py plan --plan artifacts/foundation-v2/maintenance-<日期>/retention/plan.json`，审查后用 `apply --plan <计划> --report <新的回执路径>`；`check` 是只读容量门禁，不自动删除。完整库存和操作回执留在 ignored artifacts，Git 仅留简短摘要及全量记录 SHA。

同文件系统、同 SHA/长度/权限/所有者的不可变归档可用硬链接保留历史路径。归档绝不原位覆盖或截断；生成器须先写临时文件，再以不覆盖的方式发布，新字节使用新轮次路径。不要压缩另建恢复库、搬到外部后宣称释放空间，也不要清用户数据、密钥、共享缓存。活跃批次必须在策略中明确排除，最终报告同时给实际块占用与保留/删除数量。

主工程 DerivedData 仍复用固定位置。验收结束且没有活动编译时，清理其可重建 ModuleCache 与中间 `.o`；保留最终 Products、编译响应文件、头映射及原生 harness 所需输入。不能把主缓存另复制一份作为证据。
