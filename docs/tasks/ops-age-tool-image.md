# C35 age 工具镜像与独立 CI job

这组源码把已实际验证的 age 备份恢复路径做成可从可信公开依赖重建的独立 Linux arm64 工具镜像和 provider-neutral CI job。它不修改五个运行服务、不内置生产 identity，也不修改原明文私有 snapshot 流程。生产加密/归档/digest恢复代码复用 `ops-age-backup.mjs` / `ops-age-archive.py`，不是第二套 crypto。

本候选源码尚未跑过新 Docker image/job。旧独立 Linux 镜像 `bb88dae581e0f0810cc16e718127812cf203adca8ef42829030778e8f8d67adb` 已实测21真实+3portable/21skip；Root R3在macOS另验21真实+5portable。本候选切换成R3输入、重新npm ci、最小context和新CI生命周期，须另起全新job实际构建运行后才能记新门禁。纯测试中的Docker state/volume是合同模型，不是实际daemon竞态或设备证据。当前仅支持目标linux/arm64，不宣称x64已通过。

## 依赖与固定信任输入

`packages/tooling/ops-age-image/inputs.json` 编译固定如下来源；任何升级须重审pin、许可证、源码SHA及真实故障回归。

- Node24.22.0 base：`public.ecr.aws/docker/library/node@sha256:156e9bc7a0a267cc6ca77b4283e32b123479342df684ce297455d7b95ff5a6b5`。2026-10-18直接GET官方registry manifest返回200、1931bytes且body SHA精确匹配；manifest内独立config digest为 `b3b84798a1d94a7e155f059b3a2f125725578d0738e404fd6d976cf2dcd11912`。不能用local imageID/RepoDigest字符串代替此核验。CI每次重新GET固定manifest，遇429/缺失/字节不符直接失败，不退回tag/cache。参见[Docker digest pull合同](https://docs.docker.com/reference/cli/docker/image/pull/)与[registry manifest API](https://docs.docker.com/reference/api/registry/latest/operations/GetImageManifest/)。旧探测的重复GET 429也保留，没有隐去。
- age1.3.2：从[官方release](https://github.com/FiloSottile/age/releases/tag/v1.3.2)获取Linuxarm64 archive，SHA256 `6b8dc4333c53a5a57c9e5834e3a48f92605d7154014cd07269ff3327db5d37f4`；archive及两个binary、[BSD-3-Clause LICENSE](https://raw.githubusercontent.com/FiloSottile/age/v1.3.2/LICENSE)均独立pin。完整archive已知有插件/inspect工具，但严格核九个member集合后仅提取age与age-keygen；插件不安装、不进入PATH，ops入口拒plugin/passphrase/SSH identity。Sigsum尚未独立密码验证，不能称已验证供应链全部证明。
- Python：不从别的镜像复制解释器。镜像内从固定官方 `https://snapshot.debian.org/archive/debian/20261015T000000Z bookworm main` 以APT签名校验安装完整Python3.11和传递依赖，七个Python deb额外校验SHA；旧实际门禁为22个新增包。历史快照仅per-source `check-valid-until=no`，HTTPS/GPG保持启用，失败立即停止。现Node服务镜像不因此自动获得Python/age。
- Node slim缺系统CA。仅把该固定Node release自带 `tls.rootCertificates` 的公开Mozilla CA数据导出到新image `/etc/ssl/certs/ca-certificates.crt`，不读取host/system/extra CA或私钥；记录实际count/bytes/SHA到`/opt/provenance/bootstrap-ca.json`，不打印PEM。[Node官方合同](https://nodejs.org/download/release/v24.20.0/docs/api/tls.html#tlsrootcertificates)说明CA集随release固定。旧实际值121/181305bytes、SHA `1f20173c6c5bd4e836fbd5d025ec4eb7464e1521439cde2fea0aca3122c7a1a9`，新job仍需读回，不凭旧值报成功。
- npm：只选debug/telemetry两组package+lock；每个resolved必须为registry.npmjs.org HTTPS，sha512 integrity存在，拒link/hasInstallScript；镜像执行 `npm ci --omit=dev --ignore-scripts --no-audit --no-fund`。两个新独立cache在`/opt/private-build-cache`，user/global各为新空npmrc，绝不拷host node_modules/.npmrc或把host token作为buildarg/env。参见[npm ci官方合同](https://docs.npmjs.com/cli/v11/commands/npm-ci/)。registry正常获取开源固定依赖，不新增运行时SaaS服务。

以上primary来源核验日期2026-10-18。pin保证所选依赖/源码与验收可重复，不承诺APT/npm时间戳、Docker config Created等造成的最终image字节完全一致；每次记录新的actual immutable imageID。

## 准备最小context（不接触Docker）

需要Node24、可写的当前UID0700私有父目录。`prepare.mjs`只读取compiled25源路径（含R3两项测试、fixture及两组package+lock），再加入四个build输入与官方age archive/license。逐级拒symlink、hardlink、文件变化、超限及明显raw私钥；不遍历/拷整个仓库或运行任何选中源码。stage文件固定0644、目录0755，只含公开源码/依赖，context父目录仍0700。失败保留新context，不覆盖已有目录。静态清单不是通用secret扫描器，可信提交自身仍需review。

```sh
node packages/tooling/ops-age-image/prepare.mjs \
  --source-root ABSOLUTE_CANONICAL_REPO \
  --output ABSOLUTE_PRIVATE_PARENT/new-context
```

默认通过HTTPS获取两个官方asset，90秒总界限及32MiB字节上限，redirect限官方GitHub域、SHA不符拒绝。离线可指定 `--age-archive ABSOLUTE_CANONICAL_FILE --license ABSOLUTE_CANONICAL_FILE`，仍逐SHA核验，不从固定私有路径fallback。输出manifestSHA256与context清单；单独保存此out-of-band摘要供审批/CI，不从可被替换context自己推断信任。

实际stage为32项manifest文件加manifest本身共33文件，没有npm输出/服务DB/identity；后续源码变更后必须重新prepare并批准新的digest。`ci`及Docker build都要求同一expected digest：Dockerfile通过 `ARG EXPECTED_CONTEXT_SHA256` 再校验完整文件集合与每个SHA，防准备→daemon传送间出现未批准输入。context-manifest自身不自哈希，expected SHA来自外部。

## 显式 CI job 与并发边界

普通 `node --test packages/tooling/ops-age-image/ci.test.mjs` 只运行portable FS/child/合同回归；不访问Docker daemon或真实registry，不需要age/identity。导入/无opt-in调用CI绝不创建job。真正运行必须明确开启下列变量并审批本次全新job。示例仅命令模板，不代表已执行。

```sh
FOUNDATION_OPS_AGE_IMAGE_TESTS=1 node packages/tooling/ops-age-image/ci.mjs \
  --context ABSOLUTE_CANONICAL_NEW_CONTEXT \
  --expected-context-sha256 REVIEWED_64_HEX_DIGEST \
  --run-id UNIQUE_LOWERCASE_JOB_ID \
  --output-private ABSOLUTE_PRIVATE_PARENT/new-job-evidence \
  --docker-context EXPLICIT_LOCAL_CONTEXT
```

只读发现明确context时使用原HOME及DOCKER_CONFIG的context metadata；之后只用解析出的unix socket+新0700空Docker config，不修改用户global context/daemon/DNS或读取/传递registry凭证。当前tcp/TLS远端daemon不支持，必须明确失败而非暗切默认daemon。

每attempt生成独立128bit随机owner nonce。逻辑job用固定volume名做daemon reservation，preflight新名字不存在后立即volume create（**在build之前**），再检查job+nonce+CreatedAt；Docker可能无错误地[返回已有volume](https://docs.docker.com/reference/cli/docker/volume/create/)，因此无本nonce的输家绝不build/挂载/删除。各attempt的imageTag与containerName同时含nonce，build以后以及mount/start/完成时再次核volume，防同id并发与ABA共享。遇冲突或旧volume不得reset/relabel/reuse，operator另选fresh job ID。此协议的实际多进程daemon门禁仍须新job验，不把模型测试称实际并发通过。

CI build带`--no-cache --pull=true`，每次实际使用新image内私有npm cache，不复用host cache或静默跳过安装；不会prune旧layer。新image以actual `--iidfile` immutable ID运行；container create回传完整ID后绑定job+nonce+image，所有后续start/cp/kill/wait/inspect用该ID。create命令若逻辑取消但物理结果已晚到，cleanup按nonce名字只读发现，再严格验证nonce/image并绑定实际ID；名字被ABA复用或owner不匹配时拒绝kill。无任何image/container/volume自动rm或prune。

runtime固定UID10001、read-only root、network none、无port/cap-drop ALL/no-new-privileges/pids128/768MiB/2CPU，唯一新local volume在/private。只在其0700目录生成两份新age identity和合成五服务HTTP/SQLite状态；从image校验官方bin与25source SHA，写一次性owner marker（wx，原container不可restart复用）。R3真实suite显式 `FOUNDATION_OPS_AGE_TESTS=1`、canonical TMPDIR=/private/tests-private、evidence等齐全，21real/0skip；另默认5portable/21skip。SQLite/P256/HTTP都是真执行，不关闭系统签名/权限来过测。

每child stdin关闭、私有0600日志、不转发原stderr。token body64KiB、manifest2MiB、命令输出4MiB；UTF8跨chunk解码，短写循环，EIO/close故障稳定失败。超时/取消要kill准确CLI child并await close；运行中的own container另外严格验owner后kill其immutable ID、wait与inspect真实终态。若host证据盘EIO/满盘，失败分支的cleanup控制允许仅保留有限内存receipt而不被日志写失败阻断，仍须owner验证与实际终态；正常构建/测试不允许无日志成功。daemon不响应时最终runtimeTerminated=false保持unknown，不谎称已停止。runtime240秒，控制cleanup各20/30秒；整体15分钟信号界限后仍允许有界cleanup。**Docker build CLI结束不等于daemon build worker物理停止**：取消/异常若无法确认则记录buildState=unknown，保留新volume/日志/可能image，不继续runtime、不声称后台已无工作，交operator只读裁定，禁止global kill/cache清理。源码准备/构建网络或disk限额失败同样不伪成功。

CI通过同时要求actual container exited0/OOMfalse、正确attempt/image/createdID、固定隔离与唯一卷，以及scope/context绑定的strict result、doctor真支持no-clobber、21+5/21skip等精确计数。只有JSON写status=passed、缓存旧result、普通脚本exit0、计数0、错context或错nonce不能通过。raw日志/合成key/DB/失败workspace保留volume，host原始证据在0700新output；公共材料只白名单receipt/摘要，勿把整个volume上传为普通CI artifact。需operator独立quota、retention和加密artifact存储；脚本不自动删除来省空间。

## 自部署运维使用与剩余门禁

最终image默认ENTRYPOINT只是原ops-age CLI，不自动启动服务或生成生产identity。operator应在独立受控卷准备UID10001拥有的0700 snapshot/work/keys/out父目录与0600native identity，使用image的`/opt/age/age`和canonical`/usr/bin/python3.11`；私钥只作为受控file路径，publicrecipient可传argv。工作区和新formal target必须同FS，可信snapshot digest由独立渠道提供。原snapshot及失败workspaces保留，进入exclusive commit后的unknown状态不能删目标/覆盖重试。具体export/restore参数沿用`encrypted-ops-backup.md`；不要把运行服务的热DB当snapshot直接加密。

新job实际验收还须：新主机官方manifest/config/layers可获取；完整APT与npm网络构建和许可证readback；严格context证明；R3 image21real+5portable；daemon同id竞争/nonce输家与取消/ABA；失败保留、不碰旧对象；private key不进入image层或公开日志。当前源码/pure/prepare不是这些真实Docker门禁。既有停止`foundation-c35-age-test-g2tlsz9g-r1`和其volume完全不动。

生产工具镜像分发/签名/更新、backup调度、权限与磁盘quota、TLS/监控、异地副本、最新snapshot选择、RPO/RTO及生产恢复演练仍是C35后续任务；此工具包不代表C01—C36/H01—H08全交付。
