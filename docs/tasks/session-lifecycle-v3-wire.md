# B15b Session lifecycle v3：核心 wire 与内部 schema

状态：**Root 已接受核心取舍，Android/iOS peer 已收敛，本轮核心文档快照冻结；完整 v3 合同与实现未完成。** Storage exact wire/分区预算、各域 producer 子合同仍待后续评审冻结，文件中的相关类型是待评审提案，不能按整套能力已完备实施。核心范围是 Session v2/v3 兼容、Current/Candidate/PendingCleanup、native confirmation/ACK、generation-only history、私有 head/迁移权威与 legacy Network composite purpose；Storage 有界 lease 原则已接受，但不等于完整 Storage 子合同获批。

本轮仅改文档；B15a source/runtime/native/fixtures 保持冻结。唯一字段定义见 [session-lifecycle-v3-wire.ts](../contracts/session-lifecycle-v3-wire.ts)，它是类型声明，未创建 NativeBinding、nativefake 或 cleanup 实现。上位设计见 [身份长期生命周期合同](session-identity-retention-v3-contract.md)。

## 1. 最小兼容方案

| 层                           | 决定                                                                                                                                    | 明确拒绝路径                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Session public v2            | 保留 `getCapabilities({protocolVersion:2})`、`attach`、`execute`、`inspect` 和现有 PublicSession/Receipt exact 形状                     | 不把 lifecycle 字段加进旧回执；`inspect` 仍只是 operation receipt 查询，不是 state peek                            |
| Session lifecycle v3         | 新增具名 `getLifecycleCapabilitiesV3`、`ensureLifecycleV3`、`prepareCandidateV3`、`acknowledgeCleanupV3`、`inspectLifecycleOperationV3` | 能力或任一域缺失即 unsupported/blocked，不用旧接口补成功                                                           |
| 已 enrollment 的内部 schema3 | v2 begin/commit/refresh/fail 仍用原请求形状，但必须经过 v3 lifecycle hooks；v2 commit 必须匹配新 candidate 授权                         | v2 `execute(kind:'acknowledgeCleanup')` **bridge reject `E_LIFECYCLE_V3_REQUIRED`，零写入**；不扩充旧 Receipt.code |
| 四个 native 域               | 新 `getLifecycleCapabilitiesV3({protocolVersion:3})` 返回本域 domain；生命周期方法 exact 类型统一                                       | managed v3 域不接收旧 v1/v2 producer/cleanup 作为新权威；diagnostic-services 不获得 coverage                       |
| 内部磁盘版本                 | 顶层显式 schema/formatVersion=3；Session 含 lifecycle，Debug/Network 头受同一 Session durable transaction 保护；Image/Storage 独立 head | 未升级 loader 对 schema3 fail closed；不得回写 schema2、重置 floor、清盘再 bootstrap                               |

Session 和各域同名 `getLifecycleCapabilitiesV3` 位于各自 NativeModule，不重载旧 `getCapabilities`。Session capability 中 `publicSessionProtocol:2` 显式说明共存。四域能力、可恢复提交、producer gate 和 native lease 未全部就绪时，不得先公布“完整 v3 ready”。`ensureLifecycleV3` 可返回有精确 reason 的 blocked；只有 `ready + 四域完整 enrollment` 可开始正式恢复流程。

API 成功响应 echo 请求完整 public context；credentials 是唯一明确不 echo 的敏感请求字段。所有对象 exact keys，省略字段只能发生在类型明确写 `?` 的位置。回执的 fence 必须等于该次请求，而不是响应时偷换新 fence。await 后 current identity/boot/realm 不变且 revision 仅单调增加时，可接受已发生的持久事实；下一操作必须重新 capture 最新 full fence。身份/代次/realm 改变或取消不能把历史回执作为新操作授权。

## 2. 三类授权上下文不能混用

| 上下文               | exact 字段                                                    | 原生接受条件                                                                                                                                   | 可做的操作                                               |
| -------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `CurrentV3`          | `protocolVersion,identity,fence`                              | public phase 为 anonymous/authenticated、非 cleanupPending；identity 精确匹配当前公开账户，generation 等于 fence；认证未过期                   | 当前域 admit；真正 producer、Storage lease 的前置权威    |
| `CandidateContextV3` | `protocolVersion,identity,currentFence,transitionTicket`      | transitioning，准确 pending 已 native ACK；target generation 等于当前 fence；匹配 native-private candidate authorization                       | 仅候选域 admit；不能下载、执行、读取私有图片或写业务数据 |
| `PendingCleanupV3`   | `protocolVersion,previousIdentity,currentFence,cleanupTicket` | ticket 等于当前原生 transition pending；previousIdentity 从其 cleanupPrevious 派生；generation **小于**当前 fence generation；fence 全字段匹配 | 旧身份域 cleanup、四域 native confirm、Session ACK       |

例如 A.gen12 → switch 的清理代 gen13：输入旧 `previousIdentity=A.gen12` 与当前 `currentFence.gen13` 是合法组合。伪造 B.gen12、当前临时 accountId=null/gen13、旧 fence.gen12 都不能替代它。首次匿名 bootstrap 同样接受旧 accountId=null/gen0，不要求旧身份必须 authenticated。

原生字段映射保持清楚：Android pending transition 由 `kind='transition'`、`ticket`、`ownerBoot/ownerRealm`、`cleanupPrevious`、`acknowledged`、`intent` 表达；iOS 现有 exact pending 是 `ticket,intent,cleanupPrevious,acked,bootId,realmId`。统一语义中的 ownerBoot/ownerRealm 对应 iOS bootId/realmId；不能让 iOS loader 直接寻找旧格式没有的 kind/owner 字段。显式 schema3 分支可定义私有新字段，不改 public v2。

## 3. Candidate 与凭据目标绑定

真实认证 provider 完成 validate 后，shared 必须拥有准确 pending ticket，再调用 `prepareCandidateV3`。当前 `PreCommitContext` 只有 accountId/fence/signal，没有 ticket，后续实现必须显式传递 ticket，不能用 generation 猜票据、不能第二次 attach。

1. native 在 Boot→Session 同一事务核验 pending、ACK、target identity、凭据有效期与结构，保存最多一个当前 pending `candidateAuthorization`。`candidates` 数组仍 exact `{ticket,identity}`，最多4个受保护引用；不是无限身份授权表。
2. authorization 的 private keyed commitment 绑定 ticket、完整 identity 和 canonical credentials，包含 refreshToken 的**存在性**、值、accessToken、expiresAt。原生安装私有密钥用于 commitment；不得用公开可验证 token hash，不进回执、日志或诊断。
3. 同票据同一 exact target 重复 prepare 可返回 prepared；改变账号、token、expiry、refreshToken 存在性/值必须 `E_CANDIDATE_MISMATCH`，不得覆盖已准入目标。更换目标先走原生 fail/begin 新事务。
4. 各域 candidate admit 验证这个 native authorization 与 enrollment，把本域 coverageId 写入同一有界 authorization 的 `admitted` 槽；不创建空资源 row、Storage anchor、epoch 或 private namespace。
5. schema3 的 v2 commit 必须匹配准确 ticket、identity、credential commitment、四域 admission coverage；不能接收 JS 自报 admitted=true。成功提交才使目标成为 active；commit/fail/begin 换票清准确旧 authorization 槽。
6. 清授权不等于忘掉资源引用。原候选若有 native reconcile/escrow 引用，保留 candidate pin 直到原生 outcome 证明已关闭且引用已清。候选不能生产资源，因此正常无引用候选即时回收；实际异常不能通过清数组假空。

这个 commitment 只绑定 provider 已提交的真实目标，不代表 native 已验证业务服务器密码或创造认证成功；未配置 authProvider 的 Host 继续诚实 blocked。

## 4. 真实清理确认与 Session ACK

`beginIdentityCleanupV3` 先耐久 retiring/关闭 producer，再在锁外取消本 provider 捕获的准确 Task 对象。`completeIdentityCleanupV3` 必须在实际文件删除/fsync、旧 writer/结果发布屏障、Image 主线程 view 清空等必要工作完成后，才保存 completed 和 Session native confirmation。发出 cancel、排了一个 main callback 或 JS 计数归零都不等于完成。

| durable 结果                                             | receipt.status   | basis          | 能否 native-confirm |
| -------------------------------------------------------- | ---------------- | -------------- | ------------------- |
| 实际资源清理且 writer/publication 屏障完成               | completed        | physical       | 能                  |
| enrolled 范围内无 live，且原生 producer 封口可证明无资源 | completed        | covered-empty  | 能                  |
| 准确 native pending 旧身份落在受保护退休区间             | completed        | retired-range  | 能；无需资源 I/O    |
| 正在取消、IO/确认未完成                                  | pending          | null           | 不能                |
| 当前 realm 已执行，真实新 realm 才可清                   | restart-required | null           | 不能                |
| legacy 缺 mapping、未知盘面、journal/floor 不一致        | bridge 错误      | 无成功 receipt | 不能                |

Debug/Network 的 head 与 confirmation 可同一个 Session candidate 保存。Image/Storage 先耐久自己的 completed head，再进入 Boot→Session 重读 exact pending 并写 confirmation；第二步失败可按同 pending+完整域头重建确认，不恢复已删除资源。每条确认原生存于准确 `{ticket,previous}` 下；request 或 reply 的 headRevision 本身不授予 ACK。

新增 `acknowledgeCleanupV3` 请求**没有 JS completed/domain-receipts 数组**。原生核验四个单数域 `debug,image,storage,network` 已有 durable confirmation，且 coverageId 和 pending 一致；缺一即 `E_CLEANUP_REQUIRED`、零 ACK。ACK 按现有 Session mutation 规则推进 public revision，返回新 PublicSession；后续 candidate prepare 重新 capture fence。

Query 另做真实本 realm 屏障：取消旧 QueryClient、clear、等待 settled；真正冷 realm 无旧 heap 时记录 `cold-realm-absent`。`query` 输入只关联 realm/ticket/previous 与本地完成模式，native 不能证明 JS heap 清理已执行，它不替代四个 native 确认。shared 不能伪造该结果或用 timeout 当 settled。

native operation receipts 保留既有有界语义。新增 `inspectLifecycleOperationV3` 查询 exact operationId 的结果；recorded 是历史事实，不是 current 权威，next operation 仍要实时 full fence。not-recorded 不证明网络超时前未提交；未知结果先按同 operationId inspect/幂等重试，不能换 operationId 假设未发生。

## 5. Head、封口水位与历史请求

完整私有 shape 见类型中的 `SessionLifecycleV3`、判别联合 `DomainHeadV3`、`DebugOwnedSessionV2` 和 `HandoffEscrowV2`。A/I 顶层分别为 `AndroidSessionPayloadV3`、`IOSSessionPayloadV3`，保持各自既有 pending/receipts 布局，显式换 schema 分支。domain 固定 payload/reference，不能把任意 JSON 存进 head。Debug 原 owner/creatorRealm/executionRealm/stages/repairs/handoff/escrow 字段均保留；Image 保留 namespace/temp/selection；Storage 保留 epoch/scopes/未结束写计划；Network 不新增 lifetime per-identity retirement 集，已有 v2 negative set 按下文固定只读保存。

`producerClosedThrough` 只在真正 begin/fail 推进代次的同事务保存，覆盖整个被关闭的 before-generation（包括旧 pending candidate 代），不能只取 cleanupPrevious 的较早代。refresh 仅 revision，不新开旧代。enrollment E 的初始 R=E-1，不把 E 前缺失历史变成可信空代。

compaction 在拿到实际域 OS 锁后重读 head 与 Session，R' 不超过 producerClosedThrough，且低于 current/candidate/pending previous/escrow/repair/writer/task/execution 等所有真实 pin。pending previous 即使物理 completed 仍 pin 到 Session ACK/native outcome。不能跨 retiring 洞，不按年龄/LRU 删真实资源或任意未完记录；压缩只删元数据，不再次按旧 namespace 取消/扫删。

`inspectRetiredIdentityV3` 输入和输出只有 scope fence、domain、generation 和 coverage range，**没有 account/owner**。它只证明这一代已封口无资源，不证明某个账户曾存在，不能用于 Session ACK。只有准确 pending 能把 range 转换为正式确认。

旧 `clearIdentityHandoffV3` 若 mapping 已裁剪，明确 `E_HISTORY_PRUNED`，零新 handoff/Task/path 读写；未裁剪则沿用 exact owner/module/session/namespace/digest 校验。不得用“generation 已退休”伪造 owner 匹配。历史清理收据缓存可有界回收，回收后不能重新授予一次执行/清理权。

容量上限是同时存活资源上限，非承诺所有256×64×256组合可存。Session 当前1MiB、WAL真实双层编码2MiB的前置预算仍要守住；每次注册/迁移/确认/receipt插入先算实际序列化 bytes，再提交 floor/journal。域分区字节预算及短期 operation receipt 回收水位需实施前由 Root/A/I 固定常量；本稿不擅自扩大现上限，也不把“每数组未满”当可写证明。pending、unknown、journal恢复引用不能按缓存 LRU 淘汰。预算满返回 capacity，保留已有事实。

## 6. Storage lease 与路径封口

新增 native Storage 模块提供 types 中 `StorageMethodsV3`。业务 adapter 对整笔操作直接调用 native transaction，**不再持旧 `ScopedStorage.lock()` 的 generic flock 调用 native 方法**；同进程新 fd 再 flock 同一路径会自锁。

| 操作                   | 原生必须实现                                                                                                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| openStorageLeaseV3     | 验 active identity/full fence、coverage、原生认可的 module manifest；首次实际 scope 登记后签发 leaseId 和 native 随机 accountEpoch；同 active identity 模块共用 epoch，同账户新 generation 新 epoch |
| readStorageV3          | lease 恢复路径，fresh identity/fence，读取/返回前重新授权；data=null 表示未创建，JSON 字面 null 用字符串 `"null"`                                                                                   |
| writeStorageAtomicV3   | 同 OS 锁内读 revision，expectedRevision 精确 CAS；耐久 writer plan→temp/backup/fsync→重验 Session gate 后原子 publication；成功 revision+1，初始0                                                   |
| inspectStorageWriteV3  | 同 lease/operationId 查真实结果；unknown 不换票重复写；已裁剪 operation 返回 E_HISTORY_PRUNED，不假 not-recorded 或 committed                                                                       |
| clearStorageIdentityV3 | 本域 exact pending cleanup：persist retiring→关闭旧 lease/writer→精确 epoch 数据/temp/backup 清理与 fsync→completed→native Session confirm                                                          |

每次请求带完整 Current 和 native leaseId；JS 不传 path/epoch/root。moduleId 只是索引，不能自行证明 manifest 授权，native 验证其实际安装/允许模块映射；未知模块 fail closed。data 是有界 UTF-8 JSON envelope，shared schema migration 可做计算，最终 CAS/publication/backup恢复都必须在 native lease 下。重复 operationId 相同内容幂等、异内容拒绝；结果未知或已裁剪不得新写覆盖。

Root 已接受有界 lease 原则：同 identity/module/accountEpoch/boot/realm 重复 open 不累计持久 lease。可由安装保护 key、固定独立 purpose 派生不可伪造 opaque leaseId，完整绑定 `StorageLeaseBindingPrivate`，刻意不含 revision 以支持同身份 refresh；native 每次仍重验 fresh current/fence、manifest、epoch 及 retiring/retired gate，不能只有 MAC 正确就放行。key 缺失/变化 fail closed，不悄悄换 key 重发开放旧域；错误码不泄露 epoch/path。具体 provider、数据/元数据预算仍待完整 Storage 子合同冻结，接受这个原则不代表 Storage 已实现。

Storage 私有 root 必须位于 generic FoundationFiles 根之外（具体平台固定路径待各端计划冻结），metadata/floor 与业务数据分开。enrollment 前统一封禁旧 `pointers/storage`、`pointers/storage-accounts` 及新 root 的 generic read/write/base64/list/inspect/fileURL/mkdir/remove/move/commit；source 和 destination 均检查，祖先删除/跨 root rename 同样检查。下载目的地、上传源 snapshot、图片本地 file handle 等其他 native I/O 入口也不能绕过。migration owner 只走原生受控路径，不因传入 JS migration=true 放行。

Storage head 的 scopes/write plans 是 durable inventory；每 scope 数据 envelope 的 revision 与有界 operation 去重结果见 `StorageScopeEnvelopeV3`，同 native 事务持久化。结果缓存按 bytes 有界且 pending/unknown pin；GC 后旧操作明确 E_HISTORY_PRUNED，不能回 not-recorded 冒充从未提交。backup/temp 的恢复只由 native atomic plan 在 lease 操作内部完成，本批没有独立业务 backup 导出/恢复 API，不能让 generic reader 读旧 backup。

## 7. 真正 producer 的接线门槛

本稿冻结目标是 lifecycle authority、私有基础 schema 和 Storage 外部事务入口；不把 v2 producer 自动视作已升级。四域实际 native producer wire 与文件操作 permit 的全部字段必须在各实施切片追加 exact 类型并经 peer 冻结，完成后才能 enrollment。当前以下仍是**待实施门禁**，不是已有功能：

- Debug 11 方法升级为 coverage/full-current gate；stage/repair/handoff/execute 保留 exact owner/scope。Network stage download 和 FoundationFiles 对 registered namespace 的创建、write/move/remove/commit/read-execution 都验证真实 native 登记；只有 JS beforeInstall/register hook 不足。
- Image private select/load/read/cache-hit/download/publication/grant/view 均经过 Image→Boot→Session gate。select 才建立实际 lease/row；anonymous 可以 admit/covered-empty，不能据此创建 private account image。cleanup 主线程屏障释放 Image/Boot/Session 锁后等待，再重取锁确认。
- Network 保留 full fence 与 native credentials 注入。dispatch 与 result delivery 原生核验；v1 request/download/upload 不得绕过 enrolled managed scope。精准取消本 provider 可达 Task 并等待 publication 屏障，不承诺另一进程 socket 或服务器副作用被撤销。
- Storage 按上一节 native lease，原有 TS anchor 不再 preCommit 创建；v2 generic JSON 即使 checksum 正确，也不是 anti-rollback 身份证据。

锁顺序不变：Debug ModuleStore→Boot→Session；Image monitor/OS→Boot→Session；Storage OS→Boot→Session；Network Boot→Session→短 Task map。Session 不持锁等外域；跨域迁移先短 Session plan，释放后逐域工作与确认，再 Session 封口。不存在“持 Session 依次锁四域”的原子捷径。

## 8. 升级、Host 工厂与未齐域状态

1. 保持单次 NativeSession attach。拿到真实 public state 后、任何首次 restore/begin 和 opaque writer 之前，调用 native lifecycle capability/ensure；不得先创建旧 storage anchor 或旧 Debug prepare，再尝试 enrollment。
2. native ensure 编排可信 v2 inventory，明确 migration transaction 的 source/target digest、唯一 coverageId、起点、逐域完成；不接收 JS 自报摘要/覆盖起点。prepared/retiring/escrow/selection/writer准确映射迁移进 bounded legacy；未知 opaque、缺映射、额外目录、symlink/FIFO、旧floor领先无可恢复journal继续 blocked。
3. 旧 Network hash retirement 不能反解完整身份，也不能按数量猜水位。Root 已接受：现有最多12000项保留为**固定只读 negative authority**，永不追加新 v3 身份，也不能凭 task quiescence/新水位丢弃。它只用于额外拒绝旧 identity hash，不证明账号历史、不能生成 cleanup-confirmation。旧 Storage JSON不能借“重算checksum”成为可信身份历史。
4. 四域全部 capability + gate + head + enrollment 到位才 `ensure ready`；部分迁移失败保持原 journal/已提交域头，不伪造 ACK。旧 SDK/binary 发现 enrolled/schema3 不准接管。
5. shared coordinator 新 nativeACK + Query settlement；auth validate 后 exact prepareCandidate +四域admit，再保留 v2 commit。factory 必须创建真实 v3 provider实例供 producer 与 cleanup 共同使用，移除 lifetime 空anchor；业务 authProvider 未配置保持 blocked。
6. 本稿未开发 v3 runtime/native，未生成新 runtimeID/包/fixtures，未操作设备或服务；B14/B15a 证据不改记为 B15b 完成。Harmony 当前能力不能假报与 A/I v3 等价，缺 provider 明确 unsupported，后续独立原生实施与验收。

### 固定 legacy Network sidecar：核心语义及预算已接受，新原语未实现

`LegacyNetworkAssetReference` 绑定 installation/appId/domain、原 sourceSessionCipherHash、原 set digest/count/version、原生 source floors、assetId 和**实际 immutable cipherHash**。固定 sidecar 用独立 AES-GCM purpose/AAD，仅原生访问；source set 原顺序/字节摘要经旧原生 loader 验证后复制，不能由 JS 上传路径、hash、bytes 或伪造 proof。A 原 floors 为 network/debug/commit，I 为 session-protected/session-file-anchor；I 保存完整 protected format/version/digest/transactionId 和 stable committed file-anchor payload/tag，不用丢字段的 version/digest 投影冒充原 floor。iOS 没有单独 legacy network floor，不能虚构一个。空集合可只在原生可信证明为空且不存在旧负权威时用 null reference，不能把未知缺文件当空。

不能仅写“先sidecar、后Session ref”：若 crash 丢掉尚未耐久的 Session candidate，就无法证明新sidecar应归哪个 Session。新增 `NetworkLegacyMigrationPrepare` 在独立 purpose 的认证 prepare 中同时保存两份 **exact encrypted candidates**、source floors、源 Session hash、asset reference、目标 Session hash及其固定 floor transitions。prepare AAD 绑定 purpose/app/install/domain/transaction，先 fsync+readback 验证，再 publish sidecar 并 fsync+readback，再提交原有 Session WAL 的同一 candidate/ref。nested Session WAL 的 sessionTransactionId 由 native 提前生成并存于 composite；B15b 受控 commitPrepared 入口复用该准确 ID 和 raw cipher，不能恢复时重新 mint transaction 或重加密。此入口尚未实现，不能称现 B15a 已支持。目标 Session hash在 prepare 中绑定，不能反过来塞进自身 payload/ref 形成自引用 hash。

类型用平台固定 tuple：A `network→debug→commit`，I `session-protected→session-file-anchor`，不接动态 floor 名/顺序。I protected after 严格+1且 transactionId等于sessionTransactionId，file-anchor遵守原same/+1及candidate/public revision绑定；active source cipher必须有有效file anchor，不能因类型 nullable猜新bootstrap。只有旧 loader实际允许的 legacy protected floor可为空。prepare.source、asset reference、解密asset里的所有重复 source绑定逐字段相等，两个candidate的原始cipher hash与受保护payload引用一致。

| 切点                                               | 冷恢复要求                                                                                                            |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| prepare 未耐久，无副作用                           | 继续使用可信旧 Session；非本协议可证明的临时文件不采纳                                                                |
| prepare 已耐久，sidecar 缺或未发布                 | 仅从认证 prepare 的 exact asset candidate 前向恢复，再恢复同一个 Session candidate                                    |
| sidecar 已耐久、旧 Session 仍 active               | 有合法 prepare 才按 exact source/floors 前向完成；不能重新生成候选或覆盖第三份密文                                    |
| Session WAL 部分 floors 已推进                     | composite prepare 先校验，再原 B15a 非下降/合法前缀策略恢复 exact Session candidate；不能先跑普通 loader 丢掉迁移引用 |
| Session 新 ref 已 durable                          | ref指向的cipher/set/source绑定逐项验证，成功后清本prepare；以后每次加载缺失/坏asset均blocked                          |
| 无 Session ref、无对应认证prepare的 orphan sidecar | 不采纳、不从其构造授权；保留证据并blocked，不按mtime/文件名猜测                                                       |

一次安装最多一个 immutable legacy asset，后续 v3 producer 使用 coverage，不改sidecar也不无限创建新文件。prepare 清理仅在实际 Session、全部 floors 和 sidecar 验证一致后进行，不能提前删 candidate 或扩大旧 B15a 暂存文件清理匹配范围。

**容量已获 Root 批准，尚未实现**：独立 composite prepare 真实完整外层上限 **4194304B（4MiB）**；其中剔除两份 base64 candidate 字段后的 canonical UTF-8 metadata 上限 **65536B（64KiB）**；整个事务同时存在的源/候选/sidecar/prepare/普通WAL/原子临时文件磁盘峰值预算 **16777216B（16MiB）**。原 B15a普通 WAL **2097152B（2MiB）**、Session active candidate **1048576B（1MiB）** 不变，见类型 `MigrationBudgetLimits`。这不是把原语全局调大。

必须对实际 UTF-8→AES-GCM→base64→外层 JSON 的完整 bytes preflight，不能仅用约804001B旧set或4/3公式证明可写；metadata、两candidate、nested WAL和完整物理磁盘峰值均在任何持久prepare/floor动作前验证。超限零持久写、零floor推进；磁盘free-space预查不能代替真实短写/fsync错误处理。实现门槛包含各上限合法满边界与+1拒绝、短写、file/dir fsync失败、磁盘不足、每一步crash和恢复重复；不能先推进protected状态后再报容量。该新purpose的实现与故障矩阵是B15b额外前置，不能仅凭B15a已有WAL测试宣称通过。其它 producer 子合同和 Storage 分区/全域预算仍待补齐，不因此标整套 v3 合同已完成。

## 9. 实施前必须通过的可执行反例

| 测试                                                                        | 必须结果                                                                  |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| gen12旧A + currentFence.gen13 exact pending；匿名0→1                        | 接受真正 cleanup；同代错账号/旧 fence/错票拒绝                            |
| transitioning null 当 Current；candidate 在 commit 前下载/读私有图/写 store | 全部拒绝，无 producer row/文件/Task                                       |
| 同ticket candidate 改account/token/expiry/refreshToken存在性                | 拒绝，原授权不变；receipt无凭据/hash                                      |
| 四域 native confirm 缺一 + JS completed全true                               | v3ACK拒绝；v2ACK schema3 E_LIFECYCLE_V3_REQUIRED且盘面逐字节不变          |
| 域头完成→Session confirm前 crash；ACK reply丢失                             | 同 pending 可恢复确认/inspect，不能漏事实或重复副作用                     |
| begin/fail关闭旧pending candidate代；refresh十万次                          | closedThrough正确；refresh不推进generation/重开旧producer/累积空row       |
| >256/10000次无资源身份、真实producer清理+compact                            | 元数据、receipt、epoch tombstone、floor alias实际有界，不忽略任何未完成项 |
| B复用A owner/namespace/requestId，A旧clear/迟到callback                     | 不能取消/读取/覆盖B；pruned clear E_HISTORY_PRUNED零I/O                   |
| history generation配错任意account，伪造range receipt ACK                    | history不证明account；nativeACK只读自身准确pending确认                    |
| raw file read/base64/rename/ancestor remove/commit source绕 managed root    | 全部拒绝；v3 native lease正常业务仍可CAS读写                              |
| 旧Storage lease/expectedRevision/backup/receipt对新同账号gen                | 拒绝或history-pruned，新epoch字节不变；无外套generic锁死锁                |
| schema2→3任一跨头/WAL切点；旧binary/SDK回写                                 | 同migration恢复或明确blocked，不reset、不换coverage、不降版本             |
| live/serializedbytes/WAL预算满                                              | floor前拒绝，旧pending/资源引用/回执保留，不能淘汰真事实                  |

## 10. 本轮 checklist

- [x] 核对现有 fenced-v2、真实 Host bootstrap/factory、A/I pending 与 producer 挂点。
- [x] 新增 types-only exact lifecycle/Storage API、分离三类上下文、内部判别 head、错误合同。
- [x] 明确四域 native confirmation、Query 本地屏障、凭据目标绑定和 v2ACK 禁用。
- [x] 列出 producer wire/Storage envelope/字节分区仍需实施前冻结的具体边界。
- [x] 核心取舍经 Root 接受，A/I peer 收敛；本轮文档快照冻结。
- [ ] 各域 producer、完整 Storage exact wire/预算等剩余实施子合同评审冻结。
- [ ] runtime/native/Host 开发、真实编译/FS故障/HTTP/双端保留数据设备验收。
