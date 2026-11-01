# 十项整改状态

更新：2026-11-02；SDK 源码／候选：`2c4cd35`／R11；Main 收尾修复：`11fcb63`。**项目尚未完成整体功能验收，缺口不限于真机或正式签名。**

## 当前交付与运行

<!-- prettier-ignore -->
| 范围 | 已确认事实 | 当前限制 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SDK | 本机 R11 已封 42 份不可变 npm tar，核对 886 个发布成员；相对 R10 为 3 个新坐标、39 份原字节复用 | R11 外层归档未封存；Git 中可下载的新候选仍只有 R1，必须按各归档自己的 BOM 接入 |
| Android 公开消费者 | R11 正常依赖升级、实际 APK 构建与输入核验完成；同安装保留 22 个受保护文件、UID 和密钥别名／版本事实，原 installation 不变，Host3 ready／anonymous／cleanupPending=false，generation 32／revision 110 | 正确 QR 的会话 HTTP 200 后仍以 `closed／session-fetch／network-timeout` 结束；没有 envelope／模块文件请求或执行。未连接 Inspector／JDB，不能用 Host ready 代替模块闭环 |
| iOS 公开消费者 | R10 已真实升级、Release 构建及同安装运行至 ready／anonymous／cleanupPending=false；19 包／530 成员、305 构建输入和签名归档在 durable R11 中逐字节复核不变 | 沿用 R10 实跑范围，不是 R11 重跑；34.055 秒是截图观察时间。不覆盖 Debug／远端模块／业务认证／OTA／真机，改变实际输入后须重验 |
| Harmony | 公开 HAR 和默认薄壳 HAP 实际构建通过；Session2／HUKS 受控 Image 首次／冷启通过 8 个 barrier、16 张系统截图 | 仅 owned API23 模拟器、fixture 账号及 unsigned 开发 HAP；保留 RN/RNOH 独立工具链和 Session 协议 2，不扩大为真机、生产认证或 Source3 支持 |

当前直接证据：[R11 Android Host ready](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r10/device-public-host-r1/host-ready.json)、[同安装保留](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r10/device-public-host-r1/install-preservation.json)、[扫码终态](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r10/device-public-host-r1/scan-result-r1.json)、[UI 观察](../../artifacts/foundation-v2/revalidation-20261031T2345/sdk-native-consumer-android-r10/device-public-host-r1/scan-observation-r2.xml)、[iOS 不变子集回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-safe-diagnostics-r11/ios-unchanged-subset-durable-r2.json)、[Harmony 系统探针](../../artifacts/foundation-v2/revalidation-20261031T2345/harmony-controlled-image-system-r1/final-report.json)。端口测试、安装和构建身份不替代执行／健康。

R11 的有限错误诊断源码组合 39 项及严格类型通过；28 包严格编译、42 包交付检查、25 项元数据和 48 项声明／桥回归通过，各组范围不相加。诊断保留原错误语义，没有延长实际 execute 超时。[源码验证](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-safe-diagnostics-validation-final.json)与[元数据回执](../../artifacts/foundation-v2/revalidation-20261031T2345/delivery-audit/debug-safe-diagnostics-r11/metadata-freeze.json)不证明系统模块执行成功。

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

## 功能与验收缺口

<!-- prettier-ignore -->
| 范围 | 已实现边界 | 仍需闭合 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Debug／多 bundle | 公开通用控制器、扫码 Task、受控下载／文件接收／验签／执行；三阶段、迟到取消防护与有限错误诊断已过源码／编译组合回归 | Android 当前 `session-fetch／network-timeout`：后端会话 HTTP 200 后未进入文件请求；模块 A/B 实际挂载、持久健康、切换／取消／reload／冷恢复，以及 iOS Debug 组合资格仍待验 |
| Main 调试适配器 | [适配器](../../apps/mobile/src/foundation/host-session-identity.ts) 已跟踪真实任务和关闭回执；19 项竞态回归及严格类型通过 | 原超时不变；仅真实失败可显式重试，无效已返回回执隔离身份；真实宿主组合及身份切换仍待验 |
| 执行与健康语义 | 准备／执行／确认分离；原 15 秒仅用于实际 execute／ready，保留完整 inventory 校验；旧 API 调用兼容 | 必须等真实健康持久 ACK 才可 active；abort 不代表已发原生写撤回，取消后不能任意复用绑定；整链仍待验证 |
| NativeSession | A/I schema3、可信来源认证接口、类型化 WAL、四域 enrollment／清理／候选与回执；匿名保留数据恢复有实际证据 | 真实登录态 provider、账号迁入／刷新／退出、历史数据及完整故障迁移；当前失败状态下的稳定恢复 |
| Storage／Image V3 | 租约、CAS、WAL、清理／压缩、V2 protected manifest 接管及原生专项 | 旧数据可信映射、实际业务 owner／SDK 消费与系统级恢复；编译测试 authority 不代替真实 Session 授权 |
| Network V3 | 实际请求、上传下载、原生选择器、取消排空、host-control；无订阅进度优化有真实专项 | 与 Session／Debug／控制面统一宿主组合、身份退休及完整业务恢复；单独 HTTP 探针不证明整链 |
| Production OTA | 公共 controller／原生 IO／Boot failure journal／健康门禁已接线，Federation 初始化与构建有证据 | 真实生产下载加载、组合健康、回退／outbox 恢复、业务服务／凭据和正式分发；build-inputs 身份不证明 ABI 或执行资格 |
| DeepLink／Inbox | 独立库及显式初始化、存储、恢复和迁移接口 | 业务 URL 入口接入、指定旧安装保留数据升级与真实业务动作验收 |
| Harmony release | 原生 render、健康 ACK／outbox 与 Production 消费路径；默认业务配置关闭，可信配置可启用 | 真实业务签名／服务／受控账号和物理设备；不把独立测试签名资格扩成正式分发 |
| Harmony tokenView | 真实公开 RN tokenView／PixelMap、PNG load/query/release、错误 owner、A/B 身份隔离、迟到取消／退休与冷恢复已在 API23 系统通过；原 binding 保持挂载，release／退休清空由两帧实际截图核验 | 真机、真实账号／服务、备份／断电等业务资格仍待验；本轮 fixture 账号与 unsigned 模拟器不授予 Source3 或生产认证支持 |
| 性能与发布资格 | 校验／授权保证保留；codec 优化、资源域逐项派发及真实任务收尾已修复，Android R11 和不变子集的 iOS R10 宿主有实际 ready 证据 | 当前会话请求超时未闭合，不能以纯函数测量宣称端上达标；稳定时延／正式构建性能基线及真机、签名／商店、真实 HTTPS／认证／受控账号验收 |

schema3 是原生 Session 业务状态，module-only candidate／健康回退是另一合同；匿名 ready 也不等于远端执行、认证或 OTA 资格。

## 收口 checklist

- [x] 已完成修复分项提交，发布成员按新版本冻结，旧坐标不重发新字节。
- [x] Node 24 持久工具链、API/BOM／锁、格式门禁和按能力保留最终轮规则已建立。
- [x] 源码／端口、原生构建、保留数据运行与正式分发分别记录，不合并为“全部通过”。
- [ ] 定位 Android 当前 `session-fetch／network-timeout`，完成公开消费者 A/B 运行／真实健康、取消和恢复闭环；既有崩溃／超时证据不抹去，也不误作本轮已复现根因。
- [ ] 完成最新 SDK 外层校验与不可变封存，并按实际资格说明接入边界。
- [ ] 完成登录态、生产 OTA、旧数据故障迁移、平台差异与正式发布验收。
- [ ] 完成独立团队／干净 runner 的接入维护演练；部署暂缓项继续如实单列。

## 依据与入口

- 当前验证范围、复现命令和证据索引统一见[测试报告](testing-report.md)；旧证据已清理或不可用时不算当前通过，须按需重验。
- 历史结论统一见[整改历史](../history/foundation-v2-remediation-20261026.md)，本页不追加批次流水。
- 接入见[快速开始](quick-start.md)、[BOM](BOM.md)、[生成器](../../tools/native-consumer/README.md)；能力边界见[支持与补丁](support-and-patches.md)、[宿主退出条件](native-host-retirement.md)。
- 机制和维护依据见[可靠性矩阵](reliability-risk-matrix.md)、[维护库存](maintenance-inventory.md)；正式资格见[发布前续验](release-acceptance-20261026.md)。
