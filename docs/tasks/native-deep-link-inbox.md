# C05 / B15 原生深链投递 inbox 合同提案

状态：2026-10-15，**wire/状态语义已冻结，共享client/coordinator源码已实现并冻结；原生provider尚未实现，依赖B15a recoverable journal primitive。未设备验收，不计C05完成。** 本批不修改B14业务入口、A/I原生、二进制、服务或fixture；native方法、目录与持久事务要求仍待落地，不能作为当前原生能力证据。

## 本批范围与现状

本批补齐 internal-tools 下 DebugHost 的原生 OS 深链投递识别、持久 inbox、同一次投递跨 RN reload 去重和受控消费。只接受 native capability 证实的内部宿主与真实 ready HostSession；business、diagnostic-services、diagnostic-producer 不借此获得调试入口。完整混合导航、业务路由与鸿蒙实现另列待开发。

| 当前代码                  | 已有能力                                                                           | 缺口                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Android `MainActivity.kt` | singleTask Activity、Boot recovery gate、native profile props                      | 无自定义 onNewIntent、无投递 token、无 Activity 重建 receipt                                                  |
| iOS `AppDelegade.swift`   | openURL 转 RCTLinkingManager、冷启动保存 launchOptions、Boot recovery gate         | 无 inbox；同一原始 launchOptions 可用于 RN 重启；无 cold/hot 原生投递归并                                     |
| managed `DebugHost.tsx`   | Session admission、身份 Debug registry、native handoff、初始 URL 显式 confirm-open | 初始 URL 无可信投递 ID；热 URL 启动等待期间仅单个 pendingForeground；Linking event 不能证明是否为新的 OS 投递 |
| NativeDebug / Session     | Boot→Session OS 锁、精确 identity/fence、加密 registry、handoff escrow 与退休清理  | handoff 是受控 reload 事务，不是 OS 投递 receipt，不能用 URL digest 代替 deliveryToken                        |

主要依据文件：`apps/mobile/android/app/src/main/java/com/boilerplate/MainActivity.kt`、`apps/mobile/ios/Boilerplate/AppDelegade.swift`、`apps/mobile/src/foundation/DebugHost.tsx`、`host-session-debug.ts`、双端 NativeDebug / NativeSession / DebugIdentityRegistry、`packages/foundation-session/src/fenced-v2.ts`。

## 不能混淆的事实

1. `received`：原生可信 OS callback 已收到并持久入队。不是用户对任何远程代码的授权，也不是打开成功。
2. `claimed`：一个真实当前 Session 的 owner 获得该投递的处理权。尚未开始 download/open。
3. `dispatched`：原生已持久记录本 deliveryToken 的一次自动处理已经开始。必须先持久化，再由 JS 发起 fetch、stage 或 open。
4. `handoff-persisted`：同一原生事务已经把精确 deliveryToken 与现有 Debug handoff 绑定。只证明可以受控交接到新 realm。
5. `execution-boundary`：原生已为本delivery的精确logicalAttemptId/activeClaim持久批准进入代码执行；这是保守不可逆边界，先于local.bind/loadRemote。不是已渲染成功；桥回复丢失也视为可能已执行。
6. `module-ready`：经过真实 controller/onReady 与当前 identity/fence 检查后，宿主观察到模块就绪。JS receipt 不是原生渲染的独立证明。

目标是**每个原生投递token只创建一个logicalAttempt，且至多批准一次execution-boundary**。首次consume的initial dispatch创建native logicalAttemptId；其执行前handoff resume可以在新realm继续同一个attempt，不能创建第二个initial dispatch/attempt。原生execution-boundary已持久（无论JS是否收到grant）之后，任何同token自动handoff/resume/再次exec均拒绝。跨网络、JS执行与持久化不能宣称exactly-once UI或服务端副作用。dispatched后进程崩溃且没有精确durable handoff，或execution-boundary后执行结果未知，都进入`outcome-unknown`，保留事实并要求明确重试；不得默默自动执行第二次。新OS投递同一URL是新的deliveryToken与新的logicalAttemptId，可以重试。

## 已冻结原生wire与完整TypeScript定义

原生bridge为`FoundationDeepLinkInbox`，不复用JS `Linking.getInitialURL()`作为authority。能力必须真实实现才返回true；provider或任一能力缺失时共享client明确unsupported，不造receipt、不做legacy fallback。实际Host保留何种手动确认入口由后续consumer接线决定，本共享层不伪造该UI已存在。

[Complete strict wire: deep-link-inbox-types.ts](../../packages/foundation-routing/src/deep-link-inbox-types.ts). Authorised receipts echo the full request Current (protocolVersion, identity, fence, owner); capabilities are the sole exception. Native implementations must follow these complete types rather than abbreviated examples.

所有请求/响应 strict exact keys；identity、完整 fence、owner、token、claimId 必须同时匹配。没有 JS enqueue、JS 注入 receivedAt/expiry、任意 token claim 或设置“来自 OS”布尔值的接口。匿名 accountId=null 合法，但 transitioning/cleanupPending/blocked、过期 authenticated、旧 boot/realm/gen/revision 均拒绝。native 返回前仍在锁内验证当前状态，JS admission/captureFence 同时验证，不能靠一次旧 snapshot 长期放行。

重放相同 claim/ack 的**相同**结果可以返回原 receipt；consume的事实幂等不等于执行授权可重放：只有本次原生调用完成首次 claimed→dispatched 持久提交，才回 `{status:'dispatch-granted',firstDispatch:true}`；已经dispatched的任何重复/并发consume回 `{status:'already-dispatched',firstDispatch:false}`。strict解码要求这两个组合精确对应，不能只判断Promise成功后就open。firstDispatch响应丢失时重试只得到already-dispatched，进入outcome-unknown，不能补发第二次grant。两个同claim并发调用最多一个获得grant。

同 token 换 owner、换 claimId 或相反 ack outcome 必须拒绝，不能覆盖原事实；唯一例外是下文原生restore/escrow事务产生的新activeClaim，JS不能自行替换。新 fence revision 的同一 identity/boot/realm 可以继续，精确匹配 native 当前 revision；回退 revision 拒绝。已被 Session 清理的身份不能借幂等重放重新拿到 URL。

`FoundationDeepLinkInboxChanged` 事件只携带 protocolVersion 与单调公共 wake sequence，不携带 URL、token、accountId 或 query 参数。它只是“重新拉取”的提示；丢事件不丢 inbox，冷 ready 后也主动 claim。第一批 JS 单消费者串行 drain，不能用单字符串覆盖多次投递。

### 与现有 handoff 的必要原子扩展

已有 `registerIdentityHandoff` / `consumeIdentityHandoff` 必须新增显式v3或严格区分的新方法，不能把额外字段塞进现有strict v2。拟议新增`registerIdentityDeliveryHandoff`，参数是现有完整OwnedSession + handoff + `{deliveryToken,claimId,logicalAttemptId}`；native从当前activeClaim验证该attempt，不能由JS新造ID。

原生在Boot→Session→Inbox的同一个锁序中验证token已dispatched、current identity、精确module/session/namespace/digest/expiry、logicalAttemptId相同且executionBoundary=null，并持久化一个**权威事务journal**：同时包含完整handoff和token状态。不能把两份独立文件顺序写入称为原子。

- 推荐 journal 放在 Session 加密 registry 的 handoff escrow 同一持久提交内，包含 token/claimId/owner/identity 与 inbox envelope digest；inbox 标记只是可重放的投影。
- 读路径遇到 journal/inbox 之间 cut，必须先用 journal 修复投影，再决定是否可 claim/consume。
- native handoff 冷消费一次会验证该 token 的 journal、身份连续性和 expiry，记录 consumed；原 OS inbox 永远不能因此回到 pending。
- 若无法在原生提供上述恢复合同，capability durableHandoffBinding 不得为 true；当前显式手动确认保持，不能退回两个 JS await 拼接。

配对新增 API 必须一起交付，不能只实现 register：

[Complete strict wire: deep-link-inbox-types.ts](../../packages/foundation-routing/src/deep-link-inbox-types.ts). Authorised receipts echo the full request Current (protocolVersion, identity, fence, owner); capabilities are the sole exception. Native implementations must follow these complete types rather than abbreviated examples.

消费不由 JS 提交一个可替换的 sourceIdentity；native从当前 eligible escrow 选择唯一 delivery，并校验其完整 journal。该事务新建 claimId，固定新 owner/current identity/current fence，连同原 handoff 一次返回。immutable sourceClaim 保留原 identity/owner/claimId；activeClaim变成新receipt。**后续 ack 必须携带新 activeClaim**，旧owner/旧generation/旧claimId均无权ack。不能沿用原先 source claimant 的 Current，也不能靠放宽 ack 身份校验完成迁移。

只有首次成功消费返回private handoff/link以及原logicalAttemptId；native同时检查executionBoundary=null。相同新realm/owner重复调用返回already-consumed且不含URL，不重新派发；first response丢失则明确outcome-unknown。新realm controller尚未执行前已原生持久记录同logicalAttempt的接力dispatch；不是第二initial dispatch，更不是execution grant。不能把consume的相同receipt无限重发当作新的执行权。若refresh只增revision，activeClaim身份/boot/realm稳定，但调用须携带native当前完整fence。

### 每 delivery attempt 的不可逆执行边界

当前真实执行序列是`DebugSessionController.open`安装完成→`identityOwnership.beforeExecute`→`host-session-debug.ts`的`markIdentityExecuting`→controller.execute→`DebugHost`的installer.beginLaunch/local.bind/loadRemote/onReady。原生Debug registry的`executionRealmId`仅按registered debugSession/realm记录，**不能证明是哪一个OS投递attempt越界**。因此拟议新增组合API，替代有delivery上下文controller的legacy beforeExecute调用：

[Complete strict wire: deep-link-inbox-types.ts](../../packages/foundation-routing/src/deep-link-inbox-types.ts). Authorised receipts echo the full request Current (protocolVersion, identity, fence, owner); capabilities are the sole exception. Native implementations must follow these complete types rather than abbreviated examples.

- 为保持最小索引，`logicalAttemptId`是`deliveryToken`的固定别名，不另造UUID或无界attempt表；native首次consume固定该值，strict校验两字段相等，所有claim迁移/handoff保留它。该attempt的`executionBoundary`初始null，不能从原Debug session的旧executionRealmId反推为已越界，也不能由JS清空/替换。
- `beforeInstall`有delivery上下文时调用registerIdentityDeliverySession，替代该流程的legacy registerIdentitySession；同Session提交原Debug注册与本record.registeredScope精确关联。native由此能识别delivery-bound namespace/session，阻止其随后经legacy mark绕行。registeredScope含当前activeClaim/token/attempt/owner/namespace，不是另一张无界历史索引；handoff迁移后在fresh owner下重新精确注册。普通无delivery手动注册保持原v2行为，不给它附造OS token。
- 原生在Boot→Session→Inbox内精确校验current fence/activeClaim/token/attempt、registered session/owner/namespace、未退休未过期，拒绝存在pending handoff/其他realm的执行权。一次Session提交同时调用原Debug executing guard并写`executionBoundary={boundaryId,logicalAttemptId,claimId,identity,fence,owner,debugSessionId,moduleId,namespace}`。只有这次fresh持久提交可返回firstExecution=true；重复/并发调用都false，不二次执行。
- 两个元数据floor/文件尚未完整可验证、提交结果未知、storage超时，均不得返回execution grant，且不得用缺失字段猜成boundary=null。恢复若已查到boundary，仍只能返回false，不能补发因回复丢失而错过的grant。
- `beforeExecute`必须携带本controller Entry固定的DeliveryClaim调用此API。只有严格`execution-granted/true`并通过await后的当前admission/abort检查才return、让controller继续execute。already-boundary、timeout、bridge未知均终止本次automatic execute并标outcome-unknown；不catch成reloadInto。不得先legacy markIdentityExecuting，再另await写delivery boundary，那会留下无精确attempt的已执行窗口。
- timeout/bridge未知后同一caller不再调用register/consume handoff，并尽力使用现有ack固定outcome-unknown；ack失败也不恢复执行权。native register/consume同时要求outcome=null与boundary=null；不能把SDK内“未知”错误视为可reload错误。冷恢复的普通dispatched但无既存精确handoff仍只显示unknown，不现场补造handoff。
- 新Token B遇到旧Token A或legacy调用占用的同realm/session（原Debug executionRealmId已存在），API返回E_RESTART_REQUIRED且不为B写executionBoundary、不返回grant。B仍是未执行attempt，允许通过B自己的pre-execution handoff请求fresh realm；这不是把A的executionRealm归给B。Native realm occupancy检查必须比旧executing同session幂等规则更严格：同sessionId、同realm也不能给不同新attempt第二次exec。
- A已越界后即使markHealthy/onReady未发生、controller关闭、bridge丢失、JS标记已清除，A的register/consume handoff都返回E_EXECUTION_BOUNDARY，不能经restore更换claim/generation洗掉该事实。explicit clear/cleanup只固定terminal outcome与销毁资源，不抹掉boundary；只有真正新的OS delivery才有新attempt。
- 若旧legacy markIdentityExecuting被调用来处理已标delivery-bound的registered session，原生必须拒绝E_DELIVERY_CONTEXT_REQUIRED；合法非delivery手动流程继续原API，不允许自动inbox流程绕过组合hook。现有无token旧Session记录不迁造成attempt。
- `ack(outcome='module-ready')`必须匹配executionBoundary的logicalAttemptId/activeClaim/boundary realm并经过实际onReady检查；没有boundary就不能确认module-ready。cancelled/rejected/unknown不虚构执行成功，也不能撤销已越界事实。
- **实际controller入口的旁路必须堵住**：当前`DebugSessionController.open`遇到同sessionId且active会直接返回active，跳过beforeExecute；当前`DebugHost.open`的active分支会把这个结果视为成功。因此新token B即使URI/sessionId与A完全相同，也禁止复用A controller.active fast-path证明B就绪。delivery-bound controller必须固定其DeliveryClaim/attempt；另一token不得传入该实例。B在已执行realm应先走自身pre-execution handoff，fresh realm/fresh controller再取得B自己的execution grant；不能先调用旧controller.open碰运气。无B boundary的旧active结果不能ACK B。相同token同attempt内部恢复同样不重授execution grant。现有手动非delivery流程可保持原fast-path，不能让该分支消费自动inbox token。

clear 使用当前 activeClaim和精确digest，同一Session写入清原Debug handoff/escrow与sidecar终态。这里 cancelled表示处理被明确取消，**不表示先前dispatch或远程副作用从未发生**；dispatchReceipt/handoff-consumed历史永久保留到去重TTL，不回pending。clear超时或未知回复不能由JS伪造cleared：只展示outcome-unknown并等待原生receipt重读/明确新OS投递。退出受控reload也不能通过只清legacy handoff绕过此API。

## 持久状态机与切点

| 起点                                               | 原生条件/动作                                                                  | 终点                         | 崩溃或重启行为                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------- | -------------------------------------------------------------------------------- |
| 不存在                                             | 可信 OS 回调；URL 格式/容量/存储可用；native random token + 单调 seq；先落盘   | pending                      | 没有成功落盘不能确认 received                                                    |
| pending                                            | current ready Session + 前台 + cold adoption/identity 允许；持久 claimId/owner | claimed                      | 未 consume 可由明确冷恢复规则接管，新 claimId 取代已结束 realm；不能并发双 claim |
| claimed                                            | exact 当前 claim/fence；持久自动 dispatch 意图                                 | dispatched                   | cut 后不自动 re-dispatch；没有 handoff 视 outcome-unknown                        |
| dispatched                                         | executionBoundary=null、outcome=null；与完整handoff同事务journal               | handoff-persisted            | fresh realm只走同attempt的handoff冷消费；原token不再initial dispatch             |
| handoff-persisted                                  | native 精确 handoff consume、当前身份连续性                                    | handoff-consumed             | 不第二次消费；不得重新从 Linking 初始 URL 打开                                   |
| dispatched / handoff-consumed                      | 原Debug gate与本attempt boundary同Session提交，首次grant                       | execution-boundary           | grant回复丢失也不再次授予；不得再handoff/自动exec                                |
| dispatched / handoff-consumed / execution-boundary | exact owner/fence固定outcome；module-ready额外须本attempt boundary与onReady    | acknowledged                 | 相同ack幂等；不相反改写；boundary永不清空                                        |
| pending / claimed                                  | expire、身份退休、非法/不可信 URL                                              | expired / retired / rejected | 保留去重 tombstone；不自动重绑新账号                                             |

claimed 的冷恢复只有在原 claimant 已由当前 Boot/Session fence 排除、没有 dispatched 标记，且下述原生首次 restore journal 明确批准连续性时才可迁移到新 generation。不是比较同账号后直接重新 claim。不能单凭 JS timeout 夺取另一活 realm 的 claim。缺少可信连续性时保留 blocked，明确重试或新 OS 投递。

## 身份、首次 restore 与清理

OS cold ingress 可能发生在 HostSession 唯一 attach/restore 之前。不能额外 attach，不能以缺 Session 文件为由重置 floor，不能把所有未绑定 URL 随意交给之后登录的账号。

1. native ingress 使用 Boot 当前 bootId，并在允许的原生只读 Session gate 下记录已有身份 epoch；Session 尚未创建时记录独立 inbox installation 的 `fresh-unbound`。损坏或 anchor/ledger 缺配对不是 fresh。
2. cold adoption 需要新增原生持久证明：同 boot 的**首次 restore**事务 ticket、恢复前公开 identity、恢复后 identity、完成 cleanup 的事实与 committed outcome。只允许同账号/环境/安装的初始 restore 连续性，或真正初建 anonymous0→anonymous；不是只比较最终 accountId。
3. native Session 的 switch/logout/expire/revoke 或 restore 不能证明连续性时，先退休该 captured epoch 的 pending/claimed，再提交新身份可消费；不允许先暴露 URL 再由 JS 补清理。不得因 anonymous0 不含账号而跳过。
4. current ready 时到达的新 OS URL 可以在 ingress gate 内直接绑定当前精确 identity。身份变化后旧 token 全部拒绝，debug cleanup 可幂等确认其精确退休 receipt，不伤新身份。
5. initial restore 本身会提升 generation；不能要求 capture 旧 generation 永远等于 restore 后 generation，也不能省掉原生 adoption proof 只在 JS 比较账号。若 A/I owner 尚未提供该 proof，cold automatic claim 返回 admission-required，不能声称填平冷启动缺口。

第一批把 inbox retirement 纳入现有 Debug cleanup 的原生实现与 receipt，不擅自把 SDK 五域改成六域。Session begin 与 ingress capture 必须共享可排序的 epoch 屏障；具体 native helper 由 A/I owner 与 Session owner共同审核。

### 已冻结账本/hook语义，native实现待B15a原语

当前 A `FoundationSessionStore.validate` 顶层 strict keys 为 schema/state/credentials/pending/receipts/networkRetirements/debugRegistry；`writeDebug` 的独立 floor 只对 debugRegistry 摘要计数。I Debug registry 同样 strict schemaVersion2。**不能往 v2 handoffEscrow 偷加 token，也不能把 inbox 写入 debugRegistry 导致其 floor/legacyEmpty 语义改变。** 拟议结构如下：

| 所在域                                   | 拟议字段                                                                    | 权威                                                              |
| ---------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 独立 encrypted Inbox ledger              | inboxInstallation, sequence, timeFloor, ingressRecords, projection          | OS ingress 已持久收到、未绑定 URL 原文与 authenticated envelope   |
| Session ledger 可选新 `deepLinkRegistry` | schemaVersion=1, inboxInstallation, adoptedThrough, records, restoreJournal | identity绑定、claim/dispatch/ACK、跨 generation 的合法迁移        |
| 独立 inbox key/floor                     | 私有 key + ledger version/digest anchor                                     | 拒旧 ingress/projection 回滚，不能替代 Session identity authority |
| 新 Session deep-link floor               | registry version/digest anchor（独立前缀）                                  | 拒 Session 深链子记录回滚，不改变已有 Debug/network floor         |

`deepLinkRegistry` 的 legacy 缺失只允许在独立 floor 也从未存在时创建；有新 floor 而字段/ledger缺失必须 blocked。迁移仅新增本子结构，保留原始 Debug registry 与其 floor；不把旧缺字段 raw 自动写回为一份“干净”账本。新 deep-link 字段的合法旧版本解码/升级由两端 owner显式实现，不能放宽 unknown keys。

每个adopted record至少固定`{deliveryToken,logicalAttemptId,inboxInstallation,ingressSeq,envelopeDigest,captureBootId,sourceIdentity,eligibleIdentity,state,sourceClaim,activeClaim,registeredScope,dispatchReceipt,executionBoundary,handoffBinding,outcome,expiresAt}`，未发生的字段显式null。claim含`{claimId,owner,identity,fence}`；record不含外部可改的native authority布尔值。`sourceClaim`与`sourceIdentity`首次写入后永远不被新身份覆盖；合法restore另写eligibleIdentity/activeClaim，永不清空executionBoundary。Session identity引用只包含公开identity，不含credentials。URL原文在private ingress ledger中；journal为crash恢复需要的handoff原文仍在Session加密ledger中。

native 新 hook 必须是同一 `FoundationSessionStore.locked` / iOS Session transaction 的内部函数，不经 JS 另一次 Promise：

1. **attach hook**：现有唯一 attach 成功时，在 Boot→Session→Inbox 锁序下记录 `{bootId,realmId,attachedIdentity,firstRestoreTicket:null,ingressCutoffSeq}`。它不第二次 attach、不初始化不存在但带 floor 的账本、不调用 auth。Inbox 初始化在独立目录，不影响此后 Debug legacyEmpty。
2. **ingress hook**：若Session已ready，持Boot→Session→Inbox读取当前公开identity，并将事件绑定到当时epoch；若首次Session还不存在，持Boot→Inbox写fresh-unbound。若正在首次restore的pending ticket T内，必须执行下述ticket-bound追加hook，**不能绑定transitioning公开state里临时的null accountId**。两路径不倒序取锁。只有可信native OS callback创建记录；capture后发生account transition不会逃过同一gate。
3. **first restore begin hook**：在native `begin(intent=restore)` 改generation、创建pending.ticket的同笔Session提交中，固定restoreJournal：`{bootId,realmId,restoreTicket,sourceIdentity,targetGeneration,beginIngressSeq,sealedThroughSeq:null,adoptable:[{deliveryToken,ingressSeq,envelopeDigest,sourceState}],eligibleIdentity:null,status:'pending'}`。sourceIdentity与ticket一旦固定不变；begin时收纳该boot attach lineage下的pending/claimed。已dispatched永远不纳入重新执行集合。首次fresh-unbound只可由真实anonymous0源接纳。**T仍pending期间允许下段受控OS ingress追加，commit后封口；非首次restore不能创建/扩大这份journal。**
4. **precommit/commit hook**：沿用实际 Debug `prepareIdentity` 在 transitioning 中验证 pending.intent/ticket/targetGeneration 的模式，确定 candidate account；成功 native commit 同笔验证 source与target的 installation/appId/environment/accountId一致，并写 eligibleIdentity+status=committed。anonymous null→null 合法；A→null、null→A、A→B、不完整 cleanup、非OK commit 都 terminal retired。JS authProvider 的“账号相同”不是充分条件。
5. **恢复投影**：Session commit 是 adoption/consume/handoff 的 authority。先写并 fsync Session journal，再写 Inbox投影；第二步失败不撤回第一步，不返回可执行 claim。下次先核对 envelopeDigest/seq/authority journal，补投影后才返回。不会先删入口事件。跨文件切点不能产生第二个 token或第二次dispatch。
6. **非连续 transition hook**：switch/logout/expire/revoke、失败 restore，在变更 identity 的同笔 Session commit 记录精确退休。incoming capture 与 begin 由同一锁线性化；begin后的新真正 OS投递归新 epoch，旧事件不会被重绑。公开 Session revision只随现有 Session 操作正常变化，inbox/Debug metadata不擅自增加 revision导致cleanup ACK stale。

典型实际时序 `attach→begin首次restore(T,source=A,targetGen=g+1)→OS open→commit A` 必须可用，不能把正常cold回调挡成永久admission-required。为此pending期间OS ingress的内部hook在Boot→Session→Inbox锁下：

- 验证实际原生transition pending、intent=restore、ticket=T、pending的boot/realm与初始attach journal精确相同、T确为本boot该realm首次restore、sourceIdentity精确等于pending.cleanupPrevious与attach lineage，不使用临时transitioning state的accountId。**平台字段映射**：Android当前为`pending.kind='transition'`、`ownerBoot/ownerRealm`、`acknowledged`；iOS当前strict pending为`ticket,intent,cleanupPrevious,acked,bootId,realmId`，通过`bootId/realmId`核验owner与`acked`核验cleanup，不能向既有iOS pending强塞kind/ownerBoot/ownerRealm。本文hook使用语义字段，native实现必须适配各自现有schema而不是放宽unknown keys。
- 新token仍由真实本次OScallback创建；持久entry写 `{captureTicket:T,captureSourceIdentity:sourceIdentity,targetGeneration:g+1,ingressSeq,envelopeDigest}`，并在同一Session提交向T的adoptable追加该精确tuple。原始ingress ledger先落盘但未完成Session引用时不可claim；恢复必须验证并补齐该tuple或明确阻断，不能改绑下一ticket。
- 仅T仍pending时追加；capacity、expiry、序列上界先验证。锁内commit将sealedThroughSeq固定为当前sequence并将journal封口；之后到达的OScallback按已ready identity新投递，不混入T。
- commit A只批准ticket连续性与同source account，fresh anonymous0→anonymous同理。T失败/取消、账户变B/null、ticket被替换、非首次restore或owner不匹配时retire全部T-bound candidate。switch/logout等非restore pending时不自动收养；可明确保留不含执行权的待确认事件或拒接，由产品规则决定，不能把它冒认为新账号ready链接。
- 相同URL两次真实回调是两个不同ingressSeq/token，均可追加T；不能以相同URI合并。commit和ingress同锁线性化使两种竞态都明确落在pending T或ready身份之一。

`adoptable` 容量先检查再 begin；不能 native accepted transition 后才因 inbox quota 抛错且丢 source fact。满容量保留原 journal并明确阻断。没有 native deep-link 子结构时旧 Session/Debug API行为保持，但新 inbox capability 不得宣称可用。

### reload 时 handoff 与 inbox 的单笔 hook

沿用现有真实escrow字段`sourceIdentity,targetGeneration,restoreTicket,eligibleIdentity,debugSessionId,moduleId,namespace,link,digest,expiresAt`，不改变其v2 strict schema。新deepLinkRegistry的handoffBinding是sidecar：`{deliveryToken,logicalAttemptId,claimId,sourceIdentity,debugSessionId,moduleId,namespace,digest,expiresAt,restoreTicket:null,targetGeneration:null,eligibleIdentity:null,status:'registered'}`。register/transition/consume每次均校验对应record的executionBoundary=null；activeClaim迁移只转处理owner，不创造新的logicalAttempt或执行边界权限。

- 新 registerIdentityDeliveryHandoff 持 Boot→Session→Inbox，先核对 inbox dispatched/current claim，再**一次 Session ledger write**同时调用原 Debug registerHandoff 与写 sidecar。`writeDebug` 仍更新真实 Debug摘要floor，新deep-link floor只封其子结构；任一floor/写入 cut沿既有 failclosed规则阻断、不得重置。持久化成功后才可请求 native reload。
- Session begin(intent=restore) 原有 Debug transition 将 handoff搬入handoffEscrow；同笔 deep-link hook把完全匹配sidecar的 restoreTicket/targetGeneration固定。非restore不保留。两个journal的module/session/namespace/digest/expiry有一项不同即blocked，不仅比较URL。
- prepare/commit 的同账号/匿名连续性检查同笔批准 Debug escrow与sidecar eligibleIdentity。generation从g变g+1是预期结果，原dispatched不回pending；无ticket/错误ticket/第二次restore/过期不允许接力。
- 新 consumeIdentityDeliveryHandoff 同笔调用原 Debug consume并把sidecar从eligible变handoff-consumed，记录新realm/identity/claimId；返回private URL给唯一新owner。Inbox投影之后修复。旧consume API不得把带sidecar的handoff当普通无tokenhandoff偷偷消费；应明确拒绝需要新API。
- plain JS reload没有预先 durable handoff：claimed可以仅在firstrestore journal批准后重新领取；dispatched只能outcome-unknown，不借generation变化重新执行。已经消耗handoff后再次reload同样不再消费。
- 原hand-off清除/退出API需调用配套hook，把精确sidecar terminal取消；不能只清Debug escrow留下可恢复的sidecar。legacy无sidecar的handoff继续原v2合同，不迁造OS delivery。

跨两个AndroidKeyStore floor的物理写入不具备原子性。**本批C05 source实现依赖[Session身份保留v3合同](session-identity-retention-v3-contract.md)的recoverable journal primitive先落地**：认证prepare journal保存精确candidate与before/after anchors，fsync后才advance floors，启动只恢复该精确后继；不能把旧实现的一遇cut就blocked包装成已可恢复提交。有效journal的已生效中断应向前完成；缺失/损坏journal、第三份cipher或不可证明盘面仍保留数据并blocked。当前仅可冻结wire/状态语义，不能在该依赖尚未实现/验收时批准本inbox source上线；“锁内”不等于跨key/file持久原子。

## 双端 OS 入口与去重

### Android

- 只接受实际 ACTION_VIEW/BROWSABLE、预置 scheme/host/path 的 Activity 入口；外部 Intent extras 中的 receipt/token 不可信。native ingress 建立 envelope 后再 setIntent 保存原生 envelope，并保存在 onSaveInstanceState；校验 MAC/安装/seq/expiry 才可复用。
- onNewIntent 的每个新的 OS 回调创建新 token，即使 URL 字节完全相同；更新 Activity intent。旧 intent envelope 不能让新投递盗用旧 token。
- Activity recreation 复用受信 envelope；RN reload 不调用 ingress。历史任务恢复与进程死亡需匹配私有持久 task/cold episode anchor，不能看到相同 URL 就 mint 新 token。
- OS 不提供通用跨重建 delivery UUID。若 saved state/envelope 丢失但同 task 有旧 ingress anchor，采用 ambiguous-recreation blocked，不能用 URL hash/time window 猜成新投递。taskId 复用/历史恢复必须在设备反例中验证；无法证实新 OS 投递时宁可明确要求重试，不做第二次自动 dispatch。

Android 官方说明 onNewIntent 后 getIntent 仍是原 Intent，需 setIntent 更新；新 intent 到达并不等于 Activity 已 resumed，因此必须另用真实前台状态准入。[Activity 官方合同](<https://developer.android.com/reference/android/app/Activity#onNewIntent(android.content.Intent)>)。

判定表必须在进入 RN 前执行：

| 实际入口证据                                                                  | 原生处理                                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| onNewIntent的新系统调用                                                       | 去掉外部声称的token/envelope，新增投递；同URI也新增               |
| onCreate + 本地MAC验证的 savedState envelope，且private record匹配            | 恢复原token；记录的新boot只影响Session adoption，不创建新delivery |
| onCreate + private task/episode anchor +已验证native Intent envelope          | 同上；不能只信extra的格式或taskId                                 |
| onCreate + HISTORY flag、无有效envelope                                       | 不自动新增；ambiguous-recreation，等待明确新OS投递/确认           |
| onCreate + 无savedState/无history +无任何旧task/episode anchor、真正新ingress | 允许创建首次token；立即持久episode/envelope，再交RN               |
| onCreate +旧anchor存在但无可信envelope/新投递证明                             | blocked；不以null Bundle断言一定首次启动                          |

savedInstanceState只保存不透明envelope，不保存raw URL。不能声称 setIntent 会把修改后的extras可靠持久到所有系统进程死亡路径；本地ledger与已认证savedState才是可验证证据。即使有效旧envelope被外部拷贝重放，也只能指向旧token（且过期/已dispatch拒绝），不能创建新权利；对真正新的onNewIntent始终丢掉来路extras并新建token。

官方区分系统回收后的instance state重建，与finish/Back导致实例终结；singleTask已有实例通过onNewIntent交付。[生命周期/进程回收](https://developer.android.com/guide/components/activities/activity-lifecycle)、[singleTask任务合同](https://developer.android.com/guide/components/activities/tasks-and-back-stack)。文档未提供通用delivery UUID，也未保证自改Intent extras可跨所有回收持久，因此上述不确定分支是本方案的明确限制，不是已验证平台能力。

### iOS（当前无 SceneDelegate）

- `application(_:open:options:)` 是唯一可确认的 custom-scheme OS delivery 创建点，每次实际调用 mint 一个 token。`didFinishLaunchingWithOptions[.url]` 只登记 provisional cold candidate，**不另建可自动消费事件**。后续 open callback 确认/提升对应 candidate 后只有一个 token。
- 使用一个 native ingress coordinator；RCTLinkingManager/getInitialURL 只兼容既有显示，不创建第二投递。保存给 RN reload 的 launchOptions 也不能重新创建事件。
- 同一 URL 的下一次 open callback 仍是新 token，不做时间窗/hash 合并。URL scheme 本身不证明远程来源可信。
- **条件限定**：Apple `willFinishLaunchingWithOptions` 文档说明非Scenes应用可在launchOptions观察原因，初始化后会另调open；同文说明任一已实现launch方法返回false可抑制open。当前代码只实现didFinish并返回super的Bool；不能假定super始终true。只有实际open callback才提升provisional。若因recovery/受保护存储/初始化返回值导致无实际callback，provisional不伪造confirmed，只展示待确认/明确重试。恢复原生Boot不重演旧launchOptions创建新投递。
- 未来启用 Scenes 时必须显式更新入口：cold `willConnectTo:options.urlContexts` 与 warm `openURLContexts`，一个实际 context 一个 token；当前不宣称支持。

官方依据：[UIApplicationDelegate 初始化与后续 URL 回调](<https://developer.apple.com/documentation/uikit/uiapplicationdelegate/application(_:willfinishlaunchingwithoptions:)>)、[openURL 回调合同](<https://developer.apple.com/documentation/uikit/uiapplicationdelegate/application(_:open:options:)>)、[custom scheme 与 Scenes 的入口区别](https://developer.apple.com/documentation/xcode/defining-a-custom-url-scheme-for-your-app)。这里只据官方合同设计；实际 callback 顺序仍需双端运行证据。

## 存储、安全和边界

- 使用独立 `foundation-deeplink-inbox-v1` 私有目录及独立 AndroidKeyStore/iOS Keychain 域，不写 `foundation-secure` opaque store。否则 Debug 首次 registry 的 legacyEmpty 检查会被 ingress 提前写入的密文阻断。
- URL、query、claimId/token、完整 handoff 只在加密私有 ledger/授权 bridge 中流转。public diagnostics、日志、错误、截图自动报告不写 raw URL、digest 或 bearer query；公开错误仅稳定错误码与计数，UI 受控输入框显示不等于允许公共证据落盘。
- 独立 installation anchor + 加密认证 + 单调 ledger floor；anchor 存在而 ledger 丢失/回滚、坏密文、权限/符号链接异常、钥匙不可用一律 blocked，不重新初始化。对真正新安装的初始化判定要单独测试。
- 拟议限制：URL UTF-8 ≤16KiB、最多32个非终态事件、最多128条全部记录、加密明文≤512KiB、自动投递 TTL≤15分钟且不超过 debug session expiry。满容量拒绝新 ingress，不驱逐 pending/dispatched/未过 token 有效期的 tombstone。
- token 为 native 生成的不透明随机 ID，带本地认证 envelope 的 createdAt/expiry/seq；terminal receipt 至少保留至 token envelope 过期。过期 envelope 即使已清理 receipt 也拒绝，不能因未知 token 自动重建。持久 time floor 拒绝时钟倒退延长 token；时钟异常可以 failclosed，不伪造正常计时。
- allowlist scheme/authority/path、参数唯一性/长度/控制字符、禁止 userinfo/fragment/双重编码歧义；Debug 的 session endpoint 继续由现有 DebugSession 验签、可信 host/TLS/显式 loopback 开发规则验证。native 收到 URL 不自动允许任意下载目的地。
- lock 顺序：Boot→Session→Inbox；OS ingress 未有 Session 的路径只读 Boot 并持有 Inbox 锁，不在持有 Inbox 时再取 Session。Debug module-store 与 Session 现有排序不能颠倒；handoff journal 不能在 Session 锁内反向等待 module-store。锁不跨网络、JS callback 或 UI 等待。
- 后台只持久 capture，claim/consume 在 native 真实前台 owner 上检查，JS AppState 不能单独证明前台。OS open callback 返回 true 只在持久接收成功且路由可处理；不是 module-ready。不得程序化伪造用户系统确认。

## 可执行验收反例与证据层级

| 场景                                                              | 必须断言                                                                                       | 证据                                 |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------ |
| cold 一个 OS delivery → JS ready → 两次 RN reload                 | token不变，dispatch计数=1；原 getInitialURL 不重开                                             | native FS模型 + actual A/I OS        |
| 相同 URL 连续两次 OS open                                         | 两个不同 token，各最多一次；不能 URL hash 去重                                                 | callback单测 + actual A/I OS         |
| pending 时三次 warm delivery                                      | 队列保留三条且有序，无 pendingForeground 覆盖                                                  | shared + native                      |
| claim/consume 之前、之后各 SIGKILL                                | before consume 可恢复授权 claim；after consume 不再次自动执行                                  | native持久切点 + actual进程重启      |
| 同claim两次并发consume；首次提交成功但桥reply丢失后retry          | 至多一个firstDispatch=true；重试already-dispatched，不二次open，unknown保留                    | native OS锁/真实bridge故障 + shared  |
| handoff新realm消费→新claim ACK；重复consume/旧claim ACK           | 新claim精确成功；重复无URL；旧owner/claim/generation拒绝；无sidecar不伪迁移                    | native真实Session事务 + shared       |
| 同attempt并发markExecuting；marker提交后reply丢失；越界后进程死亡 | 仅一次execution grant；重复false；同token register/consume handoff均拒绝，unknown保留          | native Session实际事务/切点 + shared |
| A已执行；同URI新OS token B；旧controller active fast-path         | B不借A active假ready；B marker仍null并独立pre-execution handoff；新realm才可首grant            | actual controller/native guard + A/I |
| pre-execution handoff新claim；首次restore后attempt关联            | logicalAttemptId仍原token；sourceClaim保留；新activeClaim仅一execution grant，boundary不可洗掉 | native真实Session/escrow事务         |
| handoff journal→inbox投影 cut / 反向缺 journal                    | 精确 journal 恢复；无 journal 不伪造可消费 handoff                                             | native FS故障注入                    |
| register handoff 后 RN reload、再次 cold OS launch                | handoff只消费一次；同 URL新回调可产生新token                                                   | shared + actual A/I                  |
| Activity rotation、后台回收、history restore、taskId复用          | 可信 envelope复用；无法区分时blocked，不 mint猜测token                                         | Android actual OS                    |
| iOS launchOptions+open callback、RN重启保存options                | 一个确认token；单独provisional不自动消费                                                       | iOS actual OS                        |
| A收到→switch B；匿名0 cold bootstrap；restore同A gen+1            | A旧token拒绝；匿名初建合法；restore须精确native证明，不能仅账号相等                            | native真实Session gate               |
| attach→first restore T→真实OS回调→commit A/anonymous；commit竞态  | pending按T/source绑定并追加；同账号连续性成功；callback落在T或ready之一，不绑临时null          | native Session/Ingress同锁切点       |
| 两进程/realm同时claim；refresh revision前后；旧fence              | 单owner；新revision可用，旧revision与旧realm拒绝                                               | native OS锁/FS + shared              |
| active→background→consume race                                    | 原生前台 gate拒绝；没有伪造dispatch/ACK                                                        | actual生命周期                       |
| expired/untrusted URL、重复参数、未知字段、超长                   | failclosed；无网络/无module执行；无URL日志                                                     | pure schema + native                 |
| 队列满、坏ledger、丢key、回滚floor、重放旧envelope                | 不清空旧事件，不重置floor，明确blocked                                                         | native FS/CAS故障测试                |
| fresh install先收到URL再bootstrap Debug                           | foundation-secure目录仍为空；实际registry首建成功                                              | native FS + actualfresh A/I          |
| 原始link含secret marker                                           | 公共报告/日志不含marker，private密文不含明文                                                   | 日志/文件审计                        |

shared renderer/mock 只证明 JS drain/检查点/错误处理；宿主 Kotlin/ObjC FS 模型只证明被调用 guard 与原子写协议；SDK 编译只证明可编译。OS cold/hot callback、Activity/UIApplication 生命周期、RN reload、实际原生存储与前台 gate 必须另做 A/I 设备验收，不能用前两者替代。

## 派工与冻结门禁

- [x] 阅读 B14 实际 native entry、DebugHost、NativeDebug/handoff、Session 锁与 bootstrap 限制。
- [x] 提出新增 native/shared API、事务 journal、cold adoption 与不确定结果处理合同。
- [x] 列出可执行反例与 source/device 证据边界。
- [x] Root接受并冻结wire、Session adoption/handoff、attempt execution-boundary、容量与退化语义；共享实现已获授权，native source仍依赖B15a。
- [ ] 先完成Session身份保留v3的recoverable journal primitive及双端真实切点验证；本C05 source编码/上线不得越过该依赖，wire评审不等于底层事务已落地。
- [ ] A/I owner 落地 ingress coordinator、独立 inbox/anchor、Session gate/retirement、原子 handoff 扩展与编译/FS负例。
- [x] 本 agent 落地共享strict inbox client/coordinator与独立测试，子路径export保留旧routing入口。
- [ ] DebugHost真实consumer接线由Root在native provider验收后协调；当前不计可用能力。
- [ ] 双端 actual OS delivery + reload/重建/身份变更/后台/容量/崩溃验收。

独立保留的完整 C05 待开发：业务 allowlist route registry、native↔RN混合栈与返回值、tab/stack恢复、鉴权重定向、Android back/predictive back、iOS交互返回、Universal/App Links站点关联、通知/外部intent归并、多窗口/Scene、导航埋点与降级、鸿蒙 ArkUI/Ability/Want 对应入口与持久协议。**本批 inbox 即使完成，也不等于以上内容已完成。**

## 共享实现进展与诚实边界

新增`@foundation/routing/deep-link-inbox`子路径，保留原routing主入口不变。`deep-link-inbox-types.ts`是完整wire的唯一依据；旧精简签名已删除。codec严格核验exact keys、完整Current echo、claim/attempt/owner/scope/expiry、私有URL形状与注入allowlist/digest；client逐await前后核验当前ready身份、boot/realm/signal与单调revision。正常refresh可在旧请求receipt之后增加revision：receipt仍须exact request，下一操作重新capture最新fence，不能重消费已提交grant。账户ID维持当前实际fenced-v2与A/I FSId的ASCII合同；邮箱/中文扩宽属于后续全局合同评审，本批不制造provider不一致。

Coordinator必须注入真实Host回调：initial consume首grant→prepare实际fetch/validate→native registeredScope→install→native唯一execution grant→execute等待actual Ready→ACK。cold handoff消费保留同attempt/新activeClaim，不再initial consume。安装或handoff-persisted都不是module-ready。unmount/abort不擅自clear持久handoff、不跨身份ACK；replay只观察unknown，不ACK去覆盖首次consumer。未知handoff请求锁定当前coordinator等待reload/明确原生恢复，不能由新wake继续打开下一token。wake仅提示，native队列串行分批读取，批满more时让出事件循环再续批，不依赖第二个OS事件。

本地Owned仅是安全辅助，不是durable authority：已确认终态或本地TTL已过时释放private link与item，保留有界token tombstone；oldref不能重建Owned。TTL回收只释放JS引用，不native ACK/clear、不抹原生事实、不重新授予grant；native仍是去重与过期authority。未过期的未确认事件不因本地容量自动丢弃。dispose解除私有map引用，不写opaque secure、不发送native取消/ACK。公共snapshot仅计数与稳定错误码，无URL/claim/token/raw error。

**测试使用stateful native fake，只证明shared strict协议与调用顺序**；不证明OS投递、原生加密ledger/floor/journal、实际reload/render或A/I实现。当前未接DebugHost/HostSession/App，无实际native provider时create严格unsupported。后续Root在A/I primitive+inbox provider验收后安排真实consumer接线与设备验收；新增export本身不算C05可用。

本轮验证：新增35/35共享用例通过，连同原routing 18/18共53/53；strict NodeNext TypeScript（源码+tests）与独立strict type-checked ESLint（SDK source）均通过，Prettier通过。独立ESLint配置是`packages/foundation-routing/eslint.deep-link-inbox.config.mjs`；mobile ESLint不会覆盖packages，未把其ignored warning冒充通过。测试日志在`artifacts/p1-batch15-c05-inbox-tests.log`，类型与lint日志为同前缀`-tsc.log`/`-eslint.log`。

新增回归覆盖Root/peer指出的：35条native队列单wake分批续读；handoff丢reply锁住当前realm的新wake；重放不ACK覆盖首次consumer；140次自然TTL过期/丢ACK后过期仍能接新token；grant await期间过期不执行；onState同步wake与subscribeWake构造期同步双wake仍单flight、observer续批让出事件循环。未增加native mock成功作为设备验收结论。
