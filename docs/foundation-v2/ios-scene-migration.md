# iOS 场景宿主接入与迁移

原场景迁移截点：2026-10-25／生成器 `.1`；当前 R27 新接入使用 `@foundation/native-consumer@0.1.0-next.37` 及归档 BOM，历史执行范围保持。Android／Harmony 模板和能力包保持各自版本。

旧宿主／`.0` 模板未接入 UIScene；旧归档在 iOS 27 触发系统 `___UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`。这是宿主生命周期缺口，修复必须重新编译原生 App，OTA 或单独升级 Connectivity 无法补上。原始失败和修复门槛保留在[诊断](../../artifacts/foundation-v2/app-info-sdk/ios27-scene-review.json)。

## 新应用

在仓库外安装 R27 的 `@foundation/native-consumer@0.1.0-next.37` 并运行其已安装的 CLI，依照[生成器 README](../../tools/native-consumer/README.md)生成 iOS 薄壳。生成器只负责身份、宿主入口和配置；能力实现仍来自版本依赖。CLI 自身版本与 `--package` 指定的 Connectivity 版本是独立的，不能把所有包统一改为 `.1`。

生成结果包含 AppDelegate、SceneDelegate、单场景 manifest 以及对应 PBX Sources。didFinish 只准备 RN factory；首个被接纳的 UIWindowScene 创建窗口并启动 RN。断开保留 RN root/factory，正确重连复用 root；其他活跃场景、错误 callback session、过期断开和已丢弃 session 不得接管。薄壳没有开发 URL scheme，不因本次迁移新增扫码、URL 或网络权限。

## 既有应用

升级生成器依赖不会改写已经生成的工程。保留当前提交、应用身份、原生构建、依赖锁和持久化数据基线，在空临时目录用所选 SDK 的生成器精确版本生成参考工程（R27 为 `.37`），然后显式迁移：

1. AppDelegate 改为一次准备 factory／delegate／launch options；不再创建 frame-window，也不在 didFinish 启动 RN。
2. 增加 SceneDelegate，由 `UIWindow(windowScene:)` 创建场景窗口；把新 Swift 文件加入应用 target 的 Sources。
3. 添加 `UIApplicationSceneManifest`，`UIApplicationSupportsMultipleScenes=false`，delegate class 必须对应应用自身 module。不要遗留另一套 storyboard/window 初始化路径。
4. 明确窗口、session 与物理 scene 的归属；拒绝错误 session／过期回调，断开时保留所需 RN root，重连不得重复初始化 RN。
5. 合并业务已有启动参数、URL、恢复页和生命周期逻辑，再核对 Debug／Release／Production 各自 plist 与权限。不要直接用最小 Connectivity 薄壳覆盖完整宿主。

主宿主另有 Boot／Recovery 约束：[AppDelegate](../../apps/mobile/ios/Boilerplate/AppDelegate.swift)、[场景代理](../../apps/mobile/ios/Boilerplate/FoundationSceneDelegate.swift)、[场景状态](../../apps/mobile/ios/Boilerplate/FoundationSceneHostState.swift)。可信 host adapters、Boot begin 与 observer 只初始化一次；场景归属控制展示，Boot 仍控制准入。早到恢复等待场景，Recovery 与 retry 使用同一窗口，过期 retry closure 必须失效。重试通过原生 `retryHostBoot`，不得删除 ledger／Keychain 或伪造健康状态绕过恢复。

主宿主内部冷链接只经初次 launch options 传递，暖链接只经当前场景传递；保留 RN 的新连接若携带 connectionOptions 链接，按暖事件投递一次，重复连接不重发。两者均受内部构建和 Recovery 门禁控制，不重复从 UIApplication 转发。Production 不新增开发 scheme。Lifecycle／RN AppState 优先观察真实 UIKit 通知；不能为凑事件再手工发一份重复通知。

这里的冷链接一次指首次冷启动 realm 的 initialURL 单路由，不额外发送同一暖事件。RCT prepared reload 会保留原始 launch options，新 realm 再次读取 getInitialURL 仍可能得到最初链接；本次保留这一历史行为，不承诺跨 JS reload 的全局去重。模块／Inbox 的业务去重是独立契约。

## 构建与验证

macOS＋Xcode 环境先跑实际 Swift 控制流的 ports 测试及 Production 边界：

```sh
npm run delivery:ios-scene-test
```

Swift ports 测试编译实际主宿主／模板源码，UIKit、RN、Boot 由明确替身提供；它验证控制流，不能替代真实系统场景调度、RN 或持久化。Node-only CI 保持可移植检查，macOS 命令单列；[独立 macOS CI 配置](../../ci/Jenkinsfile.ios-scene)限定 Darwin／Node24 并输出 JUnit，不读取签名密钥或操作模拟器。该配置尚未部署，远端 runner 按用户要求暂不部署。

本机 Simulator 的 Boot Keychain 验证使用 Xcode 链接时嵌入的测试 entitlements；仅给外层 `.app` 事后 codesign 不等同。固定主工程 DerivedData 和测试身份的入口是：

```sh
npm run ios:simulator:build -- --configuration Production --report /absolute/new-production-report.json
npm run ios:simulator:build -- --configuration Release --report /absolute/new-internal-report.json
```

仅支持 Simulator ad-hoc 身份；报告路径不得覆盖已有记录。此入口不接受设备／发布身份，不是正式分发签名。正式入口、测试 probe 和内部诊断构建必须分别记录实际 JS 与原生二进制，不能将替换测试 JS 的运行称为 Production 业务验收。

运行退出条件仍包括 iOS 26.5／27：原始 Production 入口启动、内部宿主实际 RN、冷启、前后台、冷暖 URL、Recovery／retry、同一窗口及 RN 不重复创建。模拟器不能代替真机、所有旧系统、多窗口业务、Session 持久恢复或模块组合回退。最新结果见[整改状态](remediation-status.md)，未完成项保留未勾选。

本轮实际结果见[主宿主验收](../../artifacts/foundation-v2/ios-scene/main-host/verification.json)与[双身份薄壳验收](../../artifacts/foundation-v2/ios-scene/consumer/verification.json)。可重跑的输入准备、XCTest／链接／故障工具及结束清理命令见[主宿主运行指南](../../tools/runtime-acceptance/IOS_SCENE.md)和[薄壳运行指南](../../tools/runtime-acceptance/IOS_SCENE_CONSUMER.md)。
