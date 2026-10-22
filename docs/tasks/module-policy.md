# C29 正式模块策略准入包与宿主入口审计

核查日期：2026-10-14。范围为新增 `packages/foundation-module-policy/**` 与本报告；现有配置 client/native store、B10 恢复工具、fixture、App/BootHost/ReleaseHost/DebugHost/ModuleLab/native 工程及统一 verifier 未修改。Root 正在并行补宿主和 release cancellation 原语，本报告以所列源码符号为审查截点，不能用历史的“没有全局 client/cancel API”结论描述当前源码。

本包已实现策略准入和生命周期竞态防护，**尚未接入实际模块挂载**。C29 被禁模块无法新进入、运行中资源释放及恢复页可达的设备验收仍需 Root 整合。前期 Root 报告的 A/I 在线/离线/回放/TTL 与 B10 双端 missing/bad/replay 恢复证明可信策略及安全存储路径；其中 `isModuleEnabled`/诊断 label 不证明正式页面被拦截。本报告不修改总进度、不把新测试混入此前 397 等统一回归截点。

方案依据：[17.8 节](../app-foundation-integration.md#178-远程配置-停用与宿主升级)规定禁用阻止新入口，已加载代码通过运行时重载或下次启动撤销；坏/旧/乱序策略不影响内置恢复。C29 与 C30 二进制升级政策分别交付。

## 冻结 API 与生效边界

实现及用法：[源码](../../packages/foundation-module-policy/src/index.ts)、[README](../../packages/foundation-module-policy/README.md)。无 React/网络/原生新依赖；依赖现有 config schema 规范化及可信 client 的快照订阅。

`createModulePolicyGate({scope,declaration,source,generation,signal,digest,...limits})` 重新计算 full scope + immutable declaration SHA 对应的 `ConfigClient.scopeKey`。app/environment/channel/platform/runtime/audience 任一不一致或声明不一致初始化拒绝；后续快照错 scope/revision 回退立即撤销。generation 必须由宿主 SessionManager/环境协调器派生，不能来自远端响应。scope 字段相同但账户授权已换代也必须先 abort 旧 owner 再创建新 gate。

操作序列为 `begin → run/checkpoint → reserveMount → canRender → confirmMounted → release`。permit/lease 使用私有 Map 中对象身份，不能跨 gate、重用、换模块或换代。group 必须包含当前完整必需模块集；其中一个被禁整组拒绝。上限：init10s/entry15s（各1–60s），pending/lease/physical work各32（各1–128）；revoked 未释放 lease 仍占槽，取消后未实际结束的 IO 仍占 physical work 槽。epoch/snapshot 稳定且不可变，所有终态清定时器/信号监听，dispose 移除来源订阅。资源本体仍由宿主 owns/ModuleScope dispose。

| 时点                                                   | 本包行为                                                                                | 必须由宿主执行                                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 首次 begin，策略禁用/过期/存储错误                     | Business entry 拒绝；compiled protected recovery 在有效 owner 下可准入                  | 拒绝导航、导入/执行、远程 Federation 入口；展示确定的受限状态                                                         |
| 异步 bind/load 尚未完成                                | subscription/expiry timer 撤销；run promptly reject；忽略迟到结果                       | Work 不可直接 setViews/mount；协作 abort native IO，未执行结果不回填 React                                            |
| 已返回 component、setState 待提交，lease reserved      | canRender=false；confirmMounted 拒绝；更高恢复 revision 不复活旧 lease                  | 真正 render/commit 守卫；撤销 state，清候选页面资源，放弃待挂载健康确认                                               |
| 已实际运行 lease                                       | policy kill/TTL/storage-error 标记 restart-required，拒下一 entry；现 canRender 仍 true | 清晰“下次启动停用”体验；如需立即离开，实际 React unmount+资源 dispose+安全 fresh realm reload；不能宣称 JS 已停止执行 |
| 账户/环境/session owner abort 或 binding 错误          | pending/running 全 revoked，canRender=false                                             | 真正卸载/资源清理；不同 scope/session 的旧页面/请求/回复不复活                                                        |
| gate/client 初始化失败、dispose、native storage 不可用 | 无新业务准入                                                                            | 本地内置 Recovery 页面独立于 gate/remote/Federation；错误也不能隐藏恢复操作                                           |

已执行脚本不是仅拿到 component 时可撤销的对象。`loadRemote/import()` 已运行的顶层 JS、注册的 Federation resolver 和 global effects 不因逻辑取消被消除；不得在同一 realm 改映射后声称重新安装可安全运行。凡可能已经执行过远程脚本，取消后保留 fresh-reload-required 边界。

## 当前实际入口核查

| 入口/符号                                                                                                                                                                                                                                    | 已有实现                                                                                                                                                                                                          | 仍需接线                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BootHost host-configuration task](../../apps/mobile/src/foundation/BootHost.tsx)、[HostServices](../../apps/mobile/src/foundation/HostContext.tsx)、[createNativeHostConfiguration](../../apps/mobile/src/foundation/host-configuration.ts) | 当前已由启动层初始化唯一 client、secure enrollment/floor、NativeFiles/Integrity/P256，向 HostContext 暴露 configuration/error；all 模式60s顺序 poll                                                               | 用宿主 full scope/SessionManager 代次建立唯一 gate；generation/environment transition 生命周期；client 初始化失败明确 business entry 关闭，Recovery 不依赖 optional task 成功。60s poll 不是“立即获取线上 kill”                                                                                   |
| [ConfigDiagnostics](../../apps/mobile/src/foundation/ConfigDiagnostics.tsx)                                                                                                                                                                  | 当前已消费 host.configuration；core 模式提供可信状态、显式恢复按钮与测试报告                                                                                                                                      | 诊断 disabledModule 输出不能代替实际 mount；无需再创建一份独立 policy client；enabled:false 源 fixture 不改回 true，生产须注入可信 credential provider                                                                                                                                            |
| [ReleaseHost run/installedHandle/local.bind/loadRemote/setViews](../../apps/mobile/src/foundation/ReleaseHost.tsx)                                                                                                                           | 全量验证下载/组合，NativeBoot 守卫，fresh realm，逐个加载，identity+健康确认；render `views.map(Component)`                                                                                                       | 选择完整 combo 后、每个 bind/load 前后、setViews/render/health confirmation 消费同一 permit/lease。策略变化 abort loading、撤销 pending views；隔离网络/文件/事件到 module/page scope                                                                                                             |
| [ReleaseRuntime beginLaunch/markHealthy/cancelLaunch](../../packages/foundation-release-runtime/src/index.ts)                                                                                                                                | beginLaunch 先 claim/consume realm，再核验 candidate/current/previous，写完整 ticket；markHealthy 强制 exactly all ticket.moduleIds。Root 新增 cancelLaunch/native-authority policyCancellation 与 reconcile 原语 | policy 不得塞入 verifyCached 抛“制品无效”，否则合法候选被丢弃。当前 beginLaunch 无独立选中组合的 admission callback；需要 Root 在完整模块列表可得的可靠边界准入并保留候选。不允许过滤被禁 A 后将原 A+B 组合以 B-only markHealthy                                                                  |
| [NativeBoot cancelRelease/beginReleaseScoped/getPolicyCancellation/ack](../../packages/foundation-boot/src/index.ts)                                                                                                                         | 当前源码已有 durable policy-cancel journal 原语，A/I native 声明已存在；本包未构建/设备验证这些 Root 变更                                                                                                         | 宿主连接 native authority 和 shared combo journal，先 native durable cancellation，后 reconcile/ack；跨两账本崩溃窗口 fail closed/recover。与本 gate lifecycle 分工明确，policy cancellation 不计 artifact/host failure                                                                           |
| [DebugHost validateLink/reloadInto/open/execute](../../apps/mobile/src/foundation/DebugHost.tsx)                                                                                                                                             | 扫码/粘贴/URL 的签名兼容与 origin/TTL 检查、secure pending link、fresh reload、独立 namespace；实际执行固定 demo_a                                                                                                | session.moduleId 在写 pending-link/reload 之前检查 policy，冷启动读取 pending-link 也检查；execute 安装/导入/setRemoteView/健康边界用 permit。现同链接 active fast path 也须拒新 entry，不覆盖 session 自身过期/撤销规则                                                                          |
| [DebugSessionController open/run](../../packages/foundation-debug/src/debug-controller.ts)                                                                                                                                                   | active 同链接快速返回；同 session identity 可复用；一旦 executed，换模块需 reload；expiry/close 清 namespace                                                                                                      | 暴露宿主 policy admission/owner signal；高 revision restore 不能复活被取消 generation。active 显示可标 next-restart，而用户再 open/navigate 应重新准入                                                                                                                                            |
| [ModuleLab lazy DemoB](../../apps/mobile/src/foundation/ModuleLab.tsx)                                                                                                                                                                       | `lazy(() => import('demo_b/App'))` 被正常 children fallback/Suspense 实际消费                                                                                                                                     | 默认 JSX 导入绕过 loadRemote gate；必须同样采用 guarded preload + reserved lease/render/actual mounted ack；不能只保护 ReleaseHost，然后 fallback 直接挂被禁 B                                                                                                                                    |
| [RepackLocalRuntime installHooks/bind/resolve](../../packages/foundation-module-runtime/src/repack-local.ts)                                                                                                                                 | 经验证本地 manifest/inventory 与 source mapping，已执行模块不能换映射；未知 manifest fetch 可 fallback 到受宿主管理的 fetchRemote                                                                                 | 对明确 remote entry/chunk 所属 module 的新入口准入；保证 policy 与既有完整性/origin/session 限制交集，不能靠关网络或给未命中 source 映射重新放行。全局 resolver 不等同可卸载隔离                                                                                                                  |
| [Application Navigator](../../apps/mobile/src/navigation/Application.tsx)                                                                                                                                                                    | 目前注册 Startup→ModuleLab；没有完整实际模块 route registry/nav adapter                                                                                                                                           | 编译 route→module 映射；覆盖普通 navigate/深链/返回重新显露/恢复 nav state/模块间返回目标，native→RN 和 RN→native 入口同一 scope。内置 Recovery 直接 native/local 路由，永不 remote import                                                                                                        |
| [MixedRouter gate/evaluate/resumePending](../../packages/foundation-routing/src/index.ts)                                                                                                                                                    | portable router 已检查 snapshot.modules.enabled/compatible/installed、session/env generation，并在 adapter.open 前复核；不是 Application 的真实 adapter                                                           | 从可信 gate 更新 RoutingSnapshot；gate.subscribe→resumePending，queued route 失效不偷偷在恢复后复用旧 permit；adapter.open/render 保留同一 reservation。onReply/back/已有 route 的策略失效如何处理须明确                                                                                          |
| [InstallationDiagnostics](../../apps/mobile/src/foundation/InstallationDiagnostics.tsx)                                                                                                                                                      | 安装/事务/签名测试后实际 localRuntime.bind → loadRemote(demo_a/App) → setRemoteView；底部 render remoteView.Component，onReady 调用 markHealthy，是真实 demo_a 挂载入口                                           | 此真实入口与其他入口同等 gate：before bind/loadRemote 及每步 await 后复核，setRemoteView 使用 reserved lease，实际 render/mount/onReady/markHealthy 检查同一 lease/scope/generation；策略撤销清 state、取消工作并 dispose。internal capability 或“诊断”label 不能绕过策略，不能删除该能力代替接线 |

## Root 可实施的整合顺序

1. **Authority/owner**：在宿主启动上下文拿唯一 host.configuration.client、immutable compiled declaration/full target scope 和受信 generation。policy 初始缓存检查完成前 business 不执行。SessionManager 旧 scope 在凭证清理前 dispose，env 切换也 dispose；新客户端+新 gate 只绑定新 app/env/runtime/audience。synthetic 内部 fixture 与 production credential provider 边界继续保留。
2. **Preload/reservation**：Release/Debug/InstallationDiagnostics/static DemoB/真实路由均显式 `begin`。下载可以继续作为被隔离安装任务，但每个执行/入口步骤 `run/checkpoint`，仅 gate 结果返回后 `reserveMount`。真正宿主页面 guard 使用 `canRender`，实际挂载/健康确认边界调用 `confirmMounted`。所有异步 callback 都验证 gate、lease、scope、generation，旧结果只释放不回填状态。
3. **React 边界**：宿主用稳定 `useSyncExternalStore(gate.subscribe, gate.snapshot)` 驱动已解析组件的受控 render，再按真实 mounted/health ack 确认；一处受信组件封装 cleanup。不要把 `isModuleEnabled()` 放在外层初始 effect 后永久缓存，也不要以仅修改 label 通过验收。不可变与稳定 snapshot、提交前复核及 external store 相关要求见 [React 官方文档](https://react.dev/reference/react/useSyncExternalStore)（2026-10-14 核验）；这只是宿主建议，RN concurrent commit 必须实际测试。
4. **组合账本**：A+B 必需组合任何模块 disabled 就整组停止新 launch。B 要独立可进入，应使用自身可验证路由/制品或另一个已签名完整 B-only combo，不能过滤原 combo。已写 ticket/native pending 时策略取消先走 Root 新 durable native cancel journal，再 shared reconcile/ACK，绝不 markHealthy/markFailed 伪终态。若脚本可能运行，保持 realm 已消耗并要求 reload。
5. **运行中与 Recovery**：将 lease restartRequired 展示为明确“重启后停用”。若产品选立即退出页面，Root 做 React unmount、owner.dispose、network cancel、event unsubscribe、图片/文件句柄释放；结果只表述页面与可取消资源停止，顶层 JS 要新 realm。compiled protected local Recovery 始终位于业务 gate 之外，初始化/存储/OS 锁错误也能进入显式 recoverTrusted，不清 floor/enrollment。
6. **路由语义**：MixedRouter 将已打开 route 的 `enabled=false` 当 module-unavailable 并关闭分支；若采用该行为，必须用真实 adapter.close+dispose 实现，而不能只把 running lease 的 canRender=true 当路由仍能新进入。现有 screen 显露算 continuation 还是 new-entry 应由宿主统一定义；返回已卸载的 route 或重新 import 必须新 permit。每种入口都要有挂载证据。

## 主机验证与剩余验收门禁

Node 24.19.0 独立回归 **16/16 passed**；package source/test strict TS 和 Prettier check 通过。16 项包含 full scope/declaration binding、整组 A+B 拒绝/B 独立准入、加载迟到、setState→mounted 竞态、running restart latch、无 notify TTL、延迟 timer 的同步复核、storage-error/default/last-signed-kill、owner/logout 代次、foreign handle、entry timeout/外部 abort、lease cap、物理 IO 槽、不可变 stable observer snapshot、回退/非法源、secret error 脱敏与真实 P256 client adapter。source 驱动大部分为可控 host fake；P256 例子的持久 provider 为内存/HMAC adapter，未冒充 NativeIntegrity 或设备 secure store。

重跑命令：

```sh
apps/mobile/node_modules/.bin/tsc -p packages/foundation-module-policy/tsconfig.json
apps/mobile/node_modules/.bin/tsc -p packages/foundation-module-policy/tsconfig.tests.json
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test packages/foundation-module-policy/gate.test.ts
apps/mobile/node_modules/.bin/prettier --check packages/foundation-module-policy docs/tasks/module-policy.md
```

本批没有改统一 suite 名单、没有执行全量 app/native build、没有安装/操作设备、没有启动配置服务或打开源 fixture。后续 Root 门禁不能用这16项代替：

| 门禁                                            | 必须保存的真实结果                                                                                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 新入口冷启动 A disabled/B allowed               | 正式 Release/Debug/InstallationDiagnostics/ModuleLab/路由每条实际入口：A loader/evaluation/组件 mount counter=0；B 独立入口真正 onReady+截图；Recovery 正常。不只报告 enabled label                     |
| 加载各 async 边界 policy kill/TTL/storage-error | 在 bind/load/setViews 待 commit 等处受控延迟；0个迟到组件挂载；network/event/file/page scope 清理；没有假健康 ACK。调用 loader 后已执行 JS 单独记录 reload-required                                     |
| 已运行模块 kill                                 | 当前 UI 明确 next-restart；后续新入口拒绝；安全 reload/冷启实际禁用。若选立即退出，则 actual unmount/resource disposal 证据，不宣称 JS unexecute                                                        |
| 组合 cancellation journal                       | 两端实际 native cancel→shared cancel→native ack 间强杀/写失败/重启；legal candidate/current/previous 留存、不累计假 artifact failure；无“过滤后 healthy”或被清安全 floor                                |
| Scope/session/environment 隔离                  | A→B/注销/环境切换期间 pending load/route reply/图片/请求不会回填旧 scope；新 owner 可用，旧 generation 无法 mount；protected Recovery 不受 business disabled 影响                                       |
| 无服务/缓存过期/坏指针                          | 冷启验证 last-good/watermark；业务关、Recovery可达；显式恢复不 downshift。沿用已验 B10恢复工具，不能普通 startup 自动 repair 冒充 explicit recovery                                                     |
| 发行与原生/Harmony                              | 内部 fixture 源 enabled:false、公开发行无短期诊断 reader/token；原生→RN/深链/真实屏幕恢复全覆盖。A/I build+device 分开登记；Harmony gate provider/real mount/new realm 另验，纯 TS 不代表 H native 通过 |

结论：独立 policy gate 可以交由 Root 接线；正式模块禁用的 mount/resource/native ledger 门禁仍未在本包交付中完成。

## 后续实际宿主接线：Installation 与共享 Frame

本节记录上述只读审计后新增的源码交付；前表是接线前审查截点，Root 并行更新其他宿主入口，本节不替 Root 判定其整体验收。此轮授权修改 [InstallationDiagnostics](../../apps/mobile/src/foundation/InstallationDiagnostics.tsx)、新 [PolicyRemoteFrame](../../apps/mobile/src/foundation/PolicyRemoteFrame.tsx) 及独立 renderer 测试，策略包核心、fixture、native、Release/Debug/ModuleLab/BootHost 均未由本 agent 修改。

Installation 已消费 `useHostServices().configuration?.policy`。internalHost 检查先于原生安全存储探针；安全存储写/读/删探针可单独执行，缺 policy 后关闭模块路径，不创建 bind/import/mount。模块路径使用 `begin(['demo_a'], {kind:'static', generation:gate.generation, signal})`，同一 permit 的 `run/checkpoint` 守卫异步摘要、缓存 launch、签名验证、下载、installed handle、bind 和 loadRemote。缓存/签名及下载安装能力继续保留，错误 UI 只输出稳定码，不输出原始 provider/credential error。

加载后 `reserveMount` 才交给 Frame。reserveMount 会同步 publish 并消费 permit，Installation 在该过渡期显式跳过旧 permit 检查，随即检查新 lease，避免自身订阅将有效 reservation 误取消。Frame 用外部 store 订阅重渲染，每次先 `canRender`（触发同步 reconcile），再读最新 `leaseSnapshot`，仅 reserved/running 实际渲染 child；running restart-required 实际卸载该页面并报告需 fresh realm，而不宣称已执行 JS 被卸载。Frame 不自动 confirm：组合责任方仍须全模块真实 ready，Installation 单模块仅在真实且正确 identity 的 onReady 中 confirm 一次，异步健康读写前后复核当前 lease/owner。

Frame 的 onReady callback 使用稳定 useCallback 和 layout 更新的父回调引用，避免 DemoA/B 的 ready effect 因普通策略/父组件重渲染被重复触发；事件发生时重新验 lease，Frame 正常 unmount 后旧事件忽略。每个 gate/lease 的 onInvalidated 至多一次，父负责实际取消资源和释放 lease；不能通过该回调重复 confirm 或伪造健康。

策略/TTL/storage-error/owner 失效时 Installation 清 remoteView，abort scope、dispose downloader、取消 permit并 release lease。ModuleInstaller.cancelLaunch 是 SDK 独占 OS 锁的严格票据操作，此页面不自行拼写 pointer：未开始健康写入的 exact pending launch 与物理迟到 beginLaunch 结果均调用该 API，保留 candidate/current/previous/failures。此诊断 namespace 独立于正式 combo NativeBoot journal。已发出的 markHealthy 物理写不能由页面逆转：失效后不假 cancel、不显示 healthy，维持关闭 UI/fresh realm/unconfirmed 语义。

新增独立 [callers.renderer.cjs](../../packages/foundation-module-policy/callers.renderer.cjs) **13/13 passed**，实际 React renderer 挂卸载 child，但 native/installer/remote producer 使用 host mocks，不是设备证据。覆盖 reserved kill 的零挂载、组合 Frame 不 auto-confirm、实际 child unmount/late ready、running restart-required、owner/storage-error、无 policy/无 internalHost、真实 onReady 一次健康、迟到 import 和 beginLaunch 票据清理、provider secret 脱敏、两次 gate 调用间 clock 跨 TTL、回调身份稳定，以及健康读/写期间失效。核心 Node **16/16** 保持通过；package source/test strict TS、全 app TS、两文件 strict ESLint 与 Prettier 均通过。Lint 仅有针对 Testing Library 将 SDK `canRender` 布尔返回值误认为 render result 的精准单行说明，没有禁用 unsafe/type/race 规则。

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node apps/mobile/node_modules/jest/bin/jest.js --config packages/foundation-module-policy/jest.config.cjs --runInBand --silent
cd apps/mobile
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node node_modules/eslint/bin/eslint.js src/foundation/InstallationDiagnostics.tsx src/foundation/PolicyRemoteFrame.tsx
node_modules/.bin/tsc --noEmit
node_modules/.bin/prettier --check src/foundation/InstallationDiagnostics.tsx src/foundation/PolicyRemoteFrame.tsx
```

以上源码供 Root 统一双端构建与运行验收。仍需真实 A/I/H 组件 mount/健康计数、loader 执行证据、scope 资源清理、新 realm 重启和受信 Recovery 可达结果；renderer 的 13 项不能代替这些门禁或完整 C29 结项。

## 再后续实际接线：DebugHost

Root 追加授权本 agent 独占 [DebugHost](../../apps/mobile/src/foundation/DebugHost.tsx)，其他 ReleaseHost/StaticB/BootHost/native 等接线仍归 Root。前表与 Installation 小节中的“Debug 未修改”描述属于此前截点，本节是后续交付。Frame 新增 gate/lease callback binding 检查，避免更换 lease 后旧 ready 回调误用新父回调；callback 仍稳定且 Frame 不自动 confirm。

DebugHost 已使用相同 `HostServices.configuration.policy`。内部宿主能力只是必要条件，不能替代 policy；缺 policy、A disabled、scope/generation 失效时 initialURL/scan/paste 均不 install/bind/import/mount。每个新入口先创建固定 compiled demo_a 的 debug permit，关联本次 AbortController，依次 gate.run/checkpoint 校验 parse/受信 session origin/读取 metadata/原 native appId+platform+runtime+SDK+TTL/固定 moduleId。Controller install/execute/fetch、installed handle/bind/loadRemote、setRemoteView reservation、真正 identity onReady 与 markHealthy 均复用这一 entry owner。并发 open 有明确 busy 拒绝，既有扫码/粘贴/链接/退出能力保留；正常运行过 remote 的 realm 进入新调试会话仍先安全 reload。

`pending-link/last-link-digest` 的 secure key 绑定完整 gate.scopeKey，跨 app/environment/runtime/audience 不共享待启动链接；旧未绑定 key 不作为可信入口恢复。保存链接在 `dbg-<60SHA>` 的 OS 锁内进行，锁等待10s，gate 逻辑总 deadline15s。late acquire 只释放不写；物理 secure write 若已经发出，保留锁到完成和取消清理之后才释放，避免旧 completion 删除/覆盖下一 writer。下一 realm 仍重新验证签名/兼容/TTL/policy，不能用 pending marker 放行模块。

同样使用 reserving 过渡守卫，避免 consume permit 后同步 publish 误取消。Frame reserved/running 才渲染，onReady 先重新读当前 lease 后 confirm 一次，healthWriteIssued 前可调用 SDK.cancelLaunch；物理 beginLaunch 在逻辑取消后返回也必须使用 exact 票据调用 SDK cleanup。迟到 install 私有 namespace 实际清理；不自行写 pointer。已开始 markHealthy 的物理写等待结果，policy stop 之后不显示健康、也不把已提交健康当可回滚 pending。

运行中 kill/TTL/storage-error 实际清 remoteView，停止 entry、释放 lease、dispose downloader/transport，再 `DebugSessionController.close()` 清私有 namespace、结束其 scope并请求 fresh reload。DebugHost 的 NativeDebug owner 保持存活到 reload 操作完成，不先 dispose owner 再调用 owner.run reload。组件正常 unmount 先标 leaving，再释放 owner，使旧 callback 不回填且不在已销毁 owner 上请求 reload。逻辑取消不能消除已执行顶层 JS，UI 与报告明确 fresh-realm-required。

普通网络/metadata请求错误也会撤销该 attempt 的 permit，但不是新的远程 kill。订阅仅在当前 policy closed/disabled/scope mismatch/regression 时 latch policyClosing；普通失败只拒绝当前尝试，保留扫码/粘贴重试。所有 UI 错误稳定码脱敏，受信 origin/原 DebugSessionController 会话隔离、TTL 与退出规则继续生效。

独立 Jest renderer 已合计 **21/21 passed**（前13项加 Debug caller、替换 lease 的旧 ready、late secure OS 锁等），新增路径使用实际 DebugSessionController 与 React renderer；NativeDebug/Network/Files/Security/Installer/Federation producer 为 host mocks，未称设备通过。覆盖 initial/scan 无 policy/kill、真实 onReady 才健康、running kill 实际 child unmount+controller close、reload owner alive、late install/late begin cleanup、锁取消/pending write清理、provider secret 脱敏以及请求失败后的真实 retained retry→reload 调用。核心 Node16/16和严格 package TS保持通过。文件已按 Root 的 Node suite discovery 要求改为 [callers.renderer.cjs](../../packages/foundation-module-policy/callers.renderer.cjs)，Jest testMatch 同步，避免把 Jest globals 文件误收为 Node test；独立 Jest命令不变。

DebugHost/Installation/Frame 三文件严格 ESLint、全 app TS 和 Prettier 最终冻结复跑通过，未 blanket-disable unsafe/type/race规则；Root 的并行类型错误已由 Root 自身修正，本 agent 未改非owner文件。最终 Native build/双端真实入口运行结果仍由 Root 统一验收归档，不用 renderer 或 TS 代替设备门禁。

## Root B11正式宿主整合与双端实际验收

此前段落为agent交付截点。Root现已建立BootHost单一HostConfiguration、接ConfigDiagnostics/ReleaseHost/StaticModuleHost；正式A+B必须全部准入与真实ready，实际Frame使用最新lease状态卸载运行中组合。Root独立React调用方29/29（含8项Release），producer mock边界仍保留。

新完整A/I包实测签名组合generation3与服务端healthy ACK；revision3禁A实际卸载A+B，原生与shared账本全字段不变。禁用时新进程入口blocked，revision4恢复同realm不复活，下一新进程重新完整加载；每端健康回执1→2，没有额外失败或重置历史。显式恢复UI仍可达，新单一服务缺文件在线恢复双端通过。证据见[B11实际验证](../../artifacts/p1-batch11-policy-device-validation.json)与[逐批看板](../development-progress.md#第十一批宿主整合与运行验收)。

本次设备证据覆盖正式Release入口与已健康组合的unmount/再进入；Debug/Installation/静态B新接线有真实组件测试，完整新设备运行矩阵仍待。可恢复取消journal已接正式入口，但native-first/shared-marker/native-ACK三个真实杀进程切点未因此通过。generation0为匿名内部宿主，生产账户/环境owner换代、真实业务资源与受控fresh reload仍待。
