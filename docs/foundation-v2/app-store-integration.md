# AppStore 原生能力接入

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/native-app-store README](../../packages/foundation-native-app-store/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

`@foundation/native-app-store@0.1.0-next.1` 是 R27 的独立版本化交付包，负责打开原生宿主预先批准的分发目标。它包含 Android library、iOS Pod 和 Harmony HAR 源码；没有 JS 根入口。实际范围以[整改看板](remediation-status.md)为准：三端主构建、仓库外同一身份默认／可信配置构建，以及 Android 默认拒绝／冷启通过；真实商店打开、iOS／Harmony 系统调用和原生版本升级仍待。

第十九批只交付原生 opener；随后第 20 批将原来的 Upgrade／Config 校验器作为独立公开 SDK 交付，仍沿用唯一实现，见[新 SDK 接入](config-upgrade-integration.md)。原生打开能力不取得 Boot、Session、强制升级或模块准入权。`opened:true` 只表示系统接受打开，不表示页面可达、下载安装成功或升级限制已解除。

## 安装与初始化

将[所选 R27 冻结归档](../../releases/foundation-sdk-20261102-candidate-r27/release.json)中的对应包发布到组织包源后精确安装该版本；尚未部署长期服务，也没有宣称坐标已发布到公共 npm。Harmony 还必须安装唯一的 `@foundation/native-lifecycle@0.1.0-next.1` HAR 和已验证的 RNOH `0.84.4`。移动端沿用宿主正常 React Native 依赖，不能把测试端口引入产品。

默认目标为空。可信原生启动代码应在 RN package／module 创建前完成配置；首次配置、读取或模块初始化冻结进程配置。同值重复配置允许，改变拒绝 `E_CONFIGURATION_FROZEN`。输入和快照防御性复制，无 JS setter、reset 或远程任意 URL 授权。

| 平台    | 消费与配置入口                                                                                                                                | 宿主职责                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Android | 标准 RN autolink 的无参 `FoundationAppStorePackage()`；`FoundationAppStoreConfiguration.configure(AppStoreHostConfiguration(scope, targets))` | Application 初始化时提供编译批准的 catalog；不要再手工注册第二份                                  |
| iOS     | 标准 RN autolink／一个 `FoundationNativeAppStore` Pod；`FoundationConfigureAppStore`                                                          | 通过公开 `FoundationAppStoreHostConfiguration` 头提供 scope／targets；保留 UIApplication 生命周期 |
| Harmony | 正常 OHPM 安装二进制 HAR；ETS／C++ 各注册一个公开 package                                                                                     | 提供唯一 canonical Lifecycle、实际 context／stage／page 回调，再配置并创建模块                    |

完整接线见 [Android](../../packages/foundation-native-app-store/ANDROID.md)、[iOS](../../packages/foundation-native-app-store/IOS.md)、[Harmony](../../packages/foundation-native-app-store/harmony/README.md) 与[原生协议](../../packages/foundation-native-app-store/NATIVE-CONTRACT.md)。Harmony SDK24 对跨 HAR 接口的对象字面量有额外 ArkTS 限制；主宿主使用实现公开接口的数据类承载配置。不得仅凭 TypeScript 端口测试判断示例可在该工具链编译；仓库外真实消费必须另验。

迁移已有宿主时，移除旧类、旧工厂及方法表注册，只留下配置 adapter。Android／iOS 新库的核心打开与 URL 策略保留旧实现；Harmony 新增实际 context／stage／page 准入，取代仅比较 Ability 名称的判断。系统打开使应用进入后台后，不用旧前台 lease 否决已接受的回调。

## 请求与平台差异

桥名 `FoundationAppStore`，唯一方法 `openAppStore`。输入恰含八个字段：`protocolVersion:1`、`appId`、`binaryAppId`、`environment`、`platform`、`channel`、`targetId`、`uri`。原生独立核对实际安装身份、完整 scope、唯一目标和 URI；JS 通过校验也不能代替原生授权。

| 条件          | Android                                                    | iOS                               | Harmony                                       |
| ------------- | ---------------------------------------------------------- | --------------------------------- | --------------------------------------------- |
| 默认空配置    | 桥优先 `E_UNAVAILABLE`                                     | 合法输入 `E_UNSUPPORTED`          | 合法输入 `E_UNSUPPORTED`                      |
| public 目标   | 实际包名对应 Google Play，显式指定 Play 应用，无浏览器回退 | 保留既有 itunes 应用 ID 规则      | 尚未实现 AppGallery public 渠道               |
| internal 目标 | 预先批准的 HTTPS，无 query／userinfo／fragment             | 同左，保留平台解析规则            | 同左，仅支持 internal                         |
| 前台准入      | 有效 resumed Activity、实际应用所有权                      | 当前实现要求 UIApplication active | canonical Lifecycle 实际 context／stage／page |

非法参数、后台、busy、销毁与 OS 拒绝的顺序和错误码按各端合同保留，未宣称三端完全等价。进程 busy 的持续时间也不是用户停留商店的完整时长。没有取消已经开始的系统动作的保证。

Production 未有批准目标时保持空配置，不借用 internal 诊断地址。`example.invalid`／示例 HTTPS 仅用于配置与构建夹具，不能作为真实商店成功证据。

## 验证与排障

先检查安装包版本与物理身份，再检查配置是否早于首次模块创建、实际 binaryAppId 是否一致，最后核对目标和系统 handler。不要用放开目标白名单、JS 配置或浏览器回退消除错误。

仓库外移动四构建来自 R1；R1 在随后 Harmony 证据路径检查失败，R2 在误用静态符号检查时失败，二者保持 FAILED。H-only R3 完成最终默认／可信配置 HAP；最终组合不称同一次全平台成功。Android API34 使用原始默认 APK 与独立测试 JS，实际两次返回 `E_UNAVAILABLE`，不计作商店调用成功。

本批验证分别记录源码端口、独立库构建、主工程完整 RN 构建、冻结包外部消费与设备运行；一层通过不提升其他层状态。主工程四个移动构建与 Harmony internal／Production 已执行并通过独立复核，历史失败及受限范围保留；实际 HAP 的 ABC 检查将未消费旧缓存与真实模块分开。新增 `ci/Jenkinsfile.app-store` 只运行源码合同，不能代替三端原生构建、签名或 OS 商店验收；远端 runner 按用户要求暂不部署。

测试工具、一次性夹具和测试目标均不在 npm 发布白名单。JS Upgrade／Config 已在第 20 批单独公开交付；原生版本升级和真实发布渠道运行仍须独立验收。

本批证据入口：

- [主控交付验收](../../artifacts/foundation-v2/native-app-store/verification.json)、[冻结档案与本机包源](../../artifacts/foundation-v2/native-app-store/independent-candidate-distribution-r1.json)。
- [移动主构建独立审查](../../artifacts/foundation-v2/native-app-store/independent-main-mobile-r1.json)、[鸿蒙主构建独立审查](../../artifacts/foundation-v2/native-app-store/independent-main-harmony-r1.json)。
- [仓库外三端组合记录](../../artifacts/foundation-v2/native-app-store/external-consumers/verification-combined-r1.json)、[移动实际消费核验](../../artifacts/foundation-v2/native-app-store/primary-external-mobile-review-r1.json)、[鸿蒙实际消费核验](../../artifacts/foundation-v2/native-app-store/primary-external-harmony-review-r1.json)。
- [Android 默认拒绝与冷启独立核验](../../artifacts/foundation-v2/native-app-store/primary-android-default-runtime-review-r1.json)。

复跑构建入口和历史工具修复范围见[AppStore 验证工具](../../tools/runtime-acceptance/APP-STORE.md)。正式包不包含这些工具或测试页面。
