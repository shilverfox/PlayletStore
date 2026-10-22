# B15b iOS schema3 实例原生 attach caller 最小片

状态：下一片实施计划；本文件不修改正在独立复跑的 97 项源码/依赖。依赖已冻结 `FoundationSessionAttachV3.h` typed witness/ordinary recovery；不改 wire、不放宽 metadataOnly、不开放业务 attach/Host 或四域 ACK。

## 实际入口和业务边界

现 `FoundationSession.attach` 先校验 protocolVersion/bootId/environment，在 `FoundationBootLedger.withSessionGate(input.bootId)` 内由真实 `BootCurrent` 验证当前 Boot，再取 Session OS 锁。此顺序保留。新增 schema3 分支必须在旧 `FSLoad`、旧 `_realm` 重入/新建逻辑之前，且永不回落 v2 writer。

已接门禁可恢复旧 ordinary witness，但随后仍因 `Schema3BusinessUnavailable` 拒绝。本片在这段 native 路由之后执行一次受控 typed attach，最终仍通过原统一错误路径返回 `E_SESSION_UNAVAILABLE`。不把该持久化成功当成 realm business attached：`_realm/_boot/_environment` 保留给现有 v2 owner，schema3 分支不设置它们、不返回 `FSPublic`、不运行 execute/inspect，也不调用 markHostReady。

可信输入仍只有原 attach 的 boot/environment；Boot ID 由实际 BootCurrent 验证，realm 由本 FoundationSession 实例 native UUID 生成。无 JS 可控 realm、attemptId、before/after、hash、候选密文或恢复票据。

## 每实例 native attempt slot

新增私有 slot，与 v2 ownership 分离。在 `_instanceGate` 下读写（该门禁已包围实际 attach，methodQueue 串行仍保留）：

- 固定 scope：安装域/app、实际当前 Boot、environment、一次生成并不变的 native realm。
- attempt 阶段：reserved / planned / completed；失败不释放 scope/realm，不换 realm 重试。
- planned：准确 beforeFence、targetFence、transactionId、candidateHash；在任何 witness 文件写之前绑定。未耐久阶段可持有这一份 exact encrypted witness raw，≤2MiB；不额外落盘，不向 JS/日志导出，完成后释放 raw。
- completed：只保留准确 targetFence/tx/hash 和 scope。该阶段不能因 reply 丢失、bridge abort 或重复 attach 清空再建。

slot 用新 native 类型封装，不接受 JS dictionary。先创建 slot，再无写 builder；实际 source、fullcodec、FINAL possession、容量及普通 envelope 预检失败时仅保留 reserved，不写 witness/floor。builder 返回准确计划后先在 slot 固定计划，再进行任何 FS syscall。一个实例最多一个 slot，不做无界 attempt map。

最小 helper delta：

1. 新 `FSAV3NativeAttempt`（或等价私有 immutable typed slot）；build 绑定准确 body/raw/before/target/tx/hash，保存前验证原生值及 canonical snapshot。
2. `FSAV3Store.prepareNativeAttempt(attempt)`：由现无写 builder 构造或复用 slot 准确计划，在真实 FINAL action 中重新校验 source 和准确计划、持久化。不能调用当前会重新构造随机候选的便捷方法来重试已 planned slot；不得增加任意 JSON writer。
3. `FSAV3Store.verifyCompletedNativeAttempt(attempt)`：实际正式 P/R、FINAL/possession、stable current/asset/fullfloors，准确匹配 targetFence/tx/hash（初次完成）或保守同作用域只读状态。本片尚无业务 reducer，初次完成及重复调用均要求 target 仍准确，不泛化接受别人的 successor。
4. 最小 native readonly facts accessor 用于实际 Session caller 调度：只在真实 fullcodec + 正确 FINAL/current 权威下读取环境/fence/待恢复目标；不使用旧 FSLoad，不把可以解密当 stable 证明。

若 API 内部用引用填充 slot，必须在准备写之前完成 defensive copy；native proof 不允许回调获取 Boot/Session 或递归 provider 锁。保持 Boot→Session→provider；实例门禁位于其外。

## 重入、恢复、同 Boot 新 bridge

1. 每次先严格 input shape、真实当前 Boot 验证；已有 slot 还先拒绝不同 boot/environment。无 slot 时也先从认证 schema3 当前/准确 witness 读取环境核对，错误 environment 不推进旧事务。
2. enabled schema3 先沿已批准入口恢复准确旧入主/普通事务，不走默认 ordinary recover/自动 temp GC。旧 attempt 的 target boot 可以是前次 Boot，不能要求等本次 Boot 才准恢复。
3. 有 planned slot：
   - witness/唯一准确 temp 必须与 slot 原 bytes/tx/target scope 一致；确认后恢复同计划。
   - 若 raw 尚未耐久且 active 仍准确 before，则只可重试 slot 原 raw。
   - witness/inner 已 GC且 active 准确等 slot 原 candidate、实际 protected tx/fullfloors/allafter/stable 全匹配时，标 completed，零第二次 revision。
   - 第三值/异 slot witness/别人的已提交 target 一律 blocked；不把当前 boot/realm 字符串相同当完成证明。
4. completed slot 重复相同 scope：真实只读复核与缺 slot cleanup 的明确 sync 重试后，再返回 unavailable；不新建计划、不 bump。异常/abort reply 不清 slot，不当作回滚。
5. 无 slot 且稳定 current fence.bootId == 本次 Boot：拒绝冒领新 bridge，不能从磁盘 realm 填入本实例或重新 bump。可完成已有合法旧事务的明确恢复，但恢复之后仍拒绝该新实例创建同 Boot attach。
6. 无 slot 且 current boot 不同：旧事务先准确完成，再为本次新 Boot 生成固定 slot/realm，完成一次 typed attach（revision +1、generation不变、refresh=null、其余 facts全保留）。新 Boot 的第二调用只走该 slot 重放；若进程/bridge丢失 slot，同 Boot 新实例照上一条拒绝。
7. 真正冷启动时 Boot 层先产生新原生 Boot；若上次在 ordinary cut 被杀，先恢复上次 target，再为新 Boot至多一次 attach。可能观察两次 revision 是两个不同实际 Boot 的两笔已认证事务，不是同 attempt 重复。
8. disabled/v2-only 正常路径保持原行为。本片不引入 schema3 lifecycle ensure、清理 ACK、credentials 更新或 resource producer。

## 错误与中断回归（实际生产 caller）

- 一实例：首次成功持久化仍 unavailable；重复、concurrent queue、resolve/reject reply 被丢弃均只 +1 revision；fixed realm/tx/candidate bytes不变。
- fault 在 slot reserved、planned 未写、witness tempfile/rename、inner/floor/anchor、innerGC/witnessGC、GC后完成标志之前；同活实例重试不第二计划，进程强杀后新实例只能恢复准确旧计划。
- same Boot 新 bridge 无 slot：stable、pending、已完成且原reply未知各态；不冒领、不新bump、不设 v2 realm。不同 environment/Boot input在实际 native Gate前失败且不写 Session。
- 新真实 Boot：旧 witness 目标仍旧 boot；先恢复旧事务，再新 Boot最多一次，第二 attach零 bump；与当前 Boot不一致的输入不触发恢复。
- 无 slot 的非法 delta、foreign inner/witness、缺正式 P/R、破坏 asset/floor/tx、第三 cipher、部分 temp、容量/precision/溢出均保留且 unavailable。
- authenticated/refresh/pending oldowner/candidate pins/receipts/resources在 typed attach后准确保留；refresh被清且旧owner正向授权仍拒。本片不借 cleanup completion来篡改这些facts。
- 两个实际 Session 实例/进程同 Boot竞争：Session OS锁只允许首个创建，其余无slot拒绝；同活实例由 instanceGate串行。native provider action后置 proof仍执行。
- 完整 FoundationBoot.mm/FoundationSession.mm双架构SDK TU，旧 v2 attach及已批准 gate/typed witness/provider/formal相关回归；SecItem host模型、实际FS/SwiftCrypto与设备Keychain证据继续分开。

## 冻结范围建议

实施仅新增/修改本 owner 的 AttachV3 helper、Session.mm私有 ivar/attach schema3分支、门禁最小声明/实现与独立实际 caller测试；旧 ordinary/default算法、metadataOnly、fullcodec/wire、provider原授权schema不放宽。只有必要新增私有动作另列 source hash。默认关闭、schema3业务 unavailable/无Hostready是本片验收边界，不是完成全部平台的声明。
