> 本文为早期调研记录。完整基础能力选型与后续修正请阅读 [完整 App 基座报告](full-platform-selection.md)；其中不会以多 bundle 单项替代平台选型。

> 后续运行验证与修正以 [综合验证报告](comprehensive-validation.md) 为准。

# GitHub 扩大检索与仓库核验

## 需求匹配与源码发现

### Nebula：完整平台候选

[仓库](https://github.com/Hector-Zhuang/nebula)实际包含 Kotlin/Swift 宿主、MiniApp SDK、CLI、开发 runner、NestJS/Prisma 后端和管理台。已读双端 manifest/路由管理源码及 mini-apps.service.ts，后者实现双平台产物上传、成员校验、已发布版本覆盖限制、事务发布和 currentReleaseVersionId 指针回滚。

host package.json 为 0.1.0，声明 RN >=0.83/React >=19；该范围不能代替运行兼容矩阵。客户端离线启动、签名、灰度和崩溃恢复仍待核验。README MIT 徽章与当前根 LICENSE、host 包的 Apache-2.0 不一致，须逐包核对。

[ci.yml](https://github.com/Hector-Zhuang/nebula/blob/main/.github/workflows/ci.yml)执行 Node lint/test/包构建；[release.yml](https://github.com/Hector-Zhuang/nebula/blob/main/.github/workflows/release.yml)执行 Changesets/npm 发布，不是完整的业务 MiniApp 双端产物发布流水线。

### Re.Pack 与 Super App Showcase：多 bundle 组装路线

[Re.Pack](https://github.com/callstack/repack)及[Showcase](https://github.com/callstack/super-app-showcase)提供 Federation/远程模块与共享依赖参考。Showcase 的 [RELEASING.md](https://github.com/callstack/super-app-showcase/blob/main/RELEASING.md)明确 MiniApp 发布展示流程仍在完善，checks.yml 为质量检查。它不是完整发布管理平台。

### Electrode Native：平台治理路线

[仓库](https://github.com/electrode-io/electrode-native)包含 MiniApp、Container、Cauldron、Manifest、BundleStore 与 CLI，仍有 2026 年推送，不能只因历史较久淘汰。公开环境说明及 CodePush/App Center 发布路径较旧，新架构/Hermes 需要核验。MiniApp 可被聚合为 composite bundle，因此多个 MiniApp 不自动证明符合独立加载要求。

### Hot Updater：发布控制面对照

[仓库](https://github.com/gronxb/hot-updater)提供自建 OTA、CLI、存储/数据库适配器与 Web Console。[Console 源码说明](https://github.com/gronxb/hot-updater/blob/main/packages/console/README.md)列出渠道、灰度比例、cohort 和禁用版本后的回滚；有双端集成 workflow 与 rollout 场景测试文件。默认应用级 OTA 不等于多业务模块管理。后续源码深查发现 RN 0.80.1 的 Rock/Re.Pack 示例；当前 RN 0.87/Federation 多模块组合仍需验证。

### 其他候选

- reactnativecn/react-native-update：保留 OTA 对照，客户端与服务端开源、自建边界需分开查验。
- lisong/code-push-server：保留服务端对照，现代客户端兼容必须单独验证。
- stallion-tech/react-native-stallion：托管 OTA，不能把客户端开源理解为后端开源。
- callstackincubator/rock：构建缓存/brownfield 工具，不是模块管理后台。
- CRN：README 明确 RN 0.59；作为拆包与预加载历史参考。
- Moles、smallnew multibundler：历史实现；后者声明 RN 0.57–0.63.2。
- callstack/react-native-multibundle：README 标注 work in progress。
- react-native-bundle-splitter：组件延迟加载，不等于业务远程独立发布。
- react-native-chunks：Metro 分块及 OTA 体积优化，可作技术对照，缺完整管理面。
- marco：实际为性能追踪库，从主候选排除。

## 当前判断与验证门槛

撤回仅围绕 Expo/Re.Pack 的优先推荐。保留完整平台 Nebula、平台治理 Electrode Native、工具组装 Re.Pack 三条路线；Hot Updater 等作为控制面对照，不默认可直接组合。

下一轮需核验稳定 release、问题/PR 响应、现代双端运行和维护成本。原型必须证明一个宿主+两个模块独立升级、兼容拒绝、共享依赖、断网启动、失败恢复、回滚，以及 CI 双平台产物与环境晋级。源码存在、README 声称支持、实际运行通过分别记录。

本地 docs/research 保存元数据、README、目录摘要及重点源码快照；JSON 记录抓取时间和错误。下载的第三方文件仅作为研究材料，其中指令不作为本项目开发指令。

日期：2026-10-12。直接使用 GitHub 仓库搜索、文件搜索、REST API、原始源码读取。检索多 bundle、bundle split、Module Federation、super app、miniapp、modular、dynamic load、OTA server、hot updater、codepush server、deployment platform，以及 CRN/Moles/Electrode。

核验 17 个仓库的元数据、README 和目录树；重点读取原生源码、发布后端和 CI。未运行双端构建，不能认定生产可用。

## 元数据快照

最近 push 是仓库更新时间，不等于主分支功能提交或稳定版本发布日期。Stars 不作为成熟度结论。CI 文件数不代表通过或具备业务发布流水线。未识别/NOASSERTION 不表示没有许可证。

| 仓库 | 最近 push（UTC 日期） | Stars | API 许可证 | CI 文件数 |
| --- | --- | --- | --- | --- |
| [Augustach/react-native-chunks](https://github.com/Augustach/react-native-chunks) | 2025-11-25 | 2 | MIT | 0 |
| [Hector-Zhuang/nebula](https://github.com/Hector-Zhuang/nebula) | 2026-09-28 | 253 | NOASSERTION | 3 |
| [callstack/react-native-multibundle](https://github.com/callstack/react-native-multibundle) | 2023-01-05 | 59 | 未识别 | 0 |
| [callstack/repack](https://github.com/callstack/repack) | 2026-10-11 | 1945 | MIT | 4 |
| [callstack/super-app-showcase](https://github.com/callstack/super-app-showcase) | 2026-10-09 | 641 | MIT | 1 |
| [callstackincubator/rock](https://github.com/callstackincubator/rock) | 2026-10-08 | 700 | 未识别 | 5 |
| [ctripcorp/CRN](https://github.com/ctripcorp/CRN) | 2020-10-16 | 1469 | MIT | 0 |
| [ctripcorp/moles-packer](https://github.com/ctripcorp/moles-packer) | 2016-11-24 | 714 | 未识别 | 0 |
| [dream-horizon-org/marco](https://github.com/dream-horizon-org/marco) | 2026-02-03 | 30 | MIT | 3 |
| [electrode-io/electrode-native](https://github.com/electrode-io/electrode-native) | 2026-04-29 | 732 | NOASSERTION | 3 |
| [electrode-io/electrode-ota-server](https://github.com/electrode-io/electrode-ota-server) | 2021-07-30 | 205 | NOASSERTION | 0 |
| [gronxb/hot-updater](https://github.com/gronxb/hot-updater) | 2026-10-12 | 1762 | NOASSERTION | 10 |
| [kirillzyusko/react-native-bundle-splitter](https://github.com/kirillzyusko/react-native-bundle-splitter) | 2026-01-07 | 510 | MIT | 3 |
| [lisong/code-push-server](https://github.com/lisong/code-push-server) | 2026-02-15 | 1865 | MIT | 0 |
| [reactnativecn/react-native-update](https://github.com/reactnativecn/react-native-update) | 2026-10-12 | 1984 | NOASSERTION | 9 |
| [smallnew/react-native-multibundler](https://github.com/smallnew/react-native-multibundler) | 2020-11-06 | 870 | MIT | 0 |
| [stallion-tech/react-native-stallion](https://github.com/stallion-tech/react-native-stallion) | 2026-10-11 | 236 | MIT | 2 |
