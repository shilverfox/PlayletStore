# 图片与原生持久化库接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/native-image README](../../packages/foundation-native-image/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

```sh
npm install --save-exact @foundation/image@0.1.0-next.4 @foundation/native-image@0.1.0-next.5 @foundation/native-storage@0.1.0-next.3
```

新薄壳优先按[快速开始](quick-start.md)使用 `--base foundation` 与同一冻结 SDK；已有工程按当前包 README 接线，原生变化需重建 App。npm 与 HAR 版本分别读取 BOM，不将其强行统一。

<details>
<summary>历史迁出与验收记录（旧接口示例，不用于当前接入）</summary>

2026-10-26。当前 `@foundation/native-image@0.1.0-next.2` 精确依赖
`@foundation/native-storage@0.1.0-next.1`，并为 Harmony 的受保护身份账本依赖 NativeSecurity `.3`；这些原生包没有 JS 根入口。
`@foundation/image@0.1.0-next.1` 已独立交付编译 ESM、React 组件、原生 adapter 与完整声明。
早期 `.0` 原生验收记录保留；Storage `.1` 的 JNI 变化与 HTTP 接入见[HTTP 指南](native-http-integration.md)。

## 依赖边界

| 平台    | Image 库拥有                                                  | Storage 库拥有                                                | 宿主保留                                                                            |
| ------- | ------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Android | 图片模块、token view、缓存与身份账本、图片 payload 校验       | 受控文件操作、可恢复提交及 floor／anchor 接口                 | RN 初始化、原生安装身份 provider、构建传输策略、Session／网络与业务清理编排         |
| iOS     | 图片模块、token view、缓存与身份账本、原生初始化配置          | 单份 CryptoKit 实现、原 ObjC crypto ABI、可恢复提交 primitive | App 初始化、既存安装 secret 的验证与只读提供、编译策略、Session／网络与业务清理编排 |
| Harmony | URI 图片模块、身份 v2 账本与清理、缓存 planner、ETS／C++ 注册 | 当前不需要 Storage HAR                                        | RNOH／UIAbility 初始化、编译策略、原生 Session 锁内身份 provider                    |

Android 宿主的 Session、Inbox、Network 等改为引用同一 Storage library；iOS 宿主
不再编译一份 Crypto 实现。旧 iOS 头和 Harmony 导出可以保留转发入口，不保留实现副本。
持久化目录、Keychain／Keystore 名称、AAD、缓存 key 和恢复格式不因 namespace／Pod 变化而迁移。

## 平台能力差异

| 行为                     | Android／iOS                                         | Harmony 当前实现                                                                   |
| ------------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 图片结果                 | 受控 token，由 `FoundationImageView` 渲染            | `resolve` 返回本地 URI、尺寸与缓存标记                                             |
| 核心桥方法               | `load`、`query`、`release`、取消与缓存清理           | `resolve`、取消／缓存清理及 `prepareIdentity`、`selectIdentity`、`cleanupIdentity` |
| durable identity cleanup | protocol 2：prepare／select／cleanup，保留原恢复语义 | protocol 2：prepare／select／cleanup；HUKS 认证账本／受保护 floor／WAL             |
| 私有身份准入             | 需要可信原生安装材料；缺失、异常或错误长度拒绝       | 可信 Session 原生 authority；私有 resolve 必须有 prepared／selected identity       |
| 默认传输                 | HTTPS                                                | HTTPS；只有 native 编译配置明确允许才开放内部 loopback                             |

Harmony `.2` 声明 `durableIdentityCleanup: 2`，可使用公开 identity-cleanup 工厂；其图片加载仍返回 URI，未提供移动双端的 controlled tokenView／load 组件 API。旧桥缺失能力时仍拒绝 `E_IMAGE_IDENTITY_UNSUPPORTED`，不能退回 clearPrivate。当前已有系统身份清理与冷启证据：见[三端测试报告](testing-report.md)及[Harmony API23 运行](../../artifacts/foundation-v2/testing-20261025-harmony/runtime-r2/verification.json)。它们验证原生 prepare／select／cleanup 和真实 HUKS 账本配合 Session；不证明私有图片真实下载／解码、token 视图渲染或所有取消竞态。

## 安装与 Android 接线

以下为已配置自部署包源后的消费方式；默认构建和打包不会自动发布：

```sh
npm install --save-exact @foundation/image@0.1.0-next.1 @foundation/native-image@0.1.0-next.2 @foundation/native-storage@0.1.0-next.1
```

Image 的 `react-native.config.cjs` 提供标准 RN 包注册。Storage 没有 RN 模块，不生成
空 ReactPackage；Android 消费方需在 `settings.gradle` 显式加入其项目。以 npm 项目根目录
包含 `android/` 为例，路径通过已安装包的 `package.json` 解析：

```groovy
def storagePackageJson = providers.exec {
    workingDir(rootDir.parentFile)
    commandLine('node', '--print', "require.resolve('@foundation/native-storage/package.json')")
}.standardOutput.asText.get().trim()
include ':foundation-native-storage'
project(':foundation-native-storage').projectDir =
    new File(new File(storagePackageJson).parentFile, 'android')
```

默认 autolink 创建的 Image Package 仅提供 HTTPS／公开图片准入。需要私有图片时，
在应用配置中关闭 Image 的 Android 自动注册，手动引用安装包的 Android project，
并且只注册一次带配置的 `FoundationImagePackage`：

```kotlin
FoundationImagePackage(ImageHostConfiguration(
    installationProvider = trustedNativeInstallationProvider,
    transportPolicy = HttpsOnlyTransportPolicy,
))
```

接口见 [ImageHostConfiguration](../../packages/foundation-native-image/android/src/main/java/org/foundation/image/ImageHostConfiguration.kt)
与 [InstallationProvider](../../packages/foundation-native-image/android/src/main/java/org/foundation/image/InstallationProvider.kt)。
原宿主显式使用 [ExistingSessionInstallationProvider](../../packages/foundation-native-image/android/src/main/java/org/foundation/image/ExistingSessionInstallationProvider.kt)
读取原 Session 安装材料，不创建或替换身份。同进程内已有 Image Store 不允许被不同 provider／policy 悄悄重新配置。

## iOS 与 Harmony 接线

iOS 使用实际安装目录中的两个 Pod，Image 对 Storage 版本精确依赖；在首次 RN 模块获取配置之前，
通过原生 `FoundationImageConfigureHost` 配置。默认 HTTPS／无 provider，配置冻结后不能放宽。
provider 只读既有 32-byte 安装 secret；材料不跨 RN，也不为接入演示创建替代 secret。
完整说明见 [Image iOS 接入](../../packages/foundation-native-image/IOS.md)
与 [Storage iOS 接入](../../packages/foundation-native-storage/IOS.md)。

Harmony 可以消费版本化 npm 中的 HAR 源工程，或由其构建的固定 HAR 归档；静态 HAR 中的 ETS 仍由消费者编译，并非预编译 ABC 库。宿主提供锁定的 RNOH
0.84.4 依赖，添加 Image 的 ETS Package 与 C++ delegate，删除旧 factory／方法表的重复注册。
策略来自真实编译的 `{production, debug, internal}`，Package 复制参数；Production 优先关闭 HTTP，
RN 方法不接收此策略。第三个原生构造参数注入 `FoundationImageIdentityProvider`，通过真实 Session 锁内回调提供当前安装／应用／环境／账号／generation，以及 phase／cleanupPending；prepare、清理、发布分别校验对应权威，不向 Image 传递凭据。旧未绑定缓存保留且拒绝猜测迁移。操作细节见 [Harmony HAR 接入](../../packages/foundation-native-image/harmony/README.md)。

## 版本、升级与验证边界

- Image 精确依赖 Storage；JS facade、原生 provider 与宿主生命周期是不同交付层。
- 原生库更新需要重新构建安装包，不由 RN 热更新代替；相同接口不保证任意版本都能读旧数据。
- 原生接口快照位于 `api/*.native-api.txt`，包括实际头文件、Kotlin 合同与 Harmony 导出。
  内联 C++ primitive 和 Harmony 推导类型需保留源体作为审查输入；快照相等不能代替行为验证。
- 发布文件逐项白名单校验。测试、SDK／Pods 缓存、生成 BuildProfile 与工具夹具不进入 npm 包；
  二进制 HAR 也需检查实际成员，不能只检查 npm 源目录。
- 当前已有真实原生库和宿主构建、原生配置／持久化回归，以及独立安装验证；最终输入、产物和范围
  见[本批主控记录](../../artifacts/foundation-v2/native-image/verification.json)。
- 当前三端独立测试宿主已有原生身份清理与首次／冷启证据；2026-10-26 的[认证状态恢复续验](release-acceptance-20261026.md)补充了移动双端认证冷启范围，不改写早期 `.0` 批次。
- 上述身份协议证据不提供真实私有图片下载／解码、受控视图渲染、全部并发取消、旧生产安装覆盖升级或正式签名的完成声明。RC3 归档中的 Harmony 仍只有 URI 加身份清理 v2。当前开发源码已提交 controlled tokenView、原生 PixelMap 所有权与撤销实现（`e9793ea`），HAR／Production HAP 及 14 项端口用例通过；实际受控视图的设备显示／取消竞态仍需验证。鸿蒙发布健康链的独立图文显示验证不能替代这个 tokenView 的验收。

长期包源与独立 runner 按用户要求暂不部署；本机打包、临时消费者与构建验证继续进行。

## 本地验证入口

Node 24 下的公开包、安装后 SDK 消费者与可移植行为验证：

```sh
npm ci --ignore-scripts
npm run delivery:verify
```

平台专项分开运行，不在无 SDK 的 Node 快速 runner 中假装通过。Android 先按主工程的锁定
Gradle／Kotlin／JDK 17 工具链构建两个 library，复用默认 `~/.gradle`，再运行实际 provider／
transport Kotlin 合同测试。JDK 由 `JAVA_HOME`、`PATH` 或 `FOUNDATION_NATIVE_TEST_JAVA` 指定，
不依赖原作者的 Homebrew 路径：

```sh
node --test packages/foundation-native-image/android-host-contract.test.mjs
```

macOS／Xcode 平台运行实际 Foundation SDK 配置／旧 private spec 准入测试，以及启用的原 metadata 恢复回归：

```sh
node --test packages/foundation-native-image/tests/ios-native-configuration.test.mjs
FOUNDATION_IOS_METADATA_TESTS=1 node --test tests/native/mobile-host/metadata/ios-commit.test.mjs
```

这些测试中的 OS／Keychain／RN 替身及 native 源体切片各有明确范围；完整构建、设备图片渲染与
独立 runner 仍按相应验收层执行。历史失败日志与修复后日志一并保留。

## Image JS SDK

`@foundation/image` 提供 ImageService／ScopedImageLoader；`/native` 提供原生 adapter，
`/identity` 提供能力协商与身份 receipt 校验，`/FoundationImage` 提供组件及单份 token view 注册。
受控图片经 `loader` prop 注入，不另造 Core scope 类型或 React context。
React、RN 与 native-image 是可选 peer，纯 adapter 用户可只安装 JS 包；原生消费者仍须直接安装
原生包、完成 native 配置和 RN 注册。示例 App 的 node_modules 不再承担 SDK 测试工具链。

`npm run delivery:image-check` 从真实 tarball 安装 SDK／React 依赖，重跑实际组件和 native-adapter
端口回归，并通过全部公开子路径的下游类型检查；widget／native bridge 是显式测试端口，不能
替代设备渲染。早期 HTTP／Image SDK 切片的两个 SDK-only 消费者各通过同一套 55 项原行为测试；这是历史范围，不改作当前新测试数量，也不把重复运行相加。

</details>
