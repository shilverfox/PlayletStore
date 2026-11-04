# 基座实施记录

当前已知缺口（2026-11-04，第十五批选择方案 C）：

- [ ] iOS“仅 C temp → attach 前恢复 → revision +1”尚无端到端覆盖；gate #5 在 macOS 命令行 harness 下因缺少 module authorizer、认证配置及四个 domain owner 等完整宿主装配，返回 `E_LIFECYCLE_NOT_READY` 并失败，仍执行、仍计失败，原生专项因此不是全绿。已覆盖第十二批产品修复（`03a5fd5f`：按 iOS 实际临时文件名判断是否恢复）及判断函数回归，以及第十三批真实 ModuleStorage 接入（`6fa6e12c`）。当前暂不扩展宿主或迁移用例；后续可选 B：迁到 App 级模拟器验收，预计 2–4 人日，待批准。评估报告：[完整宿主成本评估](../artifacts/gate-full-host-estimate-20261104/estimate.md)（本地 ignored 文件），SHA256：`ca912467fb6668a6b9edc6a31a113603f21bf6dffc32eb23d022860de72053f5`。
- [ ] iOS publication #7 的最大 12000-hash 凭据用例仍有超时缺口；既有定位中原生解析 `FNCParse` 约占 publish 耗时的 89%，原 15 秒时限未改，等待用户决定后续处理。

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

- [x] [S4 P0](tasks/c05-inbox-store-s4-implementation.md)十个新增文件已精确合入；原 CI37 的1091项输入不变。独立 Node359/Kotlin184/ObjC++175 共718次实际主机调用全部通过，原646/710次失败与夹具修订记录保留。
- [x] [统一 CI r38](../artifacts/p1-batch15b-root-local-ci-r38-validation.json)：1100项输入，Node1300 pass/744 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过，releaseReady=false。
- [x] [当前 iOS Main/Journal](tasks/c05-ios-current-main-journal-validation.md)的 Main A0 完整准备包及18项主机检查通过；单次 SDK 被进程身份判定异常中止，原始失败、源文件未变及17项依赖切换/四项新元数据已独立复核归档，未取得完整 Main 产物。
- [ ] 控制器出生身份修订与 B0 独审缺口修复推进中；S4 P1 R2 合同144项已核验，9个纯格式/加密生产文件和两个内部 capture/adopt 操作正在独立私有开发，尚未合入。S4 全量、鸿蒙正式链路、发布和真机仍待完成。

以下保留历史 CI r37 截点，不覆盖上述当前状态。

最新整合验收（2026-10-21，CI r37）：

- [x] [iOS R9](tasks/c05-ios-s2-r9-explicit-acl-validation.md)新 SDK 完整产物及实际初始化、同安装冷恢复、完整材料缺锁拒绝三阶段均经主控/独审接受；72 子命令、37 旧实例及七失败现场保护、安装六文件与17个独审负控通过。R9 成功现场保留，后续最低保护38实例；旧 UNKNOWN 不升级。
- [x] [显式默认 ACL writer](tasks/c05-ios-keychain-explicit-default-acl.md)七文件已精确合入，五既有/两新增，其他1,084项原输入不变。[统一 CI r37](../artifacts/p1-batch15b-root-local-ci-r37-validation.json)通过：1,091 输入，Node1299 pass/742 skip/0 fail，React七组96/31/8/25/8/4/67、类型/lint通过，releaseReady=false。skip不计原生通过，R9也不替代当前完整Main/Journal验收。
- [ ] [S4 P0](tasks/c05-inbox-store-s4-implementation.md)十文件候选已冻结，未合入；323独立输入准备已接受，Node323/Android166/iOS157共646次实际主机调用完成，首轮差异正在按合同前驱和夹具归因，尚无实现通过结论。新P1精确实施合同在私有准备中。
- [ ] 完整Main/S3abc/Journal端上链路、S4 P1—P4、鸿蒙正式Plan/Boot/业务健康/outbox、实际发布CI/签名、真机矩阵和完整36C/8H仍待完成。

以下保留此前截点，历史“最新”“准备中”“尚未合入”不覆盖上方 CI r37 当前状态：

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


最新截点：[CI r12](../artifacts/p1-batch15b-root-local-ci-r12-validation.json)通过，939 输入一致，Node952 pass/678 skip/0 fail，React五组及类型/lint通过。iOS S1已合入；C2 Android模块首次/冷启及health通过，但页面视觉和iOS Recovery未通过。页面修复已进r12，新签名/运行对照接续；S2a候选待独验。整体36C/8H仍未完成。[当前看板](development-progress.md)。

本次新增独验：Android S1 真实 ART/Keystore 三进程69条、iOS Files G73项通过；两探针已精确清理。新工程 C2 双端构建、四轮发布和 Root 实时四层签名/100文件核验通过，正执行新设备首次/冷启动，尚无该工程端上 ready/health 结论。iOS S1 对应代码开发、Android S2 设计继续。[当前看板](development-progress.md)。

此前统一回归：[CI r11](../artifacts/p1-batch15b-root-local-ci-r11-validation.json)通过，934输入一致，Node952 pass/675 skip/0 fail，React96/31/8/25/8及类型/lint通过，968文件归档。已覆盖双端Files、管理器两修复及Android S1；S1另独立444主机JCA/54加密对照/SDK和完整Kotlin3秒验收。新actual r2构建、iOS G与真实ART/Keystore探针计划继续；无S2正式provider/WAL/Session结论，C05、部署CI、鸿蒙设备与完整36C/8H仍未完成。下文r10/r9等均为各自历史截点。

当前统一截点：[完整本地CI r9](../artifacts/p1-batch15b-root-local-ci-r9-validation.json)通过，929份输入前后及receipt一致，Node944 pass/672 skip/0 fail，React96/31/8/25/8与类型/lint通过，951文件已归档。r8固定20ms等待的测试失败另存，仅以真实完成barrier修测试。[双端收件文件层](tasks/c05-native-inbox-files-implementation-scope.md)分别127/116主机用例与完整SDK编译独验合入；Android实际N/G/L六阶段66条断言、iOS UIKit模拟器四阶段/400FD迭代亦已独验并清理，synthetic物理fixture/UID/FD边界逐项保留。后续C管理器诊断57项修复合入晚于r9，重复发布修复继续；C05/业务Session/鸿蒙设备/部署CI仍未完成。以下历史截点各自范围保留。

最新统一截点：[完整本地CI r7](../artifacts/p1-batch15b-root-local-ci-r7-validation.json)实际通过，Node943 pass/666 skip/0 fail，React96/31/8/25/8及类型/lint通过，921份输入一致、957文件归档。已覆盖新iOS pure ingress和[平台管理器C](tasks/b15b-generic-module-host-stage-c.md)；C独立55/55+tsc及临时路径补充55/55通过，71文件验收归档。当前继续双端收件文件层与全新工程真实构建发布，不授予设备/业务结论。

上一分片：iOS ingress-only codec/reducer独立3/3、258个Foundation用例及三种SDK object编译验收，五个新文件合入，[36文件归档](../artifacts/p1-c05-root-ios-ingress-r1-validation.json)。增量晚于CI r6，后由上述r7覆盖；不接真实OS入口/Store/Keys/Session，C05仍未完成。

最新CI截点：Host B/cache r3/Android ingress r2合入后的[完整本地CI r6](../artifacts/p1-batch15b-root-local-ci-r6-validation.json)实际通过，Node913 pass/664 skip/0 fail，React96/31/8/25/8及类型/lint通过，910份输入无漂移。Android pure ingress另6/6、360条JVM断言、完整SDK及宿主Kotlin编译已独验归档，[能力边界](tasks/c05-android-ingress-codec-root-validation.md)。iOS pure ingress/管理器C尚未合入该截点；新模块设备、真实原生收件/授权、部署CI及36C/8H未完成。

最新接续：通用模块[Host B](tasks/b15b-generic-module-host-stage-b.md)已独立Node101 pass/2原生opt-in skip、React96/96、旧Boot9/9、准入17/17及类型/lint验收并合28源码；默认内部配置关闭。[iOS缓存修复的新完整App](tasks/b15b-ios-prebuilt-cache-app-validation.md)已通过主agent独立产物核验，478文件冻结，属于Host B之前的Host A/defaultRoot，未安装运行。当前发布准备器与C05纯原生ingress codec/reducer继续开发；此前CI r5是Host A截点，新合并后完整CI与新模块设备运行仍待，不关闭36C/8H。

当前验收截点：通用模块受信 Host A 已合入并独立验收，见[范围与证据](tasks/b15b-generic-module-host-stage-a.md)。iOS SwiftUI 重复类修复、新 Debug/Release 模拟器包及实际冷启动已验收，见[冻结报告](../artifacts/p1-batch15b-root-ios-swiftui-r1-validation.json)。合并后本地 CI r5 实际执行通过：Node 896 pass / 636 skip / 0 fail，5组 React caller、类型和 lint 通过，[886份输入与证据已冻结](../artifacts/p1-batch15b-root-local-ci-r5-validation.json)。当前继续 Host B 配置、iOS 缓存初始化修复与 Android P/R 异常探针验收；不关闭业务 Session、鸿蒙设备或完整36C/8H。下文旧批次按各自冻结范围保留。

Android P/R 探针新截点已完成主 agent 独立只读核验：[1086文件冻结报告](../artifacts/p1-batch15b-root-android-pr-appuid-r2-validation.json)。五个 App 执行实际 AES-GCM、冷读、重放、篡改拒绝、临时文件恢复及丢密钥拒绝，15完整阶段40命名断言通过；1失败阶段、1独立driver进程终止观察、1 hardlink创建不支持项分别保留。生产变更仅existing-root规范路径；synthetic安装密钥/source元数据、预算/Boot边界明确，不据此开放业务Session。详见[结果与限制](tasks/b15b-android-pr-appuid-probe-results.md)。

日期：2026-10-16。第十四批新完整包双端首次与冷启动HostSession、A/B组合及健康确认通过；Android前台调试链接经持久handoff和真实RN reload运行模块A，下一冷启动清理52个debug文件且102个release文件保持。双端健康上报断网入队→实际停进程→新凭证冷启动补报真实SQLite→ACK后清队列通过；双端离线兼容升级通过，B13r2安卓首屏问题已在新包复验。鸿蒙v9内部HAP及独立校验通过，无设备。Debug/Image身份历史256条容量上限已由实际生产policy+Host编排反例确认，安全压缩和C05原生投递去重进入下一批；完整36C/8H仍未完成。见[第十四批验收](../artifacts/p1-batch14-validation.json)和[消费者接线](tasks/host-consumer-admission.md)。

规划已升级为 [三端整合方案 v2.0](app-foundation-integration.md) 和 [待开发总清单](foundation-development-backlog.md)。本次文档扩展不改变下列代码完成状态。

第十五批：B15ar2 双端新包、保留数据安装、693秒实际续期和generation 8健康确认通过。B15b 最新 Android 实际 Store/provider 发布组合经Root独立251/251复验及完整宿主 Kotlin 编译通过；iOS 早 Boot/Session gate 104项之后，正式 P/R 阶段补强另通过58项。公共UI单列表布局与国际化实际React回归25/25、资源3/3及严格类型/lint通过。CI最终IPA检查65项历史证据保留。Android启动接线、iOS typed attach及UI实际页面/验证注册继续开发。原生组件默认关闭，尚无新完整正式包、真实Keychain/Keystore入主或鸿蒙设备验收，正式容量缺陷和C05原生投递仍未关闭。见[正式包截点](../artifacts/p1-batch15ar2-validation.json)、[当前看板](development-progress.md)、[Android发布组合](../artifacts/p1-batch15b-root-android-publication-r1-validation.json)、[iOS正式记录校验](../artifacts/p1-batch15b-root-ios-formal-r1-validation.json)和[UI布局验收](../artifacts/p1-batch15b-root-ui-scroll-r1-validation.json)。完整36C/8H仍未完成。

## 已实现

最新接续：C34通用模块创建与严格构建回执已通过Root60项及独立工程非demo模块双端真实构建，每端50文件实际上传、读回及输入/输出漂移拒绝通过，见[模块闭包](tasks/b15b-generic-module-closure.md)。CI源码范围补强独立72项、新范围872份输入实际validate通过（Node881 pass/635 skip/0 fail，5组React及类型/lint通过）。Android完整provider已在五个独立App实际App UID运行，10阶段22命名断言通过；Root核验并归档393文件，上游proof仍synthetic，无真实P/R/Session业务结论。typed attach339项、iOS恢复展示20项、C26分页47项及Chrome505条流程保留各自范围。iOS本地模拟器签名包首次/冷启动进入RN；新模块受信Host、P/R探针方案及SwiftUI修复继续。各自归档见[最新看板](development-progress.md)，不改完整C/H状态。

2026-10-16 接续截点：Android gate/provider r4 独立292项及完整 Kotlin 编译、iOS实例attach独立106项通过；iOS主App完整Simulator Release双架构构建和实际包检查通过，未安装运行。鸿蒙字体/图片4项与unsigned HAP独立重建通过，无设备。真实本地CI validate通过（Node796 pass、585 skip、5组React全通过、类型/lint通过），冻结输入与证据见[最新看板](development-progress.md)。Android typed attach和鸿蒙资源冲突保护继续开发；上述结果不关闭schema3业务、C05、设备矩阵或36C/8H整项。下方早期批次保留历史范围。

- `apps/mobile`：TCM 派生工程，RN 0.84.0、React 19.2.3、Re.Pack 5.4.2、Rspack 2.2.6，依赖锁文件已生成。
- Android/iOS 原生打包入口切换到 Re.Pack；原有导航、主题、国际化、Query 和 MMKV 保留。
- `modules/demo-a` 与 `modules/demo-b`：两份独立远程入口，共享宿主 React/RN。
- 宿主验收页面：独立加载状态和模块错误边界。
- 双平台模块构建及 manifest 引用文件检查，拒绝缺失文件、错误模块身份和路径越界。
- iOS Pods 最低版本配置固化为 15.1；仅本地地址允许 HTTP，其他 Android 地址保持 HTTPS。

## 本轮验证

| 验证 | 结果 |
| --- | --- |
| TypeScript | 通过 |
| 修改的应用源码 ESLint | 通过 |
| TCM 原有 Jest | 3 套件、8 项通过；使用补齐后的原生 mock |
| 制品校验器测试 | 4 项通过 |
| 两模块双平台构建及文件校验 | 通过 |
| Android Release | 构建通过，最终代码在 API 34 arm64 模拟器显示模块 A 和 B |
| iOS Pods | 86 个 Pods 安装通过 |
| iOS Release | 构建通过，iOS 26.5 模拟器显示模块 A 和 B |
| 模块服务不可达 | 双端显示兜底，宿主存活；恢复服务并重启后两个模块恢复 |
| 冻结锁文件安装 | 通过 |

构建和运行证据位于本地 `artifacts/`；该目录包含可重建制品，不纳入源码。iOS 使用之前下载的同版本 RN 原生依赖压缩包作为缓存，原生工程重新编译。当前验证不是无缓存新机器验收。

## 后续阶段

P0 核心组合已跑通，版本见 [版本基线](p0-version-baseline.json)；独立干净环境重建验收仍待完成。P1 实现统一基础 SDK、网络模块及原生网络桥接、图片加载和基础能力验收页面；P1.5 实现扫码调试，优先远程调试包，再接本地开发服务；P2 实现可靠离线安装与恢复；P3 自部署管理；P4 CI 与模板生成；P5 真机及整体验收。

当前静态文件服务只用于本地集成，不具备签名、灰度、权限、审计或可靠回滚。Android Release 使用模板测试签名；包名和 iOS 工程名仍为模板值。正式发布前需要完成身份配置、签名和发布门禁。

## 运行证据与修复

- [Android 在线页面](../artifacts/android-runtime/android-screenshot.png)与 [View 树](../artifacts/android-runtime/android-uiautomator.xml)。
- [iOS 在线页面](../artifacts/ios-runtime.png)。
- [Android 不可达兜底](../artifacts/android-unavailable-fixed/android-screenshot.png)与 [iOS 不可达兜底](../artifacts/ios-unavailable.png)。iOS 该截图采集于随后安全区布局修正前。
- [Android Release 日志](../artifacts/android-release.log)、[iOS Release 日志](../artifacts/ios-release.log)。

故障注入发现仅页面 ErrorBoundary 无法拦截 Federation 构建加载路径的致命错误；已增加宿主 runtime plugin，在 onLoad 失败钩子返回提示模块。该提示不应在后续发布健康检查中记为业务模块健康，也不代表离线业务可用。渲染异常继续由独立页面错误边界处理。

本地模块服务保留在 127.0.0.1:9100，Android reverse 已配置，便于查看两端页面。恢复远程模块目前需要重新启动 App，不承诺进程内重试或在线换版。

## 新增确认需求

扫码调试已列为必备能力，当前尚未实现。协议、隔离要求和双端验收见 [整合方案第 14 节](app-foundation-integration.md#14-扫码调试模块)。实现顺序为扫码/链接解析、兼容校验、远程包下载运行、退出恢复、本地开发服务。

网络模块、原生网络桥接及图片加载已明确列为 P1 默认能力，详见 [整合方案第 15 节](app-foundation-integration.md#15-网络模块与原生网络桥接)和 [第 16 节](app-foundation-integration.md#16-图片加载模块)。当前只有相关底层依赖，统一接口及专项验收均未完成。本次仅更新文档。

## 三端范围与后续任务

鸿蒙新增 H0 兼容验证与独立宿主，网络、图片、扫码、模块更新、监控和 CI 均需鸿蒙适配。当前已新增鸿蒙无签名 Debug HAP 构建证据，仍无设备运行证据。全部核心任务 C01—C36、鸿蒙工作包 H01—H08、按需扩展 E01—E12 已落地到总清单；未列为已验证的能力继续保持待开发/验收。

## P1 首批子 agent 开发与主验收

新增 foundation-core 与 foundation-sdk 的初始化/作用域/事件/能力调用核心，并在双端宿主诊断页实测；尚未替换全部模块生命周期或提供原生 transport。模块制品契约、文件摘要清单、工程输入 runtime 指纹、生成/校验工具已交付。统一 36 项测试通过，双端 Release 编译与页面复验通过。

任务分工、验收证据和剩余范围见 [开发看板](development-progress.md)。C03/C04/C06/C17/C18 均仅部分完成，H01/H03 为前置证据完成，整项保持待验收。原生网络、图片、扫码、可靠安装和自建发布未因此完成。

## P1 第二批成果

环境/会话共享核心、网络请求策略与 fetch adapter、文件服务接口及 Node 磁盘 adapter 已实现；真实会话/网络组合测试通过。Android/iOS Release 页面实测 HTTP 成功与超时终态，累计统一回归 82 项通过。鸿蒙独立最小宿主产出无签名 Debug HAP，主 agent 复验包内 bundle 和两 ABI 动态库。

新增代码为 C07/C08/C10/C11/H02 的局部交付，不是整项完成。自定义原生网络桥接、三端文件/安全存储、图片、扫码、完整升级和自建发布仍待开发，鸿蒙未安装运行。详细边界与证据见 [开发看板](development-progress.md)。

## P1 第三批成果

Android/iOS自定义原生网络request/cancel桥接与小文件adapter已接入新架构legacy interop；Release模拟器实测HTTP成功、超时、重定向拒绝、响应超限、小文件读回和公共图片显示通过。累计统一105项测试通过。鸿蒙base/A/B静态图与无签名HAP打包检查通过，未设备运行。

当前网络不再只有fetch adapter，但原生上传下载、TLS分类和鸿蒙网络仍待开发。文件服务限小文件桥接，安全存储/大文件/完整安装未实现。图片首版仅公共HTTP或本地asset，私有缓存与清缓存未实现。详见 [第三批看板](development-progress.md#第三批分工与验收)。

## P1 第四批成果

Android/iOS现在提供原生流式下载、受控目录事务、SHA256/P256、安全存储与本地Re.Pack执行；内部诊断模块实际挂载后确认健康。共享安装/回滚指针、DebugSessionController和混合路由核心已实现。自部署Node24/SQLite调试服务可创建/撤销短期会话、生成真正QR，服务HTTP/重启与QR像素扫描测试已通过。累计172项自动测试通过，双端Release和宿主类型/Lint通过。

鸿蒙新增真实ArkTS/C++网络、文件与安全接口，HUKS加密凭证支持64KiB；无签名HAP构建/制品校验通过，设备运行仍未验收。Android/iOS仅模拟器，本批不等于整个C09/C19/C20/C21/C24/H06完成。

明确保留：相机扫码与移动调试会话端到端、真正重载/Fast Refresh、三端混合路由adapter、坏安装修复/签名轮换、组合发布、上传/进度、私有图片、完整生命周期/配置/可观测、发布管理/RBAC/灰度/CI/生成器和真机矩阵。最新细节和证据见 [第四批看板](development-progress.md#第四批分工与验收)。

## P1 第五批成果

新增安装journal/quarantine修复、OS锁及签名元数据替换；启动generation/失败计数/回退共享逻辑。Android/iOS原生扫码和重载已实现及构建。Android实际系统链接完成会话下载执行与健康确认，同进程JS boot 3→4证明原生RN重载；默认发行宿主实际禁用调试。累计193项测试，TS/Lint通过。

RN默认URL无法解析自定义调试scheme，已在入口最早安装标准polyfill并直接执行实际库源码回归。更新依赖后调试会话须匹配新runtime指纹，不能复用旧链接。

鸿蒙新增公共/账户私有图片、持久LRU/TTL、扫码/重载与文件锁，策略测试及无签名HAP构建核验通过；无设备运行。相机识别、iOS系统确认后的流程、退出/切换/撤销/到期、Fast Refresh及完整三端门禁保持待验收。第六批发布控制面、日志和鸿蒙本地更新adapter开发中，未列完成。详见 [第五批看板](development-progress.md#第五批分工与验收)。

## 第六批成果（历史记录）

自部署发布API、首版管理台、日志持久层/宿主诊断及JS符号服务已实现，241项统一回归通过。真实签名RN模块已通过服务上传/发布，管理台实际浏览器登录/环境权限/组合/渠道读取通过。双端原生日志进程重启保持已验证，移动真实上报仍待。

修复安装库存目录路径重复问题，4项新增回归修前失败、修后通过，双端和鸿蒙重新构建。鸿蒙shared base已接完整controller/持久handoff/new realm/ready健康确认，默认可信配置仍禁用、无设备运行。三端正式发布消费、完整C/H、S3/CI/运维和真机门禁继续保留。证据见[第六批看板](development-progress.md#第六批分工与验收)。

## 第八批成果

双端raw/multipart流式上传、进度、取消、TLS与响应限制各22项真实探针通过；图片账户隔离/cache/token view的五类显示及跨进程disk命中通过。原生JS前账本、连续失败恢复页、显式retry和账本丢失fail closed已取得运行证据；iOS旧入口引用和安装身份迁移问题由实际运行发现并修复。新A+B组合及native健康回执已回归。

308/308统一测试、独立组件8/8、TS/Lint及完整A/I Release构建通过。鸿蒙v3可信fixture与双ABI内部HAP核验通过，无设备运行。以上为局部能力验收，C12/C13/C25仍有网络状态/原生页/性能/全局reload/完整故障与事务门禁，其他C/H照总清单继续。证据、分工与下一批入口见[第八批看板](development-progress.md#第八批分工与验收)和[差距审计](tasks/batch9-gap-audit.md)。
