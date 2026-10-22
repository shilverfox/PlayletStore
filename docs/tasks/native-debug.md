# C20/C22 原生扫码与 RN 重载

第五批交付：沿用前一子 agent 已实现的原生模块，完成取消竞争修复和共享 TypeScript 适配。此文记录代码实现，真实相机扫码及双端重载验收由主 agent 汇总，不以 Node 测试替代。

## 冻结接口

`FoundationDebug.getCapabilities()` 返回 `{internalHost, scan, reload, cameraPermission}`。Android permission 为 granted/not-granted；iOS 为 granted/denied/restricted/not-determined。能力存在不表示用户已授权。

`scan({requestId,moduleId,sessionId})` 返回原始二维码字符串，最大 16384 字符。`cancel(ownerRequest)` 返回 boolean，`cancelScope({moduleId,sessionId})` 返回取消数量。`reload(ownerRequest)` 返回 `{accepted:true}`，仅表示命令接受，原生稍后调用 Android ReactHost.reload 或 iOS RCTTriggerReloadCommandListeners，不等于新 RN 环境启动成功。

所有执行方法要求内部宿主：Android `BuildConfig.FOUNDATION_INTERNAL_HOST`，iOS Info `FoundationInternalHost`。普通发行宿主拒绝，内部 Release 宿主可启用。只有扫描和重载入口，原生不解释或记录二维码 URL，也不放宽共享调试控制器的可信源/会话/制品校验。

## 原生实现

Android 使用 CameraX 1.4.2 camera2/lifecycle/view 及 ZXing core 3.5.3，仅识别 QR。FoundationScanActivity 非 exported；父模块启动前登记一次性许可，取消即撤销，避免 Activity 尚未创建时取消遗漏。权限拒绝、无相机、后台、用户返回及模块销毁终止；ImageProxy 每帧 finally 关闭，扫码结束解除相机用例。

iOS 使用 AVFoundation 原生 QR metadata 和全屏 ScannerViewController。权限询问、拒绝、无相机、后台、相机中断/错误均终止；停止采集在专用串行队列执行。宿主需提供 NSCameraUsageDescription 并将 h/mm 加入 target。

requestId 去重、moduleId/sessionId 所有者校验、终态保护防止迟到结果二次完成。重载仅前台可接受，接受后仍可在调度前取消；执行时再次检查前台。Android 原生日志只记录重载完成/失败/超时，不包含调试链接。最终重载成功还需宿主新运行实例证据。

## RN 接入

从 `packages/foundation-native-debug/src/index.ts` 导入 `createNativeDebug`，传入 `NativeModules.FoundationDebug` 和 `ModuleScope`。提供 `capabilities()`、`scan({signal?,timeoutMs?})`、`reload(...)`、`dispose()`。默认扫码 120 秒、重载请求 5 秒；scope 退出或 adapter dispose 会结束共享等待并向原生取消。scan 返回值直接传给 DebugSessionController.open；粘贴入口同样使用该控制器。

适配层没有 react-native 静态依赖；能力校验失败明确拒绝。错误只保留符合格式的错误码，不保留可能带 URL/token 的原生错误消息。调用方不得把 scan 原始值写入状态页或日志。

## 验证

`node --test packages/foundation-native-debug/debug.test.ts`：6 项通过，覆盖发行宿主禁用、scope 退出/迟到结果、预取消、原生错误脱敏与空 QR、dispose 幂等和多个 adapter 请求 ID 唯一性。

`node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck --typeRoots apps/mobile/node_modules/@types --types node packages/foundation-native-debug/src/index.ts` 通过。

待主验收：双端编译、相机实际输入识别、拒权/后台/取消、扫描到真实 debug API 安装执行、原生重载后的运行实例更替。鸿蒙没有本包原生实现；不得据此宣称三端扫码完成。

## 第五批宿主验收补充

Android/iOS内部Release均构建通过；源码默认发行禁用，Android默认构建实际显示internal/camera/reload均false。Android真实系统链接完成会话验证、加密暂存、原生reload、签名制品安装及Re.Pack本地执行，模块mount回调完成健康确认后显示active。相同进程PID2369，JS boot 3→4，是实际realm重建证据，不只是accepted ACK。

RN0.84默认URL的hostname仅识别HTTP/HTTPS，导致自定义scheme被提前拒绝；mobile入口先装`react-native-url-polyfill@4.0.0`。真实安装源码回归4项通过。依赖变化产生新runtime，旧会话被正确拒绝；重新生成绑定当前runtime的会话后成功。宿主仅显示有限失败阶段，不展示链接/token。

证据：[Androidactive View树](../../artifacts/p1-batch5-android-active.xml)、[发行门禁](../../artifacts/p1-batch5-android-public.xml)、[统一测试](../../artifacts/p1-batch5-foundation-verify.log)、[Android构建](../../artifacts/p1-batch5-android-release.log)、[iOS构建](../../artifacts/p1-batch5-ios-release.log)。相机输入、拒权/后台/取消、退出/切换/撤销/过期设备矩阵仍待；iOS系统打开确认尚未完成，模拟器无相机且当前缺Simulator GUI操作面，不将构建/ACK视为完整流程通过。
