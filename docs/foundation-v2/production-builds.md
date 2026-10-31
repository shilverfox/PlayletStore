# 正式构建与内部调试隔离

状态：2026-10-25，三端正式配置已实际构建并完成本轮范围的产物检查。本文说明现有完整宿主的构建边界；独立薄壳仍按 [Connectivity 接入](connectivity-integration.md)使用版本化依赖。长期包源及远端 runner 按用户要求暂不部署。

## 选择正确的构建入口

| 平台    | 内部兼容路径                            | 新增正式构建路径                                          | 正式 JS 入口                       |
| ------- | --------------------------------------- | --------------------------------------------------------- | ---------------------------------- |
| Android | 原 `debug`／`release`；包含内部扫码实现 | `production` build type，`assembleProduction`             | `apps/mobile/index.production.js`  |
| iOS     | 原 Debug／Release                       | `Boilerplate-Production` scheme、Production configuration | 同上                               |
| Harmony | 原 default product／target              | production product、entry@production、release mode        | `apps/harmony/index.production.js` |

旧 Release 名称不代表已经满足正式发行边界。新的正式配置排除内部扫码 UI、相机用途声明、调试深链及诊断资源，同时保留账号身份清理、Boot、网络、文件、安全存储和正式模块协议。没有删除历史调试数据的恢复与清理规则。

正式构建不是正式签名或商店发行验收：Android 未提供完整外部签名输入时生成 unsigned 包；iOS 当前使用模拟器且禁用签名；Harmony 当前只验 unsigned HAP。签名密钥与设备、发行门禁仍需独立配置和验收。

## JS 启动与业务配置

移动双端通过 [ProductionApp](../../apps/mobile/src/production/ProductionApp.tsx)进入 [BootHostRuntime](../../apps/mobile/src/foundation/BootHostRuntime.tsx)。集成者在 [host-config.ts](../../apps/mobile/src/production/host-config.ts)提供编译时信任的 HTTPS 服务、认证 provider、环境与实际构建身份。缺少配置时显示 `Host configuration required`，不回退到诊断服务；开发环境、错误平台 runtimeId、URL 凭证或 query/fragment 在业务 bootstrap 前拒绝。

该入口保留 Session 恢复、身份切换与 cleanup、业务 Query、配置及 App 升级服务。业务子树使用原有 `UpgradeBoundary`：升级服务初始化失败、准入关闭、进入后关闭及要求重启时阻断业务；真实 renderer 回归覆盖这些行为。Session identity 实现已与调试 controller 工厂分离：正式路径不导入 `DebugSessionController`；旧内部 wrapper 继续注入原工厂。未配置工厂的正式路径拒绝创建调试 controller，仍执行历史身份的清理与恢复。

内部默认配置单独留在 `BootHost.tsx`、`host-control-services.ts`，正式 runtime 不导入安装／配置／升级 fixture。正式 Re.Pack 配置固定为 [rspack.production.mjs](../../apps/mobile/rspack.production.mjs)，不登记旧 demo remote、诊断 runtime plugin 或内测入口。CLI 的 entry 参数确实会覆盖配置；原生正式构建同时锁定实际 entry 和 bundler config，不能只依赖某一项。

Harmony 的 [正式入口](../../apps/harmony/index.production.js)只装配 Boot 与正式 ReleasePreparation，不导入 NativeDiagnostics、资源演示或本地模块执行页面。集成者通过 [production-host-config.js](../../apps/harmony/production-host-config.js)提供信任配置及凭证 producer。未配置时保留明确状态，不宣称正式远端模块已经执行。鸿蒙原生完整执行／健康与全局回退仍按[协议待办](module-protocol-parity.md)单独验收。

`runtime-baseline.mjs` 现在显式支持独立 `production` 构建输入 profile，旧 `module-acceptance` 接口与历史签名产物保留。Production 基于实际源码、SDK dist/metadata、依赖锁、codegen、原生 `.inc`/实现、正式入口、原生 policy 资源与所选构建配置产生自己的 runtimeId；不能将旧 module-acceptance 身份复用成 Production 身份。

Android 每个真实变体运行 `generate<Variant>RuntimeCompatibilityAsset`，依赖该变体实际 BuildConfig、autolinking 和 codegen；`merge<Variant>Assets` 将最小 `assets/native-runtime-compatibility.json` 纳入打包输入。iOS 现有资源 phase 调用 `scripts/native-runtime-compatibility.sh`，读取真实 Xcode 配置与已安装 Pods lock，在 main bundle 写同名文件。两端 binary 只嵌八字段：schemaVersion、platform、engineId、bundleFormat、runtimeId、basePackageFingerprint、profile、runtimeScope；完整输入与设置日志保留在 `artifacts/foundation-v2/native-runtime-inputs/<platform>/<variant>/`。禁止将 descriptor 写回源码、从 installationFixture 取运行时身份或手填 runtimeId，避免自引用 hash。

```sh
# 实际 Production codegen / BuildConfig / descriptor / merged assets
ANDROID_HOME="$HOME/Library/Android/sdk" tools/with-node24.sh apps/mobile/android/gradlew \
  -p apps/mobile/android :app:mergeProductionAssets
```

The descriptor runtimeScope stays build-inputs and its full input report keeps deviceGate=false. engineId identifies the actual Hermes configuration, not a measured ABI. Production now uses the public @foundation/federation-build factory: actual ModuleFederationPluginV2 initialization, the single eager/strict Core host provider, and the same React/RN sharing contract. The entry is fixed to index.production.js, remotes is empty, and runtimePlugins is explicitly empty. No development remotes, loopback, unavailable-module stand-in or prefetch is introduced. Dynamic registration still belongs to the existing verified native-artifact and health chain.

Both actual Production bundles compile. packages/tooling/verify-production-federation.mjs executes the emitted MF runtime entry and Core provider in a JS VM, checks that the enhanced consumer receives the same Core constructor, and verifies empty remotes and no internal source/fallback. The RN application entry is deliberately withheld: this is JS-bootstrap evidence, not native-engine, signed-artifact execution, health, ABI or device qualification. The build-input descriptor does not replace those gates.

源码抽取后，库存已补入实际 host runtime 目录、三套 Android 源集、iOS 共享 `.inc`／脚本及独立能力原生源码。新构建的输入身份自然变化，旧 receipt 不能继续冒充当前构建证据；应重新构建模块与凭据，不修改历史签名／artifactId。现阶段是保守源码输入绑定，不是精确 ABI 或 Production runtimeId 的设备兼容证明。

## 平台原生边界

Android 把扫码 Activity、CameraX／ZXing、调试 URL scheme、CAMERA manifest 和 loopback 网络例外放在 internal 源集，仅供旧 debug/release。production 使用不可扫描的同名 adapter，保留公共模块与身份协议，网络和图片使用 HTTPS。production 拒绝内部开关和开发模式；部分签名输入会失败，不能自动使用开发签名。

iOS Production 使用独立 plist，排除内部 Debug／Scanner／camera permission 实现，改用保留身份协议的 Production binding。共享身份方法只维护一份 `.inc`；内部 Release 继续编译旧扫码实现。诊断字体通过配置专属 phase 复制，Production 不复制。构建前与环境加载后的 bundle wrapper 都校验正式入口，拒绝 internal YES、跳过 bundle、错误 plist／源码排除，以及旧 bundler 配置、附加 packager 参数、CLI／命令／bundle 名称覆盖。

Harmony 将扫码、本地模块加载和内部页面移出 main，正式目标使用独立 manifest、资源根和依赖白名单。实际 hvigor 模型接口选择依赖，生产依赖图不引入 ZXing；安装缓存中仍可保留内部包。正式页面和 Boot／Release owner 共用原生核心；Files 的旧命名空间清理接口保留。sourceRoots 是附加源根，不能用来排除 main；路由页必须遵守已验证的 ArkTS 解析路径。

三端基座的 Network／远程图片原生桥在新 Production 默认仅允许 HTTPS 传输。iOS 请求／下载／上传和远程图片共同使用编译策略；Harmony 请求／下载／上传读取实际 Production build flag，图片沿用原有更严格的检查。旧内部配置保留原行为，不据 ATS 或 manifest 单独推断底层传输安全。iOS 实际 SDK predicate 执行、Harmony 实际纯 ETS policy 执行及各自 R6 真实编译验证此差异；本轮未发起真实网络请求。

## 本地验证与证据

以下两组命令分别从仓库根目录执行：

```sh
# 配置 Node 24、JDK17、Android SDK；复用默认 ~/.gradle。
cd apps/mobile/android
./gradlew :app:assembleProduction
```

```sh
cd apps/mobile/ios
pod install
xcodebuild -workspace Boilerplate.xcworkspace \
  -scheme Boilerplate-Production -configuration Production \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath ../../../artifacts/ios-derived \
  CODE_SIGNING_ALLOWED=NO build
```

主工程使用根 `CLAUDE.md` 规定的固定 DerivedData；不要为验收另建 Pods／Gradle 缓存。Harmony 的正式构建脚本固定生成正式入口、校验 JS source map，并构建 production product 的 release HAP：

```sh
# 从仓库根执行，Node 24 在 PATH，已安装对应 DevEco SDK/JBR/ohpm。
npm ci --prefix apps/harmony
./apps/harmony/build-production.sh
```

多版本 Node 可通过 `FOUNDATION_NODE_BINARY` 指定 Node 24 的绝对可执行路径，DevEco 可通过 `DEVECO_CONTENTS` 配置。脚本使用 DevEco 自带 Node/JBR 跑 hvigor，Metro 使用 Node 24；共享 ohpm 缓存。生成 bundle 保留于 Git 忽略的 production 资源目录，HAP、日志、map 和摘要写入 `artifacts/harmony-production/<批次>/`。每次都重新生成该 bundle，不沿用旧内部入口。本轮 R6 已实际运行整条新脚本并成功，随后恢复 default 依赖并重建内部 HAP 验证保留路径。

source map 门禁可独立运行：

```sh
node tools/release-boundary/verify-js-graph.mjs ios \
  /absolute/actual/main.jsbundle.map /absolute/actual/main.jsbundle
```

该门禁验证实际 map 的模块集合，并输出 map／bundle SHA。它要求正式启动与恢复核心存在，拒绝本仓诊断、fixture、controller 和故障探针；不以空 bundle 通过。它不能替代原生链接输入、二进制 manifest、权限、签名、设备行为或秘密扫描。

- Android 最终 R5 APK、DEX／资源／manifest 与升级准入入口：[verification.json](../../artifacts/foundation-v2/production-boundary/android/verification.json)。R4 至 R5 仅 JS bundle 改变，原生字节相同。
- iOS 实际构建、link inputs、最终 plist、资源及 override 拒绝：[原构建](../../artifacts/foundation-v2/production-boundary/ios/verification.json)；升级准入及受控 CLI 修复后的[最终 R5 构建](../../artifacts/foundation-v2/production-boundary/ios/post-review-r5/verification.json)。
- Harmony 生产及旧 default 实际构建、依赖模型、manifest／ABC／资源：[verification.json](../../artifacts/foundation-v2/production-boundary/harmony/verification.json)。
- iOS 传输策略及新原生编译：[R6 证据](../../artifacts/foundation-v2/production-boundary/ios/post-review-r6/verification.json)；Harmony 策略及整条正式构建脚本：[R6 证据](../../artifacts/foundation-v2/production-boundary/harmony-r6/verification.json)。
- Session 分离的旧回归、生产恢复／清理及 controller 禁止场景：[verification.json](../../artifacts/foundation-v2/product-debug-boundary/session-runtime/verification.json)。
- 输入身份与真实 receipt 变更回归：[verification.json](../../artifacts/foundation-v2/production-boundary/runtime-inputs/verification.json)。旧 Harmony 完整 baseline 缺历史生成 graph 时仍明确失败，不伪造 graph 或签发 Production 身份。
- 整改前审计及证据限制：[发布边界审计](product-debug-boundary.md)。

现有 module-acceptance 三端 CI 不自动代表新增 Production 配置的正式发布门禁；SDK 快速 CI 只覆盖其已登记的可移植回归。Production 的独立 runner、设备、签名和发布流程仍待单独接入，按当前用户要求不部署。

本轮没有发布生产服务、安装运行新 Production 产物、重做所有旧完整应用验收或完成第三方维护者演练。编译、构建隔离与设备生命周期必须分别报告。
