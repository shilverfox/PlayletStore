# 正式会话消费者准入与诊断隔离（B14）

本任务承接四种 Host profile 和真实 HostSession bootstrap。完成状态以本页分层证据为准，源码回归不代替双端运行验收。

## 入口所有权

| Profile | Session 所有者 | 可运行入口 |
| --- | --- | --- |
| business | BootHost required Session | 配置/升级边界与签名发布入口；缺业务站点/认证配置阻断。禁止内部 unsigned StaticModuleHost。 |
| internal-tools | BootHost required Session | 受当前身份约束的调试、发布、静态演示；不自动运行改动身份/存储/图片状态的原始探针。 |
| diagnostic-services | 显式内部独立诊断，不声明业务 Session | 配置、升级、发布、安装和各原始探针；需原生 internalHost。 |
| diagnostic-producer | 所选 producer 独占 attach | session-network、image-identity 或 core SessionDiagnostics；禁止同页面启动其他 secure writer/HostDiagnostics。 |

ModuleLab 在 profile/route 不匹配时关闭入口。SessionDiagnostics 不再和配置、Host、权限诊断并行挂载；业务和 internal-tools 默认页不再挂载 RawDiagnosticSuite。InstallationDiagnostics 在组件内部二次验证显式 diagnostic-services，防止其他页面误接入时创建 diagnostics secure probe。

## 模块准入合同

统一 createHostModuleAdmission 在 managed profile 必须验证当前 Session ready、无 pending cleanup、身份未过期、HostContext identity 与当前 snapshot/resources/派生 durable identity 完全一致、资源未取消、当前 fence 一致。会话 revision 正常刷新允许继续；身份、realm、boot、资源、generation 变化使旧准入失效。缺 profile/sessionRequired 的旧调用方不能隐式降级。仅原生内部且显式 diagnostic-services 可使用非业务诊断路径，producer 不得执行远程模块。

ReleaseHost 在策略刷新、网络请求前后、准备/开始 launch、远程绑定/执行和 readiness 检查准入，并订阅身份失效。失效立即取消传输、移除远程视图；已创建但未交给 native 的 ticket 走 cancelLaunch，已开始 native scoped launch 则复用原有双账本取消流程。准入检查属于 JS 生命周期边界，不能替代 NativeSession/NativeNetwork 的实际请求栅栏。

健康发送队列继续保存原事件与 installation/scope；只有原生健康 ACK 完成后的 ready 事件可以发送，必须取得新的控制面凭证并收到 HTTP 200 且严格 accepted/duplicate ACK 才删除。身份退出取消旧 Host 发送，未确认事件保留。该事件是安装/发布健康事实，不保存业务 bearer。

## 验收 checklist

- [x] ModuleLab managed/raw 路由隔离与 producer 单 attach 页面所有权。
- [x] 新真实 React 路由回归 10/10：artifacts/p1-batch14-module-routing-tests.log；原生与子组件为明确 mock，验证组件接线。
- [x] InstallationDiagnostics 内部 profile 防误接入。
- [x] ReleaseHost 接统一准入、异步边界检查和失效取消。
- [x] 现有真实 Release/Debug/Install 调用方 45/45：artifacts/p1-batch14-managed-callers.log；此回归使用显式 diagnostic-services，不能证明 managed 设备路径。
- [x] 统一 helper/Static 独立 17/17、DebugHost 14/14、只读观察 4/4、路由 10/10、Release/Debug/Install 45/45；严格检查通过。
- [x] 新 B14 Android/iOS 在隔离formal安装首次与冷启动会话通过；Android调试与冷恢复清理通过，iOS调试/真实账户切换等剩余门禁见下文。
- [x] B14新包Android离线兼容升级完整A/B首屏通过，Native/Shared/Server三方健康通过；原B13r2失败保留。
- [ ] 真实业务站点认证服务和生产签名发布配置。
- [ ] 鸿蒙相应正式消费者和设备门禁。

C05 冷启动 URL 的原生 delivery token/去重仍待开发。managed 初始 URL 应保留为待确认入口，不能在每次 JS reload 后自动重开同一链接。调试退出需准确撤销当前持久 handoff；普通卸载/正常 reload 不撤销，清除未确认则保留 pending 并阻断新 open。

## B14 新二进制实际观测（2026-10-15）

- 完整 APK/iOS simulator 包构建成功，前后运行时输入一致；APK、iOS executable/main.jsbundle 及应用 JS/TS 源输入另行冻结于 artifacts/p1-batch14-build-snapshot.json。不构成真机商店签名。
- 首次独立 formal 安装：双端真实 Session anonymous generation1，9项只读检查全true；实际屏幕中 A/B 完整模块可见，发布 generation7 且 report:acknowledged。原始公共报告、Android AX 与双端截图保存在 artifacts/p1-batch14-first-formal。
- Android 前台 OS 调试链接→持久 handoff→真实 RN reload→anonymous generation2→Debug active/模块A运行。下一真实冷启动到generation3后，52个旧debug文件全部消失、102个installed/release文件size/sha全部保留：artifacts/p1-batch14-debug-foreground/cold-cleanup-summary.json。此测试没有摄像头扫码行为。
- iOS 前台 OS 调试链接在系统“打开Boilerplate”确认框，CUA无法绑定Simulator，尚无iOS调试执行通过证据。正常managed冷启动的CLI rev2验收独立通过，不用于替代该调试门禁。
- 旧Android B13r2数据覆盖精确B14包后启动阻断，13个opaque secure enc和10个既有staging文件size/sha不变。UI仅generic recovery，不能唯一断言命中某个Debug migration分支；未解密Session，未reset：artifacts/p1-batch14-android-legacy-migration-negative。
- 验收工具首次iOS在已停止进程返回NSPOSIX code3“found nothing to terminate”时过严失败，rev2精确修复后新目录通过。首次Android因设备墙钟比主机慢约0.7s导致freshness假阴性，原失败保留；工具需分别使用原生观测时钟与主机超时，不能放宽陈旧报告判断。

这些观测不代表所有36C/8H完成。业务实际认证、摄像头扫码/权限/系统商店打开、C05原生cold URL delivery去重、持久失败上报、跨安装迁移与鸿蒙正式消费/真机仍须相应验收。

- managed CLI修复版实际验证：Android rev3、iOS rev2均通过9项当前会话检查，分别 artifacts/p1-batch14-managed-android-r3 与 artifacts/p1-batch14-managed-ios-r2；Android实测墙钟慢约676ms，rev3分别保留host单调超时和device原生观测epoch，未添加任意skew放宽。

## 新发现的长期生命周期门禁

Debug registry每个新身份generation登记且保留completed，MAX_RECORDS=256。首次匿名restore产生gen0/gen1两条，后续每次cold restore均消耗一条；即使从未调试，约第256次restore会在required preCommit容量检查阻断。图片身份账本同样存在256条终身上限，登录恢复可独立触发。Network retirement list也有12000条容量上限。必须补原生可信的历史压缩/归档/生命周期设计与长期重启回归，不能提高常量、清密钥水位或淘汰未证明可删记录来宣称解决；该项属于C09/C10/C13的实际源码缺口，完整任务仍未完成。

- B14双端健康持久队列真实断网/停进程/服务恢复/新凭证/原launch补报/ACK后删除通过：artifacts/p1-batch14-health-outbox-actual/online-validation.json。
- 离线兼容升级：iOS原验收通过；Android严格时钟工具复验 artifacts/p1-batch14-upgrade-compatible-android-clock-r1/report.json 通过（actualAndroidView=true）。主机/设备时间分域，没有放宽报告新鲜度和模块可视门禁。
- 构建使用的enabled信任fixture已在B14冻结二进制目录归档，仓库默认release/config/upgrade诊断fixture现恢复enabled=false。

- 同轮追加源码审核：ScopedStorage的identityTargets与cleanupReceipts同样限制256，completed保留不压缩；同一账户重复恢复/清理存在独立寿命上限。该Storage/Image项目前是源码确认，255次恢复的实际反例只覆盖Debug生产policy与Host编排，不冒充其他域已跑容量矩阵。下一批统一覆盖三域安全生命周期。
