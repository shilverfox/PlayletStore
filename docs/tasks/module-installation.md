# C19 / C24 安装激活核心与 C20 调试协议首批

第四批已完成 Android/iOS 模拟器 demo 的签名安装、本地执行与断服务重启验收（见文末证据）。第五批新增坏安装修复、重签名元数据更新、事务恢复与启动失败门禁；这些新增能力目前有 Node 实盘测试，原生新增绑定由主 agent 集成验收，鸿蒙仍未验收。

## 模块接口

`packages/foundation-module-runtime/src/index.ts` 导出 ModuleInstaller、ModuleStorage、Downloader、SignatureVerifier、ManifestValidator 和相关类型。

- manifest 沿用 module-contracts ArtifactManifest；下载前必须通过 `validate(manifest,host)`，且可信 keyring 下 P256 签名成功。Node 实现复用现有契约检查完整 schema/不可变身份、platform/runtime/SDK/能力/依赖/OS API。
- 签名输入为递归排序对象 key 的 canonicalJson(manifest) UTF-8 字节；签名协议 `{algorithm:'ecdsa-p256-sha256',keyId,value}`，value 为 DER 签名 Base64。宿主 keyring 决定可信公钥，不能相信制品内公钥。
- Downloader.download({url,destinationHandle,expectedSize,signal}) 向受控 staging 文件句柄流式写入。仅元信息经过 JS；bundle 不经过 JS Base64。
- Storage 提供 createStage/fileHandle/inspectFile/writeManifest/commitStage/removeStage/readManifest/installedHandle/readPointer/writePointerAtomic。inspectFile 返回真实 size、sha256。writeManifest 保存 SignedArtifact 以供离线再次验证。
- install(signedArtifact,baseUrl,{signal,debugSessionId?}) 下载清单全部文件，逐个校验、保存签名描述、提交目录，再更新 candidate 指针。失败清理 staging；提交后指针失败的健康旧版本仍可用，孤立目录等待后续 GC。
- beginLaunch(namespace) 重新验证本地签名和每个文件，再返回 `{artifactId,entryHandle,manifest}`；执行代码前持久化 launching 候选。若上次候选未确认，重启先撤销候选，回到 current/previous，首次安装无健康版本则返回 null 让宿主进入内置恢复页。
- markHealthy(namespace,artifactId,launchGeneration) 只接受当前 launching 候选，提升 current 并保留 previous。rollback 优先撤销候选，没有候选则切换到 previous。宿主必须依据真实业务首屏健康确认，不可自动在下载成功后报告健康。
- `moduleNamespace(moduleId,debugSessionId?)` 将正式与调试指针/制品放到 release/module 与 debug/session/module；退出调试需要宿主恢复正式映射并重载 RN，不代表已执行代码能自动卸载。

## Node 验证 adapter

`src/node.ts` 的 NodeModuleStorage 在受控根目录拒绝符号链接和路径穿越；下载流写文件，限制声明大小；inspectFile 流式 SHA-256。目录 rename 提交；指针临时文件 sync + rename + 目录 sync。NodeSignatureVerifier 实际使用 Node crypto 校验 P256，不接受未知 keyId 或其他曲线。

Native agent 已对齐：FoundationNetwork.download 使用 staging 相对句柄，FoundationFiles.inspectFile 流式计算摘要，FoundationSecurity.verify 接受 payload/DER 签名/SPKI 公钥。已提供 src/native-storage.ts 的 NativeModuleStorage 和 src/portable-validator.ts 的 createPortableManifestValidator(sha256Text)。前者使用 mkdir/removeTree/moveDirectory/readText/writeTextAtomic/inspectFile 原生绑定，后者完全不依赖 node，通过可信 native SHA-256 验证不可变身份并校验 schema/host/SDK/能力/依赖。主 agent 负责实现并接入真实原生绑定；当前 module-contracts 源含 node:crypto/fs，不能直接导入 RN。

## 调试协议

`packages/foundation-debug/src/index.ts`：createDebugLink、parseDebugLink、validateDebugSession。

二维码文本形如 `foundation-debug://session?url=...`。只有启用调试的宿主可解析；拒绝重复/未知 query、嵌入凭证、未知 scheme/host。Session 强制 schemaVersion/sessionId/mode/appId/moduleId/platform/runtimeId/sdkVersionRange/expiresAt/entryRoute，按 bundle/dev-server 模式唯一选择 artifactManifestUrl 或 devServerUrl。校验过期、宿主匹配及 SDK 范围后才允许后续加载。尚无相机 UI、二维码图像生成、远程会话服务及开发服务器连接/刷新实现。

## 证据

12 项测试通过，包含真实 HTTP 和磁盘：完整文件集安装、健康/回滚、未确认启动恢复、损坏下载保留健康、P256 签名拒绝、兼容拒绝、取消、调试隔离、本地篡改拒绝、原子指针写失败及进行中的 HTTP 流取消。严格 TypeScript 检查通过。

```sh
node --test packages/foundation-module-runtime/runtime.test.ts packages/foundation-debug/debug.test.ts
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck --typeRoots apps/mobile/node_modules/@types --types node packages/foundation-module-runtime/src/*.ts packages/foundation-debug/src/index.ts
node packages/foundation-module-runtime/verify-real-artifact.ts artifacts/modules/android/demo_a artifacts/modules/android/demo_b artifacts/modules/ios/demo_a artifacts/modules/ios/demo_b
```

额外实测当前 Android/iOS A/B 四组 Re.Pack 制品：真实 HTTP 下载、全部清单摘要验证、临时 P256 密钥签名、健康提交、关闭服务器后离线重新验证。结果：[real-artifact-evidence.json](../../packages/foundation-module-runtime/real-artifact-evidence.json)。不执行下载的 RN 代码，临时测试密钥不属于发行密钥体系。

## 剩余交付门槛

- NativeModuleStorage 与 portable validator 已有共享实现及真实磁盘注入测试；真实原生绑定/签名适配、Re.Pack 完整资源本地解析及 RN 重载仍需集成；鸿蒙实现/运行验收。
- 当前指针按模块管理；完整多模块发布组合的原子选择、兼容矩阵和发布 generation 反乱序尚未接入。
- 第五批已实现跨进程锁、模块自有残留 staging/journal 恢复与坏安装隔离；原生新增绑定待验收。配额与孤立制品/quarantine GC 尚未实现。
- Node 指针文件有 fsync，但制品全目录断电持久性未通过断电测试；移动文件系统要求仍需专项。
- 第五批已实现 candidate 未确认恢复、current 连续未确认启动计数与 blocked 门禁；原生引擎无法启动时的内置恢复入口、真实崩溃原因关联仍需 C25。
- 用户退出/超时需传 AbortSignal，安装取消已覆盖；统一网络授权/进度、短期制品授权、重试与密钥轮换未接入。

补充验证：portable validator 对真实 manifest 校验及篡改拒绝通过；NativeModuleStorage facade 接真实 Node 文件绑定进行 HTTP 安装/健康/离线流程通过，仅验证绑定契约，不代表原生桥接已运行。install 在目录提交后还重新校验现有不可变目录，防止重复安装复用损坏目录却更新指针。

## C19 本地 Re.Pack 执行适配

新增 `src/repack-local.ts` 的 RepackLocalRuntime，完全注入现有 ScriptManager/Federation/File API，无额外依赖。输入必须来自安装器已验证的 beginLaunch；自身不是独立签名验证入口。

```ts
import { ScriptManager } from '@callstack/repack/client';
import { registerPlugins, registerRemotes, loadRemote } from '@module-federation/enhanced/runtime';
// 在宿主单例中构造，首次加载该远程模块之前完成 bind。
const local = new RepackLocalRuntime({
  scriptManager: ScriptManager.shared,
  federation: { registerPlugins, registerRemotes },
  files: { readText: Files.readText, fileUrl: Files.fileUrl },
  hasExecutedRemote: id => Boolean(globalThis[id]),
});
await local.bind(launch.manifest, await storage.installedHandle(namespace, launch.artifactId));
const module = await loadRemote('demo_a/App');
```

源码核验（app 当前安装依赖）：

- Re.Pack `ScriptManager.addResolver` 按 priority 降序遍历。适配器使用唯一 key 和 priority 10000，优先将指定模块 container/chunk reference 映射到完整清单内的文件。
- Android `FileSystemScriptLoader.kt` 与 iOS `ScriptManager.mm:executeFromFilesystem` 只有 `absolute:true` 才读取 App 数据目录绝对 file URL；否则查找宿主内置 asset。适配器返回 `{url:fileUrl(handle),absolute:true,cache:false}`。
- Federation `SnapshotHandler` 的 fetch hook 要求 `instanceof Response`；否则仍调用全局 fetch。本适配器读取已验证磁盘 mf-manifest，仅在内存改写 publicPath，用真实 Response 返回，未修改磁盘签名内容。
- `ResolverPlugin` 会基于 entry/version URL 重定向脚本。本适配器同时识别不可变本地 manifest URL 基址与原 publicPath，精确匹配清单文件；缺失文件/越界/外部脚本直接拒绝，不回退 HTTP。
- MF 注册使用内部 `https://foundation-local.invalid/<module>/<artifact>/mf-manifest.json` 路由标識，由 fetch hook 截获，不需要网络。未知本地 manifest 地址拒绝。

同一 RN runtime 再次绑定不同版本，或模块已经通过其他途径执行，明确要求重载 RN。删除文件/移除 resolver 不等价于卸载已执行 JS，本适配器不承诺进程内卸载。当前远程产物配置 `getAssetTransformRules({inline:true})`；非内联图片/字体的 URI 重映射仍需单独验证。

3 项附加测试通过：真实 Response/绝对文件 locator、清单边界与 HTTP 禁止回退、已执行与版本切换拒绝；strict tsc 通过。此阶段测试绑定/解析协议，不声明 Android/iOS 已执行成功，主 agent 负责 ModuleInstallationDiagnostics 真正加载并渲染。

健康门禁：现有 `runtime/module-fallback.js` 可返回 UnavailableModule；仅 loadRemote promise resolve 或宿主 wrapper mount 不应 markHealthy。必须由实际远程组件健康标记/首屏确认，兜底组件不得作为成功。

Re.Pack 接入 review 修订：注册给 MF 的 fetch callback 现在严格返回 Promise<Response>，非本地 manifest 使用注入 fetchRemote(url,options) 或全局 fetch，保留 RequestInit；无需宿主额外 wrapper。未知本地 URL 仍拒绝而不会走网络。resolve 在 caller/scriptId 缺失或不识别时，可以通过唯一 manifest 基址识别模块；多义匹配拒绝。专项测试增至 4 项，补充真实 MF 可能缺 caller 的情况，strict tsc 通过。

原生联调新发现：同 artifactId 的目录重复安装会复用既有 signed-artifact.json；若测试/发行签名公钥已轮换，而旧 keyId 不再可信，则目录提交后的 local 验签拒绝。当前行为保护执行边界，但缺少损坏安装隔离、同内容重新签名元数据替换及重新安装修复策略，不能长期只拒绝。主 agent 本轮将诊断 namespace 按公钥指纹隔离以继续验证，发行体系仍须补充受验证的新签名元数据原子更新或隔离旧目录后重新提交，并确定 keyring 轮换/撤销策略。本轮未变更原生/storage 接口。

实际双端联调修复：Re.Pack PrefetchPlugin 的 getAssetUrl(asset) 返回 `prefetch:///` + asset，容器预加载可能使用空 remoteEntry 且 scriptId 为 remote globalName。此前将此 sentinel 误判成外部 URL，已按真实 iOS 日志修复：精确空 sentinel 仅允许 caller 为 undefined 且 scriptId 等于已选择 moduleId，映射到签名 manifest.entry；非空 sentinel 必须是完整 safePath 并精确命中 inventory，不取 basename，不放宽外部 URL。新增真实 sentinel、错误 caller、路径/查询拒绝测试，Re.Pack 专项累计 7 项与 strict tsc 通过。实际模块执行结果由主 agent 重建后验收记录。

## 主agent最终原生验收

双端Release真实下载/签名/全文件校验/本地容器与chunk执行/组件mount健康确认通过。关闭9100模块服务、9200 envelope服务后，终止两端旧进程再启动，模块A仍`local-executed · healthy · cached`；仅远程加载的B进入兜底。公钥来自编译的内部宿主fixture，临时私钥未落盘，诊断namespace按其摘要隔离。本轮测试对象是第一方demo_a与当前模拟器，不扩展为完整OTA/真机认证。

证据：[Android在线](../../artifacts/p1-batch4-android-runtime/android-uiautomator.xml)、[Android离线](../../artifacts/p1-batch4-android-offline/android-uiautomator.xml)、[iOS离线](../../artifacts/p1-batch4-ios-offline.png)、[整批验收JSON](../../artifacts/p1-batch4-validation.json)。这组证据属于第四批；第五批坏安装修复、重签与启动故障逻辑的新 Node 证据如下，组合原子更新和完整密钥治理仍未完成。


## 第五批：坏安装修复、事务恢复与启动门禁

### 原子修复

新增 `src/repair-transactions.ts`。所有 ModuleInstaller 公开操作先获得全存储 OS 锁并恢复中断事务，然后执行原有操作。

1. 新 stage 完整验签、下载、文件哈希校验后，commitRepair 再校验 stage 清单。
2. 已安装目录以**新的已验证 manifest**重新校验所有文件、大小、摘要及额外文件/目录。内容相同即使用 writeTextAtomic 更新 signed-artifact.json，允许同 artifactId 的安全重签，不需要信任旧签名。
3. 内容损坏或额外内容则先持久化 prepared journal，把原目录移入 quarantine，再写 isolated journal，提交 stage 到 installed，写 committed 后删除 journal。其它 artifact 目录与 previous 指针不变。
4. 新元数据原子写失败保留旧元数据；修复中断时恢复 journal：target 缺失且 quarantine 存在则恢复旧目录，target 已存在则保留已提交目录，后续执行必须重新验签/验文件。恢复不直接提升任何 stage。
5. 清理仅删除 `staging/modules-*` 自有残留；普通下载的 staging 子目录不受影响。quarantine 暂保留用于诊断，GC 另需配额策略。

NativeModuleStorage 新增绑定：listChildren(path)→[{name,isDirectory}]、acquireModuleLock(name,timeoutMs)→token、releaseModuleLock(token)。移动/文本接口沿用既有绑定；journals/<id>.json 必须允许定点删除，目录迁移允许 installed→quarantine、staging→installed 及恢复 quarantine→installed。所有操作保留受控根目录限制，拒绝符号链接。

NodeModuleStorage 使用独立 Python3 标准 fcntl.flock 进程持锁，通过 stdin 管道保活/释放；实际两个 Node 进程互斥和杀死持锁 Node 后释放均已测试。支持本轮 macOS/Unix，缺 python3/fcntl 或超时即拒绝，不在 Windows 静默退化成进程内锁。原生绑定要求真实 OS 文件锁及 token 所有权，不可仅 JS mutex。

### 健康协议（接口更新）

Pointer 保留 generation/current/previous/candidate/launching，新增可选 failures（artifactId→次数）、blocked（artifactId数组）、launchStartedAt（毫秒）；旧指针缺省为空，无需伪造历史健康记录。

- 每次 beginLaunch（包括 current）先持久化 launching，再返回 **launchGeneration**。指针写入失败直接拒绝，不捕获后尝试执行另一个版本。
- `markHealthy(namespace,id,launchGeneration)` 强制匹配持久代次，防同一 artifact 的旧回调误确认新启动；成功清零该 artifact 失败次数。
- 未确认 candidate 下次启动立即回退到 current；未确认 current 连续默认 **3** 次（constructor crashThreshold 可设 1–10）加入 blocked，尝试 previous；没有允许且完整的制品则返回 null，由宿主进入内置恢复页。
- `recordLaunchFailure(namespace,id,launchGeneration)` 供明确 JS/原生故障报告；重复或旧代次报告拒绝。
- `resetFailure(namespace,id)` 供显式修复后解除门禁，先验证本地内容且不能有进行中的 launch。
- launching 在执行前已经持久化，不依赖进程退出回调计数。强杀/启动中断同样算未确认启动，这是保守恢复策略，不等同于采集了准确的 crash 类型。JS 引擎本身无法启动时，仍需原生读取/恢复入口，不能宣称纯 TS 已覆盖。

### 新增验证

`repair.test.ts` 的 **11 项新增用例**全部通过：同内容公钥轮换重签、损坏/多余文件修复及 previous 保留、quarantine 后中断、提交后中断、指针写失败不回退执行、三次未确认阻断与恢复、只清自有 stage、跨进程互斥、持锁进程被杀释放、同 id 陈旧健康回调、签名元数据原子写失败。

```sh
node --test packages/foundation-module-runtime/*.test.ts packages/foundation-debug/debug.test.ts
node apps/mobile/node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module nodenext --moduleResolution nodenext --allowImportingTsExtensions --lib ES2022,DOM --skipLibCheck --typeRoots apps/mobile/node_modules/@types --types node packages/foundation-module-runtime/src/*.ts
```

本次组合回归 **30 项全通过**、完整 src 严格 tsc 通过。没有扩大本地 Re.Pack 脚本来源边界。新增故障证据是 Node 真文件系统/真实 OS 锁；原生断进程/原子目录故障和完整断电矩阵仍需主 agent 继续验证。

## 第七批：组合发布的 detached 安装与启动库存检查

新增 `ModuleInstaller.installDetached(signedArtifact, baseUrl, { signal })`，返回 `{ namespace, handle, artifact }`。namespace 固定为 `release/<moduleId>`，handle 为已提交的内容寻址目录；不同组合复用同一模块/制品库存。该路径仍持全局 OS 排他锁、恢复事务、验签和兼容性校验、完整下载 staging、校验所有文件、原子提交/腐败隔离与同内容签名元数据替换，但不读取或写入 legacy module pointer，也不受其 launching 状态阻拦。调用方的组合状态文件是组合选择的唯一依据；此 API 不执行模块或确认组合健康。下载 URL/短期 headers 仍由构造时注入 Downloader 处理，不进入安装元数据。

`ModuleStorage` 新增必需接口 `verifyInventory(handle, signedArtifact): Promise<void>`，Node/Native storage 均复用严格 `matchesInventory`。启动及健康确认的 local 检查现在拒绝额外文件、额外空目录或嵌套目录偏差，同时保留所有声明文件大小/摘要检查；签名元数据通过独立读取和验签确认。自定义 storage 实现必须补此接口。

新增真实文件系统回归：双模块 detached 安装时 legacy launching pointer 完全不读写；密钥轮换原子替换签名元数据；腐败/额外库存隔离修复保持健康选择不变；所有声明哈希正确但存在额外空目录时启动拒绝；下载失败清理 staging 且不产生选择指针。

验证：`node --test packages/foundation-module-runtime/*.test.ts` **36 项通过**；该包完整 src 与 tests 严格 TypeScript 检查通过（沿用以上 tsc 参数，加上 `packages/foundation-module-runtime/*.test.ts`）。没有修改原生绑定或 Re.Pack 来源边界。本批新增证据为 Node 真文件系统和 OS 锁，以及 Native storage facade 的库存测试；组合冷启原生接线与设备验收由主 agent 继续执行，不据此声明 C24 整项完成。

## B11 单模块启动取消（独立于正式 combo journal）

新增 `ModuleInstaller.cancelLaunch(namespace,artifactId,launchGeneration): Promise<void>`。复用 serial → storage.withExclusiveLock，校验 namespace、artifactId 与安全整数 launchGeneration；持锁匹配当前 launching+generation，写入 generation+1、launching=null，去掉 launchStartedAt。candidate/current/previous/failures/blocked 保持原值。已健康/失败/取消或旧票据拒绝；MAX_SAFE 溢出拒绝；写失败不假成功。不做隔离、健康 ACK 或失败历史清理。

runtime.test.ts 12/12 与 strict TS 通过。新增真实 FS/HTTP 制品用例覆盖取消后冷新实例重启不记崩溃、旧健康/失败拒绝、两个 installer 使用同 OS 文件锁竞争仅一成功、写失败原指针保留和代次溢出。这个 API 只解决模块指针成功取消，不提供跨 native Boot/combo journal 的事务保证；正式 ReleaseRuntime 使用另行冻结的原生 durable journal。
