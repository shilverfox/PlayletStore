# 验证工具清单与收敛方案

2026-10-26；分支 `codex/remediation-1`。本轮仅修订方案，不删除工具、不变更测试调度、不做原生构建。B 删除的四个旧生成器文件已扣除。

## 数据与范围

[逐文件附录](verification-tooling-inventory-appendix.md)覆盖 12 个目录、608 文件，含用途、调用方、环境、默认调度、实测结果、分类及执行建议。范围：`packages/tooling`、`tools/runtime-acceptance`、`tools/release-boundary`、`tools/delivery`、`tools/registry`、`tools/artifacts-retention`、`tools/native-consumer`、`packages/foundation-native-debug`、`packages/foundation-native-metadata`、`packages/foundation-protocol-vectors`、`apps/mobile/scripts`、`apps/harmony/tooling`。

正常环境数据来自 Claude 对 192 个测试文件的逐个执行：不开原生开关、每文件上限 180 秒。原始结果见 [verification-tooling-test-status.tsv](verification-tooling-test-status.tsv)，SHA256 `65dafee92911eda37c32fbdd7600fbee6f9dd458624793ab6390add2f0044078`。逐文件日志未入库；需要时用 `tools/with-node24.sh node --test <文件>` 单独复现。

| 默认调度 | 默认结果 | 文件数 |
| --- | --- | ---: |
| yes | pass | 57 |
| yes | all-skipped | 3 |
| no | pass（Node） | 61 |
| no | pass（Python，无 TAP 汇总） | 5 |
| no | all-skipped | 63 |
| no | fail | 3 |

默认全仓回归已由 Claude 于 2026-10-26 复核为 1226 tests / 1180 pass / 46 skipped / 0 fail。这里的 60 个默认测试文件仅是本清单范围内的子集，不能与全仓文件数混用；逐文件成功也不证明并行运行没有资源冲突。

源码按 `.mjs/.cjs/.js/.jsx/.ts/.tsx/.py/.kt/.mm/.m/.h/.swift/.cpp/.c/.ets/.sh/.rb` 的物理行计数，含实现、测试和原生 fixture；其他扩展名计非源码（JSON/向量/文档/配置）。总计 **129,186 源码行 + 347,747 非源码行**。不删除或压缩向量来制造源码降幅。

## 分类规则与重算结果

- `product`：交付、构建或既有工程流水线必需的入口及资源。
- `ci-keep`：默认清单或明确 npm/专项 Jenkins 已调度且默认通过的测试；已调度 opt-in 例外必须注明开关和工具链，all-skipped 不代表原生通过。辅助文件须有通向这类测试的已核对导入/读取链；不能仅因在测试目录就保留。
- `adopt`：未调度但通过且对应现存实现/契约的测试，以及其辅助文件；63 个未调度 opt-in 和三个失败文件分别标注“新增专项验证后”及“修复后”，不能立即计为通过。
- `merge`：相同职责的 runner、构建装配、图扫描及未统一调度的 renderer/runtime 流程，保留场景后替换重复入口；附录逐文件标明目标。不是已通过的 CI。
- `archive`：退休轮次、一次性诊断、过时来源快照及无持续消费的辅助内容；仅依赖 Git 历史，不新建压缩备份。删除前解除实际引用；独有覆盖先迁移，不能以“无静态调用方”作为唯一删除依据。

旧 `ci/Jenkinsfile` 的宽泛递归发现不算明确专项；文档上的手工 CLI 也不算已接入 npm/专项 CI。调用依据来自 `git grep`、清单 glob、npm/Jenkins 配置，以及 fixture 的相对路径/目录读取核对。

| 分类 | 文件数 | 源码行 | 非源码行 |
| --- | ---: | ---: | ---: |
| `product` | 122 | 13,961 | 9,197 |
| `ci-keep` | 111 | 22,149 | 1,029 |
| `adopt` | 213 | 49,940 | 336,268 |
| `merge` | 139 | 38,689 | 957 |
| `archive` | 23 | 4,447 | 296 |
| 合计 | 608 | 129,186 | 347,747 |

63 个未调度 opt-in **全部列为 adopt**：38 个有 `tools/native-consumer/run-session-native-regressions.mjs` 显式文件数组，1 个有 age 镜像 CLI，另外 24 个尚无专项；前两类也缺 npm/专项 Jenkins 调度。附录逐项列当前 CLI、环境开关及工具链，建议新增 `verification:native:contracts` 的平台子任务；age 单列容器任务，不能和 Kotlin/Xcode 任务混跑。接入前逐项启用执行，失败不得转 ci-keep。

## 三个失败文件：修复后 adopt

三个文件在正常环境单独运行时均失败，错误都是 `ERR_MODULE_NOT_FOUND`，不是本轮生成器删除造成。

| 文件（packages/tooling/） | 实测 | 原因与处置 |
| --- | --- | --- |
| `host-acceptance.test.mjs` | 7 / 6 pass / 1 fail | :145 只拷契约源码，:147 链接 apps/mobile/node_modules，不是 tooling 的祖先依赖目录；子进程缺 `@foundation/module-contracts`，还未进入目标行为断言。补齐公开包 fixture 后 adopt，保留禁用入口拒绝覆盖。 |
| `module-build-receipt.test.mjs` | 22 / 0 pass / 22 fail | :18、:25 只复制契约源码，:65 的子进程成功断言被缺包阻断；不是 22 个产品缺陷。修复 fixture 后 adopt，保留 receipt 输入绑定与篡改拒绝。:38–42 还读取本机 generated 原生文件，须改成可复现受控 fixture，或移到明确专项后才接入。 |
| `module-host-acceptance-lifecycle.test.mjs` | 25 / 11 pass / 14 fail | 13 项构建子进程、1 项 release-api 平台快照子进程缺同一包；fixture :69–80 和测试 :633–643 没注册完整公开依赖。修复后 adopt，保留 CAS/身份/发布生命周期覆盖。 |

共同问题在 `runtime-fixture-inputs.mjs:10,35,58`：只登记若干 foundation 包并遍历 `foundation-*`，漏掉 `module-contracts`；真实源码 `module-definitions.mjs:4`、`services/release-api/service.mjs:7–8` 已改用裸包导入。当前证据支持测试装配腐化，**没有足够证据认定真实产品逻辑缺陷**。补依赖后必须重新执行，不能保证不存在后续失败；若暴露产品缺陷，单独建修复项，不归档。三文件未纳入下述立即增量。

## 收敛目标与增量

源码从 **129,186** 行出发，archive 退出 **4,447** 行后剩 **124,739** 行；merge 当前 **38,689** 源码行，按净减少 25%–40%（包括新公共实现成本）估算，全部执行后目标为 **109,264–115,067** 源码行。此比例是规划估算，不是已证实收益；先完成一个共享 runner 原型再校准。新 adopt runner/修复增加的代码需计入复盘，不把迁出目录当删除。

未默认调度的 66 个通过文件中，6 个已有明确专项（4 个 iOS 测试、backup-policy Python、retention Python），保留 ci-keep。其余 **60 个文件 / 809 个用例**采用 adopt：57 个 Node 文件 / 796 用例，3 个 Python 文件 / 13 用例。

1. 先将 57 个 Node 文件加入 `test-patterns.json`：范围内默认文件数 **60 → 117**，全仓用例预计 **1226 → 2022**。
2. Python 的 `test_inventory.py`、`android-app-info-boundaries.test.py`、`core-federation-log.test.py` 不能交给 Node `--test`。为统一 runner 增加显式 Python 段、退出码与计数汇总，再纳入默认调度：范围内 **117 → 120 文件**，跨语言预计 **2035 用例 / 1989 pass / 46 skipped**。如只新增独立 Python 专项，则默认仍为 117，不能宣称 120。
3. 63 个 opt-in 和 3 个失败文件暂不计入立即默认覆盖增量，修复/启用验收后分别增加，避免用 skip 充覆盖。

60 个 adopt 文件现有日志串行时长合计 **54.752 秒**（Node 54.748 秒；Python 日志 0.004 秒不含解释器启动）。计划默认任务增加约 **15–70 秒**，用于容量预估而非 SLA；并发4理想下界约14秒，冷启动、进程开销和资源争用需以接入后的统一执行校准。无端到端数据时不声称线性加速。

## 执行顺序与验收

| 步骤 | 动作、涉及文件 | 风险与验收 |
| --- | --- | --- |
| 1 archive | 附录23项：退休 Lifecycle 空壳与原型、Security旧轮次及诊断、无消费的 source 快照/旧参考/历史 preload、replay/transfer 诊断。只依赖 Git 历史。三个失败文件暂不删除；先修复装配，若确认对应断言已失效再单独移入 archive。 | 先处理明确 retired 入口；Security 以 `SECURITY.md` 的 r6 与 codec/BOM 长期回归逐项对照；其余项需确认无动态使用且不丢独有断言。默认测试文件/用例集合应不变；删除前后 grep、调用闭包与默认回归对照。没有覆盖替代的项不得执行删除。 |
| 2 adopt | 57 Node 加清单；3 Python 增明确执行段；63 opt-in 加分平台专项；三个失败文件修复公开依赖 fixture 后再接入。 | 对照正常 TSV 的文件/用例名；立即目标120文件、+809用例，逐项解释差额。专项必须检验工具链并启用原生开关，不允许 all-skipped 标为成功。必须保留 receipt/CAS/入口拒绝和共享向量覆盖。 |
| 3 迁移位置 | native-debug 产品 `src/index.ts`/manifest/发布白名单保留；测试、ports、向量迁 `tests/native/debug/`。消费者验收迁 `tests/consumers/`，协议迁 `tests/contracts/`。 | 比较实际发布成员字节、向量 SHA、用例身份和调用闭包；迁移只改路径，不改数据或错误语义。当前 npm files 已排除测试，不虚构泄漏整改。 |
| 4 merge | 附录139项：accept/runtime超时与cleanup → `tests/runtime/runner/`；重复graph扫描 → 共用图检查；build/prepare → 平台适配；renderer → 明确调度的renderer专项；消费者支持材料随新入口合并。 | 每个旧命令有新场景映射，保留冷启/身份/权限/故障/回退断言。先委托兼容，再删旧实现；计入新增共享代码后核验净源码降幅。未覆盖的手工设备场景保持原命令直至替代通过。 |

工具与产品边界：`packages/` 保持实际交付内容；`tools/delivery` 保留 build/pack/BOM/发布检查，测试发现归统一 runner；`tools/native-consumer` 保留发布生成器和模板。原生测试执行按 Android/iOS/鸿蒙分平台，宿主 IO 不抽成伪跨平台实现。本批明确保留 prepare/Pods 文件，不在此方案里提前删除。

## 需要用户决策

1. 是否批准下一批先执行 archive 与默认 adopt；归档方式已按要求确定为 Git 历史，无需再次选择备份方式。
2. Python 默认 runner 支持是否与57个Node接入同批交付；建议同批，否则先以117文件为验收目标。
3. 63个原生专项的维护负责人、runner资源与执行频率；不改变“暂不部署远端CI/包源”的既有决定。
4. 旧手工 CLI 兼容窗口（建议一轮发布），以及 merge 原型验证后是否采纳25%–40%净减少预算。

本次只改文档；没有把分类提案当作删代码授权，也没有重跑完整回归或原生测试。
