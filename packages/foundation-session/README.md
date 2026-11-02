# @foundation/session

Session 状态协调、恢复及原生围栏协议 SDK。当前开发版本提供六个公开实现入口，并在 fenced-v2 入口提供显式 V3 协调分支，依赖公开 Core、ScopedStorage、Image 和 Network 合同。原生 Boot／Session 仍是身份与持久化权威；安装 JS 包不会产生原生能力。

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/session@0.1.0-next.17
```

<!-- foundation-current-packages:end -->

先配置团队私有 npm 源。该命令不表示公共 npm 已发布此版本。

| 公开入口                              | 内容与边界                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `@foundation/session`                 | `SessionManager` 与旧的本地 generation、刷新和资源范围合同；不提供原生持久化围栏                                                |
| `@foundation/session/restoration`     | `SecureSessionCoordinator`、`createSecureSessionStore`、验证／刷新与清理接口；明确只支持 `single-process` 存储协调              |
| `@foundation/session/fenced-v2`       | 完整 `FencedSessionCoordinator`、`NativeSessionV2`、状态／围栏／收据、`SessionV2Error`、验证器和原有 resume-only 存储清理适配器 |
| `@foundation/session/storage-cleanup` | 固定原始身份、事务 ID 与 epoch 的持久化 ScopedStorage 清理适配器                                                                |
| `@foundation/session/image-cleanup`   | 固定原始身份和受信 appId 的原生图片清理适配器                                                                                   |
| `@foundation/session/host-v3`         | 持有真实 Query／Network／Storage 实例的共享宿主内核；必须配合完整原生 V3 四域接线                                               |

所有入口引用同一公开 Core 和包内实现，不复制错误类。`SessionRestoreError`、`SessionV2Error` 保留原有代码；不要分别打包源码与已安装 dist 导致错误类或 WeakMap 所有权分叉。

```ts
import {
  FencedSessionCoordinator,
  type FencedSessionOptions,
} from "@foundation/session/fenced-v2";

export async function restoreSession(options: FencedSessionOptions) {
  const session = await FencedSessionCoordinator.create(options);
  await session.restore();
  return session;
}
```

宿主必须注入真实 `getCapabilities`／`attach`／`execute`／`inspect` 原生绑定，受信 `bootId`／environment、唯一 operation ID、在线 `authProvider` 和 `network`／`query`／`images`／`debug`／`storage` 五域清理钩子。缺失原子围栏、安全 tombstone 或持久化收据能力时拒绝接入。生产宿主仍需明确启用 `requireDurableIdentity`、身份预登记及既有顺序清理规则；本包不将历史宽松选项改成新的默认保证。

未知提交结果只查询原 operation receipt，不重发变更。清理、鉴权、原生状态和取消检查失败时保持原有拒绝／阻塞行为，不能换用 `SessionManager`、single-process 恢复器、普通 KV 或 JS 凭证作为回退。业务鉴权实现、受信 endpoint、QueryClient、DebugController 和原生资源生命周期组合仍由宿主拥有。

`storage-cleanup` 只清理原始 previous identity 的已登记事务，取消的观察者不 ACK；图片适配器使用现有 `@foundation/image/identity` 合同，不伪造平台能力。Android／iOS 原生 Session 由独立 NativeSession 能力包提供；鸿蒙已有原生 V2 围栏／HUKS 接入路径，必须注入真实 NativeSessionAccess，未配置时 HTTP 返回 `E_SESSION_UNAVAILABLE`。本次开发中的 schema3 协调器与 Host 内核适用于已实现对应原生域的 Android／iOS，不宣称鸿蒙 schema3 等价、正式设备升级或原生 ABI 整体验收。

包化保留原有类与算法主体、formatVersion1 恢复记录、v2 六字段 fence 与请求／收据、超时 poison、代际取消、刷新合并及清理语义，仅改为公开依赖和 dist／声明交付。不导出 `src` 或 Node／测试实现。

V3 使用 `FencedSessionCoordinator.createV3(options)`，不传旧的 `cleanup`／`preCommitIdentity` 回调。`options.lifecycleV3` 必须提供受信 `appId`、debug／image／storage／network 四个真实原生 lifecycle 绑定，以及执行实际 Query cancel／clear／settled 的 `settleQuery`。它返回准确关联当前 realm、previous identity、cleanup ticket 的 Query 证明；不同 realm ID 或超时不能代替真实堆清理。

V3 在单次既有 attach 后、任何 begin 之前调用 `ensureLifecycleV3`；四域先进入退役，物理清理完成后由原生 `acknowledgeCleanupV3` 读取耐久确认。最终经在线 authProvider 验证的凭据交给原生 `prepareCandidateV3`，四域仅准入 candidate，随后原有 commit 事务完成切换；候选阶段不创建图片、Storage scope 或 Debug 下载。`currentV3()` 提供每次原生分派所需的本地完整身份／fence 快照，原生仍需独立验证其时效。

V3 的 `bootstrapTimeoutMs` 为能力协商、初始 attach、首次 ensure 和第一次恢复事务提供独立的逐次调用预算，默认 60000 毫秒，允许 1～180000 的整数；系统密钥和持久状态恢复可能超过普通 RPC 延迟。ensure 超时仍只查询原 UUID，查询也受此预算限制，不重发迁入操作。第一次恢复中的 begin／清理／候选／提交及原 UUID 查询使用启动预算；后续日常操作、清理和恢复事务继续使用 `timeoutMs`（默认 5000 毫秒，最高 60000），V2 行为不变。预算耗尽或缺少原生回执不能作为已完成证明。

V3 普通事务超时通过 `inspectSessionOperationV3` 查询原 operationId 的完整持久业务回复，保留 `cleanupPrevious`，不退回 V2 的 receipt-only 查询。原生不持久化或重返 `restoreCandidate`；登录态恢复的首次秘密回复丢失后需要显式重新认证。未知、裁剪、错误关联或带秘密的查询结果均不能授权重放操作。

首次 restore 可使用旧 begin 回复中仅存于内存的 restoreCandidate；历史收据不重发凭据。缺失恢复候选时不默默提交 anonymous，可显式 `switchAccount` 重新认证或 `logout`。V3 变更丢回复只查询原 operationId；查询 missing／not-recorded 代表 unknown，保持阻塞，不自动换 UUID 重发。SDK 只保留 256 个近期 ID 诊断记录，不承诺安装终生 UUID 去重。

`createV3` 只有在原生 Session 与全部域提供完整能力时才能使用。双端 Storage 原生负向接管及独立系统探针已完成，四域实际宿主接线和完整 Session 联调仍在收口；本分支专项通过不代表整套 V3 已验收，也不改变已归档 RC3 SDK。

开发中的 `@foundation/session/host-v3` 提供 `createHostSessionV3`。它持有每代真实 Query、Network 和 Storage 实例：宿主传入创建全新空 QueryClient 的工厂、原生四域绑定、V3 Network provider／Storage binding、实际 Debug controller settlement，以及业务认证实现。SDK 不依赖 React 或 TanStack；返回的泛型 Query 类型可直接交给应用的 QueryClientProvider。

`resources()` 提供 fresh `captureCurrent`／`captureFence`、网络及上传下载、`openStorage`，并可用 `ownNetwork` 将独立控制面客户端纳入同一身份生命周期。发布 controller 等实际任务用 `ownDisposable(resource)` 登记；返回的 dispose 句柄仅在真实 drain 成功后移除登记，失败保持阻塞。退役会关闭已创建实例及尚未返回的工厂，等待任务结束并真实取消／清空 Query 后才能继续原生确认；超时不会被记为清理完成。恢复凭据缺失等已知失败保留 blocked Host，接入方可显式重新登录；unknown 仍禁止重试新变更。

应用启动适配按已安装 NativeSession 的 `resourceProtocol` 常量选择 V2／V3，它来自冻结的原生编译配置。V3 失败不退回 V2。正式开启候选密钥 provider 仍需既定签名 policy 与 FINAL 验证，不能只修改 JS 配置或随意填 hash。

仓库内回归使用 Node 24：

```sh
node --test packages/foundation-session/session.test.ts packages/foundation-session/restoration.test.ts packages/foundation-session/fenced-v2.test.ts packages/foundation-session/lifecycle-v3.test.ts packages/foundation-session/host-v3.test.ts
```

这些 JS 合同测试包含受控原生端口；实际原生持久化、系统密钥、安装升级与三端构建须另行验收。

Managed V3 cleanup begin/complete and candidate admission dispatch one domain at a time. A timed-out native command must actually settle before the next dispatch; its original failure remains a failure. All eligible attempts, aggregation, tickets, ACKs and budgets are preserved; cancellation prevents new work. This scheduling change still requires real bundle-upgrade and retained-data recovery validation.
