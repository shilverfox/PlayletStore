# 三端基座待开发总清单

> 当前状态入口（2026-11-02）：[整改看板](foundation-v2/remediation-status.md)与[本轮测试报告](foundation-v2/testing-report.md)。下列“最新”进度段落属于 2026-10-21 及更早的历史截点，不作为当前待办或当前通过凭据；原需求编号和验收条件继续作为范围依据。

最新整合验收（2026-10-21，CI r46）：

- [x] [既有Journal完整604项主机回归](tasks/c05-ios-legacy-journal-host-root-validation.md)通过（279.28秒）：576恢复矩阵、4真实FD关闭、4自有子进程SIGKILL恢复、最大账本与容量差1边界；48源输入前后精确一致。修正测试目录realpath，未改生产代码；原180秒超时及Root修复前失败保留。
- [x] [统一 CI r46](../artifacts/p1-batch15b-root-local-ci-r46-validation.json)：1135输入，1134项旧输入不变、仅1测试wrapper更新；Node1353 pass/750 skip/0 fail，React七组96/31/8/25/8/4/67及类型/lint通过，1371项源码与证据归档。skip不计原生通过，releaseReady=false。
- [x] CI45的Android共享外层owner及鸿蒙当前原生SDK结构产物验收保留；本次旧604通过不扩大为真实Keychain或S4 V2跨进程通过。
- [ ] Android实际Session/floor/永久登记与具体Parent投影已在私有host跑通25项，当前补首effect前真实Inbox容量/namespace预检，未合入；后续非空DLR/P0操作仍待。iOS对应Owner/三floor实际host编译通过，故障矩阵及Parent闭环开发中。
- [ ] [鸿蒙B2d](tasks/harmony-h19-b2d-native-health.md)正在实现实际native图片完成/编译业务predicate/全局Boot健康出口与同步最终提交；formal/fixture/config保持关闭。
- [ ] 完整P1/P2—P4、V2跨进程kill、Main38 SDK、鸿蒙Boot/shared/ACK/outbox、发布CI/签名及真机矩阵、完整36C/8H仍未完成。

下方CI45及更早段落为历史截点。

最新整合验收（2026-10-21，CI r45）：

- [x] [Android 共享外层 owner](tasks/c05-inbox-store-s4-p1-android-shared-owner-slice.md)九文件精确合入：真实外层锁内铸造的 typed lease 可由 StoreJournal 借用，保持线程、生命周期和两层关闭检查；避免重复进程 owner 获取或重复 Inbox 加锁。作者实际39项、两私构造负编译、双JVM竞争及旧Files127/Bootstrap277通过；独审重放39项并新增7项通过。
- [x] [统一 CI r45](../artifacts/p1-batch15b-root-local-ci-r45-validation.json)：1135输入，1127项旧CI44输入不变，8项代码输入精确更新；Node1353 pass/750 skip/0 fail，React七组96/31/8/25/8/4/67及类型/lint通过；1232项源码与证据归档。skip不计原生通过，releaseReady=false。
- [x] 已有鸿蒙独立API23镜像和协议授权保留；鸿蒙B2b/B2c当前原生源码已准备到全新官方SDK构建目录，compile/target API24与镜像API23分别记录，6图/7bundle为既有产物复用。
- [x] [鸿蒙当前原生SDK结构验收](tasks/harmony-h19-b2bc-current-sdk-root-validation.md)通过：单次总200.24秒/退出0/观测进程闭合，双ABI、58成员/20ELF/1ABC，每ABI1471依赖与24加载节对应，Root重开3159个物理证明输入。原始依赖变化和缓存44新增已分别核验；正式门禁仍关闭，未计端上/Boot/业务健康/outbox/可发布通过。
- [ ] 完整Session/floor/永久enrollment/全部enrolled入口屏障正在下一私有切片开发；旧604整组超时、V2跨进程kill、Main38 SDK、发布CI/签名、真机矩阵及完整36C/8H仍未完成。

下方CI44及更早段落为历史截点。

最新整合验收（2026-10-21，CI r44）：

- [x] [鸿蒙 B2c 绘制前校验](tasks/harmony-h19-b2c-native-precommit.md)八文件精确合入：真实Plan→具体Realm私有通道→C++不可变身份，双根draw先产生一次nonce，原生重验后在MAIN核准树/owner/Plan/期限再单次消费。作者Node186、C++ core56/handler29及ASan/UBSan通过；主控实际handler34项（新增5项反例）通过。
- [x] [统一 CI r44](../artifacts/p1-batch15b-root-local-ci-r44-validation.json)：1135输入，Node1353 pass/750 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过；1128项旧CI43输入不变，1227项源码与证据已归档。skip不计原生通过，releaseReady=false。
- [x] CI43的双端StoreJournal mode0/1和iOS七TU工程接线保留；作者及独审各端24、旧Files116/127、主控无测试宏24对象组合链接通过。
- [ ] Android checked outer/shared owner候选已冻：作者39实际用例、两私构造负编译及旧Files/Bootstrap回归通过，独审正在最终验收，尚未合入。
- [ ] 鸿蒙正在准备新目录官方SDK编译：现有compile/target为API24，已有镜像为API23；不把主机测试计为SDK/端上通过，正式门禁保持关闭。Boot/业务健康/outbox仍待。
- [ ] 旧604整组180秒超时未通过；完整Session/floor/永久enrollment/全部入口屏障、V2跨进程kill、Main38 SDK、发布CI/签名、真机矩阵及完整36C/8H未完成。

下方CI43及更早段落为历史截点。

最新整合验收（2026-10-21，CI r43）：

- [x] [双端 StoreJournal mode0/mode1](tasks/c05-inbox-store-s4-p1-store-journal-slice.md)16作者及iOS工程接线精确合入：真实V1→V2迁移、同投影更新、prepared/head/active中断后的重开恢复。作者与独审各端24项主机检查通过；旧Files iOS116/Android127项通过。临时文件容量预检先于GC，Android以原inode删除，真实晚替换反例已验证。
- [x] iOS新增七个编译单元及七个头文件，Sources31→38；主控实际无测试宏24对象组合链接通过，包含真实Session加密类及floor/commit。此项是macOS主机组合验证，完整Main38 SDK及端上验收仍待。
- [x] [统一 CI r43](../artifacts/p1-batch15b-root-local-ci-r43-validation.json)：1135输入，Node1338 pass/750 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过；1119项旧CI42输入不变，1399项源码与证据已归档。skip不计原生通过，releaseReady=false。
- [x] 已有鸿蒙API23独立镜像核验可用；鸿蒙B2b执行计划已合入。此前Inbox16的iOS B1五阶段原生证据已独验归档，原R4 UNKNOWN保留；不把旧探针升级为当前V2切片的SDK/设备证明。
- [ ] 旧604整组回归180秒超时未通过；完整P1的Session/floor接线、Android外层共享owner、全部enrolled入口关闭屏障与新V2跨进程kill仍待。下一片Android外层owner已在新私有目录实施。
- [ ] 鸿蒙Plan→C++绘制前校验候选正在源码/主机验收，正式门禁仍关闭；Boot/业务健康/outbox、发布CI/签名、真机矩阵及完整36C/8H未完成。

下方CI42及更早段落为历史截点。

最新整合验收（2026-10-21，CI r42）：

- [x] [鸿蒙 B2b 原生执行计划](tasks/harmony-h19-b2b-native-plan.md)五文件精确合入：真实 Runtime 捕获具体 Realm 对象、已验证内容、模块顺序、策略版本和首次执行期限，在执行与资源返回前复验。作者98项主机回归、3个旧→新反例及主控13项独立组合检查通过。正式开关保持关闭，本项没有新增SDK/设备通过结论。
- [x] [统一 CI r42](../artifacts/p1-batch15b-root-local-ci-r42-validation.json)：1129输入，Node1338 pass/748 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过；1125项旧输入不变，1184项源码与证据已归档。skip不计原生通过，releaseReady=false。
- [x] iOS Journal 单次SDK、产物及五阶段原生报告已由主控与独审接受并[归档](../artifacts/p1-c05-ios-mainjournal-b1-final-freeze-root-r1/validation.json)。版本2→2→3→3→3，缺锁拒绝且不补造。原R4控制器UNKNOWN保留，29命令组闭合；后续最低保护40实例。
- [x] 鸿蒙SDK协议授权及独立官方API23镜像已落实，已有镜像核验可用，无须重复下载。
- [ ] 双端真实StoreJournal迁移/恢复候选正在修正GC前容量预检及同inode校验，尚未合入；旧604整组主机检查180秒超时保留，不计通过。完整Session owner/OS floor/入口关闭屏障、P2—P4仍待。
- [ ] 鸿蒙C++正式Plan绑定、Boot/业务健康/outbox、发布CI/签名及真机矩阵继续推进。完整36C/8H未完成。

下方CI41及更早段落为历史截点。

最新整合验收（2026-10-21，CI r41）：

- [x] [floor/commit 核心切片](tasks/c05-session-deep-link-floor-commit-slice.md)新增六生产/六测试文件已合入，旧1115输入不变。作者Android78/iOS86、每端33次受控文件模型重开及主控独立57项通过；iOS旧大写BEFORE UUID实际红→绿，AFTER精确匹配不变。
- [x] [统一 CI r41](../artifacts/p1-batch15b-root-local-ci-r41-validation.json)：1127输入，Node1302 pass/748 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过。skip不计原生通过，releaseReady=false。
- [x] [当前 Journal 探针](tasks/c05-ios-current-main-journal-validation.md)单次SDK、38对象/2薄链接/2切片、249代码页及完整签名资源由主控和独审接受。Main R5结构已接受，原辅助进程残留导致的整批FAIL保留。
- [x] 当前Journal五阶段已真实执行，主控同批只读复核五份原生PASS，版本2→2→3→3→3、缺锁拒绝且不补造；29命令组闭合，旧39定义/状态保护通过。原R4因APFS父目录nlink合法变化被旧合同拒绝，批次UNKNOWN保留；独立同批复核通过，主控重放独审读取器与27边界检查通过，另2默认拒绝通过；[源码与证据归档](../artifacts/p1-c05-ios-mainjournal-b1-final-freeze-root-r1/validation.json)共1019项，后续最低保护40实例。此项不覆盖pending-WAL/S4/RN/发布。
- [ ] 剩余P1真实StoreJournal/OS floor/Session owner/已登记入口关闭屏障继续开发；P2—P4、鸿蒙正式链路、发布CI/签名及真机矩阵未完成。完整36C/8H未完成。

下方CI40及更早段落为历史截点。

最新整合验收（2026-10-21，CI r40）：

- [x] [S4 纯模型与格式切片](tasks/c05-inbox-store-s4-implementation.md)：显式 capture/adopt 两操作补齐到21种，十个既有文件精确更新；P1 Slice I 新增九个 active/prepared 编码与加密生产文件、六个测试/参考文件及一份范围文档。未接入生产 provider。
- [x] 双端组合原生主机检查各58项通过；主控另行构造 P0 40次、P1 62次实际原生检查全部通过。Kotlin prepared 旧格式容量错误映射已按真实反例修正，原失败保留。
- [x] [统一 CI r40](../artifacts/p1-batch15b-root-local-ci-r40-validation.json)通过：1115项输入，Node1302 pass/746 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过。生成器精准排除 native-debug 的开发夹具目录，16MiB限制保留；CI39原失败单独归档。skip不计原生通过，releaseReady=false。
- [x] [iOS Main R5](tasks/c05-ios-current-main-journal-validation.md)实际 xcodebuild 返回0，31个源码单元双架构共62 objects、链接和资源经独审与主控复核通过；控制器因结束时三个辅助进程残留仍判整批FAIL。两次稍后只读查询未发现三个已知PID，不升级原失败，不计完整RN或运行通过。
- [x] Journal B0 R2 控制器58项实际主机检查通过；B1精确49源码、16原生单元加3探针单元的单次SDK成功（编译5.758秒），已观察进程全部退出。主控实际双架构249代码页、ad-hoc签名和资源核验通过；完整产物独审及五阶段运行继续推进。
- [ ] P1剩余 floor/commit/journal 与完整 P2—P4、生产 Store/Session/OS/RN 接线继续开发；鸿蒙正式 Plan/Boot/业务健康/outbox、实际发布CI/签名及真机矩阵仍待。完整36C/8H未完成。

下方 CI r38 及更早段落为历史截点，不覆盖上述当前状态。

最新整合验收（2026-10-21，CI r38）：

- [x] [S4 P0](tasks/c05-inbox-store-s4-implementation.md)严格 codec、typed planner 与 runner 十文件已精确合入；独立 Node359/Kotlin184/ObjC++175 共718次实际主机调用通过，原 CI37 的1091项输入不变。
- [x] [统一 CI r38](../artifacts/p1-batch15b-root-local-ci-r38-validation.json)：1100项输入，Node1300 pass/744 skip/0 fail，React七组及类型/lint通过；skip不是原生通过，releaseReady=false。
- [x] [当前 iOS Main/Journal](tasks/c05-ios-current-main-journal-validation.md)的 Main A0 完整准备及18项主机检查通过；单次 SDK 中止失败已独审归档，完整 Main 构建仍待通过。
- [ ] Main/Journal 控制器出生身份修订及 B0 两项独审问题修复推进中；S4 P1 R2 合同144项已核验，9个纯格式/加密文件与两个内部 capture/adopt 操作分派并行开发，尚未合入。
- [ ] S4 P1—P4、真实 OS/RN 链路、鸿蒙正式 Plan/Boot/业务健康/outbox、发布 CI/签名、真机矩阵及完整36C/8H仍待完成。

下方 CI r37 及更早段落均保留为历史截点。

最新整合验收（2026-10-21，CI r37）：

- [x] [iOS R9](tasks/c05-ios-s2-r9-explicit-acl-validation.md)新 SDK 完整产物及实际初始化、同安装冷恢复、完整材料缺锁拒绝三阶段均经主控/独审接受；72 子命令、37 旧实例及七失败现场保护、安装六文件与17个独审负控通过。R9 成功现场保留，后续最低保护38实例；旧 UNKNOWN 不升级。
- [x] [显式默认 ACL writer](tasks/c05-ios-keychain-explicit-default-acl.md)七文件已精确合入，五既有/两新增，其他1,084项原输入不变。[统一 CI r37](../artifacts/p1-batch15b-root-local-ci-r37-validation.json)通过：1,091 输入，Node1299 pass/742 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过，releaseReady=false。skip不计原生通过，R9也不替代当前完整Main/Journal验收。
- [ ] [S4 P0](tasks/c05-inbox-store-s4-implementation.md)十文件候选已冻结，未合入；323独立输入准备已接受，Node323/Android166/iOS157共646次实际主机调用完成，首轮差异正在按合同前驱和夹具归因，尚无实现通过结论。新P1精确实施合同在私有准备中。
- [ ] 完整Main/S3abc/Journal端上链路、S4 P1—P4、鸿蒙正式Plan/Boot/业务健康/outbox、实际发布CI/签名、真机矩阵和完整36C/8H仍待完成。

以下保留此前截点，历史“最新”“准备中”“尚未合入”不覆盖上方 CI r37 当前状态：

- [x] [R9 显式 ACL 验证准备](tasks/c05-ios-s2-r9-explicit-acl-validation.md)已冻结 source40/controller9 与 23 条主机命令；主控逐项核对 217 材料及新 SDK 准备 65 输入通过，独审进行中，尚未执行新 SDK/设备。S4 主控预审发现 dispatch claim 和接力消费前 scope 两处关联缺口，修复及独立用例验收进行中；238 项独立用例输入已验收，不计实现测试通过。

- [x] [S4 修正版 P0 合同](tasks/c05-inbox-store-s4-implementation.md)已接受：独立 Session deepLinkRegistry/floor、完整 first-restore/reclaim、Debug v2 不变；113 项材料及 83 项选定输入逐项核验，双端 codec/planner 已进入私有开发，未合入或计测试通过。
- [x] [iOS 显式默认 ACL 候选](tasks/c05-ios-keychain-explicit-default-acl.md)源码/主机已接受并归档：读取和删除不变，旧111、bootstrap39+168切点、head590、Journal604及writer9通过，主控另加两项反例通过；Root CI36/1089仍不变。候选尚未合入，R9源码/主机准备中，真实 roundtrip 尚待。

- [x] [iOS R8 兼容初始化](tasks/c05-ios-s2-r8-compatibility-validation.md)源码/主机、新 SDK 和完整产物独审通过，主控迁移纯重放通过；单次 SDK 约 5 秒，435 代码页。全新实例实际初始化仍 UNKNOWN，20 条子命令及六轮旧 36 实例保护完成；同步整数零已确认，返回 ACL 与新默认 ACL 不等，根因尚未证明；未执行 cold/fault，不计端上通过。

- [x] [iOS S3c Journal](tasks/c05-ios-inbox-s3c-root-validation.md)13 作者及 PBX 1 文件已精确合入；独立复核重新通过 604 项原生主机用例、4 次真实 SIGKILL、默认 15 ObjC++/1 Swift 和 6 项负编译。其他 CI r33 输入不变。
- [x] 最新统一 CI r36 实际通过：1,089 输入，Node 1,299 pass / 740 skip / 0 fail，React 七组及类型/lint 通过，releaseReady=false。含 S3a/S3b/S3c 的 Main SDK 已按 CI34/1,085 输入单次编译成功，源码不变；原控制器因三个辅助进程残留判整批失败，晚只读确认已观察进程均自然退出，原失败不升级。[双架构产物](tasks/c05-ios-main-s3abc-sdk-validation.md)主控与独审的结构及资源核验均通过，原批次仍为失败。
- [x] [iOS R7 属性诊断](tasks/c05-ios-s2-diagnostic-r7-root-validation.md)完整 SDK/产物及新实例实际 UNKNOWN 已独验归档：21 条命令、旧 35 实例保护；后置一次属性查询返回一行，三项 false、六项 true，真实初始化和 cold/fault 未通过。实际 number 数值及 ACL 等价性未知，未证明生产根因。
- [ ] 本次私有构建的新 podspec 受路径别名影响，禁止复用；正常工程路径未复现。后续私有构建避开别名目录并检查路径。[Keychain 属性兼容](tasks/c05-ios-keychain-attribute-compatibility.md)原 50 项及新增 61 项主机覆盖独验通过，四文件已精确合入；新实例验收继续。
- [x] [鸿蒙 B2a 增量 SDK/HAP](tasks/harmony-h19-b2a-incremental-sdk-root-validation.md)单次编译约 166 秒成功，1,075 项源码不变；主控双 ABI、58 项 HAP、ABC、6 图/7 bundle 和构建输入身份核验通过。独立产物复核通过，B2a 8 作者已精确合入；复用旧 Metro，不计全新构建。
- [ ] 三端 Store/Ingress/Session、真实 Keychain/Journal 设备链路、鸿蒙正式 Plan/Boot/业务健康、发布 CI/签名、真机矩阵和完整 36C/8H 未完成。

最新原生验收（2026-10-20，本段覆盖下方较早待办）：

- [x] [鸿蒙 R6 真实运行](tasks/harmony-h19-b1-r6-runtime-root-validation.md)：新双 ABI SDK/HAP、D1双根绘制、D4排空后实际回收、D2到期拒绝、D3对象替换拒绝、D5正式入口拒绝已独验并归档。仅私有观测探针；D3未证明显式SDK注销、installed HAP读回被拒绝。
- [x] [安卓 owned-lock R2](tasks/c05-android-owned-lock-r2-root-validation.md)：实际11项原生断言及晚只读服务/旧24包保护证据已独验归档；原驱动UNKNOWN与20秒门禁未通过保留，旧N11/FD01/FD02不升级。
- [x] [iOS 独立 S2 探针 SDK](tasks/c05-ios-s2-probe-sdk-root-validation.md)：单次双架构编译/链接、28 objects/3 Mach-O及真实签名状态独验归档。不是Keychain运行验收。
- [x] iOS runtime控制器R2经Root与独审反例复验通过；实际新建26.5实例并单次安装/启动，21条命令/六轮旧30实例保护通过。真实Security预检返回-34018，UNKNOWN停止，未执行初始化、cold或fault；签名与权限条件继续解决，真实S2未通过。
- [x] iOS S3a已按上方最新范围合入并验收；S3b head writer、WAL/Journal、Store/Ingress/Session仍待。
- [ ] 正式发布签名、鸿蒙Plan/Boot/业务健康/outbox、实际CI runner、真机矩阵及完整36C/8H未完成。

版本：v1.0；状态更新：2026-10-18。依据：[整合方案 v2.0](app-foundation-integration.md)。目标平台为 Android、iOS、原生 HarmonyOS。本文把已确认能力、审查补项和按需插件统一登记为可拆解的开发任务；不表示列出的能力已实现。

## 范围与状态

当前验收截点（2026-10-20）：[本地 CI r31](../artifacts/p1-batch15b-root-local-ci-r31-validation.json)通过，1,063 个实际输入前后与回执一致；Node **1,260 pass / 729 skip / 0 fail**，React 七组 **96/31/8/25/8/4/67**、类型/lint 通过。已精确合入 iOS S2a/S2b 与 PBX 接线，并修复初始化前缀 P1。手动原生验收单列，skip 不计通过。完整 36C/8H 尚未完成。

- [x] [C3 双端新工程](tasks/b15b-generic-module-host-c3-root-validation.md)首次/冷启动、图片字体与健康计数已独验；iOS plain 对照恢复页与 -34018 保留。
- [x] [Android S2b](tasks/c05-android-inbox-s2b-root-validation.md)实际 ART/KeyStore 17 项通过；硬链接设备夹具受限，nlink 门禁仍待。
- [x] [Android S3a](tasks/c05-android-inbox-s3a-root-validation.md)、[S3b](tasks/c05-android-inbox-s3b-root-validation.md)、[S3c Journal](tasks/c05-android-inbox-s3c-root-validation.md)已独验合入；S3c 新 750 项、旧 24/24、四次真实主机 SIGKILL、21 TU 与完整 Kotlin 编译通过，ART/真实 KeyStore 与 Store/Ingress/Session 尚待。
- [x] [Android ART 测试 APK](tasks/c05-android-inbox-s3-art-sdk-root-validation.md)：R6 新 r3 独立应用 N00/N01 已 Root 独验，UID10162 同 PID12475 暖调用及真实249字节别名创建/使用/删除通过；22包UID/APK与旧控制数据保持。D0/D1实际对照确认single-top驱动修复；旧r1/r2 N01仍不确定。N02/N03默认初始化与冷恢复、N04合成WAL恢复/N05真实Journal提交/N06新进程current恢复已独验；临时文件/UNKNOWN六项反例已独验，N11实际失败后停止，独立 FD01 探针实测 `/proc/self/fd/4` 的元数据访问返回 EACCES，FD02 直接 fstat 亦 EACCES，owned handle/跨进程记录锁验证继续，N12未派发；真实WAL捕获与完整Journal ART未完成。
- [x] [鸿蒙独立模拟器](tasks/harmony-owned-emulator-root-validation.md)官方镜像已下载，独立 API23 实例运行；保留旧环境和全部数据。
- [x] [H18 R4/H20 整合包](tasks/harmony-secure-storage-diagnostics-root-validation.md)当前 R4 新目录双 ABI 构建通过；同包首次/冷启动、RN/native bootstrap ready、安全区、图片字体与网络通过；同包补验 Files/SHA256/路径拒绝和元数据通过。
- [x] 两个 RN 入口 SafeAreaView 与两个原生入口创建时错误对象开关已独验合入；当前诊断 React 65/65、RNOH host 源码检查 4/4。
- [x] 空 UTF-8 修复后 R4 同源 HAP 实际通过 HUKS 0/1KiB/64KiB 读写、覆盖、删除与 65537 字节拒绝；同包首次/冷启动、安全区与网络通过。仅模拟器验收，没有硬件安全等级结论。
- [x] 文件锁兼容 13900010/13900034 与逐锁销毁修复已合入；R5历史包与当前H19A各自同源双ABI HAP均通过，API23 实际锁竞争通过。同包 HUKS、网络、Files/元数据和首次/冷启动复验通过。
- [x] [鸿蒙 AppInfo 锁修复与 R6 整合验收](tasks/harmony-app-info-lock-root-validation.md)：3 文件精确合入，18/18反例回归，官方双ABI构建及实际同包首次/冷启、基础诊断、同进程前后台恢复通过；独立私有探针首进程实际getInfo稳定读取通过，新r3实际同安装冷进程身份稳定、私有HUKS策略恢复通过，旧失败保留。
- [x] [可复现加密备份镜像](tasks/ops-age-tool-image-root-validation.md)空库存真实构建、隔离容器 21 项实际测试通过；Root 另独立核验 7 个真实 daemon 异常场景、226 份原始证据及现存 5 容器/3 卷，生产工具未被机器专用探针修改。
- [ ] daemon A4 管理员重放、完整 caller/build 取消及生产 TLS/身份/告警、异地备份与 RPO/RTO 仍待。
- [x] Xcode 官方初始化成功，CoreSimulator1174.9.2；28 份旧设备数据目录保留。
- [x] H19 A SDK兼容版已精确合入21文件：Root同源真实图234/234、锁反例4/4、官方双ABI HAP、15 rawfile和20 ELF及runtime构建标识重算通过，CI r25/r27覆盖。新包首次/冷启、基础诊断与同进程前后台恢复通过；独立私有策略探针首进程13项实际P256/HUKS/拒绝检查通过；旧r1冷失败与r2首seed失败均保留；新r3官方HAP Root独验、实际seed13+同安装cold3通过，TM空/abc/P256及AppInfo/私有HUKS恢复通过；B/C和正式执行仍待。
- [x] 生产 Security 空字符串编码边界已精确两文件修复：Root 独立旧16过/6败→新22/22，其余1,032输入不变；CI r28通过。旧r2失败现场保留；新r3两轮SDK与实际首进程/冷进程标准摘要回归通过。
- [ ] H19 原生生命周期/签名准入/真实绘制健康/失败 outbox、三端收件与业务授权、正式 CI runner/签名和真机矩阵继续开发。
- [ ] CI r20 曾出现既有 HTTP 测试 ECONNRESET；原样单独复跑及 r21/r22/r25 均通过，精确原因未证明，失败历史保留。


- [x] [Security 空输入 SHA256](tasks/harmony-security-digest-root-validation.md)历史三作者修复后，空编码边界两文件增量已合入，Root 22/22；新 r3 首进程及冷进程实际 TM 空字符串/abc 标准摘要通过。
- [x] [H19 B1 渲染适配器 R3](tasks/harmony-h19-b1-render-host-root-validation.md)独立host评审通过：core56/adapter7及sanitizer、额外组合反例通过；原R2负控3/4保留；原 R3 真实 SDK 暴露 Folly 类型推导错误且未产 HAP；R4 显式类型修复已通过真实双 ABI SDK、链接与 HAP 独验；旧 AppStore 固定首项测试已修正，13 个适配作者及一个测试作者精确合入，CI r29 通过；设备真实绘制仍待。
- [x] [H19 A 私有策略设备冷恢复](tasks/harmony-h19-a-private-policy-device-root-validation.md)：新r3独立UID首进程13项、同安装新PID冷恢复3项实际通过；旧r1/r2失败现场保留，正式执行仍待。

以下为历史截点，保留当时范围，不覆盖上方 r26 当前状态。

历史状态以当时 [开发看板](development-progress.md)为准：[CI r21](../artifacts/p1-batch15b-root-local-ci-r21-validation.json) 1018 输入一致、Node 1131 pass / 718 skip / 0 fail，七组 React 与类型/lint通过。S3b 19路径、H18 R2/R3/R4、H20 11路径与可复现age镜像8路径已分别独验合入。age新隔离镜像真实构建/21测试通过；R3设备进程与JS存活但UI仍starting，R4+H20整合包及真实64KiB/网络待验。CI r20一次HTTP连接重置保留记录，原样单测及r21通过。完整36C/8H未结项；S3c Journal正在private实施，H19生命周期/全局健康准入与outbox仍设计中，生产CI/签名与真机验收继续。

以下旧截点保留历史范围，其中“最新”“待办”不覆盖上方当前状态。

最新统一截点：[CI r11](../artifacts/p1-batch15b-root-local-ci-r11-validation.json)934输入一致，Node952 pass/675 skip/0 fail、React和类型/lint通过，968文件归档，包含管理器诊断/准确target复用及Android S1。S1另独立444主机JCA/54加密对照/SDK/完整Kotlin通过；不是ART/Keystore/WAL/Session授权。新actual r2真实构建、iOS G、Android真实key探针计划继续；完整36C/8H未关闭。

当前截点：[CI r9](../artifacts/p1-batch15b-root-local-ci-r9-validation.json)929输入一致，Node944 pass/672 skip/0 fail，React与类型/lint通过，951文件归档；r8失败另存。[Android收件文件层](tasks/c05-android-inbox-files-root-validation.md)127主机用例、完整Kotlin编译及[iOS文件层](tasks/c05-ios-inbox-files-root-validation.md)116主机用例/六SDK对象均已独验合入；实际Android N/G/L六阶段66条、iOS UIKit模拟器四阶段/400FD迭代亦已独验并清理，synthetic材料不授crypto/WAL/Session权。全新模块真实双端构建/内部发布已收证；inspect诊断后经57项修复合入，晚于r9，重复发布修复中。完整C05、36C/8H保持未完成，下方旧截点不累计成完成率。

最新统一截点：[本地CI r7](../artifacts/p1-batch15b-root-local-ci-r7-validation.json)921份输入一致，Node943 pass/666 skip/0 fail，5组React及类型/lint通过，957文件归档。覆盖已合iOS pure ingress、[平台管理器C](tasks/b15b-generic-module-host-stage-c.md)及临时路径补充。C独立55/55+tsc和补充55/55通过；双端收件文件层、全新工程真实构建发布、设备下载执行和完整36C/8H仍待。

上一分片：[iOS pure codec/reducer](tasks/c05-ios-ingress-codec-root-validation.md)独立3/3、258个Foundation用例和三种SDK object编译验收，五个新增作者文件合入，[36文件证据](../artifacts/p1-c05-root-ios-ingress-r1-validation.json)。它晚于下述CI r6，后由上述r7覆盖；双端持久化收件/原生入口/授权仍待，不改变C05或完整C/H状态。

最新CI截点：[本地CI r6](../artifacts/p1-batch15b-root-local-ci-r6-validation.json)覆盖已合Host B/cache r3/Android ingress r2，910份输入一致，Node913 pass/664 skip/0 fail，5组React及类型/lint通过。C05仅[Android pure codec/reducer](tasks/c05-android-ingress-codec-root-validation.md)有限验收，不含持久化/原生入口/授权；iOS对应代码和发布准备器继续独立开发，不关闭C05或任何完整C/H整项。

最新接续：[Host B编译配置](tasks/b15b-generic-module-host-stage-b.md)已独立验收合入28源码；[iOS缓存修复的完整App](tasks/b15b-ios-prebuilt-cache-app-validation.md)已核验冻结，属于Host B之前的默认截点，未安装运行。Android P/R真实密码/文件机制已有限验收，[1086文件证据](../artifacts/p1-batch15b-root-android-pr-appuid-r2-validation.json)保留synthetic源授权边界与失败/不支持项。发布准备器、C05原生投递、新合并后完整CI及设备链路继续；以下旧截点按各自范围保留，完整36C/8H未结项。

当前验收截点：通用模块受信 Host A 已合入，见[范围与证据](tasks/b15b-generic-module-host-stage-a.md)；iOS SwiftUI 重复类修复及新模拟器包已验收。合并后本地 CI r5 为 Node 896 pass / 636 skip / 0 fail，5组 React caller、类型和 lint 通过，[886份输入已冻结](../artifacts/p1-batch15b-root-local-ci-r5-validation.json)。Host B 配置、iOS 缓存初始化和 Android P/R 异常探针继续推进；新模块实际设备运行、业务 Session、鸿蒙设备、部署 CI 与完整36C/8H仍未完成。下文保留历史截点，不能合并为整项完成。

“核心”是三端首版必须交付的能力；“扩展”同样纳入待开发清单，先定义接口、平台支持和接入文档，具体插件按产品需要实现/安装。扫码相机是内部调试宿主的核心能力，与拍照业务插件分开。支付、第三方登录等仅规划平台接入边界，不开发具体业务流程。

第十四批新完整包双端首次与冷启动HostSession、A/B组合及健康确认通过；Android前台调试链接经持久handoff和真实RN reload运行模块A，下一冷启动清理52个debug文件且102个release文件保持。双端健康上报断网入队→实际停进程→新凭证冷启动补报真实SQLite→ACK后清队列通过；双端离线兼容升级通过，B13r2安卓首屏问题已在新包复验。鸿蒙v9内部HAP及独立校验通过，无设备。Debug/Image身份历史256条容量上限已由实际生产policy+Host编排反例确认，安全压缩和C05原生投递去重进入下一批；完整36C/8H仍未完成。见[第十四批验收](../artifacts/p1-batch14-validation.json)和[消费者接线](tasks/host-consumer-admission.md)。

责任角色：客户端负责共享 TS 与 Android/iOS；鸿蒙负责 ArkTS/原生适配；平台负责自建服务；工程负责构建工具/CI；测试负责跨端验收。每个任务需在派工时填写实际负责人和评审人，不能用角色表替代人员排期。

第十五批：B15ar2 双端新包、保留数据安装、693 秒实际续期、Android 前台调试/冷清理与 generation 8 健康确认通过；C05 原生投递未完成。[身份生命周期 v3](tasks/session-identity-retention-v3-contract.md) 最新 Android Store/provider 发布组合251项及完整 Kotlin 编译、iOS正式P/R阶段补强58项已有限范围验收，启动接线和 typed attach 接续开发，尚未完成生产业务 Session/Host，容量缺陷不提前关闭。公共 UI 单列表布局与国际化25项 React 回归、资源3项及严格类型/lint已验收，实际页面整合和三端设备验证仍待。见 [正式包截点](../artifacts/p1-batch15ar2-validation.json)及[当前开发看板](development-progress.md)。完整36C/8H仍未完成。

最新分片：iOS真实早Boot/Session gate经Root独立104项复验，Android records r4/temp组合42项（含107个记录native用例）、staging r2 39项及provider r3通过；此前父目录身份与temp规则缺口已分片修复。自部署CI最终IPA检查65项通过。Android完整publication、iOS typed schema3 attach与普通WAL恢复、公共UI/RTL/无障碍继续开发。原生仍默认关闭，无新完整正式包或设备通过；上述子项不改变任何C/H整项状态。


## 核心任务

接续有限验收：C34通用模块严格构建receipt修复已完成，Root60项和独立工程非demo模块双端真实构建、各50文件实际上传/读回、漂移拒绝通过，见[模块闭包](tasks/b15b-generic-module-closure.md)；宿主新模块运行、鸿蒙及完整C34仍待。CI新源码范围72项及872份输入实际validate通过，Node881 pass/635 skip/0 fail。Android完整provider在五个独立App实际App UID下10阶段22命名断言通过，上游proof仍synthetic，不关闭真实P/R/Session业务。typed attach339项、iOS恢复原因展示20项、C26分页47项与Chrome505条流程、鸿蒙资源冲突17项和独立HAP保留已验收范围。当前继续新模块受信Host、P/R探针方案与SwiftUI修复；详细证据见[当前看板](development-progress.md)，不自动关闭任何C/H整项。

2026-10-16 最新有限验收：Android gate/provider r4 独立292项与Kotlin编译；iOS实例attach独立106项、主App完整Simulator Release双架构构建；公共UI实际页面8项、共享UI25项与字体配置7项；鸿蒙字体/图片4项及unsigned HAP独立重建；本地真实CI validate全部实际执行项通过（Node585项明确跳过）。详见[最新看板](development-progress.md)。Android typed attach与鸿蒙资源冲突保护继续开发，既有正式安装包保留。模拟器构建/模型不代替真机、实际保护存储授权、完整Host或部署CI，因此所有C/H仍按完整完成标准保留。

所有 C 项均要求三端覆盖；后端/工具任务通过三端消费者验证。依赖是开始整合的前置条件，不意味着必须等全部实现后才能并行编写独立契约。

| ID | 待开发能力和交付物 | 主要依赖 | 主责 | 阶段 | 完成标准 |
| --- | --- | --- | --- | --- | --- |
| C01 | 版本基线、三端兼容/工具链矩阵、依赖清单 | 无 | 工程/鸿蒙 | P0/H0 | 固定 revision、运行时和工具版本；独立环境可重建；Android/iOS 部分完成 |
| C02 | 三端宿主、RN 接入和 BundleRuntimeAdapter | C01 | 客户端/鸿蒙 | P0/H0 | 双模块运行、文件加载、桥接和重载支持有证据；Android/iOS 基础运行部分完成 |
| C03 | 初始化任务表、启动失败降级和首屏 | C02 | 客户端/鸿蒙 | P1 | 必需/可选任务有依赖、超时、失败界面；异常启动仍能进入恢复入口 |
| C04 | App/页面/模块生命周期与任务作用域 | C03 | 客户端/鸿蒙 | P1 | 前后台、进程重建、模块退出、低内存、重载均释放所属资源 |
| C05 | 混合路由、结果回传、深链与访问拦截 | C03/C04 | 客户端/鸿蒙 | P1 | 原生↔RN↔模块跳转、取消结果、冷启动去重、返回栈均通过 |
| C06 | 统一 SDK、类型化调用、事件总线与版本协商 | C02/C04 | 客户端/鸿蒙 | P1 | requestId/sessionId、单终态、超时取消、跨模块订阅释放和能力探测 |
| C07 | 环境、应用/设备信息和配置 schema | C01/C03 | 客户端/鸿蒙 | P1 | 环境端点隔离、稳定应用范围标识、配置校验、发行环境固定 |
| C08 | 文件服务、目录/配额、缓存协调与并发锁 | C04/C07 | 客户端/鸿蒙 | P1 | 原子提交协议、低磁盘、路径边界、启动清理、不误删健康制品 |
| C09 | 普通/安全存储、schema 迁移与数据恢复 | C07/C08 | 客户端/鸿蒙 | P1 | 重启保持、账户隔离、密钥异常、迁移失败和兼容回退有结果 |
| C10 | 会话适配、认证刷新和退出/账户切换 | C06/C09 | 客户端 | P1 | 单次刷新、退出取消旧请求、防旧结果回写、清理 Query/图片/凭证 |
| C11 | 网络 SDK、RN/native transport、错误与重试 | C06/C07/C08；认证接 C10 | 客户端/鸿蒙 | P1 | 主方案第 15 节用例通过；取消返回一次 cancelled 终态 |
| C12 | 上传下载、进度、文件句柄与网络状态 | C08/C11 | 客户端/鸿蒙 | P1 | 大文件不中转 Base64，进度有界，中断/取消清理，网络恢复可诊断 |
| C13 | 统一图片组件、原生加载接口与缓存策略 | C08/C10/C11 | 客户端/鸿蒙 | P1 | 主方案第 16 节用例、鉴权图片隔离、大图/列表性能基线通过 |
| C14 | UI 组件、主题、字体/图标和静态资源 | C02/C05 | 客户端/鸿蒙 | P1 | 加载/空/错误、表单、弹窗、列表，模块资源及字体均可用 |
| C15 | 国际化、RTL、时间格式、无障碍和屏幕适配 | C14 | 客户端/测试 | P1 | 长文本、大字号、键盘、安全区、读屏、约定屏幕范围三端通过 |
| C16 | 原生插件注册、权限服务、示例与能力声明 | C02/C06 | 客户端/鸿蒙 | P1 | Kotlin/Swift/ArkTS 示例、权限拒绝/恢复、线程及销毁契约验证 |
| C17 | 模块描述、注册、共享依赖和平台制品 schema | C01/C02/C06 | 客户端/工程 | P1/P2 | 重复依赖、不匹配基础包/runtime/能力/平台在加载前拒绝 |
| C18 | 三端模块构建、完整制品清单与签名工具 | C17 | 工程/鸿蒙 | P1.5 | 独立产物、摘要、签名、资源和 source map 完整；现有 A/I 构建检查部分完成 |
| C19 | 公共下载校验、暂存、提交及本地加载 | C08/C12/C17/C18 | 客户端/鸿蒙 | P1.5 | 缺失/篡改/中断不执行候选；三个平台全部资源本地解析可用 |
| C20 | 扫码/粘贴入口、相机权限和会话解析 | C05/C07/C16/C17 | 客户端/鸿蒙 | P1.5 | 真机扫码、过期/无效/不兼容拒绝、仅内部宿主启用 |
| C21 | 调试会话 API、二维码生成、远程调试包流程 | C18/C19/C20 | 平台/工程 | P1.5 | 自建服务生成会话，扫码下载运行指定模块/页面并关联 buildId |
| C22 | 本地开发服务、重载和刷新联调 | C02/C20 | 客户端/工程/鸿蒙 | P1.5 | 真机地址可达，手动重载与 Fast Refresh 分别验收；不能相互替代 |
| C23 | 调试会话隔离、退出、异常恢复和诊断页 | C04/C08/C21/C22 | 客户端/鸿蒙 | P1.5 | 不修改正式指针；退出/重启不混入旧代码；缓存、日志和错误可查看 |
| C24 | 正式更新选择、原子激活、离线和回滚 | C17/C19 | 客户端/鸿蒙 | P2 | 不可变发布组合、启动事务、健康确认、失败回退及回退数据兼容 |
| C25 | 启动健康监测、原生失败记录与恢复入口 | C03/C04/C24 | 客户端/鸿蒙 | P2 | 失败计数阈值具体化，异常退出不循环，兜底不误判业务健康 |
| C26 | 应用/模块/制品/渠道管理 API 与后台 | C17/C18；复用 C21 服务基础 | 平台 | P3 | 上传完成后可发布、依赖校验、并发指针更新及幂等请求通过 |
| C27 | 发布组合、灰度、停止推广、回滚与健康统计 | C24/C25/C26 | 平台/客户端 | P3 | 稳定分桶、三端独立门禁、旧 generation 拒绝、审计完整 |
| C28 | 环境权限、服务账号、制品授权与审计 | C26 | 平台 | P3 | 最小权限、环境隔离、短期授权、操作追溯和越权用例通过 |
| C29 | 远程配置、功能开关和模块禁用 | C07/C17/C26 | 平台/客户端 | P2/P3 | 默认值、签名/可信来源校验、乱序/坏配置恢复、停用生效边界明确 |
| C30 | 宿主版本检查和二进制升级引导 | C07/C26 | 客户端/鸿蒙 | P3/P4 | 旧宿主不循环下载，正确渠道链接、取消/离线/打开失败均有兜底 |
| C31 | 统一日志、业务事件 adapter 和本地诊断 | C06/C07 | 客户端/鸿蒙 | P1 | 有界队列、脱敏、采样、版本/请求关联与离线行为通过 |
| C32 | 三端崩溃/性能采集、接收服务和符号定位 | C31/C18 | 平台/客户端/鸿蒙 | P4 | 自部署接收/存储，注入故障可定位，平台指标缺失明确记录 |
| C33 | 自建 CI、三端宿主/模块流水线及测试分发 | C01/C18/C26 | 工程/鸿蒙 | P4 | 冻结安装、测试、签名、制品/source map/符号归档及渠道推广闭环 |
| C34 | 项目/模块生成、重命名、SDK 示例与文档 | C06/C17/C33 | 工程 | P4 | 独立目录生成第二个 App，三端构建运行并发布一个模块 |
| C35 | 服务部署、备份恢复、密钥轮换及运维监控 | C26/C28/C32 | 平台/工程 | P3/P4 | 部署清单完整、数据库/制品恢复和轮换演练有证据 |
| C36 | 三端质量门禁、真机矩阵和发行检查 | C01—C35 | 测试/工程 | P5 | 强制用例全部通过；不能把模拟器、库存在或历史原型当验收 |

C10 的认证状态机可使用注入的测试 transport，C11 的网络服务可先不接认证，实现时避免人为形成初始化循环。C31 最小日志在早期可独立启用，不等待完整采集后台。

## 鸿蒙前置任务

鸿蒙全部为待开发/待验证。必须区分原生 HarmonyOS 商用目标与 OpenHarmony 框架来源。具体版本待 H01 落定，不直接降低 Android/iOS 已锁定基线来迁就未经验证的组合。

| ID | 交付物 | 依赖 | 通过条件 |
| --- | --- | --- | --- |
| H01 | 系统/API/设备与 RNOH 维护源、版本、工具链矩阵 | 无 | 固定 revision、配套文档、许可证、DevEco/SDK/引擎/包管理与签名要求 |
| H02 | ArkTS/ArkUI 原生宿主及 RN 页面 | H01 | 真机安装启动，Ability/页面/运行时生命周期与返回正确 |
| H03 | 现有依赖适配矩阵与替代决策 | H01/H02 | 对导航、动画、手势、存储、图片、扫码等逐包记录支持/替换/适配/阻断 |
| H04 | 基础包 + 两个独立模块及资源加载 | H02 | 内置/文件 bundle 可运行；依赖顺序、共享和模块标识可验证 |
| H05 | Re.Pack 兼容试验与鸿蒙 BundleRuntimeAdapter 决策 | H03/H04 | 给出复用或平台独立实现的证据，保持统一发布协议，不预设支持 Federation |
| H06 | SDK 原生 adapter、网络/文件/图片/权限/安全存储/扫码 | H03/C06 | 按公共用例逐项通过，缺失能力显式返回且有补齐任务 |
| H07 | 更新/扫码恢复与诊断适配 | H04/H05/H06 | 完整文件集下载、校验、加载、退出/回退和符号日志定位 |
| H08 | 鸿蒙构建、签名、设备调试、流水线与渠道 | H01/H02 | 自建 runner 产出并安装可验证制品；证书不进入仓库 |

H 项对应 C 项的鸿蒙工作包，不重复计算交付范围或进度。H0 未通过，鸿蒙状态保持未支持，三端整体发布门禁不通过。

## 扩展能力登记

以下能力均进入后续任务库，具体产品选用时须补平台 provider、版本和真机用例；未启用时返回清晰的 unsupported，不携带无用原生依赖。责任角色为客户端/鸿蒙，第三方服务集成时增加平台角色。

| ID | 能力 | 最小开发内容 | 依赖与验收 |
| --- | --- | --- | --- |
| E01 | WebView/H5 容器 | 导航、加载/失败、桥接 schema、域名与能力允许范围、Cookie/文件边界 | C05/C06/C10；H5↔原生结果、非允许来源拒绝、会话清理 |
| E02 | 推送与本地通知 | provider、令牌注册/更新、权限、点击路由、前后台及去重 | C05/C10/C16；冷/热启动点击和账户切换 |
| E03 | 分享/文件选择/剪贴板/系统外链 | 系统交互 adapter、文件授权与返回值 | C05/C08/C16；拒绝、取消、文件失效和目标不存在 |
| E04 | 拍摄与相册 | 拍照/选图、权限、文件处理、压缩/旋转 | C08/C13/C16；取消、超大图、方向和内存；不替代核心扫码能力 |
| E05 | 定位 | 精度/时效、权限、订阅取消与平台能力声明 | C04/C16；拒绝、不可用和后台边界 |
| E06 | 音视频 | 播放/录制 adapter、音频焦点、中断/前后台与资源释放 | C04/C08/C16；打断恢复和退出不占资源 |
| E07 | 支付/第三方登录 | provider 生命周期、外部回跳、去重、结果转业务校验 | C05/C10/C16；取消/重复回调；支付结果由业务服务确认 |
| E08 | SQLite/结构化数据 | 事务、schema 迁移、账户隔离、备份与恢复 | C08/C09；迁移失败、并发和回退策略 |
| E09 | WebSocket/流式通信 | 连接生命周期、重连、流取消、认证与背压 | C04/C10/C11；断网、会话变化和有界缓冲 |
| E10 | 离线业务队列/后台任务 | 持久任务、幂等、重试、调度与平台执行限制 | C04/C08/C11；进程重建不重复提交，不承诺无限后台运行 |
| E11 | 生物认证/证书固定 | 能力探测、失败兜底、密钥或证书轮换 | C09/C11/C16；失效恢复和轮换，具体要求由产品确认 |
| E12 | 平板/折叠屏/外设 | 扩展屏幕矩阵、窗口变化、键鼠及设备能力 adapter | C14/C15/C16；按目标硬件真机验证 |

## 开发与验收记录模板

每项 C/H/E 任务拆为设计、实现、测试和文档子项，字段固定如下：

```text
任务 ID / 子任务 ID：
范围与具体接口 / schema 文件：
责任角色 / 实际负责人 / 评审人：
前置任务与依赖版本：
Android 状态与证据：
iOS 状态与证据：
HarmonyOS 状态与证据：
服务端或工具证据（如适用）：
系统、设备、ABI、运行时和构建模式：
配置项、默认值、范围及确定依据：
正常、异常、重启/升级/回退用例：
日志、截图、报告、制品 hash：
限制、遗留阻断及对应任务：
```

状态仅使用待设计、待开发、开发中、待验收、已验收、阻断、按需未启用。“已集成依赖”“模拟器启动成功”记录为局部证据，不等于整项已验收。核心能力的某端缺失不能用按需未启用隐藏。

参数初值（启动超时、任务重试、队列容量、图片/制品缓存配额、恢复失败阈值）在所属任务设计阶段结合设备基线确定，并接受测试；没有参数值和故障用例不得结项。

## 阶段依赖与完成定义

1. P0 Android/iOS 与 H0 鸿蒙分别验证底层组合。共享契约设计可同步，平台实现以兼容矩阵为准。
2. P1 优先 C03—C10、C16、C31，再接网络、图片、UI 等服务；基础能力测试页覆盖 RN 和原生入口。
3. P1.5 先交付签名制品、会话服务及远程扫码运行，再接本地开发刷新。复用文件和安装公共实现。
4. P2 完成正式更新与故障恢复；P3 补管理、灰度、权限和配置；P4 完成可观测、工程生成及自建流水线。
5. P5 按三端矩阵验收全部核心任务；扩展任务有清晰启用范围和未启用说明。独立安装与升级路径都需要证据。

本次文档落地完成的标志是全部已知需求有编号、契约、阶段和验收要求；平台交付完成的标志仍是代码、可部署服务及三端证据齐备。这两种完成状态必须分开。

## 审查项映射

| 原审查编号 | 对应任务 |
| --- | --- |
| F01 | C03/C04/C25 |
| F02 | C05 |
| F03 | C06 |
| F04 | C08/C19 |
| F05 | C07 |
| F06 | C09/C10 |
| F07 | C14/C15 |
| F08 | C31/C32 |
| F09 | C16 |
| F10 | C29 |
| F11 | C30 |
| F12 | C01/C33/C34/C36 |

R01—R05 已在主方案中修正或落到本清单：验证状态区分历史与当前、扫码相机归属、取消单终态语义、共享安装依赖、验收记录与配置字段。
