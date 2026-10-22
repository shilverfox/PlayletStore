# C33 自部署 CI 执行协议与交付状态

本项已有可执行第一版，覆盖分阶段驱动、源码/依赖冻结、三端构建适配边界、私有制品归档、真机签名证据门禁、模块与 source map 上传及发布渠道 CAS。**C33、H08 仍未整项完成**：目前没有部署 Jenkins/runner、注入正式签名材料，也没有三端正式签名二进制与真机证据；流水线会拒绝这些缺项。当前 Android 工程的 release 使用 debug keystore，不能直接作为正式签名适配器。

## 已交付文件

- `packages/tooling/ci-foundation.mjs`：独立 Node 24 CLI；实际执行子进程、读取/校验文件、签名归档并调用现有 Release API。
- `packages/tooling/ci-foundation.test.mjs`：设备证明签名/范围/新鲜度/字节校验、上传协议及 CAS 冲突测试。协议测试使用临时模拟产物与 mock HTTP；不构成真实设备、签名包或发布证据。
- `ci/Jenkinsfile`：自建 Jenkins + 自建三端工具链 runner 入口，原生与模块分阶段执行，上传和推广需要显式选择。
- `ci/self-hosted.example.json`：站点配置模板。默认没有签名适配器、密钥、公钥、发布令牌与真机证据，不能发行。

## 阶段、输入与真实动作

| 阶段                        | 必要输入                                                     | 执行与输出                                                                                                                            |
| --------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `plan`                      | scope、外部归档目录                                          | 输出完整阶段与缺少的适配器；不编译/上传                                                                                               |
| `install`                   | 固定 Node 24/Yarn/Ruby/Pods/SDK、OHPM 冻结适配器             | Yarn frozen、npm ci、Bundler frozen、Pod deployment、站点 OHPM 安装；前后六个 lock 摘要必须相同                                       |
| `validate`                  | 已安装开发依赖                                               | 真实总合同套件、TS、模块策略/升级/图片 React caller 测试；输出 `releaseReady:false`                                                   |
| `build:android/ios/harmony` | 同源 install/validate 回执、本站签名构建/验签/模块封装适配器 | 执行现有 Re.Pack A/B 或 Harmony Metro base/A/B 构建，再发行宿主构建、验签、模块签名及封装；读取逐平台原生证明并核对实际字节           |
| `archive`                   | 三平台 build 回执、发行组合 spec、独立 Ed25519 归档私钥      | 签名不可变 manifest，包含 scope、源码摘要、各平台 runtime/build、原生/模块/符号/map 摘要以及 spec 摘要                                |
| `gate`                      | 三平台独立真机 runner 的 Ed25519 证明与原始附件              | 必须真实设备、发行构建、指定应用/环境/渠道/run/runtime/build/archive；验证全部模块身份与原始文件；拒绝模拟器、unsigned、过期/篡改证明 |
| `upload`                    | gate、最小权限服务令牌、已签模块与逐模块 maps                | 现有 Release API 创建 upload→逐文件 PUT→complete；map 注册/PUT；写入已核验的 device gate。禁止重建                                    |
| `promote`                   | 上传回执、相同签名 spec、显式 generation/rollout             | 创建草稿→服务端 validate→publish→渠道 CAS；409 直接失败，不修改 generation 自动重试                                                   |

每个阶段回执包含 scope、源码摘要、完整配置摘要及完成时间。源码和配置变化会使后续阶段拒绝旧回执；阶段执行中源码变化也拒绝出具新回执。同一阶段成功后再次调用只读取原回执。已失败且留下命令日志的构建应创建新 run 目录，不能覆盖旧证据。

### 自建执行方式

Jenkins/controller 和 runner 由团队自部署；CLI 无商业托管 API 依赖。其他自建 CI 也可以逐阶段调用相同 CLI。当前 Jenkins 模板采用单个隔离 macOS runner，需安装 Android SDK/JDK、Xcode、DevEco/Harmony SDK。后续可拆为三类 runner，保持相同私有归档、冻结源码与回执协议。

Jenkins job 只检出受信分支，签名节点不能执行外部 PR/未审核源码。`SITE_CONFIG` 必须来自 runner 管理目录；CLI 除 plan 外拒绝仓库内配置。命令为 argv 数组，不拼接 shell；站点适配器属于受信可执行策略，配置须由运维管理，不能从 PR 注入。

```sh
node packages/tooling/ci-foundation.mjs plan ci/self-hosted.example.json
node packages/tooling/ci-foundation.mjs install /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs validate /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs build:android /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs build:ios /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs build:harmony /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs archive /etc/foundation-ci/run.json
# 独立真机作业写入各平台签名证明后：
node packages/tooling/ci-foundation.mjs gate /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs upload /etc/foundation-ci/run.json
node packages/tooling/ci-foundation.mjs promote /etc/foundation-ci/run.json
```

scope 的 `appId/environment/channel/runId` 全程固定。environment 对应现有控制面 development/staging/production。输出目录必须位于 checkout 外，权限 0700，不能通过符号链接绕回源码树；私钥与令牌必须是 0600 普通文件。日志 0600，私有 source map/符号不发布到公开 Jenkins artifacts。运维需对外部归档做访问控制、备份和保留周期。源码范围包括所有 packages/services/modules/ci、移动宿主源码与原生工程及锁文件；排除依赖、缓存、构建输出和生成 rawfile，防止编译输出自身改变源码冻结身份。实际 SDK/runtime 身份仍由各平台构建适配器从编译输入导出。

## 必须实现的站点适配器

模板中的 null 是明确未配置，不能填 `echo` 或静态成功 JSON。三平台分别配置 `binaryAppId`、`buildHost`、`verifySigning`、`packageModules` argv；OHPM 的锁定安装由 `installOhpm` argv 提供，需使用团队锁定版本实际支持的 frozen 模式。适配器进程获得 `FOUNDATION_CI_OUTPUT/PLATFORM/SCOPE`。签名材料通过 runner secret 文件注入，不放命令行、不写日志。

- Android：发行 keystore 构建 AAB/APK，验证签名证书指纹与预期渠道，拒绝 Android debug 证书；归档原生符号/映射、JS map，确认 internal host 关闭。
- iOS：真实 iphoneos archive/export、正式证书与 provision profile 校验、bundle ID/team/entitlements/签名核对，归档 IPA、dSYM、JS map；simulator app 不接受。
- Harmony：锁定 SDK/Hvigor/ohpm，发行 HAP/HSP 的合法证书/profile、bundleName/权限/签名校验，归档 native 符号与 Metro maps；unsigned/debug HAP 不接受。
- 模块封装：复用实际构建输出生成正式 manifest 和模块签名，签名算法/密钥与 Release API 的 artifactKeys 对应；Harmony 保持独立 Metro 制品，不能声称 Federation 已接通。

最终 `${platform}-native.json` 协议如下；由真实验签和模块封装适配器协作产出。`files` 必须覆盖二进制、符号、maps、模块签名 envelope 及模块的每个实际文件。所有 path 都相对私有归档，不接受绝对路径、逃逸或 symlink。模块 buildId 与宿主 buildId 可以不同，门禁分别绑定。

```json
{
  "platform": "android",
  "binaryAppId": "com.company.app",
  "distribution": "release",
  "signed": true,
  "debugCertificate": false,
  "simulator": false,
  "internalHost": false,
  "runtimeId": "android:sha256:<64 hex>",
  "buildId": "native-build-id",
  "files": [
    {
      "path": "android/app.aab",
      "size": 123,
      "sha256": "<64 hex>",
      "role": "binary"
    },
    {
      "path": "android/symbols.zip",
      "size": 123,
      "sha256": "<64 hex>",
      "role": "symbols"
    },
    {
      "path": "android/host.map",
      "size": 123,
      "sha256": "<64 hex>",
      "role": "sourceMap"
    }
  ],
  "modules": [
    {
      "envelopePath": "android/demo_a/signed.json",
      "artifactId": "sha256:<64 hex>",
      "buildId": "module-a-build"
    },
    {
      "envelopePath": "android/demo_b/signed.json",
      "artifactId": "sha256:<64 hex>",
      "buildId": "module-b-build"
    }
  ]
}
```

上例省略了模块/map 的 files 记录，直接拿它执行会因缺少实际文件被拒绝。`release.artifacts` 列出逐模块 `{envelope, sourceMaps:[相对path]}`；maps 必须同时属于已签归档。`release.specFile` 采用现有 Release API 组合 schema，三端 variants 分别使用实际 host/runtime/artifact IDs，完整覆盖该平台归档的模块。spec 在 archive 时封存摘要，之后禁止编辑。

## 真机门禁生产者协议

真机 job 实际安装已归档的发行二进制，运行冷启动、原生桥、模块 A/B、回滚和退出清理验收，保存原始日志/截图，才允许用设备 runner 的独立 Ed25519 密钥签名。归档签名钥、模块签名钥、设备证据签名钥和服务账号令牌职责分离。当前 CLI 是严格消费者，不自行制造“真机通过”。C36 的完整矩阵可扩充 checks；本协议列出的 checks 是 C33 最小必需集合。

文件 `${platform}-device.json`：`{payload,keyId,signature}`，signature 是对 `canonicalJson(payload)` 的 Ed25519 签名再 base64。payload 要求 schemaVersion=1、kind=device、status=passed、distribution=release；包含 appId/environment/channel/runId、platform/binaryAppId、sourceDigest/runtimeId/原生buildId/archiveDigest、deviceIdHash、observedAt、checks、已运行 modules 的 artifactId/buildId，以及至少两个原始证据文件 `{path,size,sha256}`。有效期 24 小时，未来时间最多容许 30 秒偏差；证据附件任意变更均拒绝。设备 ID 只存摘要，不存明文序列号。

设备 runner 公钥在外部受信配置 `devicePublicKeys` 固定，归档公钥在 `archivePublicKeys` 固定。不能把来路不明的 evidence 公钥随证明一起信任。已有模拟器证据、host-helper 或 fixture tests 不能转成 device 证明；缺鸿蒙设备即保持 gate 失败。

## 本地执行证据与未完成项

2026-10-15 曾实际执行非发行 validate：合同 **559 total / 556 pass / 3 default skips / 0 fail**，TS 通过，React caller **35 + 15 + 8 = 58** 通过。输出位于 `/tmp/foundation-ci-validation-20261015-1792047618295`。该轮使用的是当时开发中的源码，Root/C10 后续仍在修改，因此仅为执行器实际运行证据，**不作为 B13 最终冻结门禁**；回执 releaseReady=false。不运行 native 编译、不控制设备，不修改既有 fixtures。

- [x] CLI/Jenkins 分阶段执行、冻结锁文件与源码、私有归档输入校验。
- [x] 独立签名归档、三端真实设备证明消费、模块/runtime/build/scope 绑定。
- [x] Release API 文件/maps 上传、gate、草稿验证/发布、显式渠道 CAS 执行代码。
- [x] 独立协议自动化测试 **19/19 通过**与一次真实本机非发行 validate。
- [ ] 部署并验证真实自建 Jenkins/controller/隔离 runner。
- [ ] 注入并实际执行三端正式签名构建/验签/封装适配器、OHPM frozen 安装适配器。
- [ ] 为设备 runner 接入实际验收程序与独立签名证明，完成三端真机运行。
- [ ] 在真实自部署 Release API/S3/渠道完成一次受权的测试发布、失败恢复和正常 CAS 推广。
- [ ] 三端测试分发通道及回收策略的实际部署验收。

这些缺项属于原 C33/H08 的剩余工作，不因为协议测试通过而移出 scope。

## iOS 最终 IPA 与候选密钥配置门禁（B15b）

CI 已将只读签名配置检查接入 `build:ios → archive → gate → upload → promote`，包含已有 build/archive 回执的再次调用。iOS `files` 必须恰有一个 `role:binary` 的 `.ipa`；不能用独立 `appPath` 或 native.json 的 enabled/simulator 声明代替检查。CI 从这份实际 IPA 捕获字节、计算完整 SHA-256，提取唯一 `Payload/*.app`，调用冻结的 `ios-candidate-key-signing-gate.mjs` 实际检查 codesign、签名 Info、逐架构 MachO 与最终 entitlements。派生证据放在 `native.iosCandidateSigning`，随原生记录进入签名归档；后续阶段重新检查并要求与签名归档完全一致。upload/promote 的每个 HTTP 请求前后再次核对同一 IPA 的完整字节，换包会中止，不能复用旧 gate。

受限解包仅接受 classic ZIP 的 stored/deflate，压缩包最多 512 MiB、实际解压合计最多 1 GiB、单文件最多 128 MiB、最多 20,000 entries；拒绝 ZIP64、加密、多卷、路径逃逸、重复/大小写冲突路径、链接、特殊文件、CRC/局部头不匹配、多个 App，以及 `Payload/*.app` 以外的额外根目录（例如 SwiftSupport）。不符合这一最小子集时流水线失败，需要调整受信导出适配器；不会调用宽松的系统 unzip。临时目录以 0700 创建并在 finally 清理，IPA 保持只读，不安装、不改签。

外部受信站点配置 `platforms.ios.candidateEnrollment` 使用以下形状；示例文件默认保留未启用状态。旧配置省略此字段等价于尚无历史 pin，但仍实际检查 IPA：Info enabled 只能为缺省或 boolean false，且 AccessGroup/AppIdentifierPrefix/SigningPolicyHash 三个候选配置字段都必须不存在（残留 null 也拒绝）；boolean true 必须有历史 pin，字符串等畸形配置直接拒绝。实际 Simulator 或 ad hoc Device 二进制也不能走 disabled 路径成为发行包。

```json
{
  "historicallyEnabled": false,
  "policy": null,
  "pinnedPolicy": null
}
```

需要启用时，由运维在独立站点配置中**明确预置** `historicallyEnabled:true`，同时设置 policy 与 pinnedPolicy。两个 policy 均为 gate 要求的精确七字段对象：`formatVersion:1, protocolVersion:1, platform:"ios-device", appId, appIdentifierPrefix, accessGroup, teamIdentifier`。appId 必须等于 binaryAppId；policy 与历史 pinnedPolicy 必须相同，编译 Info/最终 entitlements 必须匹配；有历史 pin 后再发行缺省/false 会被拒绝。CI 不从待发布 IPA 自动学习 pin，不自动接纳 accessGroup 轮换，Simulator policy 不能作为发行 policy。站点配置全文摘要仍绑定各阶段回执，配置变更需要新 run，不能借修改配置复用旧回执。

新增的 IPA/CI 测试包含本地实际签名的 synthetic Simulator IPA **拒绝**证据，以及纯 policy 模型和 mock HTTP 协议测试；不会产出生产 device 通过证明。读取器与候选配置门禁不能代替证书信任链、有效 provision profile、真实 iphoneos 正式签名导出和三端真机验收，原先外部 `verifySigning` 与独立签名设备证明仍为必需。完整交付边界和执行命令见 [B15b iOS CI 门禁记录](b15b-ci-ios-final-ipa-gate.md)。
