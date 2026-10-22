# C11 网络 SDK 核心实施记录

状态：统一 RN/JS 请求策略核心已实现；Node 24 本地真实 HTTP 验证通过。RN fetch transport 已提供，设备上的请求/取消/重定向行为由主 agent 单独验收。原生网络桥接、图片传输、上传下载和网络状态监听尚未实现，不将本任务记录视为 C11/C12 全部完成。

## 文件与职责

`packages/foundation-network/src/index.ts` 不依赖 Node 模块，也不直接导入其他尚在整合的 SDK。统一策略由 NetworkClient 拥有，NetworkTransport 每次只传输一次。`createFetchTransport(fetchImpl?)` 可注入实际 fetch，默认使用宿主 globalThis.fetch，无 ky 依赖和隐式重试。

```ts
const client = createNetworkClient({
  transport: createFetchTransport(),
  context: () => ({ baseUrl, environmentId, moduleId, sessionId }),
  auth: sessionAuthProvider,
  timeoutMs: 10_000,
  refreshTimeoutMs: 15_000,
  onEvent: collectSafeEvent,
});
const task = client.request<{ ok: boolean }>(
  { path: "/health", retry: { maxRetries: 2, baseDelayMs: 100 } },
  { signal: moduleScope.signal },
);
const response = await task.promise;
task.cancel();
```

变量需要由宿主提供。context 在请求创建时复制固定，任务携带唯一 requestId 和 moduleId/sessionId 归属。宿主退出模块调用 `cancelScope(moduleId,sessionId)` 或把 ModuleScope.signal 传入；销毁网络服务调用 dispose。已销毁服务拒绝新任务。

## 请求、错误与超时

- 支持固定环境 baseURL，同源路径、query、headers、JSON/文本 body，JSON/文本/无 body 的返回模式，以及 HTTP 响应头、状态和实际发送次数。
- 默认只接受 HTTPS；本地开发服务可显式允许 HTTP。拒绝跨 origin 地址、URL 凭证、fragment、无效 header、GET/HEAD body、重复 body 表示及无效 retry/timeout 配置。
- 错误为 cancelled、timeout、connection、http、parse、auth、invalid-request，携带 requestId 和可选 status。业务成功码由产品层解析，不硬编码进基座。
- 整体期限覆盖授权读取、传输、刷新等待和重试退避；共享刷新另有独立最长等待。最终结果只结算一次，取消/超时后迟到结果不能变成成功或触发新请求。
- 终态通过显式 WeakMap 保存；不依赖 React Native 可能缺失的 AbortSignal.reason，也不向 AbortController.abort 传入参数。底层不支持物理中断时，逻辑任务仍终结，迟到结果丢弃；物理中断必须单独验证。
- NetworkError.message 是固定安全消息。cause 为诊断原始错误，可能含原始网络或 JSON 解析信息，不应直接写公开日志。

## 重试与认证责任

所有请求默认重试次数为零。只有请求显式配置 retry 后才进入退避；GET/HEAD/OPTIONS 可重试，写方法必须同时提供幂等键，否则不会自动重发，即使给了 retry。幂等键的服务端语义需要后端支持，不能由客户端保证。

策略可指定连接错误开关、HTTP 状态列表、次数和退避上下限；默认候选为 408/429/500/502/503/504。次数 0–10，指数退避最大默认 30 秒，仍受任务整体期限限制。首版无 jitter、Retry-After 处理、熔断或后台排队。取消与解析错误不重试。

TanStack Query、ky 和原生 transport 不得叠加重试；接入本策略时关闭其自动重试。业务必须明确只由一个层次负责重新发送。

AuthProvider 为独立注入接口：

- capture(context,signal) → scopeId/generation/authorization/signal 快照。
- isCurrent(snapshot,context) → 当前账户会话是否仍有效。
- refresh(snapshot,context,signal) → 同一账户代次的新授权快照。

配置 auth 后默认要求授权；匿名接口显式设置 auth:false。401 对安全方法或带幂等键请求最多触发一次刷新/重发；无幂等键写请求收到 401 直接返回 HTTP 错误，不自动执行第二次写请求。同环境、账户 scopeId、generation 的并发刷新合并；迟到 401 先重新读取授权，若别的请求已更新令牌则复用，避免第二次刷新。

单请求取消不打断其他等待者的共享刷新。账户退出/切换使用快照 signal 取消所有旧任务，刷新返回后精确检查 scopeId/generation 和 isCurrent，旧任务不会恢复。共享刷新失败可调用 onAuthFailure 一次；安全存储、失效换代与清理由会话管理器负责，不能由网络模块擅自写令牌。

主 agent 的 SessionManager 适配：capture 读取 snapshot/getAuthorization/scope.signal；isCurrent 调用 manager.isCurrent(generation)；refresh await manager.refresh 后读取授权并检查原代次。两模块可共享客户端，但会话与模块 scope 均需正确注入。

## 可观测性与 transport 边界

onEvent 仅包含 requestId、环境/模块/会话标识、阶段、次数、耗时、结果码和状态码，没有 URL、query、授权头、Cookie 或请求/响应 body。日志回调异常不改变请求结果。

Fetch adapter 设置 redirect:error、credentials:omit，不进行隐式跨 transport 降级。Node 实测拒绝重定向；React Native 的 fetch/XHR 对重定向和 Cookie 参数的真实支持仍须双端验证，不能据 Node 结果宣称 RN 已保证重定向安全。如实际平台忽略参数，需要原生适配或宿主策略阻断该能力。

NativeNetworkAdapter 仅声明 request、cancel、upload、download 以及按 requestId 归属的进度/受控文件 URI 接口，未提供平台实现。暂无 multipart、文件暂存/原子提交、后台传输、断点续传、证书策略和网络状态监听。

## 实测与验收边界

执行命令：

```sh
node --test packages/foundation-network/*.test.ts
node apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-network/tsconfig.tests.json
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --project apps/mobile/tsconfig.json
```

Node 24 共 22 项通过。测试实际启动临时本地 HTTP 服务，覆盖 JSON/query/header/POST、文本/204/HEAD、503、解析失败、断连、延迟超时、取消、HTTP/连接重试、写请求不重发、幂等键、退避取消、共享认证刷新、账户失效、迟到 401、刷新失败及整体期限。额外注入不配合取消的 transport/provider，验证迟到结果和未登录授权拒绝。

本包源与测试通过 strict、noUncheckedIndexedAccess、exactOptionalPropertyTypes 等检查；跨包 RN 宿主 TypeScript 也实际通过。本记录不代替双端真机、鸿蒙、TLS 错误分类、网络切换、原生桥接和大文件验收。
