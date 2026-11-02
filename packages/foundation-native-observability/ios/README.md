# iOS 原生诊断

默认关闭。`Bridge` 仅导出四个返回 JSON 字符串的 Promise：`getStatus()`、`readPending(1..32)`、`acknowledge(reportId)`、`clear()`。采集开关和原构建上下文只能由可信原生宿主配置；JS 不能启用采集或重绑定旧报告。

## 宿主接入

正常 RN autolink 使用默认 `Bridge`（依赖 `Core`、React-Core）。原生薄壳可仅引用 `FoundationNativeObservability/Core`。最低 iOS 15.1。

```objc
#import <FoundationNativeObservability/FoundationDiagnosticsHost.h>
NSError *error = nil;
BOOL enabled = [FoundationDiagnosticsHost configureEnabled:YES context:@{
  @"appId": @"com.example.app",
  @"hostVersion": @"1.0.0",
  @"runtimeId": @"ios:sha256:actual-runtime-id",
  @"releaseId": @"actual-release-id",
  @"buildId": @"actual-build-id"
} error:&error];
```

上例标识必须替换为实际构建/已激活发布信息，不从不可信远程输入构造。上下文必须恰好包含五个安全标识字段，每个 1..200 个 ASCII 字符。宿主应在启动早期、上下文可确认后配置；切换实际发布上下文时重新配置。`shutdown` 移除本 SDK 的 MetricKit subscriber，不删除待发送队列、不干涉其他 subscriber 或异常处理器。

SDK 读取当前 Mach-O UUID、架构、应用版本和构建号，仅登记宿主安装包内镜像的安全 basename；目录、加载地址不持久化。最多保存 16 个原上下文及每项 64 个镜像。旧报告按 OS 所报版本、构建号及主镜像 UUID 匹配，只有唯一原上下文才接收。未登记、历史淘汰或同一二进制对应多个无法区分的发布上下文时拒绝关联，绝不归到当前新版本。原生无法可靠确定的 OTA 发布归属因此可能被拒绝。

## MetricKit 默认来源

可信宿主启用后，使用真实 `MXMetricManagerSubscriber` 接收 `MXCrashDiagnostic` 和 `MXHangDiagnostic`，并读取 OS 保存的 pastDiagnosticPayloads。仅在内存解析 callStackTree 的 UUID 和 `offsetIntoBinaryTextSegment`；仅输出已登记镜像的最多 32 个相对偏移帧，以及有限异常类型、hang duration。MetricKit 由 OS 延迟、尽力投递，不保证每次崩溃/卡顿均到达；模拟器未投递不能算捕获通过。`capturedAt` 是 OS payload 窗口结束时间，不冒充精确崩溃时刻。无法提取已登记帧时使用 `framesUnavailable: os-no-stack`。

不会持久化 OS 原始 JSON、异常 message、URL、绝对路径、寄存器或内存内容。没有自定义 POSIX signal handler。配置/关闭只增删本 SDK subscriber。

## 可选 host-owned PLCrashReporter

宿主明确增加 `FoundationNativeObservability/PLCrashReporter`，其官方 CocoaPods 依赖精确为 **1.12.0**。默认 Core/Bridge 不引入该库。

```objc
#import <FoundationNativeObservability/FoundationDiagnosticsPLCrashAdapter.h>
// reporter 由可信宿主创建、强持有并按自身捕获与隐私策略启用。
[FoundationDiagnosticsPLCrashAdapter attachHostOwnedReporter:reporter
                               purgeAfterDurableAcceptance:YES];
NSDictionary *result = [FoundationDiagnosticsPLCrashAdapter consumePending];
```

适配器从不调用 `enableCrashReporter`、不安装/替换 Mach、BSD 或 NSException handler。宿主拥有启用与原处理器兼容责任；PLCrashReporter 自身启用可能改变处理器，不能将 SDK 的不改动保证扩大到宿主启用行为。attach 只弱引用 reporter，宿主需强持有。

**host-owned PLCrashReporter 的原生 raw spool 是独立宿主策略。** 该来源可能将原始报告写入自己的目录，不能宣称进程完全没有 raw 持久化。SDK 自有队列只保存白名单报告。适配器最多读取 1 MiB raw 到内存，以原版本/构建号/UUID 关联；只在规范化报告已持久化，且宿主明确 `purgeAfterDurableAcceptance:YES` 时清理 PL pending。关联失败、重复或存储失败保留 host spool，由宿主自行决策。`clear()` 清除 SDK 队列/关联历史，并不清除独立 PL spool；旧 spool 因时间 cutoff/epoch 不会复活到新 SDK 队列。

## 持久化与传输

SDK 队列位于 Application Support/FoundationNativeDiagnostics，目录0700、文件0600、排除备份，iOS 使用首次解锁后保护。生命周期文件锁拒绝并行写者；NOFOLLOW/owner/nlink 校验拒绝符号链接或硬链接队列。原子临时文件写入、fsync、rename、目录 fsync 后才确认接受/ACK；下次打开清理本 SDK 私有原子写入残片。损坏/不安全存储按 unavailable 拒绝，绝不静默清空。

队列 FIFO 最多32项，每个完整 `{context,diagnostic}` 不超过15360 UTF-8字节，总状态不超过512KiB；为保证有界可淘汰较旧报告，不承诺无限离线保留。ACK 在持久化删除后返回；缺失 ID 返回 false。clear 持久化递增 epoch 和时间 cutoff，清理所有 SDK 历史/报告/去重标记，再登记当前可信上下文；已排队或跨清理窗口的 MetricKit payload 拒绝接收。去重窗口256个报告标识，长期超出窗口仍需服务端幂等。

JS 使用 `@foundation/observability` 的 `createNativeDiagnosticsTransport`：验证白名单、保持原上下文，服务端返回真实 ACK 后才调用原生 acknowledge。禁用采集不会删除旧队列；账号清理必须显式调用 clear 并确认成功。

## 独立验证与范围

```sh
./tools/with-node24.sh node packages/foundation-native-observability/ios/tests/diagnostics-interop.mjs
```

该命令实际编译/执行 macOS Foundation 持久化模型并将输出送入共享 TS validator/transport，覆盖存储、边界和互操作，**不是实际 OS 事件捕获**。实际 iOS SDK compile、独立 probe 的 PL 原生崩溃和真实 MetricKit 投递需分别记录；没有实际投递的来源必须标明未验收。

官方依据：[MetricKit](https://developer.apple.com/documentation/metrickit)、[call stack JSON](https://developer.apple.com/documentation/metrickit/mxcallstacktree/jsonrepresentation())、[PLCrashReporter 1.12.0 源码与 MIT 许可](https://github.com/microsoft/plcrashreporter/tree/1.12.0)、[官方发布二进制](https://github.com/microsoft/plcrashreporter/releases/tag/1.12.0)。

选型说明：1.12.2 的官方发布 API 未提供二进制 assets，虽然对应 podspec 声明下载地址，不能据此认为产物可获取。本实现固定到已实际取得官方预编译 xcframework、与 CocoaPods Specs 一致的 1.12.0；升级须重新核验供应链及真实捕获。
