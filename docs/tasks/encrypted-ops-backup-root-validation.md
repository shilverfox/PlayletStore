# 自部署加密备份工具：Root 验收

日期：2026-10-18。新增 6 个源码/文档路径已合入。工具通过成熟的开源 age CLI 加密可信的 quiesced snapshot，恢复时完整认证后再走原有 digest、库存、SQLite 与签名校验，只发布到新的停止态目录。

- [x] Root 核验 R3 公开交付与源码，20 项依赖源码保持原 SHA，366 个 npm 依赖独立复制；使用新私有目录、新身份密钥、新五服务测试数据实际复跑。
- [x] macOS：真实 age 加解密、五服务 HTTP/SQLite 恢复后重启、错误密钥/篡改/截断/恶意 tar、并发目标、超时取消、提交不确定及 stderr 脱敏，21/21；默认 CI 5 项可移植测试通过、21 项真实依赖测试明确 skip。
- [x] Linux arm64：官方 age1.3.2、完整 Python3.11.2、Node24.22.0；实际独立容器 21/21，默认 R2 测试 3 pass / 21 skip，真实 renameat2 no-clobber doctor 通过。容器以 UID10001、network none、只读系统盘运行，唯一新私有卷保留。
- [x] Root 独立读取停止态容器，核验实际 image 的 392 个源码/依赖、官方 Linux 二进制 SHA、证书来源、doctor 和测试计数；R2 运行的加密、归档、fixture 与合入 R3 字节一致。R3 仅加强测试目录前置检查、增加两项可移植负例与文档，不能把 Linux 默认 3 项说成 5 项。
- [x] Node slim 缺系统 CA 的初次构建失败原样保留；新镜像仅导出其固定 Node 自带 121 个公开 Mozilla CA，再经 HTTPS 与 Debian GPG 验证安装完整 Python。未关闭 TLS/签名验证、未修改 daemon/DNS。
- [x] 合入后全量本地 CI r17：979 项输入一致，Node 1007 pass / 707 skip / 0 fail，React 96/31/8/25/8/4，类型/lint 通过。
- [ ] 将实际验证的独立工具镜像与显式 opt-in job 整理成可复现的仓库构建/CI 入口。
- [ ] 生产 TLS/身份、备份目录和最新水位、异地副本、容量策略、密钥运维、监控告警、RPO/RTO 及定期恢复演练。

源码入口为 `packages/tooling/ops-age-backup.mjs`；依赖 Python≥3.9 与固定 SHA 的官方 age，原 Node 服务镜像不宣称包含这些依赖。age 的 Sigsum proof 未独立验签，仅核官方 HTTPS 资产 digest。加密认证不能替代独立可信 snapshot digest，也不证明备份是最新。失败明文仅留在私有工作区；成功清理不称为安全擦除；最终发布后 fsync/子进程结果不确定时保留目标与现场，不自动删除或重试覆盖。

Root 第一轮复跑因未配置文档要求的 canonical TMPDIR 失败，另暴露 evidence 目录前置声明遗漏，均保留原日志；R3 增加启动服务前的稳定拒绝检查。Root Docker cp 首次因只读目录权限提取失败，改为安全提取原始 tar 后逐 SHA 核验，未重启或改动被测容器。

[macOS 独立验收](../../artifacts/p1-c35-root-age-validation-r5/validation.json) · [Linux 实际容器验收](../../artifacts/p1-c35-root-age-linux-validation-r2/validation.json) · [使用及恢复合同](encrypted-ops-backup.md)。
