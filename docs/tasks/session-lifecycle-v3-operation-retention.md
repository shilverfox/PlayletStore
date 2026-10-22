# B15b 补充：有界 operation 回执与一次性 grant

状态：**最小兼容取舍已获 Root 接受；文档补充，未实现。** 本文不修改已冻结 [core types](../contracts/session-lifecycle-v3-wire.ts)，不使 A/I 当前 policy 获得 operation cache，也不声称完整 v3 能力已完成。producer/Storage 后续 wire 必须采用本补充；不能按 core 中过宽的永久 UUID 去重措辞实施。

## 1. 已接受的取舍

任意 JS UUID 无法在有界元数据下永久区分“没见过”“已提交但回执裁剪”“曾用于另一种操作”。保留全部 UUID 或伪造无限去重都不成立。本批选择：

| 情况                                                          | 允许保证                                                | 禁止推断                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| operationId 的准确 request commitment/结果仍在 retained cache | 同kind、同context、同请求幂等；异kind/异请求拒复用      | 不能把该窗口保证写成安装终生保证                                                     |
| 任意 UUID 缺失/已裁剪/无法证明                                | 对外为 unknown；不能授权副作用                          | 不能证明“未提交”，不能证明“此UUID已裁剪”，不能凭空返回 committed 或 E_HISTORY_PRUNED |
| 原生 pending/candidate/confirmation 尚在                      | 依准确 ticket、完整身份和当前fence重建/幂等核验事实     | 不靠UUID缺失清空 pending，不换票绕过已存在事实                                       |
| generation/coverage 已证明旧mapping退出保护范围               | 普通旧owner clear可 E_HISTORY_PRUNED、零I/O             | 该码不证明任意 operation UUID 曾存在、某账号曾生效                                   |
| 必须一次性授权的执行                                          | native-issued ordinal +准确kind/context +受保护退休界限 | 不用永久随机UUID集合，也不把幂等事实回执变成第二次执行权                             |

查询为 unknown 时，shared 不得换新 UUID 重复有外部副作用的操作。取消/abort/unmount 不能证明 native 没提交。保留原有 pending/journal，使用 fresh full fence、准确 current 结果和原生事实 reconcile；事实不足就保持 blocked/unknown。

## 2. Storage：CAS 是状态约束，不能虚构 UUID 历史

Storage write 的 expectedRevision、identity、epoch、lease、module 与最终 JSON bytes 由同一 native transaction 核验。每次成功 revision 严格+1、epoch 不复用、原生 protected head 不回滚，因此带旧 expectedRevision 的原样重放不能再次提交。

但这不等于原生永久记住 operationId。cache 已缺失时，不得凭这个 UUID 返回 E_HISTORY_PRUNED/committed/not-recorded。先重新捕获 fence并读取 lease 的实际 current revision/data；若与预期 exact 结果一致，可由业务状态规则明确认定目标状态已达到，但不能由相同data推断UUID曾执行或下游副作用exactly-once。状态不符或解释不唯一时保留unknown，不能自动换UUID再次执行。

CAS 冲突也不是“之前那次一定成功”的证明；其他合法写者可能推进同一scope。把 expectedRevision 改成最新值再次写是新决策，不能伪装为旧请求安全重试。任意 side-effecting storage migration/backup publication仍需原生 journal恢复准确计划，不靠JS猜结果。

本批 A/I lifecycle pure policy 不实现 operationcache；相应测试只能证明准确上下文准入/清理权威，不能标记 UUID inspect/重放 API 完成。后续真实 bridge 的 capability 在其回执/未知结果合同全部实现前保持不完整。

## 3. producer 一次性执行 grant 的方向

需要新的原生发号权威：每个固定安装域内单调、不复用 ordinal；retained grant精确绑定kind、当前 identity/boot/realm、scope/owner、coverage、artifact及逻辑attempt。保护状态必须能区分：未发号、准确未消费、已消费、已裁剪/退休；protected prunedThrough只前进，真实未完成/unknown引用不能被跨越。

- 发号/登记本身可返回原 grant事实，但只有 native 第一次耐久 consume 才能授权一次动作；重放返回 no-grant/unknown，不执行。
- loader 消费点必须是**实际原生读/装载/执行入口**，不能只在JS await前检查或签发裸fileURL。使用 opaque grant locator也必须由真实native resolver消费，不能回退generic Files。
- 一次性 root execute grant和同一次运行所需的多个chunk读取必须明确区分；不能每个chunk重复消耗root grant，也不能借chunk permit二次执行root。具体ordinal/context/active-pin schema由producer子合同冻结。
- closed generation、wrong realm、wrong owner、pruned ordinal、current身份变更或abort均不能获得新grant；同URI新OS token是新logicalattempt，不继承旧attempt的已消费执行权。
- 如果原生consume成功而reply丢失，视为可能已跨执行边界，不能凭cache缺失重新授予；需要实际execution journal/outcome恢复，否则unknown。

这不是 UI/render exactly-once 或网络服务器回滚承诺。原生 loader 与后续 Host onReady/健康事务仍须分别验证。

## 4. 冻结 core 中后续必须版本化修订的具体句子

core快照保持不变；本补充限制其相关措辞，后续新版本应明确改动：

1. `LifecycleOperationQueryV3` 注释“operationId namespace shared with v2 and rejects cross-kind reuse”：仅retained记录存在时成立，不能解释为永久。
2. `LifecycleOperationReplyV3.status='not-recorded'`：若为兼容仍保留该字面值，只能解码成**unknown观测**，不证明从未提交；新修订建议统一显式unknown，不能给自动重试grant。
3. `StorageWriteQueryReplyV3` 注释“missing/pruned=E_HISTORY_PRUNED”：对任意UUID不成立，后续修订改unknown；不能由缺cache推导pruned事实。
4. [core说明](session-lifecycle-v3-wire.md) Storage一节“GC后旧操作明确E_HISTORY_PRUNED”与“相同operationId幂等/异内容拒绝”：前者仅适用于有可证明mapping水位的资源请求，后者仅retained窗口；任意write UUID需要按本补充fresh fence/CAS/current结果reconcile。
5. generation-only history与旧handoff clear的 E_HISTORY_PRUNED 规则保留，因为其依据是受保护coverage和mapping退役事实，不是UUID墓碑集合。

不能只把测试 fake 的无限 Map改名为nativeledger就宣称长期有界；必须测试GC之后的同UUID、异kind、未知reply、current已被别的writer推进，以及后续正常操作不会永久queue-full。

## 5. 待实现测试

- [ ] retained窗口内同请求幂等、异kind/异target拒绝；bytes/count裁剪只回收不再pin的历史。
- [ ] > 128/256个UUID被裁剪后查询为unknown，不触发新副作用、不泄露凭据或私有路径。
- [ ] Storage丢ACK→其他writer推进→旧UUID查询不假认成功/未提交；旧CAS不能覆盖新data。
- [ ] native ordinal消费、reply丢失、prunedThrough、current/realm变更及重复loader回调均不二次grant。
- [ ] > 配额长循环中元数据/receipt/ordinal缓存/临时文件有界，真实未完事实始终保留。
