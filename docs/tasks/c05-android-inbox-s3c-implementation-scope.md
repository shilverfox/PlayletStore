# Android Inbox S3c：单 lease Journal 提交与恢复

状态：private candidate，待 Root 独立验收及合入。设计批准位于 Root 的 `artifacts/p1-c05-s3c-root-design-approval-r1/approval.json`；8 作者为 Files、HeadWriter 两个生产修改、新 Journal 生产 TU、新 runner/wrapper/reference/golden 四文件及本文。不包含 Store、OS ingress、Session/Host、iOS/鸿蒙对等。

## 交付能力

- [x] native-private Journal 的 `commitSuccessor(JSONObject)`、无参 `recoverExisting()`；输入 ledger 仅为待验证数据，没有 caller head tuple/tx/raw cipher/key/lease/durable Boolean 授权入口，也不授原生来源或业务能力。
- [x] 所有 before/scope/head 来自实际 app-fixed KeyStore 和真实 active，canonical freeze/strict successor 后内部生成 tx、只封装一次 candidate 和 FDIP；恢复永远使用 formal FDIP 中准确原 frame，不重新 seal/换 nonce。
- [x] 同一个真实 WriterContext/Files lease 完成 prepare temp→formal/fsync→protected after head→exact candidate temp→active/fsync→exact predecessor GC→最后清 WAL/parent sync；不重新取 lease、不打开第二 lock inode FD。
- [x] 结果只在 Files 最后 checkpoint、真实锁释放和物理 FD close 均成功后构造。外层仍保留私有 Journal uncertainty；操作中已完成但 close/checkpoint 失败不能返回成功或确定未提交。
- [x] 仅 Journal 专用 Files factory 对两个固定 `.part` 允许观察 0..原 cap，允许精确移除0字节 temp。旧 factory/普通 loader、正式 active/prepare 大小及全部权限/nlink/identity/no-follow/root/lock规则保持严格。prepare-only 仍 READ_ONLY，不升级、不补文件。
- [x] 初始两阶段精确容量预检涵盖 prepare+candidate 的总 incoming 与64KiB余量；每一步仍再次查实际库存/可用空间，不把预检视为空间 reservation。
- [x] ordinary loader 只读，WAL/temp/pair 时拒绝，绝不自动恢复。提交遇 pending 时返回 RecoveryRequired，不暗中恢复后重复写调用者候选。
- [ ] Android ART、真实 OS KeyStore/KeyInfo、完整应用普通文件回滚与长 alias 验收：本片未运行设备。
- [ ] S4 Store、真实 OS 收件与 native 来源、Session/Host 授权、跨端对等及线上运维仍待开发。

## 恢复边界

| 实际 protected head / active / WAL | 动作 |
| --- | --- |
| 单 current、active准确、无WAL/temp | stable；零 key/file mutation |
| 单 current、active准确、无formal WAL、仅prepare-temp（可0/partial/完整） | 精确删除未正式准备temp、parent sync、重验证，discardedUnprepared；不信任/采用其内容 |
| 单before、active=before、exact formal W、无temp | 明确恢复准确准备意图：推进head、发布exact candidate、GC、清W |
| before+after或单after、active=before/after、exact W、无prepare-temp | 先验证完整W/head/active；允许精确清理0/partial active-temp后准确roll forward，不重建前驱或第3 head |
| 单after、active=after、无WAL/temp | stable；无法归因某次先前调用成功 |
| before-only + active-temp；两个prepare名并存；pair缺WAL；错scope/head/active/W；正式active缺失/损坏；未知leaf/超cap/权限或identity变化 | 关闭失败、保留材料，不猜赢家、不降head、不重新seal或初始化 |

正常 crash 在原子 prepare rename 后留下的是 formal 或 temp 之一。正式 active 依靠已耐久 before 和原子 rename，正常 crash 不会造成 prepare-only；遇这种外部损坏盘面不升级只读 lease。普通 app 文件恢复为旧 active 而 protected after head 仍在时，只有准确 W 能恢复；无W或W不匹配均拒绝。没有硬件 counter 或 KeyStore 与普通文件整体同回滚保护承诺；不合作 same-UID ABA 仍不具系统调用 CAS 保证。

## 返回语义

`JournalObservation` 为 private 构造，status 为 committed/stable/discardedUnprepared，提供防修改的 ledger/canonicalBytes 及 version/frameHash；仅表示操作期间验证的快照，离锁不是永久 current、不是业务凭据、不是永久 UUID 去重或 exactly-once。

- `E_INVALID_REQUEST` / `E_INBOX_CAPACITY`：初始确定 stable 且未 mutation-attempt 时，可以明确拒绝本次新请求；不得把任意错误 code 泛化为“旧事务未提交”。
- `E_INBOX_RECOVERY_REQUIRED`：本次 commit 发现 pending，未尝试新事务；已有 pending 可能越过 protected commit 点，调用者需先 recover 并按真实当前版本重新构造后续业务变更。
- `E_INBOX_JOURNAL_UNKNOWN`：恢复已观察正式 W，或已经尝试 mutation，此后任一失败都报告未知；commit 读到 pending W 的正常完整关闭仍返回 RecoveryRequired，但若最外层 checkpoint/物理 close 失败，必须利用保留的 observed-W/pair 状态报告 Unknown。均保留材料、不自动重试。
- `E_INBOX_HEAD_BLOCKED` 等入口拒绝：provider/lease 入口在正式 W 尚未来得及被实际读到之前可能失败；磁盘事实上存在 W 不保证任何入口错误必定 Unknown。若 provider 已成功实际观察 READY_PAIR，该受保护 pending 事实从 lease 入口直到最外层关闭均保留，入口/关闭失败报告 Unknown；完整关闭后的正常 pending 拒绝仍为 RecoveryRequired。Blocked 同样绝不证明旧事务未提交。错误均固定 opaque，不暴露 cause/path/URL/key/ledger/frame。

## 精确容量与验证范围

canonical≤524288，active≤524326，prepared≤1049114，root≤4194304。真实最大 prepare-temp peak1573476、candidate-temp peak2097802；两阶段初始 free 必须≥1049114+524326+65536=1638976，少1在首次文件/key创建之前拒绝。global aliases4096，stable8/peak9；后续别的业务用尽额外1项会准确拒绝，不删除其他key。恢复时空间再次不足可能已提交，仍按 Unknown 处理。

新增 host harness 运行实际完整21生产TU、JCA AES/GCM/HMAC、POSIX/NIO create/write/fsync/rename/unlink、真实多JVM FileChannel；KeyStore及 Android fd metadata 为明确模型。独立reference不import实现，576种head/active/WAL/temp盘面与黄金文件固定。4个实际子进程 SIGKILL 在 prepare/active temp 各 O_EXCL后0字节和首轮17字节写后退出，使用可审计的公开 synthetic key 模型，不把它们写为真实 OS KeyStore 或物理断电实验。事件切点也区分实际文件效果与模型 key create/delete。最大值使用真实合法双账本，没有padding伪最大值。

实际最终唯一case数、切点、child kill、SDK36/full-host编译、旧S1/S2a/S2b/Files/S3a/S3b和fresh source-only重放的成绩以最终validation和原始日志为准；默认开关关闭时的skip不计通过。所有作者失败及准备环境错误保留。可控ByteArray在finally尽力清零，但JSONObject/String/JCA内部内存不保证完全擦除。
