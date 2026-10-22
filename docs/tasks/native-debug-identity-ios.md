# iOS NativeDebug identity v2 实施与验收

本工作包实现冻结合同 `native-debug-identity-implementation-contract.md` 的 iOS 侧。它是下一批构建输入，不改变 B13r2 已冻结二进制的能力声明。

- [x] `FoundationDebug.mm` 导出完整 11 方法（含 Root 增补的 `clearIdentityHandoff`）；旧 camera/scan/reload API 保留。创建/下载资源登记、执行和 handoff 仅 internal host 可调用；identity lifecycle/旧数据清理可在发行配置使用。
- [x] `FoundationSession.mm` 把 `debugRegistry` 纳入原 Session exact schema、AES-GCM 密文、ThisDeviceOnly Keychain 和 pending-anchor → Keychain → committed-anchor 事务。读取验证 schema/域。Debug metadata 事务不 bump public fence、generation、revision、receipt/order。原 Network retired set 12000、Session 1MiB ciphertext 上限保留；Debug 写前按原 AES-GCM 28 byte 开销做总账本容量 preflight。
- [x] 新 `FoundationDebugIdentityRegistry.h` 是生产调用的纯策略与文件系统 helper，主机测试直接编译它；无第二份身份账本/明文 link 文件。records/session/stage/repair 有界且不淘汰历史回执。
- [x] 首次 registry bootstrap 先 module OS lock，再 Boot → Session 重新读取账本、完整 inventory、检查精确 legacy Keychain service。旧 registry 缺失不视作没有历史。未知 legacy、错误映射、损坏 journal、symlink/越界均拒绝。
- [x] session/stage/repair 先持久登记再由 shared producer 创建资源。namespace、未 completed 身份间 owner、全历史 stage/journal/quarantine 唯一性受约束；旧 completed namespace 可在 fresh realm 绑定。
- [x] beginCleanup 通过 RCTModuleRegistry 预取真实 FoundationNetwork provider。在 Session 事务内先持久 retiring，再仅捕获当时 owner 对应的真实 Task 对象引用；Session gate 释放后调用 native-only `cancelCapturedDebugOwnerTasks`。不等待长下载持有的 module lock，也不在稍后重新按 owner/requestId 查任务。Network map/retired/history/destination 的共享状态清理按对象相等保护；同 owner/requestId 已属于新对象时，不影响新任务。scan/reload 在 main 线程通过 Session gate 重读最新 plan，确认尚未 completed 后立即取消本地 map，期间不调用 Network、不等待 module lock。provider 不可用不会假装完成。旧 completed 重放不取消新 owner。
- [x] completeCleanup 首读 completed 直接返回；其他状态在取得 module OS lock 后重新通过 Boot/Session 读取最新 plan/registry，再 inventory/精确删盘/同步实际父目录，并保持 module lock 进入 Boot/Session 复核 plan digest/realm、保存 completed 后才释放。begin 的网络取消采用上述 Session-gated 对象捕获，网络取消本身在 gate 释放后执行；本地 scan/reload 单独 main→Session 线性化，不等待 module lock。绝不持 Session 等 module lock，也不将 Network finish/cancelScope 包在 Session gate 里，避免 Network finish 重入 Session。删除失败保持 retiring，可幂等重试。
- [x] 实际 executing realm 在执行前登记；同 realm 第二套 remote 被拒，旧已执行模块 cleanup 返回 `restart-required`，不写 completed。必须 attach 到新 native realm 后重放清理。
- [x] handoff 仅存在加密 Session 私有字段。native 计算完整 link UTF-8 SHA256，严格验证前缀/控制字符/长度/过期、登记 owner 和会话。成功 begin 在原 Session 同一事务捕获 restore-only escrow；candidate preCommit 仅匹配 ticket/generation/account 才 eligible；commit 再核对实际身份；consume 原子绑定新 owner/realm 并清 escrow，至多一次。switch/logout/expire/revoke/fail/新 ticket/错误身份/过期均不能返回旧 link。active prepare 幂等保留尚未消费的 eligible escrow。
- [x] `clearIdentityHandoff` 精确核对 identity/完整当前 fence/session/module/namespace/owner/digest，仅清匹配的加密 handoff；不删目录、不改变账号/public fence。null 幂等；新 digest 不匹配拒绝。completed 旧 target 使用完整当前 fence 可直接返回 cleared，不触及新身份 handoff。未知写结果由调用方保持 pending，禁止新 open，直到严格 cleared 回执确认。

## 已运行检查

```sh
FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS=1 node --test packages/foundation-native-debug/ios-identity.test.mjs
```

21/21 通过，0 skip。另启用原 `FOUNDATION_NATIVE_FENCED_TESTS=1` 的 Kotlin/Objective-C 真实 guard 和 FS/flock 回归，2/2 通过，0 skip。需要 macOS Xcode SDK、当前 iOS Pods/React public headers；默认全仓常规测试中显式 opt-in，防止把缺 SDK 环境包装成原生验收。

测试编译并执行生产 header 的 Objective-C++ 主机模型，使用隔离 temporary directory、真实文件/symlink/OS flock，覆盖 fresh anonymous0、wrong fence/数字 bool/exact 字段、namespace/owner、stage→repair 登记、same-realm restart、冷 realm 重放、旧 completed 回执与新 namespace 重绑、未知 legacy/坏 journal、删盘中断/重试与非目标文件保留、handoff 唯一消费/各种拒绝分支、容量/跨安装域拒绝。

跨进程反例实际运行两个独立 Objective-C++ 子进程：旧 complete 已读取 retiring plan 并等待 module flock；持锁进程完成旧清理、写 completed、让 B 用同 namespace/owner 重绑并写新 bytes；旧进程取锁后调用生产 `FDWithCurrentCleanupPlan` 重新读账本，completed 路径不删 B bytes。再执行生产 `FDCaptureOwnerObjects` / `FDRemoveExactObject` 的引用模型：捕获 A 真实对象后，将同 owner/requestId 的 map 值换成 B 对象；迟到取消仅作用 A 引用，不删除/取消 B 或无关对象。另一实际进程持 module flock 4.5 秒时，此引用捕获/取消模型仍在 1 秒内完成，证明它不依赖 module lock。

这些主机 JSON 账本和 Task cancellation spy 证明锁、策略与对象引用边界，不代表 iOS Keychain 事务、真实 socket 或摄像头取消。此前 16/16 缺锁内复核、17/17 begin 需等 module lock 的版本均已被本轮替代。另实际用 iOS arm64 simulator SDK 把 `FoundationDebug.mm`、`FoundationSession.mm`、`FoundationNetwork.mm` 编译为对象文件。

第 11 方法新增 3 项测试覆盖精确 clear/幂等/错误 owner/digest、旧 completed clear 不伤新身份 handoff、保存前失败与保存成功后 observer 丢失的隔离 FS 模型。此模型没有对生产 Keychain 做故障注入；真实 anchor/Keychain 中断仍属下列设备验收。

## 仍待 Root 下一批验收

- [ ] 本批新源码整体 A/I/H 构建与 JS caller 集成；跨文件业务接线由对应 owner 与 Root 验收。
- [ ] iOS 新二进制上的真实 ModuleRegistry、Keychain/anchor 故障恢复、扫码→下载→执行→native reload、冷启 Session/五域 ACK 顺序、真实 owner cancellation。
- [ ] 发行变体与物理设备；主机模型和 simulator SDK 对象编译不构成发行真机证据。
- [ ] 覆盖安装的受信 legacy 迁移。已存在 `foundation.secure.<bundleId>.debug-host` 任意 item 或未登记 debug 目录时会真实阻断；此包没有 reset、清数据或猜属主捷径。
- [ ] 本包未操作设备、未调用已有服务、未修改 Root Host/Boot/App/fixtures/services，也未把它升级为 C10/C23/Harmony 全部完成。
