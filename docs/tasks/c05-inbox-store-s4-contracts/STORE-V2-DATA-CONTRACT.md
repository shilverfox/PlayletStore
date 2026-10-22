# R2 proposed private data contract: Session DeepLinkRegistry1 + InboxProjection2

本文件为实施前精确化建议，不是对旧格式的放宽，也不是已实现/已验收证明。R1消费authority位于Inbox和DebugRegistry3的设计全部撤回。冻结wire `deep-link-inbox-types.ts` protocolVersion1不变；frozen109–154的字段/迁移语义优先。以下新增exact集合须由Root冻结后再派P0。P0只处理纯数据，synthetic facts不具native授权能力。

## A. Session根与独立deepLinkRegistry schema1

原Android Session schema2 / iOS formatVersion2不变。根strict decoder只增加一个明确可选 `deepLinkRegistry` 槽：接受原准确字段集，或原准确字段集+该槽；槽存在时必须为本schema1对象，不接受null。其它unknown keys拒绝。旧DebugRegistry的schemaVersion2、exact keys、floor及legacyEmpty不变。新slot不存在且新floor从未存在才可明确迁移；普通read不补写。任一独立floor/slot缺配对均blocked，不能以新建Session或Keychain错误清除历史。

建议DLR1 exact root keys为：

```
schemaVersion, version, inboxInstallation, adoptedThrough,
records, restoreJournal, attachLineage
```

schemaVersion=1；version为1..MAX_SAFE_UINT，实际DLR变化+1、事实幂等不改；独立floor锚定(version,SHA256 canonical DLR)。inboxInstallation必须等于实际existing Inbox，不能借root参数打开任意目录。adoptedThrough是已逐seq完成准入判定的连续水位，不是跳过未引用entry的最大seq；无判定为0。每个watermark推进的范围必须以同一事务核验所有存在entry/terminal事实，不跨洞吞投递。

records按ingressSeq严格递增、token唯一、≤128；活跃/待处理投递≤32。已dispatch历史和delivery-bound Debug资源关联不能为腾位提前GC。max计数沿Inbox真实上限；Session整体cipher≤1MiB及新journal精确byte预检仍可能先触Capacity。records存在的每个引用都必须在真实Ingress中有相同token/seq/envelopeDigest/expiry；Session不存常规URL或credentials。原contract列出的17字段全部保留且未发生者显式null：

```
deliveryToken, logicalAttemptId, inboxInstallation, ingressSeq,
envelopeDigest, captureBootId, sourceIdentity, eligibleIdentity,
state, sourceClaim, activeClaim, registeredScope, dispatchReceipt,
executionBoundary, handoffBinding, outcome, expiresAt
```

- token/claim/boundary/transaction IDs沿原strict UUID约束；seq、时间、版本是安全整数而非浮点近似，MAX时拒绝新增。envelopeDigest为实际native ingress认证envelope准确SHA256；不能用mutable ledger整体hash代替。
- sourceIdentity是首次adoption由真实source证明固定的公开DeepLinkIdentity，永不覆盖。fresh-unbound尚未被真实anonymous0 first-restore收纳前没有adopted record；不造一个sourceIdentity=null的假已授权record。eligibleIdentity为null或真实连续性批准的公开identity。相同account字符串不足以批准。
- logicalAttemptId在首次consume前null，首次dispatch固定=deliveryToken，之后永久相等；claim及cold reclaim不创建第二attempt。
- state为pending/claimed/dispatched/handoff-persisted/handoff-consumed/execution-boundary/acknowledged/expired/retired/rejected。它与nullable历史交叉校验；不得只改kind归零历史。terminal仍保留已发生dispatch/boundary/handoff证据。
- PrivateClaim exact `{claimId,owner,identity,fence}`，不加protocolVersion/token/link等。owner/identity/fence沿冻结wire各自准确结构；第一次claim同时建立sourceClaim和activeClaim。sourceClaim永不覆盖；activeClaim仅允许下面两个封闭迁移。wire Current仍是protocolVersion1+identity/fence/owner；它不是PrivateClaim的别名。
- registeredScope为null或准确DeepLinkScope `{debugSessionId,moduleId,namespace}`；与本activeClaim.owner及原Debug owner/session/namespace完全匹配。handoff成功换owner后清空当前registeredScope，旧handoffBinding仍保留旧scope供旁路保护/清理。legacy绑定索引须同时查询registeredScope和handoffBinding，不能因消费后registeredScope清null而遗失旧资源保护。
- dispatchReceipt为null或本稿建议exact `{logicalAttemptId,claimId,at}`；claimId是首次dispatch时的实际activeClaim（cold reclaim之后可不同于历史sourceClaim），不是强行写最初sourceClaim。首次consume一次建立，后续handoff不新建/替换。at须在native ingress时间与有效timeFloor之间。
- executionBoundary为null或完整冻结DeepLinkExecutionBoundary（Current+token/claim/attempt+scope+boundaryId），与实际mark时activeClaim及scope一致；它是历史快照，之后绝不清空或迁移。旧Debug executionRealmId与它在同一个Session candidate保存。已存在boundary仅事实重读firstExecution=false，不补发fresh权。
- outcome为null或建议exact `{kind,claimId,at}`，kind仅module-ready/rejected/cancelled/outcome-unknown；claimId是实际终结时activeClaim，历史immutable。module-ready要求该record准确boundary。原渲染操作是否成功不是此账本可凭bool断言。重复同结果可事实幂等，冲突结果拒绝。
- expiresAt与实际ingress相等，所有授权同时要求native有效时钟和实际Session未过期/phase active/cleanup完成。超TTL不得延长；dispatch后不明确完成则outcome-unknown，不能归回pending。

## B. Attach lineage、first restore journal与冷恢复

attachLineage为null或冻结准确对象 `{bootId,realmId,attachedIdentity,firstRestoreTicket,ingressCutoffSeq}`；attach时firstRestoreTicket=null，同一真实唯一attach内部记录。旧lineage替换规则固定在P0-EXACT-CONTRACT.md的RecordAttach补充：同boot/realm只exact幂等；pending/未闭合projection/仍有旧ticket依赖拒覆盖，完全解决且记录已固化eligible/terminal后才同笔清旧closed journal并换lineage；不存额外sidecar。记录是元数据，不制造第二次attach或Session凭据。

restoreJournal为null或冻结准确对象：

```
{bootId,realmId,restoreTicket,sourceIdentity,targetGeneration,
 beginIngressSeq,sealedThroughSeq,adoptable,eligibleIdentity,status}
```

pending时sealedThroughSeq/eligibleIdentity均null、status='pending'。adoptable是严格seq递增唯一tuple数组，每项exact `{deliveryToken,ingressSeq,envelopeDigest,sourceState}`，sourceState仅pending或claimed。sourceIdentity/T/target固定；非first restore不得创建/扩大。begin前先预检容量，不得原begin已accepted才因满额丢source事实。

实际同锁成功commit把sealedThroughSeq固定为当时Inbox sequence、eligibleIdentity固定实际新identity、status='committed'；失败/不连续明确status='retired'，保留准确T/source/adoptable，eligibleIdentity仍null。status扩充属于本稿建议私有封闭枚举，不改变原Session pending parser。只有合法same installation/app/environment/account（含真实anonymous0 null→null）、原cleanup完成的OK commit可批准；A→B/A→null/null→A不批准。native source与candidate证明缺失不能用JSauth相同账号替代。

Pending T callback必须核验actual first T/boot/realm/source/target，在真实entry写冻结的captureTicket/captureSourceIdentity/targetGeneration/ingressSeq/envelopeDigest，同笔Session候选append准确tuple。entry先落盘但未引用的cut不可claim，只能核真同T/lineage后补准确引用或blocked。Android pending的kind/ownerBoot/ownerRealm/acknowledged和iOS ticket/intent/cleanupPrevious/acked/bootId/realmId各自适配，不能互塞字段。commit与callback同锁，封口后callback只能按ready新epoch新增；同URL两次真实callback为两个token/seq。

`ReclaimUndispatchedAfterFirstRestore`是独立typed操作：record确为claimed、dispatchReceipt=null、executionBoundary=null，无已dispatch handoff；实际Boot/Session fence排除原active claimant；准确first restore committed+sealed journal包含同token/seq/envelopeDigest/sourceState=claimed；source→eligible连续/expiry/current核验；新native claimId写activeClaim。sourceClaim/sourceIdentity不改，attempt仍null直到首次consume。原claimant仍活、只JS超时/同realm revision变化、非firstT、未sealed、错tuple、已有dispatch或boundary一律拒绝。重复已完成new activeClaim只事实幂等，不能再换第三claim。初次pending claim与该reclaim不可混成通用ReplaceClaim。

## C. Handoff sidecar保持冻结exact字段

原Debug v2 escrow仍exact原10字段，不加token。DLR record.handoffBinding为null或冻结对象：

```
{deliveryToken,logicalAttemptId,claimId,sourceIdentity,
 debugSessionId,moduleId,namespace,digest,expiresAt,
 restoreTicket,targetGeneration,eligibleIdentity,status}
```

register初始status='registered'，restoreTicket/targetGeneration/eligibleIdentity均null；claimId固定本次register实际activeClaim，sourceIdentity取register时actual activeClaim.identity，按冻结连续性固定；不得强求它的generation等于record最初sourceIdentity。本稿状态枚举registered/eligible/handoff-consumed/cancelled/retired；T/target在begin同笔固定、eligible在准确commit同笔固定。未到eligible但有T的状态仍registered，不能凭field部分存在授接力。原Debug v2 handoff内的private link必须与Ingress原link逐byte相等、digest=原UTF8 SHA256，expiry≤record.expiresAt且未过期。URL在原Debug加密handoff/escrow保存，不复制到DL sidecar。

register/transition/consume均要求executionBoundary=null且outcome=null；一次Session candidate同时运行原Debug policy和写sidecar，两个真实floor按各自域推进。consume同笔原Debug consume、sidecar.status='handoff-consumed'、native新activeClaim；sourceClaim/dispatchReceipt/logicalAttemptId和sidecar原claimId历史不改，registeredScope置null，新owner另注册。仅首次正常闭合调用可返原URL；回复丢失/恢复/重复=already-consumed且无URL。第二reload也不得再消费，这是冻结149–151的要求，不是额外缩减。

legacy consume遇sidecar须拒E_DELIVERY_CONTEXT_REQUIRED；legacy clear/退出必须找到准确唯一active record与Current/owner/scope/digest并同笔把原Debug清除+sidecar terminal cancelled+outcome cancelled。不能唯一映射则拒，不能只清Debug。无sidecar旧API按原v2。清理与GC前查询registeredScope和sidecar的资源关联，真实resource未解除不移除该记录。

## D. InboxProjection2（非授权账本）

新root建议exact为原十字段加 `projection`，formatVersion=2、purpose=`native-deep-link-inbox-projection-v2`；platform/appId/inboxInstallation/version/nextIngressSeq/timeFloor/records/episodes沿旧类型、上限与顺序。records exact为原九字段+envelope，Ingress immutable tuple保留；source strict union精确沿旧fresh-unbound/identity/restore-pending，state仍仅pending/expired/retired/rejected。captureTicket/captureSourceIdentity/targetGeneration的语义由restore-pending准确ticket/sourceIdentity/targetGeneration字段承载，不向旧分支塞新key。envelope exact grammar在P0-EXACT-CONTRACT.md第3项，不能由作者自行选字段。

projection=null或建议exact `{deepLinkRegistryVersion,deepLinkRegistryDigest,records}`，records≤128，每项 `{deliveryToken,ingressSeq,envelopeDigest,state}`。state只是准确Session DLR state投影，不含claimId/可执行凭据，不能脱离实际Session authorizer作claim或ACK。新source hook的认证envelope字段/版本按P0-EXACT-CONTRACT.md冻结建议，不能把旧V1从未有的envelopeDigest默认为全零：需保留认证envelope本身并在实际native创建时计算、adoption时重验。仅摘要且无可重验来源不能宣称native OS authority。

V1→V2保留所有原token/seq/link/source/episode/TTL/terminal事实；legacy缺认证envelope证明的记录留pending admission（projection无对应adoption），不自动造digest、不自动retire、更不能永久定义legacy-unattested禁止真实firstrestore的合法证明。当前真实OS producer未实施则能力仍unsupported。empty迁移不产生delivery。具体新增envelope exact byte grammar已在P0实施单给出供Root冻结，不能到P1由作者任意补字段。

## E. Typed planner与生产owner分离

P0 `plan(before, operationData, syntheticFacts)`只能输出TransitionPlan/Denied结构数据，禁止输出NativePermit/Ready/Grant/current lease。production在Session私有owner真正打开existing数据/锁/验证fences后构造不可由JS/普通JSON/泛用callback创建的CurrentLease/RestoreLease/IngressLease。纯模型通过不是可生产授权事实。

操作集合：MigrateLegacySlot、MigrateInboxProjectionV1、CaptureNative（后续P4）、BeginFirstRestore、AppendTicketBoundIngress、CommitFirstRestore/RetireTransition、ClaimNext、ReclaimUndispatchedAfterFirstRestore、Consume、RegisterDelivery、MarkExecuting、RegisterHandoff、ConsumeHandoff、ClearHandoff、Ack、Expire、CollectTerminal。真实authority-changing操作全部写Session DLR+独立floor，原Debug变更在同candidate，Inbox只补投影。fresh dispatch/execution/one-time URL仅正常新调用在所有effect/wrapper关闭后产生；recovery不能补发。

inspect只返回冻结wire允许的私有字段，诊断不得包含URL、token、claim、receipt、key、rawstatus或nativeexception。既有root Debug capability仍保持false；新getCapabilities在source/host/SDK/运行分级准入前不得声称全部true。

## F. 新active/prepared提案与保留V1

V1 FDIB1/FDPT1/FDIP1 strict decoder/验证后继全保持正文不变。新projection active FDIB2固定header role1+新固定AAD/purpose，Private existing Inbox key，不借Session/Boot key。P0冻exact bytes后P1新API才能实现；unknown version/role在keytouch前拒绝，不以decrypt失败切换parser。

建议prepared V2沿旧FDPT主体序列但版本2，尾加41B `{mode:U8,deepLinkRegistryVersion:U64BE,deepLinkRegistryDigest:32bytes}`。mode0=local ingress V2→V2（DL引用全零）；mode1=migrate V1→V2（全零）；mode2=Session-projection（version>0/digest非零且实际同Session journal核对）。固定目的FDIP2保护准确body，V1拒V2。structural/authenticated privatecandidate从不自动变成authority。R1的97B配对decision尾与Debug decision已撤回。

旧ledger/plain caps仍524288，旧physical sixleaf/activecap保持；prepared增加41B后≤1049155，只是空间算术提案，不是实现测试。SessionProjectionPlan≤32768、其余metadata≤4096；完整newSessionJournal在原路径、显式新版本/固定purpose保存candidate+floors+projectionPlan。精确JSON/base64/AEAD/header实测必须在effect前判Capacity；proposed-byte-budget.json仅保守设计计算，不能当存储预留或真实故障恢复通过。
