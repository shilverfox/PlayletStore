# 验证工具清单与收敛方案

2026-10-26；分支 `codex/remediation-1`。第二批已获批准执行 archive 与默认 adopt，Python 支持同批交付；不做原生构建，不处理 63 个 opt-in 或手工 CLI 兼容调整。B 删除的四个旧生成器文件已扣除。

## 数据与范围

[逐文件附录](verification-tooling-inventory-appendix.md)覆盖 12 个目录、基线 608 文件（archive 后现存 585 文件），含用途、调用方、环境、默认调度、实测结果、分类及执行建议。范围：`packages/tooling`、`tools/runtime-acceptance`、`tools/release-boundary`、`tools/delivery`、`tools/registry`、`tools/artifacts-retention`、`tools/native-consumer`、`packages/foundation-native-debug`、`packages/foundation-native-metadata`（第三批已迁空，测试现位于 `tests/native/mobile-host/metadata/`）、`packages/foundation-protocol-vectors`、`apps/mobile/scripts`、`apps/harmony/tooling`。

正常环境数据来自 Claude 对 192 个测试文件的逐个执行：不开原生开关、每文件上限 180 秒。首批基线结果见 [verification-tooling-test-status.tsv](verification-tooling-test-status.tsv)，SHA256 `65dafee92911eda37c32fbdd7600fbee6f9dd458624793ab6390add2f0044078`。逐文件日志未入库；需要时用 `tools/with-node24.sh node --test <文件>` 单独复现。

| 默认调度 | 默认结果 | 文件数 |
| --- | --- | ---: |
| yes | pass | 57 |
| yes | all-skipped | 3 |
| no | pass（Node） | 61 |
| no | pass（Python，无 TAP 汇总） | 5 |
| no | all-skipped | 63 |
| no | fail | 3 |

首批默认全仓回归已由 Claude 于 2026-10-26 复核为 1226 tests / 1180 pass / 46 skipped / 0 fail。这里的 60 个默认测试文件仅是本清单范围内的子集，不能与全仓文件数混用；逐文件成功也不证明并行运行没有资源冲突。

源码按 `.mjs/.cjs/.js/.jsx/.ts/.tsx/.py/.kt/.mm/.m/.h/.swift/.cpp/.c/.ets/.sh/.rb` 的物理行计数，含实现、测试和原生 fixture；其他扩展名计非源码（JSON/向量/文档/配置）。基线总计 **129,186 源码行 + 347,747 非源码行**；23 项 archive 已退出 **4,447 源码行 + 296 非源码行**，归档后的存量为 **124,739 源码行 + 347,451 非源码行**（不含本批后续 runner／fixture 新增量）。不删除或压缩向量来制造源码降幅。

## 分类规则与重算结果

- `product`：交付、构建或既有工程流水线必需的入口及资源。
- `ci-keep`：默认清单或明确 npm/专项 Jenkins 已调度且默认通过的测试；已调度 opt-in 例外必须注明开关和工具链，all-skipped 不代表原生通过。辅助文件须有通向这类测试的已核对导入/读取链；不能仅因在测试目录就保留。
- `adopt`：未调度但通过且对应现存实现/契约的测试，以及其辅助文件；63 个未调度 opt-in 保留“新增专项验证后”；本批三个失败文件修复后已接入默认。
- `merge`：相同职责的 runner、构建装配、图扫描及未统一调度的 renderer/runtime 流程，保留场景后替换重复入口；附录逐文件标明目标。不是已通过的 CI。
- `archive`：退休轮次、一次性诊断、过时来源快照及无持续消费的辅助内容；仅依赖 Git 历史，不新建压缩备份。删除前解除实际引用；独有覆盖先迁移，不能以“无静态调用方”作为唯一删除依据。

旧 `ci/Jenkinsfile` 的宽泛递归发现不算明确专项；文档上的手工 CLI 也不算已接入 npm/专项 CI。调用依据来自 `git grep`、清单 glob、npm/Jenkins 配置，以及 fixture 的相对路径/目录读取核对。

| 分类 | 文件数 | 源码行 | 非源码行 |
| --- | ---: | ---: | ---: |
| `product` | 122 | 13,961 | 9,197 |
| `ci-keep` | 174 | 40,547 | 1,094 |
| `adopt` | 150 | 31,742 | 336,268 |
| `merge` | 139 | 38,689 | 957 |
| `archive`（待执行） | 0 | 0 | 0 |
| 现存合计（含本批 runner/fixture） | 585 | 124,939 | 347,516 |

已归档（Git 历史，提交待定）：23 文件／4,447 源码行／296 非源码行。附录保留删除前记录，不计入现存合计。逐一复核完整路径和文件名、全部 npm/Jenkins 配置、默认清单及目录读取；7 个 `test-cases/*-source*.json` 是来源快照，不是被测试读取的向量。NativeSession harness 虽链接整个 `test-cases` 目录，但显式读取的四个向量均保留。唯一当前文档链接位于 `docs/development-progress.md`，已改为 Git 历史定位；无因产品或 CI 消费而保留的 archive 项。

63 个未调度 opt-in **全部列为 adopt**：38 个有 `tests/consumers/native-consumer/run-session-native-regressions.mjs` 显式文件数组，1 个有 age 镜像 CLI，另外 24 个尚无专项；前两类也缺 npm/专项 Jenkins 调度。附录逐项列当前 CLI、环境开关及工具链，第七批新增手动 `delivery:native` 入口，提交清单逐文件核对 gate 与前提；63 个逻辑文件拆为 68 个执行实例，age 与 storage 两个公共 host 专项只执行一次，不冒充 Harmony 原生覆盖。运行器不将缺前提的 not-run 或全部 skip 计为通过，不改变默认回归或 Jenkins 调度。负责人、资源与执行频率仍为决策 3，尚未确定。接入前逐项启用执行，失败不得转 ci-keep。

## 三个失败文件：修复并接入默认

测试装配补齐 `@foundation/module-contracts` 与 `@foundation/module-runtime` 的公开文件和隔离依赖链接；平台快照补齐 federation loader。receipt 与 lifecycle 的 generated 源码改为确定性测试 fixture，不读取本机原生输出。未改产品代码、未删改断言、无新增 skip。

| 文件（packages/tooling/） | 单文件 tests / pass / skipped / fail |
| --- | --- |
| host-acceptance.test.mjs | 7 / 7 / 0 / 0 |
| module-build-receipt.test.mjs | 22 / 22 / 0 / 0 |
| module-host-acceptance-lifecycle.test.mjs | 25 / 25 / 0 / 0 |

三文件联合执行为 54 项全部通过；原故障为 fixture 装配腐化，修复后没有发现需要修改产品代码的缺陷。

## 收敛目标与增量

源码从 **129,186** 行出发，archive 已退出 **4,447** 行，剩 **124,739** 行；merge 当前 **38,689** 源码行。原先按净减少25%–40%估算的 **109,264–115,067** 目标行数**不再作为预算，待逐项评估**。第六批原型证明该比例不适用于本次 accept 类抽取：六个脚本由5089行变为5076行，加上177行共享实现后总量为 **5253行，净增164行（+3.22%）**，另需 **830行单测**，含测试净增994行。新 adopt runner/修复增加的代码仍需计入复盘，不把迁出目录当删除。

这些实现表面重复但细节不同：超时为10/15/20/180秒，缓冲为8 MiB或512 KiB，失败判定分别为仅status、error与status、error/signal/status与stderr；锁有flock与目录锁，输出目录末段有可存在与须不存在两种语义。保持兼容需要显式参数，包装成本超过删除的重复；`command()` 策略对象变长，`claimOwner`、`adbArguments` 等仅增加一层调用，降低可读性。因此用户决定不合入委托代码与共享模块，仅保留原型实测结论。

原型行为等价已验证：965组参数、217组spawn、30组非法CLI均无差异，六份旧测试未改且通过，41个发布包不变。原型曾新增43项单测，默认回归为2126项；**这些是未合入原型的数据，不是当前测试清单**。撤回后保留原2083项默认回归。实测来源为本地 `artifacts/codex-batch6/line-counts.json` 与 `verification-summary.json`。

本批已登记57个Node文件（796用例）、3个修复文件（54用例）和3个Python文件（13用例）；runner新增7个Node单测。范围内默认调度由60增至 **123文件**（120 Node + 3 Python），不含63个未批准opt-in文件。

Node 新清单共 **2083用例**：`1226 + 796 + 54 + 7`。相对原预计+796，多出的61来自修复测试54和runner7。新增通过文件含37个原有条件跳过，故默认opt-in计数由46增至 **83**，不能把“文件pass”当作文件内每个用例均pass。Python为 **3文件/13用例**，单独汇总，JUnit按文件计3条case；不与Node的2083混算。

接入与连续三轮回归已完成：Node 2083 / 2000 pass / 83 skipped / 0 fail，Python 13 / 13 pass / 0 skipped / 0 fail；实际全程81.380、64.087、64.295秒，见[测试报告](testing-report.md#复现入口)。首批+15–70秒是容量估计，实际连续运行时长见本批日志与交付回复；三个修复测试和runner新测试不在首批57文件估计范围内。后续对照同机正常环境校准。

## 执行顺序与验收

| 步骤 | 动作、涉及文件 | 风险与验收 |
| --- | --- | --- |
| 1 archive（已完成） | 附录23项已归档（Git 历史，提交待定）：退休 Lifecycle 空壳与原型、Security旧轮次及诊断、无消费的 source 快照/旧参考/历史 preload、replay/transfer 诊断。只依赖 Git 历史。三个失败文件已修复并保留，未归档。 | 先处理明确 retired 入口；Security 以 `SECURITY.md` 的 r6 与 codec/BOM 长期回归逐项对照；其余项需确认无动态使用且不丢独有断言。默认测试文件/用例集合应不变；删除前后 grep、调用闭包与默认回归对照。没有覆盖替代的项不得执行删除。 |
| 2 adopt（本批已完成） | 57 Node、3修复文件、3 Python已接默认；Python runner及失败传播/JUnit已实现。63 opt-in已有手动 delivery:native 入口，持续调度仍待决策3。 | 范围内123文件；Node2083、Python13用例分开汇总。保留receipt/CAS/入口拒绝与向量断言；连续三轮及JUnit已通过；63项原生专项仍待独立批准。 |
| 3 迁移位置（已完成） | native-debug 产品 `src/index.ts`/manifest/发布白名单保留；native-debug 的45个宿主测试与工具/向量共104文件、native-metadata的15测试已迁至 `tests/native/mobile-host/` 及其 `metadata/`；产品 `debug.test.ts` 留原位。第四批 contracts 已迁至 `tests/contracts/protocol-vectors/`，消费者验收已迁至 `tests/consumers/`；运维入口与发布白名单保留原位，merge未执行。 | 比较实际发布成员字节、向量 SHA、用例身份和调用闭包；迁移只改路径，不改数据或错误语义。当前 npm files 已排除测试，不虚构泄漏整改。 |
| 4 merge（原型完成，未合入） | 第六批仅试验六个 accept 脚本（config-recovery、host-connectivity、host-upgrade、managed-host、release-cancellation、release-health）委托至 `tests/runtime/runner/`。行为等价，但实现5089→5253行、净增164行（+3.22%），另需830行单测，包装降低可读性，故委托代码和共享模块未合入；旧入口保留，其他133项未处理。补丁见下文，仅供备查。 | 后续不再按整体比例推进，逐项评估：只有能删除真正相同的实现，或合并后可读性不下降时才合并，执行前给出该项预计净行数（计入公共实现，测试单列）。每个旧命令有新场景映射，保留冷启/身份/权限/故障/回退断言；未覆盖的手工设备场景保持原命令直至替代通过。 |

第六批补丁仅供备查：`artifacts/codex-batch6/task-1-shared-runner.patch`、`task-2-delegate.patch`、`task-3-docs.patch`（三者均位于同一目录）。`artifacts/` 是本地 Git 忽略目录，不随仓库交付；原补丁保留未合入原型，不代表当前实现。`tests/runtime/` 已随原型撤回。

工具与产品边界：`packages/` 保持实际交付内容；`tools/delivery` 保留 build/pack/BOM/发布检查，测试发现归统一 runner；`tools/native-consumer` 保留发布生成器和模板。原生测试执行按 Android/iOS/鸿蒙分平台，宿主 IO 不抽成伪跨平台实现。本批明确保留 prepare/Pods 文件，不在此方案里提前删除。

## 需要用户决策

1. 已批准：本批先执行 archive 与默认 adopt；归档仅依赖 Git 历史。
2. 已批准：Python 默认 runner 与 57 个 Node 测试接入同批交付。
3. 63个原生专项的维护负责人、runner资源与执行频率；不改变“暂不部署远端CI/包源”的既有决定。
4. 旧手工 CLI 兼容窗口（建议一轮发布）仍待决策；原型数据不支持25%–40%净减少预算，已改为逐项按收益评估。

archive 删除严格限于本批批准的 23 项；未触及手工 CLI 的其他文件、原生实现或历史记录目录。默认 adopt 与完整回归结果由本批统一验收更新。

第三批仅调整位置与必要路径；测试职责为 mobile host 原生实现，`@foundation/native-debug` 产品实现仍是 JS adapter。产品 README 在发布白名单内，为保持本次 npm integrity 不变，迁移说明先保留于本仓库文档。
