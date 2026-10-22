# Native Debug identity v2 冻结实施合同（Android / iOS 派工）

本文最初是 B13r2 源码冻结期间的派工合同，现由 Android/shared 与 iOS 各自实现。它规定下一 runtime 批次的统一语义；实际源码编译和主机用例证据见 `durable-debug-identity-v2.md`，仍不能代替真实二进制的端上验收。B13/B13r2 二进制只证明各自保存的 input 快照，不能覆盖后来新增的 Debug 源码。

## 独占文件与对接

- Android：新增 `FoundationDebugIdentityRegistry.kt`（纯 JSON 策略，可 JVM 测）、必要文件清理 helper；修改 `FoundationDebugModule.kt` 和 `FoundationSessionPackage.kt`。保留全部 NativeNetwork v2 接口、networkRetirements 和 floor 行为。
- iOS：新增同目录 `FoundationDebugIdentityRegistry.h`（inline 策略/导出声明，避免无谓 PBX 变更）；修改 `FoundationDebug.mm`、`FoundationSession.mm`。不修改 Root 的 Boot/ReleaseHost/HostContext/App/MainActivity/fixtures。
- shared/JS：由 HostSession agent 独占 `host-session-debug.ts`、DebugController hooks、NativeModuleStorage/repair hooks、HostSession 和对应 tests。iOS agent 不改这些。
- `apps/mobile/src/foundation/host-session-debug.ts` 现已提供下述完整 11 方法合同和 repair/handoff helper。不要自行改变字段名、状态或省略 unknown/legacy 门禁。

## Session 新字段、迁移和安全水位

Android Session JSON 顶层新增 `debugRegistry`；iOS FSCheckState 同名。旧 ledger 没字段时只内存补 null，**不能当作已证明没有 Debug 历史**。严格顶层 exact key 集合加入这个字段。不存在或 null registry 时，必须完成下述 legacy inventory，才能写初始 registry；已有安全 floor 却读出 null/旧 metadata 直接失败关闭，不能 bootstrap 覆盖。

```ts
type DebugRegistry = null | {
  schemaVersion: 2;
  records: DebugIdentityRecord[]; // <=256, identity key 唯一，不能静默淘汰
  handoffEscrow: null | HandoffEscrow;
};
type DebugIdentityRecord = {
  identity: {installation,appId,environment,accountId:null|string,generation};
  status: 'prepared'|'retiring'|'completed';
  sessions: DebugOwnedSession[]; // 每identity <=64
};
type DebugOwnedSession = {
  debugSessionId:string;
  moduleId:string;
  namespace:string; // 严格 debug/<debugSessionId>/<moduleId>
  owner:{moduleId:string,sessionId:string};
  creatorRealmId:string;
  executionRealmId:null|string;
  stages:string[]; // <=256，仅 staging/modules-debug-v2-<id>
  repairs:DebugRepair[]; // <=256
  handoff:null|{link:string,digest:string,expiresAt:number};
};
type DebugRepair = {
  journal:string; // journals/debug-v2-<unique-id>.json
  stage:string; // 必须已属于本 session.stages
  target:string; // installed/<namespace>/<64 lowercase sha256hex>
  quarantine:string; // quarantine/debug-v2-<与journal同id>
};
type HandoffEscrow = {
  sourceIdentity:DebugIdentityRecord['identity'];
  targetGeneration:number;
  restoreTicket:string;
  eligibleIdentity:null|DebugIdentityRecord['identity'];
  debugSessionId:string;
  moduleId:string;
  namespace:string;
  link:string;
  digest:string;
  expiresAt:number;
};
```

所有对象 exact 字段集；数字为非 bool、finite、安全非负整数；generation 可为初代 0；标识不为空、最长256、无控制字符。应用 ID 必须实际 binary appId，environment/installation 必须本 Session 安装域。metadata 不含 bearer/refresh token；link 仅保存在 Session 原生加密账本中，不出现在普通 receipt/log/诊断 dump。link 最大16384、digest为 native 计算的完整 link UTF-8 SHA256，expiresAt来自已验证 DebugSession 并须未过期。

Android新增独立 Keystore floor 域 `foundation.session.debug.registry.<app>.<installation>.<version>.<digest>`，digest覆盖完整 canonical debugRegistry（包括 handoff 私有数据）；最高版本唯一、旧版本清理；每次真实 Debug metadata 变更先做序列化容量 preflight，再 advance floor→写原 Session AES 密文→prune旧floor。read/普通Session write也验证 Debug floor，防旧合法密文让 retired/executed 状态复活。floor-first 后文件失败必须 blocked，不自动删floor恢复。

必须保留 `networkRetirements` 的 **12000上限**、完整 retired set digest、Android verifyNetworkFloor / advanceNetworkRetirementFloor 的 floor-first 顺序，不能把 Debug floor 混进 Network floor。debug floor绑定完整debug metadata，network floor只绑定原network retired set。原 Session总上限1048576字节、Android密文开销29字节前置preflight保留；超容量不先写floor。

iOS使用现有 FSSave Keychain cipher +文件anchor pending/committed事务，FSCheckState完整纳入debugRegistry；保留 `cipher.length<=FSLimit`、FSLoad anchor/hash验证、ThisDeviceOnly可访问性、Boot→Session锁，不能新增不受原事务保护的旁路账本。Debug变更不改 public SessionFence.revision/generation，不改操作 receipt/order；内部额外水位不暴露为Session revision。

## 准入与首次目标

prepareIdentity 必须完整 incoming fence==当前Session fence，并匹配本 app/installation/environment/generation。若 Session为active anonymous/authenticated，accountId也必须当前匹配且不cleanupPending、认证未过期；若为 transitioning，只允许 cleanup已ACK后的同代 candidate preCommit，account可以是经过Host authProvider验证的候选。该准备不是认证；commit仍由原NativeSession协议独立完成。

registerSession/registerStage/registerRepair/markExecuting/registerHandoff 只能 active identity +完整当前 fence；retiring/completed的identity一律拒绝。不能因匿名而跳过登记或清理。prepared身份重复prepare幂等；退休身份不能重新prepare。当前AppInfo安装ID不能代替NativeSession fence.installation。active身份重复prepare不得清掉已经属于该committed identity且未消费的eligible handoff；transfer判断只在transitioning preCommit路径执行。

第一次 beginCleanup 只能 current pending.cleanupPrevious exact identity；已有 retiring/completed receipt允许幂等重放。缺旧记录必须 migration-required。唯一特例：native已证明 fresh registry +无legacy +确为初代anonymous generation0的cleanupPrevious，可登记一个空的初代目标后立即retire；这必须真实写账本，不能JS判断空/noop ACK。

## 完整 bridge（严格返回对象）

下列 `Current={protocolVersion:2,identity,fence}`；`Owned=Current & {debugSessionId,moduleId,namespace}`。

```ts
getIdentityCapabilities({protocolVersion:2}) => {
  protocolVersion:2,durableIdentityCleanup:true,sessionFence:true,legacyInventory:true
}
prepareIdentity(Current) => {protocolVersion:2,identity,status:'prepared'}
registerIdentitySession(Owned & {owner}) => {
  protocolVersion:2,identity,debugSessionId,namespace,status:'registered'
}
registerIdentityStage(Owned & {stage}) => {
  protocolVersion:2,identity,debugSessionId,namespace,stage,status:'registered'
}
registerIdentityRepair(Owned & DebugRepair) => {
  protocolVersion:2,identity,debugSessionId,namespace,
  journal,stage,target,quarantine,status:'registered'
}
markIdentityExecuting(Owned) => {
  protocolVersion:2,identity,debugSessionId,namespace,status:'executing'
}
beginIdentityCleanup({protocolVersion:2,identity}) => {
  protocolVersion:2,identity,status:'pending'
}
completeIdentityCleanup({protocolVersion:2,identity}) => {
  protocolVersion:2,identity,status:'completed'|'restart-required'
}
registerIdentityHandoff(Owned & {owner,link,digest,expiresAt}) => {
  protocolVersion:2,identity,debugSessionId,namespace,status:'registered'
}
consumeIdentityHandoff(Current & {owner}) => {
  protocolVersion:2,identity,status:'consumed'|'empty',
  handoff:null|{debugSessionId,moduleId,namespace,link,digest,expiresAt}
}
clearIdentityHandoff(Owned & {owner,digest}) => {
  protocolVersion:2,identity,debugSessionId,namespace,status:'cleared'
}
```

Capability与receipt仅含上列字段，不额外加入internalHost等字段，按严格形状返回；原有 `getCapabilities()` scan/reload API保持不变。identity lifecycle/cleanup可在发行变体运行以处理旧数据；创建调试session/stage/repair/执行/handoff仅internalHost可用。错误码固定无URL/绝对路径/底层异常：`E_DEBUG_IDENTITY_UNAVAILABLE`、`E_DEBUG_MIGRATION_REQUIRED`、`E_STALE_FENCE`、`E_DEBUG_IDENTITY_RETIRED`、`E_DEBUG_OWNER`、`E_DEBUG_CAPACITY`、`E_RESTART_REQUIRED`、`E_INVALID_REQUEST`。

## 真实 producer、repair 与 namespace owner

原DebugSessionController状态机保留。beforeResolve先检查prepare，session验证后在artifact HTTP前registerSession；NativeModuleStorage beforeCreateStage先registerStage再mkdir/下载；commitRepair增加beforeCreateRepair回调，先登记完整DebugRepair再写journal或移动target/quarantine；markExecuting持久realm后才进入原execute。

同namespace、同native owner只能被一个未completed identity持有；completed之后允许新identity重绑二者，旧receipt必须零资源副作用返回。同session重复register必须 owner/creatorRealm/module/namespace一致。stage/journal/quarantine唯一ID不可跨identity复用。session不匹配、缺stage关联或target不是准确namespace+artifact SHA时拒绝，不猜属主。

旧owner completed且fresh realm确认后，可以把同QR的同namespace绑定新identity。旧 completed receipt重放必须直接completed，**不再次按旧namespace删盘**。不能永久拒绝同QR reload，也不能旧receipt清掉新代次。metadata receipt保存不淘汰，满则fail closed。

## 清理、锁顺序与 realm

beginCleanup在Boot→Session锁内先持久retiring，保持原Session fence/receipts不动；原生cancel准确登记owner的scan/reload/transfer。当前provider可达任务真实取消，跨进程后续登记/执行以持久retired与原Session fence阻断；不承诺强停他进程socket或撤销服务器副作用。

JS provider随后 await实际DebugSessionController.close；close已修复namespace未赋值时也等待mutationQueue，防install迟到。再completeCleanup：

1. Session锁内验证retired或completed；completed直接返回，不读/删旧namespace路径。
2. 释放 Session 后，为可达原生 Network owner 在一次新的 Session gate 下捕获实际 Task 对象引用，Session 释放后只取消这些对象，不能到取消时再按 owner/requestId 查询。Native Network finish 的共享 map/destination/history 变更须校验当前对象相等，防同 ID/owner 被新任务复用。scan/reload 在主线程自己进入新 Session gate，复核仍 retiring 后立即取消本地主线程映射；不在该 gate 内调用会再进入 Session 的 Network.finish。
3. complete 首读 completed 直接返回，不能再次访问旧 namespace 或取消新 owner。否则获取与 NativeModuleStorage 一致的 `foundation-modules` OS 锁（`foundation/locks/foundation-modules.lock`），**获得锁后重新读取 Session 最新 plan/registry**；若此时旧 record 已 completed，跳过资源 I/O。不能使用等锁前的旧 retiring snapshot。
4. 仍 retiring 时原生路径逐级拒绝 symlink/越界，删除准确 installed+pointer namespace、已登记 stage、repair journal/quarantine；缺失幂等，不能 clear 全部 debug/staging，sync 实际父目录。未知资源/关联错误阻断。保持 module 锁，重新 Boot→Session gate 复核并持久落 completed/restart-required，再释放 module；所有清理 finalizer 均须同序，否则另一个 finalizer 可在旧取消/删盘期间允许新 owner/namespace 重绑。

不能持 Session 锁等待 module 锁；合法顺序是 module→Boot→Session，与 installer 持 module 调预登记一致。begin 的实际 transfer 取消无需等待 module 锁，因 installer 可在下载期间持有它。跨进程不可达的旧 transfer 不能被虚构成已取消；complete 仍须取得真实 OS module 锁，锁超时继续 retiring/cleanupPending，重试或新 realm 后再 reconcile。模块锁下最新 plan 与 final receipt 的同一临界区覆盖旧 plan 等锁→另一进程完成并重绑→旧调用恢复的反例。

markExecuting永久记录该session真实native realm；同realm已执行其他debug session不能直接装第二套同名remote。任一owned session.executionRealmId==当前NativeSession realm，complete只返回restart-required，不落completed。reload的 `{accepted:true}` 不是realm已换；Root Host需显示恢复入口并保持cleanupPending。只有native attach观察到新realm之后重放准确旧cleanup，才可completed/五域ACK。

shared 接续必须把这个状态保留到 Host：新增稳定 `SessionV2Error('restart-required')`，Debug provider 将 native receipt restart-required 变为此错误，coordinator 不得统一吞成无法区分的 authentication-failed；它仍按 cleanup failure 写 native fail/保留原 cleanupPrevious，绝不ACK。Host snapshot 使用固定公开错误码并显示真实 native reload 恢复入口。该错误透传已在下一 runtime shared 源码与真实 coordinator/Host caller 用例中实现；B13 二进制仍不覆盖。

## legacy inventory 与无映射资源

初始化registry前在module锁下完整盘点 installed/debug、pointers/debug、`staging/modules-debug-*`、`quarantine/debug-*` 和repair journals；存在未知/遗失mapping、损坏journal、非标准子路径、symlink即migration-required。不能把未知历史绑定到当前用户，也不能clear-all。已有registry后，发现未登记的debug资源也阻断而不删除。

iOS精确检查Keychain service `foundation.secure.<bundleId>.debug-host`，存在任意legacy pending-link/last-digest即未迁移历史。Android旧foundation-secure文件名只有哈希，不可分类的enc不能假设不是Debug；无可审计证明时保守migration-required。新安装必须在其他opaque secure writer前bootstrap；覆盖安装需要单独受信迁移，此任务没有reset快捷路径。

## handoff 和 Session restore 的原子关联

registerHandoff须已验证session metadata、精确当前identity/fence；原生可内部复用registerSession规则，存入该session.handoff（加密私有），不写旧debug-host secure key。同pending session+同digest幂等，冲突拒绝。登记须发生在native reload请求前。

NativeSession成功begin在同一个原Session写事务内调用Debug transition hook，使用bump后的generation和本pending.ticket：

- intent==restore且source handoff属于准确cleanupPrevious：把唯一未过期handoff移入escrow，wipe旧session.handoff，escrow目标是本restore ticket/generation，eligibleIdentity先null。
- switch/logout/expire/revoke或fail：wipe该identity handoff/escrow，不能将旧用户link移交。
- 清理中断后新的begin恢复不得凭空授权旧escrow：新ticket或generation与旧escrow不一致则清掉旧escrow，不重新指派；若旧auth candidate已不再可验证，后续匿名prepare清掉不匹配escrow，要求重新扫码。

Host authProvider validate成功后才调用preCommit prepareIdentity。native prepare只在pending.intent==restore、ticket/generation匹配、source installation/app/environment/account均等于candidate时设置eligibleIdentity为准确candidate；匿名恢复仅允许source.accountId也是null。其他candidate或非restore清escrow。

NativeSession commit同事务复核eligibleIdentity等于实际committed identity，否则清escrow。commit失败/expired或后续fail不能让consume可用。consumeHandoff只active当前identity+exactfence、eligible完全匹配、未过期时返回link；原子绑定新的session owner/creatorRealm、删escrow（at-most-once，consume后进程死需重扫），普通receipt不含secret。其他情况返回empty或错误；不能返回旧全局key。

## 显式退出或确认 reload 拒绝后的 handoff 撤销

第 11 方法 clearIdentityHandoff 只供 internalHost 显式操作使用。输入完整当前 Session fence、准确 identity/session/module/namespace/native owner、64位小写 SHA256 digest；没有 link/expiry，也不修改 public fence/账号/namespace/其它 owner。prepared 分支完整匹配当前 active identity/fence、creatorRealm 和持久 owner；存在 handoff 时必须 digest 相同才清 null，不同 digest 阻断，防迟到的旧 clear 撤销后来保存的新 link。已 null 幂等 cleared。

completed 旧 record 可幂等 cleared，但仍要求输入完整 fence 等于当前 Session、同 app/installation/environment、准确旧 record/session/module/namespace/owner 和合法 digest。此分支不要求旧 account/generation/creatorRealm 等于当前值，且零 mutation，不触碰已重绑新身份的 handoff。未知旧 record、错 owner/namespace、旧 fence 不得伪成功。

shared helper 为 `clearHandoff(identity,captureFence,owner,handoff,signal)`，只挑取 session/module/namespace/digest；严格确认 cleared 回执后才 resolve，取消、timeout、桥接未知写结果均 reject。真实 DebugHost 只能在显式退出或原生明确拒绝 reload 时调用；正常 unmount、reload accepted 不清。物理 clear 未确认，UI 必须保留 pending 并阻止新 open，不能用 NativeSession.restore/logout/fail 或清账号来代替撤销。

## 可执行验收输入

两平台必须分别给出真实源码编译、生产guard的主机合同测试（明确不冒充设备），Root再做新的实际binary验收。最少覆盖：

1. fresh匿名0 bootstrap实盘无历史证明；legacy未知secure/stage/journal阻断。
2. 当前A的prepare→register→stage/repair预登记→execute realm先持久；wrong fence/owner/identity/namespace/path/capacity拒绝。
3. begin pending exact旧A→retire-first→本controller队列真实取消→精确清理；失败保持retiring。
4. 已执行same realm返回restart-required且不ACK；new realm冷重放完成。
5. old completed receipt→B同namespace重绑写数据→重放old不删B；不同account/generation不能共享old owner。
6. 每个pending/实际删盘/final receipt/floor-first中断恢复；旧合法密文重放不能回退retired/executed状态；保留Network retired floor与容量行为。
7. restore-only handoff transfer→auth validate/preCommit→native commit→consume一次；logout/switch/anonymous mismatch/expired/wrongticket/fail不返回旧link。
8. 显式 clear 精确 digest/owner/fence 和空重放；新 handoff 不能被旧 clear 抹掉；旧 completed clear 不碰新身份；拒绝/未知写结果保持 UI pending、不新 open。

核心C10/C23、发行变体和鸿蒙未覆盖项继续作为门禁，不因单端源码/主机模型完成而取消。
