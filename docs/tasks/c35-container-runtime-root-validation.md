# C35 容器实际运行、停写备份与隔离恢复

日期：2026-10-18。加密恢复增量已通过 macOS/Linux 各21项真实测试并经 Root 独立核验，见[加密备份工具验收](encrypted-ops-backup-root-validation.md)。该增量不关闭生产运维/异地/RPO门禁。

2026-10-18，Root 实施和验收。本片完成真实容器交付验证；完整 C35、C33、C36 和全项目仍未完成。

## 最新隔离修订 r4

独立peer review发现旧预检只比较路径字符串，`state`与`state/.`会被误认成两个目录；普通Docker上下文过滤也没有覆盖示例中的bootstrap-token、S3凭证及未知state。已修复并实际复验，不将下方r3旧结果套用于新代码。

- [x] 主机先规范化路径，拒绝同路径、祖先/子目录及mount CSV分隔符；daemon内用BigInt dev/inode拒绝两个名字指向同一物理根。纯函数9项负例由peer独立复核；实际VM symlink alias双mount的inode相同且新预检拒绝。
- [x] 根`.dockerignore`改为39个明确的运行源码/依赖清单输入；`ops/Dockerfile.dockerignore`在支持它的builder中进一步缩到27项。不依赖本机legacy builder不支持的specific-ignore功能；根文件同样拒绝所有未知路径。原有独立API和console入口仍列入根允许表。
- [x] 实际新镜像上下文392.2kB；Dockerfile构建阶段真实import三个CLI入口，缺相对依赖即失败。独立临时context中2个允许源码存在，7个synthetic `.state/.cache/.git/bootstrap-token/s3-credentials/data/unknown-private`输入均实际未进入镜像。未放置真实秘密作哨兵。
- [x] 从原可信24文件快照恢复至VM的`restore-home-r4/state`，与`backups`互不包含；新镜像和新目录通过daemon只读预检、实际五服务、原凭证/URL/签名和数据读回、真实停止五listener的healthcheck负例、容器PID/StartedAt改变后的冷启读回、再次备份及owned容器/网络关闭。新增8检查点、35次HTTP请求通过。
- [x] 相关定向测试23/23、CI注册/范围20/20通过；CI现在纳入`ops/`、根package和两个Docker过滤规则，实际缓存身份会随部署规则改变。鸿蒙资源React和adapter严格类型检查也已纳入统一验证计划。

新控制镜像ID `sha256:46c3e86caac42c8f69107d634a848f3c703420dcc223a7af1dbe0ab06abb2859`。当前补充证据见 [r4验收目录](../../artifacts/p1-c35-container-isolation-r4)。这里证明目录/挂载隔离，不声称物理磁盘、灾备站点或生产秘密材料已经隔离。r3曾在backup树内恢复，保留为历史成功协议演练；该布局不再通过新policy。

## r3 历史通过范围

- [x] Docker 29.5.2 / existing Colima context；Compose 5.6.0 官方 release asset SHA 核对后，仅在独立私有工具目录加载插件，没有修改全局配置。
- [x] Linux arm64 Node24基础镜像实际下载，manifest/config/全部layers的 SHA 与长度核对、OCI导入、按 immutable manifest digest 构建；实际 Node24.22.0。
- [x] 本仓库 `ops/Dockerfile` 实际构建，debug/telemetry 锁文件 `npm ci --omit=dev --ignore-scripts` 成功；构建上下文约10.56MB，未传入工作区制品/缓存/私有state。
- [x] `docker compose config --quiet`、`ops-check` daemon只读预检、五真实服务健康端点通过。
- [x] 实际非root501:20、ReadonlyRootfs、Init、CapEff=0、NoNewPrivs=1、64MiB noexec tmpfs和五个127.0.0.1随机端口通过；容器向/app写文件实际EROFS。
- [x] 真实HTTP创建synthetic模块、上传三个签名库存文件和source map、发布generation1、配置revision1、upgrade策略、debug会话、telemetry事件与native crash BLOB。此为运维协议fixture，不是RN模块或真机运行证明。
- [x] 同目录第二supervisor因真实OS租约拒绝；active backup拒绝且无目标；五listener实际关闭后才备份。
- [x] 24文件快照、五SQLite完整/引用校验、blob/map实际SHA；错误外部可信digest拒绝且无目标。
- [x] 实际Linux中恢复到新目录，独立inventory完整相等；重建新容器并保留原五个宿主端口、全部原凭证/会话/发布身份；首次读回与再冷重启读回均通过。
- [x] 三次读回均核三个模块文件与map实际bytes、release/config/upgrade三个P256签名、generation1/revision1、debug会话和telemetry原BLOB；恢复状态可再次停写备份。
- [x] 15检查点、75次HTTP请求；新增健康探针与既有运维测试合计13/13、0skip；镜像内13个生产/锁文件与当前Root逐SHA相等。
- [x] 本轮owned运行容器和Compose网络已移除，私有源/快照/恢复数据保留；未prune或操作其它用户容器、镜像、设备。

基础镜像实际引用为 `public.ecr.aws/docker/library/node@sha256:156e9bc7a0a267cc6ca77b4283e32b123479342df684ce297455d7b95ff5a6b5`，控制镜像ID为 `sha256:54c4592ea4d6633305d29eac999e622bc123a81839efa5f5976dbd80acefe080`。这些是本次已核对字节的fixture输入，不是生产镜像批准。Docker Hub直接连接失败，未声称独立核对该registry的相同manifest；没有改VM DNS来绕过这一事实。

快照摘要独立保存在快照外：`50b3a9853e22e3f00c121534c0138bf9278ff9724893d62dbb70dfbdd89946f8`。恢复前的静态inventory相等已实查；启动后的audit/grant会合法新增，因此没有声称运行后的库仍逐字节等于旧快照。

## 修复及失败记录

首次使用macOS `/private/tmp`，而Colima只共享 `/Users/lee`，短挂载使daemon创建了空目录，应用正确拒绝 `private-root-required`。随后使用共享目录，进程在Unix控制socket初始化处未完成；没有把该观察断言成所有VirtioFS版本均不支持socket。实际成功方案改为VM原生 `/var/tmp/foundation-c35-aqphgx3i-r3`，保留0700/0600权限和同一supervisor协议，不绕开OS锁或停写要求。失败阶段与成功阶段目录分开保存。

由此补齐：`.dockerignore`拒绝无关输入；Compose精确端口变量、缺源禁止创建、healthcheck；`ops-check`支持daemon内只读配置与挂载预检。健康探针只请求固定本地五端口的 `/health`；配置先全部验证，再并行请求，拒绝公网host/零端口、redirect、超过4KiB/坏JSON/非ok/超时。它不读取签名私钥，不执行DB写入。

公开证据位于 [验收目录](../../artifacts/p1-c35-container-r1)。重现驱动 `artifacts/c35-container-exercise-r3.mjs` 使用独立私有fixtures，不能把其运维fixture的simulator gate理解为实际设备gate。原始现场 `/private/tmp/foundation-c35-container-aqphgx3i`；成功数据在Colima VM原生私有路径，含私钥/凭证，不归入公共归档。macOS provisioning输入在用户私有cache。仅保留允许公开的状态/摘要/源码/测试日志；没有复制snapshot或client credential文件。

## 仍待完整验收

- [ ] TLS/反向代理/域名、生产部署身份、实际站点策略和重启压力。
- [ ] 容量、错误告警、日志审计、加密异地备份和保留策略的真实部署。
- [ ] S3版本冻结/引用一致快照、独立桶恢复、RPO/RTO和跨地域灾备；当前仍明确拒绝缺适配器的S3备份。
- [ ] 真实设备trust/enrollment证明及密钥轮换；debug/telemetry/服务账号联动轮换。
- [ ] 自建CI runner、三端正式签名及真机质量门禁；本片容器服务不是移动端构建runner。
