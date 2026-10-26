# Foundation：通用三端 App 基座

面向 Android、iOS、HarmonyOS，提供 RN 宿主、基础能力和模块接入。短剧是首个消费场景；基座不包含短剧业务。

## 当前交付（2026-10-26）

基座以版本依赖交付，当前登记 41 个公开包。包含三端原生能力库、RN 基础 SDK、多 bundle 构建／加载／发布运行时，以及独立薄壳生成器。原生 Session 已从 Android／iOS 宿主抽出，并补齐 Harmony 持久化 owner、网络围栏和身份清理接线。宿主使用公开包入口，保留应用初始化、可信配置与必要 IO 端口。

2026-10-26 复核：默认回归 1226 项，1180 通过、46 项原生 opt-in 跳过、0 失败；开启原生开关并具备所需工具链和真实 HTTP HAR 时，维护记录为 1226 项全部通过，详见[复现前提](docs/foundation-v2/testing-report.md#复现入口)。

41 包最终候选与本次维护源码的验证分开记录，维护约束见[当前看板](docs/foundation-v2/remediation-status.md)。平台原生端口、独立薄壳系统运行和构建结果分别记录在[测试报告](docs/foundation-v2/testing-report.md)，不与历史批次累计。长期私有包源和远端 CI runner 按用户要求暂不部署。

- [本轮实现交付清单](docs/foundation-v2/implementation-delivery.md)
- [本轮测试结果与复现](docs/foundation-v2/testing-report.md)
- [10 月 26 日续验](docs/foundation-v2/release-acceptance-20261026.md)：双端认证状态冷启动、发布条件及接入文档修正。
- [测试后 SDK 归档](releases/foundation-sdk-20261025-tested-r3/foundation-sdk-20261025-tested-r3.tgz)：41 个精确版本包，含清单与范围摘要；文件与校验清单已纳入 Git，未向远端发布。
- [快速开始](docs/foundation-v2/quick-start.md)
- [完整基座薄壳生成器](tools/native-consumer/README.md)：`--base foundation`，Android／iOS 与 Harmony 独立依赖树。
- [NativeSession 接入](docs/foundation-v2/native-session-integration.md)：原生初始化、持久化、围栏与恢复边界。
- [模块和发布运行时](docs/foundation-v2/module-release-runtime.md)：公开依赖、模块安装、健康确认和回退。
- [全部能力与接入指南](docs/foundation-v2/README.md)
- [精确版本组合 BOM](docs/foundation-v2/BOM.md)
- [公开契约与兼容规则](docs/foundation-v2/public-contracts.md)
- [整改实施状态](docs/foundation-v2/remediation-status.md)
- [自部署包源](docs/foundation-v2/package-registry.md)与[发布服务](services/release-api/README.md)

## 开发和构建

需要 Node 24；原生工具与缓存规则见 [CLAUDE.md](CLAUDE.md)。

```sh
npm ci --ignore-scripts
npm run delivery:build
```

`delivery:check` 检查公开契约，`delivery:test` 使用统一清单发现回归，`delivery:test:ci` 另生成 JUnit；原生编译端口和系统运行需要相应工具链，见[测试报告](docs/foundation-v2/testing-report.md)。`delivery:pack` 默认先构建并检查公开契约。版本清单为 `foundation.packages.json`，公开 API 位于 `docs/foundation-v2/api/`。

`@foundation/native-consumer@0.1.0-next.9` 的 `foundation-native-consumer` 支持默认 Connectivity、Foundation Boot／Session／HTTP 基座、Android／iOS Federation 可选模式。生成身份、配置、入口与原生适配，能力实现从依赖取得。自部署 registry 或本地 `.tgz` 目录均可接入；业务鉴权、生产地址、签名和应用商店身份由消费方配置。历史复制式 `packages/tooling/create-project.mjs` 不再作为新版接入入口。

## 原有工程与验证

旧 mobile／harmony 工程继续使用各自已锁定依赖与原生构建工具；本轮不修改密钥、数据格式或安装恢复语义。完整历史能力范围与运行方式见 [原 README 归档](docs/history/README-20261022.md)及[原开发记录](docs/development-progress.md)。历史截点不能自动视为本轮新源码的验收。

构建必须遵循 [CLAUDE.md](CLAUDE.md)：复用共享缓存，不为单次验证复制完整原生依赖或长期保留中间产物。
