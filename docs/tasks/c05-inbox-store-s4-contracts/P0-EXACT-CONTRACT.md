# P0 十文件可冻结实施单：纯 DLR1 / Projection2 codec + planner

建议Root直接冻结本页及STORE-V2-DATA-CONTRACT.md的以下选择后派作者。P0仅十个NEW路径，现有生产、Session/Debug v2、V1原语、PBX/SDK/bridge均不改。P1–P4设计仅解释后续接口，不是本片交付或授权。

## 固定选择

1. Session权威数据只在独立DeepLinkRegistry schema1，exact root/17-field record/PrivateClaim四字段/restoreJournal/attachLineage/handoffBinding按DATA合同。DebugRegistry schema2无任何新字段，无独立decision/context marker。纯codec输入包括scope(appId,platform,inboxInstallation)；Session identity中installation始终是Session installation，不与Inbox installation混用。
2. InboxProjection2 exact root为原10keys+projection；record exact为旧9keys+envelope。projection=null或DATA合同准确对象；record.envelope=null只表示旧V1迁移尚无新认证envelope，不能自动claim。source沿真实CodecV1三分支fresh-unbound/identity/restore-pending，不增加kind='session'。旧字段后继immutable（state按旧允许terminal方向），envelope首次从null升为实际证明的准确对象后也immutable。
3. 新envelope exact `{schemaVersion,deliveryToken,inboxInstallation,ingressSeq,captureBootId,receivedAt,expiresAt,source,episodeId,linkDigest}`，schemaVersion=1，所有冗余字段等于同entry，linkDigest=SHA256原link UTF8。envelopeDigest=SHA256该对象canonical UTF8。canonical沿V1的ASCII keys sorted/无空白/原scalar JSON编码，数字只安全整数；拒重复keys/非法UTF8/未知字段/浮点/非canonical bytes。它由Inbox新active AEAD认证，但codec结构正确不证明真实OS来源。P0中NativeAdmissionEvidence仅synthetic；生产只有真实唯一native owner能给证明，不能以模型验过等价替代。本P0不提供legacy null envelope升级操作：CaptureNative只append新tuple、不能改已有tuple，所有可adopt tuple必须已有准确非null envelope。无真实legacy producer时该升级明确unsupported，保留pending/null；将来另立typed proof合同实现合法准入，不永久禁止冻结合同允许的可证明迁移，不从旧测试fixture补造。
4. logicalAttemptId在consume前null，之后=token。dispatchReceipt `{logicalAttemptId,claimId,at}`固定初次dispatch时activeClaim；sourceClaim可更早，永不覆盖。RegisteredScope与handoffBinding共同构成delivery-bound资源索引，消费后也不丢索引。one handoff consume按冻结149–151；独立Claimed cold reclaim按准确firstrestore journal允许。
5. 时间只用输入effectiveNow（模型值），不得调系统时间。Id只用显式newClaimId/boundaryId（模型值），不得生产生成随机值或调用密钥。有效时钟=max(beforeInbox.timeFloor,effectiveNow)，不能延长TTL，frame/Session大小以真实UTF8计量。root128、active32、URL16384、plain524288等沿原V1限制，DLR还受Session candidate容量；P0不封装Session密文、不声称1MiB内任意组合均成功。
6. 新active/projection purpose `native-deep-link-inbox-projection-v2`；建议prepared固定41B引用规则已在DATA，P0不实现加密/Prepared/Head/Journal，也不测试新AAD“已通过”。P1以P0冻结canonical为输入后另行固定完整AEAD bytes。

## 有界pure模型API

`decodeRegistry(bytes,scope)` / `encodeRegistry(value,scope)` / `validateRegistrySuccessor(before,after,typedOperationData,syntheticFacts)`；对应projection三个入口；`plan(model,operationData,syntheticFacts)`。model exact `{registry,inbox}`（registry可null仅明确legacy迁移场景）。所有入口是普通纯数据，不得命名Ready/Stable/NativePermit/Grant。生产factory、CurrentLease、RestoreLease、keygetter均不存在。

syntheticFacts exact `{tag,current,effectiveNow,claimantFenceEvidence,nativeAdmissionEvidence,debugContext,floorEvidence}`：tag固定`SYNTHETIC_MODEL_ONLY`；current为null或冻结Current普通数据；claimantFenceEvidence为null或exact `{previousFence,currentFence}`，previousFence逐字段等于before.activeClaim.fence、currentFence逐字段等于synthetic current.fence；排除是模型自行比较bootId/realmId/generation至少一个不同（installation/environment仍须连续相同），只有revision增加不够。不存在caller传fencedOut=true或fenced-out字符串直接放行；nativeAdmissionEvidence为null或准确 `{lineage,restoreJournal,envelopeDigests}`，lineage/restoreJournal分别逐canonical等于model.registry.attachLineage/restoreJournal，envelopeDigests为seq递增exact `{deliveryToken,ingressSeq,envelopeDigest,sourceState}`数组且逐项等于该journal.adoptable；必须逐字段匹配model里实际journal和准确tuple，不能一个sameAccount布尔；debugContext为null或strict原v2 registry数据与固定scope绑定的结构。在P0全部是可伪造的测试输入，所以无productionauthority。P2必须用不同不可导出私有lease接口，不能把该facts参数接RN输入。

operationData是discriminated exact union，common `{kind}`加以下字段；未列key拒绝：

| kind | 附加keys | 模型检查/结果 |
|---|---|---|
| MigrateLegacySlot | inboxInstallation | registry=null且facts.floorEvidence精确never-created；present/unknown拒绝；建立空DLR，不改Debug；P0不声称真实floor从未存在 |
| MigrateInboxProjectionV1 | none | strict V1输入→Projection2，逐记录envelope=null、projection=null，原tuple原样 |
| CaptureNative | entry | exact新record和envelope、真实producer后续才有；模型只校验seq/TTL/source/容量 |
| RecordAttach | lineage | exact唯一attach lineage，未解决旧journal不可覆盖 |
| BeginFirstRestore | journal | exact初始pending journal、准确source/target/lineage和可收纳pending/claimed；预检容量 |
| AppendTicketBoundIngress | entry | exactcapture/T/source/envelope tuple，T仍pending，seq正确；同时追加Inbox entry和journal tuple |
| CommitFirstRestore | restoreTicket,eligibleIdentity,sealedThroughSeq | 同source账号或anonymous0、完整journal连续性；对adoptable中的pending首次建立完整17字段record（source固定原native源、无claim/dispatch），claimed沿历史记录仅更新eligibleIdentity；seal，identity由数据模式核验非生产授权 |
| RetireTransition | restoreTicket | exact原T及其集合退休，history不归零 |
| ClaimNext | newClaimId | synthetic Current匹配eligible最小seq pending，建立sourceClaim/activeClaim，attempt仍null |
| ReclaimUndispatchedAfterFirstRestore | deliveryToken,newClaimId | claimantFenceEvidence准确且比较证明原claimant已排除，committed sealed firstjournal精确claimed tuple，dispatch/boundary null，sourceClaim不改 |
| Consume | deliveryToken,claimId | current准确activeClaim；首次建dispatch/attempt，重复无变更 |
| RegisterDelivery | deliveryToken,claimId,logicalAttemptId,scope | 同candidate必须要求原Debug register；scope写DLR |
| MarkExecuting | deliveryToken,claimId,logicalAttemptId,scope,boundaryId | 全realm attempt/legacy occupancy检查；要求原Debug mark，DLR boundary永久 |
| RegisterHandoff | deliveryToken,claimId,logicalAttemptId,handoff | frozen Handoff准确link/digest/expiry，无boundary/outcome；要求原Debug registerHandoff |
| ConsumeHandoff | newClaimId | 唯一准确eligible binding与current，要求原Debug consume；一次新activeClaim，重复已consumed不返URL |
| ClearHandoff | deliveryToken,claimId,logicalAttemptId,digest | 要求原Debug clear+DLR cancelled同candidate，不单边清 |
| Ack | deliveryToken,claimId,logicalAttemptId,outcome | exact同结果幂等；module-ready需要准确boundary；冲突拒绝 |
| Expire | deliveryToken | 有效TTL/actual stage语义，已dispatch记unknown，历史保留 |
| CollectTerminal | deliveryToken | TTL已到+真实资源关联已解除才允许；P0debugContext检查无bound资源，不能容量提前删 |

plan输出exact `{kind,changed,after,requiredCoupling,reason}`；kind为candidate-plan/denied，after为model或null，requiredCoupling为none/register/mark/register-handoff/consume-handoff/clear/transition固定枚举，reason为固定安全enum或null。不含firstDispatch/firstExecution/privateURL等授权receipt。Native后续必须在真实gate调用原v2政策、在同Session candidate提交、修投影并闭合wrapper后自己决定fresh receipt；不能把requiredCoupling枚举当政策已执行。

debugContext exact `{registry,resourceBindings}`，registry为原strict v2原文；resourceBindings为按module/session/namespace排序的准确scope数组，模型只做数据占用/清理关系检查。生产资源删除/关闭事实仍来自真实native cleanup owner，不使用该数组授permit。

## 本片验收

两端pure实现与独立Node reference/golden逐byte一致；planned-tests里的schema/floor模型、firstrestore、reclaim、handoff、不可变历史/legacy迁移反例按模型执行。floor/Journal/OS失败注入在P0只是状态模型，不列成真实系统调用通过。保留全部旧codec/Debug tests并确认十个NEW以外逐SHA不变。没有生产caller；不存在SDK、设备、Keychain、Host-ready结论。P0完成后Root独审再决定P1，不把整个S4后续设计一次性当实现允许。

补充exact返回规则：denied必须changed=false/after=null/requiredCoupling='none'，reason为INVALID/STALE_CURRENT/INELIGIBLE/EXPIRED/CAPACITY/REPLAY/CLAIMANT_ALIVE/RESTORE_PROOF_REQUIRED/COUPLING_REQUIRED/CONFLICT之一；candidate-plan的reason=null，changed=false时after必须与before逐canonical相等且requiredCoupling='none'。模型不以异常文本输出reason。实际改变DLR时version恰+1；每次改变Inbox（含projection引用）时其version恰+1/timeFloor非降。logicalAttempt/dispatch/boundary/handoff历史关系已发生即不可擦除。MigrateInboxProjectionV1的inbox输入只接受旧strict V1分支，其他操作只接受Projection2；未知版本不fallback。

Reclaim补充逐项断言：journal.status=committed、sealedThroughSeq非null且>=本entry.seq、T等于lineage.firstRestoreTicket、boot/realm等于lineage和current、targetGeneration=current.identity/fence.generation、eligibleIdentity=current.identity；journal.sourceIdentity必须是BeginFirstRestore已核验的准确原Session epoch；该begin对claimed tuple要求其before.eligibleIdentity=journal.sourceIdentity、activeClaim稳定scope/account相同且generation<=source generation。reclaim时activeClaim仍可为更早generation，不能强迫它等于本次journal.sourceIdentity；record.sourceIdentity继续保留初次native source，可能是更早generation，不能强迫二者相等；source与eligible的installation/app/environment/account相同、generation恰+1，record.sourceIdentity亦须相同稳定scope/account但不覆盖generation；claimed tuple的token/seq/digest与真实model Inbox envelope一致、sourceState=claimed，effectiveNow<expiresAt；current.owner与新claim精确绑定。sourceClaim已存在且不变，dispatch/boundary/logicalAttempt/handoff无已dispatch事实。请求newClaimId恰等于已在current中的activeClaim时只返回不变事实；第三ID仍须证明before activeClaim已排除，不能借old sourceClaim旧fence重复换claim。第一dispatch Receipt的claimId指新activeClaim，仍同唯一token。所有这些是synthetic模型校验；P2真实lease必须重新读取真实Boot/Session/Inbox和关闭结果，绝不接受此JSON evidence做授权。

Current与历史claim关系：facts.current只是一份synthetic actual-current模型快照，native后续必须与真实loaded Current完全相等。claim历史fence不随refresh/revision增加重写；同Boot/realm/generation/owner的当前revision允许>=历史revision（回退拒绝），不能要求当前revision永远等于首次claim旧revision。handoffBinding.sourceIdentity取注册时activeClaim.identity，与record最初sourceIdentity的generation可不同，原始record/sourceClaim仍保留。

floorEvidence为第7个required syntheticFacts字段，strict union仅 `{kind:'never-created'}` / `{kind:'present',version,digest}` / `{kind:'unknown'}`。present.version为1..MAX，digest为lowerhex64。MigrateLegacySlot必须before.registry=null且kind=never-created；null+present、null+unknown均denied（FLOOR_MISMATCH/FLOOR_PROOF_REQUIRED），不能以null推导历史。已有DLR的普通planner操作只接受present且version/digest准确等于before.registry.version/SHA256 canonical before.registry；现存DLR配never-created/unknown或错误binding全部拒。所有unknown key/missing floorEvidence拒绝；codec本身只做结构，不冒称验证OS floor。new候选后的floor binding由after.registry唯一确定，模型输出并未实写floor。P2须在真实native owner重新证明历史/源锚与实际floor，不接受该synthetic enum/JSON。FLOOR_MISMATCH与FLOOR_PROOF_REQUIRED加入唯一safe reason enum。

RecordAttach完整前驱规则：输入lineage为exact冻结五keys，新boot/realm时firstRestoreTicket=null、ingressCutoffSeq=当前Inbox.nextIngressSeq-1、attachedIdentity=current.identity、boot/realm=current.fence；现lineage同boot/realm只允许全canonical完全相等的幂等，任何差异拒绝。替换不同boot/realm前，Inbox projection必须准确封before DLR version/digest；旧restoreJournal若pending一律拒；closed committed/retired journal的每个adoptable tuple必须已在record中固化为相应eligibleIdentity（committed）或terminal（retired），不得仍是未决adoption；任何handoffBinding指向该旧T且status仍registered/eligible（含未消费旧escrow）拒覆盖。合法已固化claimed record本身不阻止新attach，activeClaim/sourceClaim历史保留；它的eligibleIdentity可作为下一firstrestore begin的原epoch来源，不能只凭同账号。无上述依赖时同一模型candidate设置新lineage并restoreJournal=null，旧closed journal不另存档；各record不可变source/claim/dispatch/boundary与eligible权威、已有Inbox投影仍保留。输入registry=null必须先独立MigrateLegacySlot，RecordAttach不隐式创建。生产若处于拒覆盖支路必须恢复原journal/配套取消或明确blocked，不暗中清claim/handoff。

Legacy null-envelope明确范围：MigrateInboxProjectionV1只机械保留并置null，Claim/BeginFirstRestore adoptable/Commit/Consume均不得给这些entry编造envelopeDigest；应固定INELIGIBLE或RESTORE_PROOF_REQUIRED事实，不retire原entry。P0 union无BindLegacyNativeEnvelope，不把未来可能可证明准入声称本片已实现。已有真实新native envelope的cold pending/claimed仍按firstrestore完整支持。
