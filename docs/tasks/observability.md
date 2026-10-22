# C31 统一日志与本地诊断共享核心

本批实现 `packages/foundation-observability`，提供纯 TypeScript 日志/业务事件队列、脱敏、采样、持久化与上传协议。C31 仍需宿主接入与原生持久适配；C32 崩溃/性能采集、符号定位及自部署接收服务未由本包实现。

## 接入契约

`await Observability.create({context, storage, sink, id, owner?, ...limits})`：

- `context` 为 appId、hostVersion、runtimeId、releaseId、buildId，全部必需。必须是公共制品标识，不得塞入用户标识或凭证。
- `storage.read(): Promise<string|null>` 与 `writeAtomic(serialized): Promise<void>`。宿主负责受控私有文件、原子替换、磁盘配额与持久性；一个存储文件只能有一个活跃实例，跨进程/多实例互斥由 adapter 提供。本包不冒充 native 存储实现。
- `sink.send({schemaVersion:1,id,entries}, signal): Promise<{ack:string}>`。接收端必须按批次 id 幂等处理并返回完全一致的 ack。网络/鉴权和可信自部署端点由宿主 adapter 提供，不能把任意 URL 作为调用参数。
- `id()` 必须跨重启唯一，建议随机 UUID；实例内检测当前队列/批次重复。`now` 默认 Date.now，`random` 默认 Math.random，可注入测试。
- `owner?: ModuleScope` 退出会 dispose 并取消上传，队列保留等待下一实例恢复。

方法：

- `record({level,event,moduleId?,sessionId?,requestId?,data?})` 返回 `{status:'accepted'|'sampled'|'capacity',evicted}`。accepted 表示 atomic write 已成功；数据非法/持久失败明确 reject。
- `flush()` 单在途，返回 acked/empty/retained；批次建立的持久失败明确 reject。失败和错误 ack 保留；成功 ack 且删除持久成功后才移除。没有自动重试定时器，宿主按网络恢复/退避策略调用。
- `clearAccount()` 在注销/切换前等待完成。立即递增代次、取消旧上传、阻止新日志进入；串行原子清空。清理失败继续拒绝 record/flush，必须重试成功后再启用。已经到达服务端的数据无法通过本地取消撤回，服务端用户删除另行处理。
- `snapshot()` 返回事件数、当前字节数、pendingBatch 和 closed；`diagnostics(limit=20)` 返回脱敏队列的分离副本，不能修改内部数据。
- `dispose()` 幂等，终止后拒绝新记录/上传；持久化 adapter 本身不支持中断，已经开始的原子写等待完成。dispose 不等于账户数据删除。

## 容量与关键事件

默认 256 个事件、总 JSON 262144 字节、单事件 8192 字节、每批 32 条、上传超时 15 秒，采样率 1。可配置范围：事件数最多 10000，总字节最多 16 MiB，超时最多 120 秒。队列总容量计算包含批次持久元数据的预留，不会因队列填满无法建立上传批次。

critical 从不采样，也不自动淘汰。空间不足优先移除最旧非 critical 且不属于在途批次的事件；没有可移除事件时返回 capacity。调用方必须处理 critical 的 capacity/reject 并用受控原生兜底告警，不能把返回值丢弃。有限存储无法无条件保证无限 critical 保留。

超时触发 AbortSignal 并返回 retained。若 sink 无视取消且永远不返回，后续 flush 仍返回 retained，禁止同时发第二个上传；必须修复/重建底层 transport。这样不会以取消超时为由制造无限后台请求。

## 脱敏边界

`data` 任意字符串全部变成 `[REDACTED]`，包括 URL、query、fragment、路径、授权头和自由错误 message；不保留 URL origin/path，因为其中也可能携带信息。保留有限数值、布尔、null、数组与普通对象结构。敏感字段名命中 authorization/cookie/token/password/secret/credential/header/email/phone/account/user 时整字段替换，包括嵌套对象。

事件名和关联 ID 仅接受有界公共标识格式。字段键只接受有界字母数字及点/下划线/连字符。调用方只能用稳定 schema 字段名，不能把用户数据写成 key、event 或关联 ID。本包不推测某个随机字符串是否凭证，所以不提供自由字符串白名单。

循环、超过 8 层、512 节点、对象 64 字段、数组 128 项、总字符串 32768 字符、非有限数值、getter/accessor、Date/Error/自定义对象拒绝整事件；不触发 getter。生产者应提前抽取错误码与数值耗时，不能直接提交 Error 或 HTTP 对象。恢复磁盘队列时重新验证 schema、容量和脱敏，不上传不可信损坏记录。

## 故障验证

`node --test packages/foundation-observability/observability.test.ts`：13 项，包括真实临时目录写入/rename、真实 HTTP 503 离线到恢复 ACK、实例重建维持批次 id、错 ACK、持久化失败、账户清理与迟到 ACK 竞争、清理失败阻止重新使用、scope 退出、超时无视取消防重叠、关键事件和在途容量保护、脱敏及不可信输入。

严格 TypeScript：

```sh
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck --typeRoots apps/mobile/node_modules/@types --types node packages/foundation-observability/src/index.ts packages/foundation-observability/observability.test.ts
```

这些测试验证共享状态机与协议，不能代表 Android/iOS/鸿蒙原生日志、磁盘断电持久性、崩溃捕获或上报服务已经完成。

## NativeDiagnosticsStorage 适配（第六批补充）

新增 `src/native-storage.ts`，不静态导入 React Native。宿主注入 `NativeModules.FoundationFiles`，只用已有 `acquireModuleLock/releaseModuleLock/readText/writeTextAtomic`。

推荐调用 `createNativeObservability({...coreOptions,binding,storageOptions:{namespace:'host',onDisposeError}})`，返回 `{client,storage,dispose}`。`owner` 可放 coreOptions 或 storageOptions，工厂统一应用到两个对象；两个不同 owner 明确拒绝。owner 存在时必须提供 `onDisposeError`，让异步释放失败可见，handler 应只记录受控错误码且不能抛异常。显式 `await dispose()` 始终保留释放失败，不会报告成功。

独立 API 为 `await NativeDiagnosticsStorage.open(binding,{namespace,maxBytes?,lockTimeoutMs?,owner?,onDisposeError?})`。namespace 限制 1–40 位字母数字/下划线/连字符，路径固定 `pointers/observability/<namespace>.json`，锁名固定 `foundation-observe-<namespace>`；不接受任意文件路径。默认上限 256 KiB，可配至 native 文本接口上限 1 MiB，按 UTF-8 字节而非 JS 字符数检查，孤立 surrogate 明确拒绝。锁等待默认 30 秒、最多 60 秒。

open 获取真实排他锁后执行受限 read 验证，初始化 read/type/byte 校验失败立即 await release。工厂进一步负责核心 JSON/schema 恢复失败的释放；初始化失败与释放同时失败用 AggregateError 返回。业务必须使用工厂或在自己的初始化 catch 中 await storage.dispose，不能只构造 storage 后丢弃失败的 core。

实例整个生命周期持锁，同 namespace 不能存在第二个写入者。所有 read/write 排队；dispose 立即拒绝新操作，等待已受理的读写完成（包括失败），再释放锁。dispose Promise 幂等复用；原生 provider invalidate、锁 token 错误、write/release 不符合 void/null 协议均为失败。原生模块本身仍须在 invalidate/进程退出时释放 OS 锁；JS 无法代替原生失效通知与资源回收。

新增 7 项测试；全包 **20 项通过**，源代码和测试严格 tsc 通过。测试覆盖初始化失败清理、实际 UTF-8 字节、writer 与 dispose 并发、scope 在获取锁期间退出、异步释放失败传播及 native 协议错误。另复用 `NodeModuleStorage` 的 Python `fcntl` OS 锁及真实文件/原子写接口，把它转换为相同 binding，验证第二个实例确实阻塞到第一个 dispose 后才能读取已保存数据。此项是桌面真实 OS/磁盘证据，不能冒充 Android/iOS native runtime 验收。
