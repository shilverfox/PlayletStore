# C05 混合路由与深链共享核心

状态：纯 TS 共享核心已实现，18 条用户路径/异常测试与严格类型检查通过；真实 Android/iOS/鸿蒙导航和系统链接接入仍由平台 adapter 实施。本记录不把内存栈模拟当成原生页面验收。

## 注册与调用

`packages/foundation-routing/src/index.ts` 没有 RN/Node 依赖。宿主使用 RouteRegistry 注册公开路由：

```ts
registry.register({
  routeId: "product",
  target: { kind: "rn", moduleId: "catalog", screen: "Product" },
  paramsSchema: { parse: parseProductParams },
  resultSchema: { parse: parseSelection },
  requiresLogin: true,
  allowedApps: ["app"],
  allowedEnvironments: ["production"],
  requiredCapabilities: ["network.request"],
});
const task = router.navigate(
  "product",
  { sku: "sku-1" },
  {
    owner: { moduleId: "source", sessionId: "source-instance" },
    signal: sourceScope.signal,
  },
);
const outcome = await task.result;
```

paramsSchema/resultSchema 必须具有 parse 接口，可注入产品 schema 的 parse 方法。注册复制目标和约束列表，并捕获 parser 方法，后续修改原对象不改变已注册协议。重复 routeId 拒绝。返回值是 success/value、cancelled/reason、failed/code 三者之一，每任务只产生一次终态。

原生目标使用 `{kind:'native',screen}`。公开 routeId、screen、moduleId 使用固定标识；模块未安装时仍需宿主提前注册公开路由元数据与 schema，否则未知路由立即拒绝，不暂存未验证的任意 URL。

## 宿主适配与生命周期

createMixedRouter 注入：

- snapshot：appId/environmentId、环境与账户 generation、authenticated、ready、capabilities、模块 installed/enabled/compatible/sessionId。
- nativeOwner：当前原生容器 moduleId/sessionId。
- isOwnerCurrent：校验源与目标实例仍有效，不能只比较 moduleId。
- adapter.open(entry,{signal}) / close(entry,{reason,signal})：真实原生/RN 页面呈现、栈与销毁。
- onBlocked：显示登录、安装或模块禁用等阻塞说明/入口；异常不污染路由终态。

entry 携带 requestId、公开路由、目标、参数、源 owner、实际 recipient 及环境/账户代次。adapter.open 只确认页面承载，不返回产品选择结果；目标通过 `reply(requestId,recipient,value)` 回传。reply 精确核对模块实例、当前代次和 result schema，错误 sender 或迟到 sender 不消费结果。

模块/页面退出传入的 scope signal 必须取消，或调用 cancelOwner；不同模块相同 routeId 不共享结果监听。页面级销毁最好传独立页面 signal，不能仅依赖长期存活的模块 scope。

宿主 open/close 操作串行。逻辑 back 栈按实际开始 open 顺序维护；back 关闭栈顶、取消底层页面时反向取消全部已打开后继。未指定 sender 的 back 仅供可信宿主硬件返回事件；业务入口应传自身 owner。关闭 ACK 有独立超时，adapter 不配合取消也不能锁住共享队列，但平台 adapter 仍须保证取消后不呈现迟到页面，不能由纯 TS 层撤销已发生的原生副作用。

`flush()` 等待当前操作链完全排空，适合测试/宿主调度；不是最终用户流程的阻塞入口。

## 拦截与续接

宿主未 ready、需登录、目标模块未安装/禁用/实例未就绪时，任务保留同一个 requestId 排队。应用、环境、capability 或 runtime 兼容不满足时直接拒绝。初始最多 64 个活动任务，每个任务默认 60 秒，超时不能续接。

宿主准备、模块安装/启用/卸载、capabilities、环境和账户变更后调用 resumePending 重新检查；注册移除自动触发。已打开目标卸载、禁用或 sessionId 更换时取消该分支，迟到结果拒绝。环境/账户 generation 变化使普通排队与已打开任务失效，不自动迁移到新账号。

登录是唯一显式续接场景：最初匿名且 requiresLogin 的排队请求可以使用 `resumeAfterLogin(requestId,最初的sessionGeneration)`，批准绑定当前登录代次一次。必须保持 app/environment generation 不变。最初已经登录的旧账号请求不可借此转移；普通 resumePending 不自动进行该授权。

宿主登录协调顺序是先验证登录操作对应原拦截请求并调用 resumeAfterLogin，再普通 reconcile；不要先用普通 reconcile 清掉待批准请求。发起登录的宿主/页面 owner scope 应独立于旧 AccountScope；旧账户 signal 一旦取消的任务不可恢复。公开匿名路由无需此流程。

## 深链与去重

fromDeepLink 接收 `{url,eventId,source}`，source 由可信宿主入口标记。deepLinks policy 固定 origins、allowedSources、路径前缀（默认 `/route/`）。只有明确允许的 authority/scheme/source 进入路由，不采信 URL 自报来源。

严格拒绝：凭证、fragment、控制字符、路径归一化/编码绕过、重复 query（含解码后重复）、坏 percent/UTF-8、过多参数、未知/非法路由标识。query 值是字符串，产品 parser 明确验证/转换，核心不隐式解析任意 JSON。

同 eventId/url/source 的事件返回同一个 task，冷启动 initial-link 与 listener 重复上报不能重复打开。不同 URL/source 复用 eventId 拒绝；receipt 绑定原 owner 与 app/environment/account generation，旧结果不交给新实例或新环境。默认缓存最近 256 个 receipts，活动事件不因缓存压力淘汰。

此处是进程内去重和排队，不提供跨进程持久链接 inbox。实际 OS 是否提供事件 ID、如何将 initial URL 与订阅回调归并、Universal/App Links 配置、后台进程被杀后的业务恢复由平台宿主明确实现；用户重新点击的独立事件必须有新 ID，不将相同 URL 永久视为一个事件。

## 数据与能力边界

参数和结果复制/冻结为受限 JSON 数据，拒绝循环、非 JSON 类实例、非有限数字；有节点数、深度、字符串长度与总字符量上限。核心不信任 params 中的 appId/generation/owner 等字段作为访问授权，实际值来自宿主。

注册、能力与 owner 字段属于可信模块接口治理，不是安全沙箱。原生屏幕、RN 模块、Swift/Kotlin/ArkTS 桥接与系统返回需要真实实现；本包没有伪造这些 adapters，也没有自动安装或登录 UI。

## 验证

```sh
node --test packages/foundation-routing/*.test.ts
node apps/mobile/node_modules/typescript/bin/tsc -p packages/foundation-routing/tsconfig.tests.json
```

18 条路径测试通过：RN→原生返回、原生→RN 回传、冷启动队列/重复链接、登录批准续接与旧账户失效、环境切换、安装/禁用/就绪、模块卸载与分支反向关闭、scope 销毁、错 sender/迟到结果、兼容门禁、非法参数/结果、过期登录、移除 registry、host 异常/不配合取消、URL 绕过、receipt 压力和 schema 固定。strict、exactOptionalPropertyTypes、noUncheckedIndexedAccess 等检查通过。

待平台验收：真正原生↔RN 页面、系统返回栈、系统来源证明、冷启动 OS Link、跨运行时重载、进程持久恢复和鸿蒙导航。共享核心通过不等于 C05 三端全部完成。
