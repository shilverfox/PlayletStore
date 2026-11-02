# 十项整改状态

更新：2026-11-02。**项目尚未完成整体功能验收。Android R21 的 A 单模块 Debug 已通过真实扫码、渲染与持久模块指针健康；iOS正常OTA已通过；B取消已通过但B2执行失败，iOS真实故障与控制面回滚已通过；C32三端原生采集仍在补齐。** 最新本机交付集合为 R23，源码 `4bc49b6`；可下载不可变候选仍为 R21；运行结果按实际 SDK 图分别记载，不能把包版本更新当成系统通过。

## 当前交付与运行

<!-- prettier-ignore -->
| 范围 | 已确认事实 | 当前限制 |
| --- | --- | --- |
| SDK 交付 | R23共42份npm tar／886成员：6新包314成员，36包原字节复用572成员；全成员SHA／66条精确边／175原生API文件及237 TS源与产物核对。R21可下载外层归档保持原字节 | R23 iOS外仓Release构建、保留数据安装及1.0.12独立双模块QA通过；正常G4 OTA已通过，真实故障／回滚已通过。R21冷启动、A与公开重载通过，B待验。候选封存不表示整体通过；长期包源／远端runner暂缓 |
| Android R21 A | 公开 SDK 的真实 QR→会话／下载→验签／完整 inventory→render→持久模块指针健康通过；A artifact `d15955…9d1fc`、generation3，10 文件全 SHA 匹配，current 正确、launching／candidate 均 null、模块失败数0；实际截图 active | 首次保留状态恢复约500秒；无时延达标声明。只属于该 A Debug 范围，不是 Production OTA 或 NativeBoot release health ACK、真机资格 |
| Android B／恢复 | A2及公开EXIT重载通过；B1在途32KB取消后622ms观察到peer-input-eof、服务流关闭与UI closed，原生文件清理完成 | B2完整下载后实际execute/scope-timeout，自动RN重载也超时；失败事实保留。后续保留数据诊断冷启ready，但不授予B2成功；尚无B3 |
| iOS正常OTA | R23实际A/B1.0.12独立QA通过：两组件显示、20端上文件与两签名结构核对，NativeBoot gen28 healthy／acknowledged，无pending／firstFailure；Root独立读取与截图复核。真实API发布／CAS后，G4正常OTA双组件、native健康、backend accepted且唯一healthy row、outbox空均通过；Root独立端上复核 | 同二进制13真实故障→真实rollback API G6→12健康、失败事件自然补报、outbox空均已通过；旧G3丢回包真实duplicate重试后队列已空。旧G3、1.0.10／1.0.11失败保持原身份 |
| Harmony | 公开 HAR／默认薄壳 HAP 实际构建；Session2／HUKS 受控 Image 首次／冷启通过 8 barrier、16 张系统截图 | owned API23、fixture 账号、unsigned 开发 HAP；不扩大为 Source3、真机或生产认证支持 |

证据：[R23包集合](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/sdk-r23-package-set-receipt.json)、[Android A 实际通过](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r2/scan-active-a-result.json)及[渲染截图](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r21/device-public-host-r2/active-a.png)、[iOS 旧失败上报恢复](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/runtime-recovery-r2/failed-outbox-recovery-receipt.json)、[1.0.7 独立 QA](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/runtime-qa-r1/final-good-qa-report.json)及[正常 OTA 失败现场](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-observation-r1/normal-ota-good-r1/runtime-r1/late-terminal-r2.json)。Debug 模块指针健康、独立 QA 的 NativeBoot 健康和正常 OTA 健康是不同结果。

R20 Android 修复将字符串 UTF-16 校验与转义合并为一遍，并由原 reducer 计算清理完成状态、使用既有 confirmation WAL 原子提交 head 与 proof；保留 clear 独立 WAL、原有预算及授权检查。[原生回归与组合库编译](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-cleanup-finish-confirm-r20/source-freeze.json)已通过；[纯数据 ART 比较](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/attach-utf16-quote-proposal-r1/art-r1/report.json)只说明编码 CPU 改善，[实际重载仍失败](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r20/device-public-host-r1/post-a-reload-host-result.json)，不扩大为时延达标。

R21 在此基础上改为单个局部缓冲区递归写出 canonical；`uint`、授权及持久化协议保持，未引入缓存。[实际编码差分及原 typed／加密回归](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/attach-canonical-builder-product-r21/source-freeze.json)、[7项 WAL 回放及唯一库编译](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/canonical-builder-product-r21/h-validation.json)通过；[公开 fixture 比较](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/attach-canonical-builder-proposal-r1/review-summary.json)混合输入约减少17% CPU，独立 quote wrapper 的 JVM 回归同时保留，不能据此授予 App 时限资格。后续两端重型运行错开，不抹去既有并行环境失败。

R19 ReleaseRuntime `.13` 只修正 JS permit／健康 clock 的启动相位：完整准备、真实 native begin 返回与 fresh policy 后才开始；迟到 begin 和实际 outcome／started／pending／installer／local 收尾后，最后关闭共享 NativeIO。严格编译 8 源仅 `host-controller.js` 变化，全部 `.d.ts` 与 142 个其他 dist 保持；实际 compiled Controller **28／28 通过、0 跳过**。NativeBoot 独立原生 15 秒截止没有延长或重置，仍可能更严格；组件通过不授予当前 OTA 成功。

相同完整 inventory／签名字节直接复用的安装器修复已有 iOS no-op 系统证据，但不能据此跳过执行／健康。既有[独立双模块 QA](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r1-build/boot-attach-r3/runtime-qa-r1/actual-good-qa-report.json)也只保留其 QA 范围。旧 R12／R13／R15 失败、R14 ART 分支撤回及其他组件回执只按原身份保留短索引，见[测试报告](testing-report.md)。

R22 增加可选 `controlTimeoutMs`，仅显式配置时传入控制面 provider／request，省略仍保持原默认；实际 compiled 3项通过、0跳过，[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/release-control-timeout-r22/compiled-regression.json)。传输预算、JS及NativeBoot截止保持。iOS1.0.10独立QA实际失败且未发gate／publish，[失败回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/control-operation-budget-r1/runtime-qa-r1/final-qa-failure-report.json)保留；R22外仓npm及Pod正常重试成功，Release构建经Root独立复核372输入和3脚本。保留161文件安装后，1.0.11独立QA实际失败：phase8加载阶段`ModulePolicyError`，20文件下载完成、NativeBoot gen27 failed／acknowledged；[失败回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r22-upgrade-build-r1/runtime-qa-r1/final-qa-failure-report.json)。原生begin返回至两次load结束约16.3秒，但具体策略错误码仍unknown，不直接推断根因；没有gate／publish。

R23由实际iOS栈采样中的严格解析热点驱动，仅将`FSC3Parser::string()`改为256个UTF-16单元局部缓冲；其余解析、校验、授权、数据格式与原截止保持。固定老解析器对照**142,523输入**、完整codec与iOS SDK编译、迁移／WAL原2项及runner26项均通过且0跳过，[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ios-parser-string-product-r23/report.json)。短macOS host比较CPU中位数20.21→7.80毫秒，不能当作系统性能资格。R23新消费者1.0.12实际双模块QA healthy／acknowledged已通过，[报告](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/runtime-qa-r1/final-good-qa-report.json)及[Root独立端上复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/runtime-qa-r1/root-native-health-and-files-review.json)；[正常OTA G4全闭环](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/normal-ota-r1/runtime-r1/final-normal-ota-report.json)及[Root实际20文件／5关键文件／指针／空队列复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/normal-ota-r1/root-final-device-review.json)也已通过，故障与控制面回滚已通过。

iOS同一R23二进制已完成1.0.13条件模块真实渲染故障→发布API回滚G6→1.0.12双模块健康。G5失败上报因本轮取消信号持久留队，在回滚冷启动自然补报，后端G5 failed／G6 healthy各唯一记录，最终outbox空；13 count1与历史失败计数保持。不是同轮即时后台ACK或自动UI回退声明。[最终回执](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/final-rollback-report.json)、[Root端上20文件／5关键文件／Boot与指针复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/root-independent-device-review.json)、[Root只读后端复核](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r3-build/sdk-r23-upgrade-build-r1/fault-rollback-preparation-r1/rollback12-r1/runtime-r1/root-independent-backend-review.json)。

## 十项整改

<!-- prettier-ignore -->
| # | 整改项 | 当前已具备 | 退出前仍需完成 |
| --- | -------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1 | 版本依赖交付 | 42 包精确坐标、依赖闭包、不可变归档；外仓真实安装／升级及原生构建，R21 可下载候选封存 | 完整运行闭环、独立团队接入演练；新资格用独立证据关联固定归档 |
| 2 | 原生能力边界 | 可复用能力包化，宿主初始化／配置／胶水及退出条件已登记 | 业务接入边界和跨平台差异继续核验，不能宣称三端功能等价 |
| 3 | 统一模块协议 | 身份、签名、兼容、安装、健康及回退合同与公共运行时 | 完整多模块运行和 Production OTA；Harmony 按实际支持范围接入 |
| 4 | 跨端行为一致 | 公开桥／声明基线、共享向量、实际源码回归 | 系统差异、旧数据及恢复组合分别验收；不支持项不能靠统一接口补齐 |
| 5 | 可靠性机制 | 密钥、持久化、恢复保证和风险矩阵保留 | 用真实业务故障及数据评估简化收益，不以测试数量判定复杂度 |
| 6 | 自研范围 | 维护库存、替代方案与适配边界已记录 | 明确负责人、持续维护成本及替代试点效果 |
| 7 | 产品／调试边界 | 发布白名单、独立入口／构建变体、身份清理和默认拒绝 | 完整安全审计、正式包权限及真实业务场景核验 |
| 8 | 版本与补丁 | 精确依赖、API/BOM、支持组合和补丁退出条件 | 新组合／移除补丁的升级回归；未经验证的平台不扩大支持声明 |
| 9 | 工程化 | Git 分项提交、严格编译、统一回归清单／JUnit、CI 与自部署定义 | 干净 runner 复现；长期包源／远端 runner 依用户要求暂不部署，无远端执行或异机备份声明 |
| 10 | 使用者文档 | 快速开始、公开 API、生成器、升级与排障入口 | 无原作者参与的接入、定位故障、维护与安全发版演练 |

已按[审核计划执行回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ios-derived-cleanup-r1/apply-receipt.json)清理约 1.88 GiB 可重建缓存／中间对象，主 iOS DerivedData 约 8.56 GiB；36,158 个保留文件及 4,912 项关键 SHA 保持。R21 外层候选已封存；[DeepLink 生产压行](native-host-retirement.md)已由 103 降为 0，tools内部30条长行已降至0，14份Python整AST、2份JS归一化AST及生成字符串字节保持，Swift非空白字符保持；[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/tools-format-completion-r1/report.json)。Swift场景旧导入接线另修复后[3项通过](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/tools-scene-harness-repair-r1/report.json)；公开生成器13条也已清零，7类实际CLI生成共296文件逐字节一致；[回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/tools-public-template-format-r23/report.json)。CLI随新坐标交付，旧归档保持。

## 功能与验收缺口

<!-- prettier-ignore -->
| 范围 | 已实现边界 | 仍需闭合 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Debug／多 bundle | 公开控制器、扫码、受控传输／验签／执行与关闭屏障；R21 A及GUI重载、B1真实在途取消通过 | B2实际执行及自动重载失败，需要修复并重新验收成功与active冷恢复；不把诊断cold ready当作模块成功 |
| Main 调试适配器 | [适配器](../../apps/mobile/src/foundation/host-session-identity.ts) 已跟踪真实任务和关闭回执；19 项竞态回归及严格类型通过 | 原超时不变；仅真实失败可显式重试，无效已返回回执隔离身份；真实宿主组合及身份切换仍待验 |
| 执行与健康语义 | 准备／执行／确认分离；URI 解析移入 prepare，native evaluate 授权／签名／实际字节检查保留；原 15 秒 execute／ready 和完整 inventory 不变 | A 已取得真实持久模块指针 receipt；B 取消／恢复和切换仍待验。abort 不代表已发原生写撤回，取消后不能任意复用绑定；不与 NativeBoot release ACK 混同 |
| NativeSession | A/I schema3、可信来源认证接口、类型化 WAL、四域 enrollment／清理／候选与回执；匿名保留数据恢复有实际证据 | 真实登录态 provider、账号迁入／刷新／退出、历史数据及完整故障迁移；当前失败状态下的稳定恢复 |
| Storage／Image V3 | 租约、CAS、WAL、清理／压缩、V2 protected manifest 接管及原生专项 | 旧数据可信映射、实际业务 owner／SDK 消费与系统级恢复；编译测试 authority 不代替真实 Session 授权 |
| Network V3 | 实际请求、上传下载、原生选择器、取消排空、host-control；无订阅进度优化有真实专项 | 与 Session／Debug／控制面统一宿主组合、身份退休及完整业务恢复；单独 HTTP 探针不证明整链 |
| Production OTA | 公共 controller／原生 IO／Boot journal／健康门禁；独立公开 reference 的真实构建／签发、1.0.7 双模块 QA 与旧失败 outbox 重试通过 | 独立 QA 与开发 gate／publish 不授予正常 OTA。旧G3正常OTA失败不改标；R23 G4正常健康及旧G3丢回包去重重试已通过，真实故障回退待验 |
| DeepLink／Inbox | 独立库及显式初始化、存储、恢复和迁移接口 | 业务 URL 入口接入、指定旧安装保留数据升级与真实业务动作验收 |
| Harmony release | 原生 render、健康 ACK／outbox 与 Production 消费路径；默认业务配置关闭，可信配置可启用 | 真实业务签名／服务／受控账号和物理设备；不把独立测试签名资格扩成正式分发 |
| Harmony tokenView | 真实公开 RN tokenView／PixelMap、PNG load/query/release、错误 owner、A/B 身份隔离、迟到取消／退休与冷恢复已在 API23 系统通过；原 binding 保持挂载，release／退休清空由两帧实际截图核验 | 真机、真实账号／服务、备份／断电等业务资格仍待验；本轮 fixture 账号与 unsigned 模拟器不授予 Source3 或生产认证支持 |
| 性能与发布资格 | 校验／授权保证保留；Android R21 A 已有扫码／渲染／持久模块健康；原时限、真实任务收尾与隔离边界保留 | 当前准备／恢复有数分钟高开销；B 取消／恢复／成功、完整系统闭环、稳定时延／正式构建性能基线、真机、签名／商店、真实业务 HTTPS／认证仍待验 |

schema3 是原生 Session 业务状态，module-only candidate／健康回退是另一合同；匿名 ready 也不等于远端执行、认证或 OTA 资格。

C32是原需求中的实际缺口：共同JS诊断、原始构建身份和原生outbox传输已实现；SDK及真实HTTP／SQLite重启／丢ACK集成最终共38项通过。native符号后端21项全通过，含真实Mach-O／ELF经dump_syms与独立atos／llvm-symbolizer定位；Root复核服务源码SHA，默认环境复跑19通过／2原生探针跳过另记。Android／Harmony采集正在独立库实现，iOS采集已实现并在独立编译／持久化验证中；尚未封入新SDK集合。[当前共同实现回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/c32-common-product-r1/final-common-source-freeze.json)。

## 收口 checklist

- [x] 已完成修复分项提交，发布成员按新版本冻结，旧坐标不重发新字节。
- [x] Node 24 持久工具链、API/BOM／锁、格式门禁和按能力保留最终轮规则已建立。
- [x] 源码／端口、原生构建、保留数据运行与正式分发分别记录，不合并为“全部通过”。
- [ ] 在 Android A 已通过的限定范围上完成 B 取消／冷恢复／B2 成功及完整切换；iOS 正常 OTA、真实故障回滚与 outbox 已闭合。Debug 指针健康和独立 QA 不替代这些结果。
- [x] R21 SDK 外层校验与不可变候选封存；[下载及资格快照](../../releases/foundation-sdk-20261102-candidate-r21/release.json)明确记录实际失败、尚未通过的范围及后续证据关联方式。
- [ ] 完成C32三端原生诊断实现／真实采集验证，并将共同实现与新原生库纳入最终SDK交付；业务账号、正式签名／真机／商店资格单列。
- [ ] 完成独立团队／干净 runner 的接入维护演练；部署暂缓项继续如实单列。

## 依据与入口

- 当前验证范围、复现命令和证据索引统一见[测试报告](testing-report.md)；旧证据已清理或不可用时不算当前通过，须按需重验。
- 历史结论统一见[整改历史](../history/foundation-v2-remediation-20261026.md)，本页不追加批次流水。
- 接入见[快速开始](quick-start.md)、[BOM](BOM.md)、[生成器](../../tools/native-consumer/README.md)；能力边界见[支持与补丁](support-and-patches.md)、[宿主退出条件](native-host-retirement.md)。
- 机制和维护依据见[可靠性矩阵](reliability-risk-matrix.md)、[维护库存](maintenance-inventory.md)；正式资格见[发布前续验](release-acceptance-20261026.md)。
