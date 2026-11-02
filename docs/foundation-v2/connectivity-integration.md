# Connectivity 独立原生接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/connectivity README](../../packages/foundation-connectivity/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

R27 npm 为 `0.1.0-next.2`，Harmony HAR 为独立坐标 `0.1.0-next.1`。只提供网络状态观察；不发起 HTTP、不接入会话／凭证／安装器，也不承诺服务器可达。

最初独立交付已包含可安装的 JS／声明、Android library、iOS Pod 与 Harmony 源码库／HAR。两个仓库外应用身份已在三端模拟器显示实际原生状态并完成进程冷启动。本机私有源与同一消费者的真实 JS 修复升级已验证；Android／iOS 的 `.1` 已在 Hermes 通过三条修复回归。鸿蒙补丁运行、原生二进制升级、独立使用者复现、真机和完整原生生命周期仍待。

## 从仓库生成薄壳

先使用 Node 24：

```sh
npm ci --ignore-scripts
npm run delivery:build
npm run delivery:check
npm run delivery:pack
npm run delivery:test
npm run delivery:consumer-check
```

`delivery:consumer-check` 验证生成器和已安装包的 JS 契约／类型，不执行原生构建。当前 R27 共43个登记包（各自版本，不能统一推导）；Connectivity 包只发布清单登记的原生源文件，不带构建输出或旧诊断宿主。

生成 Android／iOS 薄壳（目标父目录需存在，目标目录必须不存在且位于基座仓库之外）：

```sh
node tools/native-consumer/generate.mjs \
  --destination /absolute/outside/ConsumerA \
  --name ConsumerA \
  --application-id org.example.consumera \
  --package /absolute/foundation/artifacts/foundation-v2/packages/foundation-connectivity-0.1.0-next.2.tgz
```

对 ConsumerB 使用另一个目标、名称和应用身份。工具只生成配置、入口、初始化与最小状态页面；实现从 tarball 安装。生成器另作为 `@foundation/native-consumer@0.1.0-next.37` 交付；安装后使用 `foundation-native-consumer` 执行相同参数，无需 checkout。它与 SDK-only 的 `foundation` CLI 分开。

在生成的应用目录执行 `npm install --ignore-scripts`、`npm run typecheck` 和 `npm run test:contract`。最后一个测试注入模拟绑定，只验证包接口；实际原生运行按下文完成。

接入已有私有 npm 源时，可将 `--package` 改为精确版本，并提供 `--registry`。凭证通过 npm 配置传入。本机源已完成真实认证发布／安装，操作见[包源指南](package-registry.md)；长期部署按用户要求暂缓。

## Android

- 工具链：JDK 17、Gradle 9.0.0、Android SDK／build tools 36、NDK 27.1.12297006。
- 从已安装包自动发现 `org.foundation.connectivity.FoundationConnectivityPackage`，宿主不包含此类实现。库 manifest 提供 `ACCESS_NETWORK_STATE`。
- 配置 `ANDROID_HOME`／`ANDROID_SDK_ROOT`，使用已安装 Gradle 执行 `gradle -p android assembleDebug`，复用默认 `~/.gradle`。
- Debug 包需要 Metro：应用目录运行 `npm start`，对指定设备执行 `adb -s <serial> reverse tcp:8081 tcp:8081`，再安装和启动对应 APK。运行另一应用时使用其自身 Metro 入口，避免注册名不匹配。
- 本轮运行的是 Debug APK，不能视为正式发行包、签名或离线启动验收。

迁移旧宿主时，删除旧包的编译／手动重复注册，改为依赖已安装库。仓库自身开发宿主通过同一 library project 引用；外部两个薄壳已通过 npm 包和自动链接构建，未引用仓库源码。

## iOS

生成工程已有 Swift AppDelegate／SceneDelegate、单场景 manifest、真实 Xcode project、Podfile 和官方 RN Release bundle phase，不需要 XcodeGen。`.1` 的场景适配及旧工程迁移见[迁移指南](ios-scene-migration.md)；旧 `.0` 模板不声明 iOS27 运行支持。

1. 在应用 `ios/` 下执行 `pod install`，使用已安装的 npm 包自动发现 `FoundationConnectivity.podspec`。
2. 用生成的 workspace 和应用 scheme 构建，例如 `xcodebuild -workspace ConsumerA.xcworkspace -scheme ConsumerA -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build`。
3. 检查产物内 `main.jsbundle` 非空，再对指定模拟器安装和启动。模拟器通过不代表真机签名或发行许可。

Pod 链接 Network.framework，回调与方法使用主队列。现有宿主必须移除旧 `.mm` 的 PBX Sources，避免重复类。Podspec 中 `example.invalid` 是保留域占位，仅用于 npm 包内本地 Pod；没有可用的独立远程 CocoaPods 源。

两个外部壳本轮都使用标准 RN 0.84.0／CocoaPods 安装与构建，没有调用旧宿主的私有 postinstall 或 RN 缓存补丁。这不自动证明旧宿主补丁可以移除；旧补丁还受其自身 Debug／Release 行为测试约束。

## HarmonyOS

使用独立依赖 profile：RN 0.84.1、RNOH／CLI 0.84.4。生成器拒绝将其与移动双端 RN 0.84.0 放入同一依赖树。同一个业务身份可在不同 profile 目录中生成。

```sh
node tools/native-consumer/generate.mjs \
  --destination /absolute/outside/HarmonyConsumerA \
  --name ConsumerA \
  --application-id org.example.consumera \
  --platforms harmony \
  --package /absolute/foundation-connectivity-0.1.0-next.2.tgz \
  --rnoh-har /absolute/react_native_openharmony.har \
  --connectivity-har /absolute/foundation-connectivity-0.1.0-next.1.har
```

HAR 的库源码位于 npm 包 `harmony/`；仓库主 Harmony 工程已注册该 HAR module，可按包内 `harmony/README.md` 的 hvigor 命令构建，得到可分发 HAR。本轮产物可在 `artifacts/foundation-v2/connectivity-harmony/` 查阅。

薄壳通过 ohpm 安装 HAR，分别注册 ArkTS package 和 C++ delegate，并声明 `GET_NETWORK_INFO`。不能只导入 ETS，不能把旧宿主的聚合 C++ Package／ReleaseRender handler 带入。生成的 `harmony/README.md` 列出 SDK、JBR、hvigor 和 bundle 命令。

RNApp 使用 `jsBundleProvider` 加载内嵌 bundle。设备验收已发现：在 `onSetUp` 手动运行 bundle、又未提供 provider，会错过完成事件而白屏；该模板问题已修复，旧失败日志和产品保留。

本轮真实安装了 npm 能力包与 HAR，Metro 使用已有 RN 0.84.1 只读工具链；原生薄壳不链接能力源码。完整 Harmony npm manifest 在干净机器安装和独立 runner 复现尚待，不能把现有机器的构建成功扩大为干净环境通过。

## 已验证的组合

| 平台    | 实际外部构建／运行                                                            | 本轮边界                                                      |
| ------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Android | RN 0.84.0；JDK17／Gradle9；compileSdk36；API34 arm64 模拟器；两个身份         | Debug＋Metro，首次／进程冷启动；A 有真实网络变更与断网冷启    |
| iOS     | RN 0.84.0；Xcode27.1；Release arm64；iOS26.5 独立模拟器；两个身份             | 内嵌 JS、无 Metro，首次／进程冷启动；不是真机发行签名         |
| Harmony | RN 0.84.1／RNOH0.84.4；API24 编译，双 ABI；API23 aarch64 独立模拟器；两个身份 | unsigned HAP 正常安装，首次／进程冷启动；共享只读 JS 构建工具 |

iOS 的 validated 保持 unknown；Android／Harmony 的 constrained 保持 null，不强行统一平台无法提供的数据。Android A 在一次断开过程中返回 unknown，随后收到恢复事件；另一次关闭网络后的冷启动实际返回 disconnected。旧 unknown 记录保留，不改写成断网状态通过。

## 证据和后续

- [本轮汇总](../../artifacts/foundation-v2/connectivity-extraction/verification.json)。
- [移动双端外部构建](../../artifacts/foundation-v2/connectivity-external-mobile/verification.json)／[iOS 运行](../../artifacts/foundation-v2/connectivity-external-mobile/ios-runtime-verification.json)。
- [Android A](../../artifacts/foundation-v2/connectivity-runtime/android/consumer-a-runtime.json)／[Android B](../../artifacts/foundation-v2/connectivity-runtime/android/consumer-b-runtime.json)／[Android 断网冷启](../../artifacts/foundation-v2/connectivity-runtime/android/consumer-a-cold-off/validation.json)。
- [Harmony 设备验收](../../artifacts/foundation-v2/connectivity-harmony/device/verification.json)。
- [JS 修复依赖升级／回退](../../artifacts/foundation-v2/package-registry-upgrade/verification.json)／[Android、iOS Hermes 补丁运行](../../artifacts/foundation-v2/connectivity-patch-runtime/verification.json)。

仍待：iOS／Harmony 完整断网恢复、进程内销毁与监听泄漏、鸿蒙补丁运行、原生二进制升级、独立 runner 和第三方接入演练。JS 修复升级／回退与 Android／iOS Hermes 验证已有独立证据，不能代替原生生命周期验证。Harmony 正常网络控制被系统权限拒绝，未提权或以模拟事件替代。

每次升级先检查协议／原生组合，再更新依赖并重新构建。保持应用身份、用户数据和回退限制可追踪。模板修复需要同步宿主入口，不能将本轮白屏修复描述为仅升级能力依赖已解决。
