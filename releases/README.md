# 可恢复交付归档

当前最新归档为 [R27 本地功能候选](foundation-sdk-20261102-candidate-r27/release.json)，含 43 包／931 发布成员，约 9.9MB。独立消费、默认回归及 Android 六阶段验收通过；原生和既有平台资格分范围记录。受控模拟器仍有分钟级延迟，未授予性能 SLO 或全部生产资格。

| 不可变归档 | 包数 | 范围 |
| --- | --- | --- |
| [2026-11-02 R27](foundation-sdk-20261102-candidate-r27/release.json) | 43 | 当前本地功能候选，精确范围和限制见封存资格快照 |
| [2026-11-02 R21](foundation-sdk-20261102-candidate-r21/release.json) | 42 | 本地不完整开发候选，原摘要与封存资格保持不变 |
| [2026-11-01 R1](foundation-sdk-20261101-candidate-r1/release.json) | 42 | 历史开发候选；原独立消费与升级范围见其快照 |
| [2026-10-25 RC3](foundation-sdk-20261025-tested-r3/release.json) | 41 | 历史本地测试发行物；不代表当前源码资格 |

当前状态与证据见[整改看板](../docs/foundation-v2/remediation-status.md)、[测试报告](../docs/foundation-v2/testing-report.md)。旧 GUI timeout 失败证据保留，不能由后续成功重写旧归档资格。

在所选归档目录执行 `shasum -a 256 -c SHA256SUMS` 校验后解压，按归档自己的README、BOM和 `packages.json` 接入。使用[源码快速开始](../docs/foundation-v2/quick-start.md)时不要混用不同候选的精确版本。所有旧归档和资格快照保持原字节；后续证明只能通过关联原摘要的独立声明补充。

当前没有Git远端；长期registry与独立CI按约定暂不部署。本地交付不授予生产签名、商店、物理设备或完整平台兼容资格。
