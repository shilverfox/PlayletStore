# B12 / C30 宿主调用方独立复核与诊断服务

2026-10-15。独立复核 `host-upgrade.ts`、`native-policy-store.ts`、`upgrade-admission.ts`、`UpgradeBoundary.tsx`、`BootHost.tsx`、`ReleaseHost.tsx`。没有编辑这些 Root 所有的源码，没有启动/停止 Root 的服务或操作设备。

- [x] 检查升级 enrollment/watermark/MAC 域与 C29 的隔离；floor CAS 在 NativeConfigStore 的 scope OS lock 内执行，保留既有配置精确 identity。
- [x] 检查已进入 realm 的兼容性撤回：admission 永久要求 fresh realm，Boundary 从真实 React tree 移除业务子树，内置恢复可放在边界外。
- [x] 正式组合按完整 A+B 集合准入，没有过滤 A 后把 B 当作完整组合。
- [x] native.begin 晚到后采用精确 native cancel → shared cancel；健康 ticket 已消耗时不反向撤销持久结果。
- [x] 新增正式 ReleaseHost 调用方 6 项测试；与原 29 项合计 **35/35**。native/transport/signature producer 为明确合成适配器，实际运行的是 ReleaseHost React effect、ModulePolicyGate 与 ReleaseRuntime。
- [x] 新增实际 UpgradeBoundary + 实际 UpgradeController/Admission 的 4 项测试；与原 UpgradeGuide 4 项及实际 Host factory/lifetime 7 项合计 **15/15**。覆盖 mandatory 零业务 effect、撤回真实 unmount、兼容 revision 恢复后禁止旧 realm 复活、存储失败关闭，以及边界外恢复入口保持可达。
- [x] 独立升级诊断工具 **2/2** 真实 HTTP/SQLite/P256/私有 FS 测试通过；正常 CAS 发布与重启历史、公钥保持，reader 不能发布，私钥0600和symlink输出拒绝。
- [x] Root 已修并定向验证：BootHost 通过 initializationLifetime 合并 taskSignal 与 host scope；实际 ModuleScope.run 成功保留 service，timeout 当场中止 lifetime。factory 在 credential provider 物理未 settle 时即 dispose client/store/network，晚到 credential 不派发网络。
- [x] Root 已修并定向验证：expectedHostAppId 来自编译 catalog 精确 app/env/channel/platform 的唯一 binary ID；实际 createAppUpgradeClient/Controller 拒绝真实 AppInfo 错配，无匹配或多个不同 binary 的 catalog 在 persistence/credential 前拒绝。
- [x] Root 已修并定向验证：普通组件 unmount 精确 native cancel → shared cancel，未记录失败；策略撤回时已派发 markHealthy 允许诚实完成 shared/native 健康提交，真实子树卸载，late outcome 不覆盖 fresh-realm UI 或反向撤销已消耗 ticket。
- [ ] 真实 A/I 发行构建、native provider 注册/OS receipt、最低宿主零 bundle HTTP、实际设备打开及升级新 binary 后 AppInfo 变化尚待 Root 验收；本报告的主机测试不替代设备证据。

## 诊断服务用法

运行 Node24。默认专用目录 `artifacts/upgrade-diagnostic`，API 9900、provision 9901，仅监听 127.0.0.1。没有任何生产渠道、安装包或者用户商店 ID。编译 catalog 的目标为 `foundation-diagnostic/development/internal`；两端 URI 明确为 `https://example.com/` 系统打开测试页面，**该页面不提供应用安装**。打开成功只验证 OS 接受请求。

```sh
node packages/tooling/upgrade-diagnostic-server.mjs catalog
# 仅生成 trusted-upgrade-catalog.json，供 Root 的 compile-app-store-targets 使用。
# native 源改变后重新生成 runtime/module manifests，随后：
node packages/tooling/upgrade-diagnostic-server.mjs serve
# 只输出 upgradeFixture.candidate.json；Root 显式审核复制至实际 fixture。
node packages/tooling/upgrade-diagnostic-server.mjs mandatory all
node packages/tooling/upgrade-diagnostic-server.mjs current android
node packages/tooling/upgrade-diagnostic-server.mjs renew ios 10000
```

`FOUNDATION_UPGRADE_DIAGNOSTIC_DIRECTORY` 可指定私有目录。P256 PKCS8/bootstrap/admin access 严格0600、目录0700；重启保留密钥和 SQLite 历史、不自动清空或回退 revision。重启撤销上次 operator credential 并创建新的有限TTL admin；reader provision 每次创建10分钟 client credential。私有 access 不写入公开 fixture/catalog/终端。公开输出只包含编译公钥、scope、runtime、固定 catalog。目标目录拒绝 symlink，候选输出拒绝 symlink leaf并原子替换。

当前工具没有自动续约既有过期策略，operator 显式 `renew` 才产生新 revision，不静默重置 floor/历史。默认首次策略 optional，最低1.0.0/build0、建议2.0.0/build2；mandatory 为最低2.0.0/build2。旧宿主同runtime由真实 service target pin 保护。此工具不是生产 reader provisioning 服务；loopback 无登录 provision 仅用于已编译 internal Host。

证据：`artifacts/p1-batch12-upgrade-callers-review.log`、`artifacts/p1-batch12-upgrade-boundary-review.log`、`artifacts/p1-batch12-upgrade-diagnostic-server-review.log`。本批仅独立复核/调用方验收增量，不据此宣称 C30 整项或全部 checklist 完成。

## Root 修复后的复验

新增 `packages/foundation-app-upgrade/host.renderer.cjs` 7 项定向测试：初始化成功生命周期、真实初始化超时、初始已中止、编译binary与实际AppInfo错配、无精确scope/多个binary拒绝、factory在credential物理等待期间超时释放、正常host service保留至父scope退出。运行的是实际 `initializationLifetime`、`ModuleScope.run`、`createNativeHostUpgrade` 和共享升级/配置 controller；持久store、transport、安全验证producer在这层显式合成，不把它当作原生Keychain/Keystore故障证据。

正式 ReleaseHost 增量测试还验证：普通owner退出时取消exact pending票据；健康写已派发后发生兼容性撤回，实际ReleaseRuntime仍完成持久真实结果，而fresh-realm提示保持、A+B不复活，native健康结果不被误改为失败。Root源码修复均只读复核，无本agent修改。

## 内部设备验收 CLI（由 Root 执行）

新增 `packages/tooling/accept-host-upgrade.mjs`。本 agent 只运行独立 IO 注入协议测试 **9/9**，没有运行它的设备入口。平台 A/I、Root 实际已冻结的 `upgrade` diagnostic，BootHost 此模式不轮询，读取初始在线/可信缓存策略。

```sh
node packages/tooling/accept-host-upgrade.mjs --platform android --mode mandatory --launch upgrade --stop-before yes --output artifacts/b12-android-upgrade-mandatory
node packages/tooling/accept-host-upgrade.mjs --platform ios --mode compatible --launch upgrade --stop-before yes --output artifacts/b12-ios-upgrade-compatible
# Root 在 CUA 实际点击打开后，传该动作前记录的 epoch 毫秒，只导出观察：
node packages/tooling/accept-host-upgrade.mjs --platform ios --mode observe --launch none --stop-before no --since 1792000000000 --expected-action opened --output artifacts/b12-ios-upgrade-open-observation
```

示例时间戳是参数格式示例，不能复用作新动作发生时间。observe 必须显式 `--launch none --stop-before no`，不启动或终止应用；该模式可以导出 opened/cancelled/failed/unsupported/idle，不能证明按钮由工具操作或安装成功。OS 实际交互由 Root 的 CUA 完成。冷启模式必须显式 `--launch upgrade --stop-before yes`，不支持隐式 kill。设备环境沿用 `FOUNDATION_ADB`、`FOUNDATION_ANDROID_SERIAL`、`FOUNDATION_IOS_SIMULATOR`。

输出目录须是全新 artifacts 子目录，拒绝 traversal、symlink 和旧 `.owner`；同平台复用 release-cancellation 独占锁，避免两个验收工具并发干扰。默认120秒轮询，可传1000—120000的 `--timeout-ms`。工具不清任何 App 数据、floor、共享组合或原生 ledger，不调用服务变更API，不复制 fixture 或编译目标。仅读取600权限的当前 release diagnostic admin access，输出无token。

- mandatory：fresh schema1 report 的 phase=mandatory/canEnterModules=false/rejectedEntries>0/dispatchedWork=0；实际共享组合原始字节完全不变（也允许前后都不存在）；native boot 同 binary/new bootId，revision 精确增加2，仅对应 beginHostBoot 与 hostReady，releasePending/journal/失败历史无新增；真实服务同平台健康/失败总次数不变；Android 实际 UIAutomator XML 无 Module A/B 组件 label/文本。
- compatible：fresh current/optional/canEnterModules=true；实际 native boot 同 binary/new bootId、revision 精确增加4（beginHostBoot、hostReady、beginReleaseScoped、markRelease）；共享组合 current 为完整 A+B 且平台/runtime/scope正确、launching/candidate/journal 清空、revision 前进/代数不回退；真实服务对应 release/platform/generation 的 healthy 次数增加；Android 实际 XML 同时包含两个真实组件。
- 冷启基线须已 quiescent，且 ledger 的 binaryId 属于当前待测安装包。首次装新包后若 ledger 仍指旧 binary，先由 Root 用新包完成一次受控启动并 settled，再做同 binary 冷启对照。工具对 binary 变化明确拒绝，不自动修状态。当前 native ledger +2/+4 是锁定源码合同；若以后初始化合同改变，须审查工具而不是放松成任意 revision 增加。
- observe：只导出 fresh report、原生/shared ledger、服务快照与实际截图；可要求 action=opened，严格 installedUpgradeClaim=false。报告内 `dispatchedWork` 只是升级准入 probe，**不当作 bundle 下载/执行计数**；所有模式输出 `downloadHttpCountVerified:false`，没有冒称网络侧零HTTP计数。

当前 mac 工具不能独立复验 ledger 的 native MAC，因此结果明确 `externalMacVerification:false`。iOS 截图只导出供 Root/CUA 检查，明确 `actualIosViewTreeVerified:false`，不假造系统 accessibility tree。Android 组件检测读取真正 XML，ConfigDiagnostics 文本里的 demo_a/demo_b 名称不冒充实际组件。

协议测试 `packages/tooling/accept-host-upgrade.test.mjs` 覆盖合法 mandatory/compatible、冷启/observe动作隔离、额外 transient native 写、共享字节变化、假计数、错scope/runtime/不完整组合、没有新增server健康、错误实际组件、旧/future report和错误OS action。生产边界为实际 OS CLI、native 文件与服务 HTTP；测试注入适配器不调用设备。

observe 模式在服务离线时仍可导出 native/shared/report/截图，health 文件明确 unavailable/errorCode，结果 serviceHealthObserved=false；mandatory/compatible不允许用该降级跳过服务证据。
