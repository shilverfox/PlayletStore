# @foundation/session

Session 状态协调、恢复及原生围栏协议 SDK。完整交付原有五个实现入口，依赖公开 Core、ScopedStorage 和 Image identity 合同。原生 Boot／Session 仍是身份与持久化权威；安装 JS 包不会产生原生能力。

<!-- foundation-current-packages:start -->

```sh
npm install --save-exact @foundation/session@0.1.0-next.2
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

`storage-cleanup` 只清理原始 previous identity 的已登记事务，取消的观察者不 ACK；图片适配器使用现有 `@foundation/image/identity` 合同，不伪造平台能力。Android／iOS 现有原生 Session 不随此 JS 包迁出宿主；鸿蒙当前没有原生 Session 围栏服务，其 HTTP HAR 明确返回 `E_SESSION_UNAVAILABLE`。本版本不宣称三端原生等价、schema3 business readiness、实际设备升级或原生 ABI 验收。

包化保留原有类与算法主体、formatVersion1 恢复记录、v2 六字段 fence 与请求／收据、超时 poison、代际取消、刷新合并及清理语义，仅改为公开依赖和 dist／声明交付。不导出 `src` 或 Node／测试实现。

仓库内回归使用 Node 24：

```sh
node --test packages/foundation-session/session.test.ts packages/foundation-session/restoration.test.ts packages/foundation-session/fenced-v2.test.ts
```

这些 JS 合同测试包含受控原生端口；实际原生持久化、系统密钥、安装升级与三端构建须另行验收。
