# B15b iOS schema3 原生 attach reducer 最小方案

状态：仅下一片实施提案，等待 Root 评审；本文件之外不改当前104项冻结源码/依赖。此方案不开放 shared Host、不放宽 `FSP3Store.metadataOnly`，不提供四域 ACK 或完整 v3 capability。

## 已核对的实际约束

- `FoundationSession.mm` 的 v2 attach 在 Boot→Session 锁内 load，首次构建 anonymous；旧 state 则要求不同 boot、环境不变，写新 boot/realm、清 refresh、revision+1，generation不变。`_realm` 仅提交后赋值，旧代码不保证 commit 成功但回复/实例赋值丢失时同次调用重试可恢复。
- fullcodec3 将 `FSLV3RetainedSnapshot` 用于持久读取，允许准确保留旧 owner 的 pending；正向 `FSLV3Authority` 仍要求 pending boot/realm==current fence。`FSLV3CloseBefore` 只服务真正 begin/fail 的 generation+1 负向封口，不适合 attach。
- 私有 FSP3 metadataOnly 将完整 fence/public/credentials/pending/refresh/receipts/lifecycle facts固定；因此不能拿 `writeV3` 直接写 attach，也不能以放宽该检查代替独立 reducer。
- FINAL/P/R永久保留时，现 FSP3 ordinary route拒 candidate-key files；publication 的 FINAL无C分支拒任意普通 WAL，gate的 stableFinal也要求稳定 active。这是当前无 schema3 writer 窄片的保守边界，下一片真实 attach writer必须补准确普通WAL识别/恢复，否则 floor/active/anchor 中途强杀会先卡在 preBoot。

依据：[冻结 wire](session-lifecycle-v3-wire.md)、[内部 exact types](../contracts/session-lifecycle-v3-wire.ts)、[当前门禁切片](b15b-ios-candidate-enrollment-boot-session-gate.md)。原组件/历史测试证据不重写。

## 选择的最小 attach 变更

已有真实稳定 schema3、OS FINAL、永久P/R与历史 immutable asset验证通过，且新 native BootId 是真实 Boot 当前 scope时：

| 字段 | native attach规则 |
| --- | --- |
| formatVersion / installation / environment | 保持3 / 精确原安装 / 原环境；无环境切换、无fresh source |
| fence.generation | 完全不变；不得闭代或重新启用旧producer |
| fence.revision | 新逻辑 attach准确+1；MAX溢出拒绝，不采用max/caller版本 |
| fence.bootId / realmId | 新 boot由真实BootCurrent验证；realm由native实例首次生成并固定，不接受JS传realm |
| phase / accountId / expiresAt / credentials | 完整逐字段保留；存储的过期凭据仍保留，不把attach当续期/登出/restore；后续Current gate自行拒过期 |
| pending | 完整保留ticket/intent/cleanupPrevious/acked/旧boot/realm；不重绑定旧票、不假装native cleanup已做 |
| refresh | 与现v2一致设置null，旧realm refresh请求从此失效；不改变原 credentials/expiry |
| receipts / order / lifecycleReceipts | 完全保留，不新增 operation cache/永久attach回执 |
| lifecycle全部字段 | 完全保留closedThrough/enrollment/candidates/authorization/confirmation/migration；不清资源pin、不创建覆盖、不变migration完成域 |
| Debug / Network heads及全部 refs | 完整保留，revision也不变；不重算不同内容或触碰Image/Storage/module物理资源 |

旧pending在newrealm只是可保留的认证历史；fullcodec retained分支能读，不意味新realm可继续旧candidate/ACK。所有正向旧票请求仍 `E_STALE_FENCE`。后续真正native begin/fail按已冻结负向close规则换新票并关闭before代；这不由本attach偷做。旧candidate/auth/confirmation原样保存仍受 pin保护，不能因“old realm”静默丢弃。

## 同次调用重入与冷进程语义

每个 FoundationSession实例有一个native-only attach attempt slot，包含真实目标boot/environment、native随机realm和发起前观察。完成参数检查后、任何提交前建立一次；所有重试复用同一slot，不能每次new UUID。

- 相同实例/相同真实boot/environment、当前准确realm已等于该slot：重新验证同身份/稳定current，返回当前native snapshot，零新revision/floor推进。不得用别实例猜到的boot直接认领。
- 首次提交成功但reply/实例完成标志丢失：保留slot，通过准确WAL恢复后辨认同目标realm，零重复bump。若其他原生操作已改变identity/generation，拒绝旧attempt，不把新事实覆写回旧candidate。
- 不同boot/environment复用同实例拒绝；环境不能迁移。
- 新进程没有旧slot，不声称“无限期全局exactly once”。真实 Boot cold begin产生新boot；先完成已耐久旧attach意图，再为本次新boot执行一次新的attach，故可能看到两个有凭据的revision进展，分别属于两次真实Boot逻辑attempt。
- 同一boot下无旧slot的新bridge实例不能凭current boot成功冒领旧realm；应明确拒绝。真实RN realm更换必须先走现 Boot getState / prepareReload产生新boot，不能第二次attach掩盖它。

该语义保证每个准确native attempt最多一次revision bump，不保证任意进程重建后返回完全相同历史reply。attach仍没有新增public operationId字段或回执。

精确字段、定位、编码计量及阶段峰值见 [witness exact附页](b15b-ios-schema3-attach-witness-wire.md)。

## 需要 Root 批准的新私有 attach witness

**尚未批准的新持久格式提案，不实施前置默认。** 现 ordinary WAL1只有beforeCipherHash；active已经candidate后，旧before明文不可重建。仅能解密fullcodec不能证明 pending plan满足上述准确attach差量。需要将创建时真实稳定before的最小证明耐久，避免接受任意可解密schema3 WAL。

建议独立单槽 `session-attach-prepare.enc`，独立purpose `session-schema3-attach-v1`。外层exact：

```text
{formatVersion:1, transactionId:UUID, cipher:canonicalBase64}
AAD = purpose + LF + actualAppId + LF + installation + LF + session + LF + tx
```

认证body exact建议：

```text
formatVersion:1
purpose:'session-schema3-attach-v1'
appId / installation / transactionId
beforeFence: exact original Fence
beforeRefresh: exact original refresh|null
immutableFactsDigest: sha256(nativeCanonical(original payload minus fence/refresh))
sourceFloors: full iOS protected tuple + stable file anchor envelope/tag
inner: exact ordinary WAL1 plan (including tx/candidateCipher/hash/fixed before/after rows)
```

不保存before credentials或第二份before cipher；immutable digest只在该加密purpose中，不进入日志/receipt。candidate自身仍包含准确原凭据。body/outer严格UTF8、native数值、decoded duplicate、canonical同bytes；tx与inner相同、不重分配。该summary是原生在真实稳定source上构建的认证before事实，不是JS hash/proof bool。

预算建议：witness完整外层≤2MiB、去candidate字段的metadata≤16KiB（均需Root批准并实际编码计量）；普通WAL≤2MiB/rawcipher≤1MiB/fullcodec880KiB全不变。whole-root≤16MiB继续计该witness formal+唯一temp、普通WAL formal/temp、P/R reserve、asset与其它实际文件；只扣经认证同事务角色，不以文件名减账。iOS active/candidate在Keychain系统DB的物理占用仍不冒称受文件峰值控制。真实max字段测实际whole bytes；不可达边界不加padding假命中。

## 建议的新私有 API / 精确恢复入口

单独 `FoundationSessionAttachV3.h`（或同名native helper），复用真正FSP3 fullcodec/crypto/floors，不将TS/纯policy测试当接线：

1. `BuildAttachPlanV3(stablePayload, stableRawHash, nativeAttempt, fullFloors)`：native-only、无写。严格证明上述差量，FSC3Encode一次，seal这同一bytes，预分配唯一inner tx，返回immutable native计划。不给JS传before/after JSON。
2. `InspectAttachRecoveryV3(existingRoot)`：只读；检查真正OS FINAL/P/R/possession、没有stagedC/旧outer、精确witness/inner、current/before-after向量/原asset/单调FINAL floor。返回仅供native调度的 Stable / Recoverable / Blocked，不授Current/Host ready。
3. `RecoverAttachV3(existingRoot)`：caller已持 Boot→Session；由private provider FINAL action保持OS身份/possession再检查，准确恢复同inner/tx/cipher，完整stable读回后GC，绝不先旧FSLoad/FSP3.route。不得在provider回调重新获取Boot/Session锁。
4. `CommitAttachV3(nativeAttempt)`：原生load准确稳定current、CAS rawcipher；新计划capacity/shape先预检，witness耐久读回后才使用普通protectedcommit；受信durablewitness validator核完整inner。现 `metadataOnly/writeV3` 不变。
5. provider新增FINAL-only同步action（例如 `withFinalSessionSuccessor`）：从真实OS重读exact FINAL、核P/R/tag、执行明示session action、最终fresh recheck，不把提交藏进proof callback，不允许BOUND走正常successor；无key handle/export。此新API尚待Root认可。

当前 `configForEnrollmentStableSuccessor` 可提供真实fullschema3 candidate/finalize/asset验证；只在新受控方法内部使用，不将它变成任意JSONwriter。新的attach reducer验证完整before/after关系之后才提交。

## FINAL之后的新ordinary WAL如何与旧enrollment inner区别

- 未FINAL仍只接受原C→inner同事务链，不允许attach witness或正常writer；有stagedC/旧outer与attach witness并存一律blocked，保留现场。
- 已FINAL、C/旧outer完成GC才可发起新attach witness。创建前原protected floor为真实稳定current，version≥初始FINAL；若恰等初始version还必须准确初始tuple/hash。新inner的first before绑定这个current，并严格+1；不得重用初始enrollment tx/候选。
- preBoot不写。看到准确witness则完整认证其purpose/installation/tx与exact内层；同本次witness无关的ordinary WAL拒绝，而非先recover后看。
- active-before：raw hash必须等inner.beforeCipherHash；完整payload的beforeFence/beforeRefresh/immutable projection逐项与witness一致，sourceFloors完整校验。
- active-candidate：raw bytes/hash必须等inner原candidate；candidate fence环境/安装/generation等于before，revision准确+1，newboot/newrealm满足格式及实际native创建约束；refresh为null，immutable projection与witness相同。真实floor只能合法after前缀+before后缀；active-after必须全after。protected after还核actual transactionId；第三cipher、错tx/错floor/非前缀拒绝。
- candidate始终fullcodec/realasset验证，生命周期/全部资源/凭据facts hash不能变，拒绝native假设“schema合法所以可能是attach”。两个before/after分支都核full plan与bound摘要。
- durablewitness但inner未创建且active-before：可沿已认证witness重建准确同inner/tx/cipher；若active-after而inner缺失，需额外区分已完成GC的合法重试，不能直接复用本轮enrollment的missing-inner规则。最小保守策略为只在allafter+实际protectedtx+精确candidate+完整stable/witness验证后完成清理，不再推进floor；这是正常attach见证与旧入主retaining协议的独立分支，须Root明确批准。
- 完成后先准确stable读回，再删除inner（如新API retain）和witness；未知unlink/fsync回复重试显式重sync两个相关父目录，readonly getters零写。无witness的ordinaryWAL对新enabled FINAL路径保持blocked，不假认任意legacy生产者来源。

若Root不接受新增witness，不能靠当前WAL1的before hash完成active-after独立差量证明；需改为另一份经批准、具有同等before关系证明的持久格式，而不是降低验证。

## 真实入口与阶段限制

先交可独立验收的 native ordinary recovery+attach reducer。当前真实门禁默认disabled保持；enabled native调用可以完成reducer并得到私有snapshot，但在新的schema3业务/ensure/四域合同未接前，原React attach仍明确unavailable，不给旧Host v2路径直接返回ready。是否把私有reducer放到现attach的unavailable分支执行，由Root审定；不在本提案改共享Host或原v2能力声明。

下一阶段若要对外resolve原public attach，必须确保shared首次attach之后强制native lifecycle ensure、无四域ready便停止业务producer；这属于后续明确接线，不通过该reducer放行旧 JS-arrayACK。

## 必须新增的故障 / 调用回归

- 真实源码reducer与FSP config/SwiftCrypto/FS/保护floor：anonymous/authenticated/expired-storedcredentials/pending-acked/未acked/refresh全部矩阵；exactimmutablefacts、head/ref/receipts、原token字节不变。
- actualnative attempt重入两次零第二次提交；首次commit后reply/内存完成标志丢失仍识别同slot；异实例同boot拒；真实新boot先恢复旧attempt，再准确+1；revision/generation边界溢出零写。
- oldpending owner可fullcodec保留，candidate/ACK正向仍拒oldowner；auth/confirmation/candidates pins不丢；attach不调用CloseBefore、不推进closed/coverageR。
- witness写前/短写/fsync/rename未知、inner prepared、两floor cut、published、anchor pending/finalize、stable读回、innerGC/witnessGC各真实SIGKILL新进程恢复；candidate原bytes/tx一致，原source不重建。
- preBoot每个合法ordinary cut可只读识别，零Boot新身份副作用；attach在Boot→Session→provider真实锁下恢复，无旧FSLoad；可恢复不等于ready。
- exactAEAD但非法delta（generation变化/credentials变/row新增/pin删/closed进/refresh重绑/receipt改/boot不合法）拒；foreigninner、旧enrollmentinner、无witness、错P/R/asset/FINALtx、第三cipher、floor回退/乱序、整root丢失全部保留并blocked。
- witness+inner真实性、容量与角色关联在任何新floor推进前检查；坏新请求不能触发合法旧事务恢复，显式loader单独恢复。
- 两真实进程同nativeattempt /不同attempt竞争：Session OS锁+rawCAS，至多一个计划提交，loser不覆盖；provider锁无上游重入；旧Network/Debug消费者仍前置拒绝。
- full production Boot/Session TU双架构iOS SDK对象编译与原104相关回归，真实Keychain/设备单列，不冒称本host模型或纯policy覆盖。
