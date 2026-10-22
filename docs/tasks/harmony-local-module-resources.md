# H16 / H04、H07 下载模块的本地图片与字体资源

2026-10-18。开发：harmony_b12；复核/合入：Root。状态：独立 candidate 源码、真实 Metro/ArkTS/C++/HAP 构建与合同验证完成，等待 Root 复核；没有鸿蒙设备运行、OTA 或完整模块执行通过结论。没有修改 Android/iOS、发布服务、Root C3 临时工程或旧 v1–v9 证据。

## 当前环境的实际检查

本轮重新运行本机官方 `hdc list targets`，仍是 `[Empty]`，不是沿用旧报告。DevEco 的官方 Emulator CLI 已安装（6.1.1.100/Beta1，arm64 Mac）。`-list -details` 返回四个既有用户实例定义（Mate X7、MateBook Pro、MatePad Pro 13、Pura 90），全部停止；其配置引用 API24 Beta 镜像路径，但实际系统镜像不存在，`-imageList -downloaded true` 返回无匹配镜像。没有启动、修改或删除这些实例。

远端 `-imageList -deviceType Phone -downloaded false` 可读取商业 HarmonyOS 6.1.0(API23) 等公开镜像条目，当前列表未提供配置引用的 API24 Beta 镜像。以独立 `/Users/lee/.cache/foundation-harmony-owned/images` 为 imageRoot 的 API23 下载命令首先要求交互接受 **HarmonyOS SDK License Agreement**；本轮明确输入 `n`，未接受、未下载、未建新实例。Root 已明确要求暂不代用户勾选许可，继续独立代码工作。

完整许可提示保存在 `apps/harmony/research/h16-module-resources/emulator-image-install-license-prompt.log`（17,566 字节），另有 `emulator-license-display.log`、`license-source.json`。来源是已安装官方 CLI；提示没有提供该 agreement 的独立 URL，正文仅含 `https://device.harmonyos.com`。本地 `.../tools/emulator/url.ini` 的镜像下载 host 是 `https://devecostudio-drcn.deveco.dbankcloud.com`，不能把它误称许可正文 URL。输入 `y` 表示接受展示的 SDK 协议；`-license accept` 则自动接受所有展示协议，不是单纯给文件下载权限。本轮未执行两者。

这些是商业 HarmonyOS 模拟器的可用性证据，不是 OpenHarmony OS 运行证据。已安装 SDK 中 `openharmony` 路径/框架源码仅证明编译来源，不能等同于已安装商用系统或可启动的 OpenHarmony 镜像。本轮没有在线目标、系统镜像或可安装运行环境，deviceRun=false。未来取得许可/镜像后，应先用全新 owned instance、独立数据目录、明确 HDC target 向 Root 报审；不得使用既有四实例或伪造商用签名。

## 本次实质补齐

此前 `LocalPlan` 只有脚本清单，native prepare/load 只校验 JS；已下载模块没有受管图片/字体解析合同。内置 `ResourceSample`/字体 map 不能证明下载模块的文件资源可用。本次追加完整文件库存、原生资源解析/字体注册和真实 A/B RN 调用方。

### 完整安装库存与加载前校验

`HarmonyAdapters.selectionToLocalPlan` 复制已由共享签名 installer 验证的全部 `manifest.files`，不是只复制 `orderedPaths`。`validateLocalPlan` 验证精确字段、namespace/目录/artifact 对应关系、最多 2048 文件/总 512MiB、路径边界/重复/文件父子冲突、脚本必须与完整库存中 size/SHA 完全一致；持久计划序列化限制 60,000 字符，避免超出既有 HUKS store 的 64KiB 上限。路径/库存是 ASCII，runtime/base 来自编译 host。

Native `prepare` 在现有 `foundation-modules` OS 锁内核对准确 launching pointer 和**全部文件**摘要后持久化待执行计划。`loadFresh` 仍仅在全新 RN instance 顺序执行编译固定的 base/A/B；执行首个脚本之前再次校验全部脚本和资源。缺资源、坏摘要、错脚本顺序均不执行候选。旧持久计划缺少新 files 字段会被拒绝/清理，不会猜测补齐旧库存。

签名验证的信任生产者仍是现有共享 verified installer；native 捕获其计划、核对当前编译 runtime/base/order 并独立复查文件摘要。**native 本次没有独立重做 P256 manifest 验签，也不是恶意同 UID/第一方 JS 的沙箱**。所有写入者应遵守现有 OS 锁与不可变制品约定；不把合作式锁说成对任意同 UID 文件修改者的内核访问控制。

### 新增原生桥接

`FoundationBundleRuntime` 的 ArkTS 实现与 C++ methodMap 新增：

```ts
getResourceCapabilities(): Promise<{
 schemaVersion:1, completeInventory:true, images:true, fonts:true,
 verifiedInstallerRequired:true, internalOnly:true,
 maxConcurrent:8, maxFontsPerRealm:32, maxFontsPerProcess:128
}>
resolveResource({protocolVersion:1,namespace,artifactId,launchGeneration,path,kind:'image'|'font'})
 // → {schemaVersion:1,namespace,artifactId,launchGeneration,path,kind,
 //    uri,size,sha256,fontFamily:string|null}
```

请求不接受 URL、headers、任意绝对路径、用户 font family 或额外字段。只查找当前已加载计划捕获的非脚本文件；namespace/artifact/launchGeneration/TTL/具体 RNInstance 必须匹配。OS 锁内要求 pointer 精确为 launching generation，或其健康提交后的 generation+1/current；解码前后重读 pointer，退出/撤回/换 realm/销毁不返回旧 receipt。

- 图片仅 png/jpg/jpeg/webp/gif，最多 32MiB；实际原生 `image.createImageSource(...).getImageInfo()` 检查宽高≤16384、总像素≤32M，finally 释放 source。URI 使用受控 `FoundationFiles.fileUrl`。
- 字体仅 ttf/otf、最多 16MiB，核对文件 size/SHA 及 TrueType/OpenType magic。调用已安装 RNOH 的真实 `RNInstance.registerFont(family,absolutePath)`，由其同时注册 ArkUI 和实例 C++ FontRegistry。family 派生完整 artifact/file SHA，不覆盖宿主内置 family；每 realm 最多32、整个进程最多128个不同 family，避免反复 reload 无界注册。RNOH 未提供本任务已核实的通用 unregister；字体随 realm/进程资源策略处理，不能声称主动卸载所有系统字体缓存。
- 原生最多8个物理在途资源解析，直到真实 decode/release/锁释放才释放槽。销毁取消结果交付，不承诺强制打断已经进入 OS 的解码。
- provider 仍位于内部 debug module runtime 的 guard 下，默认配置关闭；正式 Harmony release consumer 仍是单列缺口。不是用 unsupported 占位：编译的内部候选具有完整方法实现；没有因此宣称公开发行能力完成。

### JS 与实际模块调用方

新 `createHarmonyModuleResources` 捕获 native 方法和计划副本，严格核对 receipt、signed path/size/SHA、scope 和 font family。owner 退出/10s默认超时（可配置1..30000ms）只有一次结果；物理槽最多8，未 settle 时逻辑超时不释放。capabilities 迟到后不再派发 native resolve。新 realm 的 controller 在签名/会话校验后把 service 交给实际模块。

A/B 使用 `LocalModuleResourceSample` 读取下载目录中的签名 PNG 与 TTF。仅字体注册返回且真实 RN `Image.onLoad` 后才发 ready；加载失败不 ACK，旧资源 identity/旧 Image 事件或 unmount 后迟到结果不触发新 ready。字体注册返回不等于字体像素已经验证。没有资源库存的历史三脚本示例保留原嵌入式行为，不把它当本次资源验收。

共享资源组件必须先入 base。首次 candidate 的真实 Metro 校验发现它同时入 A/B、重复 ID，构建失败已保留；已通过 base side-effect import 统一序列化，r2 构建图无重复定义。未绕过 verifier。

## 构建和证据

独立输出 `apps/harmony/.debug-fixture-h16-resource-candidate-r2`，原 `...-candidate` 首轮失败目录和 v1–v9 历史保留。候选未启动任何服务，未安装到设备。

| 字段 | r2 |
| --- | --- |
| runtime | `harmony:sha256:49cd480fbe4d7ecaae13a03562064baa79d68aa5d7dd27308931a93239bda856` |
| base fingerprint | `4d56b53d28a5fe83710182423e167a45f568e978c29a996ad2b93a0b771b3057` |
| artifact | `sha256:5baaaac1227213773f8c8778223c1bc700f8e1a76c94cc5b9b430bbf9f4709ba` |
| unsigned HAP | 79,223,422 字节 |
| HAP SHA256 | `eab0339b4302f17c03f66ee5ed19ef5f2333d16aa99d55d9135ecfbc29590fe0` |
| 实际构建 | API24 ArkTS/C++、arm64-v8a/x86_64，BUILD SUCCESSFUL 24.427s |
| 签名库存 | 三个 JS、PNG、TTF、OFL，共六文件；签名是 artifact envelope，HAP 本身 unsigned |

独立验签/库存/compatibility、五类篡改拒绝、Metro固定点、native build 后身份不变、HAP exact config/base/A/B 字节、两 ABI 方法桥接与 ABC marker、资源真实源文件/SHA、compiled backup/profile 绑定全部通过。`verify-module-resource-candidate.py` 验证的是实际候选制品/字节/输入，不是运行效果。默认 host-config enabled:false、InternalBuild false 和 rawfile 已恢复，候选内编译的内部信任配置另冻结。

证据统一位于 `apps/harmony/research/h16-module-resources/`：

- `candidate-r2-generation.log`、候选内 `internal-hap.log/report.json/runtime-baseline.json`。
- `candidate-independent-validation.log`、`candidate-tamper-validation.log`、`candidate-resource-validation.json`、`candidate-backup-validation.log`、`all-capability-input-validation.json`。
- `resource-contract-tests.log`：新增 **14/14**，执行实际去类型 ArkTS runtime/policy、真实临时文件/SHA 和实际 JS adapter；RNOH instance、原生解码、font、OS锁 ports 为明确替身，不是原生设备结果。包含全资源预检、错owner/realm/代次/路径、过期/销毁、坏字体/图像边界、decode期间撤回、物理容量、timeout/迟到、不dispatch，以及加载前缺资源零执行。
- `react-caller-tests.log`：实际 RN React 调用方 **4/4**，native producer/Image event为注入；不冒充设备 onLoad。
- `shared-adapter-tsc.log`：strict TS 通过。`plan-regression.log/controller-regression.log/baseline-regression.log`：既有合同回归通过。
- `existing-resource-regression.log`：默认19pass/2skip；显式启用的 `existing-resource-regression-opt-in.log` 为 **21/21**。不将默认 skip 写成 pass。
- `first-native-build.log`：首次 ArkTS 返回对象类型编译失败；修复后 `second-native-build.log` 成功，最终仍以 r2 HAP 为准。
- 首轮 `candidate-generation.log` 与首轮 candidate 的 Metro duplicate-ID 失败日志保留。
- 环境和许可完整材料、最终 `final-hdc-targets.log`（Empty）、`source-allowlist.json`、`validation.json`。

复核命令（Node24）：

```sh
node apps/harmony/tooling/verify-debug-fixture.cjs apps/harmony/.debug-fixture-h16-resource-candidate-r2
node apps/harmony/tooling/debug-fixture.test.cjs apps/harmony/.debug-fixture-h16-resource-candidate-r2
python3 apps/harmony/tooling/verify-module-resource-candidate.py apps/harmony/.debug-fixture-h16-resource-candidate-r2
python3 apps/harmony/tooling/verify-backup-policy.py apps/harmony/.debug-fixture-h16-resource-candidate-r2/internal-unsigned.hap
node --test apps/harmony/harmony/entry/src/test/harmony-module-resources.test.cjs apps/harmony/harmony/entry/src/test/harmony-module-resource-adapter.test.mjs
node apps/mobile/node_modules/jest/bin/jest.js --config apps/harmony/tooling/module-resources.jest.cjs --runInBand
```

## 剩余门禁

- [x] 完整模块库存、native 本地图片/字体解析、CPP bridge 与实际 JS/RN 模块调用方。
- [x] 真实 Metro/ArkTS/C++双ABI HAP，签名资源清单、独立验签/篡改/byte/input 校验。
- [x] 取消/旧实例/坏资源/失败/容量异常合同与现有资源构建回归。
- [ ] 实际鸿蒙系统许可/镜像/独立实例及安装身份；本轮无在线设备，Root暂不代用户确认许可。
- [ ] OS上真实下载→本地完整三包执行→图片onLoad/字体渲染→ready/退出/重启/离线恢复。主机模拟和HAP中的marker不能替代此项。
- [ ] 商用签名/真实渠道、正式H release consumer/OTA、Session/config/upgrade等其余H06/H07能力，以及H01–H08/C01–C36完整门禁。
