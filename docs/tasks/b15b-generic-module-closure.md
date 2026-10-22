# B15b：通用 RN 模块的创建、构建与上传闭包

本片完成 C34 的 Android/iOS 通用模块工具链，替代工具仅识别 demo_a/demo_b 的限制。完整 C34、宿主动态授权和三端能力仍需各自验收，不因本片通过而整体勾选。

## 已实现的使用流程

模块以 `modules/<directory>/foundation-module.json` 注册，声明 ID、版本、入口、支持平台、runtimeIdentity、SDK 范围/能力、路由和依赖。描述与发行 manifest 共用元数据校验。创建器拒绝重复 ID、已有目标、链接和越界路径，通过私有暂存目录发布，生成默认 RN 组件和真实 PNG 示例。

```sh
node packages/tooling/create-module.mjs --id catalog_final
node packages/tooling/build-modules.mjs --module catalog_final --platform android
node packages/tooling/generate-module-manifests.mjs --module catalog_final --platform android
node packages/tooling/check-module-manifests.mjs --module catalog_final --platform android
```

iOS 将 platform 改为 `ios`。先安装锁定依赖并取得真实原生 codegen；缺少 generated inputs 会明确拒绝。模块创建不自动安装依赖、注册宿主 remote 或授予业务权限。Harmony 未接入这套 Re.Pack 构建路径。

真实构建回执绑定描述原始字节、模块目录源码/资源、明确的工具与配置、runtime 输入和最终产物。生成/校验 manifest 均核对回执；版本、路由、图片或输出变化后，必须重新构建。详细边界见 [构建输入回执](b15b-module-build-input-receipt.md)。回执是本地文件证据，不能替代可信 CI 签名，不能覆盖任意插件、外部 import 和环境变量。

## Root 实际验证

- [x] 相关工具与全部合同独立 **60/60，0 skip**；另补齐原生编译测试夹具对新增 helper 的真实复制，旧断言保留。
- [x] 从原始模板生成独立工程，实际 frozen Yarn 安装、Android/iOS codegen；最终工具显式同步并核对字节后，创建非 demo 模块 `catalog_final`。
- [x] 实际 Re.Pack Android/iOS 构建、manifest/check、模块 TypeScript 通过；每端 50 个产物文件，真实 PNG 字节进入输出。构建不是原生 App 安装或设备显示证据。
- [x] 修改描述版本/路由、模块 PNG、真实输出后，生成和校验均拒绝旧回执；重复创建拒绝覆盖；精确恢复原字节后校验恢复通过。失败不改写旧 manifest。
- [x] 两端各 50 文件实际 HTTP 流式上传、完成、元数据读回、私有测试 blob 全字节检查和 sourcemap HTTP 读回；重复版本返回冲突。使用内存临时测试签名，不进行渠道推广，也不伪造设备门禁。
- [x] 另从最终原始模板新建工程，复制的八个模块工具与实际构建工程逐字节一致；实际执行复制后的创建 CLI，所得模块源码与已构建模块一致。该最终副本未另做 JS 或原生构建。

实际构建工程：`/private/tmp/foundation-b15b-generic-modules-r1/project`。最终模板复制验证工程：`/private/tmp/foundation-b15b-final-template-r2/project`。依赖安装复用机器缓存；原生 codegen 为真实命令，不是 synthetic bundler。单测中的 synthetic 子 bundler 与上述真实构建分别记录。

| 平台 | buildId | artifactId |
| --- | --- | --- |
| Android | `a73f225be0614f25ac9cacf781f5052e` | `sha256:78a75ccb1844b75764ab9a564bf0fb5549e6852f53edc1a69cf03a23b93a5f52` |
| iOS | `217f95ccbb115ca47cbe05f57491c0f2` | `sha256:e5943f847b3298419efa6cc91035f702782e69fe0f21fd9d9a9eb3d668e4ac1a` |

## 保留事项与证据边界

- [ ] 新模块在真实宿主的注册、授权、扫码下载运行、热更新、异常恢复及 React singleton 设备验证。本片仅保留既有严格 host.modules/SDK/runtime 门禁。
- [ ] 已生成 App 再作为模板递归生成第二 App：当前不承诺支持。独立 peer 已复现 starter 冲突及相同平台旧 ID 的替换冲突，后续应明确拒绝或单独实现平台映射。
- [ ] Harmony 通用模块构建/发行，以及完整 C34 的其他验收点。

初次上传脚本将成功状态误期望为 200，而实际 API 返回 201；修正断言后重新使用全新私有数据目录完整验证成功，保留两份日志。负向脚本一次语法错误发生在执行前，修正后完整重验，旧失败日志保留。

另有一次 agent 误在根工程重建开发 demo_a Android 输出；已保留误操作后的完整产物，Root 将该受控目录恢复为逐文件核实的 B15a 已知基线，失效不匹配的新回执。无即时 before 快照，不声称精确还原误操作前现场；见 [恢复记录](../../artifacts/p1-batch15b-root-demo-a-recovery/report.json)。该事件不作为通用模块成功证据。

关键记录：[最终工具复制](../../artifacts/p1-batch15b-root-generic-module-final-tool-copy.json)、[模板复制闭包](../../artifacts/p1-batch15b-root-generic-module-final-template-closure.json)、[资源字节](../../artifacts/p1-batch15b-root-generic-module-final-assets.json)、[负向验证](../../artifacts/p1-batch15b-root-generic-module-final-negative.json)、[实际上传](../../artifacts/p1-batch15b-root-generic-module-upload-r2/result.json)。
