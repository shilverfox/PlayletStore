# P1 Android checked outer/shared-owner 子切片

基线为上一已冻结StoreJournal源码1134，逐hash复制到新私有目录；Root或旧portable不改。此前StoreJournal文档中“Android outer尚缺”是该历史子片边界，本片补齐此项，其余全P1未完成项仍保留。

ProcessOwner原withOwner签名/竞争行为保留，内部共享同一acquire/release实现。SharedOwner私构造，仅实际原子占用map的acquired闭包发出；它只协调进程，不授scope/材料权。Bootstrap JournalOwner也私构造，实际acquire与真实bootstrap.lock held后才发；每次使用核live同thread、同native-derived Inbox key、真实outer checkpoint。Files只接受此typed JournalOwner，不接受Boolean或任意token。借用只省第二次ProcessOwner占用，Files仍独立获取/关闭真实inbox.lock并保留原文件/marker/权限/容量检查。外层不调用withInbox，避免重复锁。

旧Files.withExistingLease、Bootstrap.locked/lockedExisting/withInbox保持独立竞争规则；naive nesting仍拒绝且不新开FD。新journal-only outer允许0字节未提交scratch，与既有Journal Files路由一致；旧Bootstrap路由仍拒绝。新路由自实际held开始到完整关闭过程的异常保守JournalUncertain；Store转换Unknown。逻辑candidate错误在成功关闭后的既有明确分类保留。只有inner和outer关闭均成功后，Writer才交付State供Store构造Observation；晚关闭错误不能交付观察。

Store普通native路由必须实际outer。内部host测试构造新增typed Bootstrap Backend参数，旧Files/Boot/Journal普通独立API不增caller权限。真实JVM测试为NIO/FileChannel/JCA加明确元数据/密钥模型，无Android ART/Os/Keystore执行；公开android.jar仅编译类型。包括真实两JVM先outer后inner竞争，跨线程/错key/错installation/逃逸/重复借用，真实关闭outer FileChannel拒绝成功，以及物理关闭后合成Backend报错。后者不冒充Android Os.close实测。

本片仍未接实际Session protected floor/Commit parent、永久enrollment或全部已enrolled旧入口/网络调试屏障；mode2无Session parent继续拒绝，不声称全P1完成。不存在Anchor3/新physicalRevision格式改动。无SDK/设备/服务操作。

测试入口deep-link-inbox-store-journal.test.mjs：默认skip，android启用后实际39项和两个私构造负编译。旧Files test只更新typed依赖TU闭包/真实数量，原127断言与runner不改；另旧Bootstrap全部effect-cut回归保持原期望。每个实际外层执行有独立PG/deadline与源码/依赖前后pins。

## Root 整合验收（2026-10-21）

- [x] 九作者精确合入，5生产Kotlin、3既有测试、1文档。1135旧输入中的1127项字节不变；8项既有代码更新，无新增代码输入。
- [x] 独审实际重放39项并新增7项，包括旧lease跨重新获取、跨线程拒绝、两层关闭异常与先导错误后关闭异常；两实际JVM锁竞争已保留。
- [x] CI r45通过并归档1232项，见 [主控验收](../../artifacts/p1-batch15b-root-local-ci-r45-validation.json)。
- [ ] 以上为源代码/主机JVM切片，不代表ART/OSKeyStore、实际Session/floor与永久enrollment或全部旧入口屏障完成。原604整组超时保持未通过。
