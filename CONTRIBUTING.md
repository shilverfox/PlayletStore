# 基座开发与验证

本轮公共交付域由 `foundation.packages.json` 明确列出，旧能力逐项迁移，不以全量搬文件作为完成标准。

## 首批交付域的必跑命令

固定 Node 24.19.0（`.node-version` / `.nvmrc`）和 npm 11.12.1。在稳定位置安装后，在仓库根目录执行：

```sh
npm ci --ignore-scripts
npm run delivery:verify
npm run delivery:format
npm run delivery:audit
npm run delivery:retention:test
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

## 持久工具链与格式化

本机已验证的独立工具链位于 `~/.local/share/foundation/toolchains/node-v24.19.0`，不会依赖系统临时目录，也不修改全局 Node。使用 `tools/with-node24.sh npm run delivery:check` 可选择它。其他机器可以用版本管理器安装 `.node-version` 指定版本；若已有对应 Node 二进制和 npm 目录，可执行：

```sh
node tools/bootstrap-node24.mjs /absolute/path/to/node24 /absolute/path/to/npm
```

这里第二个参数是包含 `package.json` 和 `bin/npm-cli.js` 的 npm 包目录。工具会验证两者版本，复制到持久目录；已有不同二进制时拒绝覆盖。

格式化要求 Python >=3.9。JS/TS 检查覆盖整个 `tools/`（历史归档除外），Python 使用固定 Black。首次准备：

```sh
python3 -m venv .venv-format
.venv-format/bin/pip install -r tools/format-requirements.txt
npm run delivery:format
npm run delivery:format:native
```

`delivery:format:write` 写入 JS/TS/Python 格式；原生检查和依赖准备见 [原生格式器](tools/native-format/README.md)。原生检查在具备 Xcode、JDK 和 DevEco 的三端 runner 执行；它不转移到普通 Node runner。保留的长行字符串、故障输入和历史源码快照不作为重新手写或修改协议内容的理由。

`foundation.bom.json` 是已登记公开包的精确版本与原生坐标组合。`delivery:check` 同时拒绝 BOM 漂移；有意升级时先更新实际清单，再运行 `node tools/delivery/bom.mjs --write` 并审查差异。

测试发行物见 `releases/`。维护提交可以改变未发布源码的格式；下一次发布若归档字节发生变化，必须更新对应版本与 BOM，不得覆盖或以相同版本重发旧测试发行物。打包入口使用临时暂存与不可覆盖写入；相同字节允许复用，不同字节拒绝覆盖已有路径。
