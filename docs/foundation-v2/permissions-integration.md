# Permissions 公开包接入指南

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/permissions README](../../packages/foundation-permissions/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

Permissions 当前纳入 R27 的43包交付；整体清单见[整改入口](README.md)。以下系统交互记录来自历史第十六批22包截点，以 [candidate-r1 不可变包清单](../../artifacts/foundation-v2/permissions-delivery/packages-candidate-r1.json)及其实际构建、仓库外消费和独立审查为准：公开 SDK、三端原生库与主宿主接线已完成，Android／iOS 已通过下文限定的系统交互；Harmony 完整状态提取、物理弹窗竞争和原生版本升级验收仍待。

这里的“公开包”表示具有稳定入口、版本和交付白名单的消费契约。隔离包源的发布／读回验证已完成；长期包源和远端 runner 尚未部署，不表示这些坐标已经发布到公共 npm。

## 版本与安装

<!-- foundation-current-packages:start -->

| 包                               | 当前版本       | 用途                                                                                |
| -------------------------------- | -------------- | ----------------------------------------------------------------------------------- |
| `@foundation/permissions`        | `0.1.0-next.1` | ESM SDK、声明及 `PermissionProvider`，不依赖 RN 自动实现原生能力                    |
| `@foundation/native-permissions` | `0.1.0-next.1` | Android library、iOS Pod、Harmony HAR 源码；没有 JS 根入口                          |
| `@foundation/native-lifecycle`   | `0.1.0-next.1` | Harmony 必需的 canonical 生命周期与原生准入依赖；不是本权限库在 Android／iOS 的依赖 |

发布同一档案到自有包源后，可精确安装：

```sh
npm install --save-exact \
  @foundation/permissions@0.1.0-next.1 \
  @foundation/native-permissions@0.1.0-next.1 \
  --registry https://packages.your-company.example/
```

Harmony 还需安装 `@foundation/native-lifecycle@0.1.0-next.1`。本地验收可直接安装清单中对应的绝对 `.tgz` 路径，不使用 workspace／源码链接。SDK 的 native peer 为 optional，是为了纯 JS 测试与适配器消费；真实应用仍必须安装、编译并注册原生桥。

<!-- foundation-current-packages:end -->

原生代码变化必须重新构建应用。JS 热更新不能开启 Camera 变体、提升原生可用性或替换原生库。

## 协议与 SDK 使用

当前仅实现 `protocolVersion:1`、`permission:'camera'`、`scene:'qr-scan'`。不包括通知、相册、定位或麦克风权限；类型中的 `limited` 不能作为已实现相册权限的依据。

原生桥名为 `FoundationPermissions`，三端均注册以下四个异步方法：

| 方法           | 原生输入                                    | 返回与含义                                               |
| -------------- | ------------------------------------------- | -------------------------------------------------------- |
| `getStatus`    | `{protocolVersion:1, permission:'camera'}`  | `{permission,status,canRequest}`，读取当前状态           |
| `request`      | 上述协议字段，加 `scene:'qr-scan'` 和 owner | 权限状态或平台错误；前台、可用性和 OS 准入由原生决定     |
| `cancel`       | owner                                       | 是否取消该 owner 的逻辑等待，不表示系统弹窗关闭          |
| `openSettings` | owner                                       | `{opened:true}` 表示系统接受启动；不表示用户返回或已授权 |

owner 是 `{requestId,moduleId,sessionId}`，各字段须匹配 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`。它是取消归属标识，不是认证 Session 凭证，也不是针对恶意 JS 的隔离边界。

```ts
import { NativeModules } from "react-native";
import {
  PermissionProvider,
  type NativePermissions,
  type Request,
} from "@foundation/permissions";

const native = NativeModules.FoundationPermissions as
  | NativePermissions
  | undefined;
if (!native) throw Error("E_UNAVAILABLE");

// 同一个宿主 realm 共用一个 provider，不为每个业务模块重建一份。
const permissions = new PermissionProvider(native);
const current = await permissions.getStatus();

// 在用户发起扫码操作后，再按状态决定是否申请。
const request: Request = {
  protocolVersion: 1,
  permission: "camera",
  scene: "qr-scan",
  requestId: "scan-1",
  moduleId: "scanner",
  sessionId: "screen-1",
};
if (current.canRequest) await permissions.request(request);

// 宿主 realm 销毁时调用；并不强制关闭已经显示的系统 UI。
permissions.dispose();
```

`getStatus` 的 SDK owner 可省略，SDK 会生成状态查询标识；原生输入仍是表中协议。SDK 同时只允许一个逻辑操作，默认超时 60 秒，可配置为 1～120000 毫秒。`cancel`、超时和 `dispose` 抑制迟到投递并请求原生取消，但已启动的物理权限 UI 必须等对应系统回调释放锁。设置页启动的 gate 不等同覆盖用户在设置页停留的整个周期；Android 设置启动调用、iOS launch completion 和 Harmony 设置 API 的完成语义各自保留。应在真实前台恢复后重新查询状态。

SDK 本轮修复了延迟取消使用可变调用参数的问题：原生取消取操作保存的 owner 快照。状态校验、超时和取消测试不能替代系统弹窗验收。

## Android 接线

标准 RN CLI autolinking 使用 `org.foundation.permissions.FoundationPermissionsPackage` 的真实无参构造；不要再手工注册第二份。同一个原生 broker 供 RN 桥与原生扫码页使用。库不依赖宿主类名、Boot、Session、Lifecycle SDK 或 NativeStorage。

默认 `UNAVAILABLE`。相机宿主应在 `Application.onCreate()` 的 `super.onCreate()` 之后、RN 初始化或扫码查询之前，由可信原生构建策略配置：

```kotlin
FoundationPermissionBroker.configure(
  PermissionsHostConfiguration(CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY)
)
```

相关类型位于 `org.foundation.permissions`。正式禁用宿主保留默认值或显式配置 `UNAVAILABLE`；JS 没有配置入口。首次显式配置、首次可用性查询或无参 package 初始化会冻结策略。无参 package 采用已冻结的可信配置，不覆盖 Application 提前配置；重复相同配置允许，改变拒绝。

库的 manifest 不声明 CAMERA。启用宿主自己声明权限并按需要加入扫码实现；`SYSTEM_FEATURE_CAMERA_ANY` 仍检查真实设备特性。普通 Activity 的 `onRequestPermissionsResult` 须将同一 Activity 和 requestCode 交给 `FoundationPermissionBroker.complete(activity, requestCode)`；RN 的 `PermissionAwareActivity` listener 接回同一 broker。错误 Activity 或过期 requestCode 不能结算请求。

原 `foundation-permissions`／`camera-requested` SharedPreferences 标记保留。系统弹窗可能导致 Activity pause，pause 不等于取消。模块关闭后迟到回调不会恢复旧投递，但不额外保证已放弃 realm 的 Promise 一定结算。完整初始化与构建约束见 [Android 指南](../../packages/foundation-native-permissions/ANDROID.md)。

## iOS 接线

标准 autolinking 默认选择 `FoundationNativePermissions/Production`：同名桥的四个方法和公共原生 `FoundationRequestCameraPermission` 函数均有实现，但不编译 Camera 源码，也不声明 AVFoundation 依赖。

启用宿主只选择 `FoundationNativePermissions/Camera`，并提供 `NSCameraUsageDescription`。原生扫码页从公共头调用同一个函数，不复制第二份静态锁。Camera 保留主队列、应用 active、实际 UIWindowScene／key window／root view 准入，以及系统回调后的物理锁释放。

同一个静态 Pods 宿主若需 Debug／Release 为 Camera、Production 为禁用版本，应使用 `HostVariants` 和包内 `ios/configure-host-variants.rb`，在正常 RN `post_install` 后配置实际 build configurations。不要同时声明 Camera 和 Production 再依赖 `:configurations` 过滤，CocoaPods 可能合并它们的源码与框架要求。未选择宏、冲突变体或 Production aggregate 混入 AVFoundation 须失败。当前 HostVariants 验证范围是静态 Pods；不宣称已验证动态 `use_frameworks!`。

Production 权限实现自身不直接依赖 UIKit／AVFoundation，但 React-Core 可有独立的 UIKit 依赖。正式包还须独立排除宿主扫码页面及相机用途声明。完整 Pod 配置示例见 [iOS 指南](../../packages/foundation-native-permissions/IOS.md)。

## Harmony 接线与平台范围

HAR 的 OH 包名为 `@foundation/native-permissions`，必需依赖 `@foundation/native-lifecycle@0.1.0-next.1` 与外部 RNOH `0.84.4`。构建使用现有 SDK API24。启用 `SYSTEM_CAMERA` 的既有 `PermissionStatus` API 声明要求 API20；宿主 `compatibleSdkVersion=12` 是构建配置，不能据此宣称权限模块已支持或验证 OS12。后续 API23 模拟器以原始独立 HAP 验证了默认 getStatus 的 unavailable 显示与进程冷启；没有系统授权弹窗或 API12 运行证据。

通过正常 OHPM 安装对应 HAR。二进制消费者应为 RNOH 和 NativeLifecycle 提供明确的顶层版本／HAR override，不能照搬 HAR 内含开发路径的锁文件作为消费者依赖权威。ETS 注册一个 `FoundationPermissionsPackage`，C++ 注册一个 `foundation::permissions::PermissionsPackage` 并引用公开 `FoundationPermissionsPackage.h`。从原聚合工厂移除重复 metadata／factory；生命周期状态与 owner 逻辑只来自 canonical Lifecycle HAR。

原生可用性默认 `UNAVAILABLE`：

```ts
import {
  FoundationPermissionsConfiguration,
  PermissionCameraAvailability,
} from "@foundation/native-permissions";

// 在任何 RN 权限 factory 或原生 scanner 使用之前，由原生宿主决定。
FoundationPermissionsConfiguration.configure(
  PermissionCameraAvailability.SYSTEM_CAMERA,
);
```

首次成功配置或读取可用性即冻结；同值幂等，改变拒绝 `E_CONFIGURATION_FROZEN`，非法枚举拒绝 `E_INVALID_CONFIGURATION`。没有 JS setter，也没有 reset。仓库宿主在 package factories 和 internal scanner 注册前执行可信初始化，仅 `!FOUNDATION_PRODUCTION && DEBUG && FOUNDATION_INTERNAL_HOST` 开启相机。Production 和非 internal 构建禁用；禁用扫码能力查询也不应提前读取策略并冻结本应启用的配置。

在默认禁用状态，合法 `getStatus`／`request` 在 camera、access manager、前台判定和 UI 之前返回 unavailable；`openSettings` 校验 owner 后拒绝 `E_UNAVAILABLE`。不能返回 SDK 不接受的 `{opened:false}`。非法协议、owner、scene 或已销毁错误仍按合同拒绝。

本轮不是逐字节搬迁，除默认禁用／可信配置外，还明确修复了三项旧行为，并分别保留实际源码旧红、新绿证据：

1. 请求、设置与原生 scanner broker 采用 `HostLifecycle.capture(context)`，验证真实 context、当前 stage 和唯一 attached active page，同名的另一个 Ability 不能代替当前 owner。系统弹窗导致 inactive 后，不再拿旧 lease 否决合法 OS 完成回调。
2. 若取消／销毁先于派发微任务，不启动该 flight 的系统权限／设置 UI；已经派发的物理 UI 仍等待原系统回调释放 gate。
3. 同 module 的第二个 active request 在 history 和 owner 变更前返回 `E_BUSY`，不会覆盖第一个 flight。逻辑取消后可建立 replacement，旧 finally 不能清掉新 flight。

Production manifest 无 CAMERA 且原生策略禁用，HAR 仍保留系统 camera import。这不是物理移除相机代码的证据。独立 HAR 的进一步接线说明见 [Harmony 指南](../../packages/foundation-native-permissions/harmony/README.md)。

## 不能统一假定的三端行为

以下以合法输入并满足各端其它前置条件为前提，参数错误、关闭状态和 busy／前台错误仍按该端顺序处理。

| 场景                | Android 默认禁用                         | iOS Production                                  | Harmony UNAVAILABLE                     |
| ------------------- | ---------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| `getStatus`         | unavailable                              | unavailable                                     | unavailable，零 camera／access 查询     |
| `request`           | 前台等条件满足后返回 unavailable         | `E_UNAVAILABLE`                                 | unavailable，零 camera／access／UI      |
| `openSettings`      | 仍可启动应用详情设置                     | `E_UNAVAILABLE`                                 | `E_UNAVAILABLE`                         |
| `cancel` 无活跃操作 | false                                    | false                                           | false                                   |
| 禁用方式            | 原生冻结配置；通用权限 broker 代码仍编译 | 互斥原生源码变体，Production 不编译 Camera 实现 | 原生冻结配置；系统 camera import 仍存在 |

Android 的 denied 可依据系统 rationale 继续申请；iOS camera 拒绝、Harmony DENIED 映射为 blocked／设置路径。业务应使用返回的 `canRequest` 与平台状态，不自行把三端拒绝历史、设置完成时点或权限 UI 当作同一种行为。

## 当前验收与待办

| 验收层             | 已有证据与范围                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 22 包交付          | 不可变 tarball、白名单、声明与 API 基线；两个新包纳入交付图，隔离 registry 发布／读回通过；不是长期服务部署                                                                                            |
| SDK                | 实体安装后的行为与严格类型验证；公开 `Permissions/dist` source map 内容与档案字节核对；修复 owner 快照取消问题                                                                                         |
| 移动主宿主         | 实际完整 RN Android Debug／Production、iOS Release／Production 构建；检查重复类／符号、原生变体、manifest／用途声明、框架与 bundle 图                                                                  |
| 仓库外移动消费者   | 实体 npm 档案和已安装 CLI，真实 RN／React-Core 完整 Android、iOS 默认及可信 Camera 配置构建；单独记录接线差异，不能称 CLI 已内置 Permissions 选项                                                      |
| Harmony            | 实际 HAR、internal debug／Production HAP；公开 SDK base map；实体 npm → HAR → 二进制 OHPM 消费 HAP，源目录隔离后仍能构建，canonical Lifecycle 仅一份                                                   |
| ports／组件夹具    | 实码 Kotlin／ArkTS 生命周期、取消、物理锁与 native policy 回归；iOS 实际 Foundation 配受控 UIKit／AVFoundation，部分独立 CocoaPods 夹具使用 React-Core 声明 port。它们不替代上述完整 RN 构建或 OS 交互 |
| 实际 OS（Android） | API34 模拟器真实 RN／Hermes 四方法、默认不可用、真实拒绝／再次授权、设置往返、provider 销毁／重建及冷启通过；即时取消仅验证 SDK 派发前取消                                                             |
| 实际 OS（iOS）     | iOS26.5 默认／Camera 四阶段 XCTest 通过，61 条事件；四方法、实际原生 cancel、默认拒绝、设置与前后台、SDK 销毁／重建和冷启通过。Camera 实际为 unavailable，没有授权弹窗证据                             |
| 实际 OS（Harmony） | API23 原始独立 HAP、内嵌公开 SDK 与真实 NativePermissions 桥；默认 unavailable 显示和 PID 更换的冷启通过。截图第二行被状态栏部分遮挡，UITree 不暴露 RN Text，完整 JSON 自动提取仍未通过                |
| 尚待系统场景       | Harmony 完整状态提取、扫码竞争、弹窗期间取消、迟到结果和物理锁恢复；iOS 相机允许／拒绝与真机另验                                                                                                       |
| 原生版本升级       | **待验**：默认／Camera 配置切换不是原生库版本升级；尚无同 App、同数据的已交付版本 → 新版本验收                                                                                                         |
| 正式发布           | 构建产物不等于正式签名、商店审核、生产运行就绪或远端部署；本轮没有提升这些状态                                                                                                                         |

主要证据入口：

- [交付与独立审查](../../artifacts/foundation-v2/permissions-delivery/independent-review.json)。
- [移动完整构建与实体消费者](../../artifacts/foundation-v2/permissions-delivery/mobile/build-verification-r1.json)，[移动主宿主产品审查](../../artifacts/foundation-v2/permissions-delivery/independent-main-mobile-products-r1.json)。
- [Harmony 汇总](../../artifacts/foundation-v2/permissions-delivery/harmony/verification.json)，[仓库外真实依赖图审查](../../artifacts/foundation-v2/permissions-delivery/independent-external-harmony-r1.json)。
- [Android 默认模式运行](../../artifacts/foundation-v2/permissions-delivery/runtime/android/default-r2/runtime-report.json)，[相机模式运行](../../artifacts/foundation-v2/permissions-delivery/runtime/android/camera-r2/runtime-report.json)，[复跑工具](../../tools/runtime-acceptance/PERMISSIONS.md)。这两次使用冻结 Debug APK 和独立测试 JS；切换的是相同版本库的宿主策略，保留原应用数据。
- [Ruby 构建输入补充](../../artifacts/foundation-v2/permissions-delivery/runtime-inventory-followup/verification.json)：iOS helper 已计入后续 runtime 计算；此前实际构建显式记录了 helper 哈希，但没有使用修复后的 runtime 计算，不追记成重建通过。

后续补 OS 结果时，应关联实际安装产物、执行入口与哈希，分别记录哪些场景已验证、哪些受平台限制；不要将构建、受控 ports 或配置切换追记成系统权限或版本升级通过。

iOS 后续批次见[运行报告](../../artifacts/foundation-v2/permissions-ios-runtime/verification-r1.json)与[主控独立核验](../../artifacts/foundation-v2/permissions-ios-runtime/primary-independent-review.json)。默认／Camera 两个测试 app 各 91 个文件与原归档逐项比对，仅 main.jsbundle 变化，完整原生二进制保持原样；source map 中公开 SDK 与发布 dist 一致。HTTP 到达顺序不等于 JS sequence 顺序，按 realm 核验完整性。原仓库外消费工程已在此批审查后清理；旧交付批次的“保留供 iOS 使用”按当时事实保存。

Harmony 后续限定范围见[主控独立核验](../../artifacts/foundation-v2/permissions-harmony-runtime/primary-independent-review.json)。原 HAP、内嵌 source map、实际 Hermes／桥创建日志和两个 PID 均独立核对；相同截图本身不作为冷启证明。`canRequest=false` 有已核对 SDK 校验的源码推断支持，不冒充 OCR 精确提取。首次树解析失败记录保留；该结果不覆盖 request、cancel、openSettings 或系统弹窗。
