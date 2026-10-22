# C12 网络状态 provider（独立工作包）

2026-10-14：共享实现与三端源码已完成；Android 编译、iOS 语法、Harmony unsigned HAP 构建通过。尚未获得设备网络切换/注销运行证据；A/I 尚由 Root 注册与链接。本项未修改 v5 历史制品或签名清单，当前新 HAP 不可使用 v5 runtime 指纹。

## 固定合同

NativeModules.FoundationConnectivity.getSnapshot({protocolVersion:1}) 与 FoundationConnectivity 事件返回相同精确对象：schemaVersion、realmId、sequence、connection、type、validated、expensive、constrained。权威 TS 定义见 packages/foundation-connectivity/src/index.ts。

connection 为 connected/disconnected/unknown；type 为 wifi/cellular/ethernet/vpn/other/none/unknown；validated 为 yes/no/unknown；后两项为 boolean 或 null。connected 只表示系统路径状态，validated=yes 也仅代表系统探测，不保证指定服务器可达。首次 OS 回调未到或权限/API 不可用时保持 unknown，不伪造在线。

| 平台 | 实际来源 | validated | expensive | constrained |
| --- | --- | --- | --- | --- |
| Android | ConnectivityManager 默认网络 callback | NET_CAPABILITY_VALIDATED | 非 NOT_METERED | null（未映射 Data Saver） |
| iOS | Network framework nw_path_monitor | unknown | nw_path_is_expensive | nw_path_is_constrained |
| Harmony | net.connection 默认 NetHandle + NetCapabilities | NET_CAPABILITY_VALIDATED，能力缺省 unknown | 非 NOT_METERED，缺省 null | null |

iOS 网络接口不能可靠辨认 VPN，返回 other，不猜测。Harmony 查询有异步 epoch，过时查询不覆盖新状态。A/H 网络 capability 不是流量收费账单。

## 订阅与生命周期

ConnectivityObserver 单 native 订阅先于初始快照；最多缓冲 128 个事件，快照后仅接纳同 realm 更大 sequence。旧 realm、重复/迟到 sequence 丢弃；不回放已被快照水位覆盖事件。多个 Host 观察者共享该订阅，立即重放当前状态；观察者异常隔离，unsubscribe 幂等。非法状态、桥接失败或 dispose 产生明确本地 closed 终态，不伪造 native 事件；移除 native listener 抛错仍关闭本地状态。

原生 module invalidate/__onDestroy__ 关闭 fence、注销 OS monitor；后台不承诺持续执行，恢复后以 OS 当前状态为准。Host 应把 observer.dispose 注册到自己的 ModuleScope/realm 生命周期，单个页面 unsubscribe 不销毁其他观察者。未绑定 App 宿主或自动重试 Network request。permitsPrefetch 仅在全部明确允许时返回 true；unknown/null 保守拒绝，因此当前 A/H 未提供 constrained 时不会自动预取。业务可按显式策略决定，禁止因网络恢复自动重发非幂等写请求。

## 注册和权限前置条件

- Android Root 注册 FoundationConnectivityPackage，并确认 ACCESS_NETWORK_STATE；本工作包未改 MainApplication/manifest。当前编译不证明权限与 runtime callback。
- iOS Root 将 FoundationConnectivity.h/.mm 加入实际 target，链接 Network framework；无需商业 SDK，无 Internet 探测 HTTP 服务。
- Harmony ArkTS FoundationPackage + C++ methodMap 已注册；Root 需确认 ohos.permission.GET_NETWORK_INFO。本工作包按范围限制未修改 module manifest。缺权限不能宣称功能可用，快照保持 unknown。
- 共享包没有 App 宿主接线、设备切网或后台运行验收；不改变既有 transport 上传/下载协议。

## 验证

- node --test packages/foundation-connectivity/connectivity.test.ts：4/4。覆盖 snapshot/event 竞争、旧 realm/sequence、初始化 unknown、同步订阅失败、快照失败、pending dispose、迟到事件、非法状态、观察者和 teardown 异常隔离。
- 严格 TS noEmit/strict ES2022 NodeNext：通过。
- compileReleaseKotlin（JDK17、arm64-v8a、internalHost=true）：通过。实际工程编译新 Kotlin 源码，但未注册设备运行。
- 使用真实 iOS 工程 clang 参数对 FoundationConnectivity.mm 执行 -fsyntax-only：0 error/0 warning；未把语法检查等同完整链接。
- DevEco build-unsigned.sh：通过；初次编译发现 networkCap 可缺省，已修为 unknown/null 分支后重新通过。
- verify-artifact.py：unsigned HAP 78,991,355 字节，SHA256 1c82965b39f359a8fa2b55b71195e623886ec3bd8e427b5ff931d727f4b32eb5；arm64-v8a/x86_64 与嵌入 bundle 存在。该制品仅构建证据，非可信 fixture 重发行。
- 构建日志：apps/harmony/research/connectivity/{android-compile.log,ios-syntax.log,hap-build.log}。iOS 空日志表示语法检查无输出，不代表设备成功。

## API 依据

Android 官方 [读取网络状态](https://developer.android.com/develop/connectivity/network-ops/reading-network-state) 定义 default network callback 与 VALIDATED/NOT_METERED。Apple 官方 [NWPathMonitor](https://developer.apple.com/documentation/Network/NWPathMonitor)、[isExpensive](https://developer.apple.com/documentation/network/nwpath/isexpensive)、[isConstrained](https://developer.apple.com/documentation/network/nwpath/isconstrained) 定义系统路径及策略标记。Harmony 以本机 API24 @ohos.net.connection.d.ts 的 getDefaultNet、getNetCapabilities、NetConnection register/unregister、NetCap/NetBearType 为编译依据；[OpenHarmony 官方 netmanager](https://github.com/openharmony/communication_netmanager_base/blob/master/README.md) 为基础组件来源。无 SaaS、HMS 或商业扫描/网络依赖。

## Root 复核修正

Android 所有 callback 进入同一 synchronized refresh/query/publication 临界区；读取 capabilities 后重查默认 Network 身份。默认网络仍存在但 capabilities 暂缺、查询/权限异常、查询期间默认网络改变，均发布新的 sequence + unknown/unknown/unknown/null，避免误报 disconnected 或保留旧 validated。真正默认网络为空才发布 disconnected。该策略不能消除 OS 返回后瞬间改变的现实窗口；后续 callback 更新状态，不把快照视作连接租约。

invalidate 先同步 closed fence，再 best-effort unregister，finally 必须执行 super.invalidate；重复销毁幂等，注销异常不会使 teardown 崩溃。iOS requiresConnection/其他非 satisfied、非 unsatisfied 状态映射 unknown；仅 unsatisfied 映射 disconnected。

修后 Android 实际 compileReleaseKotlin 与 iOS 实际 clang syntax 再次通过。新增两项原生**源码合同静态检查**验证 unknown 分支、二次身份读取和 teardown finally、iOS requiresConnection 映射；加上四项共享运行测试共 6/6。这不是注入真实 ConnectivityManager/NWPath OS 故障的设备测试；对应真实网络权限撤销、切网及注销异常仍待设备门禁。新增日志 android-compile-fix.log/ios-syntax-fix.log。

## Root B11注册、链接与设备观察

Root已注册A/I provider，补Android ACCESS_NETWORK_STATE、Harmony GET_NETWORK_INFO，iOS Network.framework实际App phase链接。首次完整链接暴露误挂Tests phase并已修复；重新生成制品、更新runtime trust再完整构建，未沿用旧iOS指纹。Host必需任务启动单一ConnectivityObserver并接dispose；ConnectivityDiagnostics只记录真实OS事件，有界128条。

实际iOS wifi/validated unknown与Android cellular/validated no读取已取得报告。Android settings 0/1/1→1/0/0及emulator radio home→unregistered均未产生disconnected，原失败报告保留；native确有更大sequence的connected更新，不能仅凭开关宣称offline。finally恢复settings0/1/1与radio home并读回。完整offline→online、注销/故障设备矩阵仍待，iOS观察不代表真实断网试验。CLI及证据范围见[网络验收](host-connectivity-acceptance.md)。报告只在事件/订阅时写，没有heartbeat；旧观察被stale拒绝是预期，重新启动core后立即读取。

Root最终只读复核：Android新core诊断完成后在同一CLI执行链立即调用observe-only，通过，证据`artifacts/p1-batch11-android-connectivity-final.log`及其独立run报告；iOS证据`artifacts/p1-batch11-ios-connectivity-cli.log`。这证明provider当前状态读取，不解除offline转换门禁。此前过期90s/300s观察被stale拒绝的报告保留，不修改时间戳过测。
