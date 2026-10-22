# B13 HostSession：宿主身份资源协调与原生请求 fence 边界

> 本文记录 B13 初始共享调用方阶段；后续 B14 的 A/I durable Debug 源码、合同与验收边界见 [durable-debug-identity-v2.md](durable-debug-identity-v2.md)。以下历史通过数只对应当时快照。

状态：HostSession factory、独立 QueryClient、storage/image 实际协调与严格 NativeNetwork v2 JS adapter 已有实现和主机用例。Root 尚未接 BootHost/HostContext/App；A/I native v2 provider 另行实现中，Debug durable identity provider 尚缺；未授予 C10 或任何平台整项完成。认证为产品注入 adapter，无业务登录 UI、无默认假认证。B12 冻结制品不是本批运行证据。

## 可消费 API

源码：`apps/mobile/src/foundation/host-session.ts`。

`createHostSession(options)` 在返回之前完成 native attach 与 restore，返回 `snapshot/subscribe`、`switchAccount/logout/restore/refresh`、`resources`、`runMutation` 和 `dispose`。快照只包含 PublicSessionV2、状态、identityKey 与固定错误码，不含 credential。`resources()` 仅在 ready 时返回本身份独立 `{identityKey,identity,query,network,signal}`；阻断/转换/销毁时抛错。Host 必须按 identityKey 重绑 QueryClientProvider 和页面 scope，不能继续引用 App 原全局 QueryClient。`refresh` 不产生新持久身份，QueryClient 保留；native revision 每次请求重新捕获。原生驱动 expiry/revoke 完成后会建立新的匿名资源实例。

必需输入：可信实际 binary appId、bootId、environment、NativeSessionV2、SessionAuthProvider、image durableIdentityCleanup v2 + selectIdentity、storage options resolver、强 network/debug provider、唯一 operationId。少任意 provider、native 协议不匹配或持久映射缺失都失败关闭，不返回 ready。`timeoutMs` 默认 5 秒、最高 60 秒；父 signal/dispose 关闭准入并销毁本代资源，迟到 network factory 实例仍调用其 disposer。dispose 同 flight；物理 provider 清理超时会返回 `host-session-dispose-incomplete`，不能据此声称资源已清空。

持久 identity 是 `(installation, appId, environment, accountId, generation)`，其中 installation 来自 NativeSession fence，appId 是实际原生包标识。boot/realm/revision 不参与持久旧目标定位；网络每次 dispatch 与交付另核验全部 fence。环境不能偷偷换为当前环境：旧目标 environment/installation 不一致直接拒绝。当前 NativeSession 不支持跨环境切换，本服务不提供假的 environment-switch。

## 真实资源顺序与门禁

FencedSessionCoordinator 增加向后兼容 `cleanupMode:'sequential'`；旧调用方仍默认 parallel。Host 强制使用 required durable identity，顺序 network→query→images→debug→storage，所有清理成功才提交原生规定的五域 ACK。某域失败不调用后续域，不 ACK，也不提交认证。原生 credential 清除由 begin 的 tombstone 与 commit 负责，五域里是 debug，不另造 credential ACK。

- network：关闭旧身份本地 client/transport，再 await provider.retireIdentity 的精确持久旧身份回执。不能用现 v1 cancelScope 冒充 durable retirement/native auth fence。
- query：每持久身份 new QueryClient；旧 signal abort，await cancelQueries，再 clear；新账户实例不共享缓存。冷 realm 不存在旧 JS heap，不猜旧 QueryClient。所有 mutation 必须通过 `runMutation` 使用该代 signal/network，返回前再校验身份；已发出的业务写入不能被 clear 撤销，不能自动重放。直接绕过 API 自行发布副作用不在该合同内。
- images：使用真实 createNativeIdentityImageCleanup，精确旧 identity；不 setAccount(old)，不重 prepare，不 clearAll。preCommit 在 native commit 前先固定 storage identity mapping，再 prepare 准确 image identity；任一步失败不能 commit。commit 后 selectIdentity 回执必须严格匹配，成功后才开放 Host 资源。
- debug：必需提供 durableIdentityCleanup:1 的 closeIdentity；应解析旧身份持久 namespace 并 await 清理/reload。现有仅当前实例 DebugController.close 不足以满足冷恢复，缺实现时必须 unsupported，禁止空函数 ACK。
- storage：真实 ScopedStorage.prepareSessionIdentity 注册；冷恢复只 lookup 原映射，再 clearAccountTransaction，重复旧 transaction 不清新 epoch。缺旧映射按 migration-required 阻断，不捕获当前 epoch、不重建旧目标、不删除安全水位。原 256 条 identity/receipt 容量保持 fail closed，安全压缩仍待开发。

## NativeNetwork v2 JS adapter 与冻结原生合同

源码：`apps/mobile/src/foundation/host-session-network.ts`。

`createFencedNativeSessionNetworkProvider(binding,{appId,environment,baseUrl,digest,maxResponseBytes?,timeoutMs?,allowInsecureHttp?})` 先验证严格 capability，再返回 HostSessionNetworkProvider。每身份 owner 是完整 public identity 的 SHA-256 派生值；NativeNetwork 原 request/cancel/cancelScope v1 保持兼容。新 adapter 绝不调用旧 request，也不回退 fetch。

```ts
getCapabilities({ protocolVersion: 2 }) => {
  protocolVersion: 2,
  nativeRequestFence: true,
  durableIdentityRetirement: true,
  credentialInjection: 'native'
}

requestFenced({
  protocolVersion: 2, requestId, taskId, moduleId, sessionId,
  url, method, headers, body?, maxResponseBytes,
  identity: { installation, appId, environment, accountId, generation },
  fence: { installation, bootId, realmId, environment, generation, revision },
  authentication: 'native-session' | 'none'
}) => { requestId, status, headers, bodyText }

retireIdentity({ protocolVersion: 2, identity }) => {
  protocolVersion: 2, identity, status: 'retired'
}
```

各返回对象严格拒绝额外字段/缺字段。retirement receipt 必须逐字段匹配请求 identity；取消的观察者即使操作实际完成也不 ACK。原生第一次 retirement 应只接受账本当前正在清理的 exact cleanupPrevious，或已持久 retired 目标的重放；不得退休当前新身份。generation 允许匿名初代 0。原生必须先持久化 retirement marker，再取消本 provider 可达的准确旧身份任务并封住所有进程的后续 dispatch/迟到交付；不能用当前 owner 推断旧目标。原生网络与 session 共用同一 OS 锁，dispatch、result delivery 都锁内检查完整 fence/identity 与退休状态；锁不能只覆盖 JS metadata。锁内入队/NSURLSession resume 是 dispatch 线性化点，不能持锁跨完整网络等待；不承诺跨进程强停已有 socket、退休后旧包绝不到服务端，或撤销已发生的服务端副作用。持久文件要绑定当前安装并具备原生安全水位/完整性及损坏失败关闭，不能用删除 marker 恢复。

authentication 为 native-session 时，原生要求当前 authenticated/未过期，从安全会话取当前 credential 注入 Authorization；桥接 input 不含 token，任何 JS Authorization（不分大小写）都拒绝。`auth:false` 转为 none，但仍带精确 identity/fence，不允许绕过旧代次。JS adapter 每次 captureFence 获取 refresh 后最新 revision，并再次拒绝与发出时不同的交付 fence。原生仍是同步发布屏障，JS 复核不能替代它。

共享 NetworkClient 增加 `AuthSnapshot.nativeSession?:true` 和 transport marker，保持旧 bearer 模式；native marker 与 JS credential 混用拒绝。createFetchTransport 和默认 v1 native transport 遇 marker 在 IO 前拒绝。只有本严格 V2 facade 启用 allowNativeSession；marker 不进入 requestFenced input。错误 `E_STALE_FENCE/E_IDENTITY_RETIRED` 正常化为 cancelled，`E_AUTH_REQUIRED/E_SESSION_EXPIRED` 为 auth，均不按 connection 重试。

## 验证与尚未解除的门禁

命令（Node 24，从 apps/mobile 目录）：

```sh
node --test scripts/host-session.test.ts scripts/host-session-network.test.ts
node node_modules/typescript/bin/tsc --project scripts/tsconfig.host-session.json --pretty false
node node_modules/eslint/bin/eslint.js src/foundation/host-session.ts src/foundation/host-session-network.ts
```

共享回归从仓库根执行：

```sh
node --test packages/foundation-network/network.test.ts packages/foundation-native-network/native-network.test.ts packages/foundation-session/fenced-v2.test.ts
```

Host 用例使用真实 QueryClient、coordinator、ScopedStorage + 文件/Python fcntl OS 锁、image shared transaction helper + 文件，以及真实 localhost HTTP 认证 adapter；NativeSession/native image/network retirement 是明确模型，不是原生/安全密钥或设备证明。覆盖 A→B、精确冷旧身份、旧 storage receipt 重放不伤新 epoch、late query/mutation、失败不 ACK/commit、refresh 单 flight、新 revision、factory 超时/迟到销毁、attach 期间 dispose、缺 legacy 映射与 expiry 匿名资源重建。bridge 用例覆盖能力缺失、native/no-auth 请求的精确 fence、零 JS Authorization、401 refresh、迟到旧 revision 拒绝、错误 retirement receipt/取消、fetch/v1 零 IO 拒绝及四种原生 fence/auth 错误不重试。

- [x] 可注入 HostSession factory 与真实 Query/storage/image 调用方源代码。
- [x] 顺序清理、preCommit 持久映射、精确冷旧目标与失败门禁用例。
- [x] 严格 NativeNetwork v2 JS adapter/contract 与 legacy transport 失败关闭。
- [ ] A/I 原生 Session 同锁 requestFenced/dispatch/publication/retirement provider 与真实设备证据。
- [ ] Debug durable identity namespace 注册、close/reload 与冷恢复 provider。
- [ ] Root BootHost/HostContext/App Query Provider、页面 owner 与所有业务请求正式接线验收。
- [ ] 产品可信 auth adapter、环境切换、容量安全压缩、所有提交点中断/锁屏/多进程矩阵与鸿蒙 provider。

上列待项未完成之前，不可把主机模型通过当作 C10/C11/C13 或三端整项完成。

## B13 接续：Debug 共享接线冻结

后续已增加严格 `host-session-debug.ts`、所有认证/匿名身份的 preCommit Debug.prepare、controller/stage 预登记和 in-flight close barrier；完整合同及 legacy/handoff/同 namespace 重绑约束见 [durable-debug-identity-v2.md](durable-debug-identity-v2.md)。当前 caller 23/23、DebugController/Session 20/20 与本段接续对应；旧 19/43 的记录保持历史截点，不扩张为新版 native/provider 通过。原生 Debug registry 和生产 Host 接线仍未完成，源码暂冻结供 Root 保存 B13 binary/input 快照。


B14 Root新增平台工厂 apps/mobile/src/foundation/host-session-platform.ts：只接受真实V2 network、durableDebug、NativeSession、Image、Files/security，site显式注入authProvider与HTTPS/受控internal-loopback endpoint；空host-session-anchor只保存身份映射元数据，旧账户清理覆盖全部模块scopes。beforeRestore在Coordinator单次native attach后、任何begin前准入，防止内部无认证provider的工具误tombstone旧authenticated会话。正式BootHost接线正在独立开发，当前不能把factory export当正式消费者完成。
