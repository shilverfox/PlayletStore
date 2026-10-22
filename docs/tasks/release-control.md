# C26/C27/C28 自部署发布控制面首批

负责人：release_control 子 agent；整体整合/评审：主 agent。日期：2026-10-13。依据整合方案第 7–10 节与待开发清单 C26/C27/C28。代码范围仅 `services/release-api/**`，没有修改总进度或客户端。

冻结契约详见 [release-api README](../../services/release-api/README.md)。本批是服务 API 首批完成，不等于三个 C 项或三端平台已整体验收。

- [x] Node 24.19 原生 SQLite WAL/FULL，自有文件 blobstore；独立 SQLite OS 锁禁止同目录并行实例，SIGKILL 自动释放。
- [x] app/module catalog，可信公钥验证已有 SignedArtifact，版本/制品不可覆盖。
- [x] 全量单文件流式上传、size/SHA-256、路径边界和范围拒绝，完整清单/Federation 引用复验后原子目录提交；取消与中断清理。
- [x] 不可变多平台 release 草稿、依赖/runtime/SDK/能力/OS 检查、环检测、diff/validate/publish 与 release P-256 签名。
- [x] Android/iOS/Harmony 分平台门禁 attest；production 要求 device；请求一端时只检查该端门禁。
- [x] generation CAS、持久幂等、指针历史、稳定匿名分桶、灰度停止与历史目标回滚。
- [x] 环境 RBAC、权限子集 CI 凭证、hash-only 存储与撤销、跨环境制品晋级来源/目标双授权。
- [x] 5 分钟 artifact grant 与 revoke/expire；授权与下载审计；私有 source map 流式归档/buildId 关联，client 无权读取。
- [x] 健康回执历史决策检查、去重、按 release/platform/generation/outcome 统计，匿名安装标识只留 hash。
- [x] Dockerfile、零依赖 lockfile、启动/config/安全部署/签名与 API 文档。
- [x] 10 组 Node 内建测试通过：真实 HTTP、SQLite 重启、上传 socket 中断、真实子进程 SIGKILL、并发 CAS、环境越权、幂等重放、门禁、source map、授权过期/撤销、磁盘文件篡改等。
- [ ] 管理后台页面与人类登录/session/反向代理整合。
- [ ] S3 兼容 blob provider（整合文档首版目标仍保留）；当前仅 local files，不能当作 S3 方案已完成。
- [ ] release resolve/授权文件 URL 在三端下载安装 transport 的适配与完整消费验收。
- [ ] 真实模块上传→三端加载→健康回执→灰度停止/回滚的端到端证据。
- [ ] 自建 CI runner 的外部门禁 attest 与签名/发布闭环。
- [ ] 真实容器/TLS 部署（本机没有 Docker daemon），固定镜像 digest。
- [ ] 磁盘耗尽/总存储配额、retention、备份恢复/断电/密钥轮换演练、监控，属于 C35 未验收范围。

验收命令：`node --test services/release-api/*.test.mjs`（锁定 Node 24.19.0）。可纳入主 agent 总 verifier；合成 fixtures 不具备真机证据效力。API 下载路径为 `baseUrl + '?path=' + encodeURIComponent(file.path)` 并携带 grant header；当前公共下载器若仍使用 URL path 拼接，必须适配后再标记接入。

限制：服务单进程/本地磁盘；不承诺 NFS、多副本、自动健康晋级或无限期无人值守运行。停止部分推广后新的解析全部回 baseline，已执行 JS 要在客户端下次更新/冷启动才生效。授予门禁写权限的是 trusted admin，并不验证 evidence 字符串所描述的真机行为。
