# P0 实施交叉规则补充 1

状态：2026-10-21，Root 明确接受的 P0 操作释义。原 R2 合同保持原字节；本补充绑定 P0 SHA256 `50ee08af5e7a742e317cccd5423e9fc5dbeda890bdd0786f2d8810dbe669cfd9`、DATA `04d16de918b9bf623fad53b640df2fbe6ec87959b1b5852aa02a339362e581e1` 和十文件 allowlist `889dc713df5841b50e178aa80f99903379d1f7b0749a311a25a82f64ac37c69a`。不增加生产入口或文件范围，不授予 native authority。

## 1. 新 ingress 输入须包含 episode

`CaptureNative` 和 `AppendTicketBoundIngress` 的 operationData.entry exact keys 为 `{record,episode}`。record 是 Projection2 的十字段记录，含 envelope；episode 沿 V1 exact 五字段 `{episodeId,taskId,deliveryToken,ingressSeq,expiresAt}`。record/envelope/episode 的所有冗余字段须准确匹配；taskId 仍为 0..Int.MAX_VALUE 的安全整数，不填缺省值，不从别的字段推测。Capture 只能追加新 tuple，不能借此更新旧 envelope。

## 2. GC 前驱与已关闭 restore journal

`CollectTerminal(deliveryToken)` 必须同时满足：有效时间已到原 expiresAt；Ingress state 已为 expired/retired/rejected；对应 DLR record 若存在也已 terminal；registeredScope、handoffBinding 的旧资源关联及其他真实模型引用已解除。不能为腾容量提前删除历史，不能以 projection 替代实际 DLR/floor 校验。

pending/unresolved restoreJournal 若仍引用该 token，拒绝 `COUPLING_REQUIRED`。对于 closed committed/retired journal，同一候选可以仅移除该 victim 的 adoptable tuple，并同时删除对应 DLR record、Ingress record、episode 和 projection record；其它 tuple 顺序和字节不变。journal 的 boot/realm/T/source/target/sealed/eligible/status、lineage 及 firstRestoreTicket 全部保持。adoptable 变空时也不清 journal，不制造第二次 first restore。

这是已过 TTL、已解除关联的终态回收，不是一般 journal 编辑接口。不能先单边删 record 再异步清引用，也不能强制等待下一次 Boot/RecordAttach 才让正常 GC 可用。实际 DLR 变化只增加一次 version；同次 Inbox 变化只增加一次 version，timeFloor 不降，投影绑定更新后的准确 DLR 版本和摘要。

## 3. Expire 与未收纳 legacy 的回收

Ingress 仍 pending 时，先经过 `Expire` 或既有合法 retire/reject 操作，再 `CollectTerminal`；GC 不隐式跳过终态关系。Expire 遇 DLR 已 terminal，只终结尚 pending 的 Ingress 并更新需要的投影，不重写原 outcome、dispatch、boundary 或 handoff 历史。未 terminal 的 dispatched 过期按原规则固定 outcome-unknown，不虚构成功。

未被收纳的 legacy entry 可以没有 DLR record。其 TTL 已到、Ingress 已 terminal 且没有 journal、projection 或资源引用时，可以删除该 Ingress 和 episode；DLR 不变，不伪造 envelopeDigest、claim 或 OS 来源。仍须通过模型的明确 floor 配对校验，不能用缺 DLR 推断无历史 floor。

## 4. 纯摘要运算

允许使用标准无密钥 SHA256（MessageDigest、CC_SHA256、createHash）核对 envelope、DLR 和 synthetic floor 绑定。这里没有 key、AEAD、nonce、签名或系统授权。不得自行实现替代密码算法，也不得将模型 SHA 相等当作 native 来源证明。

## 5. 必须补的区分性模型用例

- record/episode/taskId 缺失、冗余字段错配及合法非零 taskId。
- closed journal 中两个 tuple，只回收一个；另一个及全部 T/lineage 证据保持。
- 回收最后一个 tuple 后仍保留空 closed journal，同 realm 不能再 begin first restore。
- pending journal 引用、资源未解除、TTL 未到或 Ingress 仍 pending 时拒绝 GC。
- DLR 已 acknowledged/boundary 非空，Expire 不改原 outcome/boundary；合法终态 GC 后才清整条历史。
- 无 DLR record 的未收纳 legacy：过期终态且无引用可回收；有引用/未过期拒绝，不能被自动 claim。

以上仍是纯模型验收。真实 floor、可恢复 Session 提交、文件切点和 OS 运行分别留在 P1—P4 的实际验收中。
