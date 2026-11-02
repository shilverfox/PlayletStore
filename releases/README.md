# 可恢复交付归档

当前可下载的最新归档为 [R21 开发候选](foundation-sdk-20261102-candidate-r21/release.json)，含42个包；**封存时系统验收未完成**。必须以该归档内的资格快照和BOM判断范围，后续源码或局部测试不能自动提升其资格。

| 不可变归档 | 包数 | 范围 |
| --- | --- | --- |
| [2026-11-02 R21](foundation-sdk-20261102-candidate-r21/release.json) | 42 | 本地不完整开发候选，原摘要与封存资格保持不变 |
| [2026-11-01 R1](foundation-sdk-20261101-candidate-r1/release.json) | 42 | 历史开发候选；原独立消费与升级范围见其快照 |
| [2026-10-25 RC3](foundation-sdk-20261025-tested-r3/release.json) | 41 | 历史本地测试发行物；不代表当前源码资格 |

当前源码43包的诊断候选与上述下载分开记录：[当前状态](../docs/foundation-v2/remediation-status.md)、[测试报告](../docs/foundation-v2/testing-report.md)。Android GUI重载仍存在已记录的timeout，尚未封存新的完整验收归档。

在所选归档目录执行 `shasum -a 256 -c SHA256SUMS` 校验后解压，按归档自己的README、BOM和 `packages.json` 接入。使用[源码快速开始](../docs/foundation-v2/quick-start.md)时不要混用不同候选的精确版本。所有旧归档和资格快照保持原字节；后续证明只能通过关联原摘要的独立声明补充。

当前没有Git远端；长期registry与独立CI按约定暂不部署。本地交付不授予生产签名、商店、物理设备或完整平台兼容资格。
