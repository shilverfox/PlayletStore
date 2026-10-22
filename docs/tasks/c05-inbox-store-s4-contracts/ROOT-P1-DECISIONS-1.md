# Root P1 技术决定 1

日期：2026-10-21。依据 CI38 当前源码与 P1 首稿，决定如下。首稿及既有验收回执保持原样；本文件批准协议方向，精确字段、格式和实施文件须由修订合同 R2 固定后再派工，不代表实现或设备验收完成。

## D1：采用先耐久捕获、再显式补引用

选择首稿选项 A。实际 Inbox I1 已耐久的 entry 不删除、不伪造 I0，也不重新盲跑原 Append。新增窄内部 `CaptureTicketBoundIngress` 和 `AdoptDurableTicketBoundIngress`：前者只持久化真实 pending callback，后者在实际 I1 上核准确 tuple/T/source/lineage，先提交 Session 权威引用，再把投影提交为 I2。Inbox 的两次版本递增对应两次实际提交。

精确请求字段、批次完整性、序列洞、幂等、TTL、sealed journal 拒绝及时间推进由 R2 固定。原19种操作、旧 wire 和旧回归语义保留。新操作不是 bridge，不接受 JS 生成的来源证明。未引用 entry 不可 claim；缺真实 P2 门禁证明时保留并 blocked，不能补造来源、吞掉 entry 或重开 sealed T。

不采用孤立 mode2 prepared 的额外父子准备协议，不新增 linkedPrepared 字段，不把 URL、完整 Inbox 帧或密钥写入 SessionW。普通 projection-only 恢复仍由已认证 SessionW 决定；子 journal 一旦正式耐久，只用原封帧。

## D2：保留 Anchor2，复用已有受保护物理计数

首稿“旧 FMC 无法支持同 public revision 的 metadata-only 保存”的依据不成立。当前 `FoundationSession.mm` 的 FSSave 已在每次保存时把受保护 commit head 的 version 加一；`FoundationRecoverableMetadataCommit.h` 的 FMCDecode 显式允许 Session 第二 file-anchor 的 version 不变或加一，digest 仍与准确候选密文配对。public fence 无需为元数据保存递增。

因此不引入 Anchor3 或额外 physicalRevision 字段。保留实际 `FSAnchor` / `FSValidateAnchor` 函数使用的 formatVersion=2（Anchor2）精确 payload、HMAC、public revision 绑定及旧 FMC1 字节；源码中不存在 FSAnchor2 函数。新 S4 journal 使用显式新 parser/router 和固定 vector：

1. `session-protected`：复用实际已有物理提交计数；候选密文改变时准确加一，digest 绑定候选。
2. `deep-link`：仅按 DLR 的实际版本及摘要推进；未变则完整保留。
3. `session-file-anchor`：保持原 public fence revision 语义和同值或加一规则，digest 绑定准确候选；不能把它误当物理计数。

仍须实现独立永久 enrollment、DL head、强原 Session protected pair 的首次迁移、固定 app 范围发现，以及所有新信号的恢复屏障。缺配对、普通文件回滚或旧 journal 重现不能退回 legacy 初始化。新三项 vector 不得静默交给旧两项 FMC1 parser，也不得扩大旧 parser 的字段或规则。全部前缀与 cap 必须按修订后的真实编码重新核算。

## D3：检查全部已登记入口的外层关闭

选择窄 checked S4 sibling gates，并把所有已 enrollment 的旧 load/save、Debug/Network 和内部提交入口纳入统一恢复屏障。保留旧 Boot 数据、密钥和 wire。

现有 FSLocked 与 BootLocked 忽略 unlock/close 的返回；外层 try/catch 不能把被忽略的错误变成关闭证明。新路径必须在实际 inner/outer wrapper 全部关闭成功后返回观察；副作用后关闭失败返回 Unknown，不提前授业务成功。修订合同必须逐入口列出接入点及负向编译/真实关闭故障验证。

P1 的格式、存储观察和恢复均不等于真实 Current/Restore/Ingress 授权；P2—P4 及完整三端验收仍按原总清单推进。
