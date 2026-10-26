# 构建输入、产物身份与兼容判断

本页说明当前模块工具实际提供的保证。模块能否运行，还需要宿主准入、原生接口、引擎、系统与健康／恢复验证；源码摘要不能单独证明这些条件。

## 字段各自回答什么

| 字段／证据                               | 当前作用                                                                                 | 不应推导的结论                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `runtimeId`，`runtimeScope=build-inputs` | 绑定当前工具选择的 RN／引擎／原生与共享源码／codegen／配置输入；宿主与模块执行精确匹配   | 不是已经过设备认证的 ABI 兼容标识，也不允许用相近 RN 版本替代                         |
| `basePackageFingerprint`                 | 约束宿主底包／共享依赖组合；由各平台当前算法计算                                         | 不同平台的算法和含义尚未完全统一，不应跨平台比较或手填相同值                          |
| `buildId`                                | 移动模块的真实构建 receipt 绑定输入、输出及 scope，经 canonical 摘要形成构建身份         | 旧输出不能只改 buildId 来取得新来源；该 receipt 不是正式发行签名                      |
| `artifactId`                             | 对不含自身 artifactId 的完整 canonical manifest 求 SHA-256，库存、版本与目标条件共同绑定 | 不等于发布授权、健康确认或运行成功；修改文件须重新生成库存与签名                      |
| 正式兼容与运行验收                       | 应将真实宿主、模块、平台／架构／引擎、原生能力和故障恢复对应到实际产物                   | 当前 `build-inputs` 工具未提供一套三端 Production 兼容认证，不能通过改 ready 标志启用 |

字段规范见[产物声明](../../packages/module-contracts/artifact-manifest.d.mts)，实际准入规则与未完成项见[模块协议一致性](module-protocol-parity.md)。移动构建 receipt 当前只接收 Android／iOS；不能将它的证明范围直接套到鸿蒙。

## 鸿蒙当前边界

`apps/harmony/tooling/runtime-baseline.cjs` 是 `legacy-modules` 输入工具。它返回 `deviceGate=false`，拒绝 `profile=production`，也不会把 `HARMONY_RELEASE_EXECUTION_READY` 改为 true。`--release` 只声明该次输入的 buildIntent；当前引擎证据仍读取既有 debug／arm64 native cache，不能称已经验证了任意 Release、架构或设备 ABI。

已安装 HAP 内置的身份不会因开发机清理即时改变。但重新计算的身份若漂移，内部固定点构建和服务端精确匹配会将其视为不同组，拒绝旧模块。不要为了消除错误而放宽服务匹配、修改旧 manifest／签名或清理端上健康状态。

## 已修复的生成输入漂移

已用实际算法在隔离文件系统复现：只创建、改变或删除第一方 HAR 根的 `BuildProfile.ets`／`oh-package-lock.json5`，就会改变两个 legacy 输入标识。普通源码与显式 buildIntent 保持相同，也会出现该问题。

修复采用以下边界：

- 只识别第一方 HAR **根**的两个明确生成路径；其他目录的同名 authored 文件、已有顶层宿主锁、vendor 和真实配置继续绑定。
- 宿主 entry 锁此前没有进入库存。本次将它作为可选但有效的输入：存在时必须是普通文件，创建、内容变化和删除均影响身份；不能因当前内容为空就永久忽略。
- 排除前先检查文件类型，符号链接继续拒绝。不能用生成文件名称绕过原有路径检查。
- 若 authored 代码开始依赖被排除的 BuildProfile，必须先绑定其有效构建策略；无法证明时拒绝生成身份。
- 生成文件的存在、内容 SHA 和排除原因进入独立诊断记录，不再进入身份摘要。该记录帮助追溯构建过程，不能倒流回摘要重新制造漂移。
- 保留算法版本／源码身份。采用新策略会产生新身份，需要新模块与宿主配套产物；旧 receipt 和签名不改写。

BuildProfile 检查是受信仓库的构建策略检查。它会保守拒绝不能确定目标的模块引用，不提供恶意源码隔离，也不证明任意 native I/O 或任意字符串计算的完整数据流。出现拒绝时，应先确认真实消费方式并补上有效策略绑定与回归，再调整规则；不要把生成文件重新放回摘要或跳过检查作为常规解决办法。

这一步尚不清理全部保守库存。历史 native-deps 解包源码、未编译测试／文档、宿主锁中的机器路径及 Core 源码／dist 双图，需要各自的实际消费证据，不能因为数量多就全部忽略。

本批在实际主工程清理了 14 个 HAR 根生成文件，保留宿主顶层／entry 有效依赖锁，再重建内部 HAP 与模块。从 seed、写入身份后到 native 编译后的两个标识相同，诊断记录从 0 个生成文件变为 14 个；HAP 的配置／模块精确字节、签名清单与备份禁用配置均通过校验。源码专项已进入 SDK CI 的无设备回归。这里没有运行设备或启用 Production 模块准入。

实际构建命令可在仓库根运行，要求 Node 24、已安装的移动依赖、DevEco SDK 与正常 OHPM 环境：

```sh
npm run runtime:inventory:test
python3 apps/harmony/tooling/verify-backup-policy.test.py
node apps/harmony/tooling/generate-debug-fixture.cjs --out /absolute/new-run-directory --module-resources
node apps/harmony/tooling/verify-debug-fixture.cjs /absolute/new-run-directory
node apps/harmony/tooling/debug-fixture.test.cjs /absolute/new-run-directory
```

输出目录必须尚不存在。该生成器只构建本机内部 fixture，创建一次性清单签名密钥且不保存私钥，结束时恢复禁用的默认配置与原 rawfile。每次生成的新公钥属于可信配置输入，会使不同 fixture 的 runtimeId 合理变化；比较固定点须使用同一份归档可信配置和 buildIntent，不能要求随机换钥的两轮 fixture 使用同一个 runtimeId。HAP 本身仍未进行正式分发签名。

## 接入与排障

1. 先确认双方 platform、engineId、bundleFormat、runtimeScope、runtimeId、basePackageFingerprint，以及 SDK／能力／依赖条件。错误签名或不满足准入的模块继续拒绝。
2. 对照执行时输入清单，区分真实源码／有效配置变化与生成元数据变化。保留旧失败，不把来源不同的 bundle／map／HAP 拼成一次验收。
3. 用实际构建命令重建配套宿主和模块，归档新输入、准确产物 SHA、签名及构建结果。源码测试通过不能代替此步骤。
4. 在相同组合上验证下载、安装、启动、健康提交、失败恢复与受限制回退。修复 legacy 摘要不代表组合发布链已经验收完成。

原调查与退出条件见[输入库存调查](../../artifacts/foundation-v2/runtime-input-inventory/report.json)和[实施任务](../../artifacts/foundation-v2/runtime-input-inventory/next-implementation-task.json)；本批修复、失败记录与新制品见[验收报告](../../artifacts/foundation-v2/runtime-input-fix/verification.json)。长期包源与远端 runner 继续按用户要求暂不部署。
