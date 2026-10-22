# C05：Session deep-link floor/commit 核心切片

2026-10-21：十二个新增文件已精确合入，六个生产文件及六个测试/参考文件。原CI40的1115项输入不变；CI41为1127项输入，Node1302 pass/748 skip/0 fail，React七组96/31/8/25/8/4/67、类型及lint通过。跳过项不作为原生通过。[统一CI41](../../artifacts/p1-batch15b-root-local-ci-r41-validation.json)、[合入回执](../../artifacts/p1-c05-floor-commit-integration-root-r1/integration.json)。

生产文件为双端 `FoundationSessionDeepLinkFloorV1` 与 `FoundationSessionDeepLinkCommitV1`：Android各一个Kotlin文件，iOS各一对.h/.mm。实现严格的新WAL编码、AEAD认证、独立永久登记的payload及命名空间、固定floor向量与projection plan关联，以及已认证WAL的结构性恢复判定。候选与恢复决定为防御性快照，不能创建普通Session owner、系统来源或执行权限。

Android保留四项向量；iOS使用 `session-protected / deep-link / session-file-anchor` 三项。物理提交计数递增，公开file-anchor revision可保持同值并绑定新候选digest。不新增Anchor3或physicalRevision，也不扩展旧FMC/FRC parser。

已实际验证：Android主机78项、iOS修复后86项，每端33次受控文件模型重开及两项私有构造拒绝。主控独立最终57项（Android26/iOS31）通过，覆盖登记、前缀恢复、乱序floor、提前发布、错误transaction、候选摘要和类型拒绝。文件模型不等于生产checked IO或真实OS floor roundtrip。

独审发现iOS旧FMC使用NSUUID产生大写transaction ID，而新BEFORE规则过严。主控旧二进制实际红例已保留；R2仅将BEFORE读取改为与旧FSCommitFloor相同的NSUUID合法性判断，不改原串。AFTER继续精确匹配新journal transaction，新wire的小写规则不变。原53项首轮中的Android夹具适配问题也保留：其seal分支不调用assess，后续用真实sealed帧经open分支验证，无生产变更。

- [x] 严格结构、AEAD与immutable候选/决定。
- [x] 平台固定向量、登记关联和结构性恢复判定。
- [x] 作者实际原生、受控文件模型、主控57项及CI41。
- [ ] 真实OS floor发现/读写、登记材料与实际Session owner。
- [ ] StoreJournal三文件、existing-only Head/Journal接线及真实持久切点。
- [ ] 所有已登记load/save、Debug/Network入口的统一恢复及inner/outer checked关闭。
- [ ] P2真实来源与授权、P3/P4、OS/RN接线、三端SDK/运行和发布验收。

完整P1尚未完成；既有Inbox16 Journal探针验收与这些新文件的生产运行结论分别记录。
