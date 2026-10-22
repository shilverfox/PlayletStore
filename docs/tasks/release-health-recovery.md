# B13 发布组合健康提交的进程中断验收

本项补充健康成功路径跨原生与共享账本的事务窗口。它与策略取消是独立领域，使用 `kind:healthy` 的真实 HealthCommitAuthority 证明；取消证明、旧宿主布尔健康标记和服务端单独 ACK 都不能替代。

## 实现与接入

`apps/mobile/src/foundation/release-health-probe.ts` 导出 `HealthProbeMode`、`healthProbeModes`、`createReleaseHealthProbe`。工厂参数是 `{authority, internalHost, mode, platform, signal, write}`；返回 `{authority,finish}`。ReleaseHost 将真实 native health authority 包装后传给 runtime 的 `healthCommit`，正常 markHealthy 完成后调用 finish。

- `native-first`：调用真实 prepare、读取并核对真实 pending 证明后暂停。共享账本仍保留 launching，还未写健康 marker。
- `shared-marker`：runtime 已写健康 current/marker，包装器在真实 ACK 之前暂停。
- `native-ack`：调用真实 ACK 并读取 acknowledged 证明后暂停；runtime 尚未清共享 marker。

每个窗口 20 秒，先原子输出 `staging/release-health-diagnostic-report.json`。报告包含协议 `health-commit-v1`、真实 proof/ticket、phase/mode/platform、时间和窗口；不合成 native proof，不代替真实 ACK。请求取消只结束本地等待，不清除 journal。

Android 使用 `foundation.releaseHealth`，iOS 使用 `-FoundationReleaseHealth`；仅原生 internalHost 构建转成 `foundationReleaseHealthProbe`。App 再次检查 internalHost 与枚举，经 Navigation/ModuleLab 传入 ReleaseHost 的 healthProbe。公开构建不会启用该探针。

## 外部验收工具

```sh
node packages/tooling/accept-release-health.mjs --platform android --mode native-first --output artifacts/p1-batch13-health-android-native-first
node packages/tooling/accept-release-health.mjs --platform ios --mode shared-marker --output artifacts/p1-batch13-health-ios-shared-marker
```

三种 mode 分别执行；Root 必须先构建安装 **B13 新宿主**，运行签名 A+B 并建立静止健康 baseline。工具严格要求原生账本存在 healthCommit 字段，旧 B12 schema 会失败。编译的 releaseFixture 必须 enabled，实际组合必须匹配其 scope/platform/runtime；服务访问凭证从当前本地诊断服务读取。

同一个外部进程完成以下过程，不依赖模型在 20 秒内再次调度工具：

1. 保存真实 baseline native boot/shared combo 原始文件及服务健康计数。
2. 停止应用，使用指定健康探针冷启。
3. 轮询新报告，验证精确 proof/marker/ticket 状态、fresh boot、同一 binary、失败计数与 generation。
4. 导出 cut 报告和两份原始账本；再次检查同一报告与有效窗口，立即外部 kill。
5. 不带任何 probe 参数冷启，等待共享 marker/launching 清除、当前完整 A+B 组合、原生本次冷启的新 launch acknowledged 证明。
6. 验证目标平台/发布/generation 的服务 healthy 计数确实增长，失败计数不增，maxGeneration 与 cut 保持一致；保存 raw 账本和截图。

工具没有 reset 参数，不覆盖旧输出，不删写 app 账本/密钥/水位，不改变服务发布渠道。模拟器进程控制可使用环境变量 `FOUNDATION_ADB`、`FOUNDATION_ANDROID_SERIAL`、`FOUNDATION_IOS_SIMULATOR` 指定。现场报告保留 `externalMacVerification:false`：导出的 HMAC/密封文件由真实应用原生读写校验，外部 CLI 不掌握设备密钥，不能声称外部独立验 MAC。

## 当前验收状态

- [x] 三个真实 authority 调用边界的探针代码与受保护参数路由。
- [x] 验收 CLI 的原始证据导出、同进程即时 kill、无探针冷启、服务增量及失败/水位校验。
- [x] 协议和探针单元测试：三窗口形状、取消域/旧 schema 拒绝、stale ACK/marker/失败/水位负例、外部操作顺序、服务缺失 ACK 拒绝、真实代理调用顺序及 abort。
- [ ] Root 完成新 health 协议的 ReleaseHost 接线与 B13 三端宿主构建。
- [ ] Android/iOS 三窗口实际进程 kill 与冷恢复运行证据。
- [ ] Harmony 对应原生 health journal 与设备恢复验收。

本任务执行期间未启动或杀死实际应用、未操作诊断服务；协议测试使用 mock authority/ledger/OS 接口，不能作为设备运行完成证据。B12 旧包的历史运行结果不能计入此 B13 验收。


## B13 Root 协议整合与鸿蒙原生进展

- 原生prepare在deadline内持久独立kind=healthy事实后清releasePending；共享current+marker→native精确ACK→共享clear。ACK保留到下一scoped begin；被打断不转为artifact failure。
- SDK同一ticket的healthy/failed/cancelled终态互斥，物理in-flight阶段不能被另一终态或显式reconcile抢写；不带真实pending proof的prepare不能成功。Root真实签名/封装FS运行21项通过，包括三窗口、并发冲突、缺proof、跨binary历史验证。
- 跨binary时仅恢复既往健康事实：历史signed host+release/artifact签名与实际installed inventory均需通过；当前prepare/beginLaunch仍验证当前runtime，绝不执行不兼容旧包。缺旧可信key/字节仍保留journal阻断，不静默重置。
- A/I原生SDK对象/实际Kotlin编译及调用方41项独立通过；B13完整新宿主和设备三窗口仍待。旧B12包没有该协议，不能沿用旧运行证据。
- 鸿蒙BootPolicy/BootCoordinator与C++注册已补同域隔离、精确scope/id/gen/origin boot、冷启动保留、ACK及单调STARTUP时钟deadline。实际API24 unsigned HAP编译成功；真实ETS源码+FS协调器主机回归通过，HUKS/flock/时钟端口为mock，不计设备运行。H当前正式发布consumer仍待接线，不能标三端C24/C25完成。

Root证据：`artifacts/p1-batch13-health-runtime.log`、`artifacts/p1-batch13-health-callers.log`、`artifacts/p1-batch13-native-boot/compile-evidence.json`、`artifacts/p1-batch13-harmony-boot-build.log`、`artifacts/p1-batch13-harmony-boot-journal.log`。统一开发中回归`artifacts/p1-batch13-inflight-unified.log`为598项597pass/1默认ADBskip；源码仍在接续变化，不是最终冻结门禁。


## B13r2 实际双端恢复验收（2026-10-15）

- [x] B13首次实际失败现场保留：native healthy pending/shared launching；NativeComboStorage schema遗漏由真实导出+真实FS/flock适配器复现，修复前红/后绿。修复版shared/native适配回归32/32。
- [x] B13r2双端完整新包覆盖安装，保持原数据：跨binary冷启恢复旧generation5已接受healthy事实，再正常拉取generation6组合。native恰+6写、shared恰+7写（旧marker/clear、新generation floor/candidate/ticket、marker/clear），旧已健康组合record保持、失败历史不增、不清水位。证据 artifacts/p1-batch13-r2-initial-recovery/report.json。
- [x] A/I三种真实进程中断窗口共6/6通过：native-first、shared-marker、native-ack。CLI在20秒真实窗口内先导出并复核账本，再实际外部杀进程，冷启看到新的完整A+B票据、精确nativeACK、shared marker/launching清空、maxGeneration6保留、无失败增长、服务端各新增本次healthy。证据 artifacts/p1-batch13-r2-{android,ios}-health-{native-first,shared-marker,native-ack}/report.json。
- [x] B13r2二进制/公开fixture/完整运行输入hash：artifacts/p1-batch13-r2-build-snapshot.json、p1-batch13-r2-binaries。后续B14原生Debug/outbox源码不借用本次二进制通过证据。
- [ ] 当前Host服务器health上报仍是内存一次，crash/offline可能漏报；durable healthy outbox已派独立开发，failed报送仍缺同等native精确终态journal。不能把本次恢复通过当完整结果可靠上报完成。
- [ ] Harmony v8含journal/provider真实编译与独立签名/库存/篡改/权限/备份检查通过，正式Host消费者未接线、无设备，不能授予H实际健康恢复通过。
