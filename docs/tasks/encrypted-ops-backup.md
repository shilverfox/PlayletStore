# C35 加密备份/恢复候选（不等于 C35 全量交付）

本批只在独立私有 candidate 实现，未改生产源码、现有 C35 key/data/Colima 或 C3 进程/设备。原 `ops-supervisor backup/restore` 明文私有目录合同保持兼容。新 CLI 接既有 quiesced snapshot，使用成熟官方 age 加密标准 tar；恢复必须先 age 完整认证成功、严格安全解析，再走原 `restoreSnapshot` 的可信 digest、完整 inventory、SQLite/trust 校验，最后原生 exclusive rename 发布全新目录。不提供任意活跃数据库复制、热覆盖、自动重启服务或绕过信任门禁。

## 外部工具来源（2026-10-18 核验）

采用 [age 官方 v1.3.2](https://github.com/FiloSottile/age/releases/tag/v1.3.2)，[官方 CLI 手册](https://github.com/FiloSottile/age/blob/v1.3.2/doc/age.1.html)，[BSD-3-Clause 许可证](https://github.com/FiloSottile/age/blob/v1.3.2/LICENSE)。实际测试 Darwin arm64 官方 archive SHA256 为 `e2020b073c44f692685a24d6abc378817eb81ffaaf49fd0531ef8565f767f2f5`，匹配官方 GitHub release asset digest；age binary SHA256 为 `4012dfc2725883beafb710894af4f599b7a94f8c8e0f51f02cc96ab8df33915e`。已实际运行输出 `v1.3.2`。官方 [Sigsum 验证说明](https://github.com/FiloSottile/age/blob/v1.3.2/SIGSUM.md)已核验，但本批没有独立验证 Sigsum proof，不能声称签名/透明日志认证已完成。部署其他架构必须独立核官方 artifact、hash、许可并 pin 对应 binary，不能照搬 Darwin hash。

CLI 仅接 native X25519 recipient/identity，明确不启用 passphrase、SSH、插件或 PQ identity。算法、格式、AEAD 与密钥生成全部由 age 官方实现；没有自行实现密码算法。此限制不是对 age 全部密钥类型的支持声明。age 加密不证明发件人身份：知道 public recipient 的人也能加密，所以独立可信 snapshot digest 始终必需。

## 独立自部署工具依赖及 doctor

需要 Node24、官方 age CLI，以及 Python>=3.9（stdlib tarfile/ctypes），均为自部署工具依赖。现有 Node24 服务镜像没有被修改，**不声称镜像已自带 age/Python**；独立离线 tool 镜像、Linux 容器实际验收另批。所有参数必须为 canonical 绝对路径；binary 不可被 group/other 写。age binary 每次启动前按 operator 提供的可信 SHA256核验，不从 ciphertext 或其同可写 sidecar 自动取信。

```sh
NODE24 candidate/packages/tooling/ops-age-backup.mjs doctor /srv/private-work /opt/pinned-age/age \
  --age-sha256 TRUSTED_BINARY_SHA256 --python-bin /usr/bin/python3
```

`doctor` 实际检查 Node24、pinned age 可执行、Python版本/库和当前 work filesystem 的 exclusive rename 能力。Darwin 使用官方 SDK `sys/stdio.h` 的 `renamex_np(..., RENAME_EXCL)`；Linux 使用 [renameat2 RENAME_NOREPLACE](https://man7.org/linux/man-pages/man2/rename.2.html)。不支持、跨 FS 或不安全目录即拒绝，不降级为可覆盖的普通 rename。只在 macOS/APFS 主机实际运行了本批；Linux branch 不冒充已运行。

work 根与最终目标 parent 必须同 filesystem，且是当前 UID 所有、0700、非 symlink 的 canonical 目录。目标必须不存在，包括空目录与 symlink；atomic no-clobber 在最终提交时仍拒竞争者。restore target parent 应为独立待审核区域，禁止指向活跃部署。ciphertext 可存储于单独备份卷，但恢复 work 需放目标卷。

## CLI 与密钥边界

先通过原 supervisor 对**自己管理的**五服务 quiesce，再原 `backup NEW_PRIVATE_SNAPSHOT`。该调用负责 SQLite checkpoint/OS排他锁及来源一致性；新工具不会对任意 live deployment 拷文件。可信 digest 从该成功结果经独立受信 catalog/人工审批保存，不能从待恢复 archive 自报值直接相信。

age identity 由官方 `age-keygen -o /srv/private-keys/backup.txt` 创建，只存在独立0700目录的0600普通文件，当前UID所有、非symlink、单hardlink。必须置于 deployment/snapshot/work 内容之外；不得纳入备份。加密端只需 public recipient，解密仅 `--identity-file PATH`；私钥内容不进 argv/env/输出。原 snapshot 中服务端签名私钥/凭证属于恢复数据，只会进入受控明文 spool 及 age ciphertext，不能导出到公共材料。

```sh
NODE24 candidate/packages/tooling/ops-age-backup.mjs export /srv/private-snapshot /srv/backups/backup.tar.age \
  --expected-digest TRUSTED_SNAPSHOT_DIGEST --recipient PUBLIC_AGE_RECIPIENT \
  --age-bin /opt/pinned-age/age --age-sha256 TRUSTED_BINARY_SHA256 \
  --python-bin /usr/bin/python3 --work-root /srv/backups/private-work

NODE24 candidate/packages/tooling/ops-age-backup.mjs restore /srv/backups/backup.tar.age /srv/recovery/new-deployment \
  --expected-digest TRUSTED_SNAPSHOT_DIGEST --identity-file /srv/private-keys/backup.txt \
  --age-bin /opt/pinned-age/age --age-sha256 TRUSTED_BINARY_SHA256 \
  --python-bin /usr/bin/python3 --work-root /srv/recovery/private-work
```

可选 `--max-bytes`（默认1GiB，tar/ciphertext/child plaintext输出上限）、`--max-file-bytes`（256MiB）、`--max-files`（50000）、`--timeout-ms`（每child120000）。均有限整数硬上限；tar header/PAX单次读取额外限1MiB，拒 link、hardlink、sparse、device、absolute/..、反斜线、控制字符、重复路径、父类型混淆及非白名单根。只恢复 `deployment.json/config/secrets/data` 与已验证 snapshot metadata；不会执行 archive 内内容。临时 staging 的 `.restored-from` 不会被误打进导出 tar。

age/Python子进程stdin关闭、不继承 credential env，不转发原stderr；超时/取消/输出超限实际 kill 并 await close 后才完成失败。age 可能先产生部分明文，只有完整认证成功且child物理close后才解析；所有 partial只留在0700workspace/0600文件，原ciphertext/source snapshot保持。成功提交、parent fsync完成后清理自己的明文spool；cleanup失败返回retained-private与workspace引用，不能把unlink称为secure erase。

## 提交语义、失败与恢复边界

任何 **提交前** crypto、archive、digest/SQLite/inventory、权限、取消或stage写入失败都不会创建 formal target；失败workspace及稳定code保留，不自动删除证据。成功输出 `commitState=committed`。进入最终 exclusive publication后若子进程close、parent fsync等不确定，则异常为 `commitState=unknown`，target可能已完整提交，**绝不删目标、重试覆盖或宣称target未变**。保留目标和workspace，operator独立核target inventory/marker/digest及durability后裁定；普通失败不能伪装成成功或自动启动。

每操作有字节/文件/时间界限；多操作及失败保留空间仍需操作系统quota、并发调度和人工保留策略。本工具不承诺全局临时卷配额、SSD安全擦除、crash后自动清理、NFS原子/持久性或断电灾备证明。生产必须使用可控本地FS、受控加密卷/tmpfs及容量策略，单次 work 可能同时保留 validated copy/tar/restored copy，应预留数倍上限空间。

恢复仅产生新 stopped candidate；需 operator 通过原 validate、签名受信 enrollment/rotation流程和真实HTTP验收后再接流量。age及旧snapshot digest不提供“必是最新”防回滚语义，需独立备份目录/签名水位与RPO选择；服务全量最新密钥撤销、TTL/离线客户端影响、生产TLS、监控告警、异地副本、RPO/RTO及定期故障演练仍保持 C35 待办。

## 实际验证与复跑

独立测试先在新私有目录生成与生产隔离的三域P256及fixture凭证，真实启动五个random-loopback服务，HTTP写release/config/upgrade/debug/telemetry、quiesce、原SQLite snapshot。实际age加密、解密、原digest restore后五服务重启读回artifact/source-map、三域P256、debug及遥测原字节。另覆盖最后chunk篡改/截断/错identity、有效age但坏digest/坏snapshot、恶意tar、已有/并发目标、超时/取消child物理退出、输出限额、post-rename fsync unknown以及故意由child stderr输出private identity不外泄。故障stub只检验进程/提交/脱敏合同，不能当作age密码验证；真正加解密及损坏测试使用官方age binary。

```sh
FOUNDATION_OPS_AGE_TESTS=1 TMPDIR=PRIVATE_TEST_TMP OPS_AGE_TEST_ROOT=PRIVATE_CANDIDATE_ROOT \
  NODE24 --test candidate/packages/tooling/ops-age-backup.test.mjs
```

测试目录必须有独立bin/age、bin/age-keygen、identities/correct.txt、wrong.txt、work、tests-private、evidence；测试保留合成source/snapshot及失败workspace，raw日志私有。候选作者allowlist为两个CLI/helper、独立tests/fixture及本任务文档；beforeSHA、dependency provenance、最终source hashes与安全摘要独立交Root，生产文件未改。

## R2 默认 CI / Linux 测试入口

真实加密测试必须显式 `FOUNDATION_OPS_AGE_TESTS=1`，否则21项明确skip；所有真实ops/fixture依赖import、private-root FS读取、age/keygen进程和fixture初始化均保持惰性。开启后缺绝对canonical私有root、工具或identity必须失败，没有固定私有路径fallback。`ops-age-optin.test.mjs`是不依赖age的可移植回归，验证默认guard下无FS/child初始化及开启后缺root/工具会失败。统一CI可跑21skip+5portable真实回归；这不表示21项age门禁在CI通过。

Linux job显式开启，`OPS_AGE_PYTHON_EXECUTABLE`可指完整已安装的Python；测试在enabled内部解析其canonical路径，适配Debian `/usr/bin/python3`合法symlink，不复制解释器、不改变生产binary pin或身份校验。R1源码与证据独立保留；R2生产加密/归档代码不变，只改测试惰性、portable回归及文档。


## R3 受控测试目录前置检查

开启真实门禁前必须显式设置 `OPS_AGE_TEST_ROOT` 为绝对canonical、当前UID拥有且0700的目录，并设置 `TMPDIR=$OPS_AGE_TEST_ROOT/tests-private` 为同一个真实canonical目录（不能是/tmp别名或symlink）。root下 `work/tests-private/identities/evidence` 都必须为当前UID私有0700目录；`bin/age`、`bin/age-keygen`及两份identity事先由operator独立准备。缺evidence或TMPDIR错误在动态import ops/fixture、运行age-keygen或任何服务启动前就稳定失败，不拖到afterhook才ENOENT。无自动mkdir或固定目录fallback。

R3仅测试preflight、两项portable负例与本段文档修订，加密/归档/fixture字节与R1/R2不变。默认21明确skip+5项portable通过仍不算真实age门禁；缺evidence以及unset/symlink TMPDIR负例使用非可执行dummy文件与child启动guard，证明失败早于child/fixture数据创建。R2旧独验失败现场保留，不能把环境补齐后的通过覆盖原始记录。
