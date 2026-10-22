# C10 原生会话 fencing：现状审计与实施任务

日期：2026-10-14。状态：原始审计与实施任务保留为历史记录；B10已新增共享v2、A/I专用原生账本和真实宿主/冷启动证据，见文末Root验收。生产认证与真实五域清理仍待，不表示整项C10完成。旧 `SecureSessionCoordinator` 仍明确标为 `single-process`。

## 结论与最小生产方案

不能直接把现有 `createSecureSessionStore()` 包一层 JS mutex 就用于跨 realm 恢复。最小生产方案是新增原生专用 `FoundationSession`（或 FoundationSecurity 的独立 session v2 API）：原生独占拥有 realm、原子保存完整加密会话记录、原生 OS 锁内比较 revision/fence、持久化“已失效且清理待完成”终态，再运行 JS/原生清理；全部清理成功和在线认证成功后才允许提交新凭证。

第一版限制为同安装、同应用的一名活动账户/环境、一个授权宿主 realm；其它进程只能通过同一原生协议竞争所有权，不能直接读写会话键。扩展/共享 Keychain access group 不默认开放。冷启动必须在线验证；离线只展示匿名壳。恢复/切换中崩溃允许要求重新登录，不以可用性为由恢复旧凭证。共享层与两端原生 fencing、下游请求门禁和故障验收全部通过后，才可移除 C10 的跨 realm 生产门禁。

## 已核对的实际源码

| 位置 | 当前实际行为 | 尚缺的保证 |
|---|---|---|
| `packages/foundation-session/src/restoration.ts` | `storeGuards`、`secureAdapters` 都是 WeakMap；以 JS 对象身份合并 owner/pending/poisoned。restore 在线 validate，TTL 和 refresh single-flight；切换先使内存 scope 失效 | 新 wrapper、新 JS realm、另一进程不共享 guard；native 晚到写不比较持久 generation。JS timeout/poison 不能取消已经进入 native 的写操作 |
| 同文件 `clean` / `transition` / refresh failure | 先执行清理 hooks，再写 anonymous tombstone；清理失败使本 realm poisoned，公共状态进入 error | 清理失败前磁盘仍可保存旧 token。新 realm 看不到 poisoned，可再次 restore 旧会话；因此“本进程 fail-closed”不是持久退出 |
| Android `FoundationSecurityModule.kt` | 每模块实例单线程 executor；AES-GCM，AAD 包含 package/namespace/key；密文在 `noBackupFilesDir/foundation-secure`；temp fsync 后 atomic move | 不同实例/进程没有共同 OS 锁或 CAS。`invalidate()` 调用 `queue.shutdown()`，已排队任务仍可能执行；generic read/write 无 bootId/realm/generation 检查。rename 后未同步父目录，session 新实现需补持久性边界 |
| iOS `FoundationSecurity.mm` | 每实例 serial methodQueue；service=`foundation.secure.<bundle>.<namespace>`，account=key；SecItemUpdate，不存在再 SecItemAdd；65536 字节上限 | Keychain 单次 update 不是跨调用 compare-and-swap；service 未绑定安装代次；无会话 owner、revision、pendingCleanup 或旧 realm 提交检查；当前源码没有 session invalidate fencing |
| Android `FoundationBootLedger.kt` / `FoundationBootPackage.kt`；iOS `FoundationBoot.mm` | 启动账本有真实 OS 锁、bootId、持久 revision、reload 预留新 bootId，旧 bootId 在 BootCurrent/current 检查拒绝 | 这是启动/发布健康账本，Security 不消费它；不能把 release generation 当 session generation。不得假设获取一次 bootId 后所有后续 secure 写都自动受保护 |
| iOS `FoundationBoot.mm` `BootService` | boot 专属 Keychain HMAC service 带磁盘安装随机后缀；marker 丢失而 ledger 仍在时，只在有界候选中验 HMAC 恢复相同 service；不接受无效账本为新安装 | 该机制只保护 boot 账本，不会清除或隔离 generic secure session 键。不要在 session 恢复时枚举旧安装 token 模仿 BootService 的恢复逻辑 |
| `FoundationAppInfo` 双端 | 安装 ID 位于不参与备份的 app 私有磁盘文件，有 OS 锁；iOS 标识非 Keychain | 可作安装归属显示与一致性检查，但公开 ID 不是秘密密钥；不能仅把它拼入明文 token 就声称卸载后不可恢复 |

特别要覆盖的失败序列：realm A 登录→A 写操作已进入 native 但 JS 超时→A 退出→realm B 重新 restore/登录→A 原生晚到写覆盖 B。另一个序列是 logout 清理 hook 失败→进程退出→新进程重新读取旧 token。当前单 realm 测试不能证明这两条被阻断。

## iOS 卸载与 Keychain 策略

Apple DTS 明确指出，卸载后 Keychain 的保留行为不能作为稳定的删除合同；若需要随卸载失效，应将 Keychain 秘密与磁盘随机密钥绑定。设计必须同时容忍系统保留和删除 Keychain 项，不能写“卸载必然清空 token”。[Apple DTS 原文](https://developer.apple.com/forums/thread/36442)。

当前 `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` 表达锁屏访问和设备迁移限制，不等于卸载清理策略。锁屏不可访问必须报告 blocked/unavailable，不可当 `errSecItemNotFound` 创建匿名新历史。[Apple 属性文档](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly)。

新 session 安装 material 使用原生随机32字节，独立保存在排除备份的私有文件，0600、nofollow、原子创建、文件和目录 fsync，不提供 JS 读取接口。iOS 在 Keychain 存储 AES-GCM 加密的 session envelope，解密必须依赖该安装 material；Keychain item 明确 `Synchronizable=false`、`WhenUnlockedThisDeviceOnly`、固定私有 access group 范围。安装 ID/hash 仅作 domain/AAD，不代替密钥。Android 继续依赖 Keystore 非导出密钥和 noBackup 密文，加入安装域及 session 协议域。

material 缺失而本安装 session 账本仍存在：blocked，不能静默生成新 material 覆盖旧记录。app 沙盒确实全新时创建新安装域，旧安装 Keychain item 不可解密、不用于自动登录；可对本应用专属旧 session service 做有界清理，但不能删除其它 namespace、Boot HMAC 或共享 access-group 凭证。凭证不进入 UserDefaults、普通 KV、诊断报告或日志。备份/恢复、卸载重装、覆盖安装是不同验收场景。

## 冻结前需实现的原生合同草案

协议 v2，所有身份由 native 限制为本 bundle/package，environment 从宿主编译/可信配置白名单选择。public metadata 不含 token，generation/revision 用 safe integer（超界 fail-closed）；随机 fence 不可预测但不代替 generation。最小接口如下，字段名称尚需 Root 与三端实现者确认后冻结：

```ts
type Fence = {
  installation: string; bootId: string; realmId: string;
  environment: string; generation: number; revision: number;
};
type PublicSession = {
  fence: Fence; accountId: string | null;
  phase: 'anonymous' | 'authenticated' | 'transitioning' | 'blocked';
  cleanupPending: boolean;
};
// 声明不是当前已有 NativeModules 能力。
interface FencedSessionNative {
  attach(input: { protocolVersion: 2; bootId: string }): Promise<PublicSession>;
  begin(input: { fence: Fence; operationId: string;
    intent: 'restore' | 'switch' | 'logout' | 'expire' | 'revoke';
    nextEnvironment: string }): Promise<{
      state: PublicSession; ticket: string;
      restoreCandidate?: SecretRecord; // 仅授权宿主内存，不进事件/日志
    }>;
  acknowledgeCleanup(input: { fence: Fence; ticket: string;
    completed: ('network'|'query'|'images'|'debug'|'storage')[] }): Promise<PublicSession>;
  commit(input: { fence: Fence; ticket: string; accountId: string | null;
    credentials: SessionSecrets | null }): Promise<PublicSession>;
  fail(input: { fence: Fence; ticket: string; reason: string }): Promise<PublicSession>;
  beginRefresh(input: { fence: Fence; operationId: string }): Promise<{ticket:string;state:PublicSession}>;
  commitRefresh(input: { fence: Fence; ticket: string; credentials: SessionSecrets }): Promise<PublicSession>;
  inspect(input: { fence: Fence }): Promise<PublicSession>;
}
```

`begin` 原子步骤：检查 installation/boot/realm/revision→generation+1→清空持久 credentials→记录 pendingCleanup 与固定旧账户/旧 generation/目标环境→落盘→返回 ticket。旧 refresh/result 从这一提交点起一律 stale。restore 的旧凭证只允许在同一原子操作中取出并返回当前授权宿主内存，不能仍作为磁盘 authenticated 状态存在。begin 后崩溃，重启只恢复清理事务并要求重新认证；不能恢复 candidate。退出失败不等同已彻底清理，但旧凭证不得再次被本地恢复。

`acknowledgeCleanup` 的每个 domain 必须绑定同一 ticket/fence。全部完成才可 commit；hook 超时/失败保持 blocked+pending，提供幂等 retryCleanup/resume 流程，不创建新事务覆盖目标。Storage domain 调用已实现的 ScopedStorage v2 pendingCleanup/resume，不能 reopen+clear 新 epoch。Network/Query/image/debug 的清理也必须拒绝迟到旧 generation 指令，避免清掉后来账户。

刷新使用同一 session generation、独立 revision 与 native 单在途 refresh ticket；不同 realm/进程不能各自旋转 refresh token。commitRefresh 要比较 ticket、revision、native owner、有效期，不能凭JS isCurrent。refresh 网络在锁外，失败先 native tombstone/generation++ 再清理；过期 ticket 只能转 blocked/anonymous，不能释放锁后让旧 refresh 回写。网络身份快照同时携带 generation 和刷新后的凭证 revision，不用图片账户 generation 表示 token 版本。

每次写入均在 native 自有 OS 锁内“重读→校验→原子保存”；不把 acquire/write/release 三步暴露给 JS 当事务。进程内串行加 OS 锁，同时支持重入检测、超时和进程死亡释放；锁里不等待 JS、网络、图片或 Query 清理。Boot 与 session 的锁顺序固定 boot→session；检查 bootId 与 session 持久提交之间不得发生无保护的 reload。实现可采用共享原生 boot/session gate，但必须实际接 `prepareReload`，不能只先读一次 Boot snapshot。invalidate 必须先同步标记旧 native context 无权提交，再异步取消剩余工作；临界区内已提交的操作以 durable receipt 为准，不允许用取消伪装未写入。

OS API 出错/JS超时后的状态可能未知；禁止盲重试 mutating call。operationId 与有界原生幂等 receipt 保存 public 结果摘要，重试返回同一事务结果；查询 inspect 判定 durable 状态。receipt 不保存凭证副本或完整输入。generic `FoundationSecurity.write/delete` 必须拒绝 reserved session namespace，禁止绕开 fencing API。

## 下游协调与生产门禁

- 当前 NativeNetwork owner 主要是 module/session。新增受认证请求的 session fence，原生发起前和完成回传前检查。已发送给服务器的请求无法撤回；强退出还需服务端 revoke/幂等控制。公开图片/匿名请求仍允许原有协议。
- NativeImage 私有请求使用同源 accountGeneration；setAccount 在 native 事务接收新 fence 后执行，拒绝旧 generation 清理和旧 token grant。Query 清理仅当前宿主 QueryClient，旧 realm 结果不能写入新 scope；debug 下载、路由和执行 ticket 同时失效。
- 默认必须在线验证 restore，凭证本地 TTL 使用绝对时间并检查时钟异常；UI ready 只能在原生 commit 返回且 fence 仍当前后发布。缺少任一必需原生能力明确 unsupported，不回退 single-process 假装生产模式。
- 环境切换是应用级唯一会话转换，必须清理旧环境并原子选择目标环境；不能为每个 environment 独立维护 active owner 后让两个旧身份同时可用。
- Harmony 安全存储与跨进程锁需同一合同；未完成 HUKS/原子 fencing 和设备矩阵前，能力声明 false，不把 JS 通过作为三端等价证明。

## 可执行任务清单与完成证据

| ID | 开发范围 / 输入 | 必须交付的验收 |
|---|---|---|
| SF-01 | 冻结 v2 TS/native schema、错误码及迁移策略；新增独立 foundation-session fenced adapter，不修改旧构造器协调语义 | malformed/overflow/错误scope/缺capability拒绝；事件和错误无秘密；old single-process用例继续通过 |
| SF-02 | Android 原生 session ledger，Keystore、安装域、OS锁、parent fsync、revision CAS、invalidate gate | 两原生实例与两进程相同revision仅一提交；旧队列写在reload后拒绝；杀进程释放锁，临界写中断后old/new完整记录 |
| SF-03 | iOS Keychain加密envelope、磁盘material、flock、SecItem错误分类、Boot gate | 两实例CAS，Keychain update/add冲突，锁屏错误不当notfound；旧context迟到拒绝；重装不恢复旧凭证；覆盖安装按策略保留 |
| SF-04 | begin/cleanup ACK/commit持久状态机和operation receipts；logout/expiry/revoke统一终态 | 每个提交边界kill/restart；hook永久失败后重启仍blocked；重复resume不清新账户；未知提交结果按operationId查询，不重复generation |
| SF-05 | native refresh ticket + production auth provider | 两realm/进程并发refresh只一个后端刷新；迟到成功/失败不能写回新账号；撤销/TTL/网络错误无旧token复活 |
| SF-06 | Network/Query/Image/Debug/Storage真实清理hook与应用级环境选择 | A任务待完成→切B→A迟到成功/失败均不入B；图片generation一致；cleanup部分成功后重启resume，Storage新epoch保留 |
| SF-07 | 旧generic会话键迁移与API封锁 | 旧键只显式在线重新认证后迁移；新写全部v2；reserved namespace不能generic write/delete；失败不恢复旧键fallback |
| SF-08 | 独立三端宿主诊断与进程故障脚本 | A/I真实设备或模拟器证据、Harmony编译及设备单列；token只测试服务内存，报告只公开代次/状态/代码/脱敏计数 |

SF-02/03 依赖 SF-01；SF-04 依赖原生持久 CAS；SF-05/06 接真实 provider；SF-07 在上线前强制完成。Root 可按平台分工并行开发，但 session/Boot gate 接口需先冻结以避免锁顺序冲突。

推荐验收顺序：现有 `node --test packages/foundation-session/*.test.ts` 回归→新增原生fenced adapter合同故障测试→Android两进程instrumentation与iOS双实例测试→宿主真实reload/kill与服务端延迟refresh→卸载重装/覆盖安装/锁屏/备份恢复矩阵。测试替身只能证明协议状态机，不可替代Keychain/Keystore和跨进程证据。本次未新增仅模拟CAS而冒充实现的测试；本文件不是C10完成勾选依据。

## SF-01 已落共享代码与最终 Native v2 binding（2026-10-14）

本节替代上文“合同草案”的方法拆分，作为下一批 A/I/H 原生对接合同。权威类型在 `packages/foundation-session/src/fenced-v2.ts`，旧 `restoration.ts` single-process 不修改、不作为 fallback。

NativeModules.FoundationSession 提供四个方法：

1. `getCapabilities({protocolVersion:2})` → 严格 `{protocolVersion:2,atomicFence:true,secureTombstone:true,operationReceipts:true}`；能力未实现在 native 返回 false，shared 拒绝启动。
2. `attach({protocolVersion:2,bootId,environment})` → `PublicSessionV2`。安装/realm 由当前原生上下文导出，只接受 Boot 已授权的宿主；不是给调用者任意抢占另一进程身份的 API。attach 不代表 authenticated restore 已完成。
3. `execute(SessionV2Request)` → `{receipt,restoreCandidate?,cleanupPrevious?}`。kind 为 begin、acknowledgeCleanup、commit、beginRefresh、commitRefresh、fail；均带 protocolVersion、唯一 operationId、完整 fence。只有 begin 直接响应可含内存 restoreCandidate；begin 必须提供 cleanupPrevious，重启后仍为持久 cleanup 事务的原始账户/代次目标，不可用当前 tombstone 的 null 账户替代。
4. `inspect({protocolVersion:2,bootId,environment,operationId})` → 对应该 operationId 的 `SessionReceipt`，绝不返回 token/candidate。执行超时/错误后 shared 只 inspect 一次，不重发 mutation。pending/inspect不可用进入 outcome-unknown，禁止授权。若 begin 已提交但 candidate 不再可取，只能重新认证，不能从旧磁盘秘密猜测恢复。

PublicSessionV2 精确字段：`fence{installation,bootId,realmId,environment,generation,revision}`、`accountId`、`phase`、`cleanupPending`、`expiresAt`。只有 authenticated 可含非null账户和有效期，其它phase必须两者null；authenticated/anonymous 不允许 cleanupPending。snapshot 是原生持久公开状态，应用仍必须通过 coordinator 的 isCurrent/getAuthorization 判断本 realm 已验证授权，不能仅凭 attach 快照展示已登录业务。

Receipt 精确字段：`operationId,status,code,state,ticket`。status=pending/committed/rejected；code=OK/STALE_FENCE/STORAGE_UNAVAILABLE/CLEANUP_REQUIRED/EXPIRED/CANCELLED。committed 必须 OK，rejected 不可 OK；ticket 字符串或 null。receipt 的公开 state 不含秘密。begin/ticket 的实际 OS CAS、持久 tombstone、域 ACK、可取消所有权与幂等状态，仍由未来原生实现提供，shared mock 不能证明这些保证。

共享实现 `FencedSessionCoordinator.create` → restore / switchAccount / logout / refresh / snapshot / subscribe / scope / isCurrent / getAuthorization / dispose。begin 返回持久 tombstone 后才运行 network/query/images/debug/storage 五个必需 hook；全部成功再 native ACK，再在线 validate，最后 native commit。刷新 shared single-flight；切换中旧 scope abort，迟到 refresh 不提交。TTL 使本地授权立即失效，并走原生 expire。共享错误码由 `SESSION_V2_ERRORS` 导出，不泄露 native 原始异常或 provider token。旧single-process能力继续存在但没有生产静默回退。

Storage 只提供 `scopedStorageResumeCleanup(resolveOptions)` **resume-only** 辅助，调用真实 ScopedStorage v2 的固定 pendingCleanup 恢复。宿主必须在 native session ticket 下持久安排首次 clearAccount 和域 receipt；不得把此辅助当成首次清理实现，也不能在重试里 open+clear（那会清到后来 epoch）。这一跨账本“首次清理持久安排”仍是 SF-04/SF-06 原生/宿主门禁。五个 hooks 本身都必须幂等，清理目标来自 cleanupPrevious；本版没有替原生声称事务协调已经完成。

验证：`node --test packages/foundation-session/*.test.ts` 26/26（新合同7项+旧19项）；新 src/test strict TypeScript noEmit 通过。新测试包括 begin/hook/ACK/auth/commit顺序、缺原子能力拒绝、hook失败不提交、未知mutation只inspect、refresh合并与切换后迟到拒绝、秘密字段/unsafe generation拒绝、dispose后迟到原生回复不授权。测试 native 是契约替身；未调用或实现 Keychain/Keystore/跨进程 CAS，没有新增 A/I/H 原生完成证据。后续还必须做真正 native operation receipt、清理事务恢复、环境切换和跨进程矩阵，SF-01共享交付不能替代 C10 整项验收。

## B10 Root 原生宿主与冷启动验收

2026-10-14。Root已完成 Android MainApplication 注册、iOS真实PBX目标注册/Swift链接与双端最终内部Release构建、安装。`SessionDiagnostics`仅在原生内部测试参数显式启用时执行，普通配置诊断不再触发合成会话写入。

- [x] 两端首次真实四方法诊断各22项通过：严格能力、当前boot、同fence唯一胜者、持久tombstone、五域未ACK禁止commit、operation重放不再返回candidate、inspect直接receipt、旧fence拒绝、错误与整数校验、blocked无凭证。
- [x] 两端实际写入合成authenticated测试会话后终止App进程，冷启动初始phase仍authenticated；安装域相同、boot变化、revision递增，随后各23项通过，包含一次性cold restore candidate。最终保留blocked/pendingCleanup，未留下有效测试授权。
- [x] 报告只含公开状态与检查结果；凭证仅存在原生加密账本与短期测试内存，未写入报告。Android隔离Instrumentation的加密/OS锁证据另行归档，不冒充生产宿主跨进程CAS。
- [ ] 这些是**nativeProtocolOnly / operatorACK**诊断：五域ACK由测试操作者提供，未证明真实Network/Query/Image/Debug/Storage已经清理；合成凭证未访问实际业务认证服务。
- [ ] reload旧原生实例竞态、完整跨进程状态机、256条receipt压力、每一提交点kill、iOS锁屏/重装/介质故障、应用级环境事务与生产认证门禁仍待。整项C10未完成。

证据：[Android冷启动](../../artifacts/p1-batch10-android-session-cold/report.json)、[iOS冷启动](../../artifacts/p1-batch10-ios-session-cold/report.json)、[杀进程前记录](../../artifacts/p1-batch10-session-cold-window/)、[Android最终构建](../../artifacts/p1-batch10-android-final-release.log)、[iOS最终构建](../../artifacts/p1-batch10-ios-final-release.log)、[二进制摘要](../../artifacts/p1-batch10-final-build.json)、[397项B10截点回归](../../artifacts/p1-batch10-foundation-verify.log)。诊断可复跑：`node packages/tooling/accept-mobile-diagnostics.mjs --platform android|ios --mode session --output artifacts/<unique-directory>`。

补充实际重启：两端正常诊断落blocked tombstone后再次终止并冷启动，初始phase均blocked，各22项再次通过，旧credentials未成为restore candidate。证据：`artifacts/p1-batch10-{android,ios}-session-blocked-cold/report.json`。
