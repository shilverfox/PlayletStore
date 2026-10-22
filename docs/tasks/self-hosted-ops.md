# C35 自部署、停写备份与隔离恢复

本项已实现可运行的第一版五服务 supervisor、本地 blob 备份/恢复、完整 SHA inventory 与引用校验，以及离线恢复候选目录的密钥 overlap/revoke。已用真实 SQLite、文件、HTTP 和实际 supervisor 子进程完成演练。**C35 仍未整项完成**：生产机器、TLS/反向代理、S3 一致快照、监控告警、跨地域灾备、真实客户端信任轮换尚待部署验收。

## 实际存储边界

以下范围从现有服务代码读取，备份不只复制主 SQLite 文件。

| 服务      | 持久内容与约束                                                                                                                                                                                                                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| release   | `release.sqlite`：service_settings、apps、modules、credentials、uploads/upload_files、artifacts/artifact_environments、source_maps、gates、releases、channels/history、idempotency、grants、health、audit；`blobs/{app}/{digest}`、source-maps、staging；P256 发布签名 key 与 artifact 验签公钥。服务已有 service-lock.sqlite 进程锁。 |
| config    | `config.sqlite`：apps/channels、targets 的 runtime/declaration、credentials 的 audience/permissions/hash、policies/pointers、audit；P256 配置签名与 bootstrap token；config.lock.sqlite 进程锁。                                                                                                                                       |
| upgrade   | 独立的 config SQLite 结构与签名 profile、catalog 声明及 `upgrade-catalog.sha256` pin；不混用 config 的库/锁。                                                                                                                                                                                                                          |
| debug     | sessions.sqlite 的 debug_sessions：会话元数据、token hash、到期与撤销时间；受信 hosts/origins 配置和 admin token。原服务没有独立实例 OS 锁。                                                                                                                                                                                           |
| telemetry | telemetry.sqlite 的 batches、artifacts、audit；符号/source map/native crash 的实际内容存 SQLite BLOB；受 scope/permission 限制的凭证 hash 配置。原服务没有独立实例 OS 锁。                                                                                                                                                             |

设备 Keychain/Keystore、客户端 secure floor、客户端真实 enrollment 状态不属于服务器文件备份。恢复服务器不会删除或倒退设备水位；原客户端继续校验已知最低 revision/generation，服务旧快照低于设备水位时应按现有协议拒绝，不能用恢复来绕过防重放。

## 可执行交付

- `packages/tooling/ops-deployment.mjs`：五服务统一启动/停写、独占租约、备份、隔离恢复与一致性检查。
- `packages/tooling/ops-supervisor.mjs`：实际进程入口和私有 Unix socket 控制；支持 serve/status/start/quiesce/backup/restore/validate/overlap/revoke。
- `packages/tooling/ops-rotation.mjs`：仅在独立恢复且停止的候选目录执行三签名域 overlap/revoke。
- `packages/tooling/ops-check.mjs`：容器镜像 digest、非 root UID/GID、私有挂载与服务端口校验，以及现场 Docker Compose 静态校验入口。
- `ops/Dockerfile`、`ops/compose.yaml`：自部署容器配置；也可直接用 Node 24 本地 supervisor。
- `ops/*.example.json`：站点配置、客户端信任/登记清单、telemetry 凭证策略模板。占位符必须替换；没有附带可用生产私钥、令牌、证书或 runtime。

### 目录与站点配置

状态根目录应为 0700，布局固定为 `deployment.json`、`config/`、`secrets/`、`data/`。原始私钥/令牌必须为 0600 普通文件，禁止 symlink/路径逃逸。数据和符号不进入镜像；容器只读根文件系统，写入私有 state/backup 挂载。

deployment 中三个签名服务分别引用私钥文件、bootstrap token 文件、signingKeyId 和独立 dataDirectory；debug 引用 adminTokenFile，telemetry 引用 credentialsFile。签名配置的公钥必须与私钥实际匹配，三个签名域必须使用不同密钥。client-trust 清单必须非空并声明 app/environment/channel/platform/runtime 和相应 key IDs，实际 policy/release/target/debug host/telemetry scope 必须有匹配登记。**这份清单是部署预期输入，不等于已经证明所有设备完成升级。**

所有文件引用均相对状态根。当前版本严格使用 release 本地 blobStore；发现 S3 配置会报 `remote-S3-snapshot-adapter-required`，不会把只有 SQLite 的快照伪装为 S3 完整备份。

直接本地启动时 host 用 127.0.0.1；容器内用 0.0.0.0，Compose 仅发布宿主 loopback。公网 TLS、域名、反向代理和管理鉴权由现场配置；正式运行不使用测试 allowHttp。模板中的公开域名/runtime/hash 占位符不会自动创建真实服务。

```sh
node packages/tooling/ops-supervisor.mjs validate /srv/foundation-state
node packages/tooling/ops-supervisor.mjs serve /srv/foundation-state
# 另一个终端，控制的是持有 OS 租约的实际 supervisor 进程：
node packages/tooling/ops-supervisor.mjs status /srv/foundation-state
```

supervisor 启动时持有 `.ops-lease.sqlite` 的内核独占锁。同一目录不能启动第二个 supervisor；即使进程崩溃，锁由 OS 释放。私有控制 socket 只在 0700 状态目录中开放，文件 0600，不开放无认证 TCP 管理口。debug/telemetry 必须归此 supervisor 独占管理，不能另起不受管进程直接写其 SQLite；现有服务自身没有防止这种绕开管理面的机制。

## 停写备份与恢复协议

```sh
node packages/tooling/ops-supervisor.mjs quiesce /srv/foundation-state
node packages/tooling/ops-supervisor.mjs backup /srv/foundation-state /srv/backups/run-immutable-id
# 将 backup 返回的 digest 保存到独立可信的运维记录，不能只相信备份内自报的摘要。
node packages/tooling/ops-supervisor.mjs restore /srv/backups/run-immutable-id /srv/foundation-restore-new <trusted-digest>
node packages/tooling/ops-supervisor.mjs serve /srv/foundation-restore-new
```

1. quiesce 在同一受管进程实际关闭五个 HTTP listener、等待请求收尾并关闭数据库。只有该进程成功完成过全套 quiesce 后，backup 才可执行；活跃状态、未完成关闭、仅持有一个 PID 文件均不接受。
2. 备份期间仍持有 supervisor 总租约，同时获取 release/config/upgrade 自身实例锁，以及全部主 SQLite 的 exclusive 写锁；先执行 WAL TRUNCATE checkpoint，busy 即失败。该期间不能通过管理面重新启动服务。锁获取失败会释放已取得的 handles，不留下假成功或死锁。
3. 主库执行 SQLite integrity_check 和 foreign_key_check；另外对缺少 SQL FK 的结构补应用引用检查：registry/artifact/environment、upload 文件、map、gate、release 签名与组合、channel/history、policy pointers/targets/enrollment。
4. 核对所有已完成模块及 map 的实际 bytes/size/SHA；签名 envelope 使用备份内对应受信公钥验签，三个服务私钥与受信 profile 实际对应；upgrade catalog pin 和 telemetry BLOB 实际摘要也必须正确。
5. 复制配置、信任/登记输入、私钥/令牌、全部主库及 blob/map/staging，规范目录 0700、文件 0600，逐文件 fsync。最后写带 inventory SHA 的 snapshot.json 并 fsync 目录；所有归档文件列出 path/size/SHA/mode。锁库、socket、SHM 与已证实为空的 WAL/journal 是运行时协调文件，重建即可，不作为业务数据复制；非空 WAL/journal 严格拒绝。
6. restore 必须提供独立保存的可信 digest，核对完整 inventory 后再次检查 SQLite/引用，复制到**全新且隔离**目录，再核对实际恢复 inventory/SQLite。已存在目录、生产源目录、备份内子目录、symlink、损坏 bytes、权限不符都会拒绝。失败留下的是隔离候选，不覆盖运行源。
7. 恢复目录通过 `.restored-from.json` 记录来源 digest。后续正常启动会产生新 audit/grant 等写入，不能再拿运行后的目录声称与静态快照逐字节相等。

本地 snapshot 是私有完整备份，包含秘密材料；需由部署方接入加密存储、异地副本、访问审计与保留/删除政策。本实现不自动删除运行源、旧密钥备份或旧快照。

## 可执行 overlap/revoke

本实现**不声称运行中的五服务热切换是原子的**。当前可执行 overlap/revoke 覆盖 release/config/upgrade 三个签名域；debug 单 admin token 和 telemetry 静态 credential/grant 的联动轮换尚未接入，不能宣称五服务全部秘密材料已轮换。轮换只允许在独立 restore 候选中进行；候选有任何受管进程持租约时拒绝。三签名域必须一起提供新 key，先让真实客户端/构建基座信任新旧公钥，取得受信 fleet-controller 的证明，再切换离线候选；验证成功后才能由现场流量切换启用。

```sh
node packages/tooling/ops-supervisor.mjs overlap /srv/foundation-restore-new /secure/overlap-request.json
node packages/tooling/ops-supervisor.mjs revoke /srv/foundation-restore-new /secure/revoke-request.json
```

overlap request 包含 `profiles.release/config/upgrade` 各自 `{keyId,privateKeyFile,publicKeyFile}` 及 `proofFile`。公私钥实际匹配、keyId 全新、三域不能缺项，每个 enrollment 必须登记新 key。信任文件预置 `rotationAttestors` 的 Ed25519 公钥，proof 是 `{payload,keyId,signature}`，对 canonicalJson(payload) 签名。payload 要求 schemaVersion=1、stage=overlap、status=passed、observedAt、完整且非空 enrollmentIds、enrollmentDigest、priorKeys、nextKeys（新 keyId + 公钥 fingerprint）。签名、范围或覆盖不匹配均拒绝；不存在“空 enrollment 视为已轮换”。

overlap 保留旧公钥，修改候选三个 active signer 与私钥引用，记录最早 revoke 时间；至少等待 config/upgrade 最大配置 TTL，并覆盖数据库中尚未到期的旧 policy 截止时间。revoke 另需新的受信证明，绑定同一 prior/next keys、完整 enrollment 清单与 earliestRevokeAt，才能移除旧公钥引用、候选旧私钥文件与 enrollment 旧 key。现场证明应来自真实客户端/基座投放与生效数据；本工具只严格消费证明，不能代替生产者。

**历史发布引用仍存在时拒绝 revoke。** release 保存的历史组合签名可能仍用旧 key；简单删除旧公钥会破坏历史解析/回滚，因此报 `historical-release-key-still-referenced`，不擅自改签不可变历史或重置数据库。需要额外迁移/重新发布及客户端投放方案后再处理。配置文件两次 rename 只发生在离线候选；中断导致 profile 不匹配时启动验证失败，应从保留快照建立新候选，不能带半更新配置运行。

## 容器与本地验证证据

2026-10-18 更新：已在本机现有 Colima context 的 Docker 29.5.2 完成实际镜像构建、Compose 5.6.0 部署及五服务恢复演练。默认 `/var/run/docker.sock` 缺失不等于其它 context 没有 daemon；本次未修改全局 Docker context、VM DNS、用户已有容器或模拟器。具体范围和公开证据见 [容器实际验收](c35-container-runtime-root-validation.md)。此前只有 YAML 静态检查的截点保留为历史，不再作为当前环境阻塞。

当前以该验收页 **r4修订** 为准：路径规范化/相互包含拒绝、daemon实际dev/inode拒绝同根alias；Docker上下文改为根39项显式输入及specific27项名单，未知文件不进入context，实际七个私有哨兵排除；新392.2kB上下文镜像再次完成35次HTTP/8检查点的独立目录恢复与冷启。旧r3在backup树内恢复的布局不再被新policy接受。状态与备份须互不包含；新恢复应放入独立restore-home目录。两规则文件/ops配置和根package已纳入CI源码身份。

- [x] 实际 Linux arm64 Node 24.22.0；镜像 manifest/config/layers 全部 SHA/size 校验后 OCI 导入。基础镜像使用实际解析的 immutable digest，未猜测 digest。下载来源为 AWS ECR 的 Docker Library 镜像；未声称独立完成 Docker Hub 同摘要核对或生产镜像批准。
- [x] 实际 Compose 配置与 daemon 内只读预检；非 root UID501/GID20、只读根、零 effective capabilities、no-new-privileges、64MiB noexec tmpfs 和五个 loopback 端口均实查。
- [x] 五个实际服务 → HTTP 写入/读回 → 全部 listener 停写 → 24 文件快照 → 独立目录恢复 → 新容器读回 → 容器冷重启读回 → 再次备份。15 个检查点、75 次 HTTP 请求通过；真实 SQLite、blob/map、签名、原凭证、debug session 和 telemetry BLOB 保持。
- [x] 重复 supervisor、活跃备份、错误外部 digest 拒绝；镜像内 13 个生产/锁文件与 Root 当前字节一致；13/13 定向合同测试通过。
- [x] 新增 `ops-health.mjs` 本地五 listener 健康探针及 Compose healthcheck；不加载签名私钥、不跟随重定向、每响应最多4KiB、超时/非200/非ok拒绝。它只证明服务监听存活，不代替备份、容量或发行门禁。

部署配置新增 `FOUNDATION_RELEASE_PORT/CONFIG_PORT/UPGRADE_PORT/DEBUG_PORT/TELEMETRY_PORT` 可选宿主端口，默认端口保持；可设为0申请独立随机端口。容器内五端口仍固定。两个挂载使用 long syntax `bind.create_host_path:false`，防止 daemon 看不到源目录时自动创建空目录。`.dockerignore` 仅允许控制面源码，排除本地状态、node_modules、环境文件、数据库及常见密钥材料。

`ops-check.mjs` 默认仍验证本地状态与实际 `docker compose config --quiet`。远程 daemon/VM 的状态路径与 CLI 主机不同时，设置 `FOUNDATION_CONTROL_IMAGE` 为已构建控制镜像的 immutable `repository@sha256:...` 或本地完整 `sha256:...` ID；工具会用实际 daemon 在 `--network none`、只读双挂载、非root、零capability 的临时容器中验证真实部署配置、公私钥匹配及备份目录权限。失败不启动服务或创建状态目录；这一预检不宣称应用已经运行。

Colima 的 macOS 共享目录在本次现场没有完成 Unix 控制 socket 初始化，不能把 shared bind 的进程存在视作服务就绪。本次实际成功使用 **VM 原生文件系统** 的独立0700状态/备份目录；macOS端配置只作为私有 provisioning 输入。Linux部署也应使用支持 SQLite 锁、fsync 和 Unix socket 的本地文件系统，不能用“目录可见”代替这些行为验收。首两轮挂载/启动失败记录已保留；没有据此重建密钥或更改服务协议。

2026-10-15 新增 `ops-deployment.test.mjs` **9/9 通过**（日志 `/tmp/foundation-b13-ops-targeted.log`），实际执行以下覆盖，所有服务仅绑定随机 loopback 端口，使用私有临时目录并在结束清理，不操作 Root 的 9500/9800/9900/9428 现场服务：

- [x] 五个真实服务的数据 → 停服备份 → 独立恢复 → 全部真实重启/读取。
- [x] 原客户端凭证、debug token/session、policy revision、发布 generation 保持；模块 bytes/map/native BLOB SHA 与恢复后的 release/config/upgrade P256 签名正确。
- [x] 实际 supervisor 子进程及 Unix 控制 status/quiesce/backup/正常退出。
- [x] 活跃库直接 backup 拒绝、OS 锁冲突后可安全重试、SQLite FK 损坏拒绝。
- [x] inventory 篡改、symlink、缺独立可信 digest、已存在恢复目标拒绝。
- [x] 协议 fixture 的 signed overlap→等待→revoke，以及空/伪造 fleet proof、历史 key 引用拒绝；这些 fixture 证明不代表真实设备 enrollment。
- [x] 容器策略负例和 YAML 配置语义检查。
- [ ] 真实自建机器上的容器/非容器部署、TLS/反向代理与服务重启压力验收。
- [ ] S3 对象版本冻结、数据库引用一致的远程快照/独立桶恢复适配器。
- [ ] 生产设备 trust/enrollment 更新的证明生产、跨域投放与真实轮换演练；debug/telemetry 及服务账号凭证联动轮换。
- [ ] 健康探针、容量/错误告警、日志审计、加密异地备份、RPO/RTO 故障演练及保留政策部署。

本工作包未操作生产秘密材料，未对公网部署，也未把本地 fixture 演练计为完整 C35 交付。
