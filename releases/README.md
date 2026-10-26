# 可恢复交付归档

当前本地测试发行物为 [2026-10-25 RC3](foundation-sdk-20261025-tested-r3/release.json)，包含 41 个版本依赖包。发行包、SHA256 和元数据一起纳入 Git；对应的测试源码基线是 `4867a58`，后续维护提交不会改写该压缩包或以相同版本重新打包。

在归档目录执行 `shasum -a 256 -c SHA256SUMS` 校验后解压，按 [快速开始](../docs/foundation-v2/quick-start.md) 接入。包内 `packages.json` 记录精确坐标和逐包校验值。

目前没有配置 Git 远端，长期 registry 和独立 CI 按约定暂不部署。这是本地可恢复的版本交付，不代表已发布到远端或已经完成生产签名、真机及鸿蒙发布门禁。
