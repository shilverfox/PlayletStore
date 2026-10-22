# B15b：通用模块受信 Host 接线 A 段

A 段已合入并经 Root 独立验收；[完整后续方案](b15b-generic-module-host-plan.md)中的内部验收配置与发行准备器 B/C 段尚未实现。

- [x] 新增显式 `apps/mobile/host-modules.json`。原模板仅登记 A/B，不因发现新 descriptor 自动授权。
- [x] Node reader 与 RN registry 共用严格 TS policy，限制 release、`./App`、`App`，冻结所选 identity 子集，校验制品入口和完整组合集合。
- [x] ReleaseHost 的 fresh realm 检查使用全部 compiled IDs，继续走原验签安装后的本地动态加载、ready 与健康协议。
- [x] 登记 JSON、reader、TS policy 显式进入 runtime/config 和 build receipt；旧回执不能重新贴身份。CI 根文件名单同步纳入 JSON。
- [x] 生成器复制依赖闭合；保留已验收的 SwiftUI postinstall、严格 Pods preflight 及其断言。

Root 实际复跑：Node **93 total / 91 pass / 2 skip / 0 fail**；两项为原有原生 opt-in，未执行。实际 React caller **56/56**，Host admission **17/17**，App TypeScript 与两份 Host 文件严格 ESLint 通过。renderer 使用明确 synthetic native/transport/signature/inventory adapter，不是实际安装或签名验证。

Root review 发现第二个 runtime 调用者夹具缺新输入，先实际复现 Android/iOS 两例 ENOENT，再复制真实 JSON/reader/policy 与模块描述修复；原 sourceInventory/native fingerprint/URI 变化断言保留。r1 失败与 r2 成功证据分别保存。

配置中的 expected identity 与 compiled 声明不符，会在 load 前拒绝；真实 remote 导出 identity 必须在 loadRemote 执行后才能检查，失败不 mount、不报健康，不能称该 JS 从未执行。发行 manifest 协议没有扩展。

本片没有实际 Re.Pack 或原生构建、设备运行、服务启动或新渠道推广；默认入口、fixtures、provider/Session 门禁保持。Root 通过基线哈希审查合入 20 个文件，并保留每个既有文件的 before 副本，未整目录覆盖候选工程。

证据：[Root 验收报告](../../artifacts/p1-batch15b-root-generic-host-stage-a-r2-validation.json)。归档 SHA-256：`9cbfc68442702e4e8985de24690d6e6a116e50985e1457627016325928edb618`。
