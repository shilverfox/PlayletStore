# B15b Session v3 codec 与凭据密钥生命周期接线审计

状态：**只读源码审计与最小实施建议，待 Root 评审；没有修改运行时、原生源码、冻结合同、fixture、服务或设备。** 本文基于当前真实 Session、A1/I1 policy、prepared commit 和 native candidate helper。它不将独立函数测试记为正式 Session v3 能力。

## 1. 结论与最小改动顺序

目前可复用的是 v2 Session 持久事务、纯 lifecycle policy、原生 canonical/HMAC 子函数、受控 prepared commit 原语。**真正双版本完整 Session codec、v3 凭据密钥 enrollment、prepare/commit 授权以及四域确认尚未接线。** 不能直接在 bridge 新增几个方法后声明 v3 ready。

最小实施顺序为：

1. 双端新增完整、严格、显式 v2/v3 codec 与统一分区预算；接入现有 stable/candidate/WAL 验证器，先使真实 v3 candidate 能通过准确 floor 绑定。
2. 增加 native-private candidate HMAC key 生命周期；仅经认证迁移/首次 enrollment 建立，缺失或变更保持 blocked。不要更换已有 AES/installation 来迁就新 key。
3. 将 begin/fail 的关闭水位、prepareCandidate、commit 重算比较和 refresh 接入同一 Boot→Session 事务；保留准确资源 pins。
4. 增加五个显式 Session lifecycle bridge 方法，并接四域真实 admission/confirmation。未齐域只能 blocked/unsupported，不能回完整 capabilities。
5. shared/Host 改用 v3 native ACK/candidate 流程，最后进行保留数据覆盖安装与真实设备验收。

以上不能只改 policy。Android 的 SessionStore、MetadataCommitPolicy、Debug/Network adapter；iOS 的 FS\* loader/save/config、FSP、Debug/Network adapter；shared Coordinator 与 Host factory 都在必要变更面内。Image/Storage 的真实 producer/独立头仍是另行实施的前置条件。

## 2. 已有真实实现与未接线边界

| 部件                         | 当前真实代码                                                    | 已有能力                                                                                                                     | v3 必须补齐                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android Session 存储         | `FoundationSessionPackage.kt:22–114`，`FoundationSessionStore`  | noBackup 中 v2 state、AndroidKeyStore AES-GCM、安装 ID、Network/Debug/完整 cipher 三个 protected floor、普通 recoverable WAL | 完整 schema3 解码/编码与分区预算、显式 head 校验及其 floor 绑定、迁移恢复入口                                                                      |
| Android WAL candidate policy | `FoundationMetadataCommitPolicy.kt:7`；SessionStore `wal()`     | 验证旧 networkRetirements 和 debugRegistry 与旧 floor                                                                        | 不能对 schema3 仍硬取旧字段；必须按明确 schema 分支验证完整目标及旧 negative sidecar 引用                                                          |
| iOS Session                  | `FoundationSession.mm:27–75`                                    | 私有 Application Support 目录、CryptoKit AES-GCM、加密 ledger 入 Keychain、anchor、protected commit floor、普通 WAL          | 完整 formatVersion3、分区预算、sidecar/composite loader、精确 key enrollment                                                                       |
| iOS prepared wrapper         | `FoundationSessionPreparedCommitV3.h:60` 的 `FSPCommitPrepared` | exact inner plan/source floors、外层 durable authority 强制回调、准确 prepared replay                                        | **仍直接用 FSCommitConfig；FSDecodeCipher→FSCheckState 只接受 formatVersion2**，不能提交实际 v3 ledger                                             |
| 纯 policy                    | `FoundationSessionLifecyclePolicyV3.kt/.h`                      | Current/Candidate/PendingCleanup 校验、关闭水位、确认与 compaction 计划；真实 native harness                                 | 不是完整 ledger codec、没有 credential mint/compare/prepare mutation、没有物理 producer 清理；当前 A/I policy 对非 null migration 明确 unsupported |
| Candidate crypto             | `FoundationSessionCandidateCommitmentV3.kt/.h`                  | 实际 canonical version1、HMAC-SHA256、固定 32B 比较、同 golden 与 SDK 编译                                                   | 不建 key、不检查 live pending/当前 expiry、不操作 ledger/bridge；合成 key 测试不证明 OS key 生命周期                                               |
| 正式 Host                    | `host-session-platform.ts`、`host-session.ts`、`fenced-v2.ts`   | 真实 v2 attach、各 cleanup provider、Query 和资源 scope                                                                      | 仍 v2 completed 数组 ACK、preCommit 不携 ticket/credentials；未消费新 lifecycle 方法                                                               |

特别区分：`commit-v3.marker`/`FSCommitFloor` 的 v3 是 B15a **提交原语版本**；当前 ledger 仍 formatVersion2。Android 密文字节前缀 2、iOS anchor payload formatVersion2、bootstrap.marker 的 v2 也分别是现有封装/锚/安装标识，不应随 ledger 升级机械改名或重建 key。

## 3. 现有 load/save/floor 与 key 实况

### Android

`installation()` 使用 `foundation-session-v2/installation.id` 的既有 UUID；AES alias 为 `foundation.session.v2.aes.<实际 packageName>`。state 使用原有 packageName+NUL+installation AAD，普通 WAL 使用独立 `metadata-prepare-v1` purpose。旧 `network`、`debug` floor alias 与 `commit` alias 各自保留当前版本，不是三个可替代锚。

`read()` 先 recover，再 decode；`validate()` 只接受 exact `{schema,state,credentials,pending,receipts,networkRetirements,debugRegistry}` 且 schema=2。旧缺 debug/network 字段的补默认仅为兼容旧 schema2，**不能复用此方式给 v2 增补空 lifecycle 自动升级**。`write()` 先核验现有稳定 ciphertext/floor，编码准确 candidate，再交 WAL。

新双分支 decoder 必须也进入 `wal().validateCandidate`、stable read、write 和 prepared commit；不能只使公共读取接受 schema3，而 WAL 恢复仍拒绝同一候选。`FoundationMetadataCommitPolicy.session` 目前硬绑旧两个字段，也必须分支。升级后旧 negative set/floor 不应被空数组替换；旧 Debug floor 绑定如何从 legacy registry 转向 head，必须用认证迁移计划的准确 before/after 处理，不能自行删 alias 或推算摘要。

AES key helper 的 encrypt 路径有 `key(true)`。当前合法路径依靠先读/验证旧盘面阻止丢 key 后重建；v3 新入口不得直接调用加密或把错误转换为 fresh bootstrap。installation.id 存在但 state/key 缺失不是新安装授权。新增 HMAC key 也不能借此 create=true 恢复已存在授权。

### iOS

当前 `installation.secret` 是私有文件中的 32B 原生安装材料；installation=`FSHash(key)`。它被现有代码用于 AES、anchor HMAC 和 WAL 加解密。**它不是已经存在的独立 Keychain candidate HMAC key。** ledger ciphertext 才存于 service `foundation.session.v2.<bundleId>.<installation>`、account=`ledger` 的 WhenUnlockedThisDeviceOnly Keychain；protected floor 在同 service 的 account=`commit-v3`。

`FSLoad` 验证 secret/bootstrap，构造 FSCommitConfig，恢复普通 FMC WAL，然后读 Keychain、解密并验证 anchor。`FSCheckState` exact 固定 formatVersion2；`FSSave`、config 的 validateStable/validateCandidate/finalize 全部经过该函数。FSP 不绕开这条链，所以现 FSP 的准确事务验证可以复用，schema3 能力不能假定已有。

最小改造保持既有 installation、AAD、Keychain service 和 anchor 验证协议；增加显式 payload 版本分支。不要把旧 anchor formatVersion2 当作旧 Session payload 必须为2。composite reconcile 必须位于经过安装材料验证之后、普通 FMCRecover/FSDecodeCipher 之前，验证准确 outer/asset/inner candidate；成功后仍由同 config 校验实际目标。没有 outer 认证时不得用调用方内存对象制造 candidate。

现 FSLoad 在缺 secret 时只检查本地 anchor/bootstrap/WAL/commit marker 后才能返回 fresh；v3 必须同时纳入新 enrollment/composite/sidecar 痕迹。已有安装无法因文件丢失而确定原 Keychain service 时，不能声称“未发现 ledger 所以新安装”；需要受保护 enrollment 绑定检测或明确 blocked，不能生成新 secret 绕过旧身份。该保护的具体 native record 见第6节待评审项。

## 4. exact 私有 schema：复用冻结类型，不新增隐式字段

完整字段集来自 [冻结 core wire](../contracts/session-lifecycle-v3-wire.ts:372)，实现时每个字段/union 都需要 native runtime 校验。

| 层                              | exact 字段                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android v3 顶层                 | `schema:3,state,credentials,pending,receipts,lifecycle,debugHead,networkHead,lifecycleReceipts`                                                               |
| iOS v3 顶层                     | `formatVersion:3,fence,phase,accountId,expiresAt,credentials,pending,refresh,receipts,order,lifecycle,debugHead,networkHead,lifecycleReceipts`                |
| lifecycle                       | `formatVersion:3,producerClosedThrough,enrollment,candidates,candidateAuthorization,cleanupConfirmation,migration`                                            |
| 唯一当前 candidateAuthorization | `ticket,identity,credentialCommitment,admitted`；commitment 是 native-private lowerhex64，admitted 仅固定四域 coverageId                                      |
| candidate pin                   | `ticket,identity`；最多4、无重复，授权槽释放不自动释放仍被资源引用的 pin                                                                                      |
| cleanupConfirmation             | null 或 `ticket,previous,domains`；domains 仅 debug/image/storage/network，每项 exact `coverageId,headRevision,basis`                                         |
| DomainHead                      | `formatVersion:3,domain,installation,appId,revision,environments,live,legacy,references`；按 domain 解码准确 payload/reference union，不能只验证 summary 数量 |
| lifecycle receipt               | `operationId,requestCommitment,result`；result 按准确方法 union 解码，含凭据请求必须 native keyed commitment，不保留原始 token                                |

Android pending 保持 transition `{kind,ticket,ownerBoot,ownerRealm,cleanupPrevious,acknowledged,intent}` 或 refresh `{kind,ticket,ownerBoot,ownerRealm,deadline}`。iOS pending 保持 `{ticket,intent,cleanupPrevious,acked,bootId,realmId}`，refresh 是独立字段 `{ticket,deadline,bootId,realmId}`；不可套 Android pending.kind。

完整 codec 必须关联公共 credentials/phase/expiry、pending owner/票据、lifecycle 与两个 embedded heads、引用的旧 immutable negative asset；Image/Storage 外部头仍需原生持对应锁验证。冷 attach 前的 retained snapshot 可含旧 owner，只能加载/封闭/恢复，不可直接授予 fresh producer、candidate 或 ACK。

数值必须单独收紧：当前 Android v2 safeInteger 先转 Double，iOS FSInteger 先取 doubleValue；v3 full codec 不能照搬后把高精度原生 fractional Number/NSDecimalNumber 取整接纳。应按实际原生数值的精确整数性、非bool、安全区间校验；仅指定水位可为-1，generation/revision/expiry不放宽。新 crypto helper 已对 native high-precision fractional值加反例，full codec仍待实现。普通JSON parser本来就可能把小数token舍入到同一个Number，不能声称后置codec能恢复已经丢失的原始lexeme，更不能把该舍入等同于新增账号授权。

Current 仅 ready active，identity.generation=fence.generation；PendingCleanup 是准确旧 previousIdentity 与**当前** currentFence，previous.generation<current.generation；Candidate 是 cleanup 已原生 ACK 后的 target identity、currentFence、transitionTicket，不能用 transitioning 的 null account 当 active Current。

分区计费执行 [已定预算](session-v3-persistence-budget.md)：base 98304、lifecycle 65536、debugHead 393216、networkHead 131072、v2/v3 receipts 合计196608、整个明文901120、完整密文1048576 bytes。回执合计最多256；序列化真实 UTF-8/转义/封装全量计费、分区不互借。Android 现有更小 WAL 实际上限不放宽；ordinary WAL 最高2MiB，composite purpose 4MiB/metadata64KiB/磁盘峰值16MiB独立。

Foundation NSJSONSerialization 与 Kotlin/org.json 对斜线、转义的编码可不同；同一语义对象不代表两端serialized byte数或cipher digest相同。每端用自己实际写盘encoder产物计费/绑定，并原样恢复自己的candidate；不能拿另一端估算长度、用字符数扣预算或重序列化后假称cipher byte相同。跨端canonical HMAC消息是另一个已冻结二进制协议，不等于要求所有ledger JSON字节跨端一致。

## 5. bridge 与同事务 credential transition

保留现 public v2 `attach/getCapabilities/execute/inspect` 精确公共形状；新增方法 exact I/O 只引用 [SessionLifecycleMethodsV3](../contracts/session-lifecycle-v3-wire.ts:255)，不另写省略字段的伪 binding。

| 新方法                                                                                                  | Session 原生必须实现的行为                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getLifecycleCapabilitiesV3({protocolVersion:3})`                                                       | 只有全部 codec/WAL/producer/candidate/native-confirmation/storage lease 真实可用才返回完整固定 capabilities；本切片不能先填 true                                        |
| `ensureLifecycleV3({protocolVersion,operationId,fence})`                                                | 单次既有 attach 之后、任何 begin/preCommit producer 之前；验证当前 fence、完成/恢复可信迁移，四域完整 ready 或明确 blocked，禁止第二 attach                             |
| `prepareCandidateV3({protocolVersion,identity,currentFence,transitionTicket,operationId,credentials})`  | 同 OS 锁验证准确 live pending 已ACK、target与intent、binary appId、当前 expiry；调用真实 native HMAC helper，写唯一授权槽与pin，回 prepared context而不回 secret/digest |
| `acknowledgeCleanupV3({protocolVersion,previousIdentity,currentFence,cleanupTicket,operationId,query})` | native 读取四域 durable confirmations，不采信 JS completed/receipt；Query 是本 realm settled/冷 realm absent 的独立证据，不能补成第五个 native 域                       |
| `inspectLifecycleOperationV3({protocolVersion,bootId,environment,operationId})`                         | retained 窗口内返回准确历史结果，缺失/裁剪是 unknown观测；不授予 current authority，不证明未提交                                                                        |

schema3 下 v2 `execute(kind=acknowledgeCleanup)` 必须在缓存重放/写回之前以 **bridge `E_LIFECYCLE_V3_REQUIRED`、零持久写**拒绝；不能在 v2 Receipt.code 添加新 enum，更不能从旧 completed 数组制造 v3 ACK。当前 iOS result wrapper统一抹为 E_SESSION_UNAVAILABLE，Android perform统一抹为 E_SESSION；新 bridge 要保留准确已声明 v3 错误边界，不泄露内部异常/凭据。

同事务 hooks：

- begin/fail 成功 generation+1 时，以 native before/after 调 closeBefore，关闭整笔被替换代，清准确旧 authorization/confirmation；资源 pin 与未知 outcome 留存。不能只关闭更早 cleanupPrevious 而漏旧 candidate。
- prepare 重复同票/同 exact target 可幂等；改 account/token/expiry/refreshToken presence 或内容拒绝，不更新旧授权。结构/当前expiry检查属于 Session，crypto helper 不代做。
- candidate admit 仅写四个 coverageId 准入槽，不创建空业务资源、不授权下载/执行/图片选择/存储写。
- commit 同锁重新验证 pending/fence、target、四域 admission、最新 expiry；lowerhex严格解码32B，重算 canonical HMAC，调用固定32B比较。成功 credentials/state/pending/authorization 一起进入 durable candidate。不能仅比较格式或公开 SHA256，也不能对 changed target 重新prepare替换。
- refresh 保持 generation/enrollment/producerClosedThrough，维持 native expiry/deadline/owner 校验；只正常推进 public revision。不得因 refresh 清空 lifecycle/head 或复用 refresh ticket作为transition candidate。
- fail/new begin 清当前授权但保留必须 reconcile 的资源 pin；不保存已失效 key 下的授权并尝试用新 key 重算接受。

operation ID 保证按 [retention补充](session-lifecycle-v3-operation-retention.md) 限定于 retained 窗口。冻结 wire 的 `not-recorded` 只能解释为 unknown；不能推导未提交或凭缺 UUID 返回 E_HISTORY_PRUNED。真正 producer 一次性执行另依 native-issued ordinal/context，不靠回执永久去重。

## 6. candidate key 生命周期的最小 native-private 面（待评审）

已批准原则是 app/install/独立purpose保护、缺失/变化 blocked、不得导出JS；**具体 enrollment record/alias/崩溃原子协议尚未冻结**。本文不擅自把字段塞入冻结 SessionPayloadV3。最小需要的内部职责如下，方法名为实施建议而非新 bridge：

| 内部职责                   | 精确输入/输出与约束                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadExistingCandidateKey` | native实际 appId、已验证 installation、固定canonicalVersion1/purpose；输出 native key handle或明确 missing/blocked。不可 create，不由JS传 alias/path/key  |
| `enrollCandidateKey`       | 已验证 stable source 与 durable migration/enrollment transaction binding；仅首建/合法迁移，单槽有界；输出同 native key handle，重复同已认证事务不得换 key |
| `compute/compare`          | 从已经核验的 target提取 `{identity,transitionTicket,credentials}`，复用冻结 helper；只在native内传32B HMAC，持久化lowerhex在wrapper做                     |
| `recoverEnrollment`        | 仅验证准确已耐久 enrollment/迁移事实与既有 key；不能从随机 orphan key/文件推导已经获得新授权                                                              |

建议后续单独冻结一个 **native-private** 绑定记录，字段最少为 `{formatVersion:1,purpose,canonicalVersion:1,algorithm,appId,installation,keyId,enrollmentTransactionId}`，固定 purpose/algorithm 字面值、keyId由native产生。记录的保护/防替换证明与 keyId→准确 key 的关联是必要部分，**仅记录随机 keyId 并不证明 key 未被替换**。Android宜以独立 KeyStore HMAC key+受保护 enrollment/floor关联；iOS宜独立 ThisDeviceOnly Keychain key或按已批独立purpose方案派生。若选择派生，须另冻结算法和材料来源；不能直接复用现 installation.secret 原字节作为新 HMAC key并声称独立purpose已实现。

绑定记录是新提案，具体 protected path/Keychain account/alias、key possession binding、同迁移 journal 提交/恢复顺序需要 Root/A/I 共同冻结；未决定前保持 unsupported，不增加假ready。重点反例为：key 已创建但 enrollment 未durable、enrollment durable而key缺失、same keyId被换key、旧 source回滚、旧v2 binary尝试写已enrolled盘面。不能在异常时清 marker/reset；合法未完成同一事务可继续恢复原 key，无法证明则 blocked。独立 alias/key不删到重新入主。

## 7. v2→v3：保留的是准确数据与候选字节

### 已有普通 WAL 与准备候选

先完成既有普通 WAL 的准确恢复、验证稳定 source/floor，再构造迁移。若已存在认证 composite，则先 reconcile composite，再进入普通恢复/读取；不能普通 recover 先采纳一个与 composite 不匹配的 inner WAL。已有 prepared candidate必须按准确原cipher/tx/floors完成，不得解密后重新加密“同内容”替换，也不能用空v3 candidate覆盖旧未完候选。

native loader应先在锁内检查固定composite位置并读回完整认证prepare，核对完整source cipher hash、平台完整source floors/anchor、exact两份candidate及inner plan；已有composite时不能仅凭内存摘要先跑ordinary recover。首次无composite时才走旧ordinary恢复并重新读回完整stable source，再生成唯一计划。composite durable readback后继续以同一source/target/合法floor前缀证明恢复位置；这不是再用旧loader强行读取已经部分发布的schema3。

旧 Network ≤12000 negative hashes必须完整进入固定只读 immutable encrypted sidecar。composite 同时耐久保存 exact asset candidate 与 exact Session3 candidate、完整 source floors、预分配 inner sessionTransactionId；asset落盘/fsync/readback后才prepared发布同一Session候选。Android固定三floor；iOS固定两floor且保留完整 protected tx和HMAC anchor。无引用 orphan不采纳，有引用缺坏asset blocked。FSP 与 A prepared primitive仍需要完整 v3 decoder、outer codec/recovery和真实迁移调用者。

### 旧凭据与 restoreCandidate 的不可混淆

| 可信旧 source 情况                                         | 可保留事实                                                                            | 不可推断/处理要求                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| authenticated，credentials仍在durable ledger               | account/expiry/credentials与原generation；迁移保留准确私有值，不能绕 authProvider验证 | 不能迁移时顺便 tombstone/null掉凭据当logout；ready恢复后新begin仍走正常验证流程           |
| begin已提交，transitioning/blocked，credentials已tombstone | pending cleanupPrevious公共状态、ticket/owner、真实Debug escrow/资源引用、已存receipt | cleanupPrevious不含token；不能根据账号/历史receipt生成credentials或假anonymous成功        |
| 首次begin成功响应中的restoreCandidate仍在当前JS内存        | 只能供当前授权流程调用 authProvider；后续 v3 prepare绑定最终验证后的credentials       | 不可把内存candidate当旧盘恢复权威；改票/换realm即不能冒充原票据                           |
| begin回复丢失或bridge重建后只有receipt                     | **两端现entry只存requestHash/receipt及可选cleanupPrevious，不存restoreCandidate**     | inspect不会恢复该secret；维持明确blocked/重新认证，不能宣称迁移可无损恢复已经不存在的凭据 |
| old owner pending在cold attach后保留                       | retained codec可加载并保留候选/资源pins，下一次受控begin/reconcile处理                | 不能把owner改成当前realm后直接ACK/commit，不自动造授权槽                                  |

这里“保留旧候选”分别包括 **WAL中的exact encrypted commit candidate**、**已有原生资源candidate引用**，不等于承诺恢复 v2 仅在响应里的 credential candidate。若要新增durable restore-secret机制，需要另评审私有schema/生命周期；不在本次最小接线里悄悄扩展。

旧 schema2迁移目标超预算、缺mapping/opaque资源/未知stage/floor领先无认证WAL时保留source并blocked。不降generation/coverage、不删旧key/floor、不把历史completed一概当无引用。schema3 active/floor/enrollment后禁止降回v2；新loader必须拒绝旧格式写入新状态，而旧binary的exact loader应失败，不允许重置后重新成为owner。

## 8. shared/Host 消费点与验收门槛

`FencedSessionCoordinator.create` 当前只协商v2并单次attach。后续应在同次attach后调用真实ensure，在任何restore begin前通过v3准入；不要为preflight增加第二attach。`transition()` 当前clean后发 v2 completed数组ACK，随后只向preCommit传account/fence，无ticket或credentials，因此不能只在当前Host preCommit里追加prepareCandidate：它拿不到准确凭据目标。必须在Coordinator已拿到authProvider最终凭据后，新增携准确ticket/target的v3 prepare/admit/commit分支。

`host-session.ts` 的 cleanup providers继续做真实物理屏障，分别改为能建立准确nativeconfirmation的v3入口；Query仍真实cancel/clear/settled。`host-session-platform.ts`当前创建v2Network/Debug/ScopedStorage provider，缺任一完整v3 provider就诚实blocked；不能把原factory结果包装成capability true。candidate只admit，现preCommit打开Storage anchor等实际资源的做法不能照搬成candidate producer。

实施验收至少包括：

- [ ] 双端真实 full codec v2/v3、unknown/missing/type/跨分支字段拒绝；旧expired credentials仍可加载以便正常expire处理，current授权单独拒过期。
- [ ] 每分区/全量预算exact边界/+1、最大转义token、receipt合计字节、普通WAL/密文封装；超限在floor/资源I/O之前零写。
- [ ] FSP/Android实际Session prepared adapter提交**真实v3 payload**与各cut恢复；不能仅用v2测试payload证明codec已接线。
- [ ] 合法v2 source/旧pending/WAL候选保留；缺key/floor/sidecar、改key、opaque/unmapped、降级写入均blocked且盘面不reset。
- [ ] 原生保护key真mint/重复enroll/丢reply/冷恢复；Android非导出key实际Mac、iOS实际Keychain保护和锁屏失败，合成native helper测试不替代。
- [ ] prepare错票/错账号同代/变token/expiry/presence拒绝；commit重算匹配、四admission缺一拒绝、刷新revision不重开旧代、newbegin/fail保pins。
- [ ] schema3旧v2ACK缓存/新请求均zero-write拒绝；四真实nativeconfirmation缺一不能ACK，Query不能代替，native错误透传受控。
- [ ] retained UUID裁剪后unknown不重放副作用；actual Host切换/冷启/refresh与资源失效，覆盖安装不清盘，最终设备证据单独验收。

本文仅新增审计文档，没有执行上述待开发门槛，也没有重新运行设备、服务或声称完整v3可用。

Root 补充的独立证据：`artifacts/p1-batch15b-native-candidate-validation.json` 记录了精确新Android helper在ART/API34上使用独有UUID alias导入公开合成32B key，`key.encoded=null`、实际AndroidKeyStoreBCWorkaroundProvider完成19golden/35negative/608篡改比较并清理该alias/root。此事实由Root执行，本审计没有操作设备；它补足真实非导出handle与Mac provider可用性，仍不等于正式安装key enrollment/持久生命周期、Session prepare/commit或真实业务密钥验收。
