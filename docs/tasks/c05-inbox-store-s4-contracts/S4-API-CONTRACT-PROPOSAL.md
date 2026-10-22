# S4 修正版：遵守冻结 C05 Session deep-link 子结构合同

状态：完整替代R1的设计提案，未实施，未授Host-ready。Root/旧包不改。本稿以 `docs/tasks/native-deep-link-inbox.md` 109–158及95–107行为约束；`frozen-contract-109-158.txt`保留逐行原文。Root当前文档与R1曾pin的文档SHA相同；分歧来自作者漏审，不是合同变更。R1在history中标记SUPERSEDED，其DebugRegistry3/decision/context方案不得实施。

基线仍为冻结CI36/1089，digest `3a1a0b430ae4ed2798ae471a750952ba5df17315fabedc49c282f18cd7a68d48`。自包含83输入（77选定源码与CI36 bytes/SHA相同、6文档单独pin）；未重验Root全部1089，不读R8 mutable工件，不运行SDK/设备/Keychain/生产实现。

## 1. 不可更改的域分离与本稿路线

| 域 | 必须承载 | 明确不承载 |
|---|---|---|
| 独立Inbox ingress ledger/投影 | 原native ingress、private URL、认证envelope、seq/timeFloor、Session权威的可重建投影 | 不以projection或crypto candidate独立授claim/dispatch/execute/ACK |
| Session顶层 `deepLinkRegistry` | schemaVersion=1、独立version/inboxInstallation/adoptedThrough/records/restoreJournal及attach lineage；身份绑定/claim/dispatch/ACK/合法迁移 | 不写到debugRegistry，不存凭据或JS authority bool |
| Session独立deep-link floor | 仅封完整deepLinkRegistry的version/canonical digest，独立namespace | 不借Debug/network floor封深链记录，不复用Inbox head作为Session身份权威 |
| DebugRegistry v2 | 原Session注册/执行realm/handoffEscrow/资源清理 | 不加token/decision/context，不改schemaVersion、旧exactkeys或legacyEmpty |
| 原Session整体commit floor/日志 | 精确Session candidate及全部真实floor前后关系 | 不能只更新deep-link floor而失去整体Session anti-rollback |

建议顺序：P0纯schema/planner十个NEW文件；P1独立deepLinkRegistry/floor与同Session recoverable日志适配、V2投影原语；P2唯一attach/firstrestore/ingress-source内部hook+typed Store；P3组合Debug操作及legacy旁路/清理；P4实际OS/RN/Host接线另行验收。所有authority-changing Store操作都在Session deepLinkRegistry提交，不再有“只在Inbox本地写claim/consume”的路径。

P0可按P0-EXACT-CONTRACT.md的完整有限实施单直接派工准备，但字段必须以本稿对冻结wire的映射为准，不沿R1的authoritative Inbox consumption state或DebugRegistry3。生产函数/bridge无caller时保持unsupported；模型输入从来不是生产authority。

## 2. 精确持久结构与向后兼容

### 2.1 Session顶层optional slot

Android原schema2和iOS原formatVersion2保留。strict decoder显式接受两套准确字段集：旧字段集；旧字段集**加一个**deepLinkRegistry。其它unknown key拒绝。无字段不会默认补null后写回；新字段存在时只能是经strict schema1验证的对象。

legacy缺失仅在实际独立deep-link floor从未建立，且原Session整体cipher/floors/current source准确匹配的情况下，通过**明确的native迁移事务**新增。field缺失/floor存在、field存在/floor缺失、另scope floor、多head或不可证明旧Session均blocked，不把SecItem错误当notFound。首次缺字段的普通read零修改；不能借迁移重封旧缺字段原文成“干净”账本。首次deepLinkRegistry独立建档不调用Debug legacyEmpty，不改debugRegistry内容（包括其仍为null的情况）。

新DeepLinkRegistry schema1与业务Session lifecycle payload schema3无关；现enrollment/schema3 businessUnavailable仍原样，不能用S4解锁。

### 2.2 独立floor建议命名与计数

具体新命名是实现前需Root冻结的参数，不是已有OS证据：

- Android仅native构造 `foundation.session.dl1.<appHash64>.<sessionInstallationHash64>.<version>.<digest64>`，app/install原值由真实owner取得并完整参与AAD/codec，hash用于固定长度命名。独立HMAC floor材料/前缀，与Debug/network既有alias完全不同；稳定单head、提交允许准确相邻前后head，GC仅精确本前驱，不删除其他项。
- iOS建议service=`foundation.session.dl1.<appHash64>.<sessionInstallationHash64>`、account=`registry-head`，ThisDeviceOnly/non-sync/own-app范围；value准确{formatVersion:1,version,digest,transactionId}。不得按JS service/account读取；实际属性/访问错误仍按真实Keychain限制关闭失败，不声称证书或设备资格。

deep-link floor的version仅在deepLinkRegistry变化时+1，digest仅为该子结构严格canonical bytes。仅claim/ACK/lineage变化时，Debug body与Debug floor逐字节不变，network同理。组合register/mark/handoff本来会改变旧Debug v2 body，Debug floor仍按**原Debug摘要算法/原前缀**正常推进；这不是把deep-link数据塞入其摘要。普通元数据事务不擅自增加public fence revision；attach/begin/commit等仍按原Session操作正常bump。

## 3. 同一Session可恢复日志的提交机制

R1“Inbox先stage配对W，再以Debug decision作判定”撤回。修正版的单一权威是**同一个Session journal中准确Session candidate**，其内同时包含原Debug v2变更和独立deepLinkRegistry变更；完整before/after anchors包含独立deep-link floor。Session提交后Inbox只修复投影，不能反过来授权Session。

### 3.1 实际原语可复用与必须补的接口

Android当前 `FoundationSessionStore.write`→`wal().commit`，names固定network/debug/commit、candidate内部seal；`FoundationRecoverableCommit`私有parse/Plan只接受formatVersion1 exactkeys。iOS `FSSave/FSLoad`→FMC，FMCConfigCheck精确固定session-protected/session-file-anchor，journal limit2MiB。两者目前都不含deep-link floor和投影计划。

因此不能直接把第四项塞入旧普通WAL、复用旧parser后catch失败或全局放宽floor允许集。新增Session-owned `SessionDeepLinkCommitV1`具体adapter，在**原有Session journal路径**采用显式新版本/固定purpose；原旧WAL1/parser/vector保持。Android新固定vector network/debug/deep-link/commit；iOS新固定vector session-protected/deep-link/session-file-anchor（Debug v2仍在Session cipher中用原方式受保护；不凭空发明一个iOS旧Debug独立OS floor）。旧模式照旧恢复；新模式严格校验自己的准确vector/前后锚/tx/Session source，无未知参与者或任意name/config。

路由只能由原journal中经过有界结构/认证验证的明确版本决定：Android建议新FSDL1固定头+固定AAD的Session密文，旧byte2原WAL继续旧分支；iOS显式outer formatVersion2+固定purpose，旧outer1继续FMC旧分支。未知/坏版本拒绝，不“解密失败再换parser”。旧日志必须恢复完，才可首次slot迁移；有新floor后不能调用旧普通写绕过它。候选enrollment原专用validator不能用作新deep-link权限。

### 3.2 认证Session prepare内容

新journal保存：准确Session candidateCipher/hash、原Session beforeCipherHash、固定完整floor vector前后锚、native tx、scope，以及bounded projectionPlan。Session candidate顶层含新deepLinkRegistry；组合动作的旧Debug registry仍是严格v2。**权威claim/exec/handoff/ACK在这个candidate里，不在projectionPlan里。**

projectionPlan不存URL或两份完整Inbox frame：保存真实inboxInstallation、before版本/raw frameHash、target ledger version/timeFloor、deepLinkRegistry version/digest、按token/seq/envelopeDigest的准确投影patch、目标canonical Inbox ledger digest。补投影必须从实际同一before ingress原文重建并比较该digest；第三份ledger不能猜。它是父Session事务的精确恢复意图，且不能作为JS入口。

建议projectionPlan UTF8上限32768、其余新增scope/floors元数据上限4096；Session candidate仍≤1MiB，Session prepare仍逐平台真实旧cap精确计量。Android原journalLimit=`1MiB*4/3+65536`（整数计算），iOSouter<=2MiB，不能拿4MiB当现有Session限额。以max Session candidate base64+32KiB projection+4KiB meta的保守计量可落现有cap内，但所有实际JSON/AEAD/outer base64/header均必须逐byte预检；空间不足在首次WAL/floor effect前Capacity拒绝，不宣称reservation。具体计算见proposed-byte-budget.json。

### 3.3 正常顺序

1. Module（仅资源工作需要）→Boot→Session→Bootstrap coordinator→Inbox，同合作锁内先恢复Session旧/新日志与Inbox旧日志，检查真实source/current/expiry/capacity。resolver不等Module，也不从Inbox反取Session。
2. 构造一份准确Session candidate（组合原Debug v2+deepLinkRegistry）和确定投影plan；seal Session candidate一次。没有key/raw candidate给JS；新typed ticket仅owner内部可造/一次使用。public fence只按原操作正常变化。
3. 认证Session prepare写原Session journal路径，文件fsync/readback/parent sync成功后，才允许推进新floor。该日志同时绑定准确旧Debug/network/deep-link/wholeSession相关锚，不把两个独立save叫原子。
4. 按固定prefix顺序推进各floor，发布准确Session candidate，fsync/readback，验证全部after；中断只恢复同一candidate，不能重封“等价Session”。
5. 仍保留Session journal，使用其plan在原Inbox单lease提交投影。若尚无Inbox formal prepared，可从准确before和plan生成一次candidate并封装；一旦Inbox formal WAL耐久，沿S3规则恢复准确原frames，不重新seal。投影只能反映已提交deepLinkRegistry，未对齐前不给可执行claim/grant。
6. 验证Session after/floors与Inbox target canonical digest/seq/envelope引用完全一致；两个wrapper和owner关闭正常后才fresh receipt。最后清Session journal/同步parent。恢复/重复请求/回复丢失不补fresh dispatch/exec/一次handoff URL。

全Session入口（attach/read/write、Debug、Network、prepare/commit/fail）必须经统一owner恢复屏障，不允许原writeDebug跨过未完新journal；没有新字段/新floor/新journal时旧API行为保持。iOS FSLocked/BootLocked目前未检查unlock/close结果，如果新grant合同包含全wrapper关闭证明，应新增checked S4 gate，不把旧事实写成已通过。

### 3.4 有限恢复表

| Session journal / floors /active | Inbox | 行为 |
|---|---|---|
| 无新journal，旧Session无slot且新floor确实无历史 | 真实existing Inbox | 旧API零变；新Store要明确迁移，不自动补字段 |
| 有效新prepare，Session全部before | exact Inbox before | 两端统一选择完成**该准确Session candidate**及投影；非fresh重放 |
| 有效newprepare，Session合法部分after前缀、active before | before或自身合法InboxW | 先按准确candidate向前Session；再补投影，无回退floor |
| Session after/floors after、newprepare仍在 | exact before、有效InboxW或exact target projection | 按plan创建/恢复一次投影；已formalW只原frame；验证后GC |
| Session after+Inbox target，newjournal仍在 | target | 精确GC，不重授fresh |
| 无newjournal、slot和独立floor准确 | 投影一致 | 正常事实读取；所有授权仍从Session record |
| slot/floor缺配对、缺/坏journal、第三S/第三I、错误scope/seq/envelope | 任意 | Blocked/Unknown保留；不重建candidate、不reset、不凭mtime/version猜 |

这是统一认证日志与读屏障提供的**可恢复逻辑原子性**，不是跨AndroidKeyStore/Keychain/files物理原子。初始native ingress可先在独立Inbox耐久；在其尚未被Session journal准确引用时不可claim，见pending T追加恢复规则。

## 4. 唯一attach lineage与first restore hook

这些函数必须在真实owner内部调用，不经JS第二个Promise，不增加第二次attach或auth请求：

- **attach**：原唯一attach生成/恢复realm后，同笔保存 `{bootId,realmId,attachedIdentity,firstRestoreTicket:null,ingressCutoffSeq}` 到deepLinkRegistry的attachLineage。既有Session与Inbox来源必须真实，缺field/floor不能乱初始化。Debug v2/null与legacyEmpty原样。
- **first restore begin**：仅该boot/realm attachLineage尚无firstRestoreTicket时，native begin(intent=restore)创建实际T、提升generation的同笔candidate内写firstRestoreTicket和restoreJournal；sourceIdentity来自真实pending.cleanupPrevious/attach，不读transitioning临时null account。预检adoptable/整体容量后才接受begin。此前ready OS绑定和cold pending/claimed均按准确来源/lineage挑选，dispatch过的不进重新执行集合。
- **pending T内OS追加**：Boot→Session→Inbox核验实际T、owner/intent/first标志/source/targetGeneration后，真正OS callback生成新token/seq/envelope；独立entry标ticket-bound。新Session journal同笔把准确tuple追加T.adoptable，投影之后完成。原ingress先耐久而Session引用未完成的cut，要匹配同T/同lineage/同source的真实entry后按明确恢复路径补引用，或blocked；不能绑下一ticket，也不能直接claim。
- **precommit/commit**：原prepareIdentity可作为候选identity检查入口，仍保持其v2 schema；deep-link precommit验证实际T/target/source，不将候选当ready。actual commit仅在同source installation/appId/environment/accountId、完整cleanup且OK时把eligibleIdentity与restoreJournal.status=committed同笔写入；anonymous0 null→null允许。A→null/null→A/A→B、失败/取消/错误ticket/不完整cleanup不能自动adopt；固定相应候选retired，保留事实。
- **封口**：commit在同锁中令sealedThroughSeq=当前native sequence，status不再pending。随后OS callback归真实ready新epoch；不会追加旧T。第二次restore不得创建/扩大first journal。先first-restore→回调→commit的正常cold时序必须成功，不用全拒绝代替实现。

平台字段严格映射：A pending.kind='transition'、ownerBoot/ownerRealm、acknowledged；I pending无kind，ticket/intent/cleanupPrevious/acked/bootId/realmId。不能给I增加Android字段。版本/role只在各域新子结构明确处理，不放宽原pending parser。

## 5. Claimed冷恢复：单独typed操作

新增 `ReclaimUndispatchedAfterFirstRestore`，不是consume-handoff，也不重新ingress：

1. actual原record已claimed，sourceClaim/activeClaim准确；dispatchReceipt=null、executionBoundary=null、handoffBinding无已dispatch接力。
2. native当前Boot/Session **已排除原active claimant**；只增加同realm revision或JS timeout不够，活realm不能被偷claim。
3. actual first restore journal为该唯一attach lineage/T，准确adoptable tuple(token/seq/envelopeDigest/sourceState=claimed)包含此record；已sealed/committed、cleanup完整、source→eligible identity连续性及expiry均验证。仅相同账号不足。
4. native生成新claimId、owner/current identity/fence写activeClaim；**sourceClaim与sourceIdentity永不改**。不造dispatchReceipt，不造boundary，不创建第二logicalAttempt。后续首次consume才可获得唯一initial dispatch。
5. 无journal/非first T/旧claimant仍活/有dispatch/有boundary/错digest/过期都拒绝或admission-required，保留材料。重复同新claim可事实幂等，不再次换claim。projection在同Session恢复事务后补齐。

因此R1“activeClaim只能consume-handoff更换”的文字撤回；准确允许此操作和一次合法handoff consume两个封闭迁移，不提供通用ReplaceClaim。

## 6. Handoff/执行/清理保持Debug v2

新typed register/session/execute/handoff组合先校验deepLinkRegistry+真实Current，再用**内部准确v2参数**调用原Debug纯policy，并在同一Session candidate写deepLinkRegistry。JS v1不会被当成带额外字段的旧v2请求。

- 新register同时调用原register并写DL record.registeredScope；delivery-bound索引就在DL records中，不加Debug marker。legacy mark/register/handoff的Session wrapper可在bounded DL records的registeredScope及handoffBinding里按actual identity/session/namespace/owner查询；遇delivery-bound必须E_DELIVERY_CONTEXT_REQUIRED。oldDebug parser/body/floor算法不变。
- mark先检查整个realm是否已被任何attempt/legacy执行占用（包括同session），B不能借A的旧幂等得到grant。只有新Session candidate同时写原Debug executionRealmId和DL executionBoundary才fresh true；重复/recovery false，不能补发丢失回复。
- registerHandoff同笔原Debug registerHandoff +DL handoffBinding；Module/session/namespace/link digest/expiry/claim全部核验，boundary/outcome必须null。
- begin/prepare/commit将原v2 handoff→escrow及DL sidecar的T/targetGeneration/eligibleIdentity在**同Session journal**连续推进；一项不一致blocked。
- consume同笔原Debug consume和DL侧handoff-consumed、新activeClaim；sourceClaim/attempt不变，投影后首次正常闭合才返URL。冻结149–151已明确consume后再reload不再消费；**一次handoff是其有界实现，不是新缩减决定**。旧consume遇带DL sidecar的escrow必须明确拒需要新API。
- legacy clear/退出遇准确sidecar时不能只清Debug：在native wrapper根据完整Current/owner/scope/digest找到唯一DL activeClaim，内部调用配套组合clear，写terminal cancelled且保留dispatch/boundary；不能唯一映射则拒。无sidecar的旧clear按原v2合同。不是R1笼统“所有legacy clear都拒绝”的设计。
- 原Debug cleanup API仍是五域之一；先将captured epoch的DL pending/claimed退休再准入新身份；Module-first fresh plan、真实cancel对象和finish原语不变。不得将五域改六域。DL registeredScope/handoffBinding会pin相应记录到真实Debug资源解除/已终态，防止TTL GC后丢失legacy旁路索引；配额满明确capacity，不无界另造索引。

## 7. Codec/active/Prepared/Head/Journal耦合的修正

旧V1 codec仍严格ingress-only；active FDIB1、Prepared FDPT1/FDIP1、scope/head/Bootstrap APIs原SHA不变。新P0的**authority codec**是Session DeepLinkRegistry1；新的Inbox V2只是ingress+projection schema，不能把claim/ACK authority重新搬回Inbox。

当前active primitive必须经过旧codec canonical，prepared要求两份FDIB1再ValidateSuccessor，Head/Journal直接引用旧types。因此新projectionV2若需要新字段，仍须新固定purpose FDIB2以及strict FDPT2/FDIP2，Store-only入口封闭复用existing Inbox key/head/Files；不能只换JSON parser或放宽V1。

R1固定97B S0/S1 decision尾部撤回。建议新prepared投影绑定 `{mode1B, deepLinkRegistryVersion8B, deepLinkRegistryDigest32B}` 共41B，local ingress/migration模式的引用准确0/全零，projection模式版本>0/digest非零且必须与**实际Session journal**相符。完整字段/bytes在实现前冻结；不凭这个认证tuple直接授grant。旧WAL只恢复V1；new投影W一旦formal耐久仍恢复准确原I frames。Session日志中的目标canonical digest不是重新seal已formal WAL的借口。

迁移V1→V2仅在旧stable/旧WAL已独立恢复后，保留所有token/source/link/seq/TTL与原terminal事实。缺历史认证envelope或native adoption proof不能补造digest，也不能永久改成“legacy-unattested永不可adopt”：保留待准入，未来明确typed native proof可按冻结合同准入，本P0对null envelope只保留unsupported/admission-required，不造digest或永久禁止未来合法准入。empty ledger迁移不造投递。Inbox仍sixleaf/原physical caps，Session/Inbox各自密钥及floor独立，不重签/重建旧实例。

## 8. 实施顺序和方法级allowlist

1. P0十个NEW路径沿旧名单，内容改为DeepLinkRegistry1+InboxProjection2纯strict codec/planner以及独立向量。包括claimed reclaim、first T追加/封口，不得把pure facts输出叫NativePermit/Grant。
2. P1新增SessionDeepLinkFloorV1/SessionDeepLinkCommitV1具体adapter和投影V2 primitives；窄改Session.owner的exact slot分支、journal路由、原same-save floor配置与checked wrapper。**旧DebugRegistry.kt/.h、旧FRC/FMC V1 parser、旧InboxV1全部保持正文不变**；新适配不等于把旧vector允许集全局扩大。
3. P2在原唯一attach/begin/prepare/commit/fail/cleanup点加独立hook；新增SessionInboxV1/StoreV2，所有claim/consume/ACK写Session DLR+独立floor，Inbox只投影。没有实际SourceLease时模型不能上生产。
4. P3在SessionDebug wrapper做legacy bound lookup、严格内部v2调用与组合操作；iOS Debug.mm仅必要固定错误映射/退出hook，Android旧Module接口不加额外字段。Debug资源FilePolicy仍接原v2 registry，**撤销R1对其schema3 router改动**。Host/Activity/AppDelegate/RN exports/capability仍P4另批。

精确路径/方法与回归见dispatch-allowlist.json。Root可按用户既有授权推进例行派工，不需额外询问用户拆分；但此包不是生产实施批准。

## 9. 必须新增的边界测试

除原S1/S2/Files/S3abc/Debug/Session回归，至少核：DL缺field/floor四组合、迁移保留Debug bytes+floor+legacyEmpty、独立floor回滚、同Session每个floor/publish/投影/GC cut、投影不产生第二grant；attach唯一lineage；firstT source同账号/anonymous0成功；T内回调追加及commit竞态；非firstT/被替换T/错owner/无cleanup/失败commit退休；claimed原claimant活与排除、无dispatch与有dispatch、sourceClaim不变、新activeClaim幂等；consume后的第二reload无URL；legacy consume旁路拒绝，legacy clear配套取消；pure synthetic facts不构造production Current/RestorePermit。

所有测试在planned-tests.json中均标未执行。本稿无SDK、设备、真实安全存储/物理断电通过结论。
