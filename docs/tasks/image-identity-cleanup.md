# B12 C10 图片旧身份清理

状态：共享合同与 Android/iOS v2 provider 源码已实现并编译；真实端上清理验收仍待。缺此 capability 的旧二进制与 Harmony 必须返回 unsupported。不得计入 B11 二进制或完整 C10 验收。

## 源码审计

现 FoundationImage A/I 私有目录仅含 app/environment/account 哈希，不含 installation/session generation。clear(account) 要求目标等于进程内当前账户，冷启动 getAccount 为 unconfigured。setAccount 清此前账户整目录，不适合清理 session cleanupPrevious；主动切到旧账户也不能作为补救。当前内存缓存 entry 仅有 privacy/generation，grant/task 保有 spec；必须补足精确归属，不能仅凭 generation 清不同账户。

## 冻结共享合同

直接导入 `packages/foundation-image/src/identity-cleanup.ts`：

- capability `durableIdentityCleanup: 2`。
- `prepareIdentity({protocolVersion:2,identity})` → `{protocolVersion:2,identity,status:'prepared'}`。
- `cleanupIdentity({protocolVersion:2,identity})` → `{protocolVersion:2,identity,status:'completed'}`。
- identity exact fields：installation、appId、environment（development/staging/production）、accountId、generation（safe integer >= 1）。不携带 token/header/URL。
- prepare 只能在身份发布前执行；cleanup 永远 lookup 原 identity，不调用 prepare，不读取当前账户代替旧目标。
- 已退休身份不允许重新 prepare。重复 cleanup 幂等。协议错误/取消不能 ACK。
- session 适配 `packages/foundation-session/src/image-cleanup.ts` 使用 cleanupPrevious.fence 的 installation/environment/generation 及原 accountId；appId 是可信宿主常量。匿名旧身份仅跳过账户图片域，不声称其它域已清理。

`identity-ledger.ts` 是平台无关可执行事务规范，并不是 NativeModules 实现。持久记录 bounded 256，prepared → pending（先持久）→ 精确 retireOwned/removeNamespace → completed（持久后才能 receipt）。不能淘汰历史记录；容量满 failclosed，长期压缩另需可靠单调代次协议。publish callback 与退休必须在同一真实 OS 锁内，不能先 check 后锁外写。丢失账本应由安装 anchor 拒绝，read null 仅允许已证明首次初始化。LedgerIO 的回调不是清理成功的替代证据。

## A/I 实施门禁（下文记录已落源码与剩余边界）

1. 新私有目录 v2：SHA256(canonical installation/app/env/account/generation)；不得映射旧 v1 目录到任意新代次。旧目录需显式迁移策略，不能假称已精确清理。
2. 持久非备份安装 anchor + identity ledger，真实 OS lock、atomic fsync 写；anchor 有而 ledger 缺失、坏 JSON、未知字段/重复 identity、超配额均 failclosed。
3. 新 identity-aware account 选择入口只选择已 prepared 身份。所有 load/query/grant/disk publication 受该身份与 retired 状态控制；旧接口只保留历史语义，不能对新能力默默 fallback。
4. pending 写后先停止匹配 identity 的 task/网络请求/queued decode，释放匹配 grant/bitmap/header。迟到 producer 在同 OS 锁 publication gate 被拒；不影响其它账户或新 generation。
5. 磁盘精确删除只派生目标 namespace，防 symlink/path traversal；故障留下 pending 供冷进程 resume，不能返回 completed。
6. native 对接/编译/真实双端账户 A/B 和重启清理仍待 Root 后续新 B12 baseline 验收。Harmony 缺此 capability 必须 unsupported。

## 已执行验证

Node24 `--test packages/foundation-image/src/identity-ledger.test.ts`：6/6。真实临时磁盘与 NodeModuleStorage Python fcntl OS 锁；覆盖删除失败留下 pending、冷对象重建、独立 OS 子进程恢复、旧 generation/new generation/账户 B 隔离、publication 与清理竞争、completed 写失败恢复、丢失账本不重置、capability/错 identity receipt/取消 ACK 拒绝。

测试中的 retireOwned 是边界注入，不是原生任务取消证据；真实 FS 删除与 OS 锁证据不等同 A/I cache provider 接线。

严格 TS 对 identity-cleanup/identity-ledger/test 与 session/image-cleanup 通过。首个共享阶段未改原生；后续原生增量如下。未修改 RootHost/Boot/Config/Release 或 B11 制品。

## B12 原生 provider 增量（源码已实现，设备待验）

Android FoundationImageModule.kt 与 iOS FoundationImage.mm 现已实现上述 prepare/cleanup 和新增 `selectIdentity({protocolVersion:2,identity}) → prepared receipt`，完成编译后公开 `durableIdentityCleanup:2`。无需新 package/PBX 注册。

- Android noBackupFilesDir / iOS ApplicationSupport（设置 excluded-from-backup）保存独立 v2 index/cache namespace；安装 anchor 放在该目录外的同级文件，删除整个 index/cache 目录也不能静默初始化。anchor 存在却 index 缺失、任一 schema 损坏均阻断；首次 anchor→index 中断不静默初始化。
- root 锁使用 FileChannel / flock，等待上限 5 秒；顺序 store monitor→OS lock。索引原子 rename、文件与目录 fsync。记录上限 256，不淘汰已退休身份。
- v2 目录包含完整安装/账户/代次哈希。每身份磁盘上限 64MiB（capability `identityDiskBytesPerScope`），identityCapacity 256；旧 `diskBytes` 是 v1 历史限额，不能解释成全 v2 总限额。
- 精确任务取消、queued decode 取消（Android）、grant/decoded cache 释放；iOS 清 task 的数据/headers/source/value。完成的 grant 不保留 headers/source URL。运行库中的字符串/网络内部副本无法承诺物理归零，取消后在受限请求生命周期结束释放。
- 最终 memory/disk/grant 发布在同 OS 锁内再次确认 prepared。iOS memory-hit grant 也经过门禁。legacy request 不能在已选择 v2 身份时继续发放 token；v2 请求必须携带完全相等的 identity。
- 跨进程持久状态和最终发布相互排斥；当前进程清理实时取消任务。未实现跨进程 IPC 主动停止另一仍活跃进程中的网络 socket/已显示 bitmap，若产品启用多进程图片生产，需额外所有者路由/失效广播，不能将单进程 provider 等同跨进程任务取消。
- v1 遗留私有目录仍不具备可靠旧代次映射，不由 v2 cleanup 盲删；旧身份 missing mapping 返回 migration-required。进入正式 v2 前须处理 legacy migration 门禁。

### Host 接线

1. NativeModules.FoundationImage 通过 `createImageIdentityCleanup(binding)`（或 native.ts `createNativeImageIdentityService()`）取得 prepare/cleanup。
2. session 必需 preCommitIdentity 阶段使用可信 appId + installation/environment/accountId/native generation 调用 prepareIdentity。它不是授权证明。
3. native session commit 成功后，每模块 ScopedImageLoader 调用 `selectIdentity(identity)`；加载器自动附完整 identity，且不允许静默转旧 setAccount。
4. 五域清理图片 hook 使用 `createNativeIdentityImageCleanup(binding, trustedAppId)`，只取 cleanupPrevious。无 v2 native capability（包括目前 Harmony）立即 unsupported。
5. 已完成旧 identity 重复 cleanup 返回 completed；不能重新 prepare/select retired identity。

### 验证命令与实际范围

- Kotlin `:app:compileReleaseKotlin -PreactNativeArchitectures=arm64-v8a -PfoundationInternalHost=true`，Java17：通过。
- `xcrun clang++ -c` iOS15.1 arm64 Simulator SDK 编译 FoundationImage.mm 到 `/tmp/b12-FoundationImage.o`：通过；非完整链接/设备运行。
- Node24 image controlled + identity ledger：13/13；strict TS 通过。受控选择测试检查完整 identity 随 request 传入与 legacy fallback 拒绝。
- 编译日志 `/tmp/b12-image-kotlin.log`、`/tmp/b12-image-ios.log`。B11 验收不包含这些变更。

最终复跑：app `tsc --noEmit` 通过（`/tmp/b12-image-app-ts.log` 空）；Kotlin 与 iOS object 编译再次通过。

## Peer review 修复：选择、防回放与可见清理 ACK

之前仅 prepared 记录不足以防迟到 select，且未经认证的 index 能被旧副本回放；这不是旧证据可覆盖的边界。当前实现修复如下：

- **持久选择水位**：原生同一 OS 锁中保存完整 selected identity。低 generation、同 generation 不同 identity 拒绝；同合法 identity 允许多个 loader 重复 select。每次 publication 还要求 identity 等于持久 selected，另一 realm 切到更高代后旧 producer 即使仍有 prepared 记录也不能发布。shared ledger specification 同步增加 selection/selectIdentity。
- **可见清理**：cleanup 先持久退休与删除，再向主线程派发真实 view.refresh；主线程清除旧 bitmap 完成后才返回 completed receipt。派发后释放 store/OS 锁，不持锁等待主线程。进程在 receipt 前终止时，重复 cleanup 仍会重做内存/视图退休。
- **完整读取临界区**：iOS query 的 memory/disk lookup、磁盘 NSData 读取、no-store 删除，以及 A/I token-view 的实际 setImage 操作，全部覆盖在相同 store→OS 锁内，不能在 prepared 检查后锁外发布。
- **认证与独立水位**：index 为 HMAC envelope。Android floor 为专属 AndroidKeyStore 单调 revision key alias，先创建新 revision HMAC key、再写文件，提交后删除旧 alias；最新 alias 即不可由普通文件回放降低的 floor。iOS 使用专属 Keychain（ThisDeviceOnly，安装域 service）保存 key+version，先原子推进 Keychain，再 fsync/rename ledger。普通 FoundationSecurity namespace 接口不映射这些专属 service/alias。
- **Host 绑定**：appId 必须是当前 Android packageName / iOS bundleIdentifier；installation 必须匹配现 NativeSession 安装材料（Android foundation-session-v2/installation.id，iOS installation.secret 的 SHA256）。这些材料仅内部读取，不返回 JS。不会接受任意 installation/appId 作为可清理域。
- 单字节 anchor 仍作为首次安装/目录丢失标记，但不再担当认证或反回退。缺 anchor/index/floor、MAC 错误、revision 与 floor 不匹配均 failclosed；不兼容之前开发中非认证 v2 ledger 的自动升级。

### 精确身份取得与故障恢复

先 `createNativeBoot(binding).attach()`，取 bootId，再按既有 Session v2 `attach({protocolVersion:2,bootId,environment})` 获得公共 fence；身份 installation 取 **session fence.installation，不是 AppInfo.installationId**。appId 取 AppInfo 编译应用 ID。新身份 generation 取 begin 后 native fence，accountId 取认证结果。完成 preCommit prepare 后才能 session commit/select。

MAC/floor 不一致没有隐式恢复：Host 应进入 Recovery/图片不可用，错误不能被当成已完成清理。当前未实现受信修复事务，不能删除 floor/marker 或用旧 ledger 降低水位来“修复”；即使文件写失败留下更高 floor，也必须保持阻断。普通重试只适用于已一致提交或 pending 清理可重入的状态。

### 新增真实根因回归

`node packages/foundation-image/identity-native-probe.mjs` 编译并执行当前 iOS **同一 ledger helper 与选择函数**，只注入临时根目录和独立临时 macOS Keychain 路由（macOS 查询使用显式 kSecMatchSearchList；不修改默认/全局搜索列表）。真实 Keychain/HMAC/文件操作通过：更高代选择后晚到低代拒绝、同代错身份拒绝、同身份幂等、旧代 publication 拒绝、编译 appId 绑定、旧合法 sealed-file 回放拒绝、篡改拒绝、缺文件拒绝、floor 成功/file 失败后旧文件拒绝。finally 删除临时 Keychain 与整个临时工程；不输出密钥。此证据是 macOS helper 运行，不是 iOS UIKit/设备或 AndroidKeyStore 运行证据。

Node shared/controlled 回归增加持久选择冷重开用例，共 14 项。设备上 main-view 清屏 ACK、AndroidKeyStore floor、真实 A/I 跨冷启组合仍由 Root 新 B12 构建验收；不以源码字符串断言替代这些运行证据。

最后一次 app 全量 TS 发现其它并行文件 `src/foundation/host-configuration.ts:13` 的未使用 canonical 导入；本任务未修改该文件。图片/session adapter 专属 strict TS 通过。A/I memory-hit lookup 也已纳入 OS 锁（不只 grant），再次编译验证。

## B12 图片 identity 专用冷启验收入口（代码已就绪，运行证据由 Root 补齐）

`ImageIdentityDiagnostics.tsx` 必须仅从 internal-host 的 `image-identity` 模式挂载。它不使用 AppInfo.installationId 代替 NativeSession installation，不伪造 generation，不清空 Session/Keystore/Keychain 来通过测试。

- 首次必须是 NativeSession anonymous。合法 begin(switch) 取得新 generation → prepare A → synthetic/operator ACK 与 synthetic commit A → select A →真实私有图片 load 和原生 token view mount →持久 `staging/image-identity-checkpoint.json` 和 report 的 `armed` 阶段。
- Root 必须保留 fresh armed report，然后外部终止进程，再启动同诊断入口。组件保持 armed，不会自己计时进入第二阶段。
- 冷启必须仍是该 fixture A；checkpoint 仅用于连续性校验，不是授权材料。NativeSession 的 installation/account/environment/generation 必须一致，native bootId 和 realmId 必须变化，revision 必须增加。其它账户、blocked/cleanupPending 或丢失 checkpoint 一律失败，不能拿当前身份替代旧身份继续。
- 冷启先从旧 A 的 disk cache 读取并挂载，再合法 begin 获得 cleanupPrevious，校验准确旧 identity；清理完成后旧 token 无效。B、新 A 的初始 cache 必须 none，各自实际 load 并挂载；重复清理旧 A/B 不损伤新 A；旧 select 和重新 prepare retired 身份均拒绝；最后合法 logout → 精确清理新 A → synthetic/operator ACK → anonymous，最终 token 无效。
- 原生 view 的 onLayout 仅用于确认已挂载和开始显示，不作为像素内容或清屏的独立证明；Root 还需原生截图/视图证据。`inspectToken` 与 cleanup main-thread ACK 是当前已接入的真实 provider 观察点。
- report 仅含 public Session 状态、检查布尔值、代次和时间，不输出 image token/header/URL/Session credential。明确标记 `syntheticAuthentication:true`、`operatorAcknowledgementsOnly:true`、`productionFiveDomainCleanup:false`；其它四域不是实际清理证据。

所需 9428 服务：`node packages/foundation-image/diagnostic-server.mjs`，使用现有 `GET /private.png?account=a|b&variant=identity-v2`，请求头为该现有 synthetic fixture 的 `Authorization: Bearer fixture-image-a|b`；无需新路由。服务启动与设备操作仅由 Root 执行。

Root 导出双阶段 report 后，离线验收（CLI 不调用 adb/simctl、不切前台、不终止进程、不改设备文件）：

```sh
node packages/tooling/accept-image-identity.mjs \
  --armed artifacts/p1-batch12-android-image-identity-armed/report.json \
  --cold artifacts/p1-batch12-android-image-identity-cold/report.json \
  --output artifacts/p1-batch12-android-image-identity-acceptance.json
```

对 iOS 使用对应路径再次执行。CLI 对 report 配对、完整 17 项检查、同安装新 boot/realm、Session 原生递增代次和最终匿名状态 failclosed。host tests 只检验验收器拒绝缺项/错误连续性/错误代次/扩大认证或五域声明，不作为原生运行通过证据。

本入口补齐后的本机验证：app 全量 `tsc --noEmit`、组件 ESLint、helper/test 独立 strict TS 均通过；`identity-diagnostic.test.ts` 3/3 通过，CLI `node --check` 通过。日志 `/tmp/b12-image-identity-{app-ts,eslint,helper-ts,test}.log`。未执行设备、未启动/停止 9428 服务，因此此处仍不勾选 A/I 冷启运行验收。

内部模式已接入 App → ApplicationNavigator → ModuleLab，以及 Android MainActivity / iOS AppDelegade 的 launch allowlist。仅 Native 内部宿主 flag 为 true 时允许 `image-identity` 模式，组件运行前还读取 FoundationDebug.internalHost；普通宿主启动参数不能选择该事务诊断。Android 入口参数 `foundation.diagnostic=image-identity`；iOS `-FoundationDiagnostic image-identity`。本次只注册源码，不构建或操作设备。
