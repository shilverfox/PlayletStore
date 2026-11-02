# 基座开发进度与验收看板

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

- [x] 用户已同意鸿蒙SDK协议；独立官方API23镜像15文件、4,752,025,937字节及专用实例均已存在，历史安装/启动和后续R6观测证据保留。本轮只核对已有镜像，不重复下载。[镜像状态](../artifacts/harmony-owned-image-existing-root-status-20261021.json)。正式Plan/Boot/业务健康/outbox仍未验收。
- [x] [S4 纯模型与格式切片](tasks/c05-inbox-store-s4-implementation.md)：显式 capture/adopt 两操作补齐到21种，十个既有文件精确更新；P1 Slice I 新增九个 active/prepared 编码与加密生产文件、六个测试/参考文件及一份范围文档。未接入生产 provider。
- [x] 双端组合原生主机检查各58项通过；主控另行构造 P0 40次、P1 62次实际原生检查全部通过。Kotlin prepared 旧格式容量错误映射已按真实反例修正，原失败保留。
- [x] [统一 CI r40](../artifacts/p1-batch15b-root-local-ci-r40-validation.json)通过：1115项输入，Node1302 pass/746 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过。生成器精准排除 native-debug 的开发夹具目录，16MiB限制保留；CI39原失败单独归档。skip不计原生通过，releaseReady=false。
- [x] [iOS Main R5](tasks/c05-ios-current-main-journal-validation.md)实际 xcodebuild 返回0，31个源码单元双架构共62 objects、链接和资源经独审与主控复核通过；控制器因结束时三个辅助进程残留仍判整批FAIL。两次稍后只读查询未发现三个已知PID，不升级原失败，不计完整RN或运行通过。
- [x] Journal B0 R2 控制器58项实际主机检查通过；B1精确49源码、16原生单元加3探针单元的单次SDK成功（编译5.758秒），已观察进程全部退出。主控实际双架构249代码页、ad-hoc签名和资源核验通过；完整产物独审及五阶段运行继续推进。
- [ ] P1剩余 floor/commit/journal 与完整 P2—P4、生产 Store/Session/OS/RN 接线继续开发；鸿蒙正式 Plan/Boot/业务健康/outbox、实际发布CI/签名及真机矩阵仍待。完整36C/8H未完成。

下方 CI r38 及更早段落为历史截点，不覆盖上述当前状态。

最新整合验收（2026-10-21，CI r38）：

- [x] [S4 P0](tasks/c05-inbox-store-s4-implementation.md)十个新增文件已精确合入，原 CI37 的1091项输入全部不变。严格 codec、19种 typed operation、候选规划器及双端 runner 完成；独立 Node359/Kotlin184/ObjC++175 共718次实际主机调用全部通过。原646/710次输出及夹具修订记录保留。
- [x] [统一 CI r38](../artifacts/p1-batch15b-root-local-ci-r38-validation.json)通过：1100项输入，Node1300 pass/744 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过。原生独立主机结果单列，skip不计通过，releaseReady=false。
- [x] [当前 iOS Main/Journal](tasks/c05-ios-current-main-journal-validation.md)的 Main A0 准备包及18项实际主机检查通过；单次 SDK 因进程身份判定异常中止，原失败及依赖变化已独立复核并归档，尚无完整 Main 构建通过结论。
- [ ] Main/Journal 控制器出生身份修订及四组主机验证推进中；B0 两项独审问题修复后再构建。S4 P1 R2 合同144项已核验，9个纯格式/加密生产文件与两个内部 capture/adopt 操作分由子 agent 并行实现，尚未合入。
- [ ] S4 P1—P4 的真实存储事务、Session/floor、OS ingress 与 RN 接线，以及鸿蒙正式链路、实际发布 CI/签名和真机矩阵仍待完成。P0 synthetic 模型不授生产权限，完整36C/8H未验收。

下方 CI r37 及更早段落保留为历史截点，不覆盖上述当前状态。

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

增量验收（2026-10-20）：

- [x] iOS Main SDK 实际双架构编译、链接及产物独验已冻结，见[专项验收](tasks/c05-ios-inbox-main-sdk-root-validation.md)。
- [x] 安卓 owned-lock 新 UID10165 实际原生11项及晚只读证据已归档；原驱动 UNKNOWN 与完整流程未通过保留，见上方最新验收。
- [x] 鸿蒙 R5 五按钮禁用故障保留；R6响应式修复、新AppID实际SDK及D1—D5观测运行已验收，见上方最新验收。

- [x] 安卓 FD02：新 UID10164 实际执行单次安装/诊断，591 条命令与旧 23 包保护证据独验；直接 `fstat(fd4)` 仍为 EACCES，结论保留 UNKNOWN。[原始证据与判定](../artifacts/p1-c05-fd02-actual-root-validation-r1/validation.json)。
- [x] iOS S2a/S2b 与 PBX 接线已精确合入27路径，24新文件/3既有修改，其余1,035基线输入不变。S2a50、S2b207及6+9编译拒绝/默认生产主机链接独验通过；BOUND 缺锁补造 P1 实际红→绿、合法前缀保留。九个新增编译 TU 和三个 framework 已接线，完整 CI r31 已通过；实际 Main SDK 已经单次 xcodebuild 完成 arm64/x86_64 编译与链接独验，20 个 ObjC++ 和 2 个 Swift object、最终通用 Mach-O 及三个 framework 绑定通过。[SDK 证据](../artifacts/p1-c05-ios-inbox-main-sdk-root-freeze-validation.json)。真实 Keychain、沙箱首次/冷恢复及 S3 仍待。
- [x] 鸿蒙绘制探针：旧类型错误/R5按钮禁用保留，R6实际SDK与双根draw/drain已独验。像素健康及正式签名执行仍待。
- [x] 安卓实际 owned lock handle 关闭和同类跨进程记录锁竞争已独验；旧N11仍为FAIL，N12未派发。完整36C/8H仍未完成。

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

以下为历史冻结记录，保留原证据范围；历史段落中的“正在/待办/最新”不覆盖上述当前状态。


总控与最终验收：主 agent。开发范围依据 [待开发总清单](foundation-development-backlog.md)，阶段状态依据实际证据，不按文件数量统计完成率。

本轮接续 review：

- [x] 最新统一 CI r12 通过：939 输入一致，Node **952 pass / 678 skip / 0 fail**，React **96/31/8/25/8**、类型/lint通过，[979 文件冻结](../artifacts/p1-batch15b-root-local-ci-r12-validation.json)。包含 iOS S1 与内部页面修复；不包含后续独立 S2a candidate。
- [x] iOS S1 已独验合入 7 作者路径：392 主机 native、54+12 Node 加密对照、三 SDK 混合链接和实际完整 Debug target 产物核验通过，[验收范围](tasks/c05-ios-inbox-crypto-s1-root-validation.md)。没有 Keychain 来源或设备运行结论。
- [x] C2 Android 首次/冷启动模块执行与实际 health 0→1→2 已 Root 复核；[30 份运行证据](../artifacts/p1-batch15b-root-c2-stage7-validation.json)。Android 文字不可读、iOS storage-unavailable Recovery 均未通过；具体 OSStatus 未捕获。新[不透明页面修复](tasks/b15b-acceptance-ui-surface-fix.md)已类型/lint及CI验证，待新包实测。
历次截点保留原范围；其中待办可能已由上方完成，不作为当前状态。

- [x] 新实际 C2 `catalog_nova` 双端完整构建及四轮实际发布已 Root 独验：1430 归档成员与现场源码/包一致；Root 实时四层 P256、100 文件 HTTP、generation1/config4 通过。[验收与边界](tasks/b15b-generic-module-host-c2-root-validation.md)。新设备 Stage7 已审定执行，尚无设备 ready/health 结论。
- [x] Android Inbox S1 真实 ART/Keystore 三进程 69 条命名断言独验通过：102 成员、36 个安装前输入、实际 APK/DEX、三 live raw 和两原 frame SHA 一致。[真实软件级密钥及范围](tasks/c05-android-inbox-crypto-appuid-root-validation.md)，不冒充 S2 正式 key provider。
- [x] iOS Files G 组 73 项/10 进程独验通过：319 成员、13 源输入、实际安装四文件及 93 现场报告一致；146 次完整 FD 扫描通过。[验收范围](tasks/c05-ios-inbox-appuid-g-root-validation.md)。G 与 Android S1 本次探针已精确清理并独立确认关闭，[清理补充](../artifacts/p1-c05-root-g-and-crypto-cleanup-r1-validation.json)不涵盖随后新 C2 设备。
- [ ] iOS S1 CryptoKit seal/open 对应实现正在独立 candidate 开发；Android S2 先形成格式/API/初始化失败恢复设计，尚未生产实施。
- [x] 最新完整本地CI r11实际通过：Node **952 pass / 675 skip / 0 fail**，React **96/31/8/25/8**与类型/lint通过；934输入前后/receipt一致，[968文件Root归档](../artifacts/p1-batch15b-root-local-ci-r11-validation.json)。已包含诊断、重复发布和Android S1；opt-in原生手动测试单列，不把skip算通过。
- [x] Android S1 active认证封装已独立3/3、**444条唯一主机JCA**、完整两TU SDK36和Root完整Kotlin3秒/六class验收，六新作者文件合入；Root另按合同重建54份AAD并实际AES-GCM解密，[43文件Root归档](../artifacts/p1-c05-root-android-inbox-crypto-s1-r1-validation.json)。[边界及失败历史](tasks/c05-android-inbox-crypto-s1-root-validation.md)：无ART/Keystore/iOS native/Files/WAL/Session授权；Root首审核/编排错误与旧树编译不计通过。
- [x] 重复发布修复独立 **63/63、0skip及strict tsc**，838归档成员/814候选源码核验后合入四文件，[37文件Root归档](../artifacts/p1-batch15b-root-generic-host-c-target-reuse-r1-validation.json)。[API/边界](tasks/b15b-generic-module-host-c-target-reuse-root-validation.md)：连续成功/default拒后/同identity重启后显式重发均过，generation1、两端配置revision1..4；异声明/坏响应零DB写、并发POST409保留。后续新identity实际构建与设备运行待验。
- [x] 最新完整本地CI r9实际通过：Node **944 pass / 672 skip / 0 fail**，React **96/31/8/25/8**及类型/lint通过；929输入前后/receipt一致，[951文件独验归档](../artifacts/p1-batch15b-root-local-ci-r9-validation.json)。r8测试固定20ms读取未完成水位的失败已[单独冻结](../artifacts/p1-batch15b-root-local-ci-r8-failure-validation.json)，仅改测试完成barrier，生产未改。
- [x] iOS existing-only Inbox Files独立 **4/4、116个实际macOS Foundation/POSIX用例、六个完整iOS SDK对象**验收，六新作者文件合入；[34文件Root归档](../artifacts/p1-c05-root-ios-inbox-files-r1-validation.json)，[能力边界](tasks/c05-ios-inbox-files-root-validation.md)。双端文件层已合入且由r9覆盖默认验证；手动原生测试单列，默认opt-in skip不算通过。
- [x] Android默认factory/private AndroidBackend在新API34 App UID10141实际运行：四阶段40条命名断言，完整六TU/真实dex/APK/raw/四截图/UI/driver/现场N3 bytes独验一致，[363文件Root归档](../artifacts/p1-c05-root-appuid-n-r1-validation.json)。[范围](tasks/c05-android-inbox-appuid-n-root-validation.md)：物理fixture为synthetic、400循环不计400用例，原FD过滤/总增长及独立idle限制明确。
- [x] Android G/L追加两阶段26条独验通过，[239文件归档](../artifacts/p1-c05-root-appuid-gl-r1-validation.json)。与N合计六阶段66条，真实main/worker同UID跨进程锁；[时长/FD限制](tasks/c05-android-inbox-appuid-gl-root-validation.md)保留。三owned包准确卸载、5558关闭且Root独立确认断开，[清理补充](../artifacts/p1-c05-root-appuid-ngl-cleanup-r1-validation.json)，旧冻结档不改。
- [x] iOS默认工厂真实UIKit/Simulator容器四阶段已Root独立复核123候选成员、安装四文件/四live raw/截图/400完整FD扫描，[136文件Root归档](../artifacts/p1-c05-root-ios-appuid-n-r1-validation.json)。[范围](tasks/c05-ios-inbox-appuid-n-root-validation.md)：host UID501/20不是物理iPhone隔离保证；1293重复assertion不是独立用例。N包准确卸载/原容器消失，唯一新sim shutdown保留，[Root清理补充](../artifacts/p1-c05-root-ios-appuid-n-cleanup-r1-validation.json)。I-G方案另批。
- [x] 实际C r1：全新catalog_orbit双端完整Host/各50文件Re.Pack、内部fixture发布、四层签名及100文件HTTP bytes已收证，Root核验[1429冻结成员/PID和端口关闭](../artifacts/p1-batch15b-root-actual-c-r1-review.json)。首错误入口、native输入漂移、共享NDK inode边界和inspect误报false均保留；未执行设备/模块UI/health。
- [x] 管理器inspect诊断修复独立57/57与tsc、831成员核验后合入两文件，[21文件Root归档](../artifacts/p1-batch15b-root-generic-host-c-diagnostic-r1-validation.json)。原gate/CAS/provision生命周期保留，早于此修复的CI r9不据此扩范围。
- [x] 同身份重复发布409 immutable-target已真实复现并按上述63项修复；旧失败档保留。接续新身份真实构建发布与设备运行，不重标旧r1。
- [x] [Inbox S1范围](tasks/c05-inbox-crypto-s1-implementation-scope.md)中的Android代码及公开向量已按上项独验；iOS native对应仍待。下一独立Android真实ART/Keystore探针先计划审定，不能把probe自建key当S2正式provider。S2/S3/S4保持未实施。
- [ ] iOS新G探针[73项计划已审定](../artifacts/p1-c05-root-ios-inbox-g-plan-r1/root-approval.json)，实施/构建/指定E4BC实际guard测试接续；conditional setup失败不计通过，I-L/真机/认证不在本片。
- [x] Android existing-only Inbox Files已Root独立 **3/3、127个唯一Kotlin用例、完整六TU SDK、双JVM真实锁**验收，四新作者文件已合入；完整宿主Kotlin编译14秒成功，[72文件归档](../artifacts/p1-c05-root-android-inbox-files-r1-validation.json)。[边界](tasks/c05-android-inbox-files-root-validation.md)：AndroidBackend实际AppUID另测，不是crypto/WAL/Session授权；此增量晚于CI r7。
- [ ] 实际构建线：全新catalog_orbit两端Re.Pack各50文件已生成并核验，完整Host仍在修正真实入口与native-generated输入漂移；旧完整link/sign成功不计验收Host。Android默认backend的全新N探针已审定，先N0–N3收证，G/L后续再审，不操作正式模拟器/Root包。
- [x] 完整本地CI r7已实际通过，Node **943 pass / 666 skip / 0 fail**，React **96/31/8/25/8**及类型/lint通过；921输入前后和回执一致，[957文件归档](../artifacts/p1-batch15b-root-local-ci-r7-validation.json)。包含iOS纯收件组件、管理器C及临时路径补充；不是部署CI、设备运行或业务授权。
- [x] 管理器C修订版已独立55/55、0skip及strict tsc验收，820候选归档文件逐字节复核后合入10作者文件；Root临时目录可移植性补充后再55/55通过，[71文件验收归档](../artifacts/p1-batch15b-root-generic-host-stage-c-r2-validation.json)。真实服务/HTTP/SQLite/签名/CAS已执行，bundler明确synthetic；[后续真实构建范围](tasks/b15b-generic-module-host-stage-c.md)。
- [x] iOS ingress-only codec/reducer已Root独立 **3/3、258 个 Foundation 用例、三种 iOS SDK object 编译**验收，五个新增作者文件已合入，[36文件归档](../artifacts/p1-c05-root-ios-ingress-r1-validation.json)。[范围](tasks/c05-ios-ingress-codec-root-validation.md)：不接入口、持久化或Session授权；这是CI r6之后的增量。
- [x] 双端existing-only Inbox Files/lease[实施范围已审定](tasks/c05-native-inbox-files-implementation-scope.md)，两个独立候选实施中。Android首轮3项/82用例后Root追加operation内inode绑定修订；iOS落实可安全retain的封闭lease，避免callback退出后的悬空栈引用。发布管理器首轮误删/读取上限/锁FD缺口已修复独验，历史日志保留。
- [x] 合并后的完整本地CI r6：Node **913 pass / 664 skip / 0 fail**，React **96/31/8/25/8**及类型/lint通过；910份输入前后与receipt一致，[944文件归档](../artifacts/p1-batch15b-root-local-ci-r6-validation.json)。包括Host B/cache r3/Android ingress r2，不含独立iOS ingress/C管理器候选，不代表部署runner或releaseReady。
- [x] Android ingress-only codec/reducer已Root独立6/6、360条JVM断言、完整SDK及宿主Kotlin编译验收，[55文件归档](../artifacts/p1-c05-root-android-ingress-r2-validation.json)。[范围](tasks/c05-android-ingress-codec-root-validation.md)：不注册provider、不做Store/MAC/真实OS收件或Session授权。
- [x] Host B合入后的Root再次实际启用缓存artifact专项53/53、0skip通过，源码digest仍等于CI r6；[补充验证](../artifacts/p1-batch15b-root-merged-cache53-validation.json)，不是重复整套CI或设备运行。
- [x] iOS cache r3实际postinstall2→0、全新Debug/Release App及主agent独立全部Mach-O/LOCALTEST签名/归档字节核验通过，[478文件归档](../artifacts/p1-batch15b-root-ios-prebuilt-cache-r3-validation.json)。属于Host B之前的Host A/defaultRoot；292项scoped输入无漂移，全仓digest漂移与输入采集时间明确保留。[完整范围](tasks/b15b-ios-prebuilt-cache-app-validation.md)。未安装或运行设备。
- [x] 保留已验收 Host A、iOS SwiftUI 和完整本地 CI r5 截点；本地 CI 不等同已部署 CI。
- [x] Android P/R 新五 App 探针已由主 agent 独立核验 APK 签名/应用身份、22份完整生产源码、原始结果、UI与清理记录，[1086文件已冻结归档](../artifacts/p1-batch15b-root-android-pr-appuid-r2-validation.json)。完整通过阶段为40条命名断言，另保留一个失败阶段、一个 driver kill 观察和一个 hardlink 创建不支持项，不合并成全通过；安装密钥/source元数据仍为明确 synthetic，不授业务授权。
- [x] 主 agent 独立复验 iOS cache r2，发现 macOS `/var` 与 `/private/var` 等价路径误判，保留[失败日志](../artifacts/p1-batch15b-root-prebuilt-cache-r2-test-attempt.log)。首轮命令另误写 SwiftUI 测试文件名，不据此判定 SwiftUI 源码失败。
- [x] cache r3 修复等价路径，主 agent 独立真实artifact **53/53、0 skip**通过，13作者源码已精确合入，Host A/SwiftUI保留；[验收范围](tasks/b15b-ios-prebuilt-cache-root-review.md)。主工程postinstall和新Debug/Release完整App另行接续，尚未安装设备。
- [x] Host B 编译配置已由主 agent 独立Node101 pass/2 native opt-in skip、React96/96、旧Boot9/9、准入17/17及类型/lint验收，28源码已合入；[范围与证据](tasks/b15b-generic-module-host-stage-b.md)。默认配置关闭，未给新模块授设备/业务结论。
- [ ] 双端Inbox Files候选继续，合入后按新影响面验收；管理器C已合入，接续全新工程的真实Re.Pack/Host构建发布与新模块设备执行。

最新验收截点（各自范围独立，不重复合计；下方早期记录保留历史）：

- [x] Android 早 Boot/Session gate 与 provider r4 经主 agent 独立 **292/292，0 skip**，完整宿主 Kotlin 编译通过；见 [冻结源码及证据](../artifacts/p1-batch15b-root-android-gate-r4-validation.json)。原生模型不是实际 Keystore 授权。
- [x] Android 未改生产 OS-base adapter 已提取编译到独立 App，在 API34 模拟器实际 App UID 下 `capture/check` 通过，兼容系统 `0771` noBackup 目录；[19文件归档](../artifacts/p1-batch15b-root-osbase-adapter-r1-validation.json)。不是完整 provider/Session 运行，probe 已卸载、独立模拟器已关闭。
- [x] iOS 实例 typed attach caller 独立 **106/106，0 skip**，包含四个完整生产 TU 的模拟器 SDK 编译；[冻结证据](../artifacts/p1-batch15b-root-ios-attach-caller-r1-validation.json)。schema3 仍不返回业务 ready。
- [x] iOS 主 App 完整 Simulator Release 构建、arm64/x86_64 链接成功；主 agent 独立核验冻结源码及证据、实际包67文件、字体/OFL与 Hermes bundle。见 [整包验收](../artifacts/p1-batch15b-root-ios-main-release-r1-validation.json)。既有 Pods/依赖复用，独立 DerivedData；默认 provider/internalHost 关闭，没有安装运行或正式签名结论。
- [x] 实际本地 CI `validate` 通过：Node 796 pass / 585 skip / 0 fail，5组 React caller 分别45/31/8/25/8项均通过，类型/lint通过；前后 sourceDigest 一致，780份输入源码已归档。[本地验证](tasks/b15b-local-ci-validation.md)不表示部署的 CI runner、签名或发布完成，也不覆盖后续正在修改的源码。
- [x] 鸿蒙字体/图片资源 **4/4，0 skip**、实际 Metro resolver 与 HAP 资源闭合检查通过；主 agent 独立重建 unsigned HAP 成功，目标资源和 ArkTS bytes 与已验收截点一致。见 [独立重建](../artifacts/p1-batch15b-root-harmony-resources-rebuild-validation.json)。没有设备运行、OTA资源隔离或冲突保护结论。
- [x] 鸿蒙构建期模块资源冲突保护独立17/17、资源4/4、真实CLI及Root HAP重建22s184ms通过，见 [17文件冻结归档](../artifacts/p1-batch15b-root-harmony-build-assets-r1-validation.json)。只保护最终assets，不声称bundle/host-config同事务或OTA隔离。
- [x] iOS带明确LOCALTEST模拟器entitlement的默认关闭包，Root实际首次与停进程后冷启动均进入RN ModuleLab；Boot revision2→4、全程hostFailures0/hostPendingfalse。可信站点未配置时业务模块按预期阻断；见 [本地签名与运行归档](../artifacts/p1-batch15b-root-ios-signed-runtime-r1-validation.json)。无真机、正式签名或schema3 provider授权结论，重复RCTSwiftUI警告仍在。
- [x] Android typed attach经Root独立 **339/339，0 skip**（411.86秒）与完整Kotlin编译通过，350文件源码/真实class/证据归档见 [当前验收](../artifacts/p1-batch15b-root-android-typed-attach-r1-validation.json)。保持默认关闭，只提交原生元数据，不放行业务snapshot/Host。
- [x] 完整未改Android provider及两依赖已在API34五个独立App实际运行：10阶段、22命名断言通过，真实Keystore/HMAC/KeyInfo/OS锁、冷进程和丢key/换key/错误配置/未知alias拒绝有证据。Root逐项核验原始结果、源码/APK/UI身份与清理并归档393文件，见[验收报告](../artifacts/p1-batch15b-root-android-provider-appuid-r1-validation.json)及[范围文档](tasks/b15b-android-candidate-provider-appuid-probe-results.md)。上游proof明确synthetic、securityLevel0；没有真实P/R/源授权/Session提交或业务ready结论。测试包已卸载，独立5558已关闭。
- [x] iOS恢复原因展示Root独立 **20/20，0 skip**，真实UIKit三场景截图/控件已复核，见 [展示验收](../artifacts/p1-batch15b-root-ios-recovery-reason-r1-validation.json)。Boot核心和重试授权不变，UIKit快照为明确synthetic输入；该专项本身为probe，纳入主包的后续证据见下项。
- [x] iOS两处SwiftUI guard补丁已进入postinstall/Pods helper/生成器，Root独立16/16、0 skip；新完整Debug/Release双架构的6/4个Mach-O重扫后，三类均仅React.framework定义一次。Root严格本地签名、全部已安装81文件字节及三轮启动/冷Boot记录复核通过，236文件归档见[新包验收](../artifacts/p1-batch15b-root-ios-swiftui-r1-validation.json)。此新主包已包含上项Recovery展示修复；Debug成功需要已记录的官方缓存归一化，不等于默认干净缓存就绪，SwiftUI功能分支/真机未验。
- [x] C26历史分页Root独立 **47/47，0 skip**；真实HTTP/SQLite、505条记录、旧制品/发布/回滚选择器、切环境和过期重试通过，最终Chrome三图已复核。见 [分页验收](../artifacts/p1-batch15b-root-release-pagination-r1-validation.json)。采用高水位成员遍历，不是跨页可变值快照，也不是全历史服务端检索；没有变更既有生产服务或渠道。
- [x] C34通用模块工具与构建回执闭包已通过：Root相关60/60、0 skip；独立工程非demo模块双端真实Re.Pack构建、各50文件、manifest与类型检查通过；描述/图片/输出漂移拒绝，真实HTTP上传与sourcemap读回通过。见[完整记录](tasks/b15b-generic-module-closure.md)及[冻结归档](../artifacts/p1-batch15b-root-generic-module-closure-r1-validation.json)。宿主新模块运行、鸿蒙与完整C34仍待。
- [x] 通用模块受信Host A段已审合20文件，Root独立Node91 pass/2原生opt-in skip、React caller56/56、admission17/17及类型/lint通过。显式compiled允许表、完整发行集合/identity/入口、freshRealm与回执/CI绑定已接入，见[A段记录](tasks/b15b-generic-module-host-stage-a.md)。B/C及真实非demo设备运行尚未完成；后续变更需重建旧回执，不复用前一模块构建身份。
- [x] CI补齐控制台、mobile根入口/脚本与Harmony tooling的源码身份范围，Root独立72/72、0 skip；新范围实际全CI r4通过：Node881 pass/635 skip/0 fail，React45/31/8/25/8全通过，类型/lint通过，872份输入前后摘要一致并归档。见[范围说明](tasks/b15b-ci-source-scope.md)及[Root验收](../artifacts/p1-batch15b-root-ci-source-scope-r1-validation.json)。这是本地validate，不是已部署runner或签名发布；不覆盖后续SwiftUI改动。
- [x] 合并SwiftUI、Host A与Android existing-root修复后，实际完整CI r5再次通过：Node896 pass/636 skip/0 fail，React56/31/8/25/8及类型/lint通过；886份输入前后/回执摘要一致，907文件源码/证据归档见[当前CI截点](../artifacts/p1-batch15b-root-local-ci-r5-validation.json)。单独启用的existing-root主机模型1 suite/12 case和真实SDK完整Kotlin编译15秒也通过；真实P/R探针与业务授权另计，不把skip当完成。
- [ ] 三端设备矩阵、业务Session对真实Keystore/Keychain的完整接入、schema3 producer/confirmation/Host、C05原生投递和完整36C/8H仍未完成。
- [x] 早期unsigned包停在Recovery的问题已接续定位；带明确本地模拟器entitlement的默认关闭包已实际进入RN，恢复原因展示已单独验收并进入上述SwiftUI修复新主包。见[恢复原因记录](tasks/b15b-native-recovery-reason.md)。默认业务可信门禁仍保持，原生缓存安全初始化另片继续。

本轮早期分片记录（已由上述截点接续，保留原范围）：

- [x] Android 实际 Store/provider/P-R-C/WAL 发布组合独立回归 **251/251，0 skip**，日志 `artifacts/p1-batch15b-root-android-publication-251.log`。
- [x] 完整宿主 `:app:compileReleaseKotlin --offline` 成功，189 tasks（10 executed）；使用已有缓存，尚未生成或安装新 APK。
- [x] Android 280 文件源码、实际 class 和证据已归档，见 `artifacts/p1-batch15b-root-android-publication-r1-validation.json`。Keystore/KeyInfo/保护存储/Android Os 为显式测试模型；异常及新 JVM 不等同于断电或 SIGKILL。
- [x] iOS 正式 P/R 阶段校验补强独立回归 **58/58，0 skip**，BOUND/FINAL 必须使用正式记录；INTENT 的明确 R-temp 恢复路径保留。包含完整生产 TU 模拟器 SDK 编译，没有新链接 App 或真机 Keychain 结论。
- [x] iOS 48 文件归档与报告见 `artifacts/p1-batch15b-root-ios-formal-r1-validation.json`；历史104项证据保留，不与本次重复相加作为单次测试。
- [x] 公共 UI 核心实际 React caller **20/20**、资源 **3/3** 已独立验收；国际化实际 React/i18next caller 另 **3/3**，覆盖 en/fr 切换、完整字典及回退方向。国际化49文件归档见 `artifacts/p1-batch15b-root-ui-localization-r1-validation.json`。
- [x] iOS attach witness 真实编码容量探针：1MiB candidate 的封装样本1,869,370B、元数据3,809B；只证明编码容量，不证明业务 payload 合法或获得授权。
- [ ] Android 启动/Session gate、iOS typed attach 恢复实现继续开发；默认关闭，不虚报 schema3 业务或四域 ready。
- [x] UI 单列表布局与国际化25项回归、资源3项、实际宿主页面7项回归通过；App类型检查、改动范围lint和双端实际JS bundle构建通过。源码与产物见 `artifacts/p1-batch15b-root-ui-host-r1-validation.json`，尚未安装新App。
- [x] 统一验证/CI注册独立36/36、实际ui-lint计划步骤通过；真实子进程验证失败传播与后续零执行，见 `artifacts/p1-batch15b-root-ui-verification-registration-r1-validation.json`。完整当前统一检查待原生冻结，不表示真实CI部署通过。
- [x] Android/iOS 字体资源注册、许可证与原生资源图独立7/7通过；两个独立模拟器原生probe实际加载字体并截图，见 `artifacts/p1-batch15b-root-native-font-r1-validation.json`。这不是完整RN App或真机验收。
- [x] RN诊断页字体引用增量8/8页面回归、类型/lint及双端JS bundle通过，见 `artifacts/p1-batch15b-root-ui-font-consumer-r1-validation.json`；只用于独立Latin示例，不替换本地化/业务字体。
- [ ] 鸿蒙字体/图片正在接入；完整RN新包、设备小屏、大字号、键盘、RTL、焦点和读屏尚未验收。
- [ ] 新正式包、设备矩阵、完整 schema3 producer/confirmation/Host 及全部36C/8H仍未完成。

当前批次：B15b。最新验收以上方截点为准；默认关闭iOS包已有独立模拟器首次/冷启动RN运行证据，未替换既有正式验收包。主 agent 负责交叉审查、源码冻结和独立复跑，阶段汇报后继续推进。完整36C/8H尚未完成；历史分片不与后续回归重复累计。

当前派工（开发进行中，不表示整项能力已验收）：

| 负责人 | 当前交付目标 | 下一验收点 |
| --- | --- | --- |
| self_hosted_ci | C2 Stage7 有限独验与精确收尾；C3 新构建计划 | 修复后 UI/完整 Xcode-link plain/localtest 对照；独立 signing sidecar 绑定完整包与实际构建参数，设备另验 |
| release_diagnostic_restart | S2a 只读 provider/strict binding codec 已交独立 candidate | Root237 native/JCA+SDK复验与API审查；真实backend、S2b/IO/Session/WAL未实施 |
| ios_ci_gate | G73/S1 已独验；C3 signing 交叉审阅完成 | 完整link嵌入XML/DER与plain artifact分别核验，外置signing参数需额外收据；保持既有生产gate |
| 主 agent | CI r9、双端物理文件层与实际C证据已独验；继续交叉验收 | 精确审查新修复和平台方案、维护checklist；不改变正式Host/schema3信任 |

- [ ] 鸿蒙仍无在线设备或已下载模拟器镜像，设备验收未通过；可独立的双端与工具开发继续。
- [ ] 完整 schema3 reducer、四域 producer/confirmation、Host、新正式包与全部 C/H 门禁继续保留。

## 第一批分工

| 工作包 | 子 agent | 任务范围 | 独占修改范围 | 当前状态 | 主 agent 验收 |
| --- | --- | --- | --- | --- | --- |
| SDK 核心 | sdk_core | C03/C04/C06 平台无关部分 | packages/foundation-core、foundation-sdk；独立任务报告 | 局部验收通过 | 10 项核心测试、严格类型检查及双端诊断页运行通过；完整生命周期仍待开发 |
| 鸿蒙基线 | harmony_baseline | H01/H03 前置核验 | research/harmony；独立任务报告 | 前置核验完成 | 工具/npm/源码证据已复核；尚无设备构建运行验收 |
| 制品契约 | artifact_contracts | C17/C18 前置契约与校验 | packages/module-contracts；独立任务报告 | 工具层验收通过 | 24 项契约测试及四组真实制品通过；客户端安装/签名仍待开发 |
| 总控与集成 | 主 agent | 接口评审、看板、验证入口、宿主接入 | 根配置、tooling、apps、主文档 | 本批验收完成 | 统一 36 项测试及双端 Release 集成通过，下一批依赖已明确 |

目录边界减少并发覆盖，公共接口先评审再整合。每个 agent 完成后先进入“待验收”；主 agent 复验通过仅表示该工作包的覆盖范围通过，不自动完成所属整项 C/H 任务。

## 后续派工顺序

1. 核心 SDK、环境/会话/文件底层先行；鸿蒙版本兼容同期验证。
2. 网络原生桥接、图片加载、混合路由等分别按公共接口派工。
3. 制品构建/下载校验与扫码会话服务形成闭环，再推进正式更新和恢复。
4. 自部署控制面、灰度审计、可观测、自建 CI 和项目生成。
5. 按三端用例及真机矩阵验收；鸿蒙缺少环境或设备时记录真实阻断，继续其他可独立任务。

实际负责人使用上述 agent 标识，主 agent 负责跨包接口与整体验收。根 package、宿主入口和主状态文档统一由主 agent 维护。

## 验收规则

- 代码必须带可复现命令与有价值的异常用例，平台无关单测不能替代原生运行证据。
- 适配接口、未实现功能和支持的平台明确列出；不以 unsupported 掩盖首版必备缺口。
- 主 agent 复核失败路径、边界与依赖，再运行统一检查，必要时执行双端/鸿蒙构建或设备测试。
- 部署/发布/运行状态只依据真实结果；按需插件单独记录。

## 当前整体状态

Android/iOS基线、原生网络/图片/文件/安全存储、正式签名A+B组合和自部署控制面已分批取得运行证据。B9补应用信息/生命周期/账户存储/可信配置，B10补原生会话账本及显式配置恢复；实际状态以文末最新批次验收为准。鸿蒙有可信v4制品和新增禁用备份配置的构建证据，尚无设备运行。真实五域会话清理、正式模块kill接线、完整扫码/更新矩阵、CI及其余36C/8H门禁仍待，不按测试数量统计整项完成率。

## 本批验收证据

- [SDK 核心报告](tasks/sdk-core.md)、[制品契约报告](tasks/artifact-contracts.md)、[鸿蒙核验报告](../research/harmony/README.md)。
- [统一测试日志](../artifacts/foundation-verify.log)：36 项通过；[核心类型检查](../artifacts/p1-core-typecheck.log)与 [宿主类型检查](../artifacts/p1-typecheck.log)通过。
- [Android 运行截图](../artifacts/p1-android-runtime/android-screenshot.png)、[iOS 运行截图](../artifacts/p1-ios-runtime.png)，均显示 SDK core ready 和模块 A/B。
- [真实模块清单校验](../artifacts/p1-manifest-validation.log)：四组产物各 50 文件，平台、指纹、完整性检查通过。工程输入指纹不是签名或正式客户端兼容认证。

主 agent review 已要求取消入口私有化、迟到结果与跨 client 请求标识用例；修订后复测。当前 SDK transport 仅注入诊断调用，并非原生网络桥接。Foundation manifest 目前在构建工具执行，尚未接入 RN 下载/加载门禁。

鸿蒙候选 RNOH 0.84.4 peer RN 0.84.1，当前 A/I RN 0.84.0 不直接视为匹配；DevEco/SDK 已读取，hdc 无在线目标。下一批先完成环境/文件/会话公共契约和鸿蒙最小构建验证，不静默扩大 npm peer 兼容范围。

## 第二批分工与验收

| 工作包 | 实际负责人 | 范围 | 主验收结果 | 仍待完成 |
| --- | --- | --- | --- | --- |
| 环境与会话 | sdk_core | C07/C10 共享核心 | 13 项测试、类型检查；刷新失败失效修订通过 | 真实安全存储、重启恢复、环境切换协调及状态订阅 |
| 网络 SDK | artifact_contracts | C11 请求策略与 fetch adapter | 22 项本包测试；双端 HTTP 成功/超时页面实测 | 自定义原生桥接、上传下载、网络状态/TLS分类/重定向等专项 |
| 文件服务 | 主 agent | C08 接口、配额/隔离/提交与 Node adapter | 9 项真实磁盘测试、严格类型检查 | 三端文件 adapter、跨进程/崩溃恢复与正式安装 |
| 会话网络集成 | 主 agent | 真正 SessionManager 与 NetworkClient adapter | 2 项真实 HTTP 联调通过 | 原生安全存储及业务认证 provider |
| 鸿蒙最小宿主 | harmony_baseline | H02 独立 ArkTS/RNOH 工程 | Debug 无签名 HAP、两 ABI 库与内置 bundle 校验通过 | 签名、设备安装运行、生命周期、双模块及 SDK 适配 |
| 宿主集成与总回归 | 主 agent | 内部诊断服务/页面、接口 review | 累计 82 项测试；双端 Release、类型与修改源码 Lint 通过 | 三端完整验收未完成 |

证据：[环境会话报告](tasks/environment-session.md)、[网络报告](tasks/network-sdk.md)、[文件报告](tasks/file-service.md)、[鸿蒙宿主报告](tasks/harmony-host.md)。

[累计测试日志](../artifacts/p1-batch2-foundation-verify.log)、[Android 运行截图](../artifacts/p1-batch2-android-runtime/android-screenshot.png)、[iOS 运行截图](../artifacts/p1-batch2-ios-runtime.png)、[主验收 HAP 结果](../artifacts/harmony-h02-main-validation.json)。

主 review 修正：刷新失败不得保留旧授权；RN AbortSignal 缺少 reason 时仍需记录准确 timeout/cancelled 终态；账户切换取消旧请求，退出后的新认证请求拒绝为 auth。SDK核心/Node测试不能代替真实安全存储或原生网络桥接。

内部诊断服务为 127.0.0.1:9200，Android reverse 已配置；服务用于开发验收，不是业务后端或自部署发布控制面。HAP 是 API24 Beta1 工具链的实验构建，不代表稳定发行或设备支持。

后续优先：原生文件/安全存储 adapter、原生网络桥接、混合路由和图片加载；鸿蒙继续依赖与双模块运行适配。每批结束统一以 checklist 回报已验收成果与未完成范围。

## 第三批分工与验收

| 工作包 | 负责人 | 本批已验收成果 | 未完成范围 |
| --- | --- | --- | --- |
| 原生网络桥接 | artifact_contracts；主 agent 注册/集成 | Android OkHttp、iOS URLSession，request/cancel/cancelScope；双端 Release HTTP、timeout、302不跟随、响应超限拒绝通过 | 上传下载、TLS细分类、全面原生故障/真机覆盖、鸿蒙 provider |
| 原生小文件服务 | 主 agent | Kotlin/ObjC桥接、受控目录、最多1MiB、原子提交；双端写/读回通过 | 大文件句柄、跨进程/journal/fsync、原生安全存储、鸿蒙 adapter |
| 公共图片加载 | sdk_core；主 agent 集成 | FoundationImage占位/失败/重试、尺寸与过期回调隔离；公共HTTP图片双端真实显示 | 私有鉴权缓存、统一清理、文件图片、大图/列表性能及鸿蒙 |
| 鸿蒙双模块构建 | harmony_baseline；主 agent 制品复验 | base+A+B独立Metro产物；无重复定义/缺失依赖；unsignedHAP内字节一致 | 设备执行、图片资源、独立升级/恢复；不是Re.Pack/Federation验收 |
| 整体验收 | 主 agent | 累计105项测试、类型检查与修改源码Lint通过；双端Release重新构建运行 | 全平台首版仍未完成 |

证据：[原生网络报告](tasks/native-network.md)、[原生文件报告](tasks/native-files.md)、[图片报告](tasks/image-loader.md)、[鸿蒙拆包报告](tasks/harmony-modules.md)。

[累计测试日志](../artifacts/p1-batch3-foundation-verify.log)、[Android最终截图](../artifacts/p1-batch3-android-runtime/android-screenshot.png)、[iOS最终截图](../artifacts/p1-batch3-ios-runtime.png)、[鸿蒙图检查](../artifacts/harmony-h04-main-graph.log)、[鸿蒙HAP校验](../artifacts/harmony-h04-main-hap.json)。

主 review 补强：原生非连接错误不被当作 connection 重试；iOS迟到回调检查原生task对象身份；协议布尔值拒绝；图片组件/预加载拒绝URI内嵌凭证和不支持协议。工程runtime指纹增加手写原生代码输入，四组真实模块清单重新生成并校验，仍仅build-inputs，不是签名/客户端正式兼容认证。

后续重点：混合路由/深链、Keychain/Keystore安全存储、扫码会话与下载/安装公共链路。图片私有缓存及正式升级继续显式保留缺口。每批结果使用checklist，完成项按已验收范围填写。

## 第四批分工与验收

| 工作包 | 负责人 | 已实现及证据 | 仍未完成 |
| --- | --- | --- | --- |
| 模块安装与执行 C19/C24 | sdk_core；主agent原生文件/宿主接入 | Native/Node storage、完整文件流下载、原生size/SHA256/P256、portable兼容校验、目录提交、candidate/current/previous、健康确认；双端真实本地Re.Pack模块挂载 | 坏安装隔离修复、签名轮换元数据替换、组合原子发布、残留stage/跨进程事务及完整崩溃恢复矩阵 |
| 原生安全与下载 C09/C12/C18 | artifact_contracts；主agent注册 | Keystore AES-GCM/Keychain读写删除、原生验签/摘要、512MiB受限流式下载；双端实际验收 | 上传、原生中途进度、重启凭证/迁移/锁屏/密钥异常及真机矩阵 |
| 扫码会话共享层 C20/C21/C23 | sdk_core；主agent服务 | DebugSessionController可信origin/期限/SDK/模块route/去重/取消/隔离；Node24 SQLite API、二维码PNG像素实际解码、创建撤销与重启保持，真实HTTP安装联调 | 相机、系统扫码入口/原生深链、移动服务会话闭环、实际reload/退出、dev-server与Fast Refresh |
| 混合路由 C05 | artifact_contracts | 18个共享层用户路径用例：registry/schema、登录/模块门禁队列、scope代次、深链来源去重、结果回传与逻辑返回栈 | 三端真实navigation open/close及系统链接adapter |
| 鸿蒙SDK H06 | harmony_baseline；主agent复核制品 | ArkTS+C++注册network/files/security；流式下载、P256/摘要接口、目录元数据、HUKS非导出AES256-GCM与64KiB凭证；最终HAP构建/解包通过 | 缺设备或可用模拟器镜像；锁屏/重启/篡改和实际下载/验签/执行未运行；网络要求API23+，旧Asset迁移未实现 |
| 整体验收与工程修正 | 主agent | 累计172项测试、app严格tsc与修改源码Lint；双端Release；实际失败追踪与修正 | 完整36项C/8项H及发布平台/CI尚未全完成 |

工作包报告：[安装与本地运行](tasks/module-installation.md)、[安全存储](../packages/foundation-security/README.md)、[调试会话](tasks/debug-session.md)、[自部署API](../services/debug-api/README.md)、[混合路由](tasks/mixed-routing.md)、[鸿蒙SDK](tasks/harmony-sdk.md)。

证据：[172项统一测试](../artifacts/p1-batch4-foundation-verify.log)、[Android Release](../artifacts/p1-batch4-android-release.log)、[iOS已签名模拟器Release](../artifacts/p1-batch4-ios-release-signed.log)、[Android页面/View树](../artifacts/p1-batch4-android-runtime/android-uiautomator.xml)、[iOS页面](../artifacts/p1-batch4-ios-runtime.png)、[鸿蒙最终HAP检查](../research/harmony/h06-huks-hap.json)。模拟器ad-hoc测试身份不替代真实设备/商店签名。

离线实测：关闭9100模块服务和9200诊断/envelope服务（curl均exit7），两端终止旧进程后启动。模块A仍`local-executed · healthy · cached`，安全存储读写删除和签名篡改拒绝继续通过；模块B未走安装流程，明确显示不可达兜底。证据：[Android离线View树](../artifacts/p1-batch4-android-offline/android-uiautomator.xml)、[iOS离线截图](../artifacts/p1-batch4-ios-offline.png)。这里证明下载模块的本地执行和重启路径，不宣称整个App离线、组合版本升级或原生崩溃恢复已验收。公共图片缓存由平台管理，离线结果不承诺一致。

验收发现与修正：

- Re.Pack真实文件`__federation_expose_App.chunk.bundle`首位下划线必须被受控文件路径允许；标识/namespace规则保持严格。
- Android SELinux拒绝hardlink，发布改为JNI内核renameat2(RENAME_NOREPLACE)；不支持时明确失败，无copy或覆盖备用路径。Files目录安装同样使用它。runtime输入增加JNI/CMake。
- iOS未签名模拟器包Keychain报-34018；Xcode嵌入本地entitlement并ad-hoc签名后真实读写删除通过，不使用明文存储。readText缺失值明确NSNull，避免桥接undefined被误作JSON。
- Gradle默认未跟踪JSON及工程外SDK源码，补入bundle inputs，防止旧JS错误复用。诊断签名按平台复用，cache以诊断公钥摘要隔离；正式坏安装修复仍欠缺，不能以测试隔离替代C24。
- Re.Pack实际PrefetchPlugin使用`prefetch:///`容器占位引用；精确按选中模块/清单映射，清单外脚本仍拒绝。健康确认来自真实模块mount回调和identity，不接受UnavailableModule兜底。
- 本地Python HTTP1.0测试服务触发下载前EOF；改Node流式服务，客户端继续禁止自动重发，不隐藏连接错误。

下一阶段：真实相机扫码/深链及调试退出重载、三端混合路由、坏安装隔离与正式更新组合、自部署制品/渠道/RBAC/灰度控制面、完整可观测与自建CI。图片私有缓存、全生命周期和插件权限等基础任务仍在总清单；不缩小为“只完成多bundle”。

## 第五批分工与验收

本批继续推进完整基座，完成范围按代码、构建和运行分别记录，C/H整项不因局部通过结项。

- [x] C08/C19/C24 安装事务共享层：OS锁入口、journal/quarantine修复、完整库存检查、同内容签名元数据替换和启动恢复；新增故障/真实跨进程锁测试通过。
- [x] C25 共享启动账本：每次launch记录generation，健康确认必须匹配generation；候选失败回退，当前制品连续3次失败阻断并回退previous。这里不是原生崩溃监控整项验收。
- [x] Android/iOS Files实现真实OS排他锁、枚举、journal和quarantine双向移动；模拟器取得锁→竞争被拒→释放后重取通过。
- [x] Android CameraX/ZXing、iOS AVFoundation扫码及原生RN重载桥接，scope取消/后台/超时和内部宿主门禁已实现；6项共享adapter测试通过、双端Release构建通过。
- [x] Android真实系统深链→会话校验→安全存储暂存→原生RN重载→签名模块安装→本地执行→mount健康确认通过。相同进程PID 2369，JS boot从3到4；最终页面`Debug session: active`。active只在模块identity及markHealthy完成后设置。
- [x] Android默认发行配置实际运行`internal:false · camera:false · reload:false`、`Debug session: disabled`；内部Release须显式`-PfoundationInternalHost=true`。
- [x] 实际RN URL解析回归：RN0.84默认自定义scheme hostname为空，入口最早安装`react-native-url-polyfill@4.0.0`；4项直接加载实际安装源码的安全语义回归通过。
- [x] 鸿蒙扫码、内部重载、文件OS锁、公共/账户私有图片provider及持久LRU/TTL实现；公共128MiB/7天，每账户64MiB/24小时；同源策略测试和双ABI无签名HAP构建/解包校验通过。
- [x] 累计193项统一自动测试、app严格TS和修改源码Lint通过。鸿蒙图片同源策略另行运行，未混计为设备测试。
- [ ] 相机实际QR输入识别、拒权/后台/取消运行矩阵；iOS系统打开确认后的完整调试闭环；Android/iOS退出、会话切换、撤销和到期后的设备运行验证。
- [ ] 鸿蒙设备扫码/图片/锁/重载执行。最新hdc无设备；HAP没有签名，不能据此宣称H06/H07完成。
- [ ] 正式组合激活、原生启动失败恢复、三端完整安装/回退、私有图片A/I、上传进度、路由/生命周期/权限及其余C01—C36门禁。

分工：sdk_core交付安装修复及原生调试适配；artifact_contracts初始扫码代码因模型容量中断，由sdk_core和主agent接管；harmony_baseline交付鸿蒙原生能力；主agent完成双端注册、宿主会话整合和验收。

证据：[193项统一回归](../artifacts/p1-batch5-foundation-verify.log)、[Android内部Release](../artifacts/p1-batch5-android-release.log)、[iOS模拟器Release](../artifacts/p1-batch5-ios-release.log)、[Androidactive View树](../artifacts/p1-batch5-android-active.xml)、[Android默认发行门禁](../artifacts/p1-batch5-android-public.xml)、[鸿蒙策略测试](../artifacts/p1-batch5-harmony-image-policy.log)、[鸿蒙构建](../artifacts/p1-batch5-harmony-image-build.log)、[鸿蒙制品核验](../artifacts/p1-batch5-harmony-hap.json)。工作包：[原生调试](tasks/native-debug.md)、[模块安装](tasks/module-installation.md)、[鸿蒙图片/扫码](tasks/harmony-ui.md)。

实测修正：polyfill改变宿主build-inputs runtime，旧9300会话必须重新生成，不能跳过host匹配。宿主显示脱敏失败阶段，不显示QR/token；服务重启后一次连接失败由显式重试成功，未隐藏错误或自动重放。iOS模拟器仍停在系统“打开”确认，当前缺少可用Simulator GUI操作面，完整流程保持待验收。相机存在/扫码API可调用不是相机识别通过。

## 第六批分工与验收

| 工作包 | 实际负责人 | 范围及当前状态 |
| --- | --- | --- |
| C26/C27/C28自部署发布控制面 | release_control；主agent接管验收 | Node24/SQLite、流式制品及验签、不可变组合、渠道CAS/幂等、稳定灰度/停止/回滚、环境RBAC/短期授权/审计；10项真实HTTP测试通过，三端消费/S3/实际容器部署仍待 |
| C26管理台 | sdk_core；主agent浏览器验收 | 原生Web ESM、同源代理、内存Bearer、模块/上传/制品门禁/发布/渠道/审计；6项测试及真实IAB登录/环境权限/已发布组合/渠道读取通过。应用和凭证管理等缺口见task报告 |
| C31统一日志 | sdk_core；主agent双端宿主接入 | 20项共享/原生存储adapter测试；Android实际页面及iOS实际文件记录1→2，进程重启保留脱敏队列；离线probe保留。真实设备上报/全宿主事件及三端native日志仍待 |
| C32接收与符号 | sdk_core；主agent回归 | 自部署SQLite ACK/授权/再次脱敏、不可变符号/崩溃归档、真实JS source-map定位；8项HTTP/持久恢复测试通过。三端native捕获/原生符号定位/容器部署仍待 |
| H07鸿蒙本地更新adapter | harmony_baseline；主agent制品复核 | shared base真实接controller、扫码/粘贴/退出、新realm HUKS计划及generation/TTL恢复、A/B真实ready后确认健康；真实RNOH文件provider/HAP构建和两个契约测试通过。可信host配置默认disabled，真实fixture及设备执行仍待 |

本批checklist：

- [x] 发布服务/API、管理台、日志持久层和符号服务代码落盘，累计241项统一测试全部通过；app TS、修改源码Lint和新增SDK严格类型检查通过。
- [x] 使用现有真实签名Re.Pack模块A，流式上传所有文件→完整提交→记录已有模拟器证据→创建/校验/发布组合→development/internal渠道100%推广。这里没有生产发布或三端consumer验收。
- [x] 真正浏览器登录及权限失败/环境切换/组合/渠道读取通过；修复默认fetch错误receiver、403持续loading、旧scope错误覆盖等实际问题。
- [x] Android/iOS日志probe原生持久化和进程重启保留通过。probe sink故意返回离线，仅证明保留，不证明真实移动上报。
- [x] 审查发现Native修复库存遍历起始路径重复，修为walk('')；新增4项真实FS/OS锁回归修前4fail→修后4pass，覆盖extra-only、脏stage和quarantine恢复。双端及鸿蒙共享base重新构建。
- [x] 服务端口整合：debug联调9300、telemetry9400、release9500、console9600，避免发布/日志默认端口相撞。
- [ ] Harmony真实可信fixture/内部配置启用、设备执行；相机/退出/iOS系统确认等第五批运行缺口继续保留。
- [ ] 三端正式组合选择/授权下载/原子激活/健康回执→灰度停止/回滚消费闭环，S3 provider、CI、运维演练、其余C/H完整门禁。

证据：[241项统一回归](../artifacts/p1-batch6-foundation-verify.log)、[真实RN制品服务发布](../artifacts/p1-batch6-real-artifact-publication.json)、[管理台浏览器截图](../artifacts/p1-batch6-release-console.png)、[Android原生日志](../artifacts/p1-batch6-android.xml)、[Android重启](../artifacts/p1-batch6-android-restart.xml)、[iOS原生日志](../artifacts/p1-batch6-ios-observability.json)、[iOS重启](../artifacts/p1-batch6-ios-observability-restart.json)、[库存修复前](../artifacts/p1-batch6-native-inventory-red.log)、[修复后](../artifacts/p1-batch6-native-inventory-green.log)、[Android构建](../artifacts/p1-batch6-android-release.log)、[iOS构建](../artifacts/p1-batch6-ios-release.log)、[鸿蒙HAP复核](../artifacts/p1-batch6-harmony-hap.json)。

报告：[发布服务](tasks/release-control.md)、[管理台](tasks/release-console.md)、[日志](tasks/observability.md)、[符号接收](tasks/telemetry-service.md)、[鸿蒙恢复](tasks/harmony-update.md)。完整目标仍为总清单全部核心能力交付；未因测试数量或服务首批完成而结项。

## 第七批分工与验收

主agent持续整合与验收；sdk_core负责detached安装、组合状态机、原生CAS/下载适配，platform_ops负责S3接线与管理台，harmony_baseline负责HUKS状态MAC及可信fixture。累计自动测试 **288/288通过**，Android/iOS内部Release构建、app严格TS、新增SDK严格TS和修改源码Lint通过。

- [x] C24/C27共享发布消费：严格决策与独立release/module验签、完整模块集合/依赖校验、generation水位、全部安装后单CAS candidate、fresh realm启动ticket、整体健康确认。失败/取消/竞争/离线/篡改等19项共享及adapter测试通过；这不是三端整项完成。
- [x] C19 detached安装：不读写旧激活指针，内容与签名元数据独立复用/修复；启动完整库存拒绝额外文件/目录。模块runtime36项测试通过。
- [x] Android/iOS原生HMAC、每实例一次realm领取与真实OS锁/CAS接线；原生secret不返回JS，scope和payload篡改拒绝。双端存量probe跨进程可验、CAS revision递增，竞争只有一个成功。
- [x] 双端真实release-api→签名A+B组合→短期授权query下载→完整本地校验→Re.Pack两个模块实际mount→组合current→服务健康回执。Android/iOS服务端聚合均generation1/healthy，页面`modules:2 · report:acknowledged`。内部simulator gate只是测试设置，不是独立真机门禁。
- [x] 真实关闭9500发布与9501测试凭证监听，curl均exit7；两端终止旧进程后启动仍`healthy · modules:2 · offline · report:pending`，current保留且launching清空。修复诊断进程无监听自动退出，第二次同PID关闭/重开通过。离线健康回执尚无可靠持久重试。
- [x] C26/C35 S3适配接入实际发布API与CLI：remote全量校验后登记、partial失败重启重试、短grant/撤销/篡改/缺失拒绝、完成后purge本地payload、location pin和credential-file轮换。25项真实HTTP/SQLite/子进程测试通过；mock对象服务不是厂商存储部署。
- [x] 管理台应用初始化/创建、环境凭证角色/TTL/权限收窄/撤销、秘密内存清理，上传状态/继续缺失文件/重试完成/取消。12项测试通过，包含真实API驱动DOM；主agent真实浏览器验证环境403/成功切换、凭证界面和双端健康统计。未通过真实浏览器签发/clipboard/filepicker全流程，后端列表无真实分页合同。
- [x] H07可信fixture：真实base+A+B/全资源签名、真实RNOH/HAR/SDK/代码baseline、两轮Metro固定点、HUKS state MAC；内部unsignedHAP构建及精确解包通过，默认配置恢复disabled。9100和9300已接入鸿蒙签名清单/会话模板；独立验签和五类篡改拒绝通过。
- [ ] C24/C25/C27三端正式配置/credential provider、原生JS前启动账本、crash/健康超时与恢复入口、设备灰度停止/回滚、数据兼容、健康回执队列。
- [ ] 真实S3发行版/容器/TLS与备份恢复/密钥撤销演练、完整CI与生成器；相机识别/退出/iOS系统确认、私有图片A/I、上传进度、混合路由/权限/UI/生命周期及其它C/H核心门禁继续在总清单。
- [ ] 鸿蒙设备运行；hdc仍无设备。iOS模拟器系统“在Boilerplate中打开”弹窗仍存在，不影响本批native文件/组合代码执行，但交互调试尚未通过。

证据：[288项统一回归](../artifacts/p1-batch7-foundation-verify.log)、[双端发布组合](../artifacts/p1-batch7-real-artifact-publication.json)、[真实健康聚合](../artifacts/p1-batch7-mobile-health.json)、[Android在线](../artifacts/p1-batch7-android-online/android-uiautomator.xml)、[Android离线](../artifacts/p1-batch7-android-offline/android-uiautomator.xml)、[iOS在线](../artifacts/p1-batch7-ios-online.png)、[iOS离线及HMAC/CAS](../artifacts/p1-batch7-ios-offline.png)、[凭证界面](../artifacts/p1-batch7-console-credentials.png)、[管理台双端健康](../artifacts/p1-batch7-console-health.png)、[Android构建](../artifacts/p1-batch7-android-release.log)、[iOS构建](../artifacts/p1-batch7-ios-release.log)、[HAP/可信fixture](../apps/harmony/.debug-fixture-v1/report.json)。

工作包：[原生组合消费](tasks/native-release-consumer.md)、[共享runtime](tasks/release-runtime.md)、[模块安装](tasks/module-installation.md)、[S3](tasks/s3-storage.md)、[管理台](tasks/release-console.md)、[鸿蒙更新](tasks/harmony-update.md)。完整36C/8H目标保持未完成，不因本批局部闭环而结项。

## 第八批分工与验收

2026-10-14。sdk_core负责流式上传/进度/TLS及内部聚焦入口；platform_ops负责账户图片producer/cache/token view及剩余36C/8H审计；harmony_baseline负责鸿蒙流式能力/v3制品和双端原生reload/安装标记修复；主agent负责A/I启动账本、宿主整合、独立审查修复和实际模拟器验收。完整总清单范围未缩减。

- [x] C12 Android/iOS受控句柄raw/multipart流式上传、真实进度、摘要/大小预校验、取消、响应上限及TLS分类实现；双端完整Release编译安装通过。每端实际22项探针通过，原生私有快照目录均无残留。不是后台续传或三端完整网络状态验收。
- [x] C13 双端public/private账户隔离、磁盘缓存、memory-only/no-store、取消与token view接入；每端18行producer诊断（首次cache miss为观察项）及五类实际图像显示通过。旧A token显示灰底、404预期error。两端终止进程后，在任何新图片下载前cache-only实际回报disk。
- [x] 图片4MP同key refresh旧租约失效、四张不同4MP的cache/lease不超过32MiB、4请求并发/第五busy/取消drain和24尺寸循环通过。Android保留OS PSS/RSS文件；内部缓存预算不是整体进程RSS门槛，真实列表/原生页/两业务模块/机型性能仍待。
- [x] 修复实际JS preinit fatal：同名FoundationImageView注册集中到单一导出。真实并发预览暴露第五张busy失败，补120/240ms有界重试及退出/换源/账户取消；8项实际组件renderer回归通过，双端最终截图五图loaded。宿主补opaque背景及根布局。
- [x] C03/C25 A/I原生JS前sealed启动账本、独立HMAC key、OS锁/fsync/原子写、boot epoch/旧实例拒绝、15秒native单调期限与JS绝对期限、binary更新保留release失败和显式retry实现。连续三次JS前终止后实际纯原生恢复；retry复位宿主失败并恢复；key保留但state文件移走时恢复页禁用retry，恢复原签名文件后启动正常。故障是内部未完成启动注入，不是native crash stack捕获。
- [x] 独立审查修复缺文件静默fresh、迟到健康、binary更新清空release失败和内部reload前缺守卫。Android系统会自动重启被终止的前台Activity，实际OS日志记录三次死亡/四次启动；验收按真实进程尝试计数。FoundationDebug.reload守卫已编译，DevMenu等独立入口及reload故障运行矩阵仍待。
- [x] 修复iOS工程实际Swift入口引用旧模板，PBX指向受控AppDelegate并删除未编译重复模板。进一步实测发现升级data容器UUID变化，按路径选key会失效；改受保护稳定installation marker，旧namespace仅在真实HMAC验签后迁移。保留原数据更新成功，第二次实际install容器74CF…→71BA…，marker摘要不变、revision17→19、host健康。非空release黑名单/备份恢复/卸载重装完整矩阵未验。
- [x] 正式签名A+B组合回归：内部测试渠道通过真实CAS提升generation1→2，保留本地防回退水位，不删除旧组合状态；两端实际消费同一新release，服务端healthy/generation2、原生hostPending=false/releasePending=null、组合launching=null。测试host配置默认恢复disabled，编译的内部验收包保留测试配置。
- [x] 鸿蒙C12 native流式库/curl+MbedTLS+CA及C25 HUKS启动账本/ArkTS恢复入口实现，实际两ABI无签名HAP及v3全库存/签名核验通过。主机同源契约与HTTPS探针不能作为Harmony设备证据。
- [x] 累计308/308统一自动回归、独立图片组件8/8、app严格TS与修改源码Lint通过；A/I最终Release构建通过。第九批审计覆盖36C/8H与15个具体工作包，无整项按数量结项。
- [ ] C25全局reload、native健康过期/阻塞与非空失败历史升级实际矩阵、shared健康与native ACK跨存储事务、完整crash捕获/回退/数据兼容/回执队列。
- [ ] C04生命周期、C07原生信息、C09普通KV/迁移、C10统一会话恢复和Query/image清理、网络状态、原生图片页/性能、混合路由/UI/RTL/权限、可信远程配置与binary升级引导、CI/生成器/实际运维及其余完整C/H门禁。
- [ ] Harmony签名设备执行及三端真机矩阵；hdc仍无目标。iOS旧系统打开弹窗通过模拟器重启清除，本批截图可见宿主内容；相机真实QR输入、完整会话交互等C23门禁尚未因此解除。

证据：[统一回归](../artifacts/p1-batch8-foundation-verify.log)、[组件回归](../artifacts/p1-batch8-image-component-test.log)、[Android上传](../artifacts/p1-batch8-android-transfer/report.json)、[iOS上传](../artifacts/p1-batch8-ios-transfer/report.json)、[上传快照检查](../artifacts/p1-batch8-upload-cleanup.json)、[Android图片](../artifacts/p1-batch8-android-images/screen.png)、[iOS图片](../artifacts/p1-batch8-ios-images/screen.png)、[Android冷缓存](../artifacts/p1-batch8-android-images-cold/report.json)、[iOS冷缓存](../artifacts/p1-batch8-ios-images-cold/report.json)、[Android恢复](../artifacts/p1-batch8-android-boot/report.json)、[iOS恢复](../artifacts/p1-batch8-ios-boot/report.json)、[iOS升级](../artifacts/p1-batch8-ios-marker-upgrade.json)、[组合健康](../artifacts/p1-batch8-mobile-health.json)、[native ACK](../artifacts/p1-batch8-native-combo-ack.json)、[Android构建](../artifacts/p1-batch8-android-release.log)、[iOS构建](../artifacts/p1-batch8-ios-release.log)、[鸿蒙v3](../apps/harmony/.debug-fixture-v3/report.json)。

报告：[流式网络](tasks/native-network.md)、[图片](tasks/image-loader.md)、[原生启动账本](tasks/native-boot-ledger.md)、[鸿蒙](tasks/harmony-sdk.md)、[下一批全量差距](tasks/batch9-gap-audit.md)。本批可复跑工具为`accept-mobile-diagnostics.mjs`与`accept-native-boot.mjs`，均为内部宿主CLI，不模拟UI操作或写死通过。

## 第九批接续派工

第八批验收截点已保存于[验证快照](../artifacts/p1-batch8-validation.json)，随后新增源码属于第九批，不能使用第八批APK/日志为新provider授予已验收状态。Root继续承担注册、宿主整合及最终运行验收。

| 工作包 | 负责人 | 当前成果与下一步 |
| --- | --- | --- |
| B9-02 / C07 原生应用信息与安装身份 | harmony_baseline；Root接线 | A/I新provider及共享adapter已冻结，Android编译、iOS语法检查、3项契约/TS通过；未注册/链接/设备验收，见[报告](tasks/app-info.md) |
| B9-03 / C09 账户普通存储 | sdk_core；Root接线 | scope隔离/迁移/CAS/备份/epoch清理首批实现冻结，9项真实FS/跨进程及TS通过；三端绑定与进程重启门禁仍待，见[报告](tasks/scoped-storage.md) |
| B9-01 / C04 生命周期 | harmony_baseline；Root接线 | A/I事件provider与共享协调层首批冻结，5项故障/序号/隔离测试、TS、Android编译/iOS语法检查通过；未注册/运行，Root后续绑定App/页面/模块及network/image资源，见[报告](tasks/lifecycle.md) |
| B9-05 / C10 安全会话恢复 | sdk_core | 已接续开发有界安全store、在线auth验证、恢复/TTL/会话事件和清理hooks；晚到写/清理失败必须fail closed |
| B9-12 / B9-13 / C29 可信配置 | platform_ops | 开发中：自部署SQLite签名配置服务与scope/revision/TTL/离线kill策略客户端，Root后续模块入口/原生缓存整合 |

这些是接续工作状态，未将C07/C09或其它整项提前结项；完整36C/8H及第八批剩余运行门禁仍按原清单推进。

## 第九批分工与验收

2026-10-14。Root负责双端原生注册、真实iOS编译目标、必需启动任务/HostContext、资源接线、独立审查及模拟器验收；harmony_baseline交付A/I应用信息/生命周期及鸿蒙host services/v4；sdk_core交付普通存储/会话首批核心和诊断页；platform_ops交付自部署配置服务/client/native缓存并独立安全审查。验收截点保存在[验证快照](../artifacts/p1-batch9-validation.json)，后续B10新增源码不能使用本批二进制授予端上验收状态。

- [x] C07 A/I FoundationAppInfo实际注册/链接，启动必需任务完成后才发布HostContext及native host健康。实际包名、1.0/构建1、Android14/API34、iOS26.5、locale/timeZone/屏幕快照来自原生；runtime/capabilities来自可信构建。安装ID在独立不备份私有目录；两端冷启动摘要不变。Android screen采用Resources显示区域，不将其高度当作wm物理屏幕高度。环境切换及完整安装/备份故障矩阵仍待。
- [x] C09 ScopedStorage v2接真实NativeFiles/OS锁：两模块同key及不同账户隔离、同revision两竞争者仅一CAS成功、原子schema迁移、旧schema拒绝、备份恢复、清理旧account epoch和幂等resume不清新数据，两端各22项core检查通过。跨进程计数0→1。独立审查修复清理失败不能resume、无关坏文件阻断、丢失模块文件重建revision0等缺口，13项真实FS/锁/独立进程回归通过。普通KV不保存凭证。
- [x] C04 A/I Lifecycle原生事件及宿主协调层接线。初始后台策略、订阅同步throw关闭、释放后scope闭包移除3项先红后绿，共11项共享回归通过。两端各100次真实OS前后台往返/200个转换通过，同进程/realm、序号递增；ring只保留最近100观察，不以ring长度伪造次数。
- [x] 原生网络/图片资源隔离：两组不同scope，dispose A或隐藏A实际取消A任务，B网络及图片均继续完成；真实后台事件取消30秒native请求，两端E_CANCELLED且native cancel accepted=1。Android系统RUNNING_LOW通知也取消新准备任务。首次低内存观察时请求已经正常完成，单独留档后重新准备请求才取得取消证据；iOS低内存运行仍待。诊断scope不替代实际两个业务bundle/原生页面的完整生命周期门禁。
- [x] C29 自部署Node24/SQLite配置API、P256签名/不可变声明/配置revision/CAS/RBAC/TTL/审计、可信client和原生OS锁缓存接入。短期reader token仅内存，compiled trust及端点不允许远程修改。源fixture已恢复enabled:false；编译的内部验收包保留enabled:true。
- [x] 配置独立审查发现并修复P1：单个旧合法sealed文件可跨进程恢复旧策略。缓存现需安装域独立secure enrollment及version/revision floor；floor先提交、文件再原子写，缺失/回退/不一致fail closed。双端真实Keystore/Keychain+MAC/P256：revision1→2禁A仍允许B、关闭9800/9801（实际curl exit7）后冷启动cached保留策略、全文件回放rev1时storage-error/受管A+B关闭而recovery保留，恢复原rev2文件后可继续消费更高签名revision。未删除secure floor或重置兼容水位来过测。
- [x] 双端实际短TTL revision3到期后所有受管入口关闭、保护recovery；真实CAS发布revision4后恢复A/B，服务进程/SQLite重启后compiled trust仍验证新响应。这里验证isModuleEnabled策略输出，页面明确policy only，不冒称真正两个RN模块入口/运行实例已受配置控制。
- [x] 鸿蒙FoundationAppInfo/FoundationLifecycle经真实ArkTS/C++注册、双Ability前后台/低内存hook、共享base adapter接线。v4将新增native/共享源码纳入实际指纹，两轮固定点、全库存/独立签名/五类篡改拒绝、双ABI无签名HAP/解包trust与base/A/B字节核验通过；v3历史保留，默认配置disabled。hdc仍无设备；Harmony备份排除政策未完成，不声称与A/I安装ID策略等价。
- [x] B9截点累计381/381统一自动回归、app严格TS及修改源码ESLint通过，A/I初次与最终完整Release构建/安装通过。已记录两次编译APK/iOS二进制/JS摘要，截图实见host22/22和config fresh revision4。自动测试包括注入和真实主机路径，不是381个设备用例。
- [ ] C10旧single-process恢复核心仅19项共享测试，未接生产原生fencing。独立审查确认cleanup先于持久tombstone会使新realm恢复旧token，WeakMap不能保护另一进程；已落[原生会话v2任务](tasks/session-native-fencing.md)，作为B10必要开发，不能以在线validate或安全存储存在解除门禁。
- [ ] C29 floor/file故障间隙当前阻断，需要显式在线受信恢复API与实际恢复入口；正式ReleaseHost/router/模块运行实例的kill接线、模块整体健康合同、环境事务、Harmony等完整能力仍待。恢复原准确文件是本批可逆故障回收，不是交付自动repair API。
- [ ] C03完整启动注册表、C04全部reload/原生页/业务bundle资源矩阵、C07环境事务、C09杀进程迁移/低盘/完整平台故障、C10所有清理hooks和原生gate、网络状态/UI/RTL/权限/二进制升级/CI/生成器/运维/真机及其余36C/8H完整门禁继续保持范围。

证据：[B9验证快照](../artifacts/p1-batch9-validation.json)、[381项回归](../artifacts/p1-batch9-foundation-final-verify.log)、[Android core](../artifacts/p1-batch9-android-core/report.json)、[iOS core](../artifacts/p1-batch9-ios-core/report.json)、[Android冷启动](../artifacts/p1-batch9-android-core-cold/report.json)、[iOS冷启动](../artifacts/p1-batch9-ios-core-cold/report.json)、[Android100次生命周期](../artifacts/p1-batch9-android-lifecycle/report.json)、[iOS100次生命周期](../artifacts/p1-batch9-ios-lifecycle/report.json)、[Android低内存](../artifacts/p1-batch9-android-low-memory.json)、[Android离线配置](../artifacts/p1-batch9-android-config-offline/report.json)、[iOS离线配置](../artifacts/p1-batch9-ios-config-offline/report.json)、[Android旧缓存拒绝](../artifacts/p1-batch9-android-config-replay/report.json)、[iOS旧缓存拒绝](../artifacts/p1-batch9-ios-config-replay/report.json)、[Android到期](../artifacts/p1-batch9-android-config-expired-report.json)、[iOS到期](../artifacts/p1-batch9-ios-config-expired-report.json)、[Android截图](../artifacts/p1-batch9-android-config-final.png)、[iOS截图](../artifacts/p1-batch9-ios-config-final.png)、[Android最终构建](../artifacts/p1-batch9-android-final-release.log)、[iOS最终构建](../artifacts/p1-batch9-ios-final-release.log)、[Harmony v4](../apps/harmony/.debug-fixture-v4/report.json)。

报告：[原生信息](tasks/app-info.md)、[生命周期](tasks/lifecycle.md)、[普通存储](tasks/scoped-storage.md)、[配置审查与水位](tasks/config-review.md)、[原生配置](tasks/native-config.md)、[鸿蒙host services](tasks/harmony-host-services.md)。可复跑内部CLI为accept-mobile-diagnostics、accept-host-lifecycle、accept-config-replay；均读实际原生结果，回放工具finally恢复原文件，secure状态不清空。

## 第十批接续派工

| 工作包 | 负责人 | 交付及验收边界 |
| --- | --- | --- |
| C29受信恢复 | platform_ops；Root整合 | 显式recoverTrusted在线独立验签、scope/TTL/声明匹配、revision≥secureFloor、OS锁内floor CAS；缺marker/floor不从旧文件凭空重建。正常refresh不自动修复；源码/真实FS与签名HTTP回归后Root接真正恢复入口 |
| C10 SF-01 / 原生会话v2 | sdk_core；Root总控 | 固定native schema/错误码/receipt、begin先持久tombstone再hooks、在线auth及完整cleanup ACK后commit；缺原生能力明确unsupported，旧single-process不作为生产fallback。接下来A/I专用原生store与Boot原子gate、真实故障矩阵 |
| H平台能力后续 | harmony_baseline；Root复核 | 本轮v4已产出；设备执行、备份排除、会话fencing与其余H全范围仍待，不能用HAP代替设备结论 |

本阶段汇报之后继续第十批整合，未请求暂停、未缩减清单、未将完整目标结项。

## 第十批分工与验收

- [x] Root已注册A/I专用原生FoundationSession v2，双端完整内部Release构建与安装通过。协议检查各22项；实际authenticated窗口杀进程后冷启动各23项通过，安装域保留/boot轮换/revision推进，最终blocked。这是合成凭证与operator ACK协议诊断，不是生产认证或五域真实清理。
- [x] Root已接显式在线配置恢复入口；Android/iOS各missing/bad/旧合法文件replay三类故障全部真实通过。普通refresh关闭受管A/B、保留recovery，显式恢复实际在线P256验签并提高version；未清enrollment/floor，未把旧文件恢复到已推进的floor下。配置仍为policy producer，正式模块mount/实例kill接线待B11。源fixture已恢复enabled:false，编译内部测试包保留true。
- [x] Android验收工具修复真实ADB两处问题：stat格式被shell解释为管道；exec-out cat缺文件仍exit0且stdout为错误文本。先可靠类型/缺失probe，再shell -T读取与实际size核对；故障替换保留App UID/mode/SELinux并按App UID读取。两次失败原报告保留；第二次缺pointer只用显式在线恢复回收，不重置安全状态。修后missing-v2/bad/replay实跑通过。持久工具测试host18pass/ADB1默认skip；Root明确启用独立临时文件ADB测试19/19通过。
- [x] B10共享源码冻结截点397/397统一回归、app严格TS/Lint及双端最终构建通过；后续B11新源码不使用本截点授予验收状态。
- [x] 鸿蒙新增非导出BackupExtension明确禁止官方系统备份恢复，实际构建/HAP profile及module绑定复核通过，无设备证据，v4历史制品保留、新源码未授予旧指纹。

- [x] blocked终态另经实际杀进程/冷启动，两端初始phase仍blocked，各22项通过；没有旧凭证恢复candidate。
- [ ] C10生产在线认证/真实五域ACK、session与storage首次持久关联、reload旧实例/完整多进程/锁屏/重装/receipt容量/kill边界及C07环境事务未完成；C29正式router/ReleaseHost/运行中模块kill仍待。

证据：[B10验证截点](../artifacts/p1-batch10-validation.json)、[二进制摘要](../artifacts/p1-batch10-final-build.json)、[Android认证冷启动](../artifacts/p1-batch10-android-session-cold/report.json)、[iOS认证冷启动](../artifacts/p1-batch10-ios-session-cold/report.json)、[Androidblocked冷启动](../artifacts/p1-batch10-android-session-blocked-cold/report.json)、[iOSblocked冷启动](../artifacts/p1-batch10-ios-session-blocked-cold/report.json)、[Android缺文件恢复](../artifacts/p1-batch10-android-recovery-missing-v2/report.json)、[Android损坏恢复](../artifacts/p1-batch10-android-recovery-bad/report.json)、[Android旧文件恢复](../artifacts/p1-batch10-android-recovery-replay/report.json)、[iOS缺文件恢复](../artifacts/p1-batch10-ios-recovery-missing/report.json)、[iOS损坏恢复](../artifacts/p1-batch10-ios-recovery-bad/report.json)、[iOS旧文件恢复](../artifacts/p1-batch10-ios-recovery-replay/report.json)、[实际ADB专项](../artifacts/p1-batch10-config-recovery-tool-root-adb-test.log)、[鸿蒙禁用备份构建](../artifacts/p1-batch10-harmony-backup.json)。总目标保持active，完整清单未结项。

## 第十一批接续开发（已派工）

| 工作包 | 负责人 | 当前独立开发边界 |
| --- | --- | --- |
| SF-06真实五域清理及首次storage事务 | sdk_core | ScopedStorage同OS锁内transactionId+expectedEpoch持久安排/完成receipt与resume，真实FS/进程故障；Network/Query/Image/Debug绑定真实清理能力，缺能力unsupported。不改B10原生/宿主 |
| C29正式模块策略gate | platform_ops | 共享gate及ReleaseHost/Debug/router入口审计，真实mount/运行实例失效/recovery保持方案；Root后续正式接线，不把policy producer当入口控制 |
| H备份排除 | harmony_baseline | 首批禁用策略构建已交付并Root复核；新版可信指纹和设备备份验证仍待 |

主agent继续B10独立验收与之后B11整合，不需用户再次确认。

## 第十一批首份共享成果与Root验收

- [x] ScopedStorage新增固定transactionId/expectedEpoch的原子首次清理安排、pending/completed receipt与幂等resume，写入同一账户账本。已完成的旧事务重放不触碰新epoch数据。
- [x] Root独立复跑17项真实FS回归，包含两个独立Node进程同事务竞争、首次文件写中断/最终账本写中断后的恢复；strictTS通过。全源码此截点统一420项中419pass/1默认ADBskip/0fail；被skip的ADB专项已另行真实19/19，不将skip写为统一420全通过。
- [x] createTransactionalStorageCleanup只接受原cleanupPrevious身份代次匹配的持久目标，缺目标unsupported；禁止冷启动重新capture当前epoch来伪造旧目标。
- [ ] session→storage首次持久映射尚未建立，真实五域未接线；Image冷旧代次清盘/Query实例隔离/Debug reload继续门禁。storage receipt256满后阻断，安全压缩尚待。B10二进制不包含B11新增shared源码，不冒称端上验收。
- [ ] platform_ops已继续正式模块策略gate独立包与实际入口审计；Root后续宿主接线和实际mount/kill验收。

证据：[B11共享截点](../artifacts/p1-batch11-shared-validation.json)、[17项FS回归](../artifacts/p1-batch11-storage-root-test.log)、[strictTS](../artifacts/p1-batch11-storage-root-tsc.log)、[统一回归](../artifacts/p1-batch11-foundation-root-verify.log)、[五域接线审计](tasks/session-cleanup-adapters.md)。完整36C/8H开发继续。

## 第十一批宿主整合与运行验收

2026-10-14。Root负责单一宿主配置服务、正式A+B策略准入与健康接线、原生注册/工程链接、双端完整构建及设备验收；sdk_core交付持久身份映射、取消journal及C34生成器；platform_ops交付gate、真实React调用方测试及网络验收工具；harmony_baseline交付网络provider与v6可信内部HAP。下列是局部工作包验收，完整36C/8H仍未结项。

- [x] C29宿主现在共用一套ConfigClient/native缓存/策略gate。BootHost可选配置任务与必需native健康任务分离，ConfigDiagnostics使用宿主服务；缺可信策略关闭业务入口，显式在线恢复入口独立保留。新宿主Android/iOS缺配置文件后在线恢复真实通过，未删除secure enrollment/floor或恢复已落后的旧文件。
- [x] 正式ReleaseHost按完整A+B组合准入，异步bind/import、React reservation及实际onReady均受同一permit/lease保护；全部模块ready才健康确认。Installation、Debug及静态B入口也已接同一gate。静态B是内部未签名示例；不将它当正式签名发布。
- [x] Android/iOS新完整Release构建/安装通过，host core各22/22。iOS首次实际链接发现Network.framework误在Tests phase，Root修到真正App phase并重算指纹、重发制品及重建；失败日志保留。新A/I运行时与构建输入复核一致，APK/原生二进制/JS摘要及内部fixture已另存。
- [x] 正式签名A+B真实运行：测试发布通过正常CAS将generation1→2→3，保留客户端旧防回退水位。两端真实显示两个模块、native releasePending=null、shared launching=null，服务端各一个healthy generation3回执。配置revision3禁A后，两端完整组合实际unmount，recovery仍可达；已健康票据不反操作，原生/共享账本逐字段不变。禁用时冷启动组合入口blocked；revision4恢复后同realm不自动复活，真实新进程再次完整加载，各新增一个healthy回执，失败/黑名单历史未清空或增加。
- [x] 策略gate16项与实际React调用方29项分别通过。29项执行真实ReleaseHost/DebugHost/Installation及ReleaseRuntime，覆盖普通失败与policy取消区分、完整组合健康、迟到ready和真正child unmount；native/网络/存储producer为明确mock，不计设备用例。
- [x] C10/C09持久session身份→storage epoch映射与preCommitIdentity严格hook已实现；旧身份冷恢复lookup不猜当前epoch。存储与会话联合28项独立回归通过。原生Boot取消journal+sealed shared marker+精确ACK实现可恢复提交，各主机故障切点回归通过，正式入口已使用该合同；原生设备杀进程的所有取消切点仍待。
- [x] C12 Android/iOS网络状态provider实际注册、权限/Network framework链接、Host observer及有界诊断历史接线；读取来自OS，connected/validated均不代表业务服务器可达。iOS当前wifi、Android当前cellular有实际报告。Android settings切换与emulator radio切换均未产生disconnected，失败原报告保留，系统0/1/1及radio home已恢复；不伪造离线。报告无heartbeat，旧观察被CLI拒绝为stale，需新启动后立即读取。
- [x] 鸿蒙v6纳入当前connectivity源码/GET_NETWORK_INFO与BackupExtension/profile，真实HAP构建、固定点、独立签名/库存、五类篡改拒绝、精确HAP信任与base/A/B字节、编译权限/备份绑定均通过。Root独立复跑verify/tamper/backup。v1–v5保留，默认disabled，hdc无设备，deviceGate=false。
- [x] C34生成器支持独立三端身份、冻结依赖、许可证、默认关闭诊断/旧信任。独立工程Yarn冻结安装、TS、A/I Release及四模块build/check/manifest/verify真实通过，使用共享缓存。Root复核发现并修复JNI旧包名及工具依赖闭包遗漏；JNI下划线身份通过NDK真实编译，普通新包通过实际JNI移动/目标存在NO_REPLACE/源目标字节保留及bridge读回清理。探针仅临时生成工程，默认Starter不含探针。iOS/鸿蒙新工程设备运行、鸿蒙新工程完整构建仍待。历史c36目录名保留；权威编号为C34，C36是全三端质量门禁。
- [x] 冻结截点统一476项：475pass/1默认ADBskip/0fail；该ADB专项已有B10独立实际19/19证据，不把本次skip写为pass。app严格TS、修改Host源码严格ESLint通过。网络CLI主机故障/恢复13项、生成器9项含在本统一回归，React29项单列。
- [ ] 生产在线认证/真实五域清理与首次Host绑定、Native请求认证fence、Query/image冷代次清理、C07环境事务及receipt容量；当前gate generation0为内部匿名宿主，不能代替账户代次协调。
- [ ] 原生取消journal三种设备杀进程切点、shared健康/nativeACK完整事务、真实扫码相机/Fast Refresh、全部资源释放/混合路由/UI/RTL/权限/宿主升级/观测/正式CI/运维与其它36C/8H完整门禁。
- [ ] 系统网络offline→online设备矩阵、鸿蒙全部设备运行、C34独立三端完整运行发布与C36真机/发行检查。模拟器构建、代码或主机mock不解除这些门禁。

证据：[B11验证截点](../artifacts/p1-batch11-validation.json)、[实际组合策略验收](../artifacts/p1-batch11-policy-device-validation.json)、[二进制摘要](../artifacts/p1-batch11-final-build.json)、[Android core](../artifacts/p1-batch11-android-core/report.json)、[iOS core](../artifacts/p1-batch11-ios-core/report.json)、[配置恢复Android](../artifacts/p1-batch11-android-host-config-recovery.log)、[配置恢复iOS](../artifacts/p1-batch11-ios-host-config-recovery.log)、[实际组件29项](../artifacts/p1-batch11-policy-final-renderer-root.log)、[统一回归](../artifacts/p1-batch11-final-frozen-foundation-verify.log)、[生成工程JNI真调用](../artifacts/p1-batch11-generator-jni-runtime.json)、[鸿蒙v6](../apps/harmony/.debug-fixture-v6/report.json)。

报告：[模块策略](tasks/module-policy.md)、[可恢复取消](tasks/module-policy-launch-cancel.md)、[持久身份/清理](tasks/session-cleanup-adapters.md)、[网络provider](tasks/connectivity.md)、[网络验收与失败边界](tasks/host-connectivity-acceptance.md)、[C34生成器](tasks/project-generator.md)。总目标保持active；已获继续开发授权，不需再次确认。

## 第十二批接续派工

B11二进制与验证截点已冻结；下列新增源码属于B12，不能沿用B11构建/运行结果授予已验收状态。

| 工作包 | 负责人 | 具体接续范围 |
| --- | --- | --- |
| C10真实图片身份/旧代次清理 | sdk_core | 持久installation/app/environment/account/generation映射、准确旧身份lookup、pending/完成receipt、任务/凭据/内存/磁盘清理及真实FS故障；缺映射明确migration-required，Root后续Host/session接线 |
| C16权限首批provider | harmony_baseline | 当前核心camera/qr-scan状态、场景request/取消/迟到回调/设置流程，A/I/H新adapter及真实SDK编译；Root后续A/I注册和scanner调用整合，首批不算全部权限完成 |
| C30二进制升级引导 | platform_ops | 独立可信升级client/自部署元数据/编译渠道targetId/真实版本规范化/mandatory与optional流程/离线取消兜底；Root后续native打开与模块入口门禁，缺能力明确unsupported |

Root继续整合与验收；源码config/release fixture已恢复enabled:false，B11内部二进制使用的公开信任配置另存artifacts/p1-batch11-binaries。B11网络observe-only两端实际通过；Android两条offline切换尝试及stale报告失败原样保留，门禁不隐藏。后续工作已接续，无用户确认等待。


## 第十二批源码、构建与局部运行验收

2026-10-15 冻结截点。完整36C/8H继续，B12是局部交付，不标整项完成。内部A/I Release已完整编译并覆盖安装；公开信任配置、二进制摘要与源码输入哈希保存在 [B12构建快照](../artifacts/p1-batch12-build-snapshot.json) 和 artifacts/p1-batch12-binaries。后续B13源码不能沿用此快照获得设备通过状态。

- [x] C16 camera/qr-scan统一PermissionProvider与A/I/H原生broker实现；A/I宿主和原扫码器实际接同一broker，H API24真实HAP编译。只覆盖相机权限，取消不伪装关闭OS弹窗，设置打开不等于授权。两端core各22项真实运行通过；camera请求/拒绝/恢复矩阵仍待。
- [x] C10/C13图片持久身份v2：准确installation/app/environment/account/generation、prepare/单调select、精确旧身份cleanup journal/receipt与HMAC/安全floor。原生主线程图片撤销先于ACK；真实FS/多进程合同及iOS实际Keychain helper通过。隔离新设备A/I各17项真实冷启检查通过：旧A缓存→外部杀进程→冷启恢复准确旧代次→B→新A→旧cleanup不伤新身份→旧select/prepare拒绝→匿名。它们使用synthetic认证及显式测试ACK，不能代替正式五域接线。原有两台设备的cleanupPending被拒绝，失败证据保留，没有清floor或元数据。
- [x] C30可信升级client、自部署P256/SQLite API、独立enrollment/floor/MAC持久域、编译binary/scope/channel target和三端AppStore adapter实现；默认native targets可空且unsupported。A/I实际内部构建使用明确HTTPS测试页，无真实商店ID/安装声称。BootHost超时及时取消、ReleaseHost卸载精确取消、迟到healthy不覆盖fresh-realm UI均修复并独立回归。
- [x] iOS实际mandatory冷启拒绝业务入口，shared原始bytes不变、native仅boot+hostReady、无新增健康；compatible冷启真实完整A+B和新服务健康回执。device验收没有下载HTTP计数证明，也没有iOS实际组件树或OS打开成功证明。
- [x] C25实际取消切点：iOS native-first/shared-marker/native-ack三项、Android native-first/shared-marker两项通过。每次在20秒真实写窗口内先导出账本再外部杀进程，冷启清native/shared pending/marker、保留generation4、无失败增长、真实A+B及新服务健康。它们是内部显式取消故障注入，不等于全部生产配置撤回矩阵。
- [x] 抽取native policy persistence后，iOS真实缺文件→普通关闭→同scope显式可信在线恢复通过，安全enrollment/floor保留，旧文件未恢复。Android该重构的新包故障回归仍待。
- [x] 鸿蒙v7全24个SDK/56源码输入绑定、真实双轮Metro固定点与unsigned HAP构建、独立签名/库存/五类篡改/编译权限/备份绑定通过；Root独立复跑四项。hdc无设备，deviceGate=false；SDK纳入指纹不代表H宿主已经消费全部服务。
- [x] 统一543项：542pass/1默认ADBskip/0fail，实际A/I AppStore原生guard opt-in包含在pass。另真实React caller35/35、upgrade组件/Host/lifetime15/15，app严格TS与Host严格Lint通过。测试总数不作为整套能力覆盖率。
- [ ] B12尚缺Android native-ack切点、Android C30实际对照、OS打开/权限矩阵、Android重构后配置故障回归。执行被中断后模拟器/诊断进程已终止，旧release诊断工具的内存私钥不能恢复；需修正诊断服务可重启及新可信构建，不能清水位或拿新签名冒充旧包。
- [ ] 正式HostSession/五域清理、native auth fence、环境事务、真实混合路由、共享健康/nativeACK恢复、UI/RTL、全局reload/Fast Refresh、CI/部署恢复/轮换及其它完整核心门禁继续开发。

权威局部证据：[B12验证清单](../artifacts/p1-batch12-validation.json)、[图片Android](../artifacts/p1-batch12-android-image-identity-acceptance.json)、[图片iOS](../artifacts/p1-batch12-ios-image-identity-acceptance.json)、[iOS强制升级](../artifacts/p1-batch12-ios-upgrade-mandatory/report.json)、[iOS兼容版本](../artifacts/p1-batch12-ios-upgrade-compatible/report.json)、[完整36C/8H独立缺口审计](tasks/b12-capability-gap-audit.md)。全部任务仍以权威总清单的完整完成标准为准。

## 第十三批接续开发

- [ ] release诊断服务持久身份/重启恢复与正常CAS，修复执行中断后不可复验的问题；私钥仅本地0600文件，旧data-*保留，Root控制当前服务/fixture。
- [ ] C10可注入认证的HostSession服务：复用真实FencedSessionCoordinator、准确持久storage/image身份、每代Query实例及五域清理，拒绝noop/operatorACK；Root后续统一Host接入/设备验收。
- [ ] C33可执行自建runner流水线：冻结依赖、测试/构建、签名和符号归档、强证据门禁及正常CAS推广；缺设备/发行签名时严格拒绝推广。
- [ ] Root继续C24/C25共享健康提交与native ACK可恢复协议设计/实现，统一整合与验收，完整范围不缩小。


## 第十三批双端构建与原生网络实际验收

2026-10-15。当前是局部运行截点，完整36C/8H保持未完成。精确二进制与公开配置已保存于[构建快照](../artifacts/p1-batch13-build-snapshot.json)，后续源码不得借用该二进制证据。

- [x] 自部署release诊断服务持久P256身份与数据、重启撤销旧管理凭证、每次新签发短期客户端凭证。Root独立HTTP/SQLite回归通过；新存储通过正常CAS generation1→5保留旧客户端maxGeneration，未清账本。
- [x] Android/iOS完整Release构建及保留数据覆盖安装通过，双端构建前后runtime指纹一致。core分别22/22实际通过。
- [x] NativeNetwork v2实际双端各15/15：完整会话fence、原生凭据注入、任意大小写JS Authorization拒绝、refresh后旧revision拒绝、实际held HTTP后retire取消或拦截旧结果、B与旧retire重放隔离、退出后旧身份拒绝及最终匿名。使用合成认证和其它域显式operatorACK，productionFiveDomainCleanup=false，不算正式登录或五域接线完成。设备最终匿名generation7，原数据/floor未清。
- [x] HostSession真实协调器、每身份Query、storage/image/network映射与durable Debug JS provider已交付共享源码和调用方测试；缺native Debug capability明确unsupported，尚未接正式Boot，不使用空清理回调。
- [x] 当前统一回归610项：605pass/5默认skip/0fail，strict TS通过，ReleaseHost实际React调用方41/41。原生网络guard及FS/flock专项另2/2、C33流水线19/19、C35运维9/9各有独立证据，不将次数当能力覆盖率。
- [ ] 健康提交首次双端真实运行发现NativeComboStorage strict schema遗漏healthCommit，原生pending已持久而shared仍launching；原始账本/截图保存在[故障现场](../artifacts/p1-batch13-health-initial-failure)。问题已定位并派修，需补真实adapter回归、新runtime、新双端包和全部中断切点。当前健康事务不标通过，不清pending掩盖问题。
- [ ] C33自部署runner执行器和C35五服务supervisor/备份恢复/离线轮换有实现及主机测试，生产runner/发行签名/容器部署/完整凭证轮换仍待。当前环境没有Docker daemon/Compose，不能把配置校验当部署验收。
- [ ] 原生Debug持久注册/repair/realm/handoff、正式HostSession五域、Android剩余取消切点与升级对照、OS权限/渠道打开、完整UI/路由/环境事务/观测、鸿蒙正式消费者和设备等继续开发。

证据：[Android原生网络](../artifacts/p1-batch13-android-session-network/report.json)、[iOS原生网络](../artifacts/p1-batch13-ios-session-network/report.json)、[Android core](../artifacts/p1-batch13-android-core/report.json)、[iOS core](../artifacts/p1-batch13-ios-core/report.json)、[NativeNetwork合同](tasks/native-session-network.md)、[会话网络验收边界](tasks/session-network-acceptance.md)、[C33](tasks/self-hosted-ci.md)、[C35](tasks/self-hosted-ops.md)。


### 第十三批修复版健康事务运行验收

- [x] NativeComboStorage严格schema补健康marker并验证scope/current/generation/互斥状态；真实故障数据独立FS复现红→绿，32/32适配器+Runtime回归。
- [x] B13r2 A/I完整新包构建、保留数据安装和runtime对照通过。旧generation5 pending跨binary真实恢复，新generation6组合健康；两端native+6/shared+7精确写序列，未清账本/失败历史/水位。
- [x] B13r2健康提交A/I各三种实际中断恢复共6/6，完整A+B与新服务健康回执通过。不是全部正式更新故障矩阵完成。
- [x] Harmony v8真实固定点/unsigned HAP，Root独立签名、库存、篡改、SDK/native输入、权限和禁用备份校验通过，默认配置恢复disabled。hdc无设备，deviceGate=false。
- [ ] 接续原生Debug：host_session_b13负责Android/shared，self_hosted_ci负责iOS，统一冻结实施合同；完成后再新runtime/全包验收。release_diagnostic_restart负责durable healthy outbox；failed报送journal继续登记。

证据：[B13r2快照](../artifacts/p1-batch13-r2-build-snapshot.json)、[跨binary故障恢复](../artifacts/p1-batch13-r2-initial-recovery/report.json)、[健康恢复详单](tasks/release-health-recovery.md)、[鸿蒙v8](../apps/harmony/.debug-fixture-v8/report.json)。完整36C/8H仍继续。


### 第十三批修复版补充门禁及第十四批接续

- [x] B13r2两端core22/22、网络15/15重新实际验收，真实匿名代次7→10，不清旧floor。共享/native healthy transaction各三切点6/6与取消transaction各三切点6/6全部通过。
- [x] 双端C30在线mandatory/compatible、离线mandatory均通过；离线测试前真实9900/9901均ECONNREFUSED，原有缓存/安全元数据保留。iOS离线compatible通过。
- [x] Android配置缺文件→普通关闭→显式可信在线恢复通过，secure metadata保留且没有恢复旧文件。升级服务已正常重启并恢复compatible，两端再次真实A+B/新服务healthy通过。
- [ ] Android离线compatible账本/nativeACK/服务healthy正常，但实际AX首屏未完整暴露A+B（提示区挤占viewport），CLI结果是failed，不能改写。原始report/截图/XML保存；B14 UpgradeGuide动作换行与用户可读错误已补，既有15项流程回归通过，布局设备复验待新包。
- [x] B14 durable healthy outbox SDK已完成43项真实FS/HTTP/SQLite/kill回归；Root ReleaseHost已接fresh credential/8秒预算/cold与ready后flush/严格HTTP200+ACK/定时重试和退出取消，实际React调用方44项通过。此为源码/模型，不授予B13r2设备证据。failed终态持久上报仍待。
- [ ] B14原生Debug完整registry、repair、realm、handoff及旧snapshot并发清理收口：Android/shared由host_session_b13负责，iOS由self_hosted_ci负责；修复前freeze证据不替代并发修正版。Root新平台工厂仅组合真实provider，beforeRestore在单次attach后、begin前做准入，正式BootHost接线由release_diagnostic_restart推进。

[B13r2权威冻结验收](../artifacts/p1-batch13-r2-validation.json)包含一项真实UI失败与所有待项；总目标active，完整36C/8H未结项。


## 第十四批：正式会话接线与健康上报运行闭环

- [x] Android/iOS完整新包构建成功，指纹前后不变，二进制/输入和一方源码本地归档。
- [x] required HostSession与同身份Query/网络/调试资源正式消费；原始探针独立profile，缺业务站点失败关闭。
- [x] 新formal安装双端anonymous generation1，9项只读公共检查和完整A/B屏幕可见，generation7健康上报确认。
- [x] 新managed验收工具冷启动双端通过；设备/主机分离时间域，保留首次假阴性失败。
- [x] Android前台OS调试链接→原生持久handoff→真实RN reload→模块A；随后冷启动移除52个debug文件、102个release文件不变。
- [x] Android旧B13r2数据覆盖B14仍阻断并保留13个加密文件与10个staging文件；不据通用UI认定具体native拒绝分支。
- [x] 双端真实健康事件断网持久化、实际停止进程、服务恢复新凭证补报原launch、真实SQLite恰好一条、ACK后空队列；无失败惩罚或generation reset。
- [x] 双端离线兼容升级通过；Android完整模块视图与Native/Shared/Server健康均满足严格门禁。
- [x] 鸿蒙v9 API24内部unsigned HAP、签名/清单/信任/嵌入字节/禁备份及篡改拒绝独立检查通过，deviceGate=false。
- [x] 构建前667项统一验证666通过/1需显式ADB环境跳过/0失败；Root调用方45、路由10、准入17、Debug14、只读观察4分别通过；后续时钟工具34项通过。测试分类不相加冒充覆盖率。
- [ ] Debug/Image 256条终身identity历史上限的安全压缩；255次cold restore实际生产policy反例已确认，属于仍待开发P0。
- [ ] C05原生受控投递inbox/去重及完整混合导航、iOS系统确认与真实摄像头/权限操作。
- [ ] 持久失败事件journal/上报、业务生产站点适配、鸿蒙正式消费者/设备、完整36C/8H其余标准。

权威新包证据：[B14冻结与实际验收](../artifacts/p1-batch14-validation.json)、[消费者准入](tasks/host-consumer-admission.md)、[双端健康队列实际闭环](../artifacts/p1-batch14-health-outbox-actual/online-validation.json)。原B13r2与本批首次工具失败证据均保留，不覆盖失败报告、不重置密钥/安全水位。

## 第十五批接续开发

- [x] 生命周期 v3 的历史裁剪语义、Storage native lease 必需项已接受，先落可恢复提交原语；公共 v3 exact schema 仍待后续冻结。
- [x] Android/iOS Session/Image 首轮接线与局部原生编译通过；保持公共 v2 协议。源码仍在审查修正，未验收完成。
- [x] Root 修复 Android 外部 SDK `.tsx` 构建输入遗漏，真实 Gradle 输入检查通过。
- [ ] Android 认证 WAL 读回、API 24 文件 adapter、真实故障与原 guard 回归。
- [ ] iOS 完整生产读写入口、文件/Keychain 锚恢复、真实中断与重放反例。
- [ ] C05 inbox 共享严格 client/coordinator；wire 已落，原生 provider 与 Host 消费尚未实现。
- [ ] 原生源码冻结、集成回归、新 runtime 制品、完整包与保留数据设备验收。
- [ ] 后续四域有界身份历史、Storage lease、原生清理确认、长生命周期及鸿蒙对应实现。

分工、约束和逐项 Root 审查见 [B15a](tasks/recoverable-metadata-commit.md)。局部测试不替代完整能力和设备门禁，B14 历史证据不重标为 B15。

### B15a 已验收截点与 B15ar2 接续

- [x] Android/iOS 原生认证 WAL 与完整密文提交锚冻结；Android 56 项、iOS r3 16 项生产入口回归及原生编译通过。
- [x] Android Lint 0 errors/0 NewApi、真实 ART 文件 adapter 13 项通过；不是 API 24 设备证据。
- [x] 实际隔离 Keystore/Keychain 中断恢复通过，原始失败及修正报告保留；不等于物理设备或正式 Host 图片迁移。
- [x] C05 inbox 共享 SDK 冻结、路由 53/53；原生 provider/OS 投递/Host 消费仍待。
- [x] 新双端完整包、精确源码/二进制归档、保留数据覆盖安装；正式匿名会话与 A/B generation 8 健康回执及服务 SQLite 通过。
- [x] 最终统一验证 779 项：778 pass /1 显式 ADB skip /0 fail；测试数不换算能力完成率。
- [ ] Android 追加前台 Debug 失败：凭据缓存到期前不续期，策略短暂关闭导致当前 realm 要求重启。原始失败保留；B15ar2 源码修复和 Root 独立回归通过，新包构建与运行复验进行中。
- [ ] iOS 遗留系统确认框需 Mac 解锁，摄像头未验收。
- [ ] B15b 四域有界身份生命周期：双端源码审计及 exact wire 形成，native/Host 尚未实施；独立 Network legacy 迁移 4MiB purpose 预算已批准，普通 WAL 2MiB 不变。
- [ ] 鸿蒙正式消费者/设备、完整 36C/8H 其余门槛。

证据：[B15a 权威截点](../artifacts/p1-batch15a-validation.json)、[完整包](../artifacts/p1-batch15a-build-snapshot.json)、[保留数据安装](../artifacts/p1-batch15a-retained-install/summary.json)、[双端健康](../artifacts/p1-batch15a-health-readout/validation.json)。本批未重置密钥、代次或安全水位，整体目标仍进行中。

### B15ar2 修复验收与 B15b 开发

- [x] 配置/升级凭据提前续期修复，真实 Host 调用方新增 16 项、完整 renderer 31 项；Root 独立复跑通过。
- [x] 双端完整新包、保留数据覆盖安装、正式会话冷启动和精确源码/二进制归档；runtime 完整输入保持与 B15a 一致。
- [x] 双端实际持续 693 秒跨原凭据有效期：两类策略续期、相同运行环境、原签名 revision/issuedAt 不变、无新增失败；Android 同进程 A/B 可见且无重启提示。
- [x] Android 前台链接→模块下载→同进程 RN 重载→Debug active/模块 A；随后冷启动准确清理 51 个调试文件，204 个原发布文件哈希不变。
- [x] 双端 generation 8 的原生 ACK/共享空队列/真实 SQLite healthy 记录通过，原 B15a failed 报告保留。
- [x] 源码中的 release/config/upgrade 内部联调 fixtures 恢复 disabled，精确 enabled 构建输入已归档。
- [ ] B15b Android/iOS 真实原生生命周期 policy 开发中：共同反例、64KiB 预算、准确 candidate/pending/四域确认与 compaction pin；尚未接生产 Session，不宣称容量缺陷已修复。
- [ ] 升级成功刷新后清除旧刷新错误的 UI 状态修复已在后续源码测试通过，未纳入 r2 二进制。
- [ ] C05 原生 inbox/Host 消费、iOS 系统确认/摄像头、鸿蒙设备及其余 36C/8H 门槛。

证据：[B15ar2 权威截点](../artifacts/p1-batch15ar2-validation.json)、[续期详单](tasks/b15ar2-host-credential-renewal.md)、[已冻结 lifecycle core 类型](contracts/session-lifecycle-v3-wire.ts)、[operation 历史边界](tasks/session-lifecycle-v3-operation-retention.md)。

### B15b A1/I1 原生策略子任务验收

- [x] Android/iOS 原生严格 codec、Current/Candidate/PendingCleanup、准确 native confirmation ACK 判定和 compaction pin 策略实现；源码及依赖 SHA 冻结归档。
- [x] 两端同一 82 组正反例通过；Root 独立复跑 Android 共用输入与 iOS 全 5 项测试。
- [x] Android 7/7：实际 Kotlin 策略、一万次实际 WAL/真实主机文件提交、五切点恢复及旧密文重放拒绝。安全锚为主机模型，不是新增 Keystore 设备证据。
- [x] iOS 5/5：实际新 header、同次模拟器 SDK 对象编译及一万次空资源策略循环；不宣称 FS/WAL/Keychain 或真实 Host 冷启动。
- [x] 第三 agent 独立执行 20 组/端变异输入，共 40/40 符合预期，未发现本范围可复现的错误授权或丢 pin。
- [x] Root 统一验证 792 项：784 pass /8 skip /0 fail；7 项 Android 长压力测试本轮明确关闭，已另行独立完整通过；另 1 项可选 ADB 证据探针缺显式临时 fixture。
- [ ] 当前未接生产 Session/Host、React bridge、真实四域 confirmation writer、凭据 commitment producer、Storage lease、迁移和 operation cache；不标记正式宿主容量问题已修复。
- [ ] 下一子任务：迁移用受控 commitPrepared，保留完整准确候选/版本/事务绑定；普通 WAL 和 Session 上限不变。随后实施真正 Session/producer 接线。

证据：[Root 子任务验收](../artifacts/p1-batch15b-policy-validation.json)、[独立变异审计](../artifacts/p1-batch15b-independent-policy-audit/summary.json)、[Android 边界](tasks/b15b-a1-android-lifecycle-policy.md)、[iOS 计划](tasks/b15b-ios-identity-lifecycle-plan.md)。正式端上二进制仍为 B15ar2，不能给 B15b 策略授予完整包或设备通过证据。

### B15b 准确候选提交原语验收与跨文件迁移开发

- [x] Android/iOS 私有 `commitPrepared` 复用原认证 WAL，要求仍耐久存在的外层准确事务证明；不在恢复时重建不同密文或分配新事务。
- [x] Root 独立复跑新增 Android 21/21、iOS 6/6，旧路径 Android 56/56、iOS 16/16 回归通过；缺证明、外部事务、错误前缀及稳定完成后零写入重放均覆盖。
- [x] 精确源码与证据冻结归档；普通 WAL/Session 原上限保持，未以扩大上限替代容量治理。
- [x] 双端原生 candidate canonical/HMAC 源码冻结；Root 独立复跑两项实际 native harness 全通过，含各 19 组 golden、35 组反例和 SDK 编译。
- [ ] Network legacy composite 引擎开发中：先外层计划耐久化、再唯一固定 asset、最后准确 Session 候选提交；无 outer 的 `NO_PENDING` 不授予 Session ready，也不代替普通 WAL 恢复。
- [ ] 完整 v3 Session codec、真实 native key 生命周期和生产接线仍待开发；现有 Session loader/候选 validator 仍严格 v2，不能直接接受 schema3。
- [x] Root 在 Android API34 ART 上用真实 AndroidKeyStore 不可导出 HMAC key 独立验证生产 helper：19 组编码/HMAC、35 组非法输入和 608 组比较篡改通过，精确自有 alias 与临时目录已清理。这是 shell UID2000 导入公开测试密钥的隔离探针，不能证明正式 App 密钥入主、普通 App UID、物理硬件或 API24。

证据：[Root prepared 验收](../artifacts/p1-batch15b-prepared-commit-validation.json)、[准确候选提交](tasks/b15b-android-prepared-commit-primitive.md)、[iOS 准确提交](tasks/b15b-ios-prepared-commit.md)、native crypto 冻结快照（已归档，仅 Git 历史；路径 `packages/foundation-native-debug/test-cases/candidate-commitment-native-source.json`，删除前版本 `41f55b5`）、[持久化预算](tasks/session-v3-persistence-budget.md)。以上均为有限范围子任务验收，正式二进制及完整 C/H 能力状态不变。

原生凭证子原语的新增实际证据：[Root 验收](../artifacts/p1-batch15b-native-candidate-validation.json)、[真实 Keystore 探针](../artifacts/p1-batch15b-android-candidate-keystore/report.json)。iOS 此片为实际 CommonCrypto 与模拟器 SDK 编译，不新增 Keychain 生命周期或正式 Host 验收声明。

### B15b 跨文件迁移与完整存储格式接续

- [x] iOS composite r2 可复用引擎冻结，Root 独立 17/17；同源 prepared 6/6、旧 16/16 和 SDK 对象编译通过。覆盖真实主机 FS/Swift CryptoKit、多进程中断/并发、16MiB 逻辑字节峰值边界、严格数值/UTF-8、无证明拒绝与准确引用。追加审查发现新 purpose 尚未拒绝重复 JSON 键，见下一项，不能据这 17 项声称该项已通过。
- [x] iOS composite r3 已补重复 decoded key（含转义等价键）、严格 JSON 语法与完整数值/字符串预检；Root 独立 20/20、同源 prepared 6/6、旧 16/16 和 SDK 编译通过。真实 AEAD outer/asset 的同值重复键也在写入前拒绝，r2 发现的缺口在本版本关闭，原始报告与归档保留。
- [x] 审查发现的新临时 UUID 大小写、旧 source tx 大写保留、缺 asset 不重建、public inspect 的真实稳定态门禁均已修正并有回归；早期 r1 证据保留。
- [x] Android composite 冻结并由 Root 独立 61/61（0 skip）通过；同源 prepared/旧路径 77/77、SDK 编译通过。全 Sessionroot 占用计费、显式稳定态临时清理、准确 active 引用和缺 asset 不重建均已修正，真实 1MiB 双候选/12000 项旧集合、16MiB 峰值 exact/+1 和多进程中断通过。Root 首次错误开关导致全 skip 的日志另存，未计为通过。
- [x] 双端完整 v3 retained codec 已冻结，Root 独立两端 native harness 2/2（0 skip）。每端 98 组共享（22 可保留结构、76 反例）加独立对象/raw 合计 135 条输入，另有高精度整数/Cc-Cf 检查及 SDK 编译；Debug/Network/receipts 真实编码字节 exact/+1、最大转义凭据、输入不变均通过。这不是实际密文/资源/授权证明。
- [ ] 将真实 v3 decoder/candidate/floor 接入原生 Session、密钥生命周期、四域真实 writer/confirmation、Host 与新包端上验收。

证据：[iOS 引擎 Root 验收](../artifacts/p1-batch15b-root-ios-network-composite-validation.json)、[冻结源码](../artifacts/p1-batch15b-ios-network-legacy-composite-source-r2.json)、[引擎边界](tasks/b15b-ios-network-legacy-composite.md)、[真实 Session 接线审计](tasks/b15b-session-v3-integration-audit.md)。本片 SecItem 为明确的主机私有文件模型；主引擎的目标格式为严格 native synthetic provider，不能重标为 Keychain 或正式 Host v3 迁移。现 FSP 仍 v2，合法 v2 候选的独立 wrapper 用例无法越过 v3 引擎最终引用校验，未冒充成功。

追加审查：[r2 重开记录](../artifacts/p1-batch15b-ios-network-composite-r2-review-reopened.json)。r2 测试结果保留为当时有限范围截点，新缺口在 r3 单独修正与验收。

iOS 当前引擎截点：[r3 Root 验收](../artifacts/p1-batch15b-root-ios-network-composite-r3-validation.json)、[r3 同源冻结](../artifacts/p1-batch15b-ios-network-legacy-composite-source-r3.json)。完整正式 Session 适配仍是下一层，不能把严格解析修复等同于已接线。

Android 新截点：[Root 验收](../artifacts/p1-batch15b-root-android-network-composite-validation.json)、[冻结源码](../artifacts/p1-batch15b-android-network-legacy-composite-source.json)、[实现与接线接口](tasks/b15b-android-network-legacy-composite.md)。测试使用真实 Kotlin/WAL/主机 FS/JCE，protected anchor 为明确模型，不新增正式 Host/Keystore 端上迁移证据。

完整 codec 截点：[Root 验收](../artifacts/p1-batch15b-root-session-payload-codec-validation.json)、[能力边界](tasks/b15b-session-v3-payload-codec.md)。后续 native writer 必须直接加密 encode 返回的准确字节，不能换 encoder。两端真实持久化 adapter 已进入开发：保持旧 v2 consumer 在 mutation 前拒绝 schema3，不自动 enroll 或开放 Host；受控迁移先限定可信稳定匿名/认证 source、无 pending/refresh、Debug registry 有准确 mapping，不满足时保留旧盘面拒绝。完整 pending 迁移与四域准入仍待。

### B15b 实际 ART 编码与原生持久化接续

- [x] Android API34 的真实 ART/system JSONObject 探针完成 135/135：34 接受、101 拒绝；四组实际编码字节 exact/+1、两组高精度数值和九个字符分类检查通过。生产源码、预算和共享输入未改。
- [x] 最初 r1 的两组 Debug 边界多出 104 字节，校验器正确拒绝，原失败报告保留。r2 仅在内存中调整公开 synthetic padding 并重算关联摘要，以端上真实编码器构造准确边界；8 个用例明确另命名，不伪称原 host 编码字节等于系统编码字节。
- [x] Root 核对 27 个源码/证据哈希及 r1 原 16 个文件不变，归档 r2。执行上下文是模拟器 shell UID2000 的隔离 app_process，不是正式 App UID、Host、持久化迁移或物理设备证据。
- [x] iOS 新私有 Session v3 持久化 adapter 已提交冻结，Root 独立复跑 15/15，0 skip；含真实主机文件/Swift CryptoKit、进程中断、准确事务恢复、12000 项旧集合、最大转义凭据、CAS 和错误新请求不触发旧 WAL 恢复。
- [x] iOS adapter 独立源码审查和另 13 项 native 探针完成，Root 按稳定 committed source 范围验收归档。v2 WAL 六切点、坏形状请求零恢复、资产损坏/旧锚/旧密文回放拒绝和返回快照深隔离均通过。SecItem 是明确的主机文件模型；当前适配仅支持本片带固定旧 Network asset 的 retained migration，不等于任意 v3 状态或生产 Session/Host 已可用。
- [ ] 已知兼容前置：旧 v2 的准确 pending anchor 可由旧 FSLoad 正规化，但新私有 adapter 不自主做此步骤，迁移零写拒绝。后续 orchestrator 必须在 OS INTENT/P 建立前调用真实旧 loader 正规化、再验证稳定源，不得宣称所有旧历史 cut 已自恢复。
- [x] Android 实际 private Store 持久化适配与 composite r2 冻结，Root 独立合计 137/137（66 adapter +71 engine），0 skip。旧路径 77 项、完整 codec 双端 2 项及 SDK 同源通过。新原始 JSON classifier、准确观测 CAS、候选/outer/asset/inner WAL 全程 existing-key load-only、坏新请求先于恢复拒绝，均有实际 native 反例。
- [ ] 原生密钥入主 provider 与准确 P/R/C orchestrator 接续开发；未自动迁移、开放能力或安装 B15b 正式包。
- [ ] 四域生产 writer/confirmation、Session 账户 reducer、Host、C05 原生投递、鸿蒙设备及其余 C/H 门槛继续开发/验收。

证据：[ART r2 Root 验收](../artifacts/p1-batch15b-root-android-payload-art-r2-validation.json)、[真实系统编码结果](../artifacts/p1-batch15b-android-payload-art-r2/report.json)、[iOS 同源冻结](../artifacts/p1-batch15b-ios-session-v3-persistence-source.json)、[Root 独立 15 项日志](../artifacts/p1-batch15b-root-ios-session-v3-persistence.log)。阶段报告不是整体任务结束，完整 36C/8H 仍未完成。

iOS 当前截点：[Root 适配验收](../artifacts/p1-batch15b-root-ios-session-v3-persistence-validation.json)、[独立 13 项结果](../artifacts/p1-batch15b-ios-session3-peer/results.json)。原生密钥接线已从提案进入下一层实施：[Root 入主决策](tasks/b15b-candidate-key-enrollment-root-decisions.md)、[独立 possession canonical](tasks/b15b-candidate-key-possession-v1.md)，17 组公开 golden 已由 Node/Python 独立复算，双端密码 helper 和 iOS OS provider 开发中；纯规范和 OS provider 不提前授予业务权限。

### B15b 密钥绑定与发行配置检查接续

- [x] 双端新 possession helper 已冻结并由 Root 独立复跑 2/2；各端 17 组公开 golden、81 组反例、544 个 TAG 字节篡改、8 组 native 高精度输入及 906B 实际最大消息通过，两端 SDK 编译通过。仍是纯原生密码层，无 OS 入主/Session/Host 授权。
- [x] Root 完成只读 iOS 最终签名配置 gate，10/10（4 policy +6 实际签名 synthetic App）通过。验证每个架构的实际 DER/XML entitlement、签名后 Info 篡改、不同架构隐藏 group、新合法 G2 对旧 pinned G1 拒绝。B15ar2 双架构只读检查通过，provider 新配置缺失按 disabled 拒绝，没有给旧包补能力。
- [ ] 签名 gate 独立源码审查中，尚未接入真实发行流水线；device 证书/profile/实际安装及 C33/C36 其余门槛未因此通过。
- [ ] iOS OS provider r1 的 22 项与 Root 独立复跑通过，但 peer 发现已有 R 时缺 key 的第一窗口仍依赖 caller callback 自行拒绝重建。独立探针确认新 TAG 与旧 R 不符、BOUND 拒绝，未发现授权放行；仍须按保守合同改为 typed ExistingBinding evidence 在 provider 内 load-only/匹配旧 TAG。r1 源码和原日志单独归档，r2 正在修正，不先标 provider 完成。
- [ ] Android OS provider 同步采用 typed NoBindingRecord/ExistingBindingRecord，真实 KeyStore backend/KeyInfo、私有 key handle、原生 OS 锁及 host 模型负例开发中。
- [ ] P/R 认证持久化、准确 C 发布门禁、Boot 新身份前发现、同次 attach 前恢复、真实四域 writer/admission、正式 App 设备与鸿蒙门槛继续。

证据：[Android 适配与 r2 Root 验收](../artifacts/p1-batch15b-root-android-session-v3-persistence-validation.json)、[双端新密码层 Root 验收](../artifacts/p1-batch15b-root-native-key-possession-v1-validation.json)、[签名检查实现及边界](tasks/b15b-ios-candidate-key-signing-gate.md)。保持完整 36C/8H 原范围，测试数不换算整项完成率。

### B15b provider r2 与签名检查 r2 验收、P/R 持久化继续实施

- [x] iOS provider r2：Root 独立 30/30，typed ExistingBindingRecord 在原生 provider 内先验证原始目标与既有 TAG；缺失或更换 key 不生成替代 key，不把坏 R 当不存在。精确源码及 r1 历史已分别归档。
- [x] Android provider r2：Root 再次独立 2/2（内含 63 个实际 Kotlin 模型用例、双进程 FileLock 及 SDK 编译），0 skip。原始高精度数值在 clone 前验证；修正非拥有型 FileOutputStream(fd) 关闭后漏关 Os.open 所有者 fd 的问题。
- [x] Android 实际 API34 ART 锁探针：相同生产锁实现、shell UID2000，分别执行 200 次正常及 200 次异常操作。旧实现 fd 增长 400，r2 增长 0；全部 109 份归档文件中的相关证据与源码哈希已核对。探针未操作系统密钥、正式 App 或其数据，自有远端目录已清理；不能视为正式 App UID/Keystore 入主验收。
- [x] iOS 最终签名配置 gate r2：Root 再次独立 11/11，peer 独立 11/11；包含 7 个实际签名 synthetic Simulator App 用例。并发构建替换导致 Info 解析值与摘要混用的缺口已修复，原复现保留；device 分支改为每架构检查签名元数据。
- [x] 对既有 B15ar2 App 的只读检查及本次字节哈希复核：主程序与 Info 未变，缺新 provider 配置按 disabled 拒绝。未修改或重新安装正式包。
- [ ] P/R 认证持久化和准确 C 发布继续实现：双端 agent 正在落实际 native codec/AEAD/sidecar，随后接 FINAL 前保留真实 inner/outer、FINAL 读回后准确 GC。共同私有 wire、AAD、原样 rename 与阶段预算已落文档。
- [ ] Boot/Session 旧路径屏障、真实四域 producer/confirmation、Host、新完整包与设备验收、C05 原生投递和鸿蒙设备等仍未完成。provider 模型、隔离 ART 锁或签名配置检查不授予这些能力。

证据：[iOS provider r2](../artifacts/p1-batch15b-root-ios-candidate-key-provider-r2-validation.json)、[Android provider r2](../artifacts/p1-batch15b-root-android-candidate-key-provider-r2-validation.json)、[实际 ART 锁结果](../artifacts/p1-batch15b-android-key-provider-fd-art/report.json)、[iOS 签名检查 r2](../artifacts/p1-batch15b-root-ios-candidate-signing-gate-r2-validation.json)、[共同私有持久化规则](tasks/b15b-candidate-enrollment-private-wire.md)、[Android 实施计划](tasks/b15b-android-candidate-enrollment-persistence-plan.md)、[iOS 实施计划](tasks/b15b-ios-candidate-enrollment-persistence-plan.md)。

此处为持续开发的阶段截点，整体目标保持进行中。此前默认统一验证的 1100 项为 749 pass /351 skip /0 fail，发生于 Android provider r2 最终变更前；新增 native opt-in 以各自明确日志为准，不能将 skip 计为通过或将该旧统一结果重标为所有当前源码通过。

### B15b Android 文件与图片锁 fd 所有权修复

- [x] 修正真实文件 reader 的 non-owning FileInputStream、迁移文件 writer 的 non-owning FileOutputStream 以及图片账本 OS 锁 fd 所有权。reader 重复关闭、channel 先关闭与异常退出均有实际 ART 覆盖。
- [x] 隔离 API34 ART 旧/新对照：8 类操作各 100 次。旧版 6 类操作各泄漏 100 个 fd，累计 600；新版所有类别 fd 增长均为 0。目录/符号链接拒绝路径保留，精确自有远端目录已清理。
- [ ] 尚未进入新的完整正式包、普通 App UID 或物理设备验收。图片证据为准确抽取的实际锁方法，不等于完整图片账本或 UI 运行。

详见[修复与执行边界](tasks/b15b-android-file-descriptor-ownership.md)。旧三个源文件及早期工具配置失败证据独立保留，不覆盖此前验收截点。双端 P/R 持久化与后续 retaining 接线继续进行。

### B15b 双端 P/R 记录窄片验收

- [x] iOS 新 P/R、准确 C 暂存与 no-write builder：Root 独立 29/29，0 skip（14 项新增、15 项旧持久化回归）。真实主机 FS/Swift CryptoKit、12 个进程中断切点、R 普通同步/重命名未知响应、实际 16MiB exact/+1、12000 项旧集合及最大转义凭据、SDK 编译均通过。
- [x] iOS 认证本事务文件角色后才做预算去重；完整 R 在未知错误后保留原 bytes 并受控恢复，不能变为“未绑定”。本片 source-before staging 范围验收，尚无 OS provider publication/FINAL 授权。
- [x] Android P/R records r2：Root 独立 1/1 套件，内含 102 个实际 Kotlin/JCA/主机 FS 用例及 Android SDK 编译；FINAL hash 有独立 Node 计算向量。读取补 O_NONBLOCK，r1 源码另存。新 Android Os adapter 仅 SDK 编译，没有把 host NIO 模型计作端上运行。
- [ ] Android 准确 C/source adapter 与全 Sessionroot 阶段预算仍待接线；当前 mandatory NativeBudget 是接口，不是已实现的 planner。
- [ ] 双端继续实现显式 retained inner/outer、真实 P/R/C/BOUND 原生证明、FINAL 后准确 GC，旧默认恢复算法保持。Boot/Session 屏障、业务生产 writer/confirmation、Host、正式包与鸿蒙设备仍待。

证据：[Root iOS P/R 验收](../artifacts/p1-batch15b-root-ios-enrollment-pr-validation.json)、[iOS 窄片边界](tasks/b15b-ios-candidate-enrollment-pr-sidecars.md)、[Root Android records r2 验收](../artifacts/p1-batch15b-root-android-enrollment-records-r2-validation.json)、[Android 窄片边界](tasks/b15b-android-candidate-enrollment-records.md)、[Root fd 修复验收](../artifacts/p1-batch15b-root-android-file-fd-validation.json)。这些完成项均是可复用组件截点，不能标记完整 36C/8H 已完成。

### B15b Android retained-inner 原语验收

- [x] 新增显式 retained commit/只读 inspect/FINAL 后准确 release；旧 ordinary/prepared 默认算法与 ALREADY 零写行为保持。
- [x] Root 独立全开 58/58，0 skip：16 新增、21 旧 prepared、21 旧 ordinary；实际 SDK 编译通过，源码与 14 文件归档 hash 核对完成。
- [x] active-before 合法前缀可恢复同 body/tx/candidate；active-after 缺日志拒绝；缺 FINAL 不清理；准确清理不扫无关临时文件。
- [ ] 这些切点是实际 native 异常中断与后续新 JVM 恢复，不是 SIGKILL 或断电测试。protected floor 与 FINAL proof 是明确的主机认证模型，尚未接实际 OS FINAL。
- [ ] 引擎/Store 的真实 P/R/C/source/asset/完整 floor 与 provider publication 继续接线；当前原语没有生产调用，不能单独授予 Session/Host 权限。

证据：[Root retained-inner 验收](../artifacts/p1-batch15b-root-android-retained-inner-validation.json)、[实际命令与接口边界](tasks/b15b-android-retained-inner.md)。iOS 对等 retaining/promotion/FINAL/GC 正在开发，随后仍须完整包和端上验收。

本阶段另跑默认统一检查：1149 total /749 pass /400 skip /0 fail，见[开发检查截点](../artifacts/p1-batch15b-root-post-enrollment-pr-verify.json)。原生 opt-in 未在这次统一命令中开启，各自通过范围以独立验收为准；并发中的新接线代码不因此获整体验收。

鸿蒙运行环境本次只读复核仍无 hdc 在线目标、无已下载模拟器系统镜像，见[实际探测](../artifacts/p1-batch15b-harmony-runtime-availability.json)。保留已有编译证据，设备门禁未通过；Android/iOS 可独立的开发继续推进，没有据此暂停整体任务。

### B15b retained engine/Store 与 iOS 全链独立审查

- [x] Android 新 engine/Store 截点：Root 实际执行 13 项新 retained composite、16 项 no-write builder 与 137 项原有回归，合计 166 项通过；实际 SDK 编译覆盖抽取的完整 native Store 与十份真实依赖，不含 React bridge/完整 App。
- [x] Root 额外补齐三份 SDK 只读依赖 hash。原 agent 分项 65/72 为未单独测量的拆写，已保留原稿并改为准确旧合计 137；原文件定义枚举为 composite71/Store66，枚举本身不计 native pass。
- [x] 首次 Root 命令漏开 builder 正确 opt-in，16 项 skip 未计通过；保留首轮 150 pass/16 skip 日志，随后正确开关单独补跑 16/16。当前 166 项均有实际执行证据。
- [x] iOS 私有 glue r1 的 79 项由 Root 独立复跑，0 fail/0 skip；包括实际 P/R/provider/retaining/FINAL/GC、无旧 C 的冷启动、合法 successor 与目录替换反例。SecItem 仍是主机模型，没有端上 Keychain 证据。
- [ ] iOS glue r1 暂不接受：Root 冻结后审查发现 exact outer 重试未显式重新同步两个父目录；P/R formal 重试也需重新经过文件和目录同步后，才能供后续 protected BOUND 使用。现有 79 项通过不能关闭这个静态合同缺口；r1 源码、日志与审查记录保留，r2 修复和新用例开发中。
- [ ] Android P/R 对等 formal replay 同步门禁正在做 r3；旧 codec/AEAD/记录格式测试范围保留，不将它外推为完整 OS durable enrollment 已完成。
- [ ] Android 准确 staging/planner/provider glue 以及双端 Boot pre-identity discovery、Session.attach 前恢复仍在实施。四域 reducer/producer 与 Host/新正式包门槛继续保留。

证据：[Android Root engine/builder 验收](../artifacts/p1-batch15b-root-android-retained-composite-builder-validation.json)、[iOS r1 审查重开](../artifacts/p1-batch15b-ios-enrollment-retention-r1-review-reopened.json)、[iOS r1 全链范围](tasks/b15b-ios-candidate-enrollment-retention.md)、[实际 Boot/Session 接线计划](tasks/b15b-ios-candidate-enrollment-boot-session-plan.md)。此处记录同步顺序合同缺口，未声称已观察授权绕过或真实断电损坏。

追加：iOS r2 已修 exact outer 双父目录重同步及 P/R formal 文件/目录重同步，Root 独立影响面 32/32（14 全链、4 retained、14 P/R）通过。其余 provider30/action5/persistence15 的实现与直接测试输入未改，明确复用上一轮 Root 同源证据，不伪称新跑一遍82项。见[r2 子项验收](../artifacts/p1-batch15b-root-ios-enrollment-retention-r2-delta-validation.json)。整 glue 继续保留待验：自审实际发现 FINAL 后放回原 staged C 会被忽略，需严格拒绝保留；GC unlink 已生效但目录同步未知时，缺失路径重试也必须重新同步父目录。这两项正做 r3，不给当前组合提前授完整通过。

### B15b r3 复核与接线继续推进

- [x] iOS 私有 glue r3：Root 独立复跑 22/22、0 skip（全链18、retained4），实际 SDK 编译通过。FINAL 存在 staged C 时拒绝并保留；unlink 已完成但同步结果未知后，重试仍同步捕获的两个父目录；无 C 的冷恢复在 provider 锁内显式清理。旧默认 FMC/FNC 算法未改。
- [x] iOS r3 源码、依赖和 agent 归档逐项核对，Root 另存 38 文件证据归档。其余 64 项是输入未变的既有 Root 通过证据，未伪称本次新跑86项。真实系统 Keychain、生产 Boot/Session/Host 和四域 reducer 不在本片验收范围。
- [x] Android records r3：Root 实际组合执行 26/26、0 skip，包含记录套件的105个 native 用例、两个独立 JVM formal 同步恢复和25项 staging/planner 测试。P/R 显式重试重新同步准确文件及父目录，普通 read 保持只读；仅接受 records 单组件范围。
- [ ] Android staging 暂缓接受：静态审查发现 rename/两个 fsync 尚需捕获和复核两侧父目录身份；准确 C temp 与 P/R sibling guard 也需在组合恢复中统一。已派修，不将25项通过外推为完整发布能力。
- [ ] iOS 已解除冻结源码占用，继续实际 BootLocked 身份创建前检查、所有旧 Session 消费入口屏障及 attach 前恢复。Android 继续 provider 原生发布动作和真实记录/Store 整合。两端默认不启用，完整 reducer、Host、新正式包及鸿蒙设备验收仍待完成。

证据：[iOS Root r3 验收](../artifacts/p1-batch15b-root-ios-retention-r3-validation.json)、[Android Root records r3 与 staging 审查](../artifacts/p1-batch15b-root-android-records-r3-validation.json)。整体目标保持进行中；子任务完成后继续下一项开发与整合，不以阶段报告代替任务完成。

### B15b Android provider r3 动作范围验收

- [x] Root 独立2/2套件实际执行通过，内含79项原生模型、实际SDK编译和两个独立JVM的同文件OS锁竞争；0 skip。
- [x] BOUND-only publication 与 FINAL-only recovery 分离；同锁内 checkpoint 重核准确namespace及实际HMAC possession；scope返回或异常退出即失效，跨线程/逃逸调用拒绝。接口不导出key，旧默认方法和wire保持。
- [x] 17文件源码与证据归档逐项核对，见[Root provider r3验收](../artifacts/p1-batch15b-root-android-provider-r3-validation.json)。
- [ ] KeyStore和native proof仍为明确主机模型，不将既有r2的ART锁证据冒称r3完整端上验证。真实P/R/C/source/current Store组合、启动接线与正式包继续开发；staging父目录修订另待验收。

### B15b Android staging 父目录修订验收

- [x] Root 独立39/39、0 skip，包含原有25项及14项新目录替换/符号链接反例，实际SDK编译通过。新反例保留原文件inode/raw，仅改变父目录，覆盖捕获、rename前后和两个parent同步切点。
- [x] 原生adapter捕获source/target目录dev/ino/uid/mode；每个目录同步核fd与路径身份，准确active重试仍经过文件和两个parent同步。Root归档22文件并逐项复核，见[staging r2验收](../artifacts/p1-batch15b-root-android-stage-r2-validation.json)。
- [x] 首次使用公开SDK不存在的O_DIRECTORY导致编译失败的日志保留，修为公开NONBLOCK及fstat目录检查后实际编译通过，未把失败计入通过。
- [ ] 新目录反例使用真实host FS及共享生产DirectoryIdentity helper；Android Os adapter仅SDK编译，未设备执行。P/R精确Ctemp槽、provider/Store真实证明和FINAL清理继续整合，默认未启用。

### B15b 自部署 CI 最终 IPA 检查整合验收

- [x] Root 独立65/65、0 skip：CI协议与阶段换包26、ZIP/策略19、新实际签名synthetic IPA拒绝9（含父测试）、原签名gate回归11；冻结的r2签名gate实现和测试未改。
- [x] 最终唯一IPA实际解包、codesign/MachO/Info检查绑定整包SHA；build/archive/gate/upload/promote及请求间核对准确字节，不依赖native.json的功能开关声明或另一个appPath。
- [x] 可信历史pin与启用后禁止降级；Root审查补齐disabled/缺省enabled时三项locator/hash全缺的同语义约束，null/残留/畸形都拒绝。旧HTTP上传/maps/模块/CAS覆盖独立保留，CLI没有跳过门禁入口。
- [x] agent归档及19文件Root证据归档逐项核验，见[Root CI IPA验收](../artifacts/p1-batch15b-root-ci-ios-final-ipa-r1-validation.json)、[支持范围](tasks/b15b-ci-ios-final-ipa-gate.md)。
- [ ] 实际新IPA用例均为synthetic Simulator拒绝；Device正例是明确策略模型。正式证书/profile信任链、真实iphoneos导出、自建runner部署与真机仍未完成。ZIP64、SwiftSupport等额外根目录、多App/链接明确不支持；C33/C36整项未结。
- [ ] 已接续派工公共UI/RTL/无障碍独立源码补齐，原生两端接线继续，整体目标不暂停。

### B15b iOS 真实 Boot/Session gate 与 Android temp 组合验收

- [x] iOS Root 独立104/104、0 skip：新gate13、完整生产TU4、publication18、retained4、P/R14、FSP315、composite20、metadata16。本轮重排过模型声明的旧测试均实际重跑，未拿旧hash冒充新结果。
- [x] 真实BootLocked在身份创建前检查，所有旧FSLoad/FSSave在ordinary recovery前设屏障，attach先恢复原事务再判断业务支持。源码默认disabled；已恢复schema3明确E_SESSION_UNAVAILABLE，不bump原fence或让Host假ready。
- [x] 完整原始Boot.mm/Session.mm各arm64/x86_64对象编译使用实际iOS Simulator SDK、既有Pods/React headers和Xcode response；不是extract或React替身。未链接新App、未安装或运行真实Keychain；不是独立干净机器重建。
- [x] iOS49文件Root归档逐项核验，见[早入口gate验收](../artifacts/p1-batch15b-root-ios-boot-session-gate-validation.json)。真实host FS/flock/SwiftCrypto及强杀恢复有证据，SecItem仍是明确主机模型。
- [x] Android records r4 + temp组合：Root42/42、0 skip，记录套件含107个native用例及两独立JVM恢复，组合41项包含2项新AEAD/HMAC/P/R/库存预算/同C恢复行为。仅增加唯一准确Ctemp槽，未知siblings继续拒绝；坏R保留temp且不promote。23文件归档核验，见[Android组合验收](../artifacts/p1-batch15b-root-android-records-r4-combination-validation.json)。
- [ ] Android实际P/R/Store/provider完整publication与FINAL清理继续开发，未将host源证明模型计作OS/App验收。
- [ ] iOS下一typed schema3 attach需要明确FINAL后ordinary WAL的恢复门禁：现安全gate故意不接业务writer；新增writer若在floor/active中间被杀，不能靠严格stable-only入口挡住正常恢复。新私有witness必要字段/真实编码/16MiB峰值正在单独评审，不放宽旧metadataOnly。
- [ ] 公共UI/RTL/无障碍包开发继续；四域producer/confirmation、完整Host、新正式包、真机与鸿蒙仍未完成。
