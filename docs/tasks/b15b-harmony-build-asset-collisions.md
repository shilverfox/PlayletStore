# B15b Harmony HAP 构建期资源冲突拒绝

## 范围和已有问题

现有 `apps/harmony/tooling/build-modules.sh` 顺序运行 base/a/b，三个 CLI 均直接写同一 `rawfile/assets`。实际安装的 RNOH CLI 0.84.4 `dist/assetResolver.js` 使用 createWriteStream(dest)，默认覆盖；不同模块若产生同一相对资源路径但不同内容，后写者可能静默替换前者。shared base 过滤机制会去重当前同一源文件，不能代替跨模块最终路径检查。

本任务只治理 HAP build-time 资源合并，不变更 OTA 包协议、激活/回滚、签名或 private provider。A/I、shared UI 和 CI 不属于本片。Root 独立 rebuild 已完成并解除 source hold，下面的最小实现已接入实际 `bundle:modules`。

本片入口为同一次 `bundle:modules` 的 base/a/b。单独运行的 `npm run bundle` 仍为单一 host bundle 命令；本片不声称跨这两个独立命令提供全局资源所有者冲突治理。最终目录既有同路径资源可被当前已核验的模块资源更新，但不能据此认为已判定其历史 owner。single 与 modules 当前共享 PNG 的实际字节/路径会再次随 HAP 检查。

## 最小实现

1. 在私有临时目录为 base/a/b 分别建立 assets staging，CLI 的 assets-dest 只指向各自目录；任一 CLI 非零退出时，不执行最终资源合并，并清理本次精确临时目录。
2. CLI 全部成功后，使用实际普通文件内容 SHA256 构建 `relative path → content SHA / owners` 清单。不同模块同路径同内容只保留一份；同路径不同 bytes 立即失败，报告路径、owners 与 hashes。检测目录/文件前缀冲突，禁止绝对路径、dot/dotdot、反斜线、符号链接及非普通文件。
3. 最终目录在全部检查完成前不写入。先在同文件系统、rawfile 编译树外的 `.module-build/asset-commit-*` 私有 candidate 复制最终目录既有普通文件和空目录（保留未知旧资源），再用已核验的 staging 字节覆盖本次目标。candidate 准备失败不更改最终目录。提交使用目录 rename/backup，提交失败可恢复旧目录；若回滚也失败，抛错报告 backup 实际路径并保留整个事务目录，finally 不删除唯一旧字节。正常临时数据在 finally 精确清理。此本地构建事务不声称提供进程崩溃/掉电恢复或抵抗同时恶意改写文件系统。
4. CLI 输出不能绕过上述合并；shell 失败必须传播到调用方/HAP 前置构建。保留实际安装 CLI，实现项目侧最小 helper，不 patch node_modules。
5. 不按文件名删除 rawfile 未知旧资源；仅清理本次私有 staging/candidate/backup。若目标路径的祖先或现有 final 树含 symlink/特殊文件，拒绝并保留 final。

实现文件为 `apps/harmony/tooling/merge-module-assets.cjs`、`build-module-assets.cjs`，原 `build-modules.sh` 固定调用 orchestrator。CLI executable/参数由源码确定，无环境可控的测试 CLI 或跳过检查开关。合并使用捕获的普通文件 bytes 计算 SHA256 并额外比较 Buffer；报告返回调用方、输出至构建日志，不在提交后新增 sidecar 写入步骤。大小写策略采用 NFC 加 locale-independent upper/lower 的保守 caseless key（也拒绝 ß/SS、final sigma、ligature 别名），某些名称可被保守拒绝，不声称完全复制所有设备文件系统的 Unicode 查找规则。

保护对象仅为最终 `rawfile/assets` 的资源合并。CLI 仍直接写 `rawfile/modules/{base,a,b}.bundle.js`，shell 也在 CLI 前复制 host-config；这些 bundle、模块图和 host-config **不在同一个事务中**。某个后续 CLI 失败可能留下部分新 bundle，调用方必须根据非零退出停止后续 HAP 编译，不得将本片称作整组 HAP 原子构建、发行发布或崩溃恢复方案。单个 CLI 内部在自身 staging 中先发生的覆盖也不属于跨模块合并器可恢复的输入；本片检查收到的各模块实际文件树。

## 验证和验收

- [x] 两个真实临时模块目录同路径不同内容：拒绝且最终目录 bytes 不变。
- [x] 同路径同内容：去重，owners 可追踪；不同路径正常合并。
- [x] 路径逃逸、源/目标/父目录 symlink、FIFO 特殊类型、case/NFC 别名及文件/目录冲突拒绝。
- [x] CLI 非零退出/error/signal 或 candidate 写入故障：最终资源保持原 bytes；commit rename 失败可回滚；rollback 再次失败保留实际 backup，未知既有资源保留。
- [x] 使用安装版真实 CLI 运行 base/a/b，实际模块图校验通过，PNG owner 为 base，SHA 与既有资源一致；安装 CLI 的 copyAssets 也参与真实临时目录同路径异内容/同内容两种测试。
- [x] 17 项新默认测试无需先 build；原资源默认 2 pass+2 explicit skip，opt-in 实际产物 4 pass/0 skip，二者分别记录。
- [x] Harmony unsigned HAP 重建、resource/baseline/moduleGraph/moduleHap inspectors 通过；HAP 内无 `.module-build` / asset-stage / asset-commit 成员。
- [ ] Harmony 设备字体/图片运行仍待验证；本片不扩大 C14/C15 全项验收范围。

编排失败测试可以用受控子进程 fixture 触发 CLI 类失败，但实际 CLI 的 bundle/asset 产物必须另行运行。这里只验证 HAP 内置资源碰撞规则，不能据此验收独立 OTA 资源目录、同名跨版本隔离或离线更新。

## r1 实际证据

- 新测试 `harmony-build-assets.test.cjs`：17 pass、0 skip；日志 `artifacts/p1-batch15b-harmony-build-assets-tests-final.log`。
- 真实 CLI base/a/b：`artifacts/p1-batch15b-harmony-build-assets-real-cli-final.log`；base 559 个定义，A/B 各 1，PNG 相对路径 `modules/assets/foundation-sample.png`、93 bytes、SHA `30f4aec4ebc53ee890bf19b9cd05ff1d0433a91e3e8b39d186d1cff10c5302ff`、owner `base`。
- 真实 HAP：`BUILD SUCCESSFUL in 18 s 937 ms`，79,175,283 bytes，SHA `e816bc0023116ce9c06a79e81779e68c0853c40ed76b335b169a071b7d57e041`。没有 signingConfig，属于 unsigned、default internal host false 的本地构建。
- 四项 inspector 报告前缀为 `artifacts/p1-batch15b-harmony-build-assets-`，分别 `resource-hap-final.json`、`baseline-hap-final.json`、`module-graph-final.json`、`module-hap-final.json`。实际 rawfile 字体/OFL/PNG、single/base/A/B bundles 与 packaged bytes 一致，所有设备字段保持 false。
- 源码、support inputs、实际 HAP、模块映射与原始日志另冻结到 `artifacts/p1-batch15b-harmony-build-assets-r1/`；资源 r1 旧归档不覆盖。
