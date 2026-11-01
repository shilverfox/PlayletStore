# 十项整改状态

更新：2026-11-02；SDK 源码／候选：`b6f5a25`／R14；Main 收尾修复：`11fcb63`。**项目尚未完成整体功能验收，缺口不限于真机或正式签名。**

## 当前交付与运行

<!-- prettier-ignore -->
| 范围 | 已确认事实 | 当前限制 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SDK | 本机 R14 已封 42 份不可变 npm tar、886 个发布成员；相对 R13 为 6 个新坐标、36 份原字节复用；最终编译产物组合 47 项通过 | 最新外层归档未封存；Git 中可下载的外层候选仍只有 R1，必须按各归档自己的 BOM 接入 |
| Android 公开消费者 | R13 同安装 Host3 ready G38／R124，31 保护文件、20 个密钥事实保持；扫码实际取得完整 10 文件响应并进入 executing | 随后 closed／自动 RN reload，重载后的 Host 又 timeout；未观察到 active／healthy。关闭前错误诊断丢失，原始原因未确定，正在修复诊断与重复处理 |
| iOS 公开消费者 | R12 Release 构建、签名及归档通过；19 包／530 成员、305 输入。同安装实际 ready／anonymous／cleanupPending=false，generation 6／revision 26；原 installation、P/R、安装秘密及签名组保持 | 50.654 秒为截图观察边界，非精确启动耗时；不覆盖 Debug／远端模块／业务认证／OTA／真机 |
| Harmony | 公开 HAR 和默认薄壳 HAP 实际构建通过；Session2／HUKS 受控 Image 首次／冷启通过 8 个 barrier、16 张系统截图 | 仅 owned API23 模拟器、fixture 账号及 unsigned 开发 HAP；保留 RN/RNOH 独立工具链和 Session 协议 2，不扩大为真机、生产认证或 Source3 支持 |

当前证据：[R14 包集合](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/sdk-r14-package-set-receipt.json)、[最终编译组合](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-native-r14-metadata/final-compiled-combination.json)、[R13 安装保留](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r12/device-public-host-r1/install-preservation.json)、[R13 模块签发](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r12/module-build-r1/final-report.json)、[R12 自然扫码终态](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r11/device-public-host-r1/scan-natural-http11-result.json)、[iOS R12 运行](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-ios-r5/runtime-r1/runtime-terminal-report.json)。端口测试、文件安装和构建身份不替代执行／健康。

Android R12 的初始 HTTP1.0 fixture 连接故障已由同 UID、实际 APK 的 OkHttp 探针复现 EOF；[HTTP1.1 对照](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r11/service-r1/transport-probe-v2-r1/report.json)及后续无 debugger 自然扫码均完成响应。自然扫码至 2026-11-01 19:16:43 UTC 完成 10 文件 HTTP 200；19:21:23 expose App resolver 报 `Native DevTools operation rejected`，19:21:47 自动 RN reload，随后 Host 观察为 timeout。后续原生拒绝码仍未知，不能把 fixture 修复或文件下载称为执行／性能达标。R11 首次会话超时、第二次候选安装后取消／reload 保留为各自旧失败范围，不代表 R13。

R13 的[实际扫码终态](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r12/device-public-host-r1/scan-execution-result-r1.json)为：2026-11-01 20:22:59 UTC 观察 Host ready，20:24:23 单次扫码，20:28:56 全部文件服务端写完，20:33:49 观察 executing，20:34:35 closed／重载；[重载恢复](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r12/device-public-host-r1/post-reload-host-result.json)随后实际 timeout。启动中做过 8 秒系统方法采样，未连接 Inspector／JDB；这些时间只是观察边界，不是性能达标或健康回执。失败前诊断修复 `ebcc646` 已进入 R14，系统复验仍待完成。

R14 在 prepare 中解析已验签脚本 URI：串行解析后按 Launch 发布完整只读地址表，执行期只允许精确命中；取消／关闭／旧 Launch 释放自己的注册。缓存的是地址，native evaluate 仍重新校验 Current、签名和实际字节。原 15 秒 execute／ready 预算、完整 inventory 与健康持久 ACK 不变；executing 在 loadRemote 前显示但无组件时不能 render。R14 组合为 Facade 27＋V3 20＝47（0 跳过），不与旧轮相加。同 realm 的重复执行仅在 fresh Current 下通过原 reducer 全部验证、确认 head 不变后避开重复进入 committer；首次执行标记及所有签名／原生门禁保持。有限 phase／causeCode、原始 requestV3／取消 ACK 关闭屏障仍保留，不声称物理 FD 排空或实际根因已经修复。

## 十项整改

<!-- prettier-ignore -->
| # | 整改项 | 当前已具备 | 退出前仍需完成 |
| --- | -------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1 | 版本依赖交付 | 42 包精确坐标、依赖闭包、不可变归档；外仓真实安装／升级及原生构建 | 最新外层 SDK 封存、完整运行闭环、独立团队接入演练 |
| 2 | 原生能力边界 | 可复用能力包化，宿主初始化／配置／胶水及退出条件已登记 | 业务接入边界和跨平台差异继续核验，不能宣称三端功能等价 |
| 3 | 统一模块协议 | 身份、签名、兼容、安装、健康及回退合同与公共运行时 | 完整多模块运行和 Production OTA；Harmony 按实际支持范围接入 |
| 4 | 跨端行为一致 | 公开桥／声明基线、共享向量、实际源码回归 | 系统差异、旧数据及恢复组合分别验收；不支持项不能靠统一接口补齐 |
| 5 | 可靠性机制 | 密钥、持久化、恢复保证和风险矩阵保留 | 用真实业务故障及数据评估简化收益，不以测试数量判定复杂度 |
| 6 | 自研范围 | 维护库存、替代方案与适配边界已记录 | 明确负责人、持续维护成本及替代试点效果 |
| 7 | 产品／调试边界 | 发布白名单、独立入口／构建变体、身份清理和默认拒绝 | 完整安全审计、正式包权限及真实业务场景核验 |
| 8 | 版本与补丁 | 精确依赖、API/BOM、支持组合和补丁退出条件 | 新组合／移除补丁的升级回归；未经验证的平台不扩大支持声明 |
| 9 | 工程化 | Git 分项提交、严格编译、统一回归清单／JUnit、CI 与自部署定义 | 干净 runner 复现；长期包源／远端 runner 依用户要求暂不部署，无远端执行或异机备份声明 |
| 10 | 使用者文档 | 快速开始、公开 API、生成器、升级与排障入口 | 无原作者参与的接入、定位故障、维护与安全发版演练 |

已按[审核计划执行回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/ios-derived-cleanup-r1/apply-receipt.json)清理约 1.88 GiB 可重建缓存／中间对象，主 iOS DerivedData 约 8.56 GiB；36,158 个保留文件及 4,912 项关键 SHA 保持。最新 SDK 外层仍待封存；[DeepLink 生产压行](native-host-retirement.md)已由 103 降为 0，tools 脚本格式仍需单独核对。

## 功能与验收缺口

<!-- prettier-ignore -->
| 范围 | 已实现边界 | 仍需闭合 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Debug／多 bundle | 公开控制器、扫码、受控传输／验签／执行、三阶段、Launch URI 准备和关闭屏障；R13 实际进入 executing | R13 随后关闭／重载，重载 Host timeout；完整 A/B 挂载、持久健康、切换／取消／冷恢复及 iOS Debug 待验 |
| Main 调试适配器 | [适配器](../../apps/mobile/src/foundation/host-session-identity.ts) 已跟踪真实任务和关闭回执；19 项竞态回归及严格类型通过 | 原超时不变；仅真实失败可显式重试，无效已返回回执隔离身份；真实宿主组合及身份切换仍待验 |
| 执行与健康语义 | 准备／执行／确认分离；URI 解析移入 prepare，native evaluate 授权／签名／实际字节检查保留；原 15 秒 execute／ready 和完整 inventory 不变 | 必须等真实健康持久 ACK 才可 active；abort 不代表已发原生写撤回，取消后不能任意复用绑定；整链仍待验证 |
| NativeSession | A/I schema3、可信来源认证接口、类型化 WAL、四域 enrollment／清理／候选与回执；匿名保留数据恢复有实际证据 | 真实登录态 provider、账号迁入／刷新／退出、历史数据及完整故障迁移；当前失败状态下的稳定恢复 |
| Storage／Image V3 | 租约、CAS、WAL、清理／压缩、V2 protected manifest 接管及原生专项 | 旧数据可信映射、实际业务 owner／SDK 消费与系统级恢复；编译测试 authority 不代替真实 Session 授权 |
| Network V3 | 实际请求、上传下载、原生选择器、取消排空、host-control；无订阅进度优化有真实专项 | 与 Session／Debug／控制面统一宿主组合、身份退休及完整业务恢复；单独 HTTP 探针不证明整链 |
| Production OTA | 公共 controller／原生 IO／Boot journal／健康门禁；独立公开 reference 已完成实际 Release 构建、签名归档及模块签发，真实本地 HTTPS／draft 服务就绪 | 独立 draft QA 系统运行中，尚未登记 gate／publish；正常 OTA、组合健康、回退及 outbox 运行仍未通过 |
| DeepLink／Inbox | 独立库及显式初始化、存储、恢复和迁移接口 | 业务 URL 入口接入、指定旧安装保留数据升级与真实业务动作验收 |
| Harmony release | 原生 render、健康 ACK／outbox 与 Production 消费路径；默认业务配置关闭，可信配置可启用 | 真实业务签名／服务／受控账号和物理设备；不把独立测试签名资格扩成正式分发 |
| Harmony tokenView | 真实公开 RN tokenView／PixelMap、PNG load/query/release、错误 owner、A/B 身份隔离、迟到取消／退休与冷恢复已在 API23 系统通过；原 binding 保持挂载，release／退休清空由两帧实际截图核验 | 真机、真实账号／服务、备份／断电等业务资格仍待验；本轮 fixture 账号与 unsigned 模拟器不授予 Source3 或生产认证支持 |
| 性能与发布资格 | 校验／授权保证保留；codec 优化、资源域逐项派发、真实任务收尾和请求观察预算对齐已修复，Android R12／iOS R12 有各自宿主 ready 证据 | R12 fixture EOF 与后续原生执行拒绝已分别留证，完整运行和时延仍未达标；R13 实际系统闭环、稳定时延／正式构建性能基线、真机、签名／商店、真实 HTTPS／认证仍待验 |

schema3 是原生 Session 业务状态，module-only candidate／健康回退是另一合同；匿名 ready 也不等于远端执行、认证或 OTA 资格。

## 收口 checklist

- [x] 已完成修复分项提交，发布成员按新版本冻结，旧坐标不重发新字节。
- [x] Node 24 持久工具链、API/BOM／锁、格式门禁和按能力保留最终轮规则已建立。
- [x] 源码／端口、原生构建、保留数据运行与正式分发分别记录，不合并为“全部通过”。
- [ ] 验证 R14 公开消费者 A/B 执行／持久健康、取消和恢复闭环；保留 R12 传输与执行失败、R11 旧失败的独立范围，不把 URI 准备或紧凑分块预称为根因修复。
- [ ] 完成最新 SDK 外层校验与不可变封存，并按实际资格说明接入边界。
- [ ] 完成登录态、生产 OTA、旧数据故障迁移、平台差异与正式发布验收。
- [ ] 完成独立团队／干净 runner 的接入维护演练；部署暂缓项继续如实单列。

## 依据与入口

- 当前验证范围、复现命令和证据索引统一见[测试报告](testing-report.md)；旧证据已清理或不可用时不算当前通过，须按需重验。
- 历史结论统一见[整改历史](../history/foundation-v2-remediation-20261026.md)，本页不追加批次流水。
- 接入见[快速开始](quick-start.md)、[BOM](BOM.md)、[生成器](../../tools/native-consumer/README.md)；能力边界见[支持与补丁](support-and-patches.md)、[宿主退出条件](native-host-retirement.md)。
- 机制和维护依据见[可靠性矩阵](reliability-risk-matrix.md)、[维护库存](maintenance-inventory.md)；正式资格见[发布前续验](release-acceptance-20261026.md)。
