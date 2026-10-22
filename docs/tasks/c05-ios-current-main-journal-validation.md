# 当前 iOS Main 与 Journal 验收

当前源码已更新至CI43：StoreJournal mode0/1及Files/Head窄改已合入、Main Sources38。下方B1原生五阶段对应此前冻结的Inbox16源码，不覆盖本次V2改动；本次新增SDK/端上运行尚未验收。

最新实际运行（2026-10-21，R4）：已在新独占实例完成五次启动、四次终止。首次提交v2、冷恢复v2、第二次提交v3、非递增提交拒绝且v3不变、删除自身inbox.lock后拒绝且不补造，五份原生报告均为PASS。主控已重放全部报告并只读核验最终文件集合、文件SHA与支持的stat字段。[五阶段主控复核](../../artifacts/p1-c05-ios-mainjournal-b1-native-five-root-r1/validation.json)。[独立同批复核已通过](../../artifacts/p1-c05-ios-mainjournal-b1-native-five-peer-root-r1/validation.json)：107项原输入逐项重哈希，主控另在副本重放完整读取器及27项边界检查，另2项默认拒绝通过。源码、单次SDK、产物、四轮运行和失败、五份原生报告及独审已[统一归档](../../artifacts/p1-c05-ios-mainjournal-b1-final-freeze-root-r1/validation.json)，1019项、SHA256 `7c87cf9c491022d5641efda1587d1f1adbfe2d4b7e167af91419a9cc5b635b6d`。

原R4批次仍为UNKNOWN：第五份报告校验遇到APFS父目录nlink由5降至4，旧合同仅允许其mtime/ctime变化。新只读适配器仅对单个regular/0600/0B/nlink1锁文件删除，允许该父目录nlink不变或恰好减一，其余树、身份、内容、provider、版本与nonce规则不变；不修改原f6b合同、App或五份报告。实际29条simctl命令全部物理闭合，原39实例的最终定义/状态保护通过，两个容量计数原样观测；未伪造第30条命令或将原批次升级。新实例EF302EC9-82D5-4D4D-9343-07DDB33675F8及最后PID49077现场保留，后续最低保护40实例，不查询该PID当前状态。

这证明当前Inbox16的有限原生基线；真实pending-WAL切点恢复、S4新Store/Session/Ingress、完整RN应用和发布仍未完成，也没有独立枚举系统Keychain namespace数量。

当前截点（2026-10-21，Main R5）：稳定出生身份模块已通过 B0 R2 的58项实际主机检查，包括同PID真实exec、超时和正常退出后残留反例。Main R5 单次 xcodebuild 返回0、日志 BUILD SUCCEEDED；原控制器因三个已观察的逃逸 ibtoold 仍存活，整批保持 `NORMAL_EXIT_WITH_REMAINING_OWNED_OR_OBSERVED_WORK` / FAIL / physicalGone=false。之后仅对这三个PID执行的两次限定只读查询均未发现它们，不重写历史失败。

独立结构reader实际执行一次，31个PBX源码单元在两ABI产生56个C/ObjC++及6个Swift对象；四个薄链接、四个最终切片、五项PBX资源及三个框架复制链通过。主控另行核验1262项独审材料和1293项实际读入输入。[主控结构接受](../../artifacts/p1-c05-ios-main-r5-structural-peer-root-r1/validation.json)。这是 CI37/1091/env2 的结构结果；SKIP_BUNDLING=1，没有完整JS/Hermes应用bundle或运行验收，也不涵盖后来合入的S4纯格式文件。

新14项依赖/生成差异逐项审查：React-Core-prebuilt十文件Release→Debug及配置标记；provider模板生成变化；新Package.swift；packager.env。Package.swift的依赖路径实际指向不存在的外部 `/node_modules/react-native`，本轮未见采用记录，属于未消费的生成缺陷，不能授权未来直接复用该源码树。原失败、旧输入及产物保持。

Journal B0 R2 源码与58项主机检查已接受；独立 B1 新目录精确复制49源码，原生16单元加3探针单元，单次180秒child/200秒总预算。实际单次SDK构建5.758秒、控制器6.204秒，返回0，已观察的工作均退出；49源码不变、原生32输入仍匹配当前Root。新增元数据仅四层空workspace目录，已独立审查。[实际SDK与输入复核](../../artifacts/p1-c05-ios-mainjournal-b1-sdk-root-r1/post-input-root-review.json)。主控及独审已接受实际38对象、2薄链接/2切片、249代码页、14特殊槽、XML/DER权限及资源；实际产物为四文件直接主程序，没有debug/preview dylib，host权限空与模拟器own3节分开核验。[完整产物接受](../../artifacts/p1-c05-ios-mainjournal-b1-artifact-root-acceptance-r1/validation.json)。读取器旧日志key和旧Swift头假设的两次失败保留，SDK没有重跑。

五阶段运行首两次入口均未创建、安装或启动设备：R1的外层HOME与scope.hostHome冲突；R2纠正环境后两次全局只读list发现38个旧实例中的10个仅dataPathSize数值变化，其余定义、状态、字段和集合一致，控制器按原逐对象规则停止。另发现CLI把SystemExit捕获为exit2。原输出完整保留。R3只把dataPathSize作为原样观测及差异记录，所有其它字段、未知字段、字段presence和旧UUID仍严格保护；修正CLI/HOME并绑定新的精确输出路径，不声称旧数据内容逐字节不变。新控制器及运行验收继续推进，尚无五阶段通过结论。

以下状态与表格保留为R4及早期历史截点，不覆盖上述R5/B0 R2进展。

状态：2026-10-21，A0 完整准备包及18项主机检查已通过。本轮 Main SDK 实际执行一次，但控制器报 `OBSERVED_PID_REUSED` 后中止，构建失败，尚无可接受的完整 Main 产物。B0 初稿独审发现两项问题，正在修订；本轮 Journal SDK、签名、设备及真实 Keychain 验收尚未执行。

A0 控制器初稿在执行前被主控及独审拒绝：缺少身份时跳过物理等待、未锚定同进程组成员的归属，以及主机 finally 的截止时间未闭合。R3 修订已由主控执行唯一一轮主机验证，18项通过，7个真实测试进程组及3个 fork 子进程按各自边界退出，外层调用含 finally 与回读共21.485秒。两项记录写入/首次进程查询故障实际执行双 wait 和 poll，未对未验证身份发信号，UNKNOWN 不升级；正常退出后残留仍永久失败。原初稿和静态拒绝保留。[主机实际回执](../../artifacts/p1-c05-ios-main-ci37-host-r3-root-r1/validation.json)。完整准备包82,257项和归档82,258个成员已由主控逐项验证；独审发现 SDK 查询缺绝对截止时间，Root R4 调度器只增加截止时间并固定旧准备根目录，复核后执行。

该次 SDK leader 以 -15 结束，构建阶段12.228秒、总计31.943秒，日志为 `BUILD INTERRUPTED`。原控制器将 comm/command 纳入进程身份，而这些字段可随 exec 改变；失败记录没有保存触发异常的准确新旧行，所以目前不能确认是合法 exec、实际 PID 复用还是观察时序问题。新修订采用独立进程出生信息，须先完成同 PID exec 的实际主机验证再安排新的构建。原 SDK 返回时仍有两个已观察的逃逸 ibtoold，未向其发信号，原 physicalGone=false 保留；之后两次限定原39个 PID 的只读查询均未找到它们，仅作为稍后观察，不把失败升级为通过。

独审逐字节解释17项依赖文件由已有 Release 归档切换为已有 Debug 归档，以及三层 SwiftPM 目录和一个 `Debug` 配置标记。主控另行核验该变化及1091项源输入；这些解释不代表完整产物通过，也不自动授权复用失败构建的全部元数据。[失败记录与独立复核](../../artifacts/p1-c05-ios-main-ci37-failure-triage-root-r1/validation.json)。

固定基线为 CI37 的1091项输入，源码摘要为 `504ddb36a84068555961926079ce40ec123601381c5cab337b6306e3ca92001b`。后续 Root 合入 S4 P0 不追溯改变本轮基线。Main 真实 PBX Sources 包含31个编译单元，其中 Inbox 为16个；历史 S2 R9 原生树不能替代当前代码。

| 验收范围 | 内容 | 当前状态 |
|---|---|---|
| A：Main 结构编译 | 当前 Main31、Pods/RN、arm64 与 x86_64、实际对象/链接/资源闭合 | 准备通过；一次 SDK 失败；控制器修订中 |
| B：Journal 原生运行 | 当前 Inbox16 及完整传递头，独立正常 Xcode ad-hoc 探针 | B0 原生输入已冻结；控制器和产物树校验修订中 |
| 待提交恢复 | 实际命中持久 WAL 前缀，进程退出后由真实 recover 恢复 | 单独方案，未授权执行 |
| 完整 RN App | 本轮 JS/assets/Hermes、实际离线或明确 Debug 入口及业务运行 | 待实施与验收 |
| S4 Store/Session/Ingress | 真实来源、权限、同事务账本、RN provider 和 Host 接线 | 待后续 P1—P4 |

## 验收 checklist

- [x] 主控核验合同203项材料、194项捕获输入和 CI37 全部1091项源文件。
- [x] 从实际 PBX 推导 Main31 与 Inbox16，而非沿用历史数量。
- [x] 将 Main 结构编译和原生 Journal 探针分为独立授权、独立产物与独立运行结论。
- [x] A0：冻结完整源码、两项环境替换、依赖/工具输入、默认拒绝 runner 和主机反例。
- [ ] A1：单次双架构 SDK 构建；核验对象、链接、资源、完整依赖变化和进程收敛。
- [x] 保留 A1 首次失败、原始日志、源文件未变证明及后续有限观察；未取得完整构建通过结论。
- [ ] B0：冻结精确当前原生输入、探针、报告合同、控制器和主机反例。
- [ ] B1：单次正常 Xcode SDK；实际签名、代码页、资源和产物独立审查。
- [ ] B2：新独占模拟器固定五阶段运行；每个阶段实际报告和磁盘证据独立核验。
- [ ] 实际 pending WAL 恢复、完整 RN 运行、S4 真实来源及发布验收分别闭合。

五阶段固定为：首次真实 bootstrap/seed 并提交 version2；新进程恢复 version2；提交并恢复 version3；拒绝未递增版本且磁盘不变；最后仅移除本次实例的 inbox.lock，验证拒绝且不补造。当前公共 provider 没有 namespace 明细 getter，探针只报告实际 typed 结果、headCount 和 provider 内部校验的有限结论；namespaceCount 标记为不支持，不能写死数量或冒充独立现场枚举。

准备和执行都保留严格边界：canonical Users 私有目录、不修改 Root 或旧冻结输入、旧设备不变；生产默认入口不变；不引入生产测试端口。正常 leader 退出时若仍有已观察工作，整个控制器保持失败，稍后退出只能补充事实，不能升级为成功。未知依赖变化必须逐项审查，编译成功不自动证明依赖可复用或可发布。

完整原合同与白名单保存在 [冻结准备合同](/private/tmp/ios-main-ci37-next-prep-contract-jf207iep/CONTRACT.md)，主控核验见 [接受回执](../../artifacts/p1-c05-ios-main-ci37-contract-root-r1/validation.json)。历史 Main 的 whole-batch FAIL 和历史 R9 的有限成功均保持原结论。
