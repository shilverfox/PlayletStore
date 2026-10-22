# C05 宿主接线实施计划

状态：2026-10-15，仅只读调研和下一批实施计划。B15a 正在构建，**所有 runtime/src、A/I native、Host、fixture 均保持冻结**；本文没有实现适配器、没有注入临时 NativeBinding，也不代表 C05 已在设备可用。

前置合同：[native-deep-link-inbox.md](native-deep-link-inbox.md)；完整 wire：[deep-link-inbox-types.ts](../../packages/foundation-routing/src/deep-link-inbox-types.ts)。当前共享层 35/35 新增测试及原 routing 18/18 已通过；peer 独立复核 TTL GC、requireLive-after-grant、wake singleflight 修复后未发现新增可复现阻断。native fake 只证明 shared 语义。

## 推荐最小改造

推荐新增 **delivery-only barrier adapter + Debug runtime 的 delivery controller factory**。保留现有真实 `DebugSessionController.open()` 流水，不另复制一套下载/验签/安装逻辑，不必先给 foundation-debug 增加分步 public API。每个新 delivery attempt 创建一个 fresh controller，通过现有两个身份 hook 暂停流水：

1. `beforeInstall` 已拿到经过实际校验的 DebugSession 和准确 namespace，尚未 fetch artifact manifest。它通知 adapter 的 prepare 完成，然后等待安装屏障。
2. coordinator 完成真实 `registerIdentityDeliverySession` 后调用 install，adapter 才放行安装屏障；原 controller 继续 manifest fetch、路由校验、实际安装。
3. 原 controller 到达 `beforeExecute` 后通知 install 完成，再等待执行屏障；此时没有调用 local.bind/loadRemote。
4. coordinator 获得真实 `markIdentityDeliveryExecuting` 的唯一 firstExecution grant 后调用 execute，adapter 才放行执行屏障，等待原 `openFlight` 完成。
5. 原 Host execute 仍走实际 `onFoundationReady`、policy mount 确认及 `installer.markHealthy`；openFlight 成功后，adapter 的 execute 返回 module-ready，coordinator 再做 C05 ACK。

屏障是对现有真实工作的暂停，不是假的注册/执行 receipt。任何 provider 缺失、重复 grant、超时、过期、身份失效或 abort 都不能放行。实现时 adapter 不可暴露“任意 resolve 执行屏障”的 public 操作给业务模块。

## 实际调用图与当前不匹配

| 当前位置/方法                                   | 实际行为                                                                                                                                       | 接线必须改变的部分                                                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `DebugHost.tsx` 的 `open(value, expected?)`     | 建 policy Entry → runtime.prepareIdentity → validateLink fetch Session → 按 realm 状态 reloadInto 或 controller.open                           | delivery 路径由 coordinator 驱动，不能先跑此 open 再消耗 token；去掉该路径重复 Session fetch                   |
| `DebugHost.tsx` 的 `createController()`         | options.fetchJson/install/execute 等闭包读取可变全局 `executing`                                                                               | delivery factory/adapter 全部捕获 exact Entry，不能让迟到 A 回调读到 B Entry                                   |
| `DebugSessionController.open()`                 | 同 flight/link 返回旧 Promise；相同 activeLink 返回 active                                                                                     | 新 token 必须 fresh controller；不得调用旧 active controller 验证新投递                                        |
| `debug-controller.ts` 的 `run()`                | beforeResolve → parse/fetch/validate Session → 同 sessionId active 快路径 → beforeInstall → manifest fetch → install → beforeExecute → execute | 复用真实流水；delivery instance 永不复用，因此两个旧 active 快路径都不会为新 token 返回假成功                  |
| `host-session-debug.ts` 的 `createController()` | 强制注入 v2 beforeInstall 注册和 beforeExecute mark，controller 纳入同一 cleanup map                                                           | 不能直接拿它创建 delivery controller，否则 v2 mark 会早于新组合 mark；需新增受控 factory，仍纳入原 cleanup map |
| `DebugHost.tsx` 的 execute callback             | beginLaunch → installedHandle → local.bind → loadRemote → policy reserve/mount → 等 onReady/markHealthy                                        | 保留实际工作，只把进入 callback 的许可交给新 execution 屏障                                                    |
| `DebugHost.tsx` 的 `reloadInto()`               | v2 registerHandoff → native reload，部分已知失败会清 v2 handoff                                                                                | delivery 路径不能复用：coordinator 已登记新 handoff，未知时必须保留；requestReload 仅请求真实 native reload    |

重要源顺序：现 `run()` 的 beforeInstall 在 artifact manifest fetch **之前**，beforeExecute 在 `options.execute` **之前**；Host 的 beginLaunch/local.bind/loadRemote 均位于 options.execute 中。这两个现有 hook 足以实现分阶段暂停。controller 状态字段变为 executing 不是原生执行授权；`this.executed` 也是 JS bookkeeping，不能替代每 delivery 的 native boundary。

## 适配器内部合同

建议新增 `apps/mobile/src/foundation/host-debug-delivery-adapter.ts`，由 Root 在下一批批准后派工。它接受真实 C05 client、当前 HostSession resources/debugRuntime、实际 native debug owner、host policy 与现有真实安装/执行 callbacks；不读取 getInitialURL，不创建 secure store，不构造 token，不伪造 NativeModules。

每个 private AttemptHandle 至少包含：

- 不可变 `deliveryToken / logicalAttemptId / active claimId / source / identity / bootId / realmId / owner`；logicalAttemptId 固定等于 token。
- exact Entry、fresh controller、该 controller 唯一 openFlight。
- `verifiedSession`、`namespace`、实际安装结果的私有引用；原始 link 仅在该私有生命周期内。
- 四个一次性 deferred：verified、installPermit、installed、executePermit；以及 phase、abort controller、detach 集合。

deferred 必须只有一个 settle，监听 controller scope、resources.signal、Entry.abort 与 adapter lifetime；abort/expiry/close 都拒绝未完成等待，不能留下永远 pending 的 openFlight。没有物理 native 锁可以跨这些等待持有。openFlight 创建后立即安装 rejection handler；预期的 handoff 中止不产生未处理拒绝，更不能把包含 URL 的底层错误输出到日志。

| coordinator callback                  | adapter 的具体工作                                                                                                                                                            | 完成条件                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| prepare(delivery, controls)           | controls.checkpoint；建 exact Entry/permit；fresh controller.open(delivery.link)；等 beforeInstall 提供 verified Session/namespace；计算实际 SHA-256；选择 execute 或 handoff | 返回 frozen `{mode,handoff,value:AttemptHandle}`；还没有放行 manifest/download/install                |
| install(prepared, delivery, controls) | 验证 handle/current attempt；coordinator 的注册已成功；放行一次 installPermit；等 beforeExecute 达到 installed barrier                                                        | actual manifest 校验、stage/repair 注册、installer.install 已完成；没有放行 executePermit             |
| execute(prepared, delivery, controls) | 验证 exact handle/Entry、当前 fence 与 expiry；coordinator 的唯一 execution grant 已成功；放行一次 executePermit；等待 openFlight                                             | actual onReady + policy confirmMounted + installer.markHealthy 完成；再返回 `{status:'module-ready'}` |
| requestReload(receipt, controls)      | 检查确切 native handoff receipt/attempt；终止本 attempt 尚未越界的暂停流水；请求实际 `debug.reload()`，保留 durable handoff                                                   | 只返回实际 reload-requested；不返回 module-ready，不 ACK healthy，不自动 clear                        |

prepare 只使用 controller 内实际 `validateDebugSession` 的结果。现 Host `validateLink()` 与 controller 内 fetch/validate 是重复工作；delivery 分支应复用 verified hook 结果，不先多抓一次 URL，也不把用户 raw payload 当 verified Session。

`prepared.handoff.expiresAt = min(verifiedSession.expiresAt, delivery.claim.expiresAt)`；源 Session 的真实 expiry 仍保存在 handle 内。cold resume 校验应与同一最小值和 exact module/session/namespace/link digest 匹配，不能直接套现 v2 `session.expiresAt === expected.expiresAt`：inbox TTL 可能早于 DebugSession expiry。digest 使用实际 NativeSecurity provider；不可用时 blocked。

若 prepare 已确定 normalRuntime 或旧 remote 占用当前 realm，应返回 handoff mode，不在旧 controller 上调用 open 测试 active。若实际新组合 native mark 返回受信 `E_RESTART_REQUIRED`，共享 coordinator 已支持该 attempt 的执行前 handoff；此时本 attempt boundary 尚未写，停止暂停流水后请求新 realm。already-boundary/timeout/bridge unknown 都不得走这条路。

## Debug runtime 新 factory 与原 v2 的边界

建议在 `host-session-debug.ts` 新增 `createDeliveryController(...)`，不能给现 `createController()` 增加“允许任意覆盖身份 hooks”的宽开关。新 factory 必须：

1. 使用同一真实 provider、同一 identity key 与 `controllers` cleanup map；不另造 NativeDebug instance 或空 provider。
2. beforeResolve 仍调用真实 `prepareIdentity(stableIdentity, captureFreshFence(), signal)`，再进入原 Session fetch。只有 C05 首次 consume 后才由 coordinator 调用 prepare，因此没有抢跑网络。
3. beforeInstall 交给受控 adapter 的 verified/安装屏障；new coordinator 已负责真实组合 register。**不再调用 legacy registerIdentitySession**，也不发送两次互相冲突的 owner 注册。
4. beforeExecute 交给 installed/执行屏障；**不调用 legacy markIdentityExecuting**。真实执行 authority 来自 coordinator 的单笔 native `markIdentityDeliveryExecuting`。
5. 仍跟踪同一个 actual controller，closeIdentity/retirement 能实际取消其等待与工作；不能只登记一份 phantom controller 或 synthetic close success。

cleanup map 可把元素类型从具体 class 收敛为最小真实 lifecycle interface（只需 close），但必须继续保存实际实例并保留 MAX_CONTROLLERS 预算。delivery controller 已 closed 且 native cleanup 已确认后的回收不能导致新一轮本地容量泄漏；不得删除尚在执行/等待 native fact 的实例。

原 `beforeCreateStage`、`beforeCreateRepair` 与 NativeModuleStorage/ModuleInstaller 的真实 hooks必须保留。C05 registeredScope 不替代精确 stage/journal/quarantine/native producer 登记，也不授权 generic Files 绕过受控路径。网络、签名、redirect、manifest 路由与 runtime compatibility 校验继续使用现有实际实现，不因分阶段暂停而跳过。

## onReady、失效与实际执行

应把现 Host execute callback 抽成接受 exact Entry 的私有函数，保留以下真实顺序：

1. entry/admission/policy/fresh fence checkpoint。
2. installer.beginLaunch；迟到或 abort 时依现合同精确 cancelLaunch。
3. installedHandle → local.bind → loadRemote；模块 identity 必须匹配。
4. policy reserveMount、挂载 PolicyRemoteFrame。
5. `onFoundationReady(identity)` 只允许 exact entry/module，entry.healthStarted 防重；confirmMounted。
6. installer.markHealthy 完成、再 checkpoint；resolve execute Promise。
7. adapter openFlight 成功后 coordinator 才发送该 activeClaim 的 C05 module-ready ACK。

policy失效、Session代次变化、资源abort、remote invalidation 或 Entry timeout 仍走现有 stopEntry、gate.cancel/release、native task取消/受控文件清理。C05 unmount 只中止 observer/controller/transport，不擅自 cancel 持久 handoff或跨身份 ACK。

native boundary可能已经批准但 JS controller.executed 尚未来得及置 true。这个 cut 下 close 不得据 JS false 宣称本 attempt 未执行，也不得新建同token handoff；由原生 boundary 保留 unknown。安装完成、屏障 reached、React setRemoteView、reload接受都不能代替 onReady。

## 入口与 unsupported 行为

| 入口/配置                                        | 下一批推荐行为                                                                                     | 明确禁止                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| internal-tools、真实Session ready、C05全能力可用 | 建一次client/coordinator；native wake只触发drain；cold先consumeDeliveryHandoff，再claim native队列 | raw Linking.url直接open、JS URL缓存覆盖native队列                      |
| managed cold初始URL                              | 原生 ingress/token负责authority；JS自动路径不以getInitialURL授权；可显示非敏感状态                 | 初始URL当token、URL hash去重、RN reload重放                            |
| managed warm OS URL                              | 新native回调创建新token；JS事件仅wake；相同URI新投递仍freshcontroller                              | 复用旧active/flight并把旧Ready算到新token                              |
| managed native delivery handoff                  | 新消费API返回迁移claim，同attempt、同scope；用fresh controller恢复                                 | 再次initial consume、使用旧claim ACK、清空boundary                     |
| C05 provider缺失/能力不全                        | 自动delivery明确unsupported，不读opaque store、不调用v2自动fallback                                | 注入dummy binding、capabilities硬编码true、静默回退旧自动open          |
| 用户明确scan/paste/confirm                       | 保留为独立的显式手动命令，沿真实现有v2身份/策略guard；不伪称OS delivery                            | 编造OS token或用sameURI/hash作为receipt；与未决C05 handoff/unknown并行 |
| diagnostic-services                              | 继续原受控legacy工具分支与明确profile边界；不拿它证明C05 Session能力                               | 升格为managed C05、清旧opaque历史后冒充fresh                           |
| diagnostic-producer / business                   | 不启动本批internal-tools C05自动调试consumer                                                       | 仅凭internal native布尔值跨profile打开debug入口                        |

**手动兼容建议须由Root在接线前确认**：本批wire没有“JS enqueue manual delivery”API。现有paste/scan不能靠SDK自己mint token并送入C05；推荐保留独立人工操作能力并清楚显示自动delivery unsupported。C05 waiting/unknown或已有delivery-bound scope时禁止走legacy手动旁路。若产品要求所有手动入口也统一per-attempt原生授权，须另审带manual provenance的原生协议；不扩大当前已冻结wire。

新consumer不得把旧v2 handoff当作无token的C05恢复：`consumeIdentityHandoff`对delivery-bound sidecar须原生拒绝；旧无sidecar的v2 escrow只走明确的历史迁移/人工恢复流程，不做“new empty→legacy auto consume”兜底。旧记录保留，不删旧私钥、不清账本、不把consume当peek。具体历史安装可用性门禁由Root/native owner在下一批确定，不能凭新JS代码宣称已迁移。

## 单realm所有权与未知handoff的跨remount门禁

当前共享 coordinator 对未知 handoff 使用 waiting-reload 内存锁；它保证同一实例的新wake不能打开下一token。Host接线还必须处理React remount：

- coordinator/client属于一个真实Session realm的调试服务生命周期，不能因为组件重渲染、同身份refresh或返回页面就新建一个可绕过锁的consumer。
- 同realm unmount后已closed/unknown的状态要由宿主保留为待恢复门禁。新consumer只能在真实新boot/realm或明确native恢复/精确clear已确认后重建，不能用Date.now或React key变化认作新realm。
- native provider也必须校验：同源realm尚有registered/未知handoff时，consumeDeliveryHandoff不能以empty诱导JS继续claim；claimNext也不能放行别的token。使用受信E_RESTART_REQUIRED/对应失败关闭结果要求真实新realm，或原生精确恢复确认后再解锁。该guard属于尚未落地的provider实现，不是共享测试已证明的能力。
- 多个DebugHost实例、constructor同步subscribeWake、onState同步wake仍只能共享一个实际consumer。已冻结shared实现的owner+microtask singleflight不能替代跨实例/原生OS锁。

## 必要变更清单与派工

| 文件/范围                                   | 必要变更                                                                                                                     | 当前状态                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 新 `host-debug-delivery-adapter.ts`         | 私有AttemptHandle、四屏障、exact Entry闭包、coordinator Host callbacks、scope/expiry检查                                     | 下一批新建，本文未实现                                |
| `host-session-debug.ts`                     | 独立delivery factory、保留真实beforeResolve、同controllerMap cleanup、消除delivery分支legacy注册/mark                        | 待Root分配，当前冻结                                  |
| `DebugHost.tsx`                             | 原生wake/C05 client初始化、逐attempt Entry/controller、actual onReady复用、手动/legacy隔离、unknown realm门禁、退出精确clear | 待Root所有者实施，当前冻结                            |
| `HostSession.debugRuntime` 的生命周期承载点 | 同realm consumer/unknown门禁去重，refresh不重建；cleanup实际取消adapter工作                                                  | 按Root最终工厂API协调，不额外attach Session           |
| A/I inbox provider                          | B15a journal、OS delivery、exact scope/claim/boundary、restore-only handoff、同realm pending gate                            | 尚未实现，不用临时JS provider替代                     |
| `foundation-debug/src/debug-controller.ts`  | 推荐方案无需先改；仍通过真实公开hooks停顿整条流水                                                                            | 保持冻结；若hook测试发现不可接再独立review分步SDK方案 |
| `foundation-routing` shared inbox           | 复用已冻结完整types/client/coordinator                                                                                       | 本计划不修改                                          |

## 验收用例与证据

新增独立adapter测试应使用**实际DebugSessionController**与真实ModuleScope，再注入明确的网络/安装测试替身；不能mock掉controller.open就宣称屏障成立。现 `apps/mobile/scripts/debug-host.renderer.cjs` 已加载实际controller/provider，但React、网络、installer与Re.Pack为测试替身，需继续诚实标注。

| 用例                                             | 必须观察的顺序/拒绝结果                                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| delivery A完整路径                               | initial grant先于Session HTTP；prepare到beforeInstall停止；注册先于manifest HTTP/任何stage；执行grant先于beginLaunch/bind/load；actual Ready/markHealthy先于C05 ACK |
| prepare挂起                                      | 未释放installPermit时，manifest fetch/download/install为0；close/expiry可以真正结束openFlight                                                                       |
| install完成挂起                                  | beforeExecute reached后beginLaunch/bind/load为0；重复/unknown grant不释放executePermit                                                                              |
| 同URI新token B                                   | fresh controller对象；A的flight/active/sessionId快路径不能复用；旧realm占用走B handoff且B boundary仍空                                                              |
| 新realm resume                                   | 同logicalAttemptId、新claim/owner、firstrestore精确scope；只有resume，不第二initial consume                                                                         |
| 安装途中/Ready途中失效                           | gate/resources/Entry abort中止；迟到install/Ready不能ACK；真实native fact与registered files仍可清理                                                                 |
| 真实mark先持久但回复丢失                         | 无local.bind/load；unknown不清boundary、不handoff、不手动fallback                                                                                                   |
| handoff register未知、reload未知、React remount  | 持久journal保留；同realm不prepare新token；明确恢复/新realm前不解锁                                                                                                  |
| 正常revision refresh                             | 不新建owner/controller/coordinator；旧请求echo合法，下一请求capture最新revision                                                                                     |
| mismatch/tampered Session/envelope/origin/expiry | beforeInstall前后的原校验仍有效，错误稳定无private link；无执行grant/Ready ACK                                                                                      |
| provider缺失与legacy profile                     | auto路径unsupported且无fallback写入；显式手动行为不冒充C05；business/producer不建consumer                                                                           |
| 调用controller.close/unmount                     | 两屏障拒绝、无未处理Promise；实际controller受同Debug cleanup管理；不自动clearhandoff                                                                                |

建议测试位置：新增 `apps/mobile/scripts/debug-delivery-adapter.test.ts`；扩展 `apps/mobile/scripts/debug-host.renderer.cjs`、`host-session-debug.test.ts`；保留 `packages/foundation-debug/debug-controller.test.ts` 的原scan/paste快路径语义，并继续跑已冻结35项shared inbox测试。Renderer不能把native boundary fake当设备证据；FS模型不能证明OS callbacks。

双端后续实测仍需：真正OS cold/warm同URI重投、Android重建/进程恢复、iOS launchOptions/open callback条件、RN reload与exact restore ticket、Session身份退休/expiry、native journal每个cut、真正屏幕onReady、private URL不进入公共报告。完整C05混合导航、Universal/App Links、鸿蒙Ability/Want仍在独立待开发范围，本接线计划不覆盖完成声明。

## 本轮完成清单

- [x] 阅读实际Host/open、controller.run、factory hooks、onReady/health与cleanup源码。
- [x] 给出无需先拆SDK流水的可执行双屏障适配方案及exact hook顺序。
- [x] 标出sameURI active旁路、手动兼容决策、legacy handoff迁移与跨remount门禁。
- [x] 列出具体文件/方法、后续开发归属和shared/renderer/native/device证据边界。
- [ ] Root确认下一批手动/v2历史恢复策略并分配Host/native实施。
- [ ] 原生provider、实际Host接线及A/I设备验收。
