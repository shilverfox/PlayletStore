# C05 Android native inbox：缺口审查与第一段实施提案

状态：2026-10-16，只读审查/待 Root 评审。本文没有修改原生、共享 SDK、Host、fixture 或服务，没有启动设备。既有 C05 wire 与共享代码保持冻结；B15b 原生持久化/typed attach 验收不等于 C05 provider 已存在，也不使 schema3 业务 ready。

## 建议结论

先实施**原生私有 Inbox 完整 codec、真实 AndroidFiles/AndroidKeyStore 持久化层和 ingress 判定 reducer**，不注册 React package，不开放任何执行授权。第一段验收真实加密盘面、durable token、序列/过期/容量与恢复；其输入的 Boot/Session epoch 证据在独立 harness 中必须标 synthetic。真实 OS callback 接线、Session 首次 restore/adoption、claim/consume、组合 Debug execution/handoff/ACK 依次作为后续段。第一段不能替代当前 `initial-link-ready · confirm-open`，也不算解决自动冷链路。

这样分段的原因是当前源码有两个确定的接线缺口：

1. `FoundationRecoverableCommit` 的构造目前只允许 `domain in {session,image}`，已有 Session/图片 WAL 不自动构成独立 inbox 域。新用途需要显式审查的参数化接口或新 purpose 专用实现，不能临时把 domain 写成 session。
2. Android Session2 顶层 exact 为 `schema/state/credentials/pending/receipts/networkRetirements/debugRegistry`；已冻结 Session3 fullcodec 顶层 exact 为 `schema/state/credentials/pending/receipts/lifecycle/debugHead/networkHead/lifecycleReceipts`。iOS 对应 schema 也 strict。原 C05 提案的 `deepLinkRegistry` 与独立深链 floor **还没有合法的生产 schema 位置**。不能通过放宽 unknown-key、写 opaque secure store、第二次 attach 或平行 HostSession 绕开。

对外仍不提供 `FoundationDeepLinkInbox`，或者未来已注册的壳始终拒绝 `E_UNSUPPORTED`；不能返回部分 false 的 capabilities 假装兼容——冻结 client 严格要求全部五个 true 且所有方法存在。待全部原子 hooks/consumer 实际接线与验收后才允许能力为 true。

## 本次实际源码观察

| 源码/方法                                    | 当前真实能力                                                                                            | C05 所缺事实                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Android `MainApplication.onCreate`           | `beginHostBoot` 先于 RN 加载；所有 Package 显式注册                                                     | 无 Inbox discovery/初始化/Package                                                                                    |
| Android `MainActivity.onCreate`、Manifest    | exported singleTask，VIEW+BROWSABLE `foundation-debug://session`，Boot recovery/profile                 | 无 `onNewIntent`；无 save-state envelope/任务 episode；manifest 不是严格 URL validator；没有 native 前台 claim lease |
| iOS `AppDelegade.application(open:options:)` | internal-host 与 Boot guard 后转 `RCTLinkingManager`                                                    | 无 durable token；`savedLaunchOptions` 供 RN 启动/恢复，不能当新 delivery                                            |
| `FoundationBootLedger.withSessionGate`       | 当前 boot + recovery gate，Boot OS 锁覆盖 Session 工作                                                  | 不证明 URL 是新 callback，不证明某 owner 当前 foreground，不提供 inbox installation                                  |
| `FoundationSessionModule.attach`             | 每实例只能 attach 一次；v2 获取真实 realm；先路由 v3 typed 恢复                                         | v3 路由仍返回 business unavailable；无 inbox attach/restore journal；不能额外 attach 用于 peek                       |
| `FoundationSessionStore.read`                | legacy route/recover、创建/读取安装材料、只向 v2 owner返回                                              | 不是无副作用 existing-only epoch peek，不能从 OS URL 回调随意调用                                                    |
| `FoundationSessionDebugIdentity`             | Boot→Session gate；Module lock 在外；同一 Session 密文/floor 中写 Debug                                 | 无 token/activeClaim/attempt；不能用现有 v2 Promise 拼组合事务                                                       |
| `FoundationDebugIdentityRegistry`            | register/stage/repair/executionRealmId/handoffEscrow                                                    | executionRealmId 不是 token 级边界；同 session 同 realm 的旧 executing 可幂等，不适合不同新 token                    |
| `DebugHost`                                  | ready Session admission；managed cold URL 只显示 confirm-open；warm URL 调 open；单个 pendingForeground | 未消费新 inbox；启动期间 URL 可互相覆盖；Linking 事件不是原生 receipt                                                |
| `DebugSessionController`                     | 验签/安装/执行真实流水；`beforeInstall` 与 `beforeExecute` hooks                                        | 新 token 复用 active/同 flight 会跳过 hook，必须 fresh controller                                                    |
| routing inbox client/coordinator             | exact decode、单次 grant、TTL 本地回收、singleflight/batch drain、unknown handoff 阻塞                  | nativefake 测试只证共享语义；没有 native ledger/真实 OS delivery/实际 Host adapter                                   |

当前没有发现新的共享 wire 必改项。`registerIdentityDeliveryHandoff` 回复准确是 Current+Attempt+Scope+status/digest/expiresAt，不 echo link；`consumeIdentityDeliveryHandoff` 首次消费才返回私有 URL。不能照旧简写示例漏掉 fence/owner/claim echoes。

## 冻结 wire 对 native 的完整义务

完整 exact 字段以 [deep-link-inbox-types.ts](../../packages/foundation-routing/src/deep-link-inbox-types.ts) 与 [codec](../../packages/foundation-routing/src/deep-link-inbox-codec.ts) 为准。本文不复制一份不同的协议。

| 方法/事实                       | 原生提交与返回义务                                                                                                           | 依赖/禁止旁路                                                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| OS receive                      | 实际 callback 生成 random deliveryToken、单调 ingressSeq、receivedAt/expiresAt；envelope 与私有 ledger 耐久后才承认 received | 不接受 JS enqueue/token/时间；新 callback 同 URI 新 token；RN reload 不 mint                                                         |
| claimNext(Current)              | ready、无 cleanup、当前完整 fence/identity/owner、真实 foreground；选唯一 eligible 队首，耐久 claimId                        | 不能读 URL 后才补 identity 检查；claimed 跨 realm 仅首次 restore authority 允许                                                      |
| consume(Current+Reference)      | 首次同 claim durable claimed→dispatched，logicalAttemptId=token；返回 dispatch-granted/true                                  | 已提交/丢 reply/并发重放仅 already-dispatched/false，不补授权，不主动覆盖首消费者 outcome                                            |
| registerIdentityDeliverySession | exact activeClaim+attempt+scope 与原 Debug register 同笔 Session commit                                                      | beforeInstall、任何 manifest/stage 之前；给 delivery-bound session 加旁路守门                                                        |
| markIdentityDeliveryExecuting   | 原 Debug executing gate 与本 token executionBoundary 同一提交；唯一 execution-granted/true                                   | before local.bind/loadRemote；native E_RESTART_REQUIRED 必须先于本 token marker；重放 false；legacy executing 对 delivery-bound 拒绝 |
| registerIdentityDeliveryHandoff | dispatched、无 boundary/outcome；完整 handoff+原 attempt sidecar 同一权威 Session journal                                    | reply unknown 同 realm 不能 claim 下一 token；不能 unmount 后换实例绕过                                                              |
| consumeIdentityDeliveryHandoff  | 首次 restore 连续性批准、同 attempt、新 activeClaim/current/owner；首次返回 link                                             | 不做第二 initial consume；重放 already-consumed 无 URL；旧 claim 无 ACK 权；legacy consume 不能偷取 delivery-bound escrow            |
| clearIdentityDeliveryHandoff    | current activeClaim+digest；同一提交清 Debug 与 sidecar并固定 cancelled                                                      | 不擦 boundary/dispatch 历史；未知不能假 clear；不表示服务端副作用撤回                                                                |
| ack                             | exact activeClaim/outcome 一致；module-ready 额外有本 token boundary+实际 Host onReady                                       | 不同 outcome 拒绝；重放同结果可回新请求 Current 的事实 receipt；不靠安装/reload 成功冒充 Ready                                       |
| inspect                         | 只返回有权观察的 exact record，包含 immutable attempt 与 boundary                                                            | 查询不能创建/领取/补发 grant；pruned/unknown 不证明从未提交                                                                          |
| wake event                      | `protocolVersion`+公共单调 sequence，无 URL/token/账号                                                                       | 仅 hint；ready 后主动 drain；事件丢失不丢盘面                                                                                        |

每个请求按当次 exact current fence 校验，回复 echo 当次请求 Current。await 后同 identity/boot/realm/owner/signal 的 revision 单调前进不撤回已提交的首次 grant；下一步必须 fresh capture。身份/gen/realm 改变或 abort 使调用者停止，不把未知重试成新 grant。accountId 范围沿当前实际 native ASCII ID 合同，不自行扩邮箱/中文。

## 第一段建议 API 与文件边界

以下为待批准的 **native-private** API，不是新 React wire。不存在接受 JS 路径/authority 布尔值的构造器。

```kotlin
// 新文件；示意签名，private schema 需同本段测试一起冻结。
internal object FoundationDeepLinkInboxCodecV1 {
  fun decode(raw: ByteArray, scope: Scope): Snapshot
  fun encode(value: Snapshot, scope: Scope): ByteArray
  fun validate(value: Snapshot, scope: Scope): Sizes
}
internal class FoundationDeepLinkInboxStoreV1(context: Context) {
  fun inspectExisting(): Existing // 无 mkdir/keygen/recovery；有材料缺配对即 blocked
  fun recoverExisting(): Snapshot // 仅准确 authenticated prepared successor
  fun initializeFirstIngress(proof: NativeFirstIngressProof): Snapshot
  fun receive(evidence: NativeIngressEvidence): NativeDeliveryEnvelope
  fun restoreEnvelope(evidence: NativeRecreationEvidence): NativeDeliveryEnvelope
}
internal object FoundationDeepLinkIngressReducerV1 {
  fun decide(evidence: NativeActivityEvidence, existing: Existing): IngressDecision
}
```

建议新文件为 `FoundationDeepLinkInboxCodecV1.kt`、`FoundationDeepLinkInboxFilesV1.kt`、`FoundationDeepLinkInboxStoreV1.kt`、`FoundationDeepLinkIngressReducerV1.kt`，及独立 native harness/test。若要复用 journal policy，应先另列 `FoundationRecoverableCommit` 新 purpose/domain 的最小 factor 与旧域回归清单；也可新增 inbox purpose 专用 transaction 类，不能复制后暗改旧语义。不得在此段修改现 Session/Boot/Host/React package或打开能力。

`NativeIngressEvidence` 只由后续实际 Activity ingress adapter 在 Boot→Session→Inbox 锁链下创建：精确 native boot、callback kind、task/episode、原始 URL、epoch capture 与前台观测。第一段 harness 的该 evidence 是 synthetic，不能列为 actual OS delivery。Store 只接受密闭 native 类型，不把外部 Intent extras cast 为 evidence。

`NativeRecreationEvidence` 只恢复经过 MAC/AEAD 验证的 envelope、matching episode/seq/private record。restore 不递增 sequence，不重写为新 delivery，不返回任何执行权。无证据时 reducer 给 `AmbiguousRecreation`，不通过相同 URI/hash/时间窗猜测。

第一段没有 `claim/consume/markExecuting/handoff/ACK` 的可执行实现。这些方法的状态/codec可作为后续 exact schema 设计输入，但不能先返回成功。`receive` 若缺实际 Session epoch authority 必须明确 blocked，不写一份将来能任意认领的 fresh-unbound 记录；真正 fresh-unbound 只由 native existing-only 检查证明从未存在 Session/floors 的分支产生。

## 第一段 private schema / 存储提案

这是新增 inbox schema，非已批准 Session schema 扩展；实施前 Root 需批准 exact 字段与用途。建议 scope 固定 appId=`Context.applicationContext.packageName`，inboxInstallation 原生新 UUID；不把 JS Session installation 当独立 inbox root 身份，也不把两者默认为相等。

| 对象     | 第一段精确语义                                                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ledger   | formatVersion=1、purpose、appId、inboxInstallation、version、nextIngressSeq、timeFloor、records、episodes；无默认补字段                                                                                |
| Record   | token/seq、receivedAt/expiresAt、captureBootId、captureEpoch（fresh-unbound或exact native source/pending-ticket）、private link、envelope binding、state；后续投影单独版本化，不虚构 eligible identity |
| Episode  | native episodeId、taskId、captureBootId、对应 token/seq、envelope digest、expiresAt；taskId 不独立证明一次投递                                                                                         |
| Envelope | 只含不透明原生认证 handle；关联 installation/seq/token/episode/expiry，Intent/saved-state 不放 raw URL；外部复制最多引用原事件，不 mint                                                                |
| Prepared | exact tx/app/install/domain、before cipher hash、准确 candidate cipher/hash、before/after protected floor；durable readback 后才 advance                                                               |

目录固定 `Context` 可信 canonical noBackup base 的子目录 `foundation-deeplink-inbox-v1`，不写 `foundation-secure` 或 Session root。复用现 `FoundationCandidateTrustedOsBaseV1` 的可信 OS base capture/check原则：base 仅真实 Context，可精确 0700/0771（0771核实际 gid）；私有 child 0700、文件0600，稳定 dev/ino/uid/gid/fullmode，拒 symlink/hardlink/FIFO/未知 sibling。路径不是 JS 参数。避免 `/data/user/0` alias 与 lexical root 的旧缺陷；不是把任意 canonical 路径变可信。

AES-GCM 使用独立 AndroidKeyStore AES256/ENCRYPT|DECRYPT/GCM/NoPadding/native alias，random IV；AAD 区分 active/prepare/envelope、appId、inboxInstallation、format/purpose。MAC/envelope 使用独立 purpose key，不能拿候选 credential signing key、Boot key或 Session 安装密钥当通用接口。所有 key handle 留 native，不输出 tag/cipher/link/payload；KeyInfo/alias配置实际核验与 native expected scope 不符即 blocked。

app-fixed discovery 前缀必须包含 app 绑定且可在 root 丢失时发现已有 installation/初始化/BOUND材料。仅按磁盘 marker 找 key 不够。初始化建议先原生 INTENT，再准确 init candidate/prepare，读回后推进独立 floor+BOUND；BOUND 永不因为文件丢失重新创建。existing key/root/locator 有任一不配对或同 keyId 换 key即保留 blocked。

**初始化的待审边界**：不能直接复用 candidate key provider 的 P/R/FINAL purpose/schema。本段需要独立固定 bootstrap intent/binding 格式和 OS latch顺序；若暂不做可恢复首次 key window，可采用明确保守策略：key 已建但准确 durable init plan 不在则 blocked，不 reset/rekey，也不声称每个首次初始化 cut 可恢复。推荐 exact init plan 可恢复；尚未批准前不得实现自动初始化或宣称 missing directory=fresh。既有 Boot ledger不能代替该 app-fixed discovery。

## 恢复、预算与锁

第一段单域事务：validate/preflight→seal准确candidate→durable prepared/readback→advance protected floor→publish准确active→readback→GC prepared→sync parent。active/Floor 不同但无合法 prepared、第三份cipher、坏 AES、scope不符一律保留并blocked。只有有原生收到证据和成功耐久提交的调用才能回 received；reply lost 后 restore原envelope，不能 mint新token补回复。

现 `FoundationRecoverableCommit` 已能证明准确 before/after successor，但不能只通过构造 callback让任意新域获得authority。新域读写必须绑定自己的 floors/codec/default AndroidFiles、strict UTF8/duplicatekey/trailing/精确整数检查，不能先 JSONObject 舍入再验证。Android encoder斜线/转义计真实UTF8 bytes，不套 host boundary。

容量沿原 C05 上限：URL UTF8≤16KiB、非终态≤32、所有记录≤128、ledger明文≤512KiB、TTL≤15min；实际 debug expiry在已验证 Session以后再取 min。32条最大URL已接近512KiB，加metadata必可能提前byte拒绝，不能承诺count上限一定都可装下。episode、floor、prepare、temp各有限额，使用真实文件峰值 preflight；不直接沿用 Session16MiB当 inbox预算。需要 Root 在 exact private schema 后批准具体 journal/cipher/temp/总磁盘 cap。

满额预检在任何accepted ingress/Session transition之前；不淘汰活跃claim/dispatched、boundary、valid TTL tombstone/restore pins。过期可清私有URL并回收终态，expired envelope永不授权未知token重建。timeFloor与同一提交持久化；wallclock回退低于floor拒绝，elapsed只用于当前进程等待/前台lease，不当跨boot有效期。clock跃迁不延长旧token。

锁序保持 `Module→Boot→Session→Inbox`（仅需要的锁）。OS ingress已存在Session时必须在Session锁下捕获epoch，不能 Inbox→Session。Session完全不存在且已被native证明fresh时可 Boot→Inbox；坏/未知Session不按不存在处理。所有锁为真实 OS/file锁，线程内mutex不能替代；同进程reentrant锁要明确拒绝/同所有者受控内调，不通过再次公开 API 递归取锁。锁不跨网络、JS、UI、onReady等待。前台lease由 Activity真实 resume/pause更新，不能信JS AppState；onNewIntent不等于resumed。

## 后续 Session / Debug 权威层必须新增的接口

以下都必须由原 Session owner实施，不能由Inbox另建Session实例：

1. existing-only capture：读真正 native stable/pending与floors，不 load/init/recover/bump；区分 absent、corrupt、pending、ready，返回内部epoch凭证。pending restore必须含确切T/source/g+1，不用transition中的null账号。
2. unique attach hook：同次attach记boot/realm/firstRestoreTicket/cutoff；不第二attach、不inspect冒充peek。schema3仍Unavailable时不生成可用会话。
3. first-restore begin/append/commit：固定source+ticket，pending T期间OScallback在同锁/同authority journal追加 exact seq/digest；commit只允许同installation/app/env/account的连续性，匿名0→匿名合法；失败/switch/logout使旧候选退役。
4. authority schema与跨文件journal：新增 deep-link authority 的 exact schema位置/版本、独立floor，和现Debug registry/head同一准确Sessioncandidate提交；Inbox是可修投影。不能更新两份文件再声称atomic，不能改metadata时擅自bump公开revision。
5. Debug cleanup包含inbox退休与原生确认；仍归Debug域，不把五域擅改六域。generation/current与PendingCleanup previousIdentity+currentFence分开。
6. register+execution+handoff+consume+clear组合hooks；legacy v2 mark/consume/clear对delivery-bound拒绝，普通无delivery历史行为保留。不得放宽 frozen v2 escrow字段或拿已有executionRealmId当本token boundary。

v3 codec/schema尚无上述字段。需要单独版本化审批及迁移plan，保留现raw/candidate/floors，不能因字段缺失重写旧数据或自动升级。v3业务开启不是本 C05 子片的副产品。

## 实际 OS adapter 与 Host 接线顺序

Android下一段由 Root批准修改 `MainActivity`：实际 ACTION_VIEW+BROWSABLE回调严格解析；`onNewIntent`丢外部receipt并mint新token、setIntent；`onCreate`只凭native envelope+私有episode恢复；HISTORY/有旧anchor无认证handle都ambiguous。savedInstanceState只保存handle。独立Activity native evidence必须经过store提交后才发wake，不调用JS open。后台可收件但claim必须真实foreground；recovery/locked storage只保留可证明事实或拒绝，不能自动打开。

iOS由其owner后续实施唯一ingress coordinator：当前无Scene，实际open callback mint；didFinish launchOptions仅provisional，不因super返回/重启假造confirmed。未来Scenes需新入口合同。当前 iOS原生Session/Debug的schema差异不能机械套Android pending字段。

Host延续 [既有实施计划](c05-host-integration-plan.md)：coordinator consume先于prepare/fetch；fresh controller；beforeInstall组合register后才manifest/install；beforeExecute组合mark唯一grant后才local.bind/loadRemote；actualonReady后ACK。未知handoff同realm封锁跨remount，native gate同样封锁；手动confirm/scan不是OSreceipt，不能伪造token或在delivery-bound/unknown时走legacy旁路。当前Host不改。

Android官方条件见 [onNewIntent/setIntent](<https://developer.android.com/reference/android/app/Activity#onNewIntent(android.content.Intent)>)、[生命周期](https://developer.android.com/guide/components/activities/activity-lifecycle)、[singleTask](https://developer.android.com/guide/components/activities/tasks-and-back-stack)。iOS条件见 [初始化与open回调](<https://developer.apple.com/documentation/uikit/uiapplicationdelegate/application(_:willfinishlaunchingwithoptions:)>)、[custom scheme/Scenes](https://developer.apple.com/documentation/xcode/defining-a-custom-url-scheme-for-your-app)。任务episode与ambiguity处理是本项目防重放设计，不是声称OS提供全局delivery UUID。

## 第一段验收与后续不能省略的反例

| 第一段实际可验                                                                                                                | 必须标出的证据范围                                                   |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| strict codec：unknown/duplicate/trailing/invalidUTF8/surrogate/bool/fraction/MAX+1/路径与scope；Unicode正常URL、Cc/Cf控制拒绝 | actual新Kotlin源码/JVM+SDK；不叫真实callback                         |
| exact URL/rows/bytes边界、32/128/512KiB实际编码、TTL与time回退、counter overflow                                              | 不只按条数估算；超限zero durable write/保留旧数据                    |
| real AndroidFiles：canonical Context base、0700/0600、owner/gid、symlink/hardlink/FIFO/父目录替换/短写/fsync未知、fd关闭      | host FS模型与未来隔离AppUID实际运行分开；不能用模型补设备unsupported |
| WAL每cut异常+新JVM恢复准确candidate；reply loss不新token；坏journal/floor/active不采纳                                        | 异常不是SIGKILL/断电；真实Keystore/floor要另设备验                   |
| ingress reducer同URI两实际事件、新URI、recreation、外部extra、HISTORY、taskId复用/丢envelope                                  | reducer fake只证决策；后续真实Activity/进程死亡/后台确认另验         |
| independent directory不写secure/session/Debug namespace，初始化已存在或缺配对拒绝reset                                        | fixtures/empty检查模型与实际fresh安装分列；不许清历史跑正例          |

后续授权层还必须验：并发consume最多一个grant；consume/mark写后丢reply不二次open/exec；已boundary禁止handoff；同URI新token遇旧active freshcontroller/reload；源A→A firstrestore与T内回调可接纳、A→B/匿名切换拒绝；handoffconsume新owner/newclaim且oldACK拒；legacy绕行拒；refreshawait只增revision保留grant；容量满begin前拒、cut恢复不丢accepted；未知handoff remount不可开下一token；ACK超时/相反outcome/无boundarymodule-ready拒。

## 请求 Root 评审的最小决定

- [ ] 批准第一段四个新native-private文件+tests范围，不接Root入口/Session/Host，不开放capability。
- [ ] 选独立inbox WAL新purpose实现或对现journal做明确新domain factor；冻结 exact初始化intent/binding/alias与ledger/wal预算。本文推荐专用严格用途、准确init plan，不借Session/candidate-key用途。
- [ ] 后续Session authority schema单独派给原Session owner评审；第一段不擅改schema3/floors/ready。

本提案没有发现需要解冻现共享wire的确定阻断；主要缺口是原生权威盘面、真实生命周期/Session原子hook与Host消费尚未实现。C05全能力、完整混合导航/业务路由、鸿蒙端都继续待开发。
