# iOS R8 Keychain 兼容初始化验证

状态：2026-10-21，源码/主机、独立 SDK 和完整新产物验收通过；全新实例实际初始化返回 UNKNOWN。主控和运行独审均完成，原 UNKNOWN 不升级。R7 及全部旧现场保留。

- [x] 固定 R7 历史 40 文件为基线，八项明确变更、其余 32 项不变；历史 native22 仅一个 Keychain TU 移植已审两个 helper 和两个属性 guard，其余 21 项不变。
- [x] 新 AppID 为 `com.foundation.c05.ios.s2probe.r8`。源码默认关闭，构建启用与运行准入分别核验。
- [x] 嵌套诊断 schema2 仅增加五个布尔事实；旧 16 字段、一次 limit10 查询、最多九行/十行不遍历、原主错误和 UNKNOWN 不重试保持。
- [x] 作者与独立审查各自实跑 21 条 macOS 主机命令：52 项诊断、21 项协议/POSIX、55 项控制器/schema 测试通过；独审另加 53 项纯数据边界通过。
- [x] 控制器原 Commands/Controller、签名、截止、nonce/PID 和退出逻辑保持；保护至少 36 个旧实例及 R2—R7 六个失败现场。旧协议只改 AppID，所有诊断事实为真仍不能授权再次启动。
- [x] 主控逐项核验作者 240 项及独审 499 项证据，源码 40 成员归档一致。
- [x] 新独立 SDK 准备固定 SDK27.1、最低 15.1、arm64/x86_64、本地模拟器 ad hoc 路线；尚未授运行资格。
- [x] SDK 准备独审通过；主控单次实际构建 exit0，子进程约 4.98 秒、含检查总计 5.32 秒；source40 不变、所属进程组退出，无 normal residual。
- [x] 主控直接核验新产物六个架构切片的 435 个签名代码页、XML/DER、special slots、资源封印和 26 个 C-family objects；准确使用新 AppID/native 摘要，未复用 R7 数字。
- [x] 独立完整产物复核：PBX 实际 14 TU、28 objects、Swift bridge、六条链接、四份 filelist、435 代码页/22 special slots；9 条官方只读检查全过。主控核验独审 167 项证据并迁移纯重放通过。
- [x] 全新实例完成单次创建/启动/安装/首次 launch；20 条子命令（15 simctl、5 ps），外层另启动一次控制器；六轮库存保护保持全部旧 36 实例不变。
- [ ] 初始化实际 UNKNOWN，`E_INBOX_KEY_STATE_BLOCKED`；按协议停止，冷恢复与故障阶段未执行，不能计 S2 通过。
- [x] 运行独审通过：131 项公共证据逐项核验，20 条子命令和一次外层启动的计数、PID/nonce/schema、六轮保护及 UNKNOWN 停止均一致。
- [x] [整批归档](../../artifacts/p1-c05-ios-s2-r8-root-r2-freeze-validation.json)：450 项证据加 manifest 共 451 成员，源码/SDK/运行边界与独审结论逐项固定。首轮主控归档 helper 误判数组清单格式失败，保留原记录；修正仅影响归档读取，不重跑 SDK 或运行。
- [ ] 当前 Main31、S3abc/Journal 和完整 Store/Ingress/Session 运行验收。

这片验证历史 S2 初始化兼容性。源码移植的属性策略与已合入实现逐字一致，但没有将当前 S3b 删除接口搬入历史探针，因此不能声称运行了当前 Main 完整实现。生产 Keychain 工厂分配失败没有故障注入；本片诊断工厂的 null/throw mock 只证明诊断保留主错误。

新 native 摘要为 `65a1956a9f679cb30b4431d2fc35c0fa04225d4939b5eb48c2a3c74802a33b0d`。采用明确的新 v2 域及 22 项相对路径/大小/SHA 的稳定 JSON 编码，精确 preimage 随证据保存；没有假称复算或沿用历史 34c5 摘要。源码内部五份旧计划/校验文档保持原字节、只作历史记录；R8 active 合同独立，不借旧回执授权。

新 SDK 合同预期 host 主程序 XML/DER 为空，库没有 host entitlement slot，主程序/preview 两架构的模拟 entitlement 为准确 own3。此预期必须由新实际产物证明。原控制器保留的 `sourcePlanHostLaneVarianceAccepted` 字段仅兼容历史命名，不能将 R7 的已观察差异写成 R8 新实际差异。没有证书、profile、Team 资格或真机发布声明。

首轮主机测试在第 13 条命令因 fixture 的 `auto` 推导触发 Werror，原 118 输入及日志保留；仅修正 fixture 类型，第二轮实际 119 输入保持不变。执行器旧输出键含 118，最终回执明确实际为 119，未改写已执行记录。

[主控源码接受](../../artifacts/p1-c05-ios-s2-r8-source-root-r1/validation.json) · [生产兼容修复](c05-ios-keychain-attribute-compatibility.md) · [R7 真实失败诊断](c05-ios-s2-diagnostic-r7-root-validation.md)。

源码/主机和 SDK 准备已形成[独立归档](../../artifacts/p1-c05-ios-s2-r8-source-host-root-freeze-validation.json)，816 项证据加 manifest 共 817 成员，逐字节复算。实际 SDK 记录为 `/Users/lee/.cache/foundation-owned-ios-builds/r8-sdk-prep-2doa4dsl/future-root-approved-sdk-execution/result.json`；[主控产物证明](../../artifacts/p1-c05-ios-s2-r8-artifact-root-r1/validation.json)属于部分结构验收，不授运行资格。

## R8 实际运行结果

新实例 `5EACF152-FD5F-4479-B8C9-14F0EC8923F2`，PID 52164；控制器约 26.13 秒结束。一次创建/boot/install/launch，terminate 为零；20 条子命令及外层控制器所属进程组均退出。失败现场保留，不自动重试。后续必须保护全部至少 37 实例及 R2—R8 七个失败现场。

初始化后的唯一属性查询返回一行：同步属性为 CFNumber 且为无损整数零，ACL 为有效 SecAccessControl，新默认 ACL 创建成功，但 `CFEqual` 比较为 false。样本保留 `productionCauseIdentified=false`；不能据此认定单一生产根因或放宽 ACL。namespaceCount=0/预检 -25300 属于 BEFORE_NATIVE，不能当作异常后命名空间为空。

外层原始结果含固定 `runtimeExecuted:false` 占位；实际运行由子命令、PID 和原生报告证明，主控单独记录该语义问题，未改写原始结果。[实际结论及边界](../../artifacts/p1-c05-ios-s2-r8-runtime-outcome-root-r1/validation.json) · [完整产物接受](../../artifacts/p1-c05-ios-s2-r8-artifact-root-acceptance-r1/validation.json)。
