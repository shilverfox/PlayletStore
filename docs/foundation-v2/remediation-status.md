# 十项整改状态

更新：2026-11-02。**项目尚未完成整体功能验收，当前阻塞是 Android 扫码执行与 iOS 正常 OTA；缺口不限于真机。** SDK 本机交付集合为 R17（源码 `a0d715d`）；Android 实际运行图仍为 R15，iOS 正在从 R12 公开 SDK 图正常升级复验。诊断与安装器修复已发布到 R17，系统结果尚待取得。

## 当前交付与运行

<!-- prettier-ignore -->
| 范围 | 已确认事实 | 当前限制 |
| --- | --- | --- |
| SDK 交付 | R17 共 42 份不可变 npm tar／886 成员，5 个新坐标、37 包原字节复用；全部成员与发布白名单逐 SHA 核对，BOM 与精确版本配对已建立 | 最新外层归档未封存，Git 可下载外层仍为 R1；未部署长期包源／远端 runner，按用户要求暂缓 |
| Android 扫码 | R15 正常覆盖安装保留 31 文件、20 项密钥事实；Host3 ready G41／R131；一次实际扫码、10 文件完整响应、进入 executing | 随后自动 RN reload，重载 Host 实际 timeout；无 active／healthy。未捕获原始有限错误码，不能断言执行超时是唯一根因；同步有界错误日志修复待新候选运行 |
| iOS Release 模块 | 原安装／签名组保持；本地 HTTPS 实际下载，独立签名 draft QA 真正挂载 A/B 1.0.2，并获得 Native Boot acknowledged healthy；Root 已复核屏幕及原生 ledger | 这是 owned 模拟器的独立 QA，不等于正常 OTA。实际 backend gate→publish→promote 后正常 OTA 在重复安装 A 时被不可变目录写入拒绝，未执行／健康；共享安装器修复已发布，升级复验中 |
| Harmony | 公开 HAR／默认薄壳 HAP 实际构建；Session2／HUKS 受控 Image 首次／冷启通过 8 barrier、16 张系统截图 | owned API23、fixture 账号、unsigned 开发 HAP；不扩大为 Source3、真机或生产认证支持 |

证据：[R17 包集合](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/sdk-r17-package-set-receipt.json)、[Android R15 运行终态](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r14/device-public-host-r1/scan-execution-result-r1.json)、[iOS 双模块 QA](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r1-build/boot-attach-r3/runtime-qa-r1/actual-good-qa-report.json)、[正常 OTA 失败](../../artifacts/foundation-v2/revalidation-20261031T2345/public-release-ios-r1-build/boot-attach-r3/normal-ota-good-r1/terminal-report.json)。服务端写完、文件安装、编译通过和 QA 健康分别保留范围，不合并成 OTA 通过。

iOS 共享安装器的 `commitRepair` 在目标完整 inventory 相同的分支仍写入 `installed/.../signed-artifact.json`，与 Source3 原生 installed 不可变约束冲突。修复采用相同签名字节直接复用、封套变化走既有 journal／quarantine 原子替换；保持验签与 inventory 校验，不放宽原生写权限。回退及丢失健康回复后的 outbox 重试尚未验收。

Android 保留单 Launch 的已验签脚本地址表、fresh Current 下经原 reducer 全部验证的 same-realm no-op、原始请求／取消 ACK 收尾屏障及原 15 秒执行预算。R15 组件回执按实际源码／dist 字节复用 R14 的 47 项，未伪称重跑；新增关闭前同步日志仅输出有限 errorCode／phase／causeCode，29 项源码回归通过；实际重编两个包后的组合回归 84 项通过、0 跳过，尚无新系统运行结论。R14 quote 优化因实际 ART CPU 回归撤回，APK 从未安装。各旧失败及边界详见[测试报告](testing-report.md)。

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
| Debug／多 bundle | 公开控制器、扫码、受控传输／验签／执行、三阶段、Launch URI 准备和关闭屏障；R15 实际进入 executing | R15 随后重载，重载 Host timeout；完整 A/B 挂载、持久健康、切换／取消／冷恢复及 iOS Debug 待验 |
| Main 调试适配器 | [适配器](../../apps/mobile/src/foundation/host-session-identity.ts) 已跟踪真实任务和关闭回执；19 项竞态回归及严格类型通过 | 原超时不变；仅真实失败可显式重试，无效已返回回执隔离身份；真实宿主组合及身份切换仍待验 |
| 执行与健康语义 | 准备／执行／确认分离；URI 解析移入 prepare，native evaluate 授权／签名／实际字节检查保留；原 15 秒 execute／ready 和完整 inventory 不变 | 必须等真实健康持久 ACK 才可 active；abort 不代表已发原生写撤回，取消后不能任意复用绑定；整链仍待验证 |
| NativeSession | A/I schema3、可信来源认证接口、类型化 WAL、四域 enrollment／清理／候选与回执；匿名保留数据恢复有实际证据 | 真实登录态 provider、账号迁入／刷新／退出、历史数据及完整故障迁移；当前失败状态下的稳定恢复 |
| Storage／Image V3 | 租约、CAS、WAL、清理／压缩、V2 protected manifest 接管及原生专项 | 旧数据可信映射、实际业务 owner／SDK 消费与系统级恢复；编译测试 authority 不代替真实 Session 授权 |
| Network V3 | 实际请求、上传下载、原生选择器、取消排空、host-control；无订阅进度优化有真实专项 | 与 Session／Debug／控制面统一宿主组合、身份退休及完整业务恢复；单独 HTTP 探针不证明整链 |
| Production OTA | 公共 controller／原生 IO／Boot journal／健康门禁；独立公开 reference 已完成实际 Release 构建、签名归档及模块签发，真实本地 HTTPS／draft 服务就绪 | 双模块独立 QA 已获原生健康并据此 gate／publish；正常 OTA 因重复安装改写 installed 元数据失败。共享安装器修复、正常组合健康、回退及 outbox 仍待通过 |
| DeepLink／Inbox | 独立库及显式初始化、存储、恢复和迁移接口 | 业务 URL 入口接入、指定旧安装保留数据升级与真实业务动作验收 |
| Harmony release | 原生 render、健康 ACK／outbox 与 Production 消费路径；默认业务配置关闭，可信配置可启用 | 真实业务签名／服务／受控账号和物理设备；不把独立测试签名资格扩成正式分发 |
| Harmony tokenView | 真实公开 RN tokenView／PixelMap、PNG load/query/release、错误 owner、A/B 身份隔离、迟到取消／退休与冷恢复已在 API23 系统通过；原 binding 保持挂载，release／退休清空由两帧实际截图核验 | 真机、真实账号／服务、备份／断电等业务资格仍待验；本轮 fixture 账号与 unsigned 模拟器不授予 Source3 或生产认证支持 |
| 性能与发布资格 | 校验／授权保证保留；codec 优化、资源域逐项派发、真实任务收尾和请求观察预算对齐已修复，Android R12／iOS R12 有各自宿主 ready 证据 | R12 fixture EOF 与后续原生执行拒绝已分别留证，完整运行和时延仍未达标；Android 完整系统闭环、稳定时延／正式构建性能基线、真机、签名／商店、真实 HTTPS／认证仍待验 |

schema3 是原生 Session 业务状态，module-only candidate／健康回退是另一合同；匿名 ready 也不等于远端执行、认证或 OTA 资格。

## 收口 checklist

- [x] 已完成修复分项提交，发布成员按新版本冻结，旧坐标不重发新字节。
- [x] Node 24 持久工具链、API/BOM／锁、格式门禁和按能力保留最终轮规则已建立。
- [x] 源码／端口、原生构建、保留数据运行与正式分发分别记录，不合并为“全部通过”。
- [ ] 完成 Android 公开消费者 A/B 执行／持久健康、取消和恢复；修复并复验 iOS 正常 OTA，完成故障回退与 outbox。独立 QA、下载与安装不替代这些结果。
- [ ] 完成最新 SDK 外层校验与不可变封存，并按实际资格说明接入边界。
- [ ] 完成登录态、生产 OTA、旧数据故障迁移、平台差异与正式发布验收。
- [ ] 完成独立团队／干净 runner 的接入维护演练；部署暂缓项继续如实单列。

## 依据与入口

- 当前验证范围、复现命令和证据索引统一见[测试报告](testing-report.md)；旧证据已清理或不可用时不算当前通过，须按需重验。
- 历史结论统一见[整改历史](../history/foundation-v2-remediation-20261026.md)，本页不追加批次流水。
- 接入见[快速开始](quick-start.md)、[BOM](BOM.md)、[生成器](../../tools/native-consumer/README.md)；能力边界见[支持与补丁](support-and-patches.md)、[宿主退出条件](native-host-retirement.md)。
- 机制和维护依据见[可靠性矩阵](reliability-risk-matrix.md)、[维护库存](maintenance-inventory.md)；正式资格见[发布前续验](release-acceptance-20261026.md)。
