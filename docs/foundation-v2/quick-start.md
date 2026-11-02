# 基座：从 checkout 到独立 App

需要 Node 24 和 npm；完整 Node 回归另需 POSIX 环境与带 `fcntl` 的 Python 3，供 Config 测试端口验证跨进程文件锁，它不是产品 SDK 的依赖。不需要 Android／iOS SDK 即可验证 SDK 安装链；平台编译专项分别记录。原生薄壳接入见 [Connectivity 接入指南](connectivity-integration.md)；版本变更与故障定位见 [升级和排障](upgrade-and-troubleshooting.md)。

```sh
npm ci --ignore-scripts
npm run delivery:build
```

当前源码有 43 个公开包；R27 的 43 包／931 成员已冻结并通过两个独立消费者及实际 CLI 生成验证，新 Android APK 运行验收和全库最终回归尚未完成。既有 [可下载 R21 候选 SDK](../../releases/foundation-sdk-20261102-candidate-r21/release.json)含 42 包，只代表该快照的资格；尚未远端发布或通过完整生产资格验收。使用归档 BOM 指定的 `@foundation/native-consumer` 精确版本及其 `--base foundation` 生成 Boot／Session／HTTP 基座；Android／iOS 与 Harmony 使用独立依赖树。可以从自部署 registry 安装，也可以将归档内全部 `.tgz` 目录通过 `--foundation-packages-dir` 输入，生成应用只引用依赖。精确命令见[生成器 README](../../tools/native-consumer/README.md)。

原生会话接线见[NativeSession](native-session-integration.md)，模块／发布接线见[运行时指南](module-release-runtime.md)。业务端点、鉴权、签名与应用标识由接入方提供。

实现交付后已恢复测试，当前结果与平台范围见[测试报告](testing-report.md)。开发与发布门禁入口：

```sh
npm run delivery:check
npm run delivery:test
npm run delivery:smoke
npm run delivery:pack
npm run delivery:image-check
```

`delivery:smoke` 会在系统临时目录安装实际 CLI tarball，生成两个消费者，安装 SDK tarball、运行 JS、检查安装后的类型声明并校验首方包物理身份唯一。另在独立 Network-only 消费者演练版本升降级，完整 SDK 依赖图保持精确锁定。其后删除临时目录，只在 `artifacts/foundation-v2/consumer-verification.json` 保留摘要。

当前还会对安装后的 Image 根入口／身份接口运行原行为回归。`delivery:image-check` 单独安装 Image SDK 与锁定的 React／RN 依赖，验证实际 React 组件、native-adapter 端口和全部声明子入口；无需示例 App 的 node_modules。RN widget／native bridge 是显式端口，不代表原生注册或设备解码通过。

升降级用版本号变化、代码不变的 Network 包验证安装机制；不将它描述成未来任意功能版本都可兼容回退。

已冻结的候选可以原样验证，避免 smoke 再打包：`node tools/delivery/consumer-smoke.mjs --archives-ledger /absolute/path/packages.json --report /absolute/path/new-report.json`。两个参数必须成对提供，输出报告不得已存在；清单须完整匹配当前登记包的精确版本、归档大小与完整性。该模式实际安装清单档案，不重新打包，也不覆盖默认消费者报告；它仍只是 SDK 消费验证，不能替代原生编译或设备运行。

Config／Upgrade 接入见[公开 SDK 指南](config-upgrade-integration.md)。对同一冻结清单运行 `npm run delivery:upgrade-check -- --archives-ledger /absolute/path/packages.json --report /absolute/path/new-guide-report.json`，可实际安装 Config／Upgrade 与锁定的 React peers，验证引导组件和严格声明。RN 控件是明确测试端口；不代表系统升级或原生控件验收。该命令不重打候选，报告路径不得已存在。

## 手动接入

从仓库根目录执行，目标父目录需要已存在，目标目录必须不存在：

```sh
npm run foundation:create -- /tmp/my-foundation-consumer
npm run delivery:pack
```

然后在新消费者目录运行 `npm install --ignore-scripts`，参数填写上一步输出的 Core、Network、SDK 三个绝对 tarball 路径，最后 `npm start`。已发布后可改用精确版本和组织私有源；不能复制 `packages/` 到消费者。

示例的网络传输是明确的内存注入，仅验证策略接口，不连接生产服务。
此 SDK CLI 的命令名是 `create-consumer`，不生成原生工程。独立的 `@foundation/native-consumer` 提供 Android／iOS 和单独 Harmony profile；按 [原生生成器说明](../../tools/native-consumer/README.md)安装其实际 tarball／精确 registry 版本。历史复制式生成器已移除，新原生工程统一使用版本依赖入口。

## CI 与排障

新快速流水线为 `ci/Jenkinsfile.sdk-delivery`，使用独立无签名权限的 Node 24 runner；既有三端发布流水线保持独立。仓库中配置存在不代表 runner 已部署。

- API 基线不一致：先审查版本和行为变更，禁止在 CI 自动刷新基线。
- 未登记源码导入：补齐包依赖／公开接口，不允许绕过发布检查复制目录。
- 离线安装失败：检查所需包是否来自登记版本的同次制品，SDK 对 Core 的版本是否一致；运行时不回退到工作区源码链接。
- 原生能力不可用：本消费者不包含原生绑定，不能以 mock 或跳过代替平台验收。
