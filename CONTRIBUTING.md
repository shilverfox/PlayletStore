# 基座开发与验证

本轮公共交付域由 `foundation.packages.json` 明确列出，旧能力逐项迁移，不以全量搬文件作为完成标准。

## 首批交付域的必跑命令

使用 Node 24，在仓库根目录执行：

```sh
npm ci --ignore-scripts
npm run delivery:verify
npm run delivery:format
npm run delivery:audit
```

- `delivery:verify` 包括严格构建、API 声明检查、新回归和仓库外实际安装；不替代原生／设备测试。
- 新增依赖写入包清单并更新 root `package-lock.json`。旧 mobile 的 Yarn 锁和 Harmony 锁文件保持独立，不混用安装命令。
- 修改公开声明先说明兼容性、版本和 CHANGELOG，再显式更新 API 基线；CI 不自动批准基线变化。
- 当前 SDK 历史导入转换是暂存构建桥接，不能用它扩大跨包源码耦合；新消费者只使用公开包名。
- 产品、开发工具和测试分别交付；包采用精确文件白名单。必要故障回归必须保留。
- 原生抽取／持久化格式／权限／恢复语义变更需要调用方、旧数据和降级回退验证；不得仅因代码长或测试多删除机制。
- 构建与临时目录遵循 [CLAUDE.md](CLAUDE.md)，复用缓存并在结束清理，证据只保留必要摘要与产物。

## CI

`ci/Jenkinsfile.sdk-delivery` 用独立无签名权限的 Node runner 验证 SDK。
既有 `ci/Jenkinsfile` 仍负责受信站点的三端发布流程。配置已写入不表示 runner 或私有源已经部署。

## 文档

当前入口放在 README 与 `docs/foundation-v2`；迁移任务写到整改看板。
旧决策原文及验收记录按来源保留，不能追溯改成新实现通过。
