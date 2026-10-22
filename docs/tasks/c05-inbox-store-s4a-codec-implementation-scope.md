# C05 S4 P0：双端 StoreCodecV2 与纯候选规划器

本片在 CI36 的 1089 项源码快照上只新增十个文件，实施 DLR1、InboxProjection2 与全部 19 种 typed operation。没有生产 caller、Session/floor provider、AEAD、OS 凭据、native bridge、能力注册或 PBX 接线。测试 Current/fence/floor/nativeAdmissionEvidence 全部是可伪造 synthetic 数据；candidate-plan 和 requiredCoupling 不能当投递、执行、接力 URL 或健康凭据。

合同为 P0-EXACT-CONTRACT.md `50ee08af5e7a742e317cccd5423e9fc5dbeda890bdd0786f2d8810dbe669cfd9`、DATA `04d16de918b9bf623fad53b640df2fbe6ec87959b1b5852aa02a339362e581e1`、allowlist `889dc713df5841b50e178aa80f99903379d1f7b0749a311a25a82f64ac37c69a`；应用 [补充1](c05-inbox-store-s4-contracts/ROOT-P0-CLARIFICATIONS-1.md) `c01f7eb427bf93b8be23152ab89b5d0eafc697a5888644b8c2e93ac44d2bff4c` 和 [补充2](c05-inbox-store-s4-contracts/ROOT-P0-CLARIFICATIONS-2.md) `faeabbbacd9b0b073bd169ac830296a1586f180ffd0bcf801b90dcab62be1436`。并应用 [补充3](c05-inbox-store-s4-contracts/ROOT-P0-CLARIFICATIONS-3.md) `4c7ac81b0158d963fdb29af3f8fb257707af4db4477546e97adfef521641eb7b`。历史合同字节不改。

## API 与纯数据边界

Android internal object `FoundationDeepLinkInboxStoreCodecV2.Scope(appId,inboxInstallation,platform)`；iOS namespace `FDISC2`，复用只读 `FDIC1::Scope(appId,installation,platform)`。提供 Registry/Projection 的 encode/decode/validate、validateModel、plan、validateRegistrySuccessor、validateProjectionSuccessor；iOS 对应函数首字母大写。parseCandidate/ParseCandidate 与 canonical helper 不替代 schema 校验。

plan(before,operation,syntheticFacts,scope) 返回 exact `{kind,changed,after,requiredCoupling,reason}`。before exact `{registry,inbox}`。未知操作/字段拒绝，denied 为 false/null/none 加固定安全码；幂等保留准确 before、coupling=none。实际 DLR 改变恰 version+1，Inbox 内容或投影引用改变也恰 version+1；时钟仅 max(effectiveNow,timeFloor)。所有容量在候选返回前检查。typed successor 重跑实际操作并比较准确结果，不能以 schema 合法的另一个版本顶替。

操作包括 MigrateLegacySlot、MigrateInboxProjectionV1、CaptureNative、RecordAttach、BeginFirstRestore、AppendTicketBoundIngress、CommitFirstRestore、RetireTransition、ClaimNext、ReclaimUndispatchedAfterFirstRestore、Consume、RegisterDelivery、MarkExecuting、RegisterHandoff、ConsumeHandoff、ClearHandoff、Ack、Expire、CollectTerminal。

已有 DLR 要求 synthetic present floor 的 version 与 SHA256 canonical DLR 准确配对；null 槽仅显式 never-created 才迁移。这里只用标准无密钥 SHA256，未验证或推进实际 OS floor。

原 V1 两端和旧 corpus 逐字节保留。Android V1/V2/新 entry episode 五字段并要求真实 taskId；iOS 始终四字段、额外 taskId 拒绝。非空迁移机械保留 tuple/episode/state，设置新格式、null envelope/projection 和规定版本；不能给旧 null envelope 编造准入摘要或 claim，也不提前 retire。P0 无 legacy bind op，未来真实 producer 另按原完整 S4 实施。

解析拒重复或转义后重复 key、未知字段、非法 UTF8、孤立 surrogate、非安全整数、超深/超大内容及非 canonical wire bytes。新 envelope 所有冗余字段重验；输入不改。旧 V1 校验只在临时结构副本验证原 tuple，新 schema 另外校验。

## 历史、coupling 与清理

sourceIdentity/sourceClaim 保留；准确 first restore 可推进 eligibleIdentity，activeClaim 仅由 claimed cold reclaim 或一次 handoff consume 改变。首 dispatchReceipt 绑定真正 dispatch 的 activeClaim；handoff 后保留旧 binding.claimId。未消费的 registered/eligible binding 要与非 null registeredScope 完全一致；消费后允许新 scope，保留旧 binding。owner module/session 与资源 scope module/session 分离，不能强等。

Register/Mark/Handoff 验证 strict 原 Debug v2 当前 prepared row、owner/scope/creatorRealm、容量和占用。ConsumeHandoff 核准确首 T、连续 epoch、journal/lineage/tuple 与原 escrow。首次只提出账本候选；重复或第二 reload 无新 attempt/dispatch/URL。原 Debug.consume 仍须后续生产 owner 在同一 Session candidate 实际执行。

Clear 必须有当前准确 owned Debug session。未消费时核实际 q.handoff 或准确 escrow 的原 link/digest/expiry/T；消费后须有原 Debug.consume 自动注册的旧 binding.scope session，且 handoff/escrow 已空。新 registeredScope 若不同也核 owned 映射。显式 clear 可 cancelled，但永久保留 executionBoundary/dispatch/binding；已 cancelled 重复是纯事实幂等。不能凭 debugContext 非空猜测已清理。

GC 仅 TTL 到期、Ingress terminal、DLR 若存在也 terminal、所有资源解除后允许；pending ingress 先 Expire。closed journal 只删 victim tuple，其余字段、firstRestoreTicket 和空 journal 保留；pending 引用拒绝。Expire 对已有 terminal DLR 只补 Ingress，不改 outcome/boundary。无 DLR 的 legacy GC 只改 Inbox。

## 主机命令

默认只执行独立 Node reference 与冻结 golden；native host 编译明确 skip，不查 JDK/clang、不创建依赖目录、不运行 SDK。

```sh
node --test packages/foundation-native-debug/{android,ios}-deep-link-inbox-store-codec.test.mjs
```

Kotlin 显式提供平铺公开 JAR 目录 FOUNDATION_INBOX_STORE_JARS，含 compiler-embeddable/stdlib/script-runtime 2.1.20、reflect 1.6.10、trove4j 1.0.20181211、coroutines 1.8.0、annotations 13.0、json 20180813。无下载或包管理器；JDK17 可用 FOUNDATION_NATIVE_TEST_JAVA 指定。

```sh
FOUNDATION_ANDROID_INBOX_STORE_CODEC_TESTS=1 FOUNDATION_INBOX_STORE_JARS=/absolute/public-jars node --test packages/foundation-native-debug/android-deep-link-inbox-store-codec.test.mjs
FOUNDATION_IOS_INBOX_STORE_CODEC_TESTS=1 node --test packages/foundation-native-debug/ios-deep-link-inbox-store-codec.test.mjs
```

FOUNDATION_INBOX_STORE_EVIDENCE=/absolute/new-absent-directory 保留实际 argv/exit/stdout/stderr/对象；已存在拒绝。未指定时只删除本次临时目录。FOUNDATION_INBOX_STORE_FIXTURE 可指定独立同 schema 夹具；runner 按显式 scope.platform 选端，不以宿主 OS 猜结构。夹具身份/URL 全合成，无真实秘密。

实际执行 Kotlin/JVM org.json 与 macOS Foundation ObjC++，另 production-only dylib 链接和符号检查。涵盖完整正向链、claimed cold reclaim、单次 handoff、scope/claim 历史、clear 后 boundary、TTL/GC/floor、primitive/UTF8/canonical、准确及错误 typed successor。结果逐候选 canonical 与独立 Node 比较。开发期间语法编译错误、旧 iOS 错五字段 fixture 拒绝和 wrapper 早期错误保留，未改写为成功。

尚无 SDK 编译、ART/iOS 运行、AEAD/floor/事务故障、OS 来源证明、实际 wrapper close、资源关闭或业务健康验收。P1–P4 全部待原计划推进；新文件无注册，不改变默认 caller/capability。后续不能把 syntheticFacts JSON 接 RN/通用 bridge 作为私有 lease，也不能以 host 绿冒称 provider/runtime 交付。

## P0 R2：独审后定向修订

R1 冻包及独立首轮失败永久保留。本修订只改变原十 NEW 之内的三端模型、golden 与本文（五个文件），不同步后继 CI37 的 ACL writer 七路径，仍以 CI36/1089 为只读基线。首次独审的其余失败涉及缺少前驱 nativeAdmissionEvidence、错误 Append Current、残留 Debug session 等夹具问题，不据此放松实现；owner 与业务 scope 分离，仍无强等规则。

MarkExecuting 已有准确 boundary 时仍校验合法 seed、Current/claim/scope 与实际 Debug session；不同合法 seed 只返回原事实模型，changed=false、coupling=none，永久 boundary 不变，无新执行权。非法 seed、错 owner、缺 row 等仍拒绝。

strict Debug context 保留 registry:null 的 legacyEmpty 分支并严格校验 resourceBindings。null DLR + 显式 never-created floor + 未 adopted legacy terminal/TTL/null envelope + 无 projection + 显式 legacyEmpty 证明可 GC：只删除该 victim 的 Inbox record/episode，保留其他项；Inbox version+1，DLR/floor 不生成。debugContext:null、unknown floor、仍绑定资源或活 session 都拒绝；需要真实 Debug row 的操作仍 COUPLING_REQUIRED。

本轮 Node 536、实际 Kotlin 268、实际 ObjC++ 268；原 514 golden 用例逐项输入/期望完全相同，新增 22（含两端精确与错误 successor）。自有四项实际反例按冻结 R1 源新编译后旧红、R2 新绿；先前自有 GC expected 错删所有 episode/record 的夹具错误与失败记录保留，已修为仅 victim，未改规划器迎合错误期望。无 SDK、设备或 provider 交付声明；最终仍待独立新输入验收。


## CI38 显式内部两操作扩展（21-op 纯模型）

本次从 CI38/1100 基线、digest `9f15181d006ba64c24816660ee08ea4e5f8c88ccccdbde9e598b0b56ada9d55a` 的原十路径作窄修改。合同 `21-OPERATIONS.json` SHA `79b9a47dc835f75b3a83e27476a3fd4c18f883e00d3c1870f20b938e211ea660`。原19操作正文/wire及原536 golden逐项输入/期望不改；旧718独立矩阵使用原精确输入与本次新编译 native classes/ObjC++ 重跑，未借用旧 binary。

新增 internal `CaptureTicketBoundIngress(before,entry,syntheticFacts,scope)` 和 `AdoptDurableTicketBoundIngress(before,restoreTicket,tuples,syntheticFacts,scope)` 的精确 typed 模型入口；Android/reference 首字母小写，iOS FDISC2。它们只构造对应exact operation并执行同一个纯 planner，不返回 Current/lease/权限，不查询OS/Keychain/时钟。ordinary bridge/wire操作仍为原合同，不增加exports/provider/capability。JSON synthetic facts永远不能升为native来源。

Capture必须有准确present floor、pending首T、lineage/current/source/boot/realm与准确q.before proof，调用原parts验证平台episode/envelope/seq/TTL。有效now仍为max(before.timeFloor,synthetic effectiveNow)，收到entry.receivedAt必须等于该now（沿原Append；Root已确认）。只追加确切entry/episode，Inbox nextSeq/version各+1和timeFloor推进；DLR全部、q.adoptable/adoptedThrough/version、projection逐字节不变，coupling=transition。原Append同时写capture+q的语义原封不动；新Capture是另外的操作，不能凭mode0零引用绕过未来实际pending-T capture gate。

Adopt只接受已耐久模型S0+I1里的1..128个严格递增、token唯一的exact {deliveryToken,ingressSeq,envelopeDigest}。每项必须匹配真实I1 tuple/envelope，seq>begin且<next，pending且未过期、restore-pending source完全匹配T，且无DLR记录。请求必须显式覆盖所有当前合格同T且尚未被q引用的entry；不自动补漏，不先构造I0，不越过缺项推进adoptedThrough。已有q项只能是exact同tuple/sourceState=pending；精确重复pending q不改变计数/timeFloor。q封闭后拒绝。只把确切新增tuple按seq并入q.adoptable，DLR version+1并重建Inbox投影；Ingress records/episodes/nextSeq全不变，Inbox version+1/timeFloor按原规则，仅changed时发生。coupling=transition仍只是调用方责任标记。

实际D1生产接线仍未实施：未来native capture lease要核真实pending T，mode0仅耐久Inbox；后续Session journal提交DLR+floor再修I2，CommitFirstRestore sealing前还要检查并协调所有同T已capture entry。本片不制造parent context、mode2授权、fd/事务闭合或OS来源，不实现P1 Slice I/II/III，不改Session/Head/Journal/Boot/PBX。

新增手算期望覆盖S0→I1→S0+I2、typed入口、I0拒绝、完整双entry批次、漏首/尾/幂等漏新项、精确重复与MAX计数无增量、proof/T/current/realm/account/epoch/floor错误、重复token/episode、顺序/未知字段/hash/seq错误、过期/容量等。新增期望生成函数不调用planner来制造expected；实际native仍逐case比对完整canonical结果和输入不变。
