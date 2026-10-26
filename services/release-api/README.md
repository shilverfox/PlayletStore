# 自部署发布 API（contract v1）

运行基线：Node **24.19.0**，原生 `node:sqlite`（WAL、synchronous=FULL），blobstore 可选受控本地文件或私有 S3 兼容存储。运行依赖为精确版本 `@foundation/module-contracts@0.1.0-next.0`，没有商业托管服务依赖。每个 dataDirectory 同时只允许一个进程：独立 SQLite 连接持有 OS 文件锁，SIGKILL 后自动释放；其他进程打开相同目录失败。此实现适用于本地磁盘；不要把 SQLite 放在 NFS/共享容器网络卷或启动多个副本。

当前交付的是 C26/C27/C28 的服务 API 与 S3 provider/服务/CLI 接线。真实存储发行版兼容验收、反向代理/容器部署和三端消费者验收另行完成，不能据此把整项勾选为已交付。

## 启动

1. 安装锁定 Node，在仓库根运行 `npm ci --ignore-scripts`，使用根 `package-lock.json` 和 workspace 的公开 ModuleContracts 依赖。单独部署时安装相同精确版本的契约包，或使用下述 Dockerfile；不再维护服务目录的第二份锁文件。本轮按用户要求未运行测试。
2. 将 `release.example.json` 复制到服务外的受控 `/config/release.json`。配置 HTTPS `publicOrigin`，指定 dataDirectory，以及每个应用的模块签名公钥。信任公钥必须来自 CI/管理员可信配置，不能由上传请求携带。
3. 在配置目录生成至少 32 字符的随机 bootstrap token 文件（例如 `openssl rand -hex 32`），生成 P-256 release 私钥（`openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1`）。两个私密文件权限设为 0600，服务 UID 必须拥有读取权限。模块签名私钥由 CI 管理，服务只读取其公钥。
4. 启动：`RELEASE_CONFIG_FILE=/config/release.json node services/release-api/server.mjs`。默认监听 127.0.0.1:9500。`BIND_HOST`、`PORT`、`RELEASE_DATA_DIR` 可覆盖配置，`allowHttp:true` 仅供明确隔离的本地联调。9400默认留给telemetry服务，避免同时启动端口冲突。
5. 用 bootstrap 凭证注册应用，签发环境 admin/publisher/reader/client 或带 permissions 子集的 CI 凭证。凭证签发仅返回一次 token；数据库保存 SHA-256 token hash。限制 bootstrap 文件访问，它有全应用管理权限。

Dockerfile 从仓库根构建：`docker build -f services/release-api/Dockerfile -t foundation-release-api .`。挂载 `/config:ro` 与持久 `/data`，配置文件和密钥必须让容器 `node` UID（默认 1000）可读取，dataDirectory 必须可写。Docker 构建阶段将公开 ModuleContracts 打成真实 npm 归档，运行阶段正常安装该归档；服务不导入仓库外相对源码。镜像以非 root 用户运行。本机无 Docker daemon，**未执行镜像构建或容器部署**。发行封版还要固定镜像 digest。

公网部署要使用团队自己的 TLS 反向代理、请求/连接速率限制、访问日志脱敏及监控。API 不设置 CORS；同源管理后台可接反向代理。禁止代理记录 Authorization、请求体或响应体；下载 token 只在 Authorization header，不放在 URL。每文件必须保留准确 Content-Length，代理要禁止请求体截断或改写。健康接口不返回路径、密钥、凭证或安装标识。

## S3 兼容存储配置

`release.example.json` 默认 `blobStore:"local"`，兼容已有本地部署。新数据目录可以选择 `blobStore:"s3"` 并增加以下受控配置；S3 endpoint 与发布 API publicOrigin 是不同的服务地址。凭证 JSON 文件相对配置文件所在目录解析，不能在 release.json 内直接写 access key/secret。

```json
{
  "blobStore": "s3",
  "s3": {
    "endpoint": "https://objects.internal.example",
    "bucket": "private-artifacts",
    "region": "us-east-1",
    "credentialFile": "./s3-credentials.json",
    "allowHttp": false,
    "maxBytes": 536870912,
    "maxSpoolBytes": 1073741824,
    "maxConcurrent": 4,
    "timeoutMs": 120000
  }
}
```

S3 credentialFile 必须为服务 UID 可读的 0600 常规文件，禁止符号链接，JSON 为 `{accessKeyId,secretAccessKey,sessionToken?,expiration?}`，临时凭证含正确 expiry/session token。文件每次远端请求重读，允许 0600 新文件原子 rename 轮换；真实服务账号撤销需由存储管理面执行。生产 endpoint 必须 HTTPS；明确隔离的本地 HTTP fixture 可单独设 `s3.allowHttp:true`。不会发预签名 URL 或把 S3 密钥下发客户端。自部署发行版、private bucket/IAM、MinIO 上游状态、部署输入及恢复流程见 [S3 存储任务报告](../../docs/tasks/s3-storage.md)。没有运行商业托管依赖。

程序内调用 `createReleaseService` 支持 `s3:{...,credentialProvider:async()=>credentials}` 取代 credentialFile，或者注入 `s3Store`（`putVerified/readVerified/close?` 与 `locationFingerprint`）。两者互斥；外部 adapter 必须遵循完整摘要校验、条件不覆盖和 dispose 契约，服务仍会在 I/O 前后重查 DB 授权。注入对象如提供 close，会随服务 shutdown 调用；重启应创建新 adapter。locationFingerprint 为 SHA-256(JSON.stringify([endpoint.origin,bucket,region]))，不含凭证。默认适配器自动计算该值。

数据库持久锁定 storage kind 和 S3 locationFingerprint。既有完成制品的 local 数据目录不能直接切 S3；S3 endpoint/bucket/region 漂移也拒绝启动。credentials 轮换不改变 location。当前未提供跨存储迁移命令，恢复到不同 location 必须先完成受控全清单校验与迁移工具，不能手改 pin 绕过保护。初始化失败会释放服务和 spool 的 OS 锁。

S3 模式仍先在 `/data/staging` 做本地完整清单/签名/Federation 校验，随后逐文件 immutable PUT + 完整 GET 复验，全部成功才同一 DB 事务登记完成。失败保持 pending 和本地 staging，可在重启后重试；已提交的部分对象保持 private orphan，不允许通过 grant/DB 未完成记录下载。DB complete 后删除本地 staging/blob/source-map payload，只保留 metadata；异常退出在 commit→删除之间留下的完整文件由启动按完成记录清理。删除失败记 `storage.cleanup.deferred`，启动继续清理；pending 文件不删。正常下载和 source map 管理读取都从远端完整取回并在 0700/0600 spool 校验后发送，**远端缺失/损坏不回退本地 stale copy**。

默认 spool 总量 1 GiB、单文件 512 MiB、并发 4。PUT readback 暂时同时保留两份 spool（512 MiB 上传需要 1 GiB）；总额度超限返回 503，并发超限返回 503，磁盘不足返回 507。staging/SQLite/OS 和远端桶容量另需配额/告警。短期 grant 在下载前及完整取回后重新校验 expiry、凭证撤销、app/environment、artifact/文件范围。客户端断连终止远端 I/O，所有返回 spool 均 finally dispose。`/health` storage 返回 `sqlite-s3-compatible` 或 `sqlite-local-files`，它不是远端桶 readiness/容量检查。

## 鉴权与作用域

管理与客户端均使用 `Authorization: Bearer <credential>`。固定环境为 development / staging / production，作用域前缀：

`/v1/apps/:appId/environments/:environment`

| role | 默认 permissions |
| --- | --- |
| admin | read、upload、gate、release、promote、credentials、audit |
| publisher | read、upload、release、promote |
| reader | read、audit |
| client | resolve、health |

CI 可以只授予 publisher 的 `upload` 子集。issuer 必须有 `credentials` 权限，且不能签发超出自身权限的凭证。每次签发仅覆盖一个 app/environment。环境间制品晋级必须同时拥有来源环境 read 与目标环境 upload；同应用制品的全局内容身份和版本保持不变，晋级复用内容，不重新上传覆盖。普通环境 reader 只看到加入本环境的制品。

`POST /v1/apps` 仅 bootstrap 可用；应用和模块 catalog 是应用范围。模块注册后不可覆盖，同一 app/module/version/platform 只能完成一个不可变制品。发布者没有平台门禁 attest 权限，客户端健康回执也不能充当门禁或推广授权。

除凭证签发、流式上传/完成、解析、查询、健康回执以外的修改接口要求 `Idempotency-Key`（8–128 个字母数字、点、下划线、连字符）。按 actor + key 保存请求 hash 和结果；相同请求重放原结果，改 body/path/method 使用同 key 返回 409。channel generation CAS 在同一 SQLite `BEGIN IMMEDIATE` 事务内执行，渠道/历史/审计/幂等结果整体提交。幂等记录不保存签发的 bearer token。

## 完整历史分页

仅四个 GET 列表允许 query：`/uploads`、`/artifacts`、`/releases`、`/channels/:name/history`。首轮可用 `?limit=100`；下一页用 `?cursor=<nextCursor>`，或同时传相同 limit。limit 为 1–500 的规范十进制整数，默认 500；未知参数、重复参数、变更 limit 拒绝。旧调用方不带 query 时保留原数组字段和每次最多 500 行，响应增加 `page:{limit,nextCursor}`；nextCursor 为 null 才是本轮末页。

前三种列表按 `(createdAt DESC,id COLLATE BINARY DESC)` 稳定排序，history 按 generation DESC；SQL 每次最多读取 limit+1 行。首轮固定各表 rowid 高水位，制品另固定环境登记表高水位，history 固定本渠道 generation；同毫秒记录不靠时间戳单独翻页，随后新建或新 import 的成员不混入旧遍历。当前服务没有这些记录的删除/VACUUM 管理入口；外部直接改库、删记录重用 rowid 或 VACUUM 不属于活跃游标支持边界，应先停止遍历并重新读取。这是高水位稳定成员遍历，status 等字段仍取当前值，不是跨请求事务快照。

cursor 为有界 schema/base64url JSON 加 HMAC-SHA256（常量时间比较），绑定 app/environment、确切列表/渠道、actor、limit、边界及最后排序键。独立用途随机 secret 以原子 insert-or-ignore 初始化并只存当前 SQLite service_settings，重启/恢复同一库不换 key、不输出 secret；不能以 cursor 代替 Bearer 授权。每页先执行原 actor/permit，上传仍在 SQL 限制 owner；撤销、过期、收窄权限立即生效。坏游标/错绑定为 400 `invalid-cursor`，坏参数为 400 `invalid-list-query` / `invalid-list-limit`，原401/403保留；30分钟到期为410 `cursor-expired`，客户端应清空旧页并重新读取。其他管理路径仍拒绝 query；blob 下载自身 path query 保持原合同。

没有增加服务端全文搜索或状态过滤；控制台只能筛选已加载记录。分页不会自动 publish/promote/rollback，也不改变 CAS、幂等、签名和门禁规则。

## 管理 API

下表路径除明确写出的全局接口外均接作用域前缀。JSON 请求使用 `application/json`，最大 1 MiB。错误返回 `{error: "稳定错误码"}`，不会透出内部异常或文件路径。

| method/path | 输入 | 输出与语义 |
| --- | --- | --- |
| GET `/health` | 无鉴权 | service/status/storage |
| GET `/v1/apps` | 凭证 | 可访问 app 列表 |
| POST `/v1/apps` | appId, displayName | 创建 app，bootstrap only |
| GET `/credentials` | credentials 权限 | 凭证列表（无 token/hash） |
| POST `/credentials` | label, role, ttlMs, permissions? | credentialId, token（一次）, expiresAt, grants；不要求幂等键，重试会产生独立新凭证 |
| DELETE `/credentials/:id` | `{}` | revoked；撤销后其未过期 download grants 也不可用 |
| POST `/modules` | moduleId, displayName | 不可变注册 |
| GET `/modules` | 无 body | 应用模块 catalog |
| GET `/uploads` | upload 权限；limit/cursor | 本环境 owner 上传历史；bootstrap 可查全部 |
| POST `/uploads` | `{manifest,signature}` | uploadId, artifactId, files；入库前验证现有 manifest 契约与可信 P-256 DER 签名 |
| GET `/uploads/:id` | 无 body | owner 的状态/文件状态 |
| DELETE `/uploads/:id` | `{}` | 取消 pending，删除暂存；writing/verifying/complete 时拒绝 |
| PUT `/uploads/:id/file` | 二进制；X-Artifact-Path, Content-Length, Content-Type: application/octet-stream | 全量单文件流上传，size/SHA-256 相等后才标记 complete；Range/Content-Range 拒绝，不支持断点范围上传 |
| POST `/uploads/:id/complete` | `{}` | 完整清单/Federation 复验；local 原子 rename + fsync，S3 全清单 conditional PUT/readback 后登记 DB；成功重试返回 complete |
| GET `/artifacts/:id` | 无 body | 本环境 signed artifact 详情 |
| GET `/artifacts` | 无 body；limit/cursor | 本环境已完成、已登记制品；每页最多 500，可遍历历史 |
| POST `/artifacts/:id/import` | sourceEnvironment | 环境晋级复用；来源 read 和目标 upload 同时必需 |
| GET `/artifacts/:id/gate` | 无 body | 本环境门禁或 gate:null |
| PUT `/artifacts/:id/gate` | status: passed/failed, kind: device/simulator, evidence, buildId | admin 门禁 attest；buildId 必须匹配；production 发布只接受 device |
| POST `/artifacts/:id/source-maps` | path（.map）, size, sha256, buildId | 创建辅助 source map 元数据与 sourceMapId；不改变运行制品 manifest |
| PUT `/source-maps/:id` | 全量二进制，Content-Length、application/octet-stream | owner 上传，size/SHA-256 校验后私有归档，完成后不可覆盖 |
| GET `/artifacts/:id/source-maps` | 无 body | 本环境 artifact 对应已完成 maps |
| GET `/source-maps/:id` | read 凭证 | 完整私有 map；client/download grant 无权读取 |
| POST `/releases` | immutable spec（见下） | 内容派生 releaseId、draft、spec、signature |
| GET `/releases` / `/releases/:id` | 无 body；列表支持 limit/cursor | 本环境历史列表/不可变详情；每页最多 500 |
| POST `/releases/:id/validate` | `{}` | 完整平台门禁/兼容/依赖通过才 valid:true |
| POST `/releases/:id/publish` | `{}` | 状态转 published；spec/签名不可改 |
| POST `/releases/:id/diff` | baseReleaseId | 各 platform/module 增删变更（before/after artifactId） |
| GET `/channels` | 无 body | 本环境渠道列表 |
| GET `/channels/:name` | 无 body | generation 和 current/previous/baseline/rolloutBps/stopped；不存在 generation=0 |
| POST `/channels/:name/promote` | expectedGeneration, releaseId, rolloutBps:1..10000 | CAS；首个发布必须 10000；部分推广必须已有兼容 baseline |
| POST `/channels/:name/stop` | expectedGeneration | CAS 停止部分灰度；后续解析全部回 baseline；已安装客户端需要下次更新决策/冷启动生效 |
| POST `/channels/:name/rollback` | expectedGeneration, releaseId | 目标必须 published、门禁有效且曾在同 channel 历史中，generation 继续增长 |
| GET `/channels/:name/history` | 无 body；limit/cursor | 指针历史；每页最多 500，可遍历历史 |
| GET `/channels/:name/health` | 无 body | 按 release/platform/generation/outcome 聚合 launches 与 installations |
| POST `/audit` | afterSequence, limit:1..500 | 环境与应用级可见审计，分页 sequence |

上传上限：每制品最多 2048 文件、总计 512 MiB；同 app/environment 最多 64 个 pending/verifying 上传。文件路径遵循现有 artifact 契约，禁止绝对路径、..、反斜杠、百分号、查询/片段/控制字符、文件/目录前缀冲突。临时流写到独立 `.incoming-*` 文件，摘要通过后 fsync + rename；失败删除临时文件，SIGKILL 后启动清理未提交临时文件并重置 writing 状态。只有完整校验后的清单内容与 SQLite 完成记录同时成立才可发布；local 保留完整目录，S3 在 remote 完整复验及 DB 登记后清理本地 payload。manifest 不由请求端公钥建立信任。

Source map 上限单文件 256 MiB，按 artifact/buildId 关联，仅管理 read 权限可取得。它是来自获授权 CI uploader 的辅助诊断文件，摘要被服务验证，**不属于模块签名覆盖的可执行文件清单**，不能被客户端下载授权当作 bundle。未来符号定位服务须继续验证 buildId、platform 和 source map 关联。

## 发布组合与签名

```json
{
  "schemaVersion": 1,
  "buildSource": "self-hosted-ci/job/123",
  "variants": {
    "android": {
      "runtimeId": "android:sha256:<64hex>",
      "host": {
        "platform": "android",
        "runtimeId": "android:sha256:<64hex>",
        "engineId": "hermes:<locked-version>",
        "bundleFormat": "repack-federation-js",
        "runtimeScope": "build-inputs",
        "basePackageFingerprint": "<64hex>",
        "sdkVersion": "1.0.0",
        "sdkCapabilities": ["network"],
        "osApi": 34
      },
      "artifacts": { "module_a": "sha256:<64hex>", "module_b": "sha256:<64hex>" }
    }
  }
}
```

variants 可包含 android、ios、harmony，一个组合可有一端或多端，但不能伪造其他平台已支持。每个 variant 是完整模块映射。原有 `assertHostCompatibility` 复用校验平台、引擎、format、runtimeId、基础包、SDK range、能力、OS API、exact module dependencies；拒绝依赖环。制品登记、发布、推广、解析均复验信任签名。草稿允许门禁尚未记录，publish/promote 必须全部所列平台通过；resolve 只复验所请求平台门禁，某端门禁撤销不让其他端失去已通过的服务。

不可变 releaseId 是 `r-` + SHA-256(canonicalJson(spec))。release signature 使用现有 `ecdsa-p256-sha256` DER/Base64 格式，签名 payload 为：

`{schemaVersion:1, appId, environment, releaseId, spec}`

必须按现有 `canonicalJson` 序列化校验。这里的 runtimeScope 仍是 `build-inputs`，门禁是可信管理员/CI 的外部证据 attest；服务不能凭字符串证明真机跑过。生产 gate kind=device 不等于本仓库已获得任何真机证据。

## 客户端 API

`POST /resolve`（client resolve 权限）：

```json
{ "channel": "beta", "installationId": "<stable-app-scoped-anonymous-id>", "minimumGeneration": 2, "host": { "...": "same host contract" } }
```

返回 `{payload,signature}`；签名覆盖 payload 的 app/environment/channel/generation/releaseId/platform/runtimeId、不可变 spec 与 releaseSignature、issuedAt/expiresAt、每个 signed artifact/baseUrl/headers。客户端必须校验内置 release 公钥、签名和作用域、expiry、minimumGeneration，并复验模块签名/清单，不能只因 HTTP 200 执行代码。

分桶为 SHA-256(canonicalJson([app,environment,channel,currentReleaseId,installationId])) 前 32 位取模 10000；`bucket < rolloutBps` 命中目标，其余 baseline。同一发布不同 channel generation 分桶不变，停止后全员 baseline；resume 同 release 时保留 baseline。部分推广的 baseline 必须覆盖目标所有平台且 runtime 精确相等；首发不允许没有 baseline 的部分灰度。活跃部分灰度尚未完成/停止时拒绝切到另一个目标。

`artifacts[].baseUrl` 是 `/v1/blobs/:app/:artifactId`。下载单文件时附 `?path=<URL-encoded manifest file path>`，带对应 `headers.Authorization`。这是 **5 分钟、指定 app/environment/所选完整制品集合** 的 opaque grant，只有 hash 入库；过期、发行凭证撤销、未列出的制品/文件、source map、Range 请求均拒绝。服务器会再次验证本地文件或 S3 完整取回文件的 size/hash 后流式发送。授权签发与下载许可均进入审计且不保存 token。后续共用下载安装 transport 要实现该查询路径与 headers 适配，不能直接把现有 `baseUrl + '/' + file` 逻辑视为已接入。

`POST /health`（client health 权限）：

```json
{ "channel": "beta", "releaseId": "r-<digest>", "platform": "android", "generation": 2, "installationId": "<anonymous-id>", "launchId": "<per-launch-random-id>", "outcome": "healthy" }
```

按历史 generation 实际桶选择验证 release/platform；app/environment/安装摘要/launchId 去重，相同重发接受，冲突 outcome 拒绝。只保存应用/环境范围匿名安装 hash。允许迟到的真实历史回执，不接受虚构 generation。统计用于人工停止/回滚决策，不做自动授权、自动晋级或真实可靠性担保；客户端可以伪造其自报健康，生产需结合可信监控。

## 运维与当前边界

数据库、完整 blobs 与 source-maps 必须一起备份。local 模式停服务后复制整个 dataDirectory 到独立恢复目录，再恢复配置及相同信任公钥/签名私钥（私钥用独立密钥备份系统）后启动。S3 模式还必须备份完整 remote bucket 及版本/策略/IAM 配置，dataDirectory 已清理 completed payload，不能充当完整对象备份。storage pin 随数据库保留，同 location 的独立环境恢复必须隔离 DNS/网络；不同 location 需要受控迁移验收。不要在写入期间仅复制 release.sqlite 而漏 WAL；不能删除当前/历史 release 引用的 blobs。WAL/目录 fsync 不能代替经过实际断电验证的硬件持久保证。本批只有逻辑重启与真实 SIGKILL 故障证据，**真实数据库+bucket备份恢复、磁盘耗尽、断电、管理面密钥轮换演练仍待 C35**。

凭证撤销立即阻断新调用与已有下载 grant；模块信任钥移除会阻断后续签名复验。轮换需要保留旧公钥重叠信任，并将新的 release 公钥注入下一兼容宿主；服务重启装载新 config，未交付在线 key rotation UI。TLS、访问速率、容量/磁盘低水位告警及长周期 health/audit/idempotency retention 由部署阶段补齐，当前只按分钟清除过期下载 grants。没有全局存储配额/自动 blob GC，不能无人值守无限运行。

测试覆盖真实本机 HTTP 与 SQLite 文件，包括真实子进程 SIGKILL、并发 CAS、越权/重启/摘要篡改/权限撤销/授权过期。S3 适配器有 10 个协议测试，真实 release API→本地 HTTP S3 fixture 有 5 个服务测试（含 CLI 子进程启动、partial failure/retry、来源隔离与 payload purge），原有 local 10 个测试继续通过。该 fixture 不是实际 MinIO/其他厂商部署。测试 bundles/images/门禁都是合成 fixture，不证明 Android/iOS/Harmony release 实际加载或真机门禁已通过。
