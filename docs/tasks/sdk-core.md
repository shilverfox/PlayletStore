# C03 / C04 / C06 首批纯 TS 核心

状态：共享核心实现及自动化测试完成；原生与宿主集成待验收。三端完成度不据此提升。

## 交付与接口

- `packages/foundation-core/src/index.ts`：`ModuleScope`、`initialize`、`TypedEventBus`。
- `packages/foundation-sdk/src/index.ts`：`FoundationClient`、调用 envelope、协议版本与 capability 探测。
- 每个模块实例建立唯一 `sessionId` 的 `ModuleScope({moduleId,sessionId})`；该唯一性由宿主保证。
- `scope.run(work,{timeoutMs,signal})` 以 promise 产生一次终态，超时/取消向任务发送 AbortSignal；迟到结果不能改变已完成 promise。运行代码必须遵守 signal：JS 核心无法强制终止任意工作或撤回工作内部写入。
- `scope.add(release)` 注册幂等释放；`dispose()` 取消任务、释放所有资源并返回释放异常列表。一个释放失败不阻止其余释放。退出后注册资源立即释放。AbortController 为私有成员，调用方仅持有只读 signal，通过 dispose 退出，避免绕过资源释放。
- `initialize(tasks,scope)` 预检完整依赖图后按拓扑顺序串行执行。任务声明 `id/dependencies/required/timeoutMs/run(signal)`。依赖失败则跳过；必需失败或跳过使整体 blocked，可选失败使整体 degraded；独立恢复任务继续执行。返回 `{status:ready|degraded|blocked,tasks:{[id]:{status:succeeded|failed|skipped,error?}}}`。
- `TypedEventBus<Events>.subscribe(scope,event,listener)` 返回 unsubscribe，所属 scope 退出自动移除。emit 收集监听异常，不中断其他模块。
- `FoundationClient(scope,capabilities).call(capability,payload,transport,{timeoutMs,signal})` 封装协议 1 及 requestId/moduleId/sessionId；未知能力或协议拒绝调用。相同 scope 的多个 client 共用请求计数，sessionId 在宿主层必须唯一。transport 注入，未提供原生实现。

## 验证

Node v24.19.0 执行，10 项测试通过：

```sh
node --test packages/foundation-core/core.test.ts packages/foundation-sdk/sdk.test.ts
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck packages/foundation-core/src/index.ts packages/foundation-sdk/src/index.ts
```

覆盖图预检无副作用、依赖失败及恢复任务、超时取消与迟到完成、预取消、重复释放与释放异常、事件隔离、能力拒绝与关联字段、退出取消未完成调用、启动后的外部取消与迟到拒绝、同一 scope 多 client 请求 ID 去重。严格 TypeScript 检查通过。

## 待集成与边界

1. 宿主初始化状态页根据 blocked/degraded 提供恢复入口；此处无 UI 和自动重试策略。
2. App、页面、模块生命周期仍需 Android/iOS/HarmonyOS adapter；原生重载前调用对应 scope.dispose。
3. transport 需要原生实现、输入输出 schema 校验、能力注册来源和错误映射；当前 capability 是显式声明的协议支持列表，并非原生运行证据或安全沙箱。
4. 没有自动后台持续执行、进程恢复、持久化健康记录、SDK semver range 协商及原生权限实现。
5. 包直接导出 TS 供现有 RN/Node24 消费，未制作独立 npm 发布产物。

## 首轮 review 修订

已将 controller 改为 private，补充运行中外部取消/迟到拒绝及跨 client ID 用例；使用 apps/mobile 安装的 Prettier 格式化两个包的 TS 源及测试。10 项测试与严格 tsc 复测通过。宿主 CoreDiagnostics 已由主 agent 接入，但 host-diagnostics 不代表实际原生 transport。
