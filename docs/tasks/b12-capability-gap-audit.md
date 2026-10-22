# B12 基座能力独立缺口审计

审计时间：2026-10-15。范围是整合方案 v2、权威 C01–C36/H01–H08 完成标准、逐批记录及当前第一方源码。仅新增本报告；没有修改主 checklist、业务/原生源码、服务状态或设备。B12 Host 仍在 Root 集成/验收，本文不授予任何平台 device passed 状态，也不把 B11 历史结果扩展给 B12 二进制。

结论：目前已有可执行的分层 SDK、自部署服务、双模块工程和大量故障合同，仍不是完整交付的三端项目基座。主要源码缺口是**生产式宿主会话/环境协调、真实混合导航与页面资源归属、完整公共 UI、健康提交恢复、鸿蒙对共享服务的实际消费、自建 CI/运维闭环**。这些不能归结为“只差设备”；反过来，已有源码/编译也不能替代设备矩阵。36C/8H 没有哪项可由本审计宣布三端整项完成。

## 判定方式与权威证据

- **S / source**：缺实现、缺适配、合同不完整或只有诊断调用方，需要继续开发。
- **D / device**：需真实 OS/设备/发行签名/故障运行证据。本审计不执行这些，不对任何端打通过勾。
- **P / production integration**：框架能力需接可信项目配置、产品提供的认证 adapter、真实渠道或自部署环境；不能拿内部 loopback provider/合成 fixture 充当生产接线。P 不要求基座开发业务登录 UI、支付或产品后端；缺参数时应交付明确注入接口和可执行集成样例，默认 unsupported/关闭。
- “源码存在”仅作为局部证据；“未找到”限定本次检查的第一方目录，排除 node_modules、Pods、oh_modules、研究副本、build 和历史制品。未证明的项保持缺口，不按测试总数推断覆盖率。

输入：[整合方案](../app-foundation-integration.md)、[权威总清单](../foundation-development-backlog.md)、[逐批记录](../development-progress.md)。后者截至本次读取仍以 B12 接续派工为最新主段落，C34 生成器/C36 质量门禁编号按权威总清单校正。

直接源码抽查包括：

| 观察 | 当前证据与含义 |
| --- | --- |
| A/I Host 尚无正式 session service | [HostContext](../../apps/mobile/src/foundation/HostContext.tsx) 有 config/connectivity/permissions/upgrade，无 session/query/account service；[BootHost](../../apps/mobile/src/foundation/BootHost.tsx) 未构造 FencedSessionCoordinator。不能把 SessionDiagnostics 的 operator ACK 当真实五域 ACK。 |
| Query 仍为全局单例 | [App.tsx](../../apps/mobile/src/App.tsx) 顶层创建并导出 QueryClient，整个导航在同一 Provider 下；未按持久账户/环境代次创建。 |
| 网络认证样例仍使用旧 manager | [sessionAuth.ts](../../apps/mobile/src/foundation/sessionAuth.ts) 参数为旧 SessionManager；共享 fenced-v2/storage/image 清理虽存在，未证明生产授权路径由 native fence 控制。 |
| C29 gate 是内部匿名代次 | [host-configuration.ts](../../apps/mobile/src/foundation/host-configuration.ts) createModulePolicyGate 使用 generation:0；BootHost 凭证只接 internalHost + 9801/provision。不能把静态代次当账户/环境协调器。 |
| 真正业务路由未接 | [Application.tsx](../../apps/mobile/src/navigation/Application.tsx) 只有 ModuleLab 单 Screen；共享 [foundation-routing](../../packages/foundation-routing/src/index.ts) 有 registry/router/adapter 合同，未在 A/I/H 宿主消费。 |
| 健康跨账本仍有明确间隙 | [ReleaseRuntime.markHealthy](../../packages/foundation-release-runtime/src/index.ts) 先清 shared launching 并提交 current；[ReleaseHost](../../apps/mobile/src/foundation/ReleaseHost.tsx) 后调用 nativeBoot.markRelease(true)，错误呈现 shared-healthy/native-ack-unconfirmed。可恢复取消 journal 不能证明健康提交也具备相同协议。服务健康失败目前仅呈现 report:pending，缺可靠持久回执重试队列。 |
| 鸿蒙共享服务消费明显落后于库存 | [HostServices.js](../../apps/harmony/HostServices.js) 只创建 lifecycle/appInfo；[BootHost.js](../../apps/harmony/BootHost.js) 做少数必需原生检查后 ACK。没有 FoundationSession、ConfigClient/ModulePolicyGate/UpgradeController 接线；[FoundationImage.ets](../../apps/harmony/harmony/entry/src/main/ets/foundation/FoundationImage.ets) 没有 A/I B12 durable identity v2。v7 将全部 SDK 绑定指纹，不等于这些能力已经消费。 |
| 工程自动化仍是本地命令 | [根 package.json](../../package.json)、packages/tooling 有构建/生成/诊断命令；第一方根目录未见 CI workflow/runner 编排/部署目录。services 有单服务 Dockerfile，不代表整套部署/备份恢复/轮换已实现。 |

## C01–C36 逐项缺口

优先级：P0 是完整性/会话/恢复安全；P1 是基座可用性或交付闭环；P2 是质量/容量/长期运行补全。优先级不改变权威任务范围。

| ID | 当前可定位的局部基础 | 尚需 source 开发 / P 接线 | 尚需 D 或运行验收 | 优先级 |
| --- | --- | --- | --- | --- |
| C01 | 依赖锁、runtime baseline、A/I 原生工程、H API24 实验工具链 | S：第二个工程的完整三端冻结重建；H 商用版本/发行政策与依赖支持矩阵定版，补丁和兼容升级策略。P：发行签名/受控 runner 工具链。 | 干净构建与约定平台/ABI/版本矩阵，不能复用已有缓存构建替代全部。 | P1 |
| C02 | A/I Re.Pack 多模块；H Metro base→A→B loader | S：统一 BundleRuntimeAdapter 的完整 describe/prepare/load/openRoute/dispose/reload 行为和 capability；H 路由/正式发布适配。 | 三端内置/文件模块、桥接、重载和两模块并存；H 当前仍无设备。 | P1 |
| C03 | initialize、A/I BootHost、原生恢复页 | S：把环境、文件/安全存储、SDK/会话/路由、组合首屏纳入完整任务注册；失败/超时可操作的恢复导航与耗时记录。H 尚为简化 bootstrap。 | 冷热启动/超时/异常首屏/恢复入口/连续失败矩阵。 | P0 |
| C04 | ModuleScope、LifecycleCoordinator、若干 transport/image owner | S：页面与模块统一 owner registry，所有 query/mutation/event/native view/下载/解码接生命周期；全局 reload 顺序与资源排空，销毁失败诊断。 | 真正业务 bundle/原生页面、重载、低内存、退出/重建资源矩阵；诊断 scope 不是完整证明。 | P0 |
| C05 | 共享 RouteRegistry/createMixedRouter、18 条共享路径 | S：真实 A/I/H HostNavigationAdapter、native↔RN↔模块示例、系统返回栈、冷启动 Link 归并及受控 inbox、门禁/结果回传。P：项目可信 origins/路由声明。 | 系统 Link、冷/热去重、返回/取消、旧实例迟到结果与重载。 | P1 |
| C06 | FoundationClient、TypedEventBus、ModuleScope | S：可信原生 capability 注册与动态探测、SDK semver/协议协商、真实 typed transport/schema/error/event 接线、三端最小插件示例；不只传硬编码 capability 数组。 | 三端调用/事件往返、超时/销毁/跨模块监听释放。 | P1 |
| C07 | 环境 schema、原生 AppInfo/安装域信息 | S：可恢复环境切换协调器，阻断旧授权并顺序切换请求/Query/image/debug/storage/config/upgrade/路由代次；当前 native session 不允许跨 environment。P：发行固定环境及可信端点注入。 | 环境 A→B/进程中断恢复、备份/重装/锁屏及安装标识矩阵。 | P0 |
| C08 | 原生文件、OS 锁、原子提交、制品 namespace | S：全局缓存/配额协调，健康/上一健康/pending 引用保护与启动清理统一；把剩余低盘/清理故障落为可执行工具。 | 真正低盘、并发下载、损坏/异常退出/清理不误删当前和回退集，三端公共用例。 | P1 |
| C09 | ScopedStorage epoch/迁移、Keychain/Keystore/HUKS adapter | S：旧版迁移策略、会话首次身份映射实际 Host 接线、receipt/identityTargets 安全容量管理；异常安全水位恢复不能用删 floor。 | 杀进程迁移/损坏/低盘、锁屏/密钥失效/重装/备份恢复和旧版兼容回退。 | P0 |
| C10 | A/I NativeSession v2、fenced coordinator、storage/image 持久清理合同 | S：生产式 HostSession factory，真实五域 ACK、每代 QueryClient、native 请求认证 fence、Debug reload 后持久续接、receipt 容量/安全压缩、H session provider。P：可注入产品 SessionAuthProvider，无需实现业务登录 UI。 | A→B、退出重启、refresh 单 flight/迟到、所有提交点 kill/reload/多进程/锁屏矩阵。 | P0 |
| C11 | 网络 SDK、A/I/H 原生 transport、重试/错误/取消 | S：所有授权请求接 C10 原生 fence/代次，RN/native 走同一可信端点/认证规则；H 真实消费者。P：TLS/证书/服务端鉴权配置。 | 方案15全部正常/取消/超时/TLS/重定向/弱网/错误桥接/大响应/跨端用例。 | P0 |
| C12 | 文件句柄上传下载、进度、OS connectivity provider | S：把恢复诊断与 Host owner/退避策略接完整；H observer 尚未进入 HostServices；不得自动重放业务写入。 | 大文件内存/背压/中断清理，真实 disconnected→connected/受限网络矩阵，当前观察 online 不替代转换。 | P1 |
| C13 | RN 统一组件、原生图片、A/I B12 identity v2 | S：真实 session preCommit/cleanup 与图片 identity 绑定；H durable identity cleanup；legacy v1 迁移、MAC/floor 故障受信恢复、长期容量策略。 | 精确旧代次冷清理、可见 bitmap/迟到发布隔离、鉴权跨账户、列表/大图/预加载取消及性能基线。 | P0 |
| C14 | TCM theme、少量 atoms/Skeleton/DefaultError/SafeScreen | S：统一按钮/表单/列表分页刷新/弹窗提示/加载空错误组件和令牌、模块资源/字体图标发布例子；H 公共 UI 适配。 | 三端真实组件/资源/字体、主题切换、列表复用和键盘交互。 | P1 |
| C15 | 模板 en/fr/i18next 与主题基础 | S：RTL、日期/数字/时区规范、长文本/大字号、安全区/系统栏/旋转/键盘/读屏契约与示例；H Intl/布局适配。 | 小屏/大字号/读屏/键盘/RTL 三端截图与结构矩阵。 | P1 |
| C16 | 三端 camera/qr broker、注册与状态合同 | S：通用插件声明/registry、线程/事件/销毁示例与新插件三端模板；首版 camera 之外只对启用扩展补 provider，不能用状态 enum 暗示全权限完成。 | 相机未申请/允许/拒绝/受限/设置恢复、prompt 互斥/销毁迟到/无硬件、发行调试裁剪。 | P1 |
| C17 | artifact schema、runtime/base/SDK/dependency 校验 | S：模块创建模板/公开路由/能力声明与 C06 registry/实际入口统一；不能只靠内部 A/B fixture。 | 不同平台/基础包/runtime/重复共享依赖在执行前拒绝，真实资源和新模块兼容演进。 | P1 |
| C18 | A/I/H 独立构建、完整库存、artifact envelope 签名 | S：受控 CI 的持久签名/符号/source-map 归档与重现关联，发行 bundle/assets/maps 完整性门禁。P：签名钥托管/注入与轮换。 | 三端真实发行签名、源码到产物可追溯、独立重建和资源完整。 | P1 |
| C19 | 公共 installer、校验/暂存/安装/本地解析 | S：其余所有资源类型及实际 consumer 接线，H 完整 native/shared 公共用例；故障回收与引用保护一体化。 | 缺失/篡改/中断/低盘不执行候选，三端离线本地全部资源解析。 | P0 |
| C20 | 扫码/粘贴/深链内部入口及 camera broker | S：入口与 C05 身份/owner/恢复一致，默认发行禁用同时验证依赖裁剪。 | 真机扫真实 QR、授权/取消/过期/不兼容、后台/重建/内部开关；截图二维码不是扫码识别证据。 | P1 |
| C21 | 自部署 debug-api 与 session/QR 工具 | S：和 C33 模块创建/签名/地址及来源信任流程整合，三端指定模块/页面/buildId 追踪。P：受控 TLS 入口/会话授权。 | 三端扫码→真实完整下载→指定页运行，过期/撤销/错 scope 拒绝。 | P1 |
| C22 | 本地服务与显式 reload 工程能力 | S：完整 runtime reload/资源排空、真实开发服务端点/平台 dev 连接；Fast Refresh 不由普通 reload 代替。 | 三端真实设备网络可达、reload 与 Fast Refresh 各自独立验证，错误/退出后不混旧代码。 | P1 |
| C23 | DebugSessionController、独立 namespace、退出清理 | S：跨 reload 的 pending/cleanup 恢复与正式 session/C04/C10 归属统一；不能 close 后未完成就 ACK。 | 扫码退出/崩溃/重启/多次切换，不污染正式指针、旧 JS 和缓存。 | P0 |
| C24 | 不可变组合、ReleaseRuntime、A/I ReleaseHost | S：健康 shared/native 提交恢复协议、数据 schema 回退兼容、持久 health outbox；H 正式组合消费者未实现。P：正式发行 enrollment/服务凭证。 | 离线/更新中断/激活/回滚/健康失败完整矩阵，不能拿 debug H fixture 当正式发布。 | P0 |
| C25 | 原生 JS 前账本/阈值/恢复页、policy cancellation journal | S：补健康提交 journal/恢复与可区分状态；H scoped cancellation/正式发布同等合同；与完整启动注册表一致。 | cancellation 三切点和全部 health/native ACK/期限/杀进程/重载/旧实例/纯原生恢复矩阵。取消协议源码不等于已跑全部切点。 | P0 |
| C26 | release-api/SQLite 与管理前端 | S：完整历史分页、跨环境晋级/source-map UI、受控制品/凭证流程和诊断端到端收敛。P：实际 TLS/持久 DB+blob/对象存储部署。 | 浏览器完整角色/上传恢复/CAS/环境/窄屏键盘；真实三端制品发布消费者。 | P1 |
| C27 | 服务分桶/CAS/stop/rollback/health API | S：客户端健康持久回执/重试和正式三端消费、可信 CI 门禁来源；统计不等于可信可靠性结论。 | 实际发布/推广/停止/回退、旧 generation、各平台独立门禁和审计完整。 | P0 |
| C28 | RBAC、环境 grant、短期 blob 授权、审计 | S：和 CI/Host 凭证 provider 的完整接入、容量/保留与生命周期策略。P：生产最小权限、密钥生命周期/TLS、实际存储 IAM。 | 真实授权撤销/过期/跨环境越权/审计，fixture S3 不替代真实对象存储。 | P0 |
| C29 | 签名 ConfigClient、原生 floor/MAC、显式恢复、A/I module gate | S：真实 session/environment generation 的绑定，H Config/native policy store/完整入口 gate；凭证 provider 仍内部 loopback 专用。P：编译可信声明/端点/公钥与生产短期 reader。 | 所有入口/运行实例撤回、TTL/旧合法回放/故障恢复、离线边界以及真实三端消费者。 | P0 |
| C30 | B12 client/service/Guide/Boundary、三端 AppStore provider | S：H Host consumer/升级边界，生产 provider 注入、binary 更新后重新检查；公开 H 渠道不支持不能默默当完整。P：真实渠道 target/catalog/bundle/storeID 与发布页面。 | 最低宿主零 bundle HTTP、不循环、取消/离线/handler缺失/打开失败、真实新 binary AppInfo；OS opened 不是安装成功。 | P1 |
| C31 | 有界日志/脱敏/采样/NativeDiagnosticsStorage | S：作为 App/模块共享正式服务，统一 network/image/routing/session 的关联埋点、退出清理/重试；目前主要诊断入口。P：真实上报 sink/reader。 | 离线队列/容量/迟到 ACK/账户退出、三端原生持久与真实服务恢复。 | P1 |
| C32 | telemetry-api、JS SourceMapConsumer、符号 blob 协议 | S：实际 JS/native crash/ANR或卡顿/性能采集、Hermes PC映射、A/I/H native 符号器、真实构建产物关联；明确不可采集指标。P：自部署接收/存储/访问控制与保留期。 | 每端注入 JS/原生故障定位到正确制品，启动/内存/列表性能基线。 | P1 |
| C33 | 本地 build/check/manifest 命令与单服务 Dockerfile | S：可执行自建 runner pipeline，冻结安装/三端宿主模块/契约测试/签名/符号归档/上传/门禁/推广与失败保留；内部/发行变体必须分离。P：Mac/Android/H runner 与秘密注入。 | 真正 pipeline job 的三端产物/归档/分发/推广闭环，不是命令列表。 | P1 |
| C34 | 独立项目生成器、重命名/JNI/依赖补丁与 A/I 构建闭包 | S：独立模块生成与第二个 App 从身份→信任→构建→新模块发布完整引导；H 新工程完整构建；避免生成 Starter 永久停在 shell-ready。P：新工程独立签名/enrollment/服务配置。 | 第二个 App 三端实际运行并发布一模块、最终模板干净重建；JNI局部探针不等于整项。 | P1 |
| C35 | 单服务启动/DB/对象存储接口及运维说明 | S：整套部署编排、health/readiness/容量告警、DB+blob+config一致备份/隔离恢复工具、信任重叠轮换与可验证演练、引用安全 GC 规划。P：真实存储/TLS/秘密系统/监控。 | 真部署、停写一致恢复、历史回退制品可用、真实旧钥撤销/新钥可读、磁盘满/重启；文档步骤不等于演练。 | P1 |
| C36 | 自动合同回归、制品 verifier、局部模拟器诊断 | S：把每个权威强制用例映射到可执行 gate 与证据索引，产物身份/构建模式/设备/时间对应；没有证据严格拒绝发布。P：发行签名及真实设备资源。 | 全三端新装/覆盖升级/卸载重装/版本兼容/离线/扫码/权限/性能/恢复/安全矩阵；所有核心门禁未通过前不能整项结项。 | P0 |

## H01–H08 明确缺口

H 项是 C 项的鸿蒙工作包，不能双倍计算进度。v7 是当前源码/制品身份的可信构建截点，不是能力支持或设备通过证明。

| ID | 已有 source/build 基础 | 必须继续的 S/P | 必须继续的 D |
| --- | --- | --- | --- |
| H01 | RN0.84.1/RNOH0.84.4/React19.2.3、API24实验构建与来源研究 | 明确商用系统/最低API/设备范围、稳定发行政策和签名工具链；不能拿 research 的旧 latest/tag 声明当前稳定政策。 | 选定商用版本可安装/启动与兼容矩阵。 |
| H02 | 两个 Ability、RNApp、原生恢复页、unsigned双ABI HAP | 真正页面/路由/返回/宿主完整初始化与共享服务消费。 | 签名安装、启动、Ability/页面/realm生命周期、返回和恢复。 |
| H03 | research/harmony/README.md 初始逐包矩阵 | 对实际锁定版本逐包编译/替换定案：导航/安全区/手势/动画/Worklets/MMKV或替代存储/SVG/字体资源；当前矩阵多行待定/旧文档适配版本。 | 逐库真实交互、线程/销毁/资源正确；纯 JS 也需验证 fetch/Intl/React环境。 |
| H04 | Metro base+A+B、图闭合/无重复共享、资源/文件 loader | 带真实图片/字体/静态资源的模块样例、独立模块升级和失败恢复；不能只有1083字节组件就声称全资源。 | 内置/文件三包顺序运行、共享单例、两个模块并存/版本切换/缺包拒绝。 |
| H05 | 当前独立 Metro/RNOH 路线有构建证据 | 完成 Re.Pack 兼容实验或明确维护独立 adapter 的正式决定/成本/协议一致性；统一完整 BundleRuntimeAdapter，不能暗示 Federation 已支持。 | 选定 adapter 的加载/重载/退出/资源/发布一致性运行。 |
| H06 | 网络/文件/安全存储/图片/扫码/权限/connectivity/AppStore provider 编译 | 原生 session v2、图片 durable identity、Query/环境/配置/升级 Host 接线与插件示例；不支持项应明确并补实现任务，不能用 unsupported 解除核心门禁。 | 公共 SDK 用例、权限/扫码/网络转换/锁屏/密钥失效/低盘/性能。 |
| H07 | 调试 controller、下载/校验、Boot ledger、v7签名制品 | 正式 release consumer、C29/C30策略与升级边界、取消/健康事务、符号日志及完整退出恢复。 | 真实扫码下载运行/退出/回退/新realm、异常启动和真正模块ready。 |
| H08 | build-unsigned.sh、Hvigor/ohpm/Metro命令 | 新工程构建、签名/秘密注入、自建 runner、符号/制品归档和真实渠道分发。P：项目证书/profile/渠道。 | 签名 HAP 安装与调试、pipeline分发；当前 hdc Empty，无设备运行可授予。 |

## 下一批建议独立派工 3 项

这三项分别覆盖会话完整性、应用可用性、可交付性，均可先开发，不必等待鸿蒙设备或用户业务后端。建议任务开始时冻结导出合同；Root 独占最终 BootHost/HostContext/App/ModuleLab 接线，避免多 agent 同改宿主。任何单项合入仍不得宣布整项 C/H 完成。

### 1. HostSession / 身份资源协调（C04/C07/C09/C10/C11/C13）

**交付**：新增可注入 `SessionAuthProvider` 的 HostSession factory；正式使用 FencedSessionCoordinator required durable identity；将 storage/image 首次身份映射置于 native commit 之前；建立 `(installation,app,environment,account,generation)` owner registry 与独立 QueryClient；顺序 await network/query/image/debug/storage 真清理后逐域 ACK。缺 provider/mapping/native fence 失败关闭，不能用空函数 ACK。定义环境切换与 native request auth fence 的必要扩展合同并实现适配，H 缺失功能单列实际开发，不偷偷回退旧 SessionManager。

**独占范围**：`packages/foundation-session` 新 Host adapter/Query adapter、必要新 session/native-network 合同；原生 adapter 变更由该任务与 Root 冻结后分平台交付。Root 持有 Host 文件；不让 agent 更改现诊断 fixture/清理真实安全水位。

**可执行验收**：真实 HTTP 测试认证 provider（不冒称产品认证）、真实文件/OS锁/两进程旧身份恢复；A→B 与冷恢复、查询和 mutation 晚到、image旧代次/新代次隔离、debug reload中断、清理失败不授权；最终必须补 A/I/H 真 provider 与设备矩阵。生产登录 UI/真实凭证由产品注入，不作为本项代写业务的理由。

### 2. 实际混合路由与页面 scope（C02/C04/C05/C06）

**交付**：在共享 router 合同上增加真实 A/I/H HostNavigationAdapter、一个原生选择页和两个 RN 模块页面，贯通 native→RN→native/模块→模块及结果、取消、硬件返回；可信 Link 入口归并 initial/listener、短期持久 inbox/去重与明确事件生命周期；页面 scope 关联准确 recipient，退出或代次变化关闭分支。认证/安装/启用状态通过冻结 snapshot adapter 注入，不能复制另一套会话状态。

**独占范围**：新增 routing adapters/native sample screens/独立路由示例和验收工具；不修改 ReleaseHost/Config/Session存储。Root 最后把 Application 单 Screen 连接正式路由注册表。

**可执行验收**：原生代码真实构建、实际 React caller 和共享 gate 测试；完整真实页面/OS Link/返回/冷启动/重载验收由 Root 安排设备，不能只增加内存栈测试。保留运行实例 identity 与取消一次终态。

### 3. 可执行自建流水线与恢复闭环（C18/C26/C28/C33/C34/C35/C36）

**交付**：第一方 runner job/pipeline 定义和统一 CLI，冻结安装→质量检查→三端宿主/模块构建→独立符号/manifest归档→最小权限上传→门禁→CAS推广；内部和发行产物分离、密钥不入仓。新增自部署编排与 readiness、隔离目录上的一致备份/恢复 verifier：验证完整 DB/blob/source maps/config/trust，以及恢复后当前/历史组合均可验签/下载；密钥重叠轮换/撤销、容量告警以可执行演练落地。没有真实设备/签名时 pipeline 必须停在等待 gate，不能伪造 device attestation。

**独占范围**：新 `ci/`、`deploy/`、`packages/tooling` 专用工程工具及独立隔离服务测试；不操作现 9100–9901 诊断服务、不改客户端源码。Root 持有真实发布授权和服务切换。

**可执行验收**：本机隔离服务/SQLite/真实文件的备份恢复与新 key 读旧制品、旧 key 被拒绝；可控 runner 实际 job 日志与归档清单。无 Docker daemon 时仍完成代码和非Docker隔离流程；实际容器/TLS/所选对象存储和三端签名运行必须保留明确外部门禁，不把 README 当部署证明。

## 后续顺序与不应丢失的事项

健康 shared/native 提交恢复（C24/C25）是 P0 独立专题，建议 Root 同步主导，因为它与当前 ReleaseHost 的取消 probe/upgrade 撤回接线共用关键状态；不要让上述三项并发改 ReleaseHost。现有 policy cancellation 的三切点运行验收与健康协议开发分开记录。

UI/RTL/无障碍（C14/C15）并非“后期美化”，当前有明确缺失源码。若并发槽扩大，下一优先任务应是共享 UI capability package 与三端展示/资源示例；本报告没有因只推荐三项而删掉此范围。C31/C32真实采集/符号化、H03逐包定案、C34第二个App完整发布也继续保留。

扩展 E01–E12 按权威总清单登记 contract/provider/平台支持和启用边界，未启用时清晰 unsupported；不要求默认安装支付/推送/媒体等业务插件。**核心 C/H 缺失不能改称扩展未启用**。本文只定位缺口，不改变核心或扩展范围，不建立任何新的完成勾选。
