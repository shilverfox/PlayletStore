# Durable Debug identity v2：源码实现与验收边界

本任务承接 C10/C23，复用现有 DebugSessionController、NativeModuleStorage 和 NativeSession。Android/shared 与 iOS 原生源码已经实现，真实新二进制的 Host/扫码/下载/执行/恢复验收仍由 Root 统一进行。历史 B13/B13r2 证据只对应各自保存的 source/input/binary 快照，不能重标为新增源码已通过设备验收。

完整输入、返回值、加密 ledger、容量、迁移和锁顺序以 [统一实施合同](native-debug-identity-implementation-contract.md) 为准。

## 实际实现

- `host-session-debug.ts` 提供完整 11 方法严格绑定：capabilities、prepare、register session/stage/repair、mark executing、begin/complete cleanup、register/consume/clear handoff。缺任一方法/capability、额外返回字段、错误身份或路径回执均失败关闭，不回退旧 clear-all。
- 每个持久 identity 的真实 controller 集合由同一 provider 管理。Host factory 与 DebugHost 必须共享这个实例；不能另建一个没有 controller 的清理 provider。
- Host preCommit 对认证与匿名身份都依次准备准确 Storage ledger、Image identity 和 Debug identity。旧 resource 的 captureFence 在账户变化后拒绝，刷新则返回本身份最新 revision。
- `DebugSessionController.beforeResolve` 在 session HTTP 前检查；beforeInstall 在 artifact HTTP/下载前登记 session/namespace/native owner；beforeExecute 在 execute 前持久记录真实 native realm。close 总是等待 mutationQueue，包括 namespace 尚未赋值的迟到 installer。
- `NativeModuleStorage.beforeCreateStage` 在 mkdir/下载前登记 `staging/modules-debug-v2-*`。新增 beforeCreateRepair 在修复 journal 写入和 quarantine move 前登记准确 `{journal,stage,target,quarantine}`，复用原 commitRepair 事务，不创建第二套安装状态机。
- handoff helper 在 reload 前持久登记已校验链接。native restore hook 只为同 installation/app/environment/account、准确 restore ticket/generation 且经过 authProvider validate 的 candidate 设置 escrow eligibility；原生 commit 后用新 fence 一次 consume，并绑定新 owner/realm。switch/logout/fail/过期/错账户/错 ticket 清除资格；不再消费旧全局 secure key。
- 显式退出或原生确认 reload 拒绝时，`clearHandoff(identity,captureFence,owner,handoff,signal)` 调第11 native方法，准确 fence/持久 owner/digest 确认后只撤销该 handoff。新 link 的不同 digest 拒绝旧 clear；已 null 和准确 completed 旧 receipt 幂等，不碰新身份。普通 unmount/reload accepted 不清；unknown 写结果保留 pending、阻止新 open，不能借账号 restore/fail 代替撤销。
- `SessionV2Error('restart-required')` 从 Debug receipt 经 sequential/default parallel coordinator 到 Host snapshot 保持为稳定公开码；仍按 cleanup failure 原生 fail，保持准确 cleanupPrevious 和 cleanupPending，不发 ACK。reload accepted 不能证明新 realm。
- 原生执行准入返回精确 `E_RESTART_REQUIRED` 时，beforeExecute 包装为现有 `DebugControllerError('reload-required')`，原 controller 保留专用 fresh realm 恢复状态；其他原生错误仍走普通失败，不能误执行或 ACK。
- Host 新增 beforeRestore admission：仅一次严格 native attach 后、任何 begin/tombstone 前调用，带 timeout/abort，传冻结 public state/fence。无业务 authProvider 的内部入口可诚实阻断已有认证状态，不先删除凭据再伪造匿名。

Android 的 `FoundationDebugIdentityRegistry.kt` 是实际 Session 使用的纯元数据策略；`FoundationDebugIdentityFilePolicy.kt` 是实际 native adapter 使用的路径/盘点/删盘实现。`FoundationSessionDebugIdentity.kt` 共享原 Boot→Session gate 和 AES ledger，`FoundationDebugIdentityCleanup.kt` 统一实际清理编排，`FoundationDebugIdentityFiles.kt` 适配原 ModuleStore OS lock 与 fsync。

iOS 在 `FoundationDebugIdentityRegistry.h`、`FoundationSession.mm`、`FoundationDebug.mm` 中实现同一协议，保留原 Keychain cipher+anchor 事务。平台实现和独立主机证据见 `artifacts/p1-native-debug-identity-ios-source.json`。

## 精确清理与并发

begin 首次只退休 Session pending.cleanupPrevious 的准确身份，先持久 retirement，再取消实际可达 Task。Android/iOS 的 NativeNetwork 内部 helper 在 Session gate 内只捕获对象引用，释放 gate 后取消这些对象；共享 task map 的 finish 保护实际对象相等。旧 owner/requestId 被新任务复用时，旧 snapshot 不能移除或取消新任务。scan/reload 在主线程持一次新的 Session gate 检查并取消，避免持 Session 再调用会重入它的 Network.finish。

begin 不等待 installer 正持有的 module lock，因此真实下载仍能被及时取消。跨进程不可达 Task 不声称已经取消。complete 必须取得原 ModuleStore OS lock，取得后重新读取最新 Session plan/registry，只删除已登记的准确 namespace、stage、repair/quarantine。缺失可重放，未知资源、坏 journal、symlink 或映射缺失均阻断。

complete 的删盘和最终 Session receipt 处于同一个 module 临界区（module→Boot→Session）。禁止 Session→等待 module。completed 首读直接返回；等锁前旧 retiring snapshot 不能用于删盘。用例覆盖另一进程在等锁期间完成并将同 namespace/owner 交给 B 后，旧 A 调用恢复不删除 B、不取消 B。

任一 executionRealm 等于当前可信 native realm 就返回 restart-required，保留 retiring。新 realm 才能完成 reconcile/ACK。已 completed 的旧 receipt 直接返回，不再以旧路径清盘，所以新身份可以复用同一个 QR namespace。

## 首次启动、迁移和安全水位

Session 新字段 debugRegistry 缺失只视为 null，不能视为已证明无历史。首次初始化在 module lock 下真实检查 installed/debug、pointers/debug、Debug staging/quarantine、所有修复 journal 和 legacy secure handoff。唯一可补空的旧身份是已证明 fresh registry、无历史且确为 pending.cleanupPrevious 的初代 anonymous generation0。

Android 旧 secure 文件名无法反解 namespace，未知 ciphertext 保守 migration-required；iOS 检查准确 legacy Debug Keychain service。不能清 key/metadata/installation 来换取成功。覆盖安装的显式可审计迁移仍待单独实现。

Android Debug 独立 Keystore digest/version floor 覆盖完整 registry：完整校验和容量 preflight→advance floor→原 Session AES atomic write→prune。普通 Session/Network write 也验证它，旧合法密文不能复活 retired/executed 状态；floor-first 文件写失败保持阻断。Network 原 12000 retired set 上限、独立 floor、Boot→Session gate 和 v2 认证合同保持。iOS 沿用原 whole-ledger Keychain cipher+anchor，保留总容量限制。

## 验证范围

Android 主机 tests 编译并调用实际 Kotlin registry、request parser、filesystem policy、cleanup choreography 和 task snapshot helper；真实临时文件、FileChannel module lock、目录 sync callback参与。原生 Boot/AES/Keystore 与 Android Context 适配由实际 SDK compile 检查，未声称在 JVM 上执行。shared caller 使用真实 QueryClient、coordinator、ScopedStorage、DebugSessionController、NativeModuleStorage 和文件/fcntl 锁；NativeSession/Debug/Network bridge 是明确的持久 producer 模型。

- [x] Android 完整 11 方法及真实精确路径清理源码。
- [x] iOS 完整 11 方法、21/21 原生生产策略/FS主机用例与 SDK 对象编译；DebugHost实际共享provider/controller的React调用方14/14，证据 `artifacts/p1-batch14-ios-debug-host-source.json`。
- [x] repair 预登记、restore escrow 与一次 consume helper、稳定 restart-required。
- [x] provider/Host/platform 真实共享调用方、默认/顺序 coordinator、修复事务与迟到 installer 用例。
- [x] 原 NativeNetwork v2 guard 回归与实际 Android SDK Kotlin compile。
- [ ] Root 正式 Boot/Query/DebugHost/shared provider 唯一实例接线及新的完整二进制。
- [ ] Android/iOS 新二进制 same realm 不 ACK / cold realm reconcile、真正扫码下载/执行/handoff、未知覆盖安装 metadata 阻断、全部写点 kill/reload、多进程及容量设备证据。
- [ ] 显式 legacy 安全迁移；当前只有诚实阻断。
- [ ] 鸿蒙等价 provider 和运行证据。

源码、主机测试和 SDK 编译不能独立解除 C10/C23 整项门禁。最终各项通过数、源码 hash 和日志保存在 `artifacts/p1-batch14-debug-identity-final-source.json`，正式 source freeze 后由 Root 保存下一批 runtime/binary/input 快照。
