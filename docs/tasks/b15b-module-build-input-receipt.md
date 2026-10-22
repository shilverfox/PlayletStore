# B15b 模块构建输入回执

本片修复模块描述变更后，旧输出仍可校验、或被重新贴成新版本的问题。回执属于受信本地构建工具的文件证据，不是签名、原生运行时实测、上传授权或宿主模块授权。

## 实际实现

- `module-build-receipt.mjs`：逐文件读取模块目录中所有普通文件，包含描述原始字节、解析后的完整描述、嵌套 imports、图片和其他资源；拒绝 symlink、特殊文件和越界路径。记录真实 `describeRuntime` 的 runtimeId/组件/输入摘要，以及构建脚本、配置、锁文件、校验工具和已安装主要构建工具版本。保留原生 generated inputs 缺失时的硬拒绝，不生成替代基线。
- 回执固定存放 `artifacts/runtime/module-build-receipts/<platform>/<moduleId>.json`；不进入模块制品目录，因此不进入 artifact inventory，也不产生 manifest 自引用。
- 构建按精确 platform/moduleId 取得独占锁，先失效旧回执，再核对输入、清理受控输出并运行实际 CLI。只有 child 成功、Federation 引用有效、输入前后相等且发布前再次确认输入/输出相等，才 fsync 临时回执、原子 rename 并 sync 父目录。
- buildId 从完整受验证输入、输出摘要及回执版本/范围派生。不能仅凭当前入口源码与 runtimeId 为旧输出重造 buildId。
- 生成与校验 manifest 都先核对当前输入、当前输出与回执。校验还核对描述元数据和 buildId。缺旧回执要求重建；描述版本、路由、原始 JSON 排版、资源、源码、配置、基线或输出漂移均拒绝。
- 生成器复制新回执工具，并在生成模块 README 中说明依赖安装/native codegen 准备前置条件。
- 保留 host.modules={}、SDK capability、平台和 runtime 兼容门禁。新增 descriptor 不会注册宿主 remote、签名信任或业务权限。

## 中断与边界

SIGKILL 会留下 `.moduleId.building` 目录锁；后续构建/manifest 操作明确失败，需要人工检查确认无活跃进程后清理该精确锁。工具不自动采纳残留输出、不自动把旧产物补写回执，也不宣称并发恶意文件替换或断电的端到端事务能力。

文件读取使用 no-follow/nonblocking + fd regular/inode/size/mtime/ctime 检查；模块/输出树最多 8192 文件、单文件 128MiB、总 512MiB，回执最多 8MiB。配置和模块字节按实际字节 hash；既有 runtime-baseline 保留其工作区路径规范化规则。

回执覆盖模块目录、明确列举的构建配置/工具和既有 runtime-baseline 读取范围；不声称 rspack 任意插件/外部 import/任意环境变量的完整动态依赖图追踪。既有锁定安装/构建环境与发行门禁仍然需要。该回执可以被具有工作区写权限的主体修改，不代替 CI 签名或不可变制品库。

## 验证

```sh
node --test packages/tooling/module-build-receipt.test.mjs packages/tooling/module-definitions.test.mjs packages/tooling/create-project.test.mjs packages/tooling/runtime-baseline.test.mjs packages/module-contracts/artifact-manifest.test.mjs
```

53 项实际 Node/文件系统/父进程 CLI 用例，0 skip：新回执 13、原模块描述 7、项目生成 10、runtime 3、artifact 合同 20。新测试中的子 bundler 是显式 synthetic fixture CLI，不是实际 Re.Pack 编译；generated/native 文件与 package metadata 使用本仓真实字节的缩小清单。测试覆盖 descriptor/raw bytes/import/image/add/remove/config/runtime/output 漂移，子 CLI 非零/信号/输入变化/缺输出、真实进程组 SIGKILL 后无回执、旧锁保留、symlink 隔离、缺 codegen、manifest 篡改与依赖门禁。

证据：`artifacts/p1-batch15b-generic-module-peer-review/receipt-regressions-53.log`。Root 将在已准备实际双端 codegen 的独立生成工程上更新最终工具并做真实 Re.Pack 第三模块全闭包重验。

另保留一次执行路径错误的完整记录：agent 在收到 Root 取消前完成了根工程 demo_a Android 本地产物重建，未执行其它 module/platform 分支，未安装/启动/上传/修改服务。旧 foundation manifest 被清输出移除，之后停止进一步产物操作。没有即时 before inventory，不能以近似历史版本声称精确改前现场或自行恢复。after 目录+receipt 已独立归档，见 `root-demo-a-unintended-build.json` / `root-demo-a-after-unintended-build-archive.json`；该事件不作为 Root 独立项目最终验收。

## r2：runtime 基线写入边界

`generate-module-manifests.mjs` 的 `artifacts/runtime/<platform>.json` 目标现在必须不存在或是无 symlink 父链的普通文件；FIFO、目录、symlink 都明确拒绝。通过同目录随机临时文件 `O_EXCL|O_NOFOLLOW` 写入、文件 fsync、原子 rename 与目录 fsync 发布，rename 前再次检查目标及父目录。rename 前失败保留旧基线文件；rename 后目录同步失败会报告失败，不能声称旧文件仍在。临时文件清理仅作用本次生成的精确名字。

新增三个实际文件系统/CLI 用例：symlink/FIFO/目录目标阻断且外部字节不变；普通文件替换后 inode 变化、无临时残留且完整 manifest 校验通过；通过显式 fs rename 故障注入，使真实 CLI 写完临时文件后返回 EIO，验证旧基线/回执保留、无 manifest 生成及临时残留。r2 总计 56/56、0 skip（新回执 16 + 原 40），日志 `receipt-regressions-r2-56.log`；r1 的 53 项日志与归档保持原样。不运行根工程或独立工程实际 Re.Pack，由 Root 在独立工程验收。
