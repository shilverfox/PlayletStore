# Android schema3 typed native attach：下一片实施计划

状态：只读设计，供 Root 审阅；当前 Gate/provider r4/publication/Boot/Store 源码和 292 union 正在独立采样，本文不修改它们。参照已接受的 iOS typed witness 与实例 caller，但按实际 Android payload/Keystore/floor/WAL 语义落地。默认 compile-time disabled 保持；本片完成后仍固定 `E_SESSION_UNAVAILABLE`，不返回 business snapshot、不设置旧 v2 owner、不授 Host/四域 ready。

## 当前真实切点与最小改动面

- `FoundationSessionPackage.kt` 的实际 `FoundationSessionModule.attach` 先校验输入/环境、在 `FoundationBootLedger.withSessionGate` 确认真实 Boot，再持 `Store.locked`。现有 Gate 恢复入主后直接 unavailable，尚未提交新 boot/realm fence。
- `FoundationCandidateEnrollmentGateV1` 已在 Boot 的任何旧 read/fresh/tag/write 之前只读观察；旧 Store load/save 和 fresh key/installation 均受屏障保护。下一片不能为了识别普通 attach WAL 先调用只接受 stable 的 publication observer，否则会误拒合法 pending cut；必须先按精确 witness 分派。
- Store 现有 `candidateEnrollmentCryptExisting`、现有 material/root 获取和原 fullcodec 可复用；必须新增现有材料专用 reader/typed builder/commit adapter。不能借 `writeV3` 任意 JSON writer，因为它的 `metadataWrite` 正确地禁止 state/pending 改变。
- `FoundationRecoverableCommit.commitPreparedRetainingInner` 已保留准确原生 WAL 至验证/GC，但其参数注释目前特指 composite，下一片应新增明确用途 wrapper 或不改格式的严格 native 调用适配；旧 default/recover/ALREADY 行为不改。
- `FoundationSessionCandidateKeyProviderV1.withFinalRecovery` 已提供 FINAL-only 同步 action/proof/checkpoint 范围。typed attach 在该范围内调用实际 Store，而不是把副作用藏在 proof；FINAL 仍是初始 enrollment 的永久事实，不为每次 attach 重发 FINAL。

建议新文件 `FoundationSessionAttachV3.kt`（private codec、files/planner、orchestrator、native instance slot），配独立 `android-schema3-attach.test.mjs`。只在上述 Gate/Store/实际 attach 做必要 adapter；保留 UI/HostContext/CI/fixtures 无变更。真实 whole-Gradle 编译由 Root 验收。

## Android typed delta 与不可变投影

实际 Android v3 为 `schema/state/credentials/pending/receipts/lifecycle/debugHead/networkHead/lifecycleReceipts`。refresh 存在 `pending.kind == "refresh"`，不存在 iOS 顶层 `refresh` 字段。

创建前用原 native 值 fullcodec 验证，再深隔离；只允许：

1. `state.fence.bootId` / `realmId` 更新为真实当前 Boot 与本实例一次性 native realm；两者都与 before 不同。
2. `state.fence.revision` 精确 +1（先核 safe-int 上界）。installation/environment/generation 不变。
3. 仅原 `pending.kind==refresh` 时设 `pending=null`。transition pending（含旧 owner/cleanupPrevious/ACK）、credentials/token/expiry、public phase/account/cleanupPending、所有 receipts、candidate pins、coverage/closedThrough、head rows/ref/revision 全保留。

immutable projection：从已验证副本只移除 `state.fence`；若原 pending 是 refresh，把 projection.pending 置 null，其他 pending 原样保留。以已接受 private canonical（ASCII key sorted/noSlash/strict numbers/UTF8）编码取 SHA256。`beforeRefresh` 保存原 exact AndroidRefreshPending 或 null；不能一概从 projection 删除 pending，避免把 transition 改动藏进摘要。active-before 分支必须同时核 beforeFence、beforeRefresh 与原 projection；active-candidate 分支核准确 cipher、合法 after fence、refresh 清理规则和同一 projection。摘要/凭据只在加密 witness/native 内，不进入诊断日志/公开 receipt。

实际 fullcodec 不接受虚构 fields/defaults；原 credentials 过期只是保留事实，不在这里授权 authenticated business。candidate/private authorization 旧 owner 不因新 fence 自动迁移，旧 owner 后续正向操作仍拒绝。

## 精确 witness（拟采用已接受用途，Android 结构单独验证）

- purpose：`session-schema3-attach-v1`；formal `session-attach-prepare.enc`。
- 唯一 temp：`.foundation-session-attach-<lowerUUID>.part`，必须与 body tx 一致。formal+temp、多 temp、同前缀畸形对象保留拒绝；不按扩展名扫除。
- envelope exact `{formatVersion:1,transactionId,cipher}`，canonical Base64；AAD `purpose + LF + actualAppId + LF + installation + LF + session + LF + transactionId`。用现有安装 AES key，仅 existing-only；body/outer tx 精确相同。
- body exact 10 fields：`formatVersion,purpose,appId,installation,transactionId,beforeFence,beforeRefresh,immutableFactsDigest,sourceFloors,inner`。
- beforeFence 使用实际 6-field native Session fence。beforeRefresh 是 exact `{kind:'refresh',ticket,ownerBoot,ownerRealm,deadline}` 或 null。
- sourceFloors 使用 Android exact `{platform:'android',network,debug,commit}`，每项旧 `{version,digest}` 或合法 null；FINAL 后 commit 必须非 null。保留 native 当前准确向量，不抄 iOS file-anchor/transaction 字段。
- inner 沿原普通 WAL 的 exact 9 fields：`formatVersion,transactionId,domain,appId,installation,beforeCipherHash,candidateHash,candidateCipher,floors`；floor 顺序 network/debug/commit。network/debug before==after，commit after.version 精确 +1 且 digest==candidateHash，before commit.digest==beforeCipherHash。tx native lowerUUID，不重用初始 enrollment tx。
- whole witness ≤2MiB、metadata ≤16KiB（仅删 inner.candidateCipher 后实际 canonical UTF8），candidate raw≤1MiB，fullcodec/分区和全 root16MiB 原预算不变。普通 WAL 仍实际执行现有 `journalLimit=maxCandidate*4/3+65536` 与 sealed `+64`，不能把文档 2MiB 顶层上限当放宽实际旧 limit。
- 先对原生数值严格 preflight，strict UTF8/duplicate keys/trailing/unknown/不精确整数拒绝；使用新 purpose canonical 不改变旧 WAL 的 Android JSONObject 实际 encoder。

## 原生 API（拟实施，不向 React 暴露）

| API                                                               | 实际责任                                                                                                                                                                          |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AttachV3.inspectReadOnly()`                                      | 原生正式 P/R、OS FINAL/实际 possession、现有材料、准确 immutable asset、witness/inner/current/floors 合法向量；不恢复、不 GC、不 bump。                                           |
| `AttachV3.buildNoWrite(nativeBoot, nativeRealm)`                  | 在真实 stable source/CAS 下构造 typed candidate 与准确 inner/witness，一次 encode/seal 固定 raw；返回 private plan，不接 JS before/after/digest。ordinary envelope 实际容量先验。 |
| `AttachV3.recoverPendingExact()`                                  | FINAL-only scope 下认证 witness，先 formal/temp exact 耐久，再准确 inner/合法 prefix 恢复；不要求旧 witness target Boot 等本次 Boot。                                             |
| `AttachV3.attachNativeInstance(attempt, nativeBoot, environment)` | 先校验单实例 slot/scope，再恢复合法旧事务，最多构造本次 Boot 一笔；持久 witness 之前固定 exact plan。完成保留 native exact evidence，仍 unavailable。                             |
| Store existing-only adapters                                      | 提供实际 raw decode/encode/seal、完整 floors/真实 asset/strict inner 验证、typed retaining commit/准确 GC。没有新普通 writer/key 创建或 generic root 绕路。                       |

最小 Store adapter 需直接使用 existing-only raw payload/实际 floors/physicalAsset；不能先调用现 `candidateEnrollmentValidateStableFinal`，它正确地以 `FINAL orphan inner` 拒绝无 outer 的普通 inner。应新建 typed-origin 验证分支：正式 P/R/原 FINAL 重建 hash、实际 possession、原 asset source/fullFloors绑定、当前 commit>=初始 FINAL（相等时准确初始candidate），再由 witness 验 before/after vector。不能放松既有 enrollment validator。

WAL 必要 factor 限新 native-only scope：无写 `preflightPreparedRetaining` 固定准确 clear plan/实际 sealed envelope 和旧 limit；只读 `inspectPreparedPosition` 返回经准确 authority callback验证的 active-before/active-candidate+floor prefix（不能复用仅全after的 `inspectRetainedInner`）。提交可沿既有 retaining API，但准确 expected body/tx/candidate 不重造；planned witness 不保存 sealed inner 的第二份。额外 `beforeAtomicRoleWrite(role, byteCount)` 只在新 explicit typed mode 接实际 inventory checkpoint，用于 journal/active temp之前的预算；旧 ordinary/default调用不改。具体返回类型实施前与 Root 确认，任何新增核心 wire 不隐式发布。

原生输入应尽可能为 typed immutable private plan，所有 getter/callback 防外部 mutation。没有 fake NativeBinding/receipt/capability；回调必须是真实 Store/P/R/floor 验证，不以空闭包放行。

## 事务状态、旧 Boot 恢复与 slot

instance slot 只有 empty → reserved → planned → completed；在原 instance 串行区（`perform` 当前为 synchronized）及 Boot→Session 锁内操作。

- 在任何恢复写前校验实际 BootCurrent、environment 和已 reserved scope。错误环境/旧实例被新 Boot 调用，不能触发合法旧 witness 恢复。
- empty 时可先完成准确旧 target Boot 的 witness。恢复旧事务不会冒充本次 realm 授权；之后读取真实 stable current。
- 无 slot 且 current.bootId==当前 Boot：新 bridge 不能从磁盘认领旧 realm，也不再 bump。当前同 bridge 已有 completed slot 才可 exact replay。
- reserved：固定 app/installation/boot/environment/native realm 一次，失败不换 realm。
- planned：在第一次 witness syscall 前固定 raw、before/target fence、tx、candidate hash、准确 target commit/version/digest；未知回复不可重新 seal/生成不同 candidate。重试 durable witness 必须 byte exact，第三 active/他人 target 拒绝。
- completed：只释放私有 raw 大对象，不清 scope/target fact；重复调用重新核 FINAL/P/R/possession、stable current/asset、准确 target fence/cipher/floors，不推进 revision/floor，不设置 v2 attachedBoot 或返回 snapshot。
- 真新进程/新 Boot 可先恢复旧准确 +1，再本次新 Boot +1；generation 不变。新 Boot 旧实例拒绝，真正新实例最多一笔。并发两个实例经真实 Boot→Session 锁仅一笔，同 Boot loser unavailable/blocked。

Android OS floor alias仅持 version/digest，**没有 transactionId**。tx 的来源由 AEAD witness 与仍耐久 exact inner body 证明；不能声称相同 alias 证明 OS 保存 tx。GC 后 completed slot 以原 instance 内存 tx/准确 candidate/fence/commit tuple及真实 stable 验证结果重放；无 slot 的新实例不能恢复业务 owner。冷重启无 witness/inner 时只认真实 FINAL+永久 P/R+stable current/asset/monotonic floors，不凭摘要虚构历史 tx。

## 合法恢复矩阵与 GC

| 现场                                                                | 行为                                                                                                                        |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 未 FINAL 的 C/outer/inner                                           | 只走既有 enrollment；不得同时接受 attach witness。完成 FINAL+准确旧 GC 后才新 attach。                                      |
| FINAL + witness、active-before、合法 after-prefix                   | 核完整 before vector/projection/旧 asset，准确 inner 可恢复；缺 inner 仅此分支能按同 body/tx/candidate 重建，nonce 可不同。 |
| FINAL + witness、active-candidate、all-after                        | 核准确 candidate/full stable/asset；有 inner 必须 exact。缺 inner 只能收尾，不重建、不推进 floor。                          |
| FINAL + 无 witness + foreign inner                                  | 保留拒绝，不走旧 recover/prune。                                                                                            |
| FINAL + witness/inner 均 absent                                     | 真 stable 与 FINAL/P/R 验证后，显式 sync 已验证 root，不能把 unlink 后 fsync 未知当已耐久完成。                             |
| staged C 复现、P/Rtemp 非法、坏 asset/FINAL/第三 cipher/乱序 floors | 保留拒绝；不采纳/清理/重置。                                                                                                |

witness temp 完整 write→file fsync→root sync→same-FS rename→root sync→readback；formal replay 重 sync file+parent。保留最后可认证恢复依据，不在异常 finally 删除唯一耐久文件。witness 先于普通 WAL/任何 floor。正常 typed commit 使用显式 retaining，不调用旧普通 recover/temp garbage。实际 stable 读回后 exact inner unlink→root sync→exact witness unlink→root sync；任何 absent 重试仍需同步该已验证 parent。provider action 退出后不外逃 scope，不重入上游锁；proof/action/checkpoint 分离。

## Android 实际逐阶段磁盘峰值

不能沿 iOS Keychain active 在系统 DB 的简式：Android `state.enc` 和 atomic candidate temp 都在 Sessionroot，必须同时计入。

B 为真实全 root 递归库存，扣除**已认证**本事务的 P/R formal、witness唯一角色、准确 inner、准确 active 角色后余量。未知 stale/普通 `.foundation-commit-*` temp 全计入 B，不删除腾空间。没有按固定文件名直接减账；错误角色先拒。P/R 原 reserve147456B不变；安装材料、lock、asset及其它文件均按实际值计入 B。

令 A=当前准确 source cipher bytes，T=本次准确 target cipher bytes，W=本次准确 whole witness bytes，J=实际 ordinary inner 预编码封装 bytes（另受旧 limit）。stage upper bound逐一核：

| 阶段                                  | 本事务角色 bytes（另加 B+147456） |
| ------------------------------------- | --------------------------------- |
| witness唯一temp/formal、未建inner     | A+W                               |
| inner temp→formal（无重叠第二formal） | A+W+J                             |
| floor已推进，写新active temp前/中     | A+W+J+T                           |
| active rename已完成                   | T+W+J                             |
| inner GC后                            | T+W                               |
| witness GC后                          | T                                 |

现有 foreign/stale temp 不是上表的已认证角色，继续全计 B。重放按准确当前 before/target 与角色重新分段，不把已替换 source 当不存在的永久附加，但新 source+target temp 不能漏。若旧 primitive 在创建临时 journal/active 前不能接入 inventory checkpoint，需要在其 explicit native-only typed mode 增加检查 seam，不能只在 builder 检一次后声称覆盖所有写。不得修改旧 default。每个阶段 whole root≤16MiB；exact/+1 使用同一个固定 test-only plan，计真实 JSONObject/AEAD/Base64/envelope UTF8 bytes，不靠未知 padding 字段。

## 可执行验收与边界

1. 新原生 helper/真实 Store+Boot+实际 attach：schema3 anon/auth/expired、refresh 清理、transition/pins/credentials/resources/receipts完整保留；旧 owner 仍不获得新 fence 操作权。
2. AEAD 正确但非法 delta（generation、phase/account、凭据、transition owner、receipt/pin/closed/head变化）、bad numeric/UTF8/duplicate/unknown/AAD/tx/候选哈希，以及容量坏请求在 witness/floor 前零恢复零新写。
3. actual native instance repeated attach、丢 reply、reserved/planned/completed异常、错误 Boot/env 恢复前零写、同 Boot 新实例拒、旧 pending→新 Boot exact +2、8线程/两实例真实锁竞争最多一次。
4. witness temp/file/rename/dir未知、短写/ENOSPC、每 floor、active temp/rename、inner/witness GC/dir-sync 的真实子进程 SIGKILL+新JVM恢复；same exact candidate/tx（nonce重封仅允许明确分支）。
5. 真实16MiB exact/+1、最大token/斜线编码、unknown stale全计费、source+target temp同时在盘；wrongrole/父目录替换/symlink/FIFO/noBackup0771/uid/gid规则；FD成功/异常重复关闭不泄漏。
6. 当前 Gate/provider/publication/ordinary/retained 旧回归及完整 SDK/React whole-Gradle 编译；默认 disabled v2 baseline 不变。主机 Keystore/KeyInfo模型与 SDK/实际设备证据分列。

尚待 Root 对 Android 10-field witness/投影/阶段式和具体 seam 最终审核；iOS 接受不自动等于 Android 实现通过。此计划不代表代码已落地，不声明 typed attach business ready。
