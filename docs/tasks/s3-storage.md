# C35：自部署 S3 兼容制品存储适配器（首批）

日期：2026-10-13。交付包含 `services/release-api/s3-store.mjs`、适配器测试、实际 `service.mjs/store.mjs/server.mjs` 接线、CLI 示例/README 和 `service-s3.test.mjs` 服务闭环测试。C35 的数据库/制品恢复、签名密钥轮换、实际部署及监控完整验收仍需独立证据，不能因本适配器及服务通过测试而结项。

## 实际实现与协议来源

适配器没有 npm 运行依赖。使用 Node 原生 HTTP(S)、加密、文件流和 `node:sqlite` 实现固定 `s3` service、path-style endpoint 的 SigV4。Canonical request、header 排序、payload SHA-256、session token、日期/region/service signing key 在实现前核对了 [AWS 官方签名流程](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html)。只实现单对象 PUT/GET，不承诺 multipart、virtual-hosted-style、S3 Express、预签名 URL 或厂商管理 API。

PUT 签入 `If-None-Match: *` 与完整 SHA-256/checksum；服务按 [PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html) 和 [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) 的语义处理 412/409。412 不盲目视为成功：完整 GET 复验 size/SHA 相同才返回 `reused:true`；409 返回 `s3-conditional-conflict`，上层重放完整已校验文件。没有自动网络重试，避免把未知提交结果误判成失败/成功。200 PUT 后同样完整取回复验。ETag 和对象 metadata 都不作为摘要证明。

## API 接线

```js
import { createS3Store, fileCredentialProvider } from './s3-store.mjs';
const objects = await createS3Store({
  endpoint: 'https://objects.internal.example',
  bucket: 'private-artifacts',
  region: 'us-east-1',
  spoolDirectory: '/data/s3-spool',
  credentialProvider: fileCredentialProvider('/config/s3-credentials.json'),
  authorize: async (action, address, context) => {
    // 按当前数据库重新校验 actor/grant、app/environment、完成状态及文件清单。
    // 必须明确返回 true；undefined、false 或 throw 均拒绝。
    return await verifyCurrentStorageAuthorization(action, address, context);
  },
  maxBytes: 512 * 1024 * 1024,
  maxSpoolBytes: 1024 * 1024 * 1024,
  maxConcurrent: 4,
  timeoutMs: 120_000,
});
const input = {
  appId, artifactId, kind: 'artifact',
  file: { path: manifestPath, size: trustedSize, sha256: trustedDigest },
  context: { actorId, environment, expiresAt },
};
const result = await objects.putVerified({ ...input, body: incomingBinaryStream, signal });
// result = {key, size, sha256, reused}; key 只在服务内部记录。
const verified = await objects.readVerified({ ...input, signal });
try { await pipeline(verified.stream(), response); }
finally { await verified.dispose(); }
await objects.close();
```

`context` 是服务内部授权上下文，不接受客户端传来的对象作为授权结论。`context.expiresAt` 如提供，必须为未来的安全整数毫秒时间；不提供时 callback 仍须验证 actor/grant 的实际过期与撤销状态。授权在 I/O 前、上传 spool 后 PUT 前、完整取回后再次调用。若将受限客户端短期 grant 用于读取，callback 必须在完整取回后继续校验当前撤销状态、app/environment、artifact 集合、DB complete 和 manifest 文件身份；不能仅返回配置中的固定 true。PUT readback 的 action 仍是 `write`，发布服务必须授予后台存储服务账号必要的 GetObject 权限。

source map 使用 `kind:'source-map'`、64 位 hex `sourceMapId` 与独立 `{path,size,sha256}`。callback 必须拒绝 client/download grant 读取 source map，只有有管理 `read` 权限的凭证可读取。普通制品 key 为 `foundation/v1/<app>/artifact/<artifactDigest>/<SHA256(file.path)>`，source map key 另含其 kind/sourceMapId；raw path 不进入对象 URL。路径继续遵守现有制品路径契约，长度不超过 2048 字符。没有任意 object key 读写、list、delete、ACL 或公开下载方法。

`readVerified` 的 `{path, stream(), dispose()}` 仅供服务内部 pipeline；不能把临时绝对路径或 key 放入 HTTP 响应、UI、审计或日志。失败时适配器负责清理；成功后调用方每个终态都要在 finally dispose。若连接中断，应把 AbortSignal 传入适配器并停止 response pipeline。`close()` 要在停止接入并等待所有操作结束后调用；仍在操作时返回 409 `s3-operations-active`，不会边写边删 spool。成功返回后未 dispose 的下载也会由 close 清理。

发布 API 已保留原本可信 manifest/签名校验、暂存清单、Federation 引用校验、数据库环境隔离和短期下载 grant。只有整清单远端全部提交并复验成功后，才提交 artifact/source-map complete 记录。整制品不是 S3 多对象事务；数据库 complete 是客户端可读边界。某个文件已写入但 DB 未提交时可能留下 orphan；私有桶不可匿名访问，客户端没有 S3 凭证，DB 未完成时授权 callback 不允许读，因此 orphan 不可作为可执行制品被客户端取得。失败重试对相同文件幂等；不跨环境复制 key，环境成员关系由数据库管理。

## 实际服务与 CLI 接线

新目录配置 `blobStore:"s3"` 和 `s3:{endpoint,bucket,region,credentialFile,...}` 可直接用 `server.mjs` 启动；credentialFile 相对 release.json 所在目录解析，所有 S3 密钥只在独立0600文件。程序 API 支持同配置加 credentialProvider，或注入 `{putVerified,readVerified,close?,locationFingerprint}` 的 s3Store，两种路径互斥。完整 JSON 配置示例在发布 API README。service 将内部授权上下文绑定每个 app/artifact/kind/file，在远端前后重读凭证、grant、manifest、source-map状态。客户端断连通过 AbortSignal 终止远端请求；shutdown 等待 HTTP 处理与 dispose 后释放两个 OS 锁。

完成记录 commit 后清理本地 staging/blob/source-map payload，只保留 DB metadata；commit→cleanup 间异常退出留下的文件在启动时按完成记录清理，pending 上传保留供重试。清理失败审计为 `storage.cleanup.deferred`，下一次启动继续执行。下载必须从远端完整验证，不允许远端缺失/损坏时回退本地 stale copy。远端部分成功但 DB 未登记的 orphan 仍需独立管理员回收。

`service_settings` 持久保存 kind 和 locationFingerprint（SHA-256(JSON.stringify([endpoint.origin,bucket,region]))）。既有 local 目录及 S3 location 漂移会明确拒绝启动；credentials 轮换不改变 pin。迁移到另一个 bucket/endpoint 需对整清单完成受控迁移与 pin 更新工具，目前不提供迁移命令，不能直接修改数据库绕过检查。初始化错误释放 OS 锁；配置改回原 location 可重启。

## 资源与故障边界

每个输入是二进制 async iterable，完整流式 spool 落盘、精确 size、完整 SHA-256、fsync 后才开始 PUT。输入过大、过短、摘要错误、流中断、取消或授权失效不会提交对象。磁盘缓存不保存整个文件到内存；source map 256 MiB 的产品限制仍由发布 API 先行校验。

默认单文件最大 512 MiB、总 spool 1 GiB、同时操作 4 个。每个 spool 按可信 expected.size 预留总量，超额返回 503 `s3-spool-capacity`；上传 readback 同时保留上传和下载两份临时文件，所以单个 512 MiB 文件需要 1 GiB 的 spool 额度。保留已返回、未 dispose 的下载也占总量。所有操作含上传/读取都受 maxConcurrent 限制，超额返回 503 `s3-concurrency-limit`。还要预留 SQLite、上传 staging 与 OS 空间；本额度不代表磁盘实际剩余容量，ENOSPC/EDQUOT 写入返回 507。部署要配置容量低水位报警及桶配额。

spool 目录 0700、文件 0600；拒绝根目录符号链接、unsafe lock、credential file 符号链接。独立 SQLite 连接持有 OS exclusive lock，一目录只允许一进程。SIGKILL 后内核释放锁，下一次启动仅清理已知 `s3-incoming-*` 随机临时目录，不读取其中内容、不将残留当制品、不删除远端内容。锁及 spool 必须位于本地盘，禁止 NFS、共享卷多副本共用同一路径。remote bucket 可共用，条件提交由存储服务实现。

单次远端请求绝对 deadline 默认 120 秒（可设置 1–600000 ms），请求超时/取消关闭 socket，下载截断/压缩/Content-Range/非精确 Content-Length/摘要错误均拒绝。网络成功但数据库提交前中断是可恢复 orphan。上传输入端的超时由发布 API/反向代理控制；caller 的 AbortSignal 会销毁 Node 输入流。任意自定义 async iterable/provider/authorize callback 仍须自行响应取消并有超时，不能用无限等待的回调占住服务。适配器没有日志输出；错误只给稳定错误码，不转发服务端错误 body、Authorization、endpoint 私密参数或 provider exception/cause。

## 自部署 MinIO 输入

可使用团队自己部署的 S3 兼容存储，不需要商业托管。2026-10-13 核验的 [MinIO 官方开源仓库](https://github.com/minio/minio) 已归档且 community 为源码发行；这里提供其自建源码路线，不把陈旧 `latest` 镜像当冻结基线。团队需记录选定 commit、Go toolchain、补丁、构建 hash、AGPL 来源和自有镜像 digest。该 upstream 的维护状态也要纳入存储选型评审。

在团队受控 runner 检出已审定 MinIO commit，按 upstream 构建二进制及其 Dockerfile，归档源码与镜像 SBOM/digest。示例 compose 需把 `MINIO_IMAGE` 注入为已构建的自有 registry `@sha256:...`，不能填浮动 tag：

```yaml
services:
  objects:
    image: ${MINIO_IMAGE:?set self-built pinned MinIO image digest}
    command: [server, /data, --address, ':9000', --console-address, ':9001']
    restart: unless-stopped
    environment:
      MINIO_ROOT_USER_FILE: /run/secrets/root_user
      MINIO_ROOT_PASSWORD_FILE: /run/secrets/root_password
    secrets: [root_user, root_password]
    volumes: [objects:/data]
    ports: ['127.0.0.1:9000:9000', '127.0.0.1:9001:9001']
secrets:
  root_user:
    file: /config/minio-root-user
  root_password:
    file: /config/minio-root-password
volumes:
  objects: {}
```

示例为隔离单节点联调输入，不是生产可用性承诺。生产需要团队 TLS endpoint、持久存储/节点故障方案、非 root 容器用户、配额和报警；`allowHttp:true` 只用于明确隔离的回环/内部联调，不可作为公网配置。

初始化由管理员在私有控制台/受控 mc 配置执行：创建 private bucket `private-artifacts`，拒绝 anonymous access；创建专用 service account，权限仅 `s3:GetObject`、`s3:PutObject` 及资源 `arn:aws:s3:::private-artifacts/foundation/v1/*`。运行服务不需要 ListBucket、DeleteObject、PutObjectAcl、桶创建或 admin 权限。桶条件写策略与 Object Lock 可作为额外保护，但部署版本必须验证其实现及备份/恢复兼容性，不能仅依赖本文配置假设。不要在命令行/历史记录中传明文 access key/secret，使用受控配置或 secret 文件。

私密 JSON 示例只含占位符，必须放在服务仓库之外，0600、非 symlink、服务 UID 可读，最大 16 KiB：

```json
{"accessKeyId":"REPLACE_WITH_SERVICE_ACCOUNT_ID","secretAccessKey":"REPLACE_FROM_SECRET_STORE","sessionToken":"OPTIONAL_TEMPORARY_TOKEN","expiration":"OPTIONAL_ISO_8601_EXPIRY"}
```

静态 key 应删除可选字段；临时凭证 provider 必须正确返回 expiration 与 sessionToken。fileCredentialProvider 每次远端请求重读文件，可通过 0600 新文件 + 原子 rename 轮换，不要求重启。TLS secret、S3 key、release signing key、module CI signing key 分属不同用途。

## CI、备份恢复与轮换

CI 无 Docker 的基础检查：在 Node 24.19.0 运行 `node --test services/release-api/s3-store.test.mjs`，再运行发布 API 的完整测试。HTTP fixture 对接真实回环 socket，以独立签名计算校验请求 body/hash/headers/session token，模拟 conditional CAS、409、403/500、断连、篡改、截断。fixture 不是 MinIO；不能标注“真实 MinIO 通过”。

有 Docker/受控 runner 后必须增加真实选定版本验收：冻结镜像启动、private bucket 与账号创建、真实签名/完整上传取回、两个实例并发同 key、不同内容拒绝覆盖、权限/过期、重启后取回、真实存储故障、版本/策略备份。记录服务/镜像版本、HTTP 结果、文件 hashes 与执行日期；测试桶和测试 key 与生产隔离。运行 fixture 并不能替代这项。

恢复演练步骤：停止发布写入并等待进行中任务；同时备份完整 SQLite 数据目录（含 WAL 或干净 checkpoint）、发布配置/可信公钥、bucket 当前对象与所有保留版本及 bucket/IAM 配置；签名私钥和 S3 密钥通过独立受控 secret 备份。恢复到隔离 DB 与对象存储，在同 location 的隔离 DNS/网络环境保持 pin；若变更 endpoint/bucket，先完成受控迁移工具与清单校验。复验所有当前和历史 release 引用清单的完整 SHA/size、签名和数据库环境成员关系，分别验证正常下载、source map 管理可读/客户端拒绝、停止灰度和回滚，再开放流量。spool 不是备份必需内容，重启清理；staging/pending 状态如保留应继续按原服务恢复协议处理。本地 completed payload 已删除，dataDirectory 不包含完整 remote 备份；不能在写入时单独复制 release.sqlite 或只备份对象而不备份关系/签名配置。

S3 key 轮换演练：管理员创建同权限新 service account→原子替换0600文件→验证新 key 实际 PUT/GET→撤销旧 key→证明旧 key 被真实服务拒绝且旧对象仍可由新 key 完整读取→销毁暂存 secret。HTTP fixture 已测试文件重读、轮换后的签名、新 session token、过期和文件权限；真实 S3 管理面撤销尚待演练。release/module 签名密钥轮换则要保留旧可信公钥重叠，安排宿主 release key 更新，不能通过 S3 key 轮换替代。

orphan 清理仅由独立管理员流程执行：在停写或持有一致快照后，导出 completed artifacts/source maps 与 pending 上传集合，按受控 key 规则计算可达对象，排除当前/历史 release、source maps 与所有 pending 引用，先生成候选清单和人工审查，再删除。运行 service account 没有 delete/list 权限，适配器没有自动 GC。不可配置不区分引用关系的桶全局 expiry，以免删掉回退制品。容量、远端失败/latency、503 quota、507 spool、orphan 增长、restore RPO/RTO 和 key expiry 需要部署监控接线。

## 本批证据与未完范围

本批自动测试包含真实本地 HTTP、真实 SQLite 锁、真实子进程 SIGKILL 和临时文件权限；2026-10-13 在锁定 Node **24.19.0** 执行以下命令。适配器10个、原有local服务10个、S3服务5个测试合计 **25 tests / 25 pass / 0 fail / 0 skipped**。系统 Node 25.9.0 曾通过适配器测试，但冻结基线以 24.19.0 为准。

```sh
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --test services/release-api/*.test.mjs
```

Docker daemon 当前不可用，未安装系统服务、未启动 MinIO、未构建镜像、未连接商业托管服务。

S3 服务新增测试已从 release API 经真实 HTTP 签名 mock 验证：上传→complete→发布→resolve grant下载、source-map管理读取与客户端拒绝、远端 partial failure 不登记、不发布、重启重试、并发 complete 单 winner、读取期间凭证撤销、grant过期不触发远端I/O、远端缺失/篡改不回退、完成 payload purge 与保留 pending、存储漂移拒绝、CLI子进程 credential-file 实际启动与真实adapter注入。

仍需所选真实 S3/MinIO 兼容测试、容器/TLS部署、完整数据库+bucket恢复、真实权限撤销/签名密钥轮换及告警演练。三端下载和发布闭环归各平台与 C26/C33/C36；本批不能证明任何三端真机加载/门禁通过。
