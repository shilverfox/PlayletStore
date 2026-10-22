# C29 / B9-12、B9-13 原生配置接线准备

核验日期：2026-10-14。当前完成 host 可接的 NativeConfigStore 和真实 Node24/SQLite 签名诊断服务。没有修改 RootHostContext、Bootstrap、ReleaseHost、原生包或统一 verifier；Android/iOS 的原生 seal、冷启动、路由/组合新 launch 门禁与 Recovery 映射由 Root 接线验收。本文主机测试不是双端设备证据，C30 升级 policy 不属于本包。

## 冻结 binding

从 `packages/foundation-config/src/native-storage.ts` 导入 `createNativeConfigStore(files, options)`：

- `files.acquireModuleLock(name, timeoutMs) -> Promise<string>`、`releaseModuleLock(token) -> Promise<void>`、`readText(path) -> Promise<string|null>`、`writeTextAtomic(path,text) -> Promise<void>` 直接复用 FoundationFiles。原生返回 null/undefined 的 void 结果可接受，其它协议结果拒绝。
- `options.integrity` 是已有 ConfigIntegrity：`seal(scopeKey,body)`、`verify(scopeKey,body,seal)`。必须使用真实 NativeIntegrity：为每个 scopeKey 调用 `createNativeIntegrity(nativeSecurity,scopeKey)`，再对 body seal/verify。key 不从 RN、fixture 或日志提供。
- 必需 `installationId` 是可信 AppInfo 的 32 lowercase hex 随机安装身份；必需 `enrollment:{isEnrolled(scopeKey,installationId):Promise<boolean>,enroll(scopeKey,installationId):Promise<void>}` 是 Root 注入的 NativeSecurity secureStore provider，没有磁盘/unsigned KV fallback。marker namespace/key 必须绑定完整 scopeKey **和** installationId，可用 SHA256(canonical `{domain:'foundation-config-enrollment-v1',scopeKey,installationId}`) 作 secure key，隔离 iOS Keychain 卸载残留。provider 必须拒绝损坏/协议不符，读取失败不能当 false。
- `scopeKey?` 可以预 pin；不提供时首个 read/CAS 的严格 64 lowercase hex key pin 实例，后续换 scope 拒绝。key 由现有 client 计算：SHA256(canonical `{domain:'foundation-config-v1',scope,declarationSha256}`)，scope 含 app/environment/channel/platform/实际 runtimeId/audience；不是裸 username hash。
- `lockTimeoutMs` 默认 10000，1—60000；`operationTimeoutMs` 默认 15000，1—60000；`maxConcurrent` 默认 8，1—64；`maxBytes` 默认 262144，1—1048576。body 本身另限 65536 UTF8 bytes，拒绝未配对 surrogate。输出 body+seal JSON 原子写入。
- `read(key,signal)` 和 `compareAndSwap(key,expectedVersion,next,signal)` 每个操作均持 OS 锁 `cfg-<scopeSHA前60字符>`（64 字符），文件为 `pointers/configs/<完整scopeSHA>.json`。只验证摘要形状，不自行重新推导 scope；client 必须仍逐次验证完整 scope/compiled declaration/原始 P256 签名。
- 旧记录在锁内先验 seal/shape/version，再检查 CAS expectedVersion，故 stale CAS 也不能绕过坏 seal。next 必须 version=expected+1，maxRevision 不降低，kills 与原 signed config 一致；同实例还拒绝文件丢失/版本或 revision 降低。缓存坏时不覆盖、不 fallback unsigned KV。
- `dispose()` 关闭实例、取消等待者，并等待全部物理原生操作最终释放锁。release 错误可由操作及 dispose 观察，不能报告成功。

```ts
const integrity = {
  seal: (key: string, body: string) =>
    createNativeIntegrity(nativeSecurity, key).seal(body),
  verify: (key: string, body: string, tag: string) =>
    createNativeIntegrity(nativeSecurity, key).verify(body, tag),
};
const store = createNativeConfigStore(nativeFiles, {
  integrity,
  installationId: hostAppInfo.installationId,
  enrollment: secureEnrollmentProvider, // namespace includes scopeKey AND installationId
});
const client = await createConfigClient({
  ...trustedOptions,
  integrity,
  store,
});
// 换账户/环境：先取消 factory/refresh；client.dispose()；await store.dispose()。
```

取消与 timeout 是调用者的逻辑终止。NativeFiles 的已发出 atomic write 无撤销 API：若提交已开始，取消后可能仍完成一次 sealed 提交，旧实例不会再激活/通知该结果。锁保持到物理 read/verify/write 终结，迟到 acquire 的合法 token 也在 finally 释放，不能提前放锁允许另一个 writer 重叠。底层 NativeFiles/native integrity 仍须有界；JS 不能回收永不返回的原生调用。

持久边界：每次 read/CAS 在 OS 锁内读取 secure enrollment。read null + enrolled 必须 failclosed；有文件但未 enrolled 同样拒绝（需要显式迁移，不盲目认领旧缓存）。首次 CAS 验 next 与 CAS 版本后先 enroll、确认 marker 可读，然后才 writeAtomic。因 secureStore 与文件系统没有跨存储原子事务，登记后/文件提交前崩溃、取消、磁盘失败会留下 marker + 缺失文件，后续重启保持关闭并需要 Root 受信 Recovery 流程；不能把 marker 自动删除或缓存清空作为解 kill。

HMAC 能拒绝修改/跨 scope 移植，secure enrollment 能发现同一安装已使用 scope 的文件丢失；两者都不能在全新进程独立识别“整个旧合法 sealed 备份被重放”。marker 不宣称硬件单调计数器或 revision 水位。同实例水位下降拒绝已实现；完整合法备份回放/系统 rollback 的跨进程高水位恢复仍需运维/Root查询可信更高 revision 及受信恢复策略，不能用 Node 的测试 marker 宣称 Android Keystore/iOS Keychain 持久门禁通过。

## 实际诊断工具

使用 Node 24.19.0，无新 npm 依赖，启动服务：

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node packages/tooling/config-diagnostic-server.mjs serve
```

只绑定 `127.0.0.1:9800` config-api 和 `127.0.0.1:9801` provision。9801 仅 GET `/provision`，拒绝 query、POST、非 loopback 来源，响应 no-store，返回 `{token,expiresAt,audienceId}`。每次动态签发 10 分钟 client role（只 read）凭证，不返回 admin/私钥。不能部署或对生产暴露此 provision；同机进程可获得 synthetic 测试身份，属于显式内部诊断限制。Android emulator 由 Root 通过其既有 adb reverse 接线，工具不自行操作设备/其它端口。

启动从当前 `installationFixture.json` 读取 android/ios（及存在时 harmony）完整 runtimeId，必须是 `<platform>:sha256:<64hex>`。C29 schema/service 只为 runtime 单独允许这三种 ABI 格式，普通 app/channel/module/audience identifier 约束保持不变；legacy 简单测试 runtime 字符串继续兼容，URL、控制字符、未知平台和超长 runtime 拒绝。

immutable compiled declaration：features `diagnosticBanner:boolean(default false)`、`density:enum normal/compact(default normal)`；modules `demo_a`、`demo_b`、`host-recovery`；protected `host-recovery`。首个有效配置开 diagnosticBanner、normal、无业务 kill；初次初始化配置 revision=1，后续不重置 revision。启动若已有未过期 policy 则原样保留，过期 policy 保留 features/kill 内容并 CAS 发布更高 revision。ABI 更新添加不可变 target，声明变化明确要求迁移，不覆盖。保护模块永远不得由远端 kill 或过期策略删除；Root 若尚未注册该 ID，应映射到内置 Recovery。

`artifacts/config-diagnostic/` 0700，`bootstrap-token`、`signing-key.pem`、`declaration.json`、`access.json` 0600，SQLite 在其 `data` 内保留跨重启。符号链接/过宽 secret 文件权限拒绝。重启复用签名私钥/SQLite，撤销上次 admin access 再发有限 24 小时 admin；所有 policy 写入仍经普通有界 admin、CAS、审计 API。raw token/private key 不输出日志、不写公开 fixture、不进入 APK。可用 `FOUNDATION_CONFIG_DIAGNOSTIC_DIRECTORY` 指定私有测试目录，不改变 loopback 默认端口。

公开 `apps/mobile/src/foundation/configFixture.json` 默认 `enabled:false`、publicKeys 空。仅显式 serve 写 enabled true + SPKI DER base64 公钥、scope、compiled declaration、runtimeIds、origin/provisionUrl；无 secret。Root 必须另以 internal host capability 拦截，production 始终注入安全 credential provider、编译信任与真实账户 audience，不可把固定 `foundation-config-synthetic-v1` 当生产账户授权。

实际操作命令（只使用本工具私有 access，通过 HTTP configs history→CAS 发布）：

```sh
node packages/tooling/config-diagnostic-server.mjs disable demo_a --platform android
node packages/tooling/config-diagnostic-server.mjs restore demo_a --platform all
node packages/tooling/config-diagnostic-server.mjs renew demo_a --platform ios --ttl-ms 1000
```

每个 platform 原子 CAS；all 是逐平台操作，非跨平台事务，中途冲突应明确失败并检查各 revision 再重试。命令仅输出 platform/revision/disabledModules。TTL 可 1000—86400000；renew 保留 kill，供 expiry 验收。重复 disable/restore 仍是审计新 revision，不修改原历史。SIGUSR2 关闭本工具两个 HTTP listeners 供离线验收，SIGUSR1 恢复，保留 SQLite/私钥；SIGTERM/SIGINT 关闭。短期凭证失效需重新 provision，policy 过期则经 renew 更高 revision。诊断数据库有限 TTL 凭证仍保留审计行；长跑需清理整套诊断数据或运维归档，不能宣称 production credential GC 已实现。

## 主机验证与剩余原生门禁

2026-10-14 Node24 主机回归 28 项：既有真实 service/client 14，新增 Native adapter 10、runtime 格式 1、fixture HTTP/实际 CLI 3。所有测试使用临时目录及临时空闲端口；未启动工作区常驻 9800/9801、未写设备、公开 fixture仍默认 false。

```sh
node --test services/config-api/service.test.mjs packages/foundation-config/*.test.ts packages/tooling/config-diagnostic-server.test.mjs
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.json
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.tests.json
```

- Native adapter：真实宿主 FS atomic rename、POSIX `flock`（Python helper）独立 Node 进程竞争只有一个 zero-version CAS 成功，持久重开；坏旧 seal 在 expectedVersion 不匹配时也拒绝；写失败保旧字节；scope/版本/字节/UTF8 拒绝；迟到锁取消、write 中取消仍持锁、timeout 迟到释放、同实例 rollback/文件丢失；登记后重开删文件 failclosed、首次写失败前已登记、安装变化隔离、登记取消不落文件。测试 enrollment 是主机 FS 模拟 secure provider，验证注入边界而非硬件安全存储。HMAC 使用测试 key，仅验证 adapter 合同，非 Android Keystore/iOS Keychain 证据。
- Fixture：当前 Android/iOS installation ABI→真实 SQLite publish→实际 P256 client verifier→有效 config；client credential 写入 403、audience 混淆 failclosed；公钥 JSON 无 token/private key；私有文件权限；disable/restore 真实 HTTP CAS、同签名身份重启不丢 revision/kill，过期重启续发更高 revision；offline/online listener 行为；spawn 实际 CLI 并检查无 token 输出。
- Root 剩余门禁：Android/iOS release build 的 compiled trust、secure seal + installation-bound secure enrollment、原生 OS 锁取消/强杀/冷启动缓存；A→B/account/environment runtime 身份混淆；原 signed signature/tamper/高水位/expiry 在真实存储上的拒绝；disable 后新路由和新组合 launch 被挡，已运行模块遵循 new-entry-and-next-restart，不任意卸载；离线 valid/expired、restore higher revision、protected Recovery 永远可达。Harmony 实际 host/evidence 单独待验，不能用 Node 测试代替。
