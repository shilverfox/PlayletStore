# B9-05 / C10 安全会话恢复与资源协调

新增独立入口 `packages/foundation-session/src/restoration.ts`。旧 `SessionManager` 保持原 API/无 TTL 兼容，本次 restore/TTL 保证仅适用于 `SecureSessionCoordinator`；没有把旧测试的无到期 token 宣称为生产安全恢复。

## 接线契约

```ts
const secret = createSecureSessionStore(existingSecureStore, 'session');
const session = new SecureSessionCoordinator({
  environment: 'production', store: secret,
  authProvider: productionAuthProvider,
  cleanup: { network, query, images, debug, storage: optionalStorageCleanup },
  timeoutMs: 5000,
});
await session.restore(); // 必须先读取持久 generation；之后才 switchAccount/logout
const unsubscribe = session.subscribe(publicIdentity => updateUI(publicIdentity));
```

提供 `read/snapshot`（仅公开身份）、`subscribe`（返回取消订阅）、`scope`、`isCurrent(generation)`、`getAuthorization`、`restore`、`switchAccount`、`refresh`、`logout`、`changeEnvironment(next, nextSecretStore)`、`dispose`。订阅只含 accountId/environment/generation/status，不含 token、refreshToken、原始异常。注销仍写无 credentials 的 secure tombstone，保留已提交 generation；不把敏感字段写入普通 KV。

AuthProvider 必须注入，没有默认证书/身份 mock 或 token 存在即登录降级。validate 收到 accountId/environment/credentials/signal，返回经服务器验证的仍有效 secrets 或 null（撤销）；refresh 返回新 secrets。默认恢复必须在线验证撤销和 TTL，不支持默认离线授权。secrets 为 accessToken、可选 refreshToken、expiresAt。新登录也验证 provider。所有授权在 TTL 后立即拒绝；到期 timer 取消旧 scope、清理并写匿名 tombstone；JS阻塞时 getAuthorization/isCurrent 同步检查绝对 TTL，不能借迟到 timer 越过有效期。

CleanupContext 含 previous、next、accountGeneration、signal。network/query/images/debug 为必需具名异步 hooks，storage可选；所有 hook 均尝试、有界等待，任一失败保持 error/无授权，不宣布新账户 ready。images 必须把同一 `accountGeneration` 接给原生图片 owner/generation，不能另起无关联计数器。Root 将绑定真实 QueryClient.cancel/remove、native image revoke、network scopes 和 debug关闭；本包不改这些业务包。环境切换通过 changeEnvironment 先成功 logout/清理旧环境，再 dispose 并返回新环境的匿名协调器，新协调器需 restore。

## 迟到 I/O 与能力边界

所有 secure read/write 都有默认5秒、最大120秒期限。未结束的底层调用无法被 Promise timeout 撤销；一旦超时或写入失败，同 store 进入 poisoned，后续操作和重开实例拒绝。不会超时后悄悄并发写入新账号，避免旧 write 迟到覆盖。并发 restore/refresh 单 flight，账户切换立即提升 generation、清内存授权、释放旧 ModuleScope；生产 provider 迟到结果不能恢复旧身份。scope hook 超时同样 poison，避免迟到清理删掉新身份资源。原始 provider 错误转换为固定代码，不带 token。

SecretSessionStore 必须显式 `coordination: 'single-process'` 并提供 read/write；缺能力拒绝。共享 WeakMap 对同一个 store 对象跨 coordinator 保持独占 owner、pending I/O 和 poison；createSecureSessionStore 对同 secureStore对象+key缓存 adapter。**这仅覆盖同一 JS realm 的对象身份**，NativeModules wrapper 换对象/新 realm/其它进程不在此保证内，宿主必须复用单例。

安全文件 record 保留已提交 generation，冷启读取后递增；进程内所有失效转换单调。崩溃前尚未提交的 generation 不保证跨重启继续增大。当前 Keychain/Keystore read/write provider 无原子 compare-generation，**跨 realm/process fencing、与 native image 持久 generation 对齐、并发 native writer、冷重启/reload矩阵仍需要 Root 实现带 CAS/fencing 的 secureStore 或 host epoch adapter**。本包没有用普通文件存token来冒充全局保证。

## 验证与验收范围

新增恢复专项10项，连同既有会话9项共19项：重新创建协调器恢复及在线校验、持久generation递增、事件去敏、restore/refresh合并、切账号拒迟到refresh、撤销/到期、自动TTL清理、所有hook尝试/失败关闭、未完成secure write超时及跨实例poison、secure adapter identity、退出取消restore、环境变化和清理等待。src/tests严格TypeScript检查通过。

这些是注入 secretStore/provider 与实际 JS 定时器/ModuleScope 的故障测试，不是 Keychain、Keystore 或 Harmony secure runtime 证据。Root 后续需接真实认证服务与三端安全存储，验收锁屏/密钥异常、进程死亡、跨runtime身份和各资源真实清理。C10不因共享层测试通过而整项完成。
