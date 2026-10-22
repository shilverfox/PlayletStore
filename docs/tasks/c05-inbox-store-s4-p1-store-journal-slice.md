# P1 StoreJournal mode0/1 真实文件 IO 子切片

基于CI41固定1127输入；后续Root鸿蒙增量不向私有基线同步。新生产3、窄改生产7；现有测试仅2处TU依赖列表变更，旧断言/runner/fixtures不变。新增2个runner+1个opt-in测试入口及本文档。

双端接入existing-only Head/Files与StoreJournalV2：认证V1机械迁移(mode1)、严格同投影V2 successor(mode0)，实际prepare→protected head→active→旧head回收→prepare回收。正式V2 WAL按认证前后帧和实际head重开恢复；mode2缺实际Session parent明确拒绝。旧Head/Journal遇四slot中的V2或未来非legacy信号返回RecoveryRequired，不走旧初始化/旧parser。

迁移严格编码、AEAD认证及容量预检先于scratch GC。新增typed preflightJournalAfterUnpreparedDiscard精确核原scratch inode/bytes、当前占用和可用空间；不预支未来释放空间。清理后旧preflightJournal再验，同一次封帧发布。Android新增removeExactScratch绑定原观测，防止旧按字节API在首次读取时重绑定替换inode；旧API/原限额/字节合同保持。Android Store路径保留原ByteObservation.node，跨密钥/namespace检查复验。

证据范围：macOS真实POSIX/CryptoKit，SecItem四函数+直接SecRandom共五hardguard且计数零；JVM真实NIO/FileChannel/JCA配合明确的Android元数据/密钥模型。android.jar只用于编译类型，无Android Os/ART/Keystore。iOS实际Files内层和Bootstrap外层关闭检查后才构造观察；物理close错误Unknown且无观察。Android本片只有真实单Files/ProcessOwner lease；BootstrapFiles与Files重复占用同一ProcessOwner且有锁嵌套耦合，未实现外Bootstrap/Session屏障。

全P1仍需typed共享owner、Session protected floor/Commit和Store WAL parent接线、永久enrollment及全部已enrolled旧入口/Native网络调试恢复与checked关闭屏障。P2 Current/Restore/Ingress授权、P3 delivery-aware Debug策略不在本片。值对象不授Current/Parent/OS来源权；不引入Anchor3/独立physicalRevision，保留D2既有protected物理计数与固定vector。

最终实际每端24项：重开、rename/shortwrite切点、认证/关系拒绝、MAX、524288B旧ledger机械迁移膨胀、scratch容量与inode拒绝。iOS真实FD关闭故障；Android是NIO物理关闭后的合成backend报错。cold仅指新owner重开实际文件，不声称新V2跨进程kill已验。旧604总驱动180秒超时，原始失败保留、不算通过；旧Files host矩阵及原default closure/private negative单独收口。

测试入口deep-link-inbox-store-journal.test.mjs默认skip。显式FOUNDATION_STORE_JOURNAL_HOST_TESTS=ios或android启用。Android另传FOUNDATION_STORE_JOURNAL_DEPS及FOUNDATION_STORE_JOURNAL_ANDROID_TYPES（实际SHA依赖manifest）；FOUNDATION_STORE_JOURNAL_WORK须为新证据目录。iOS最终standalone runner实际24全过；Android启用的Node测试入口也实际24全过；默认入口实际全skip。具体命令/失败/限定见冻结包。

正式Main需PBX注册新V2生产TU/头文件，作者不改PBX，Root独立接线。无宏默认库实际链接20个ObjC++生产TU+1个Swift对象；host runner另1对象，共22。仅证明macOS默认闭合，不是iOS SDK/设备验收。Root需选择性合入16作者路径，保留独立鸿蒙增量。

主控整合（2026-10-21）：16作者与PBX七新TU已合入，原CI42中1119项不变。主控默认24对象链接与独审各端24项实际主机检查接受，CI43的1135输入/Node1338pass、750skip、0fail及React/type/lint通过。[整合回执](../../artifacts/p1-c05-storejournal-integration-root-r1/integration.json)、[统一CI43](../../artifacts/p1-batch15b-root-local-ci-r43-validation.json)。完整Main38 SDK、V2跨进程kill、Session/OS floor/外层共享owner与全P1仍未完成。


## 既有604项回归补充（2026-10-21）

Root修正测试工作目录的macOS路径别名后，当前源码完整604项旧Journal主机回归已通过，包含真实FD关闭和4次自有进程SIGKILL恢复。原180秒超时不修改；此结果不关闭S4 V2跨进程或真实Keychain。见 [独立验收](c05-ios-legacy-journal-host-root-validation.md)。
