# B15b iOS 身份资源生命周期落地计划

状态：**只读源码审计与待开发计划；没有实现 v3、没有发包、没有本轮设备验收。** B15a 的可恢复提交是前置，不能作为长期生命周期已完成的证据。本文只定义 iOS 源码挂点、最小实施切片和回归，公共 exact wire 以两端/shared 统一合同为准，不另建一套协议。候选、四域 ACK 与 producer gate 已与 release peer 对齐；字段唯一来源是 [core wire](../contracts/session-lifecycle-v3-wire.ts) 与 [wire 说明](session-lifecycle-v3-wire.md)。它们的 types-only core 已经 A/I peer 收敛并由 Root 冻结核心文档快照；producer/Storage 预算子合同仍未齐，不能当已实现接口。

上位设计：[Session 身份资源长期生命周期 v3](session-identity-retention-v3-contract.md)。持久化前置：[iOS recoverable metadata commits](ios-recoverable-metadata-commits.md)。B15a r3 三份生产文件保持冻结：`FoundationRecoverableMetadataCommit.h`、`FoundationSession.mm`、`FoundationImage.mm`。其纯生产函数/FS 与独立 Simulator 真实 Keychain 证据各自仅证明已测范围，见 `artifacts/p1-batch15-ios-metadata-commit-r3-source.json` 和 `artifacts/p1-batch15-ios-actual-keychain-r2/summary.json`；不证明本文的 coverage、lease、compaction 或四域 ACK 已存在。

## 1. 源码事实与缺口

以下行号来自本次只读基线，后续以符号定位。表中的“新增”均为待实现，不能用已有方法名推断能力已经具备。

| 当前生产入口 | 已有事实 | B15b 必须接入的真实能力 |
| --- | --- | --- |
| `FoundationSession.mm:42` `FSCheckState` | 内部 payload exact `formatVersion:2`；`networkRetirements` 最多12000摘要，`debugRegistry` schema2最多256身份；没有 lifecycle | 显式 v2/v3 内部 schema 分支、严格 lifecycle/domain-head 校验、可信迁移；不能缺字段默认“已 enrolled” |
| `FoundationSession.mm:59` `FSCommitConfig`，`:72` `FSSave`，`:73` `FSLoad` | 整份密文已走 Keychain commit-v3 + file anchor + private WAL1，公共 fence/revision 语义不变 | lifecycle、Debug/Network heads、confirmation 与普通状态进入同一个受保护 candidate；任何读/写先 reconcile；不增加旁路 JSON |
| `FoundationSession.mm:74` `FSBump`，`:149` 起 `execute` | begin/fail 可推进 generation；refresh 仅 revision；当前 ACK 检查 JS `completed=['network','query','images','debug','storage']` | 同提交更新 `producerClosedThrough`、候选/confirmation 生命周期；新增 native-authority ACK 路径，不以四个 JS true 证明完成 |
| `FoundationSession.mm:78` `FoundationSessionWithNetworkFence`，`:84` `FoundationSessionRetireNetworkIdentity` | 网络派发/结果使用原生 full fence、凭据注入及退休摘要；退休集累计增长 | v3 coverage/closed-through/准确 pending 检查、原生 producer gate、同 ledger native confirmation 与有界退休 |
| `FoundationSession.mm:94` `FSDebugLocked`，`:110` `FoundationSessionDebugCommand` | Debug 元数据在 Session WAL 中；首次真实 inventory，11方法 owner/path 校验 | admit 不新增永久空 row；真正 producer 首次登记 live；完成/压缩原生确认；未压缩旧 clear 保留原 exact 校验，已裁剪返回 history-pruned |
| `FoundationDebug.mm:94` `identityOperation`；registry `FDWithCurrentCleanupPlan` | complete 在 Module OS lock 内重读计划并 finalize；begin 先持久 retiring，捕获真实 Task 对象再锁外取消；same-realm execution 返回 restart-required | 保留这些并发边界，将 native pending ticket/fresh fence/coverage 加入 plan 与 confirmation；compaction 也必须锁内 fresh-read |
| `FoundationImage.mm:187` `identityOperation` | prepare/select/cleanup 只有 `{protocolVersion:2,identity}`，没有 full fence/ticket；index 精确身份记录累计256条 | 真正 Session 原生授权、候选 admit、selection/producer gate、单域 coverage、cleanup→Session durable confirmation |
| `FoundationImage.mm:117` `current`，`:169` `retireIdentity`，`:222` publish，`:228` grant，`:237` resume，`:262` token view | 当前校验本地 selection/index；任务、缓存、grant/view 有现有退休逻辑，不等于与 NativeSession 原子准入 | 所有 private task/read/publication/grant/view 在正确 Image→Boot→Session 顺序再验证；精确取消与主线程 view 清空屏障 |
| `foundation-storage/src/index.ts:8` `NativeStorageBinding`；`:221` 账户/模块路径；`:644` prepare；`:702` cleanup | 身份→epoch、scope、cleanup receipt 是 TS 通过 generic files 保存的普通 JSON，没有原生安全头 | 新 native storage lease/head、准确 identity→epoch、lease 发布/写事务/退休；TS 不能签发用于 Session ACK 的证明 |
| `FoundationFiles.m:30` `target`，`:71` writeTextAtomic，`:152` writeBase64，`:170` remove，`:177` commit | 路径防 traversal/symlink，但没有 managed Storage 身份准入；generic base64/rename/remove 不要求 lease/fence | managed roots 原生读写旁路封禁；只提供带 native lease/fresh fence 的受控访问，不靠 TS 包装隐藏旧方法 |
| `FoundationNetwork.mm:197` `download`，`FoundationFiles.m` create/move/write/remove | Debug stage 下载 protocol1，只有 owner/path；登记 hooks 由 shared 调用，原生下载未验证 Debug identity | 对受管 Debug stage/repair/namespace 真正 I/O 加原生 producer gate；只有 JS beforeCreateStage 不足以成立 covered-empty |

审计结论：现有 B15a 可以作为统一耐久提交底座，**不能直接删除四域历史表就得到 v3**。原生授权、原生确认、Storage lease、真实 producer 的路径门禁必须先落地。

## 2. Session 内部 schema 与精确挂点

### 2.1 内外版本分开

保留现有 PublicSession/SessionFence/credentials/operation receipt 格式和 FullFence 严格比较。内部 payload 采用显式 v3 分支；完整字段集与域头归属由统一合同冻结。旧 v2 必须先按原规则验证，不能在 `FSCheckState` 中补一个空 lifecycle 再当 v3 读。旧 binary/SDK 不可写已 enrolled 的 v3 managed 域；发现新内部 schema 应 fail closed，不能降级覆写。

`SessionLifecycleV3` 的安全事实必须随 Session 的同一 `FSSave` 提交：`producerClosedThrough`、enrollment、最多4个准确 `{ticket,identity}` candidate、最多1个当前 pending 的 `candidateAuthorization`（私有 keyed credential commitment 与四域 admitted coverageId）、当前 ticket/previous 的四域 cleanupConfirmation、最多1个 migration。Debug 与 Network 的持久域头也由 Session 事务维护；Image/Storage 的独立头不得在 Session 锁内打开或等待。全部预先按真实序列化后密文字节验证1MiB上限，WAL按真实双层编码验证2MiB；不能各数组分别未满却先推进 floor 后才发现总量超限。

所有新增对象 exact 字段集、拒 bool/非安全整数/未知枚举；只有合同允许的 retiredThrough/producerClosedThrough 初始水位可为 -1，不能全局放宽原 generation/revision 校验。environments 仅固定最多3槽；本批仍不支持环境切换。内部 lifecycle revision/headRevision 与公共 fence.revision 不混用。metadata-only admit/confirm/compact 不应通过 bump 公共 revision 来“制造持久性”；安全来自完整 candidate+commit anchor。

### 2.2 generation、候选与票据

| NativeSession 切点 | 必须在同一成功提交内完成 | 不允许的替代 |
| --- | --- | --- |
| `attach` 的 FSLoad 后、发布新 realm/fence 前 | 完成当前 Session WAL 恢复及内部 schema 可信加载；迁移未完成则 managed v3 保持 blocked | attach 内持 Boot/Session 锁反向等待 Image/Module inventory |
| `begin` 建新 pending / tombstone / generation 前后 | 捕获真实 before generation；关闭旧代 producer，`closedThrough=max(oldClosedThrough,beforeGeneration)`；建立新 ticket 的准确 previous/confirmation 容器；旧 candidate 按 native outcome 关闭/保留必要 reconcile 引用 | 按 JS public generation 回填水位；只关闭 cleanupPrevious 的较早代却漏掉被替换 pending 的旧 candidate 代 |
| preCommit candidate 准入 | native 在准确 pending ticket 已 ACK 且 full fence 相符时，持久登记准确 accountId/null + generation 的 candidate；四域 admit 仅接受它或真实 active identity | 当前 `FDCurrent(candidate=YES)` 仅“transitioning+acked+同 generation”不足以绑定目标账号；不可让四个域独立采纳任意 JS accountId |
| `commit` | exact candidate/ticket/identity 与实际提交目标相符；释放不再保护的 candidate/confirmation；保留真实 escrow 依赖；只有成功提交目标可成为 active | 把所有候选都当成已登录过；candidate admit 后允许下载/执行/业务存储写 |
| `fail`、refresh-fail→revoke、新 begin 换票 | 与 generation bump 同事务推进 closedThrough，关闭准确旧候选；未结束引用进入有界 orphan reconcile，不因失票删除文件或忘记引用 | fail 清数组后猜测没有资源；用失败 ticket 对新 ticket 写 confirmation |
| `beginRefresh/commitRefresh` | 保留 generation、coverage、水位/候选语义；原有短期 refresh deadline 与凭据注入保持 | refresh 重新打开旧代 producer 或累计空域记录 |

候选 native 授权使用 peer 的 `prepareCandidateV3` / `CandidateContextV3`，严格 `{identity,currentFence,transitionTicket}`，credentials 仅请求进入原生。准确票据与 canonical credentials（含 refreshToken 存在性）由安装私钥 commitment 绑定；回执/日志不包含 credential hash。相同票据改变目标/凭据拒绝，不覆盖原授权。各域 admit 只写该 authorization 的 admitted coverageId 槽。候选只能授权 **admit/登记元数据准备**；真正 producer 必须再次确认 Session 已 ready、无 pending cleanup、当前 active account/generation/fence 一致。匿名 identity 仍是 accountId:null，不用字符串伪账号。Image/Storage v3 的 admit/covered-empty cleanup 必须能处理匿名，即使匿名不能创建 private image/account storage。

### 2.3 四域确认与 ACK

1. 只有 current native pending 中的 `cleanupPrevious` 可导出被正式清理的旧 Identity；incoming fence 是**当前**清理代，旧 identity.generation 可以更小。拒绝同 generation 错 account、错 ticket、旧 realm/revision、换安装/环境。
2. domain cleanup 在本域物理与 writer/publication 屏障完成后，保持本域锁，再进入 Boot→Session；重读当前 pending，耐久写 `{coverageId,headRevision,basis}` 到准确 ticket/previous 的 `cleanupConfirmation.domains[domain]`。
3. Debug/Network 头与确认可同一 Session candidate 提交。Image/Storage 先耐久完成自己的头，再写 Session 确认；第二步失败保持重试，重启后由准确 pending+完整域头重建确认，不反向恢复已删资源。
4. `covered-empty` 只能用于已 enrolled 且所有 producer 已原生封口的代；v2 缺映射不是 empty。`retired-range` 可给准确 pending 写正式确认；普通 history inspect 不能确认某个 accountId 曾存在，不能用于 ACK。
5. native v3 ACK 只读取 Session 中四个 durable native confirmation，不读 JS 自报 completed 列表。统一 domain 用合同中的 `debug/image/storage/network`；现 v2 shared 的 `images` 命名与 `query` 项必须由 adapter 显式区分。Query 仍 await 旧 QueryClient cancel+clear/settled，属于同进程 coordinator 屏障，不能替代四域之一。
6. 同 realm 已执行 Debug、取消未完成、文件删除/fsync失败、原生确认写入未知、view 未清空、migration 未完成，均不得 ACK。新 boot 使用新 full fence 重试相同准确 pending，不能重放上一 realm 的 JS 收据冒充确认。

## 3. Debug：登记、真正 producer 与压缩引用

沿用 11 方法的准确 session/module/namespace/owner/creatorRealm、stages、repair `{journal,stage,target,quarantine}`、handoff/escrow 字段。live 只在真实注册前增加，Host preCommit `prepareIdentity` 改 admit，不再新增永久空 record。raw v2 生产路径在域 enrolled 后必须被原生拒绝；受控 diagnostic-services 的 legacy 方法不授予 managed coverage。

必须把**资源创建端**也纳入 gate：

- `registerIdentitySession` 在下载之前持久绑定 owner/namespace；`registerIdentityStage/Repair` 的耐久成功是 I/O 前提，未知写结果不能开始。
- `FoundationNetwork.download` 对 `staging/modules-debug-v2-*` 的 partial 创建、Task resume、下载结束 rename/publication，验证该具体 native stage/owner 注册且当前 active/fence 可生产。原生 safe path 校验和 JS hook 不能替代身份授权。
- `FoundationFiles` 对 installed/pointers debug namespace、对应 journals/quarantine、stage 的 mkdir/write/move/remove/read-execution 路径按准确 registry/lease 校验。不能仅限制一个 `writeTextAtomic`，而留下 base64/commit/moveDirectory/clearDebugNamespace 绕过。
- ModuleStore OS lock 内处理文件变动与 fresh Session gate；异步网络等待不占 Session/Boot 锁。当前 installer 长期 Module lock 的取消路径继续使用 **Session 中捕获真实 Task 对象→锁外取消**，禁止迟发 owner 字符串 cancelScope 误伤新身份。
- `markIdentityExecuting` 的原生事实仍先于实际 bind/load；same-realm execution pin 直到真实 fresh realm。C05 delivery 的 attempt/claim/execution boundary 若落地，必须纳入受保护引用，不能只看复用 debugSessionId；本文不宣称该 native provider 已实现。

compaction 在 E 及以后保护所有实际 generation 引用；小于 E 的 legacy row/ref继续保留，不由新范围证明清理完成。若 legacy 实际引用 E 或以后的新资源，native inventory必须登记被引用的新代 pin；未释放 legacy namespace/epoch不允许复用。compaction 至少保护 current、pending previous、准确 candidate、creator/execution realm 仍有效的 session、进行中 Task/installer、stage、repair/journal/quarantine、未确认 clear、handoff 与 escrow source/eligible/restoreTicket。escrow 如提取到独立加密引用，必须有 native outcome 证明其不再依赖旧 path/session，才能解除旧 row pin，不能只按 expiry/LRU 删除。

沿用 `FDWithCurrentCleanupPlan`：拿 Module lock **之后**重新读取 Session plan；completed/covered replay 直接返回，零 owner cancel/namespace I/O；删除和 Session finish/confirmation 都在 Module lock 持有期间。压缩只删元数据，不再依旧 namespace 重删文件。已裁剪 old clear 返回 `E_HISTORY_PRUNED`，不能用退休区间伪造 owner/digest 匹配。

## 4. Image：selection、task、temporary、grant、view 的同一门禁

现 `FIIdentityGuard→FIReadIndex/FIWriteIndex` 可复用 WAL，但它只证明 Image 头自洽；`current:` 目前只比较本地 `_selectedIdentity`/account generation，不能证明 NativeSession 当前账户。需要新增原生 Session authorized callback，仅在 Image monitor/OS lock 外层已取得后进入 Boot→Session。

具体接入点：

| 切点 | 待做 |
| --- | --- |
| `identityOperation prepare/select` / `FISelectIdentity` | admit 不建空 row；private select 首次建立 lease/准确 namespace；候选只能 admit，active 才可 select/producer；写 selection 与 head 同 candidate |
| `load` 的 tasks/work 插入、缓存命中、disk query/read、`:237` task resume | fresh active/fence+coverage 校验；Task 精确身份不可仅跟随 `_store.account`；只有 native 注册成功才能 resume |
| `publish` 解码后、进入 memory cache 前、`.incoming-*` 创建/rename 前 | 登记准确 temporary/target 到有界头，再 gate 核验；metadata 持久化结果未知时不写文件；临时文件完成后释放引用且 fsync |
| `grant`、`image(binding)`、`FoundationImageTokenView.refresh` | 不能依赖调用时旧准入；授权结果/图片曝光在同一正确 gate 重新验证。不存在缓存 TTL 代替退休的路径 |
| `retireIdentity`、cleanup | 持久 retiring→取消准确 Task、关闭 grant/cache、清 selection/namespace→主线程实际 view 清空→durable completed→Session confirm；不能先 confirm 后排一个未执行的 UI 清理任务 |
| `setAccount`、legacy private load/clear | enrolled 后不可用 v1 私有账号路径重新创建资源。public image 不属于账户退休，但继续受现有内存/磁盘配额约束 |

主线程屏障分两段：后台持 Image monitor/OS lock 标记 retiring 并捕获对象，释放所有 Image/Boot/Session 锁；在主线程清理/刷新真实 views 并等待完成；再重取 Image lock→Boot→Session，复核 identity/head/pending 后 durable completed+confirm。不在持 Image monitor 时 `dispatch_sync(main)`，因为主线程 token refresh 会反取该 monitor/OS lock。

compaction 保护 persisted selection、真实 task/work、未结束解码/发布、temporary/namespace、grant/view 引用；view gate 关闭后仍需屏障证明旧 UIImage 已从实际 view 清除。当前 late delegate/decoder 不能在 cleanup 后重建 namespace/旧 grant。旧 completed 请求遇新同名 requestId/namespace 必须零资源操作。

## 5. Storage：新增 native authority 与 generic path 封口

现 `ScopedStorage` 使用 `locks/foundation-storage.lock`，账户 JSON 位于 `pointers/storage-accounts/<accountHash>.json`，模块 envelope 位于 `pointers/storage/<scopeHash>.json`。`identityTargets`/`cleanupReceipts` 各256与旧 tombstones 会累计。它们是非敏感 KV 格式，不是 Keychain anti-rollback 身份账本；内容 digest 是可重算校验，不授予账号历史真实性。

最小完整能力需要一个独立 native Storage provider/head；复用 B15a 原语时**显式扩展 storage domain/固定 floor 名、AAD、预算、稳定校验**，不能把 `domain='session'` 或 `'image'` 冒用成 Storage，也不能用现有 TS lock token 当 native lease。

- v3 native lease adapter 不再沿用 `ScopedStorage.lock()` 先持 generic `acquireModuleLock("foundation-storage")` 再调用内部重取相同 OS lock 的 native 方法。每笔 native transaction 自己持锁并完成 CAS/写计划；外层 TS lock 与新 fd 的同进程 flock 也会互锁，不能靠“同进程”假定重入。
- native open lease 对准确 active identity/module 签发随机 accountEpoch/leaseId。相同 active identity 的模块可共用该账户 epoch；同账号新 generation 必须新 epoch。候选 admit/匿名 empty 不创建业务 epoch。
- 读、写、迁移 publication、backup/restore 都带 native issued lease+fresh full fence，由 native 恢复路径/expected revision、验证 schema-envelope/size/CAS，不能接任意原始路径。旧 store/CAS/备份不能访问新 epoch。
- native head 持久登记 scope 和每个原子写 `{id,moduleId,temp,target,backup}`，先 durable plan 再文件 I/O；发布后才清 writer pin。全域/每 scope/总字节预检，不让最多4096 scopes×64 writes 的组合先冲破总预算。
- 清理依准确 pending/旧 lease：persist retiring/oldEpoch→阻止并排空旧 writer→精确删除旧 epoch 的 data/backup/temp（或迁移时明确的无数据 tombstone）并 fsync→native completed→Session confirm。下一 epoch 不受旧请求影响。
- 退休范围安全接管后回收已完成 epoch/scopes/tombstone/短期 receipt，实际磁盘与 protected aliases 都有界；不只是删 TS map。

必须在 `FoundationFiles.target` 的调用入口增加统一 managed-root guard，而非只 SDK 约定。封禁 raw `readText/readBase64/list/listChildren/fileUrl` 对受管私有数据的读取，以及 `writeTextAtomic/writeBase64/createDirectory/moveDirectory/removeTree/remove/commit` 对新旧受管 roots 的修改；`commit` 校验 source **和** destination，移动/目录删除校验祖先与后代，不能跨域改名洗白。FoundationNetwork 的 destinationHandle/上传 source snapshot、Image 本地 file handle 等任何可读写同一 root 的原生入口也要审核。其他 release/staging/public 文件可继续按现有文件能力授权，不因此开放 storage root。

新 native 受管根应明确固定命名、owner与数据/元数据分离，路径由 native 推导，不能在新根未封禁时先 enrolled。legacy `pointers/storage*` 在迁移期间由 migration owner 控制，旧 generic reader/writer同时关闭；不允许旧 SDK 在新头旁边写一个旧 JSON 再被“迁移”采纳。

## 6. Network：保留 full fence，退休集合转为可证明区间

`FoundationSessionWithNetworkFence` 的派发与结果 publication gate、原生凭据注入、身份/account/expiresAt/full fence 比较全部保留；仅替换 retired lookup 的来源，不用 coverage 放宽当前授权。`requestFenced` resume 与 `finish` 都检查 fresh native state，refresh 后合法 revision处理仍按实际 wire。

`FoundationSessionRetireNetworkIdentity` 从准确 pending 校验旧身份并在同一 Session candidate 写 retiring/coverage/confirmation。原生任务 map 使用精确 identity+Task 对象取消，不能按可复用 requestId/owner 清新任务；任务回调 publication 也持续 gate。持久 retiring 必须先于取消；只有本进程 task/callback publication 屏障已完成，才能持久 completed/confirmation，不能把 cancel 请求已发出当作完成。若取消要离开 Session gate，必须捕获真实 Task 对象并在复核 current pending 后另笔提交确认。没有真实 Task 的 enrolled 旧代，仍经 native closed-through/coverage验证后给 covered-empty；不能把“没找到本进程 Task”说成未向远端服务器发送过。

旧 `networkRetirements` 只有 identity SHA256，不能逆推出完整 accountId/generation，也不能按数量推水位。Root 已批准保留原最多12000项为固定只读 negative authority：只额外拒绝旧 identity hash、不追加新 v3 记录、不生成 cleanup confirmation；不得凭新水位或 task quiescence 清空。采用 core wire 的 immutable encrypted asset/reference，见第10节；未知/缺坏 asset 仍 blocked。managed v3 流程不得通过未带身份的旧 raw request/download 绕过 native retirement gate。

## 7. 锁图与跨域提交

```text
Debug file producer / cleanup / compact:
  ModuleStore OS lock -> Boot OS gate -> Session OS lock -> WAL/Keychain

Image select / private publish / cleanup / compact:
  Image monitor -> Image OS lock -> Boot OS gate -> Session OS lock

Storage lease / write / cleanup / compact:
  Storage OS lock -> Boot OS gate -> Session OS lock

Network dispatch/result/retire:
  Boot OS gate -> Session OS lock -> short Network task-map monitor
```

- 统一顺序禁止 Session→等待 Image/Module/Storage。禁止任何两个外域资源锁互相嵌套。当前 Network `finishRaw` 不再入 Session；捕获 Task 不取消，Session 外取消真实对象。
- Session migration 只短事务写 plan，释放后逐域取自身锁→Boot→Session核验/确认，再短 Session commit 封口。跨头不是一笔 SQLite 事务；先域头耐久、后 Session确认的可重试顺序必须显式建模。
- Boot 现 `withSessionGate` 自持 BootLocked；不能在它内部新增等待 Image/Module 的恢复流程。域 journal 恢复与 inventory 需在外层分别取得域锁，Session attach发布前只验证已封口的 migration/enrollment 状态。
- 资源计划必须在取得对应 OS lock 后重读；不得以等待锁前的 snapshot 授权删除或 cancellation。超时就是 pending/blocked，无 fallback ACK。
- view/main 屏障不带上述锁。Main tokenView 可 Image→Boot→Session，后台 cleanup 必须释放 Image 再等待 main，防 monitor互锁。

## 8. 可信 v2→v3 迁移

迁移前先关闭旧 managed writer，再验证完整 v2 Session cipher/Keychain+anchor、Debug registry/inventory、Image HMAC或private envelope+floor/namespace、Storage scope/epoch/backup/temp盘点。Session 认证 migration 保存唯一id、准确 source/target digest、phase、completedDomains，单域目标先耐久，再记录确认；crash以同 candidate/coverageId/startGeneration恢复，不重新 mint起点。

新 enrollment 起点 E 是可信 native 当前 generation，初始退休水位 E-1，只覆盖 E 及以后；不把早于 E 的缺失代补签成空。v2 prepared/retiring/selection/repair/escrow 尚被引用的准确映射进 legacy；completed 也要证明无 Task/realm/path/view引用才结案。未知 stage/journal/quarantine、opaque旧 secure blob、缺 identity mapping、额外namespace、symlink/FIFO、旧floor领先无WAL，继续 blocked，不 reset。

Storage旧JSON不具备安装前篡改归属证明。只有当前准确 native current/pending identity与映射/epoch/scope盘点完全对应时才可受控迁移；任意旧账户历史 JSON 不因新代码重算digest而可信。旧 Network 摘要按已批准固定 negative asset 迁移，不反解冒充身份、不强求正常非空旧集提供已不存在的明文 mapping，也不凭摘要生成正式确认。legacy live超过合同容量时诚实 migration/capacity阻断，不能只截前256条。

迁移完成必须同时证明所有对应 producer native gate已启用，才提交 coverage enrollment；只迁移格式不能获得 covered-empty。Host v3 ready 需四域完整能力，某域未完成不能用 noop/legacy成功回执补齐。

## 9. 最小可实现切片与回归门禁

| 切片 | 具体交付 | 最小回归及退出条件 |
| --- | --- | --- |
| B15b-I1 Session authority | 严格内部schema分支、lifecycle加载/保存、generation关闭、exact candidate、confirmation/ACK policy；保持public v2不变 | 原样生产策略/FS：begin/fail/refresh切点、错账号同代、错ticket/旧fence、candidate非active禁producer、四确认缺一拒ACK、每metadata WAL cut；先不开放v3 Host |
| B15b-I2 Debug + Network | Session内域头/coverage，native stage/repair/执行/下载发布gate，准确cancel，pending正式确认 | >256/10000无producer不增长；>256真实注册cleanup/compact；sameRealm restart；旧plan两进程等待→B复用owner/namespace不误删/cancel；旧clear history-pruned；未登记rawstage拒绝 |
| B15b-I3 Image | 独立v3 head、selection/private producer gate、temp持久索引、grant/view gate、两段main屏障、nativeconfirm | late decoder/delegate/cachehit不得旧grant/曝光；main竞态不死锁；当前selection/Task/grant/view/temp pin不得被compact；清后B同ID字节不变；实际Image生产函数+UI caller分层验证 |
| B15b-I4 Storage | 原生lease/head/atomicwrite/CAS/backuprestore/cleanup，所有generic旁路封禁，shared nativelease adapter | 同账户新epoch；旧store/oldCAS/旧receipt/旧backup拒绝；rawbase64/rename/read/list不能访问managedroot；每写/清理cut恢复；真实清理后磁盘tombstone/alias有界 |
| B15b-I5 migration + compaction | 单一Session迁移journal、逐域有界可信迁移，coverage起点、protected refs、closedThrough控制退休区间；metadata-only compact | 完整v2可迁移、缺mapping/opaque/unknownfiles/FIFO/symlink/floorlead拒绝；早代retiring挡水位；断档仅nativeclosed证明；错account history不成ACK；旧cipher/WAL反回放 |
| B15b-I6 Host/发布证据 | preCommit改nativeadmit、不建anchor空store；coordinator nativeACK+Query settled；新runtime/二进制/保留数据升级；A/I同合同 | 10000匿名/authrestore/switch/logout/expire/revoke真实Host长循环；4域实际producer长循环；故障/活跃满额真阻断；旧binary/SDK不能接管v3；设备/Simulator/Harmony分别报告 |

I1 可单独开发和验证策略，但 I2–I5 未封口不能将 capability 报为完整 v3。Root 已批准的补充边界是：compaction inventory live+legacy summary 合计最多512条、native pin summary最多512项；完整域 payload/字节预算仍待子合同，不用这两个计数证明 producer 已有界。I2/I3/I4 可并行实现，最终迁移/producerenrollment/ACK必须一起验收；临时测试 adapter、nativefake、单域 pass 不计完整 ready。上述切片没有删除 Storage native lease、Image UI 屏障或真实 producer gate 等必需范围。

全套回归继续包含 B15a 原生生产函数/FS/真实进程锁与受控 Simulator Keychain 测试，新增 v3 generation/coverage/旧请求模型不取代原测试。iOS SDK对象编译、完整新runtime构建、保留数据覆盖安装、完整Host与设备证据逐层保存；本计划阶段全部仍为待开发，**没有复用 B14/B15a 包ID给 v3 记完成**。

## 10. iOS legacy Network composite：精确布局、锁和恢复入口

已批准的 core 类型为 `IOSSourceFloors`、`LegacyNetworkSource`、`LegacyNetworkAssetReference/Plaintext`、`NetworkLegacyMigrationPrepare/Envelope`。本节给 iOS 实施位置，不修改 B15a runtime。

### 10.1 原生 source 与路径

- source 必须来自完整成功的旧原生加载：`FSKeychainRead` 原始 cipher hash；原顺序 `networkRetirements` 唯一 hex 集及原摘要/count；`FSCommitFloor` 完整 `{formatVersion,version,digest,transactionId}`；`FSValidateAnchor` 验证后的完整 committed `{payload,tag}`。iOS 没有独立 network/debug floor，不能照搬 Android 三 floor 名。源 protected floor 为 null 仅限真实旧 loader 支持的 legacy 状态；active cipher 存在却缺合法 file anchor 不合法。
- 新 fixed native private 子目录建议为 **真实 Session root 下 `lifecycle-v3/`**，不是 generic `foundation/` 文件根。里面仅允许 `network-legacy-<assetId>.enc` 一份 immutable asset 与固定 `network-legacy-migration.enc` composite；assetId 必须来自认证 prepare/ref 中 native UUID。具体固定 basename 作为 I1 后续 composite 实施常量冻结。
- 子目录在 canonical OS base 后按受控路径追加，0700，文件0600、owned regular/nlink1/有界；O_NOFOLLOW|O_NONBLOCK 后 fstat，父链拒 managed symlink；未知额外 asset、竞争 prepare、坏 ref 不以名字/mtime择一。原子临时名独立精确规则、有界数量，不扩大 B15a `metadata-tmp-*` GC 的目录/前缀。
- asset 用独立 native purpose/key derivation/AAD 绑定 app/install/domain/assetId/source；composite 用 `session-v3-network-legacy-migration` purpose/AAD 绑定 app/install/domain/transactionId。安装私有 key 缺失不能重建；不暴露候选/路径给 JS。Session candidate 只保存 asset ref，不把804KB旧集放回新 Session。

### 10.2 提交和恢复

只持 Session 所有权锁：`Boot gate → Session OS lock`。这些 sidecar 属于 Session，不取 Image/Module/Storage lock；跨域 migration inventory 仍在各域外层锁分段执行，不能为了 composite 反转锁图。

1. 创建 composite 前先完成旧 B15a pending WAL 恢复并验证 stable source。native 预生成 composite transactionId、assetId、**sessionTransactionId**，在内存构造一次 exact asset cipher、引用它的 exact Session v3 candidate cipher 与固定 Session floor transitions。
2. 对实际序列化/加密全部预算 preflight，之后才创建文件/prepare。durable composite 同时保存两份原始 encrypted candidates；fsync文件+父目录并原样读回认证、验证完整 source 与 floor plan，再 publish asset，fsync+原样读回校验。
3. B15b 新增受控 `commitPrepared` 入口复用 prepare 的 sessionTransactionId、exact Session cipher、准确 before/after floors。现 `FMCCommit` 会自行随机 UUID，**不能直接调用它后声称 transactionId 保持不变**；此入口是新增开发和故障测试项，B15a 已冻结代码不改记为支持。
4. iOS fixed floor tuple 始终 `[session-protected,session-file-anchor]`。protected after 严格 before+1，transactionId 必须等于预分配 sessionTransactionId；file anchor 维持原合法 same/+1 public revision规则，digest绑定 exact candidate，pending/committed tag按真实key/phase精确校验。不能同 version 任意换 digest 或任意跳号。
5. 下次 `FSLoad` 应在 secret/bootstrap 校验后、**普通 `FMCRecover(FSCommitConfig)` / `FSDecodeCipher` 前**进入受控 composite reconcile。原因是内层 Session WAL 可能已推进部分 floor，或 candidate 已是 schema3 且需要先恢复 asset。新 loader 同时支持明确 v2/v3；普通写不得越过未完 composite。
6. composite 是 before/source、asset与nested Session plan的唯一恢复权威：all-before也前向完成同一candidate；内层 WAL存在必须 tx/hash/plan精确同composite；源或候选之外第三cipher、非法floor组合、缺坏候选一律blocked。只恢复源计划列明的合法after前缀/before后缀，不重加密“等价”Session或另mint ID。
7. Session ref已稳定后，逐项验证 asset cipher/hash、解密source/set/count、current Session及全部floor一致，才GC composite/temp。以后每次加载引用缺失/损坏均blocked；无ref、无认证prepare的orphan asset不采纳，保留证据并blocked。新v3退休永不追加旧asset，也不生成新legacyasset。

### 10.3 已批准预算与故障门槛

| 字节表示 | 固定上限 | 计算时机 |
| --- | --- | --- |
| 新 purpose composite 完整外层 JSON（实际 AES-GCM/base64 后） | 4194304 B | 任意 prepare/asset/floor 持久写前 |
| 去掉两份 candidate base64 字段后的 canonical UTF-8 metadata | 65536 B | 同上，不能只统计业务字段 |
| 整笔事务物理磁盘峰值，含 source/candidates/asset/composite/nested WAL/原子临时 | 16777216 B | 实际完整物理计划前，另处理真实 short-write/ENOSPC/fsync失败 |
| 普通 B15a WAL / Session cipher | 2097152 B / 1048576 B | 原规则保持，不因 composite 全局调大 |

AES-GCM 28B overhead、UTF-8、JSON escaping、两层 base64 都按实际编码产物计算，不用4/3公式取代真实边界。每项 boundary/+1、短写、文件/目录fsync失败、disk-full、prepare未落/落盘、asset发布、nested第k floor、candidate发布/GC各cut都需 production helper+真实FS/进程测试。超限必须零持久写/零floor变化；free-space查询只是辅助，不能宣称16MiB已预留成功。

## 11. A1/I1 生产可复用 policy 切片：先冻范围和配置

下一可实施切片为新 `FoundationSessionLifecyclePolicyV3.h`（Objective-C++），与 Android 对应新 Kotlin policy 同语义。它是未来真实 Session loader/execute/domain provider要调用的严格 codec/authority reducer，不接当前 bridge/Host、不输出 capability ready、不在 policy 测试中伪造真实 cleanup 已完成。测试直接编译/调用该生产 helper，不能在测试文件另写算法。

最小范围：

- exact IOSSessionPayloadV3/lifecycle、三授权上下文、DomainHead判别字段/引用校验，safe integer/-1仅水位、安装域、真实pending映射及fullfence；candidate one-slot keyed commitment接口由真正native key adapter提供，不能用公开tokenhash。
- Current/Candidate/PendingCleanup准入、candidate非producer、closedThrough仅成功generation关闭推进、refresh不重开旧代；四域准确nativeconfirmation检查与ACK计划，绝不接收JS receipt数组作为权威。
- coverage起点/退休区间、native-derived current/candidate/pending/escrow/task/writer/execution pins及保守compaction计划。ephemeral pins必须由生产调用方持对应锁采集，不能从JS请求采纳。
- deterministic mutation/validation不做文件删除、Task cancel、Keychain写、网络、Host生命周期或capready；未来provider完成物理屏障后才可调用对应确认mutation。
- 同一新增独立 cross-platform testcase集覆盖错账号同代/票据/fence、candidate/expiry、四确认缺一、protected pin/retiring洞、10000空生命周期无row累计；A/I分别实际编译各自生产helper。它不等于FS恢复或端到端验收，不改变现有runtime/module fixtures。

Root 已批准 lifecycle 子文档**真实 UTF-8 序列化≤65536B**、candidate≤4、固定4域、environment≤3；PolicyBudget 显式注入，缺少/未知配置拒绝，允许的限制不能超过获批上限。当前 I1 只校验这一子文档与已批准结构上限，不落 Debug/Network/receipt/base 的未批准默认分区。iOS 固定全局 Session raw cipher≤1048576B、原 CryptoKit AES-GCM overhead28B、普通 WAL≤2097152B，真实接线仍按最终编码产物计费；跨平台额外 envelope overhead 不能套同一个 plaintext 常量。Image目前250000B plaintext不因policy切片放宽；Storage 独立数据/metadata/envelope预算仍需子合同。

receipt GC 是开真实mutator前必须冻结的语义：

1. v2/v3 operationId共用冲突检查与**合计**count/serialized-byte预算；不能各保留256把总量翻倍。当前pending/unknown/migration/确认尚被引用的结果不可按LRU驱逐；预算不足拒新请求且不丢旧事实。
2. 请求含credential时只存native-private keyed commitment，result不回hash/secret；同id异kind/异request在可保留窗口内拒绝。历史result从不授予当前资源访问。
3. 任意UUID在bounded cache裁剪后，不能再永久精确识别“曾跨kind使用”或凭空返回准确old结果。若要求裁剪后稳定 `E_HISTORY_PRUNED`，需冻结可验证的有界sequence/retention-watermark或同等协议；否则明确仅保留窗口内冲突检测，not-recorded不等于未执行、旧票据/fullfence仍禁止重执行。不能同时承诺无限exact历史与bounded metadata。
4. A1/I1先不实现operation cache/GC/bridge inspect，也不假称上述未定项解决；core type稿可冻结，真正operationmutator接线前需Root确认这一子合同。

### I1 当前落地与证据边界

新增生产可复用文件为 `apps/mobile/ios/Boilerplate/FoundationSessionLifecyclePolicyV3.h`；独立回归为 `packages/foundation-native-debug/ios-lifecycle-policy.test.mjs`，共读 A peer 的 `test-cases/session-lifecycle-v3-policy.json`。当前实际实现 strict lifecycle/explicit budget、Public/Fence/Identity/IOS transition/refresh codec、Current/Candidate/Pending authorizer、native confirmation ACK检查、negative close-before、带pins的compaction元数据计划及generation-only inspect。

candidate private commitment目前只校验新私有64lowerhex格式及精确授权关联，**没有生成/验证凭据HMAC，也没有实现prepareCandidate mutation**。full IOSSessionPayloadV3 loader、完整DomainHead payload/producer permit、composite codec/commitPrepared、operationcache与真正四域physical confirmation writer均未接入。本helper不创建任何 bridge/capability/provider，不成为Host ready证明。

`FSLV3RetainedSnapshot` 仅供认证旧快照codec/负向封口；cold attach后pending旧owner可保留。`FSLV3CloseBefore`只接受native持锁提供的before/after、同当前boot/realm/install/env、generation精确+1/revision递增/after transitioning或blocked且cleanuptrue；清授权/confirmation但保留candidate资源pins。Current/Candidate/PendingCleanup/ACK/compact/inspect正向入口始终要求fresh owner。已ACK的pending不能再次授cleanup；旧legacy exact physical确认可用于准确pending，而`retired-range/covered-empty`不能越过E给旧代假成功。

回归命令：

```sh
FOUNDATION_NATIVE_LIFECYCLE_TESTS=1 /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-native-debug/ios-lifecycle-policy.test.mjs
```

该命令实际编译/执行新Objective-C++ header的macOS Foundation harness，并以真实iOS Simulator SDK编译arm64对象；共同case逐项比较A/I语义，另测真实iOS pending字段、explicit UTF-8预算边界与10000空代调用生产Current/CloseBefore/Compact，不累计空candidate/resource rows。**它没有执行Keychain/FS/WAL、没有SDK bridge接线、没有运行iOS应用或设备、不是端到端**。B15a真实Keychain试验不能重标成I1已具备四域清理。

## 12. 本轮工作 checklist

- [x] 只读核对现有 Session/Debug/Image/Network/Files/Storage/Host 源码与真实锁顺序。
- [x] 标明四域 native confirmation、candidate、closed-through、真正 producer 与 compact pin挂点。
- [x] 明确 Storage JSON 信任边界、native lease 和 generic I/O 旁路封堵要求。
- [x] 写出最小实现切片、可信迁移拒绝条件及回归门禁。
- [x] core wire 已 peer 收敛并冻结；本计划引用同一类型，不替代 producer/Storage 子合同。
- [x] I1 独立生产策略 helper、共同case与10000纯policy循环、iOS SDK对象编译已完成；精确报告见本轮source manifest。
- [ ] I1 未接真实 Session/Host；完整 v3 provider、迁移、完整新包及设备长循环验收未开始。
