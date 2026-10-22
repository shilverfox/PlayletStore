# P1 Slice I 关系校验勘误 1

日期：2026-10-21。适用于已冻结 R2 的纯 Slice I（9项生产新增及7项测试/文档），不修改 R2 原始包、旧 P0/V1 实现或完整 P1 范围。本文件修正 R2 对 mode1 timeFloor 必须相同的表述，作为具体实现与验收依据。

## mode1 机械迁移

真实 P0 的迁移在产生候选时将 timeFloor 设为 max(before.timeFloor, effectiveNow)。纯 prepared primitive 没有实际时钟权限，须校验 before.timeFloor <= after.timeFloor <= MAX_SAFE_UINT，不强制两者相同，也不接受 caller 的时钟权限布尔值。后续实际 owner 另行验证其等于 max(before.timeFloor, actualNativeNow)。这种结构性允许不产生 native Current、来源或提交授权。

除 timeFloor 的上述单调关系和精确 version+1 外，迁移严格保持共同 V1 字段、records、episodes、nextIngressSeq；after 改为 formatVersion=2 和 V2 purpose，projection=null，并为每条 record 增加 envelope=null。不得新增、删除、重排或改变原条目。before 只按 V1 打开，after 只按 V2 打开，不做失败后回退。

## mode0 与 mode2

两端均按严格 V2 解析后，移除 projection 和每条 record 的 envelope 并映射为 V1 format/purpose，使用真实 V1 ValidateSuccessor 校验基础结构关系。共同保留的 record，其 envelope 必须逐规范值相同，不能在此层重写来源。

mode0 的 projection 必须规范值完全相同，reference 的版本和摘要为零。mode2 的目标 projection 非空，版本和摘要准确匹配 reference；是否与同一笔真实 Session 父提交相符，由后续具体 owner 验证，纯 primitive 不提供该权限。

共同要求：完整 frame SHA、版本准确加一、同 scope、整数与长度边界、认证错误分类、引用末尾41字节和跨版本拒绝保持 R2 原定义。无需向 pure API 增加 effectiveNow、syntheticFacts、JS 回调或权限工厂。
