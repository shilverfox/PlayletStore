# C29 · B9-12 / B9-13 可信远程配置

日期：2026-10-14。开发：platform_ops；整合/设备验收：root。范围为可信声明式feature与模块停用，独占`services/config-api/**`、`packages/foundation-config/**`和本报告。未改release-api、现有SDK、app、统一verifier、总看板/goal；C30 binary升级policy留下一批。

## 本批交付

- `services/config-api`：Node24/SQLite自部署HTTP/CLI，默认9800；app/channel及不可变platform/runtime声明，有限TTL权限凭证，CAS发布/历史/审计/rollback新revision，P256签名的credential-audience响应。
- `packages/foundation-config`：无Node/RN依赖的严格TS策略/client与共享schema。固定可信scope/声明/key IDs，注入digest/verifier/integrity/atomicStore/transport；完整签名检查、high-water mark、sealed kill latches、last-good恢复、过期与坏配置策略、deadline/取消/订阅/dispose。
- 可执行CLI、config example、非root Dockerfile与[服务说明](../../services/config-api/README.md)、[客户端说明](../../packages/foundation-config/README.md)。没有新增npm依赖或商业托管服务。

服务使用Node24.19.0 `DatabaseSync`和`crypto.sign/verify`；依据[固定版本SQLite官方文档](https://nodejs.org/download/release/v24.19.0/docs/api/sqlite.html)、[Crypto官方文档](https://nodejs.org/download/release/v24.19.0/docs/api/crypto.html#cryptosignalgorithm-data-key-callback)，2026-10-14核验。官方SQLite在该版本标注release candidate；本轮固定runtime实测，不称它已完成生产发行认证。

## 冻结协议和可信边界

签名payload固定：

```ts
{
  schemaVersion:1,
  appId, environment, channel, platform, runtimeId, audienceId,
  declarationSha256,
  revision, issuedAt, expiresAt,
  config:{features,disabledModules,disableMode:'new-entry-and-next-restart'}
}
// envelope: {payload,signature:{algorithm:'ecdsa-p256-sha256',keyId,value}}
```

P-256/SHA256、DER ASN.1标准base64签名，payload规范JSON排序，未知字段拒绝。keyId只选择编译可信key集合，响应不能带新公钥定义信任。完整scope包括credential绑定的audienceId：由宿主派生app/environment/account授权身份的opaque ID，不能由query覆盖，不能只用裸用户名。

declarationSha256是不可变target声明的canonical SHA256；客户端用编译声明单独digest后严格相等。features只允许已声明boolean、有限number范围、固定enum string与默认值；modules/protectedModules也包含在声明身份，不能“相同feature schema、不同module清单”默默放行。签名或服务端声明不能扩展客户端编译允许能力，不接受JS/表达式/对象/任意URL覆盖/SDK端点与trustedKeys等控制字段。foundation-*与host/recovery入口自动保护。服务新增host runtime必须注册新不可变target，不能编辑旧target。

revision按(app/env/channel/platform/runtime)从1单调上升。CAS写入expectedRevision；rollback是旧内容复制到revision+1，重新issuedAt/expiry并同事务审计。当前服务GET使用该credential的audience和min(policy expiry,credential expiry)签名交付；相同policy revision可在credential续期时重新交付，但不改变原config/issuedAt，也不延长policy的固有期限。

配置kill的新入口立即阻断，已运行代码在安全重载或下次启动生效；不是任意JS卸载/安全沙箱。离线不能保证立刻收到远端kill。新的有效更高revision才能改变已有可信kill内容；过期时额外关闭所有受管业务入口，恢复页始终可用。

## HTTP接线与服务部署

固定端口9800，`CONFIG_API_CONFIG_FILE=/secure/config.json node services/config-api/server.mjs`。secret独立0600文件、拒绝symlink，配置相对路径解析，公网TLS由本地反向代理终止。bootstrap只做app/target setup和有限TTL凭证管理，**不能发布config**，writer必须使用scope publisher/admin。凭证只能一个app/env/channel/audience，TTL1秒—24小时且不超过issuer权限/expiry；配置TTL也是1秒—24小时，可用max参数收窄。所有response no-store，无secret日志。

`S=/v1/apps/:app/environments/:env/channels/:channel`：

- POST `/v1/apps`：bootstrap，`{appId,channels,targets:[{platform,runtimeId,declaration}]}`。
- POST `/v1/apps/:app/targets`：bootstrap，新target不可覆盖旧target。
- POST/GET `S/credentials`、DELETE `S/credentials/:id`：权限credentials；token仅创建当次返回；权限不得扩张。
- POST `S/configs`：write，`{platform,runtimeId,expectedRevision,ttlMs,features,disabledModules}`。
- POST `S/configs/rollback`：write，`{platform,runtimeId,expectedRevision,sourceRevision,ttlMs}`。
- GET `S/configs/current?platform=...&runtimeId=...`：read，signed envelope，禁止bootstrap；unknown/duplicate/query-audience拒绝。
- GET `S/configs/history?platform=...&runtimeId=...`：history；GET `S/audit`：audit；列表最多200，尚无cursor。

单数据目录SQLite独占锁，第二实例明确拒绝；WAL+FULL同步，policy/pointer/audit同事务提交。请求body最大64KiB，header15秒/请求30秒/keepAlive5秒；body读取前及commit事务内重查credential liveness。CLI进程重启持久恢复、secret权限不合格启动拒绝已测试。Dockerfile存在，本机daemon不可达，未build/deploy镜像；真实容器/TLS/限流/保留期/告警/备份恢复属于C35整合门禁。

## Root客户端接线建议

```ts
const client = await createConfigClient({
  scope: {appId,environment,channel,platform,runtimeId,audienceId},
  declaration: compiledDeclaration,
  trustedKeyIds: compiledConfigKeyIds,
  digest: nativeDigest,
  verifier: trustedNativeP256Verifier,
  integrity: {
    seal: (key,body) => native.seal(key,body),
    verify: (key,body,tag) => native.verifySeal(key,body,tag),
  },
  store: sealedAtomicConfigStore,
  transport: ({scope,signal}) => fetchFromCompiledConfigOrigin(scope,signal),
  signal: hostAccountScope.signal,
});
await client.refresh({signal: hostAccountScope.signal});
client.isModuleEnabled(moduleId); // 新路由 / 新launch必须检查
client.snapshot();
const remove = client.subscribe(snapshot => reconcileModuleEntrances(snapshot));
remove();client.dispose();
```

返回`scopeKey/snapshot/isModuleEnabled/subscribe/refresh/dispose`；snapshot只有scope/status/revision/features/disabledModules/expiresAt。默认timeout10秒，可1—60000；maxTtl默认24小时，可1—86400000。过期timer触发订阅，入口/snapshot同时检查真实时钟。账户/环境切换取消旧factory及refresh、dispose旧client、创建新固定scope；不能只改token或修改scope字段。Root将router、组合Runtime的新launch和恢复入口接策略，已运行模块撤销走现有安全realm重启契约。

服务签名verifier可以包装existing NativeSignatureVerifier；服务origin和授权头从可信编译配置/宿主provider来，不从feature读取。签名payload的audience必须等于宿主授权身份。Root需要把nativeDigest/verify/NativeIntegrity/OS CAS具体实例注入并复验，不使用测试Node HMAC adapter替代真存储。

## 持久完整性和过期策略

scopeKey=SHA256(canonical `{domain:'foundation-config-v1',scope,declarationSha256}`)，绑定app/env/channel/platform/runtime/audience及编译声明。存储仅交付`{body,seal}`，body内schemaVersion/scopeKey/version/maxRevision/原signed envelope/kills整体受native完整性seal保护。每次读取cached record先verify seal、再重验原签名/key/context/声明/TTL；version与maxRevision/kill不能依赖unsignedJSON。

store必须真实OS/process lock内CAS，body+seal一起原子提交。read只有真正首次使用才能返回null；已经使用的记录丢失、坏seal、密钥失效必须报错。可复用既有Files CAS wrapper，将外层revision映射body.version，读时只返回body/seal。native HMAC key不出桥接；接口只拿tag。Root必须验强杀/重启/竞争/坏文件/密钥丢失。

| 场景 | feature结果 | module入口 |
| --- | --- | --- |
| 首次无可信配置 | 编译默认 | 所有受管业务关闭，protected允许 |
| 未过期last-good，网络不可达 | cached last-good | 可信kill继续阻断 |
| 新响应签名/schema/scope/声明/revision拒绝 | 编译默认，不写坏记录 | 保留最后可信kill |
| 配置或credential交付期限到期 | 编译默认 | 所有受管业务关闭，水位/kill保留 |
| 缓存MAC/原签名/存储故障 | storage-error/default | 所有受管业务关闭，protected允许 |
| 更高有效配置明确解除 | 新可信features | 新kill集合；rollback也必须新revision |

HMAC不是硬件单调counter：新进程无法只凭HMAC识别**整个合法旧sealed备份的恶意重放**。native storage合同需保护状态不回退、已用scope不伪装新装，并在恢复时保持高水位/与可信当前服务核对；Node测试不证明系统级抗回滚。相同实例已检验缓存水位消失/下降拒绝；正常冷启从完整sealed水位恢复并拒绝在线旧revision。系统时钟由宿主可靠提供，签名不自动抵御恶意wallclock回退。异常缓存不自动覆盖为unsigned，也不以随机新namespace躲过旧水位。

## 本轮验证与未验收门禁

2026-10-14，Node24.19.0 **14/14通过**，源码+测试strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes/noUnused检查通过，Prettier完成。命令：

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test services/config-api/*.test.mjs packages/foundation-config/*.test.ts
apps/mobile/node_modules/.bin/tsc -p packages/foundation-config/tsconfig.tests.json
```

证据边界：5项服务测试含真实HTTP/SQLite/文件目录锁、CAS/rollback/audit、app/env/channel/权限/audience、过期/撤销、streamed body期间到期、CLI0600约束及真实CLI子进程停止→重启→读取同revision/P256验签；9项client测试用实际Node P256/HMAC、主机FS sealed record与HTTP，再注入tamper/stale/声明错配/迟到/超时/取消/竞争等反例。Node FS store是有界测试adapter，不冒充native OS锁/CAS/Keystore/HUKS运行。

本批不修改统一verifier，所以14项尚未加入根统一计数；root按独立suite汇总后再更新看板。没有客户端/native UI运行、三端原生MAC/CAS/冷启、router/Runtime kill门禁、生产authprovider、真实TLS容器或运维恢复证据。C29整项仍须root逐一完成新入口禁用/B正常/protected恢复、旧realm安全撤销、过期离线、A→B账户/环境隔离与原生坏存储恢复门禁，不能以本服务/策略实现标三端全交付。
