# B14 统一 HostSession 宿主接线

## 实际消费链

App 通过 HostSiteProvider 传递可信业务站点和启动 profile；BootHost 实际调用 createNativeHostSession，创建原生 V2 Session/Network/Debug/Image/Files 组合。HostContext 保留完整 NativeHostSession，包括同一个 debugRuntime，供 DebugHost 的注册、下载、repair、handoff 与 Session cleanup 共同管理。

业务站点注入点为 `src/foundation/host-site-config.ts` 的 configuredHostSite，或可信 JS App 调用方的 hostSite 参数。站点必须提供真实 authProvider、批准的 baseUrl、environment；签名配置和升级策略的控制面凭据也是显式站点依赖。仓库没有业务认证后端，默认站点未配置，因此 business 必须在任何安全存储 writer 前显示 blocked；没有合成用户、固定 bearer、假验证成功或返回 null 伪装注销。

HostServices 新合同为 profile、sessionRequired、session?、sessionIdentityKey?。精确 Session 状态通过 session.snapshot() 读取，当前 Query/Network/动态 fence 通过 session.resources() 获取，不保存可能过时的 refresh revision 快照。

## 四种明确启动 profile

Android internalHost 原生入口 `foundation.hostProfile`，iOS internalHost 入口 `-FoundationHostProfile`，均转为 App 的 foundationHostProfile。公开构建忽略原生诊断参数，BootHost 还必须核对真实 native getCapabilities().internalHost。

| profile | 正式 Session | 配置/升级控制面 | 用途与限制 |
| --- | --- | --- | --- |
| business | 必需 | 只使用站点显式配置 | 默认；缺站点/auth 阻断。编译/JS 站点存在时始终优先此模式，原生参数不能切成 raw 诊断。 |
| internal-tools | 必需，匿名也是真实 Session | 未配置站点时可使用现有内部签名 fixture | 无业务 auth 时仅准入原生 anonymous/account=null/无 cleanupPending，随后真实五域恢复；已有账户或未完成清理不 begin/reset。 |
| diagnostic-services | 不创建正式 HostSession | 保留现有真实配置/升级能力 | 受控 core/config recovery/release/upgrade/transfer/images/permissions；该安装含历史 opaque 文件，不可宣称 fresh formal bootstrap。 |
| diagnostic-producer | 由诊断组件自己单次 attach | 禁止配置/升级 writer | 仅 session-network、image-identity、core+SessionDiagnostics；保留组件原有账户/cleanup 检查，不抢占它的 attach。 |

无显式 profile 时，非 internal 为 business；internal 上三种 producer 路由自动为 diagnostic-producer，其余单项诊断为 diagnostic-services，all/未指定路由为 internal-tools。非法 enum、producer/services/route 错配返回 business failclosed，不靠配置不完整绕过门禁。业务站点与 raw/service 诊断 profile 并存时阻断。

## 单 attach 与首建顺序

NativeSession.attach 只能执行一次。Host 不做额外 preflight attach。真实工厂将 beforeRestore 传入 createHostSession：FencedSessionCoordinator 单次 attach 并严格校验公共状态后、任何 begin/tombstone/restore 前，调用 bounded+abort 的准入 callback。internal-tools 无业务 auth 时用它拒绝已有账户、非 anonymous 或 cleanupPending；备用 auth adapter 的 validate/refresh 只抛 unsupported，绝不返回 null 清除旧凭据。

真实 Session 的首次 anonymous generation 0 走完整五域 cleanup。Debug 原生 bootstrap 对 exact cleanupPrevious 与真实 legacy inventory 核验后建立登记；Session 工厂返回 ready 之后，BootHost 才创建配置/升级控制面。因此 Android 的 opaque secure writer 不会抢先制造无法分类的历史 ciphertext。已有 legacy 数据、缺登记或未完成 cleanup 继续 failclosed；不清设备数据、不重置 native floor/receipt、不恢复旧私钥。

## 身份变化与 Query/策略生命周期

App 正式树已移除全局 QueryClientProvider。HostQueryProvider 使用当前 session.resources().query，并以 durable identity key 重新挂载；全局 queryClient 导出仅兼容旧 TestAppWrapper，不服务业务树。没有正式 Session 的诊断使用独立、卸载即清的非业务 QueryClient。

Session transition/blocked 或当前资源 signal abort 会同步取消旧 identity scope、关闭旧配置 policy/升级服务、停止轮询并卸载模块 children。新身份 ready 后，以其 generation 和 resource signal 重新创建控制面服务和 Query Provider。refresh 只改变 revision 时保留同一 Query、policy 与 Context identity，避免无谓重启发布模块或重复消耗 realm。

旧身份控制面初始化迟到，会被 disposal/serial/signal 检查销毁，不能覆盖新服务或错误地 dispose 新 Session。控制面创建有 25 秒整体 task budget，成功后的服务生命周期继续绑定真实身份 signal；原生初始化、Session 初始化、轮询及卸载的取消均保持有效。

## 交付与验收 checklist

- [x] App 实际注入 HostSite/profile；BootHost 实际消费真实 platform factory。
- [x] HostContext 保留 NativeHostSession/debugRuntime；正式 Query 绑定同身份资源。
- [x] 配置 gate 使用 Session generation，控制面 writer 在 required Session bootstrap 之后。
- [x] 缺业务站点零 attach/零 writer；缺 auth 时旧账户/cleanup 在 begin 前拒绝。
- [x] 内部与公开 profile guard、业务站点优先、producer 单次 attach 所有权和 diagnostic-services 配置/升级兼容。
- [x] transition 立即失效旧 gate/children，ready 换 Query/策略，refresh 保持当前 admission，迟到旧初始化不能毒化新身份。
- [x] 新真实 React 调用方回归 9/9，日志 `artifacts/p1-batch14-host-bootstrap-callers.log`。使用真实 BootHost/initialize/control orchestration/Query provider，原生工厂与 IO 是明确 mock，不能视作设备证据。
- [x] 共享 HostSession 17/17 回归包含实际 factory/coordinator、真实 FS/OS lock 模型和单次 attach admission，日志 `artifacts/p1-batch14-session-compat-tests.log`；仍非移动端安全存储或设备证明。
- [x] App strict TypeScript 与本任务十个源文件 ESLint 均 exit 0，日志 `artifacts/p1-batch14-host-bootstrap-{tsc,eslint}.log`；格式检查通过。冻结源 SHA256 清单 `artifacts/p1-batch14-host-bootstrap-source-sha256.txt`。
- [ ] Root ModuleLab、ReleaseHost、DebugHost 正式 consumer 的 profile/session/resource 最终接线与调用方回归。
- [ ] 新隔离 Android/iOS formal 安装真实首次 Debug registry → Session ready → opaque writer 验收；旧安装保留迁移阻断负例。
- [ ] 业务实际认证后端适配器、真实登录/refresh/logout/账户切换验收。
- [ ] 鸿蒙对应正式消费及设备验收。

本任务不修改 ReleaseHost、platform factory、原生 Session/Debug 或 MainActivity/AppDelegate，不操作设备、正式服务或当前 fixtures。beforeRestore/platform debugRuntime 由相应 owner 提供，原生启动参数及最终消费者由 Root 协调。

## B14 严格模块准入与只读验收观察

- [x] `host-module-admission.ts` 的 createHostModuleAdmission(host,{kind,internalNativeHost}) 作为消费者统一准入点，提供 checkpoint/captureFence/subscribe；managed 必须显式 sessionRequired=true、ready/无 cleanup/live、精确 identityKey/真实 binary appId、同一 Query/Network/signal 与完整当前 fence。boot/realm/身份/资源改变、过期、取消及 revision 回退均拒绝；正常 refresh 获取最新 revision。
- [x] 只有 native internalHost 确认的显式 diagnostic-services、sessionRequired=false 且无 Session/key，允许旧诊断消费者。producer、缺旧字段及混合上下文拒绝；business 永远禁止 unsigned StaticModuleHost。
- [x] StaticModuleHost 已消费 helper，在刷新策略前、导入前后、健康确认和 render 检查；Session 失效立即卸载，React context 切成 business 后迟到的旧 diagnostic refresh 不得开始 unsigned import。独立 17/17，日志 `artifacts/p1-batch14-host-module-admission-tests.log`，strict TS/ESLint/格式检查通过。
- [x] `ManagedSessionDiagnostics.tsx` 可由 Root 仅在 internal-tools 显式挂载。它验证真实原生 internalHost 后消费同一 helper，只读 Session 公共 snapshot/资源有效性；没有 attach/begin/restore/refresh/auth、图片或 Query 数据读取修改，也不写 secure store。
- [x] 文件为 `staging/managed-session-<sha256(bootId,realmId)>-<全 JS realm 单调 seq>.json`，保留 observedAt、公共 Session、checks 和 readonly/nativeCAS=false 等明确边界。它是历史观测，不能冒充当前 authority、mutable latest 或原生 CAS；已发出的旧 write 只能形成该时刻的独立文件。资源失效生成独立 blocked 观测，串行写和最新 seq UI 防止旧结果覆盖新状态。每组件最多 64 条，不覆盖旧文件。
- [x] 只读 observer/组件独立 4/4，包含持有旧 write 后退休、唯一文件/blocked 新事实/不显示迟到完成、refresh 公共 revision、私密字段及 Query 缓存不导出、不第二 attach。日志 `artifacts/p1-batch14-managed-session-observer-tests.log`，strict TS/ESLint/格式检查通过。
- [ ] Root 挂载 observer 后的 Android/iOS 实际报告、live UI 和原生 ledger/registry 对照验收。主机 renderer 的原生 IO 为 mock，不替代设备证据。
