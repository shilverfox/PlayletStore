# C35 可复现加密备份工具镜像：总控验收

当前验收截点：2026-10-18，唯一新 R2 job 已真实构建并运行通过，8 个作者路径已由 Root 精确合入。合入后统一 CI r20 有一项既有发布 CLI HTTP 测试出现 `ECONNRESET`（1,098 pass / 718 skip / 1 fail）；该测试原样单独复跑通过，后续含 R4/H20 的统一 CI r21 全部通过；r20 保留失败，不改写为成功，精确连接重置原因尚未证实。

- [x] 独立新 Colima daemon 从空镜像库存执行 `--pull=true --no-cache`，按固定官方 Node manifest、Debian HTTPS snapshot 和 npm lock 安装依赖；未复用旧应用镜像。
- [x] Node 24.22.0、Python 3.11.2、age 1.3.2、UID 10001；实际 enabled 21/21、0 skip、0 fail，默认 5 pass / 21 skip。
- [x] Root 从精确 stopped container 独立读回原始 TAP、provenance、25 个实际运行源码和 33 文件 context（32 payload 加 manifest），逐 SHA 对外部冻结输入核验一致。
- [x] 实际容器 exited 0、无 OOM，根目录只读、network none、cap-drop ALL、no-new-privileges，仅挂载本次私有证据卷；未重新启动或删除对象。
- [x] 独立 VM 的 resolver 修复限定于本次实例；旧默认环境、容器、卷及用户上下文保留。
- [x] 独立真实 daemon 专项仅运行一次，7 项通过；Root 核验 226 份原始证据并直接读回 5 个容器与 3 个卷，四 exited/一 created，旧 R2 容器完整 inspect 未变。机器专用 probe 仅归档，没有合入生产工具。
- [ ] A4 管理员复制 nonce/CreatedAt 的重放、完整 caller 与 build 取消未覆盖。
- [ ] 正式部署 runner、生产 TLS/身份/告警、异地备份与恢复 RPO/RTO。

实际 image：`sha256:dad9f00b94a4504b528267eea46ee2abfe3820650f81f3d4956f7931ef72c18e`。本次数据和合成测试密钥保留在独立私有卷，未复制至文档归档。

[Root 独立实际验收](../../artifacts/p1-c35-age-image-root-job-r2-validation/readback-r2/validation.json) · [精确合入](../../artifacts/p1-c35-age-image-root-job-r2-validation/source-merge-validation.json)。Root 验证脚本首轮误将 33 个 context 文件当成 33 个 payload，已保留该验证错误并修正为 32+manifest；产品构建和测试没有因此失败。

以下为 R1 失败冻结记录，保留其当时范围，不覆盖上方当前结论。

日期：2026-10-18。现有 age 加密恢复核心已合入，macOS/Linux 各 21 项真实测试的历史成绩保留。本片新增八文件候选尚未合入，新的镜像与 CI job 未通过，不能用旧容器成绩替代。

- [x] Root 独立复制并核验八个候选作者文件及 25 个真实主工程输入，实际复跑 22/22 测试；测试包含真实 Node 子进程退出、取消、日志故障，Docker 竞态部分仍是合同模型。
- [x] Root 独立准备最小 Docker context：33 文件，摘要 `767af7d9a3bd965d03ce5d87ac842be634bab5ce7c88779f55e39b760865a621` 与候选一致，无主机依赖目录、生产密钥或数据库。
- [x] 总控批准的一次独立新 job 已真实执行。主机端官方 registry manifest/config digest 预检成功。
- [ ] 实际 Docker 构建失败：Colima daemon 在固定官方 Node base 的 `--pull=true` 阶段无法解析 `public.ecr.aws`，向 `[::1]:53` 查询得到 connection refused，尚未构建最终镜像或创建运行容器。
- [x] Root 独立查询确认本次 image/container 不存在，reservation volume 的 owner nonce 和 CreatedAt 精确匹配；失败日志、卷均保留，未自动重试或更改共享 daemon/DNS。
- [ ] 调查独立 Colima profile/daemon 的可行修复方案；独立环境创建及新 job 需先由总控审核具体范围。
- [ ] 新镜像内重新安装 npm、完整依赖与许可核验、21 项真实测试、daemon 竞争/取消边界、生产工具分发与备份运维仍待验收。

失败 job：`c35-age-root-20261018-r1`；nonce：`5e839cd817c71c0fb3856f765baa1ac6`；保留卷：`foundation-ops-age-evidence-c35-age-root-20261018-r1`。构建 daemon 后台状态按保守合同记录 unknown；没有声称 CLI 退出即可证明 daemon 无后台工作。

[Root 源码与独立 prepare](../../artifacts/p1-c35-age-image-root-review-r1/validation-r2.json) · [实际失败摘要](../../artifacts/p1-c35-age-tool-image-job-r1-failure/validation.json) · [Root 独立现场复核](../../artifacts/p1-c35-age-image-root-failure-validation-r1/validation.json)。

[7 项真实场景 Root 验收](../../artifacts/p1-c35-age-daemon-probes-root-validation-r1/validation.json) · [实际用例及边界](../../artifacts/p1-c35-age-daemon-probes-actual-r1/report.md)。
