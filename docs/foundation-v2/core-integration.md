# Core 接入与实例边界

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/core README](../../packages/foundation-core/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

使用精确版本 `@foundation/core@0.1.0-next.0`，通过公开根入口导入。私有库若直接使用 Core，也要在自身 manifest 中声明该依赖。薄壳接入和自部署包源见 [快速开始](quick-start.md)。

```ts
import { ModuleScope, ScopeError, TypedEventBus } from "@foundation/core";

const scope = new ModuleScope({ moduleId: "catalog", sessionId: "session-1" });
const events = new TypedEventBus<{ refreshed: number }>();
events.subscribe(scope, "refreshed", (count) => console.log(count));

try {
  const count = await scope.run(
    async (signal) => {
      const response = await fetch("https://example.com/catalog", { signal });
      if (!response.ok) throw new Error("catalog-request-failed");
      const items = await response.json();
      return items.length;
    },
    { timeoutMs: 5_000 },
  );
  events.emit("refreshed", count);
} catch (error) {
  if (!(error instanceof ScopeError)) throw error;
  // cancelled、timeout、disposed 由调用方决定是否展示或重试。
} finally {
  const releaseErrors = scope.dispose();
  // 根据应用的日志策略处理 releaseErrors，避免记录敏感上下文。
}
```

完整类型以已安装包的声明为准。`initialize` 提供有依赖顺序的初始化任务；它不替代原生 Boot／Session 权威。`dispose` 取消任务并释放注册资源，不代表操作系统已撤销一个不可取消的外部操作。

## 消费入口

不要从另一个包的 `foundation-core/src` 或 `dist` 文件路径导入。直接加载源文件和公开包可能在同一进程生成不同的 `ModuleScope`／`ScopeError` 构造器。实际旧 SessionManager 曾出现 `session.scope instanceof ModuleScope` 为 false；迁移后，初始 scope、切换后的 scope、取消及已释放错误均使用公开实现。

移动主工程和 Harmony 开发工程沿用根工作区的公开包解析；这不等于它们各自已经成为可单独执行安装命令的外部消费者。仓库外薄壳使用实际安装的版本依赖。Core 自身的源文件单元测试可以保留，不能把测试源入口用于产品消费。

## 多 bundle

公开导入消除了单个构建图中的 source／dist 分叉。独立 bundle 仍有各自的模块注册和共享策略，必须继续验证它们的运行边界：

- Android／iOS 的 Repack Federation 已增加宿主唯一供方、远程禁用 fallback 和精确版本检查，详见 [共享合同与拒绝行为](federation-core.md)。不能据宿主 map 或 Node 类身份测试推导远程模块共享同一构造器；实际设备结果单独记录。
- Harmony 采用 Metro 的 base／后续 owner 序列化去重。实际 owner 图能够证明哪些模块被重复序列化；它不单独证明设备执行、加载顺序、健康确认或回退成功。

跨 bundle 交互优先遵循 [公开契约](public-contracts.md)。需要依赖同一 Core 实例的业务，应在完成实际共享与版本冲突验收后接入，不能自行绕过兼容判定。

## 构建与升级

执行 `npm run delivery:build` 和 `npm run delivery:check`。后者包含 Core 消费入口门禁；它检查受信仓库的字面量模块引用，不是恶意源码沙箱，也不替代实际构建图验证。

本次迁移不改变 25 个公开包的归档字节、版本或 API。但宿主源码和私有库 manifest 属于构建输入，仍可能改变保守 runtime 身份。必须按 [构建身份指南](runtime-identity.md) 重建受影响模块、生成新收据及签名清单；不得把旧收据改写为新输入，也不得继续把旧签名视为当前构建已验收。

当前能力和未完成事项见 [整改看板](remediation-status.md)。
