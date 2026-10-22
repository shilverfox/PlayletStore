# B15b：非 demo 模块受信 Host 接线方案

状态：只读方案，等待 Root 评审实施。当前没有修改 Host、源码、fixture、构建工程或产物，没有启动服务/设备。本方案不把 C34 整项标为完成。

## 结论与最小目标

优先完成 `catalog_final` 的**显式内部签名发行闭包**：受信 compiled 允许表 → 同 scope 配置声明与明确选择的完整发行组合 → 原有验签/下载/安装 → 本地动态注册/加载 → mount/ready → shared/native 健康提交及真实设备证据。首片不改 DebugHost，不增加业务路由，不开放 schema3 Session/四域能力，默认生成 App 继续进入 Starter。

这里有三层不同的注册，不能合并：

| 层 | 权威与用途 | 不能推出的权限 |
|---|---|---|
| Host compiled 模块声明 | 人工选定 moduleId、expected identity、暴露入口和允许用途，随 Host 构建冻结 | 不授权任何下载地址、签名密钥、发行组合或账号 |
| 受信发行与配置 | 相同 app/environment/channel/runtime 的签名 config、精确完整组合、制品验签与下载 grant | 上传完成不等于发布；compiled 登记不等于允许执行 |
| 业务 route | 原生壳的 React Navigation 显式 route/参数/入口选择 | manifest.routes 不会自动生成壳路由，descriptor 不应自动进入导航 |

首片只支持模块声明的 `App` 入口，并要求签名 manifest.routes 含 `App`；`./App` 是 Federation expose，`App` 是调试/描述内入口名，二者不等于 React Navigation 的 `Paths`。多页面参数 ABI 后续单独定义。

## 实际源码追踪

1. **已完成的构建闭包。** `module-definitions.mjs` 读取普通模块描述，build/manifest/check 与新 build receipt 已通用。`catalog_final` A/I 各 50 个实际制品文件、回执及上传读回已由 Root 和独立 peer 核验。该结果没有端上执行证据。
2. **构建 remotes 仍是 demo。** `apps/mobile/rspack.config.mjs` 的 Host 分支仍只有 demo_a/demo_b；remote 分支本身通用。`StaticModuleHost.tsx` 的 begin/import/ready 全固定 demo_b；`remotes.d.ts` 只声明两个静态 import。静态路径需要显式 compiled 网络 remote 和匹配 import/type declaration，但这不是新发行路径必需条件。
3. **ReleaseHost 的执行大体通用。** `ReleaseHost.tsx` 从 fixture.expectedIdentities 的键取得完整预期集合，验签组合后逐个安装、取得 installed handle、`local.bind`，最终 `loadRemote(`${id}/App`)`，并按 expected identity 检查导出和 ready。`RepackLocalRuntime.bind` 已对已验证安装选择动态 `registerRemotes(...,{force:true})`，用 `foundation-local.invalid` 与文件 inventory 映射本地字节。**无需给 catalog 增加裸网络 remote 来执行；不应跳过安装直接 import URL。**
4. **实际剩余的 Release demo 常量。** `ReleaseHost.tsx` 的 claimFreshRealm 仍只检查 global demo_a/demo_b。`releaseFixture.json` 的 expectedIdentities 只有 A/B；配置声明 `configFixture.json` 同样只有 A/B 与 protected host-recovery。新模块没有声明/签名配置时，现有 gate 应继续拒绝。
5. **内部发行准备器尚不通用。** `release-diagnostic-server.mjs` 的默认 inputs、精确 2 模块 × 2 平台检查、注册、fixture.expectedIdentities、publication.modules 均固定 A/B；配置准备器 `config-diagnostic-server.mjs` 的 declaration 和 disable/restore 也固定 demo。通用生产 release-api 本身已按上传 manifest/精确组合处理任意 moduleId，无需放宽服务协议。
6. **生成 App 默认入口刻意关闭。** 实际 `/private/tmp/foundation-b15b-final-template-r2/project/apps/mobile/index.js` 导入 `GeneratedStarter`，不会因为创建模块便挂 ModuleLab。Root 默认签名 App 已实际显示 host-site-unconfigured；`configuredHostSite` 仍 undefined，不能为跑模块伪造业务 auth provider。
7. **存在严格的内部验收路径。** App/ModuleLab 在实际 native internalHost=true 时可显式选择 diagnostic-services/release；HostModuleAdmission 仅允许该 profile 的 sessionRequired=false、无伪 Session；business/internal-tools 仍必须真实 ready Session。ReleaseHost 还独立要求 fixture.enabled 和 native internal capability。该内部路径可验证通用模块，不证明业务 Session 或四域 ready。
8. **DebugHost 需要下一独立片。** `DebugHost.tsx` 固定禁用检查、session.moduleId、artifactBaseUrl、`demo_a/App`、expected identity、gate.begin 和 executed global。`installationFixture.json` 也按平台只有 demo_a baseUrl；generate-installation-fixtures 与 debug-diagnostic-server 的模板/默认 appId/模块固定。SDK DebugSessionController 本身已检查 session/manifest moduleId 与 entryRoute，不能只替换 loadRemote 字符串就宣称多模块调试完成。
9. **UI 资源证据独立。** 生成模块的 PNG 已实际内联，字体来自壳已注册的 StintUltraCondensed；`onFoundationReady` 当前是 useEffect 回调，不能据其证明 Image 已解码、字体实际渲染或拍照能力通过。实际屏幕/资源需另外采样。

## 首片：只实现内部 signed Release 路径

### A. 显式 compiled 声明与消费者检查

建议新增 `apps/mobile/host-modules.json`（exact schema）与纯验证/查找 helper。初版字段限制为 schemaVersion=1、modules 映射，每个模块 exact `{runtimeIdentity, expose:'./App', entryRoute:'App', usages:['release']}`。格式/容量/唯一性先冻结；不包含任意 URL、私钥、token、releaseId 或 artifactId。Root 原模板保留原显式 demo 配置；catalog 仅在独立工程人工登记。未登记 descriptor 继续没有任何 Host 权限。

ReleaseHost 使用声明验证受信 fixture.expectedIdentities 的每个选中项，要求 identity 精确相等；fixture 仍明确选择实际发行的**完整集合**，不能把允许表所有项自动变成所需组合。比如已编译允许 A/B/catalog，可在本次内部配置只选择 `{catalog_final:'catalog_final:v1'}`，服务同平台完整组合也必须只有它。陌生 ID、缺模块、多模块、identity 不符、route 不符，均在 bind/load 前拒绝。

claimFreshRealm 检查整个受信 compiled 注册集合的已执行事实，而非固定 A/B；同时保留 native claimReleaseRealm 单次保护与 RepackLocalRuntime 对目标已执行 remote 的拒绝。任何已执行版本更换仍要求 fresh RN realm；不通过强制 registerRemotes 覆盖已执行代码。

声明必须进入显式 runtime/config 输入 hash 与 build receipt 配置闭包，新增 helper 纳入生成器复制白名单。登记发生在模块和 Host 的最终基线冻结前；修改登记后重新真实准备 native 基线/构建模块/产出回执和 Host，不能给已有输出重贴新 runtimeId。声明本身不含由该 runtimeId 派生的制品身份，避免自引用。

### B. 独立验收构建入口和公开配置

新增独立 `index.module-acceptance.js` / compiled acceptance 配置入口，只有明确的内部验收构建选择它，默认 index/GeneratedStarter 不改。验收入口选择 release + diagnostic-services，但保留从原生返回的真实 internal capability；不得在 JS 伪造 foundationInternalNativeHost=true。ReleaseHost 的控制配置可通过**受信 compiled caller**的显式 typed 参数传入，默认仍使用现有关闭 fixture；不把配置接受入口暴露为 native launch URL/Intent/深链任意对象。

BootHost 的配置服务也必须消费同一份受信 acceptance config，不能只改 ReleaseFixture 而让 config gate 仍指向 A/B。建议在 host-control-services 使用一个默认 undefined 的 compiled acceptance provider（同时要求 native internal + diagnostic-services），供 ReleaseHost/控制服务共同读取 public scope/origin/key/runtime/选中模块配置。它不提供业务 authProvider，不改变 profile 派生，不开启 schema3 reducer。

现有配置 HTTP 检查仅接受 127.0.0.1:9800，默认 provision 凭据路径又固定 9801；所以新 private 随机端口 fixture **不能只替换 JSON URL 就宣称可用**。若采用独立随机端口验收，应增加受信 compiled 内部 origin/provision 精确 allowlist/provider 输入，仅该内部构建生效；未知/非 loopback/带 userinfo/非预期 origin 拒绝，business HTTPS 及默认固定诊断策略保持。若 Root 选择原固定端口，应先另行隔离并授权所用服务，不能覆盖当前 9800/9801 状态。本轮不做此选择或启动服务。

### C. 准备真实完整组合，保留服务门禁

最小 factor：给 release/config diagnostic factory 增加**显式已批准模块集合/声明参数**，默认仍 A/B；新 factory 参数来自 compiled 声明，不来自“扫描所有 descriptor”。校验每个平台恰好选定集合、manifest.moduleId/runtime、回执及字节；保持同 scope、原签名验证、完整组合依赖、模块版本唯一、服务角色与 CAS generation 检查。config disable/restore 操作只能作用显式登记的目标。

顺序为：真实 codegen/最终 Host inputs → 新模块双端 build/receipt/check/manifest/verify → private HTTP 上传并读回 → 创建 immutable release spec → 明确内部 fixture gate → validate/publish/internal-channel 正常 CAS promote → 输出仅 public compiled fixture。receipt 或任一上传/签名/组合步骤失败即停止，不用 host.modules 伪造依赖满足。

旧内部准备器会写 kind=simulator 的 diagnostic gate；只能沿用其**明确内部集成 fixture**用途与证据文案，不能把准备成功说成第三模块已在模拟器运行。首次真实执行、ready/native health ACK、资源与离线复用证据另留独立报告；不回填生产 gate，更不能声明 physical device/production sign 通过。生产 environment 仍要求原 device gate。临时 key/token/DB 只在新 private 目录，公共候选 fixture 只存 public key/endpoint；不碰 Root 9500/9800/9900 或现有已安装数据。

### D. ready、错误及资源

继续使用现有 PolicyRemoteFrame 与 permit/lease，检查每个异步边界的 admission/policy，以及 onFoundationReady 的 exact expected identity。复用原 15 秒 deadline、native begin/scoped cancellation、health prepare/ack/shared-clear、服务 health outbox；不能改成 loadRemote resolve 就健康。组件 throw、错误 identity、无 ready、下载/哈希失败均不记 healthy；禁用后立即移除视图并保持 cancellation/fresh-realm 语义。无有效组合时显示受控 blocked，不退回裸 remote 加载。

真实运行需看到 catalog 的 accessibilityLabel/标题、48×48 本地 PNG、示例字体和健康状态；截图/UI 树、安装 inventory、真实 boot/health markers 和服务增量分别留证。不以 PNG 已内联或 effect ready 推断完成解码/字体渲染。

## 首片建议独占文件

此为下一实施申请范围，不代表现在已有实现；当前 iOS build source hold 不改。

| 独占工作包 | 准确文件 |
|---|---|
| compiled 注册、校验与复制闭包 | 新 `apps/mobile/host-modules.json`、`packages/tooling/host-module-declarations.mjs`、`apps/mobile/src/foundation/host-module-registry.ts`；修改 `runtime-baseline.mjs`、`module-build-receipt.mjs`、`create-project.mjs` 及对应 tests。Host Re.Pack 仅加显式验收 entry 选择，不新增 catalog 裸网络 remote |
| Release 接线 | `apps/mobile/src/foundation/ReleaseHost.tsx`；新 `generic-module-host-configuration.ts`、内部 acceptance 配置/入口文件；`host-control-services.ts`、`host-configuration.ts` 的受信内部控制配置精确注入；新独立 renderer config/test，必要原 caller 回归由 Root 协调 |
| 内部准备工具 | `packages/tooling/release-diagnostic-server.mjs`、`config-diagnostic-server.mjs` 及其 tests；新增单一 orchestrator `prepare-host-module-acceptance.mjs` / tests（只操作显式独立工程/private scope，不默认写 Root fixtures） |
| 实际双端验收 | Root 在批准的独立新 bundleId/设备与服务目录执行；本 agent 不在方案阶段操作。源码冻结后编译，不能与当前 iOS build 并写 |

`DebugHost.tsx`、`StaticModuleHost.tsx`、App 默认入口、业务导航、原生 Session/Boot/provider、本轮 fixtures 与生产 release-api 协议**不属于首片修改范围**。不需要改 Node 服务授权来接受“新模块”这一事实，现 API 已通用。

## 后续两个独立片

1. **通用调试入口。** 用同一 compiled 注册表替代 DebugHost demo 常量，按经过受信 session 验证选中的 moduleId 取得 permit/identity/baseUrl；不能在 session 未解析前仍为 demo_a 创建 permit。保留同 HostSession.debugRuntime、stage/repair 先登记、owner 取消、native handoff/clear、未知写结果与 fresh-realm 规则。精确来源表按 module/platform 建图，不从 QR URL 授任意 origin。对新 catalog foreground QR/粘贴验证下载运行；cold delivery 未完成部分继续原状态，不借此次泛化假称自动 cold inbox 完成。独占 DebugHost、installation 配置接口/准备器、debug-diagnostic-server、debug renderer；单独冻结验收。
2. **业务 route / 可选静态开发。** 需要时在 Paths/types/Application 显式注册壳页面及参数，再绑定已授权模块入口。模块内部页面 ABI另定。StaticModuleHost 若推广，需要单独的 compiled 静态声明、可穷举 literal import 或受控 loadRemote、TS declaration、policy/ready 联动；仍仅 internal，不代替 signed Release。本片跑 catalog 不依赖此项。

## 精确验证命令与成功判据

以下命令是下一开发片的验收清单，**本次未执行**。新文件命令仅在其实施后可用；不要把方案中的命令当现有能力。

既有工具回归（Node 24 路径可由当前受控 runtime 显式给定）：

```sh
node --test packages/tooling/module-build-receipt.test.mjs packages/tooling/module-definitions.test.mjs packages/tooling/create-project.test.mjs packages/tooling/runtime-baseline.test.mjs packages/module-contracts/artifact-manifest.test.mjs
node --test packages/foundation-module-runtime/repack-local.test.ts packages/foundation-release-runtime/runtime.test.ts packages/foundation-release-runtime/native-installer.test.ts
node apps/mobile/node_modules/jest/bin/jest.js --config apps/mobile/scripts/jest.host-module-admission.config.cjs --runInBand
node apps/mobile/node_modules/jest/bin/jest.js --config apps/mobile/scripts/jest.module-routing.config.cjs --runInBand
node apps/mobile/node_modules/jest/bin/jest.js --config apps/mobile/scripts/jest.debug-host.config.cjs --runInBand
node apps/mobile/node_modules/typescript/bin/tsc --project apps/mobile/tsconfig.json --noEmit
```

新纯验证/真实 HTTP/React caller（提议的文件名）：

```sh
node --test packages/tooling/host-module-declarations.test.mjs packages/tooling/prepare-host-module-acceptance.test.mjs
node apps/mobile/node_modules/jest/bin/jest.js --config apps/mobile/scripts/jest.generic-module-host.config.cjs --runInBand
```

在**新隔离项目**真实完成两端 native/codegen 后，先明确登记 catalog 并冻结 compiled 配置，再运行现有实际链（命令的 cwd 必须是该项目，绝不 Root）：

```sh
npm run modules:build -- --module catalog_final
npm run modules:check -- --module catalog_final
npm run modules:manifest -- --module catalog_final
npm run modules:verify -- --module catalog_final
```

新的 orchestrator 需先提供无副作用 plan，再显式对独立 private scope serve/prepare；确切参数与私有端口/目录方案由首片合同冻结，不能先写成已存在命令。iOS/Android 完整宿主包构建、正确模拟器本地签名/entitlements、安装/冷启动/采样命令由 Root 按冻结产物和专用设备执行，不复用会覆盖 Root fixtures/artifacts 的默认签名脚本。

最低反例：仅 descriptor/已上传但未登记；已登记但未进 signed config；错误 keys/scope/runtime/组合集合；有组合缺/坏文件；错误导出 identity/ready；组件 throw/超时；运行中禁用；同 realm 第二版本；签名或普通包 internalHost=false；未配 Site 的 business；缺 Session 的 internal-tools；prod 只有 simulator gate。全部继续拒绝或按原规则退休，不能执行后再补授权。

通过首片只能标记：非 demo catalog 的内部受信 signed Release 下载/运行/ready/资源链已实际验证。Debug 多模块、业务 route、schema3 Host/四域、鸿蒙、物理设备与生产签名仍各按真实证据独立计数。
