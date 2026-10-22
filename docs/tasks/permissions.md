# B12 C16 首批权限 provider

本批仅 camera / qr-scan 核心能力。交付新共享 package 与 A/I/H 原生 provider；不代表 C16 整项完成。定位、相册、通知、麦克风等未支持，不能因共享状态枚举存在 limited 就声称相册权限已完成。已统一三端 scanner 授权调用；未改 A/I 注册、宿主、Boot、Config、Release 或可信 fixture。Harmony 新源码不适用历史 v6 runtime。

## 合同与状态

权威类型：packages/foundation-permissions/src/index.ts；native name FoundationPermissions。

- getStatus({protocolVersion:1,permission:'camera'}) → {permission:'camera',status,canRequest}。
- request({protocolVersion:1,permission:'camera',scene:'qr-scan',requestId,moduleId,sessionId}) → 同状态。
- cancel({requestId,moduleId,sessionId}) → boolean，精确 owner 不符 E_OWNER。
- openSettings({requestId,moduleId,sessionId}) → {opened:true}，平台失败拒绝。

ID 限制 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`。status：granted / not-determined / denied / blocked / restricted / limited / unavailable。blocked 表示当前需设置恢复，不等于永远不能授权。canRequest 为当前是否允许系统请求；granted/blocked/restricted/unavailable 不可 request。无法支持的参数明确失败，不当作 granted。

| 平台 | 状态来源及差异 |
| --- | --- |
| Android | checkSelfPermission、FEATURE_CAMERA_ANY、请求历史与 shouldShowRequestPermissionRationale。首次未请求 not-determined；已请求且无 rationale 推断 blocked；无 Activity 的查询不猜 blocked，返回 denied。Android 没有通用“永久拒绝”查询，本推断受外部 scanner 首次请求、策略/自动重置、备份历史影响，不是权限事实持久化；grant 每次实时读取。 |
| iOS | AVCaptureDevice.authorizationStatus：authorized/granted、notDetermined、denied/blocked、restricted；无 camera device 为 unavailable。相机没有 limited 状态。 |
| Harmony | API24 SDK 的 getSelfPermissionStatus(API20)：GRANTED、NOT_DETERMINED、DENIED(settings-only)/blocked、RESTRICTED、INVALID/unavailable；真实 supportedCameras 空为 unavailable。无需用 dialogShown 猜是否永久拒绝。 |

## 请求、设置与生命周期

请求必须前台：A LifecycleState.RESUMED + PermissionAwareActivity；I active UIApplication + 前台 scene 的 keyWindow/rootViewController；H HostLifecycle 具体 Ability 名称处于 foreground。缺上下文拒绝，不在后台偷偷授权。状态查询不要求前台。

原生跨本 provider 实例的 process 静态门禁保证一个系统权限 flight。取消仅结束本地 promise；OS 弹窗不保证可关闭，直到系统回调才释放门禁。旧 realm 销毁同步 closed fence，迟到结果不交付。Android Host 销毁取消 reply；没有后续 OS callback 时保守保留 busy 至进程退出，不伪造系统 UI 已结束。iOS 系统弹窗可使 app inactive、Android 可触发 pause，因此不以这种瞬态直接取消；Host/ModuleScope 退出应调用 cancel 或 dispose。

共享 PermissionProvider 的 getStatus/request/openSettings 全部单flight，getStatus 可传 owner（省略时生成 provider 内部查询 owner）；默认 60s 超时（可设1..120000ms）调用 native cancel，错误 E_TIMEOUT，迟到完成不二次交付；cancel/dispose 清 timer。provider.dispose 适合 realm/module 资源释放。独立 shared 测试使用受控 Promise 注入，仅证明共享逻辑，不是设备权限验收。

openSettings：Android ACTION_APPLICATION_DETAILS_SETTINGS 的 startActivity 成功意味着系统接受启动，无授权/返回完成保证；iOS UIApplicationOpenSettingsURLString completion 的 true 才返回 opened；Harmony 用公开 requestPermissionOnSetting 的当前 App 相机权限设置流程，成功完成才回 opened，拒绝/不满足条件 E_UNAVAILABLE。Harmony 此方法不是通用设置首页，已授权/未曾撤销时平台可拒绝；没有依赖 Huawei 专用 settings bundleName。API22 openPermissionOnSetting 仅用于 manual_settings，不适用 CAMERA，因此未误用。设置返回后必须调用 getStatus 重新读取，opened 不表示 granted。

近期 requestId 去重（A/H 上限1024，I批量上限1024），防调用方误重试；这是单realm防误用而非持久事务系统。第一方 JS owner 仅作资源归属，不宣称恶意 JS 沙箱。

## 注册、声明与整合门禁

A FoundationPermissionsPackage.kt 可由 Root 注册；无需额外 Activity/依赖，新 provider 使用已有 RN PermissionAwareActivity。CAMERA manifest 与 iOS NSCameraUsageDescription 由 Root 确认；缺 iOS 声明会明确拒绝避免系统 abort。I 新 FoundationPermissions.h/.mm 由 Root 加入实际 target/link AVFoundation。Harmony ArkTS/C++ 注册已落，复用已有 CAMERA 声明及 EntryAbility/ModulesAbility 场景，没有新增硬件授权。

三端 scanner 现已复用同一原生 broker 的相机授权入口：A FoundationPermissionBroker，I FoundationRequestCameraPermission，H FoundationPermissionBroker。只替换权限部分，解码、内部宿主 guard、会话和退出流程未改。宿主 SDK 接线仍由 Root 整合。对 OS 弹窗的显示、永久拒绝、设置返回、后台/销毁、相机缺失需真实设备补验；鸿蒙暂无设备。

## 编译与测试证据

2026-10-14：node --test packages/foundation-permissions/permissions.test.ts：4/4，覆盖 owner mismatch、重复请求、取消前尚未 dispatch、超时、busy、晚到 callback、dispose、实时状态重读、非法授权响应。strict TS ES2022 NodeNext noEmit 通过。

Android compileReleaseKotlin（JDK17 / arm64-v8a / internalHost）通过；修复 RN0.84 实际接口 ctx.currentActivity 后重编。iOS 使用真实工程 clang 参数 -fsyntax-only FoundationPermissions.mm：exit0，无 warning/error；这不是目标链接/设备运行。Harmony build-unsigned.sh 实际 ArkTS/CPP/HAP 构建通过；verify-artifact.py 结果在 apps/harmony/research/permissions/hap-validation.json。构建日志同目录 android-compile.log、ios-syntax.log、hap-build.log。HAP 无签名，不重发可信 fixture，deviceRun=false。

## API 依据

[Android 官方运行时权限](https://developer.android.com/training/permissions/requesting)说明运行时查询、rationale 与请求生命周期。[Apple AVCaptureDevice authorizationStatus](https://developer.apple.com/documentation/AVFoundation/AVCaptureDevice/authorizationStatus(for:))定义相机授权状态。本机 React Native PermissionAwareActivity/PermissionListener 与 iOS SDK AVFoundation/UIKit 声明用于实际编译。Harmony 使用本机 API24 @ohos.abilityAccessCtrl.d.ts 的 getSelfPermissionStatus、PermissionStatus、requestPermissionsFromUser、requestPermissionOnSetting；[OpenHarmony 官方访问控制 API](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-ability-kit/js-apis-abilityAccessCtrl.md)为公开语义来源。无商业/SaaS依赖，无 SDK 升级。


## Root 复核后修正与再次冻结

共享 getStatus/request/openSettings 统一 owner 操作终态机：并发 E_BUSY、默认60s超时、精确owner cancel、dispose立即拒绝；超时/取消释放本地操作槽，但不释放原生物理OS prompt gate。原生任务仍可能进行，新UI请求由原生broker拒绝busy。所有 native.cancel 从 Promise.resolve().then 调用，同步throw和异步reject均隔离，不产生timer/dispose未捕获异常。状态读取同样有超时/取消/迟到结果 fence；设置返回非精确 opened:true 对象拒绝。

Android broker 在主线程统一 PermissionAwareActivity 与 Scanner Activity 分支，只有 broker 调用系统授权；扫码结果委托回 broker，更新同一请求历史。绑定具体Activity与不重用requestCode，旧Activity/旧code结果不释放新flight。设置 startActivity 也占同processgate，异常明确 E_UNAVAILABLE，finally释放该同步启动操作的gate；不把 settings 停留时间伪装成系统权限prompt。取消/销毁不会强行释放未完成的系统权限prompt。

iOS scanner 与SDK均调用唯一 FoundationRequestCameraPermission，busy/前台/声明检查共用；settings与camera共享物理gate，原生settings也记录owner/reply，可取消且完成回调不再次交付。Harmony scanner与SDK同broker，settings同gate，cancel也覆盖settings，destroy拒绝旧reply；没有改扫码算法或启动正式模块行为。

修后测试为7项共享运行竞态+1项原生源码接线静态检查，8/8；静态检查不冒充OS弹窗故障运行。Android真实compileReleaseKotlin、iOS FoundationPermissions.mm与FoundationScannerViewController.mm真实clang语法、Harmony真实HAP再次通过，fix日志保存在apps/harmony/research/permissions。设备授权/设置返回/扫码互斥运行仍待验收。

## 内部诊断报告的请求完成语义

`PermissionsDiagnostics` 使用 `permissionRequestSettled` 表示 camera request promise 已无错误结算。它不证明本次显示过 OS 授权弹窗，也不证明用户进行了选择：已授权、blocked/restricted/unavailable 等状态可能直接返回。报告明确 `systemDialogShownClaim:false`；`systemDialogCompleted` 字段已移除，避免将 provider 调用完成冒充系统 UI 完成。实际弹窗展示与用户交互仍须 Root 另行采集原生运行证据。`settingsOpenedDoesNotMeanGranted:true` 继续适用，设置返回必须实时重读权限。
