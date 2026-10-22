# C05 S4：原生 Store 与 Session 投递账本实施

CI45 更新：Android checked outer/shared owner 已精确合入，作者39项及独审额外7项实际主机检查通过；真实Session/floor/永久enrollment和全部enrolled入口屏障仍在独立切片开发。见 [共享owner切片](c05-inbox-store-s4-p1-android-shared-owner-slice.md)。

CI43增量：mode0/1真实StoreJournal16作者与PBX七TU已合入，作者/独审各端24、旧Files116/127、主控无测试宏24对象链接及统一CI43通过。[范围与剩余项](c05-inbox-store-s4-p1-store-journal-slice.md)。完整Session/OS floor/全部enrolled入口及Android外层共享owner未完成，旧604超时未通过。

CI41增量（2026-10-21）：[Session floor/commit核心切片](c05-session-deep-link-floor-commit-slice.md)的六生产/六测试新增文件已合入。主控独立最终57项、作者Android78/iOS86及每端33次受控文件模型重开通过，iOS旧大写BEFORE transaction的实际红例修复后通过。统一CI1127输入、Node1302 pass/748 skip/0 fail、React/类型/lint通过。下面CI40描述的“floor/commit”纯核心部分已补齐；真实OS floor、Session owner、StoreJournal和所有已登记入口checked关闭仍在开发，不能按纯核心结果勾选完整P1。

当前状态（2026-10-21，CI r40）：P0 已加入显式 `CaptureTicketBoundIngress`、`AdoptDurableTicketBoundIngress`，共21种操作；旧19种操作与旧536条 golden 保持。P1 Slice I 的双端 active/prepared 严格格式、AEAD 与受限构造已合入九个生产文件。两端组合主机各58项通过，主控独立 P0 40次及 P1 62次通过；统一CI为1115输入、Node1302 pass/746 skip/0 fail，React、类型及lint通过。[CI40回执](../../artifacts/p1-batch15b-root-local-ci-r40-validation.json)。

这些结果仅覆盖纯模型、格式与加密切片：没有注册生产 provider，没有执行真实文件事务、Session/floor、OS来源或RN桥接。P1完整范围的其余floor/commit/journal及关闭屏障继续开发，P2—P4仍待。具体已交付范围见 [P1 Slice I](c05-inbox-store-s4-p1-implementation-scope.md)，依据为 [Root事务决策](c05-inbox-store-s4-contracts/ROOT-P1-DECISIONS-1.md) 与 [格式补充](c05-inbox-store-s4-contracts/ROOT-P1-SLICE-I-CLARIFICATIONS-1.md)。不新增 Anchor3 或独立 physicalRevision，旧anchor-v2及commit-v3物理计数规则继续适用。

CI39的两条生成项目测试因22MB开发向量触发16MiB限制而失败；修复仅排除 native-debug/test-tools 精确目录及后代，不放宽限制，也保留其它包的同名运行目录。原失败及旧版红、修后绿回归记录均保留。下方为CI38及更早的历史过程。

状态：2026-10-21，P0 修复版 R2 的十个新增文件已精确合入。独立 R4 的 Node359/Kotlin184/ObjC++175 共718次实际主机调用全部通过；CI r38 的1100项输入、Node1300 pass/744 skip/0 fail、React七组及类型/lint通过。完整 S4、原生 provider 与真实 Host 接线仍待完成。

本轮进展：源码修复版 R2 已冻结，主控核验1099项输入、五项修订及十文件新增范围；作者实际 Node536、Kotlin268、ObjC++268 回归通过。独立 R3 的355项用例实际运行710次，原四项实现反例全部通过，353项独立用例符合预期；两项 handoff 正向夹具缺少 cleanup 前置条件，该轮不授通过。R4 仅修正相关八条夹具的旧会话状态，保留历史 session/escrow/资源索引，并新增四项独立占用或缺证明的拒绝用例；359项输入冻结后实际718次全部通过，六个已知子进程组闭合，主控核验1312项材料与1313个归档成员。旧646/710次原始输出不改，没有放松生产策略。[独立主控接受](../../artifacts/p1-c05-s4-p0-r2-independent-root-acceptance-r1/validation.json)、[十文件合入回执](../../artifacts/p1-c05-s4-p0-integration-root-r2/integration.json)。

与此并行，当前 CI37 Main31 结构编译及 Inbox16 Journal 原生探针的准备合同已通过主控审阅，已派发两个独立的私有源码/主机验证任务。此授权不包含 SDK、签名或设备执行，也不能把历史 S2 R9 的结果计作当前 Main/Journal 运行通过。详见 [准备合同](/private/tmp/ios-main-ci37-next-prep-contract-jf207iep/CONTRACT.md) 和 [主控核验回执](../../artifacts/p1-c05-ios-main-ci37-contract-root-r1/validation.json)。

## 已固定的结构

Session 顶层独立 `deepLinkRegistry` schema1 保存 identity、claim、dispatch、handoff 和 execution-boundary 权威事实，由独立 deep-link floor 保护。既有 DebugRegistry v2 的 schema、floor、legacyEmpty 保持不变。InboxProjection2 保存原生 ingress 与 Session 账本的可恢复投影，不能单独授予执行权。

此前把 delivery decision/context 并入 DebugRegistry3 的 R1 方案已撤回，原稿和差异保留在归档中。当前依据为原冻结 wire/状态语义及以下逐字节合同：

- [P0 精确模型、操作及前驱规则](c05-inbox-store-s4-contracts/P0-EXACT-CONTRACT.md)
- [Root 操作交叉规则补充](c05-inbox-store-s4-contracts/ROOT-P0-CLARIFICATIONS-1.md)：明确 entry/episode、closed journal 终态 GC 和 Expire，不改变 R2 原字节或十文件范围。
- [Root 平台 episode 格式更正](c05-inbox-store-s4-contracts/ROOT-P0-CLARIFICATIONS-2.md)：Android 保持五字段及真实 taskId，iOS 保持四字段；更正补充 1 的跨平台表述，不补造或删除输入字段。
- [Root 关联与幂等补充](c05-inbox-store-s4-contracts/ROOT-P0-CLARIFICATIONS-3.md)：Host owner 通过 Debug session 映射业务 scope，不能强等两个 moduleId；已有 boundary 重复种子只作事实重读；明确 null DLR 与显式 legacyEmpty 的仅 Inbox GC。
- [DLR1 / InboxProjection2 数据合同](c05-inbox-store-s4-contracts/STORE-V2-DATA-CONTRACT.md)
- [分阶段文件白名单](c05-inbox-store-s4-contracts/dispatch-allowlist.json)
- [待执行验收矩阵](c05-inbox-store-s4-contracts/planned-tests.json)
- [后续阶段方案及实际方法缺口](c05-inbox-store-s4-contracts/S4-API-CONTRACT-PROPOSAL.md)

主控接受的是 P0 的纯数据合同和十个新增文件范围。文档中 P1 新加密格式、journal 版本及 P2—P4 接线仍是待实施方案，不因本次接受而成为已验证能力。

## 开发和验收 checklist

- [x] 核验 R2 的 113 项完整材料、115 个归档成员、77 项 CI36 源码及六份原合同；原代码和 wire 不变。
- [x] 固定独立 DLR/floor、完整首次 restore lineage、尚未 dispatch 的 claimed 冷迁移及一次 handoff 消费语义。
- [x] 明确 synthetic floor evidence：账本缺失不等于 floor 从未创建；present/unknown 与缺配对都拒绝。
- [x] 明确旧 V1 迁移保留记录及历史，不伪造认证 envelope 或 OS 来源；当前没有旧来源升级操作。
- [x] 闭合实现中发现的交叉规则：真实 taskId 随 Android episode 输入，iOS episode 保持四字段；TTL 到期、引用解除后，同候选裁剪 closed journal 的单条 adoptable 并回收终态记录，不依赖再次重启才能 GC。
- [x] P0：Kotlin、ObjC++ 严格 codec 与 typed planner；Node reference/golden 及双端原生 runner。十文件精确合入，原1091项输入不变。
- [x] P0：独立反例718次实际主机调用、旧 V1/Debug 有限回归及主控审查；统一 CI r38 通过。仅为纯数据模型验收，未接入生产 provider。
- [ ] P1：新 active/prepared 编码、existing-only Head/Journal 路径及真实文件切点验证；保留全部旧 V1 严格合同。
- [ ] P2：实际 native Current/Restore/Ingress gate、Store 操作、关闭检查及并发授权验证。
- [ ] P3：同 Session 的可恢复提交、独立 floor、Debug 配套策略、恢复投影与 legacy 旁路防护。
- [ ] P4：双端真实 OS ingress、前台准入、RN provider、Host/controller 与共享 drain 接线。
- [ ] 实际 SDK、初始化/冷恢复/故障、真实 OS 投递和 RN reload 验收后，才开放完整 capability。

P0 允许标准无密钥 SHA256 校验 envelope、DLR 和 floor 的数据摘要。它不实现密钥、AEAD、随机数、系统存储或授权；所有 synthetic facts 只是模型输入，生产 gate 必须重新读取实际状态并建立不可由 JSON 创建的私有 lease。

主控已核对独立准备包的 24 项材料、十份合同输入及 238 项两端用例；这是验收输入准备，候选实际执行仍为零。[准备接受回执](../../artifacts/p1-c05-s4-independent-prep-root-r1/validation.json)。开发中预审实际发现两处 schema 关系缺口：无 handoff 的派发回执接受无关 claim；消费前 handoff scope 接受与 registeredScope 不同或缺失。第一处 Node 正反控已复验修正，第二处及三端完整修复进行中，尚不能据此验收整个实现。原始反例与修复后观察分别保留于 [claim 反例](../../artifacts/p1-c05-s4-p0-preliminary-schema-review-root-r1/observations.json)、[claim 复验](../../artifacts/p1-c05-s4-p0-preliminary-schema-review-root-r1/node-fixed-observations.json)、[scope 反例](../../artifacts/p1-c05-s4-p0-preliminary-scope-review-root-r1/observations.json)。

[主控合同接受回执](../../artifacts/p1-c05-s4-contract-r2-root-r1/validation.json)。原始完整 R2 包保存在同目录，SHA256 `9897282838f9e0420e291d2c0896388337a2a20b21a713fe9e0a2dd4989565ef`。63 项验收场景目前是计划，不能计作测试通过。

首轮历史记录：十文件候选 R1 与323项输入均冻结；实际执行 Node323、Kotlin166、ObjC++157，共646次，原始字节直传、三目标同平台输出一致。首轮依据补充3确认两个行为缺口（四个用例），另16项属于夹具证明/epoch/资源引用或解码预期过强；因此 R1 未验收、不合入。旧 V1 JVM360/macOS258和原 Debug2 有限结构各6项通过，不能冲抵该轮缺口。该轮之后的 R2 修复及 R4 复验结果见本文顶部；原323和646首输出保持不变。[独立首轮交接](/private/tmp/c05-s4-p0-actual-peer-a48gg4ra/HANDOFF.md)。
