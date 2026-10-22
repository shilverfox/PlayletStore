# Config API · C29 / B9-12

完全可自部署的 Node24 + SQLite 配置控制面，默认127.0.0.1:9800。没有托管服务/商业SDK/新npm依赖。共享schema/client在`packages/foundation-config`。C30二进制升级政策不属于本服务。

## 启动与密钥

固定验证runtime：Node24.19.0。准备P-256 PKCS8 PEM私钥、32—256字节portable Bearer bootstrap token，分别写服务UID可读的0600常规文件（拒绝symlink）。配置参照`config.example.json`；路径相对配置文件解析，不把secret写入配置JSON。

```sh
CONFIG_API_CONFIG_FILE=/secure/config.json node services/config-api/server.mjs
# 可覆盖 PORT=9800 BIND_HOST=127.0.0.1；公网应在本地反向代理上终止TLS
```

程序入口`createConfigService({dataDirectory,bootstrapToken,signingPrivateKey,signingKeyId,now?,maxTtlMs?,maxCredentialTtlMs?})`返回`{server,close}`。单目录实例用独立SQLite EXCLUSIVE锁；第二实例拒绝，关闭释放，进程死亡由OS释放。数据SQLite WAL + synchronous=FULL；多机共享网络文件系统/多副本不是支持的部署方式。配置、密钥错误只输出固定消息，监听日志只含端口。

Dockerfile从仓库根构建，非root用户，挂载只读`/config`及持久`dataDirectory`，UID1000须可读secret、可写data。镜像版本24.19.0已固定但发行还需digest。本环境daemon不可达，本轮没有Docker build/deploy/TLS生产证据。

## 信任与数据

app可声明多个channel及platform/runtime target；每个target有不可变声明：features的boolean/有限number/固定枚举string默认值与范围，受管modules及protectedModules。未知feature、表达式、对象、任意新URL、额外控制字段拒绝；string只能取注册且宿主编译认可的固定枚举值。`foundation-*`及host/recovery标识自动保护，SDK的endpoints/trustedKeys/capabilities/runtime/内部能力等字段名不允许充当feature。远程config不会执行JS或改宿主安全端点。宿主必须使用可信编译声明，不能从此服务动态“学习”允许的schema。

配置身份为(appId,environment,channel,platform,runtimeId)，revision从1单调增长，历史不可变。rollback复制同target旧内容但以当前revision+1重新发布并获得新的有效期/审计，不回退指针revision。POST只允许已注册target，所有配置含完整默认features；kill只允许登记业务module，模式固定`new-entry-and-next-restart`。阻断新入口立即生效；已加载代码在安全重载/下次启动生效，离线不保证立即撤销。

GET current用**实际scope credential**的audienceId生成P256/SHA256 DER-base64签名响应，audience不是query/body自报。宿主派生audienceId应包含app/environment/account授权身份（推荐其SHA256），不写裸用户名。签名payload包含scope+audience/declarationSha256/revision/issuedAt/expiresAt/config；declarationSha256绑定完整不可变target声明，客户端必须与编译声明摘要一致；expiresAt=min(policy expiry,credential expiry)。角色、secret和raw bearer不进入响应/日志/审计。

Node APIs依据[Node24.19.0 SQLite](https://nodejs.org/download/release/v24.19.0/docs/api/sqlite.html)和[Crypto](https://nodejs.org/download/release/v24.19.0/docs/api/crypto.html#cryptosignalgorithm-data-key-callback)官方文档，2026-10-14核验。该版本node:sqlite的官方稳定性标注为release candidate；本轮使用固定runtime测试，不把它描述为已完成生产环境认证。

## HTTP contract v1

所有请求`Authorization: Bearer ...`；POST使用application/json、UTF8≤64KiB、禁止压缩body。环境固定development/staging/production。以下`S=/v1/apps/:app/environments/:env/channels/:channel`。拒绝重复/额外query，不接受URL token。

| Method/path | 权限 | 输入/输出 |
| --- | --- | --- |
| GET `/health` | 无 | service/status/storage/schemaVersion，无secret |
| GET `/v1/apps` | bootstrap | 最多200个app摘要 |
| POST `/v1/apps` | bootstrap | `{appId,channels,targets:[{platform,runtimeId,declaration}]}`；app与target不可覆盖 |
| GET `/v1/apps/:app/targets?platform=...&runtimeId=...` | bootstrap | exact `{appId,platform,runtimeId,declaration}`；app缺失与target缺失分别404，只读不追加审计 |
| POST `/v1/apps/:app/targets` | bootstrap | `{platform,runtimeId,declaration}`新增不同runtime；既存target409 |
| POST `S/credentials` | bootstrap或credentials | `{role,ttlMs,audienceId,permissions?}`；token仅创建当次返回 |
| GET `S/credentials` | credentials | 最多200个无token/hash记录 |
| DELETE `S/credentials/:id` | credentials | `{}`，撤销后后续请求401 |
| POST `S/configs` | write | `{platform,runtimeId,expectedRevision,ttlMs,features,disabledModules}`→新revision完整config |
| POST `S/configs/rollback` | write | `{platform,runtimeId,expectedRevision,sourceRevision,ttlMs}`→新revision |
| GET `S/configs/current?platform=...&runtimeId=...` | read；禁止bootstrap | signed envelope；未发布404，policy过期410 |
| GET `S/configs/history?platform=...&runtimeId=...` | history | 最多200条历史，无签名secret |
| GET `S/audit` | audit | 最新200个事务审计，不含token/hash |

角色：admin=read/write/history/credentials/audit；publisher=read/write/history；reader=read/history；client=read。permissions可收窄，issuer不能签发超出自身scope、permissions或expiry的凭证。凭证单app/env/channel/audience，无wildcard，TTL1秒—24小时（maxCredentialTtlMs可再收窄）。Bootstrap只做setup和有限TTL凭证管理，**不能发布配置**；真正writer也必须使用限期scope credential。config TTL1秒—24小时（maxTtlMs可收窄）。认证在读body前及写事务内重复检查，慢body期间到期/撤销不能提交。策略、指针与审计同事务提交；CAS竞争只有一个成功，其余409。

准确target查询只接受各一次platform/runtimeId，不接受额外query、非空body或transfer-encoding；普通scope凭证无权查询。重复发布先核scope及沿既有validator规范化后的完整声明，一致时复用；仅准确target-not-found可补建，已有tuple的POST仍409，不会覆盖声明。见[管理器重复发布验收](../../docs/tasks/b15b-generic-module-host-c-target-reuse-root-validation.md)。

示例声明与发布：

```json
{
  "appId":"playletstore",
  "channels":["internal","beta"],
  "targets":[{
    "platform":"android","runtimeId":"android-compiled-runtime-v1",
    "declaration":{
      "features":{"newHome":{"type":"boolean","default":false}},
      "modules":["demo-a","demo-b","host-recovery"],
      "protectedModules":["host-recovery"]
    }
  }]
}
```

```json
{"platform":"android","runtimeId":"android-compiled-runtime-v1","expectedRevision":0,"ttlMs":3600000,"features":{"newHome":true},"disabledModules":["demo-a"]}
```

## 运维与边界

历史、审计和凭证目前不自动GC；列表最多200，尚无cursor，不能据此宣称长期无人值守容量已交付。生产部署须补保留期、容量告警、速率限制和TLS；配置body已有64KiB限制、headersTimeout15秒/requestTimeout30秒/keepAlive5秒。备份停止writer并关闭服务后复制整个data目录（含WAL/SHM如存在）、不可变声明、配置与独立secret备份；恢复要保持revision高水位，旧DB备份的低revision会被已有客户端拒绝。不要只拷运行中的主SQLite文件。

签名轮换先把新keyId/publicKey加入可信宿主重叠集合，再切服务signingPrivateKeyFile/keyId；保留旧cache验签所需公钥到迁移完成。凭证轮换签发同scope/audience新token，验证真实GET/POST后撤销旧凭证；已离线缓存不能感知立即撤销，expiresAt受credential expiry限制。Bootstrap文件轮换需重启服务。失效缓存/密钥不能降级unsigned配置或明文秘密。

测试：Node24 `node --test services/config-api/*.test.mjs packages/foundation-config/*.test.ts`。真实socket/SQLite/OS目录锁、服务close/reopen及CLI进程重启，权限/期限/撤销/受保护模块/CAS/rollback/audit、P256签名与CLI0600约束均覆盖；客户端注入Node crypto/主机FS，非native设备验收。
