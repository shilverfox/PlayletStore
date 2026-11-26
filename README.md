# Foundation：通用三端 App 基座

面向 Android、iOS、HarmonyOS，提供 RN 宿主、基础能力和模块接入。短剧是首个消费场景；基座不包含短剧业务。

## PlayletStore 商业化实战里程碑（2026-11-26 · `v1.0.0-playlet-foundation`）

基座已扩展至 **45 个公开包**（新增 `@foundation/video`、`@foundation/payment`，并在 `@foundation/ui`、`@foundation/observability`、`@foundation/native-session` 等核心包完成 20/20 实战台账清零），以完整商业短剧内容商店 **PlayletStore** 完成 Android 14 / iOS / OpenHarmony 6.1 三端实机闭环验证：

- **一键发布质量门禁（7 关全绿）**：`npm run gate:playlet-release`（[scripts/ci/playlet-release-gate.mjs](scripts/ci/playlet-release-gate.mjs)）
- **三端标准化实机验证脚本**：[scripts/playlet-verify/README.md](scripts/playlet-verify/README.md)（支持 Android `--visible --keep-open` 交互体验与鸿蒙 HAP `ZIP_STORED` 自动守卫）
- **实战复盘与台账归档**：[POSTMORTEM_AND_FOUNDATION_EVOLUTION.md](docs/playlet-store/POSTMORTEM_AND_FOUNDATION_EVOLUTION.md) · [FRICTION_LOG.md](docs/playlet-store/FRICTION_LOG.md) · [QA_REPORT.md](docs/playlet-store/QA_REPORT.md)

## 当前交付（2026-11-03，本地功能候选验收完成）

基座以版本依赖交付，当前登记 43 个公开包（DeepLink/Inbox 原生库已由 Android/iOS 主 App 引用，鸿蒙不支持该包）。包含三端原生能力库、RN 基础 SDK、多 bundle 构建／加载／发布运行时，以及独立薄壳生成器。原生 Session 已从 Android／iOS 宿主抽出，并补齐 Harmony 持久化 owner、网络围栏和身份清理接线。宿主使用公开包入口，保留应用初始化、可信配置与必要 IO 端口。

当前 R27 的 43 个精确版本包／931 个发布成员已冻结封存。两个仓库外消费者及 542 项行为测试通过；默认全库回归 2546 条记录零失败、152 条显式跳过，原生输入／语言专项分别验证。Android 新 APK 的保留数据升级、A 扫码健康、GUI 重载、B 部分下载取消／重新健康和安全冷恢复六阶段通过；鸿蒙真实构建通过。既有 iOS OTA／故障回滚和三端原生诊断保留各自构建的资格范围。当前[SDK 下载](releases/foundation-sdk-20261102-candidate-r27/foundation-sdk-20261102-candidate-r27.tgz)、[看板](docs/foundation-v2/remediation-status.md)和[测试报告](docs/foundation-v2/testing-report.md)已收口。受控模拟器仍有分钟级冷启／重载延迟，未授予性能或全部生产资格；私有包源／远端 CI 按用户要求暂不部署。

- [快速开始](docs/foundation-v2/quick-start.md) · [文档索引](docs/README.md)：按接入使用、架构与契约、测试与验收、维护与发布查阅，历史截点单独标识。
- [R27 功能候选 SDK](releases/foundation-sdk-20261102-candidate-r27/foundation-sdk-20261102-candidate-r27.tgz) · [SHA256 与资格说明](releases/foundation-sdk-20261102-candidate-r27/release.json)：43 包／931 成员，约 9.9MB；历史归档见[发行索引](releases/README.md)。
- [完整基座薄壳生成器](tools/native-consumer/README.md)：`--base foundation`，Android／iOS 与 Harmony 独立依赖树。
- [发布服务](services/release-api/README.md)：服务配置与运行说明。

## 开发和构建

需要 Node 24；原生工具与缓存规则见 [CLAUDE.md](CLAUDE.md)。

```sh
npm ci --ignore-scripts
npm run delivery:build
```

`delivery:check` 检查公开契约，`delivery:test` 使用统一清单发现回归，`delivery:test:ci` 另生成 JUnit；原生编译端口和系统运行需要相应工具链，见[测试报告](docs/foundation-v2/testing-report.md)。`delivery:pack` 默认先构建并检查公开契约。版本清单为 `foundation.packages.json`，公开 API 位于 `docs/foundation-v2/api/`。

`@foundation/native-consumer` 的 `foundation-native-consumer` 支持默认 Connectivity、Foundation Boot／Session／HTTP 基座、Android／iOS Federation 可选模式，精确版本见随 SDK 提供的 BOM。生成身份、配置、入口与原生适配，能力实现从依赖取得。自部署 registry 或本地 `.tgz` 目录均可接入；业务鉴权、生产地址、签名和应用商店身份由消费方配置。历史复制式生成器已移除，新工程统一使用上述版本依赖入口。

## 原有工程与验证

旧 mobile／harmony 工程继续使用各自已锁定依赖与原生构建工具；本轮不修改密钥、数据格式或安装恢复语义。完整历史能力范围与运行方式见 [原 README 归档](docs/history/README-20261022.md)及[原开发记录](docs/development-progress.md)。历史截点不能自动视为本轮新源码的验收。

构建必须遵循 [CLAUDE.md](CLAUDE.md)：复用共享缓存，不为单次验证复制完整原生依赖或长期保留中间产物。
