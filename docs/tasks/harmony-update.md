# H07 鸿蒙扫码、安装、本地多 bundle 与新实例恢复

本批已将共享 controller 接入实际 `modules/base.js`，实现扫码/粘贴→共享会话校验→签名安装→持久化启动 generation→原生完整 reload→本地 base/A/B 执行→新 realm 恢复会话→真实组件 ready 后提交健康→退出清理和 reload 的代码链路。**默认可信配置 disabled；目前通过打包、原生编译和注入 native ports 的契约测试，尚无鸿蒙设备端到端运行验收。**

## 已核实的原生 API

安装的 RNOH 0.84.4 HAR 中：`FileJSBundleProvider(path)` 返回 filePath；`RNInstance.runJSBundle(provider)` 执行脚本；`getTurboModule` 可在 onSetUp 取得新实例 provider；`UITurboModuleContext.rnInstance` 取得当前实例；`DevToolsController.reload` 向 RNApp 发出 RELOAD。实现使用这些实际 API，没有虚构 loadScript 或暗接 Re.Pack Federation。

ModulesAbility 的 RNApp 名称为 `foundation-modules`，appKey 为 `FoundationHarmonyModules`。有合格持久计划时，在新实例 onSetUp 顺序执行本地文件；没有时执行内嵌 base/A/B。绝不把第二份 base 追加到已运行的普通 Index bundle。普通 Index 的诊断页新增“Open module session host”，通过本应用 startAbility 打开 ModulesAbility，再在该页面扫码；原相机按钮改为 raw diagnostic，避免混淆执行入口。

## 可信配置与产物

`apps/harmony/modules/host-config.json` 默认为 enabled=false，runtimeId/basePackageFingerprint/可信公钥/可信源为空，fail closed。`build-modules.sh` 同步它到 rawfile/harmony-host-config.json，原生和 JS 使用同一次构建配置。开启需要 **native Debug opt-in + compiled config enabled**；JS 不能覆盖 native 编译 guard，Release 不可开启。

配置 schemaVersion=1，字段：appId、host、publicKeys、trustedSessionOrigins、trustedArtifactOrigins、artifactBaseUrl、orderedPaths、expectedReadyIdentity、allowHttp。host 使用 platform=harmony、bundleFormat=metro-js、runtimeScope=build-inputs、sdkVersion=1.0.0、osApi=24；实际下载要求 API23+。root 负责生成一致的 runtimeId/base fingerprint、公钥及真实签名 fixture；本项不编造正式 runtime 指纹或生产信任配置。

当前试验制品是一个包含共享 base 和 A/B 的 Harmony artifact：建议 moduleId=demo_harmony；entry=base.bundle.js；orderedPaths 为真实构建的 base.bundle.js、a.bundle.js、b.bundle.js；routes 包含会话 entryRoute；dependencies={}（当前 A/B 属于同一试验 artifact）。inventory 必须按实际 bytes/sha256 生成，资产文件也必须包含。appId=com.playlet.foundation.harmony；RNOH0.84.4/RN0.84.1/React19.2.3，编译 API24。生产模块依赖图不在本例中伪造。

Metro 增加 packages watchFolder 和本地 node_modules 解析，使 base 真正编入共享 SDK。base.js 首行导入 react-native-url-polyfill/auto，不自行解析 foundation-debug URL。独立 A/B 仍只保留自身模块定义；无 React/RN 重复包。修改配置后必须重新执行 bundle:modules，再生成匹配的签名 artifact。

## 启动与恢复状态

1. `DebugControllerHost.js` 直接使用 DebugSessionController、ModuleInstaller、NativeModuleStorage、portable validator、FoundationSecurity 摘要/签名，以及 native downloader/network。二维码原始字符串进入共享 open，统一验证可信源、session TTL/appId/runtime/SDK/module/route。
2. 安装成功后调用 beginLaunch，真实保存 launching artifactId 和 generation。HUKS 加密存储保存 pending-link 和 handoff（session、manifest、namespace、artifactId、generation、phase）。没有保存明文凭证兜底。
3. FoundationBundleRuntime.prepare 校验 debug/session/module、精确 installed/namespace/摘要目录、真实清单顺序、size/hash、编译 host runtime/base fingerprint。持久化 native HUKS 计划，含 expiresAt/launchGeneration，标记 started=false；接受 ACK 后完整 reload。
4. 新实例 onSetUp 在任何本地代码执行前核对 native TTL、编译配置、pointer.launching/generation、所有脚本哈希；持有统一 OS 文件锁。先将 started=true 持久化，再依次 FileJSBundleProvider 执行 base/A/B。
5. 新 base 启动 controller，从 HUKS 恢复 handoff，重新获取/校验 session TTL、完整身份、签名 envelope、manifest 与已有记录一致性和 pointer generation。恢复时不再次 beginLaunch，也不再次安装覆盖 launching 指针。
6. 验证通过才挂载 A/B。A/B 在真实 React useEffect 中上报各自身份；base 聚合为 expectedReadyIdentity（示例 A:v1|B:v1）。未收到真实挂载回调、身份不符、取消、过期均不能健康提交。只有回调通过后才 markHealthy；原生 confirmHealthy 还检查指针 current、generation+1、launching=null，再删除待启动计划。
7. 旧 realm 正在主动交接时，其 React cleanup 不调用 controller.close，防止销毁时误删新 realm 的待执行文件。其他退出仍释放 owner。

冷启动若 native 记录是 prepared 且 TTL/指针/编译身份仍合格，可继续加载；若已 started 但没完成健康确认，则返回嵌入式 base，JS 记录真实启动失败并停止自动重试。健康状态保存的会话可以从嵌入式 base 重新验证、产生新的 generation 再走完整实例交接；不复用旧健康 ACK。会话过期或配置变更会拒绝恢复。

native 执行失败会清计划并请求另一完整新实例返回内置资源，不能在部分执行的 realm 中追加备用 base。`loaded` 仅表示脚本 API 返回，绝不等于业务健康。

## 原生接口和清理边界

FoundationBundleRuntime：openModules、prepare、getStatus、confirmHealthy、exit。prepare/exit/确认仅可在隔离 ModulesAbility 实例中使用；openModules 可由主诊断入口调用。实验仅支持 metro-js，明确拒绝 repack-federation-js。

FoundationFiles.clearDebugNamespace 双原生 guard，严格接受 debug/session/module；仅清 installed/debug/session/module 和 pointers/debug/session/module。拒绝穿越、符号链接、release namespace；父目录 fsync。共享 controller cleanup 持 NativeModuleStorage OS 锁；native exit 自身也持锁清理，重复清理幂等。退出删除 HUKS pending-link/handoff/native pending-plan，并完整 reload 内置 realm，不混正式指针。

其余 NativeModuleFileBinding 的 listChildren/acquireModuleLock/releaseModuleLock/mkdir/removeTree/moveDirectory/readText/writeTextAtomic/inspectFile 已齐，支持 repair journals 和 quarantine 双向恢复。

## 可复验命令

```sh
node apps/harmony/harmony/entry/src/test/harmony-update.test.cjs
node apps/harmony/harmony/entry/src/test/harmony-controller.test.mjs
npm --prefix apps/harmony run bundle
npm --prefix apps/harmony run bundle:modules
apps/harmony/build-unsigned.sh
python3 apps/harmony/verify-artifact.py
python3 apps/harmony/tooling/verify-modules-hap.py
```

harmony-update.test 直接执行同一 native plan policy 和实际 JS adapter，覆盖 TTL/generation、namespace、artifact 目录、清单/顺序、路径穿越、重复脚本和 MF 拒绝。

harmony-controller.test 对本机实际 base/A/B 文件生成临时 ECDSA 签名 manifest，运行真实共享 controller/installer/签名及 SHA256 逻辑。验证 scan→install→持久 generation→prepare→**模拟**新 realm→未 ready 不健康→ready 后指针推进→退出清 debug 且正式指针保留，以及中断冷启动记录失败且不自动重试。native HTTP/files/HUKS/RNOH 转场通过注入 ports 模拟，测试不宣称原生 OS 锁、相机或鸿蒙设备已执行。没有复制控制器实现，没有假装页面被设备挂载。

## 验收限制

必须由 root 配置真实签名 fixture/可信 host 后才能启用。当前设备/模拟器镜像仍缺；相机扫描、HUKS跨进程恢复、真实 RNOH realm 销毁/创建、组件挂载健康、文件加载与过期/退出竞态都待设备验收。NativeScripts是可信宿主调用接口，不是不可信 JS 安全沙箱。

一个 fixture 内 base/A/B 的固定构建顺序已实现；独立生产模块动态依赖求解、任意 AppKey、Re.Pack MF、生产正式 namespace OTA 不在本内部 Metro 调试例中虚称完成。

最终本批验证：`/tmp/harmony-h07-complete-bundle.log` 完成，base 1,408,033 bytes / 547 definitions；A、B 各 1,083 bytes / 1 definition，实际静态依赖闭合且不重复基础定义。`/tmp/harmony-h07-complete-native.log` **BUILD SUCCESSFUL 16.559 s**。

最终无签名 HAP：73,378,056 bytes；SHA256 `cecb301edc43f4b4084415df399cca8117a4306a001364acd3db8a63e0121165`。双 ABI、主 bundle、base/A/B 内容一致核验通过；两个契约测试均 PASS；最新 hdc 仍 `[Empty]`。

- base SHA256：`ab8c7deb5410db657352511ac96cbf2f765327dc39e063ef6b4cfc2ffd29b08b`
- A SHA256：`1ffc324437bb3b863d7f0270738a5b278089d0031163f41cbc6eae38d688134d`
- B SHA256：`6914c817554df345bea1659ac73feb4ab49ac8106ee7e34822c4eca7f8f50111`

以上是默认 disabled 配置产物，root 写入真实可信配置后这些字节摘要会变化，须重新生成匹配签名制品并复核；不能复用此处摘要冒充启用版设备通过。

### 共享 SDK inventory 修复后的最终复验（取代上述最终摘要）

root 将 repair-transactions 的首次递归由 walk(handle) 修正为 walk('') 后，本任务再次运行 harmony-update 与 harmony-controller 两个契约测试，均 PASS；重新生成主 bundle、共享 base/A/B 与默认 HAP。`/tmp/harmony-h07-inventory-native.log`：**BUILD SUCCESSFUL 16.523 s**；模块打包日志 `/tmp/harmony-h07-inventory-modules.log`。

当前最终 HAP **73,378,057 bytes**，SHA256 **`ecb02fa9ff2086802828c839702b0849d7ccbf2c5d31d4d81ed7370a8f6c3ba1`**。双 ABI、主 bundle、base/A/B ZIP 内容一致验证通过。base 更新为 **1,408,034 bytes**，SHA256 `cd671e500a4574fc3d4e0cce3f2efc5b9413122ec8fa0c06f6e8f97ffe05b515`；A/B 字节及摘要未变。

已断言 modules/host-config.json 与打包 rawfile/harmony-host-config.json 的 enabled 均为 false。仍 signed=false、deviceRun=false；本次没有增加设备运行声明。

## 第七批：稳定 runtime/build-input 基线工具

新增 `apps/harmony/tooling/runtime-baseline.cjs`（只读）和同名 `.test.cjs`。不改入口、module 配置或现有 fixture；输出仍明确 `deviceGate:false`。

```sh
node apps/harmony/tooling/runtime-baseline.test.cjs
node apps/harmony/tooling/runtime-baseline.cjs --config /path/to/final-trust-seed.json --internal-host
```

可直接 require 并调用 `baseline({root?, sdk?, configPath?, buildMode:'debug', internalHost:true})`。默认 debug/internalHost=false；release 与 internalHost=true 的矛盾组合直接拒绝。内部 flag 是构建脚本短暂生成的文件，工具只接受已知单行格式，将其投影为 buildIntent 绑定值，防止构建前后自动恢复 false 造成假漂移；真实编译必须使用相同 mode/opt-in。这是声明的构建输入，不是已运行设备证明。

### 纳入摘要的实际输入

- RN/package lock 与实际安装的 RN/RNOH package metadata；本工程实际使用 `react_native_openharmony.har`，不是 release/release2 名称候选。其 SHA256 为 `6e572d0581992eb6bb55acc6094585c43d9c45e83bd6918b16f67c0975694c7f`。
- Hermes：已安装 HAR `RNOH/CMakeLists.txt` 明确 USE_HERMES 分支和 `JSEngine/hermes`；当前实际 arm64 debug build.ninja 含 `-DUSE_HERMES=1`。工具要求这些证据存在。engineId 使用 **hermes-rnoh-0.84.4**，表示该 HAR 的 Hermes 变体，不将源码里的通用 project VERSION 1.0.0 冒称为已确认的独立 Hermes 产品版本。
- SDK：本机 SDK6.1.1.115/API24/Beta1 metadata，native/ets/toolchains 元数据及本工程依赖的 File/HTTP/HUKS/crypto/image/camera 官方 API 声明摘要。不是完整 SDK 安装目录的供应链哈希，也不是 API12 设备兼容结论。
- 原生 `entry/src/main/ets/**`、`cpp/**`、module.json5、OHPM lock；实际 generated RNOH package、autolinking 和手工 FoundationPackage 桥注册均覆盖。
- 共享 core/debug/module-runtime/network/security 源码、Harmony adapter 和 controller/base 源码。
- `.module-build/base.json` 中实际序列化基础包的每个源文件内容摘要，含已安装 React/RN、URL polyfill、Babel runtime 等；不只比较版本号。virtual prelude/require 记录用稳定逻辑路径表示，不把本机绝对 checkout 路径带入摘要。
- Metro/babel/serializer/build脚本、native build profiles、构建意图和基线算法源码摘要。

basePackageFingerprint 由 RN/引擎HAR/原生依赖/codegen/实际共享源文件图/锁文件/构建配置源码的摘要组合生成。它表示共享代码与 ABI 输入，不等于生成 base.bundle.js 的完整字节哈希；制品文件字节由 signed manifest inventory 独立绑定。A/B 业务代码没有无意并入共享 source graph。

### 非循环生成次序

1. 先确定独立于最终 artifactId 的服务路由、可信公钥/源、SDK/能力、engineId、模块顺序等 seed；要启用的 seed 应已 enabled=true。host.runtimeId/basePackageFingerprint 可暂留空。
2. 运行真实 bundle:modules 获得实际基础依赖图；调用 baseline，显式传入与 HAP 一致的 buildIntent。runtime.configuration 包含可信配置投影：只去掉 host.runtimeId、host.basePackageFingerprint 和 artifactBaseUrl。公钥、可信 origin、开关和能力等仍参与 runtime 摘要。
3. 写回计算所得 runtimeId/basePackageFingerprint，填稳定 artifactBaseUrl，再重打 bundle。再次计算基线，断言 runtimeId/basePackageFingerprint 不变。若依赖图/源码改变则必须重新计算，不能使用旧 base.json 猜测。
4. 对最终 bundle 字节生成 inventory 和签名 artifact，再构建/核验 HAP。**artifactBaseUrl 不能包含其自身最终 artifactId/content hash**：即使 runtime 投影排除了 URL，把最终内容 ID 写回 base 字节仍会制造另一个自引用循环。使用预定 buildId 或固定受信任路由，服务端再做签名/摘要选择。
5. rawfile 的复制 config 和生成 bundle、HAP、.cxx/build 输出不递归参与源指纹；这避免嵌入自身生成物。build.ninja 只作为当前 Hermes 选择证据读取，不散列其机器路径。

工具同时返回 `trust.exactConfigDigest`（含全部字段的 canonical JSON SHA256）和 `configFileSha256`（原文件 bytes SHA256）。最终 CI 应保存它们与 HAP SHA256、签名 artifact envelope 到可信发布证据；从 HAP 解出 rawfile/harmony-host-config.json，重新 canonicalize 并比较 exactConfigDigest，必要时同时比较 bytes hash。此比较必须对照可信 CI 配置/受信任发布记录，不能信任服务器随意提交的预期 digest。生成 base 中的配置又被 signed artifact 的完整 base 文件摘要绑定，HAP 内配置由最终宿主签名/分发流程绑定。

纯验证测试 PASS：同输入可重复；回填自身 ID/更改独立路由不会递归改变 runtime/base；全字段配置 digest 相应变化；公钥/可信源及 native buildIntent 变化影响 runtime；源内容摘要变化可检测；实际 HAR/SDK/base graph 证据存在。没有安装或启动设备，也没有新增 device gate 声明。

### 正式组合状态 HUKS MAC（2026-10-13）

已增加 FoundationSecurity `seal(scope,payload)` / `verifySeal(scope,payload,tag)` ArkTS 和 C++ TurboModule 注册，不依赖 internal/debug 开关。scope 精确 64 位小写 hex，由可信宿主对 canonicalJson([appId,environment,channel]) 做 SHA-256；payload UTF-8 上限 1 MiB。MAC 输入精确为 `foundation-release-state-v1\0` + 原生 abilityInfo.bundleName + `\0` + scope + `\0` + payload。tag 为 32 字节 canonical base64（44 字符）。

HuksStateSeal 使用持久、不可从该接口导出的 HUKS HMAC 256 位 key，按 scope 独立 alias；SHA-256，4 KiB updateSession 分块及最后 finishSession，完整覆盖域前缀和 body。verify 缺 key 返回 false，不创建密钥；不规范 tag 返回 false；HUKS 不可用抛 E_SECURITY，失败 abortSession。比较遍历全部 32 字节，无内容匹配的提前返回；没有声称 ArkTS VM 提供硬件级恒定时序保证。凭证 AES-GCM 的 64 KiB 限制及路径未改。key 不进入 generic secure read、不导出到 JS、不写日志。该能力对可信第一方宿主开放，并不是同一 JS realm 的恶意代码沙箱。

新增 `entry/src/main/js/HarmonyStateSeal.ts` 的 captureHarmonyStateSeal：启动时绑定原生方法并 Object.freeze 后交给正式状态控制器；它本身不保存 outerEnvelope/Authorization，也不声称正式控制器已完成消费接线。

API 证据：本机 API 24 的 @ohos.security.huks.d.ts 提供 HUKS_ALG_HMAC、HUKS_KEY_PURPOSE_MAC、HUKS_DIGEST_SHA256 和 init/update/finishSession；[OpenHarmony 官方 HMAC ArkTS 示例](https://github.com/openharmony/docs/blob/master/en/application-dev/security/UniversalKeystoreKit/huks-hmac-arkts.md) 给出 256 位 HUKS key 参数组合。实际实现选择 SHA-256 并按流分块。

验证：
- `node apps/harmony/harmony/entry/src/test/harmony-state-seal.test.cjs`：直接转译实际 ArkTS 实现，注入 HUKS mock，对比 Node HMAC 完整字节协议；空/1024B/1MiB/中文 body、UTF-8 超限、app/scope 隔离、缺 key 不生成、非规范 tag、失败 abort、冻结方法捕获通过。属于契约测试，不是设备 HUKS 实测。
- `node apps/harmony/tooling/runtime-baseline.test.cjs` 通过；新 native/provider 和 binding 源码自动纳入 baseline 摘要。
- `apps/harmony/build-unsigned.sh` 实际 BUILD SUCCESSFUL 13.657s；中间修复 ArkTS 不允许直接 throw 未定类型错误对象，最终成功日志 `/tmp/harmony-seal-final-build.log`。
- 两个 HAP 解包校验通过；unsigned HAP 73,398,204 B，SHA-256 `b52ec215b4069affa052f80d067bb77c5f731655c93921a4cd3003ffce268b87`。该次 base/A/B 字节沿用上一基线；可信 fixture 配置生成后必须重新构建并记录最终摘要。
- hdc 仍为 `[Empty]`，没有设备 HMAC/扫码/加载执行通过记录。默认 host-config disabled 未改。

### 可复验内部可信 fixture（2026-10-13）

`apps/harmony/tooling/generate-debug-fixture.cjs` 已执行真实两轮 Metro base+A+B 构建、共享 graph 生成、runtime/base fingerprint 固定点校验、P-256 签名、internal HAP 编译和解包。私钥只存在工具进程内，不输出文件；每次重新生成公钥，因此不同运行会产生不同 trust/runtime/artifact，复验指验签及输入一致性，不承诺跨次字节相同。

执行示例（需使用项目可用的 Node 24+，PATH 中同一 Node 用于 Metro）：

```sh
node apps/harmony/tooling/generate-debug-fixture.cjs --out apps/harmony/.debug-fixture-v2
node apps/harmony/tooling/verify-debug-fixture.cjs apps/harmony/.debug-fixture-v2
node apps/harmony/tooling/debug-fixture.test.cjs apps/harmony/.debug-fixture-v2
```

工具拒绝覆盖现有输出；临时写入 internal config 供 Metro/native 编译，finally 恢复原 `modules/host-config.json` 与 rawfile 目录。默认配置必须 disabled。独立配置保存在输出 `host-config.internal.json`，实际内部 HAP 保存在 `internal-unsigned.hap`。普通 native build output 在执行后是最新 internal HAP，分发时明确使用独立路径及 report 摘要；rawfile 已恢复默认，后续普通构建会采用默认内容。

根服务集成：
- 9100 HTTP 静态根指向 `.debug-fixture-v1/public`，固定制品 URL `http://127.0.0.1:9100/harmony/demo_harmony/`；envelope 单独位于 `/harmony/signed-artifact.json`，不混入 signed file inventory。
- 9300 服务读取 `session-host.json` 的 template，并在创建会话时分配 sessionId/expiresAt；只能生成相同 appId/moduleId/platform/runtimeId。工具不会伪造长寿命会话或在无服务时声称二维码可运行。
- host 的 SDK 1.0.0，API 24，engineId `hermes-rnoh-0.84.4`，metro-js。manifest entry=base.bundle.js，真实顺序 base→a→b；完整三文件 size/SHA 写入 manifest，routes `/debug`，moduleId demo_harmony。
- localhost URL 为内部测试回路；设备网络映射/转发仍须真实连接时验证。没有把桌面 localhost 直接当作设备连通证据。

固定点避免循环：先生成 pubkey/可信 origins/固定 URL，构建 graph，计算 baseline；填入 runtime/base 自身字段后重打 bundle，再确认 baseline 不变；最终 bundle 字节才入 manifest/artifactId 与签名。HAP 编译后再次计算 baseline，任何输入漂移会失败。生成的 artifact URL 不包含自身 artifactId。独立 verifier 依据已保存 release report 检查公钥签名、实际文件清单、host兼容、runtime descriptor、session 身份、exact config digest、HAP hash；可信 report 本身仍由受控构建分发，不能以攻击者提供的 report 替代信任根。

实际首轮输出 `.debug-fixture-v1`：
- runtimeId `harmony:sha256:de70c7a993408984eb900f7757e157e7ef142c4d2f00b73301238614a8f93428`
- basePackageFingerprint `a9af6f9791ac2e50de58bc4540110b3c3dc1578997248947f8bd1be125f61bf5`
- artifactId `sha256:a01282a68bfa30cca2dcf79147a124e3c40147aae981b8ff735322eef62dc52a`
- internal unsigned HAP 73,400,438 B，SHA `a69072756514660dedc1303e7a4ff97d00cb5c00a9d31c978b7f7c2ea18ce29c`；BUILD SUCCESSFUL 14.088s。
- base 1,409,789 B / `c9c21f6d5f9681e31c6cd8e5d33e3ef423c8b11e72b08449c5f6f809bf034d2a`；A/B 沿用实际 1083 B 独立入口。
- `hap-exact-validation.log` 确认 HAP config 与 base/A/B 完全逐字节相同；两个既有 HAP 校验器通过。
- 新 test 真实复制制品后分别篡改 bundle、manifest、可信 origins、runtime component、session runtime，全部被拒绝。default disabled 断言通过。
- `hdc list targets` 仍 `[Empty]`。deviceGate=false；未声明扫码、下载或完整新 realm 恢复在鸿蒙设备上执行成功。

## 第八批续：C25 原生启动账本与恢复入口（2026-10-13）

已增加 FoundationBoot TurboModule，公开接口与共享 `packages/foundation-boot` 一致：getState、markHostReady(bootId)、beginRelease(bootId,releaseId,launchId,generation)、markRelease(...,healthy)。原生状态包含 schemaVersion/revision/bootId/hostFailures/hostPending/recoveryRequired/blockedReleaseIds/reason；不存在 JS 本地计数兜底。

### JS 之前的守卫与 SDK 证据

实际安装 RNOH 0.84.4 的 `RNOH/RNAbility.ets`：onCreate 建 RNInstancesCoordinator/CoreContext；onAppSetup 第214行先 await onPrepareRNInstance，默认该 hook 为空；之后第225行 onWindowStageSetup 才加载页面。Coordinator.create 初始化 NAPI bridge/调试协调器，不调用业务 runJSBundle。两 Ability 重写该 hook，先读取/更新原生账本，再允许页面创建 RNApp。初始阈值或存储失败时页面只渲染 ArkUI Column/Text/Button，不创建该页面 RNApp 或执行 bundle。RNOH 框架协调器初始化不等于业务 RN bundle 执行。

RNApp 自身 reload 创建的新实例仍在 onSetUp 调用 FoundationBoot.getState，再执行资源 bundle 或 loadFresh；若新 realm 达阈值，移除 RNApp 切为原生恢复页，拒绝执行 JS。该 reload 路径需先获得 RNOH instance 才能调用 TurboModule，因此不能误称其连临时 RN instance 都没创建；保障点是业务 JS 前检查及最终原生恢复页。页面 recovery/retry 状态局部保存，避免一个 Ability 的 retry 让另一个后台页面也重新创建实例。

本机 BundleInfo 声明实际提供 installTime/updateTime（API 文件 bundleManager/bundleInfo.d.ts），通过 getBundleInfoForSelf(GET_BUNDLE_INFO_DEFAULT) 获取。binaryId 为原生 bundleName/versionCode/versionName/installTime/updateTime，识别同版本替换/更新；没有仅用版本号假称新 binary，也没有把生成的 runtimeId 递归写进自身构建输入。

### 持久化和恢复语义

`filesDir/foundation-boot/ledger.json` 是小型 sealed JSON，payload 为原始 schema1/revision/binaryId/bootId/hostPending/hostFailures/releasePending/releaseFailures/startedAt；最多16个 release 失败记录，计数封顶100，记录总大小≤32KiB。锁位于同一应用私有目录，真实 `fs.File.tryLock(true)`，临时文件 fsync→同目录 rename→父目录 fsync；路径拒绝符号链接。

HUKS key 独立 alias `foundation.boot.v1.*`，不通过 FoundationSecurity 公共 seal/read 接口暴露。MAC 精确域为 UTF8(`foundation-native-boot-v1\0` + 原生 bundleId + `\0` + payload)，与 release-state key/domain 分离。已有文件丢 key、已有 key 丢账本、JSON/字段非法、认证失败、锁/存储不可用均 fail closed；不会拿空记录覆盖。仅首次既无账本也无 boot key 时初始化。存储不可用的原生恢复页仍能渲染，但 retry 不擦除坏文件或新建假记录。

每次 native process 首次 begin 将上次 pending 计为不完整启动，rotate bootId；同一进程后续新 RN TurboModule 第一次 getState attachRealm 再核算旧 pending。首次 OS boot 的第一个 realm 不重复计数，同实例重复 getState 不计数；旧实例/旧 bootId、releaseId/launchId/generation 不匹配拒绝。连续三个未完成尝试后，下次入口 recoveryRequired=true，hostPending=false。它是“未完成启动推断”，不是 crash/ANR 原因分类。

显式用户 Retry 仅复位 hostFailures 并开启新 bootId，保留 releaseFailures、安装目录、指针及所有业务数据；同版本更新识别后也可开启新的宿主尝试。release pending 在下一 cold/new realm 计失败，达到3列入 blockedReleaseIds；健康 release ACK 才清该 release 失败。正式 release 回调原生能力已提供，但当前 Harmony H07 是 debug fixture，没有合法正式 releaseId，未虚构 production release ACK。

### 宿主 ACK 与内部故障开关

`BootHost.js` 使用真实共享 createNativeBoot SDK，冻结原生 binding。组件 mount 后，FoundationSecurity.sha256、FoundationFiles.listChildren、FoundationNetwork.cancelScope 必需初始化返回，再 markHostReady；失败保持 pending 并显示 bootstrap failed。模块 base 在可信 controller 初始化后执行同一宿主 ACK；H07 A/B 健康仍由真实组件 ready→安装器 markHealthy 处理，和正式 release ACK 分开。

`BootTestFlags.ets` 的 FOUNDATION_PRE_JS_BOOT_FAULT 默认 false，仅同时满足 BuildProfile.DEBUG 与 FOUNDATION_INTERNAL_HOST 才生效。内部测试可编译设 true，在 native begin 已持久化 pending 后阻止 RNApp 创建，呈现纯原生 retry；按钮本次绕过故障开关尝试正常启动。不能被 JS 参数开启，release build 忽略它。实际 fault 变体曾以 internal=true 构建成功14.742s，产物 `.boot-fault/internal-unsigned.hap` SHA `d77a85e1436d13eb760fc630856c4b2f99ade81b72c6615ac586d84051b025fa`；这是故障开关编译证据，不是设备点击/崩溃回归。源码已恢复 false，最终 v3 未开启故障。

### 验收与最终 v3

- `harmony-boot.test.cjs` 直接转译实际 ArkTS policy/coordinator，真实主机文件，HUKS/flock ports mock：cold/realm轮换、阈值3、同实例去重、stale epoch、release blocked、retry保留记录、同版本更新时间变化、损坏/丢key/丢账本 fail-closed 通过。
- `harmony-boot-host.test.mjs` 实际共享 FoundationBoot SDK + 实际 BootHost：必需初始化完成后才 ACK，失败不 ACK，debug 无 production release ACK 通过。
- `harmony-state-seal.test.cjs` 增加真实 HuksStateSeal 源码的 boot 域/独立 key 隔离与 Node HMAC 字节协议对比，通过。它没有冒充设备 HUKS。
- 实际最终 HAP `BUILD SUCCESSFUL 14.404s`；修复的真实编译问题包括 ArkTS 不支持静态 this 与 delete operator，均已在源码替换。
- generator 现在也构建主 index bundle；runtime-baseline 加入 BootHost/index/NativeDiagnostics 与 foundation-boot 源码，避免仅记录模块 base 却漏宿主 bootstrap。
- `.debug-fixture-v3` 真实两轮 Metro、指纹固定点、P-256签名、native build、HAP config/base/A/B 字节比对通过；独立 verifier 与5类篡改测试通过；最终源码重新计算 baseline 与 v3 完全一致。

当前交付替换 v2：

| 字段 | v3 |
| --- | --- |
| runtimeId | `harmony:sha256:f1c41f76e2fa8fef1319d652b25b06b304652352d36c85e22808ffedce935dd3` |
| basePackageFingerprint | `8a064f04a95930a3fa6fe829dc0a9f287cfc1220eb2d04054447e662b2f54ec2` |
| artifactId | `sha256:489640b8cdb5243be8d2acefd72b4c8c3fd8db8582a7c2a7575543260cb6c6c6` |
| internal unsigned HAP | 78,923,909 B |
| HAP SHA256 | `3e3b8f72fe342970dd57720631836ea6c67f6afed9e491294e68928c462c2451` |

9100 静态根使用 v3/public，9300 使用 v3/session-host.json。默认 host-config disabled、BootTestFlags false。hdc 仍 `[Empty]`，deviceGate=false；真实OS冷启动/重载/纯原生视图/用户retry/HUKS密钥损坏设备矩阵仍待验，不能标记三端 C25 全部 runtime 通过。
