# 模块协议一致性与共享向量

当前入口复核：2026-11-02。以下向量执行记录属于2026-10-25切片，不当作当前候选重跑。本切片推进整改 3 / 4：固定现有规范、建立可复用输入并真实运行现有实现；随后经 Root 授权最小修复 portable SDK range 语法。未更换构建器、未修改生产签名帧/存储格式、未引入 C++。独立 runner 与长期包源按用户要求暂不部署。

## 已有边界

| 层                 | 当前权威实现                                                                        | 已共享 / 仍有重复                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 产物合同           | `packages/module-contracts/artifact-manifest.mjs`、对应 schema / declarations       | Node 构建/发布侧验证；不是设备运行时验证                                                                                                        |
| RN 运行时合同      | `packages/foundation-module-runtime/src/portable-validator.ts`                      | Android/iOS `ReleaseHost.tsx` 和 Harmony `HarmonyReleaseContext.ts` 实际均引用此实现；不应当作三个独立原生解析器重写                            |
| 安装与组合版本     | `ModuleInstaller`、`foundation-release-runtime`                                     | RN 侧共用，持久化、摘要、验签通过平台 adapter；全局组合事务与 module-only pointer 是不同边界                                                    |
| 鸿蒙原生授权/执行  | `HarmonyReleasePlan.ets`、`FoundationReleaseRuntime.ets`、`HarmonyReleasePolicy.ts` | Plan 是原生执行前第二道门禁；当前还有两个模块/layout/resource 约束，不等同完整 manifest validator；`HARMONY_RELEASE_EXECUTION_READY`当前为true；可信原生Host策略仍控制启用，标志本身不是正式分发资格 |
| 原生验签/文件/Boot | Android Kotlin、iOS ObjC++、Harmony ArkTS / native                                  | 各平台实现保留，不由 Node 测试替代                                                                                                              |

因此真正需要先收敛的是 Node 与 portable 的重复合同规则、原生最终授权与 RN 已验证状态之间的对应关系。已有共享层无需为了“统一”再迁入 C++。

## 现有规范与拟保持的保证

1. Manifest schemaVersion=1；身份由去掉 artifactId 后的 canonical JSON SHA-256 得到。moduleId、stable semver、buildId、精确依赖版本、SDK range、capabilities、routes、完整 files 库存和相对 entry 构成不可变合同。
2. platform、engineId、bundleFormat、runtimeId、runtimeScope、basePackageFingerprint 必须匹配宿主；SDK/API 范围、能力和模块依赖分别校验。当前 runtimeScope=`build-inputs`，只能说明构建输入绑定，不能宣称设备 ABI 已验证。
3. `repack-federation-js`、`metro-js`、`hermes-bytecode` 是合同格式值，允许平台选择不同构建器和产物。Federation 还要求 federationManifest/资源引用完整性；不能只比较 RN 版本字符串。
4. Artifact 签名采用 `ecdsa-p256-sha256`，签名消息是 canonical manifest 的 UTF-8；Node 接受 PEM/SPKI 密钥，原生桥使用 base64 DER/SPKI，签名为 ECDSA DER。平台异常可能映射不同错误码，当前没有统一的对外错误表。
5. Release 另有 decision/release/artifact 三层签名与 scope/generation/TTL/origin/grant 约束（`foundation-release-runtime/src/validator.ts`），不能把 artifact 验签通过当成 release 获准执行。
6. module-only 安装先准备 candidate；健康提交才成为 current。未确认启动或显式失败会计失败并回到可用健康版本；过阈值才阻断 artifact。组合 release 的全局 Boot/realm/outbox 恢复属于另一层，不能用 module-only 回退代替。

## 本轮可执行证据

入口：`node --test tests/contracts/protocol-vectors/parity.test.mjs`（Node 24）。初始观察为 129 项通过，但其中明确记录双方差异，不是完整一致性通过；历史结果和输入哈希原样保留在 `artifacts/foundation-v2/module-protocol-vectors/verification.json`。修复后的正式向量共 145 项通过、0 失败、0 跳过，4.149 秒；另有旧 portable validator 回归 1 项通过。当前结果和输入身份以 `conformance-verification.json` 为准，不能混用初始 SHA。

| 范围           | 实际执行与断言                                                                                                  | 边界                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 合法合同样例   | 六个现有生成器生成的 immutable manifest；文件写盘后用现有 directory validator 核对大小/SHA；真实 P-256 签名验证 | 微型合法 JS 合同样例，不是已编译/执行 RN 模块                      |
| 缺能力/不兼容  | Node 与 portable 对相同平台样例执行：能力、SDK、引擎、格式、底包、API、模块依赖正反例                           | 三个平台标记代表合同输入维度，不代表三套 native bridge 已运行      |
| 错误签名       | 翻转现有有效 DER 签名最后一个字节；真实 installer 拒绝且 activation pointer 未创建                              | 使用 Node crypto；三端安全 API 尚未跑同一份 fixture                |
| 身份修改       | 修改 buildId 但保留旧 artifactId，两种生产 validator 拒绝                                                       | 不涵盖全部字段变异                                                 |
| 启动失败/恢复  | 真 HTTP 下载、真实 Node 存储，健康旧版本后安装 candidate，未确认重启/显式失败均恢复旧版本且拒绝过期健康票据     | 重建 installer 对象代表进程外状态重读；没有杀实际 RN 进程/模拟断电 |
| 主动回滚       | candidate 健康后显式 rollback，重建 installer，读取旧版本实际 entry 内容                                        | module-only，不是全局 release 组合回滚                             |
| canonical/path | 共享 JSON 由工具、RN runtime、原样 Harmony Plan 纯函数实际执行                                                  | Harmony `.ets` 临时 `.ts` 后 Node 类型擦除，非 ArkTS/设备验证      |

没有 mock validator、mock verifier 或内存替代存储。Node 摘要依赖仅用于真实计算，不宣称原生摘要桥接已通过。其余旧大批故障测试不重复执行，也不合并计数。

## 已证实的差异与处置

| 差异                       | 同一输入实际结果                                                                          | 后续决策及保留要求                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| SDK range 语法（已修复）   | 初始 `1.0.0 1.0.0`：Node 拒绝语法，portable 接受；修后双方拒绝                            | 以已有发布 grammar 为边界；先审计当前 checkout，再红绿修 portable。合法 exact、`=1.0.0 =1.0.0` 与 comparator 交集保留                 |
| 资源路径（发布预检已落地） | 历史通用合同/RN runtime 仍接受 Unicode，Harmony Plan 仍拒绝                               | 新 Harmony manifest 创建和发布/激活边界按平台预检拒绝；Android/iOS Unicode 保留。历史只读/验签与签名格式不变，原生早诊断/回退仍待验收 |
| 错误文本                   | 缺能力为 `Missing host capability: network` 与 `Missing capability`；SDK 不兼容文本也不同 | 目前向量只断言语义族，不伪称统一错误码；后续在 adapter 建立稳定码并保留内部诊断                                                       |

这些是有边界的分歧证据，不能据此下结论整个加载架构需重写。range 的正式一致性目标已经改成双方拒绝不支持语法；保留的 Unicode 差异仍只是观察结果，不能作为协议已统一的证明。

### 差异的生产位置与规范取舍

范围差异位于 `module-contracts/artifact-manifest.mjs` 的 `rangeChecks`（131 行，158 行要求 intersection 每项带比较符）与 `foundation-module-runtime/src/portable-validator.ts` 的 `satisfiesPortableRange`（44 行，62 行将比较符设为可选）。`1.0.0 1.0.0` 不属于当前发布端支持语法：`validateModuleMetadata` 经 `rangeChecks` 校验，`createArtifactManifest` / `validateArtifactManifest` 均在正常生成验证链路上拒绝它。因此不能以此推断正常发布已产生不兼容 artifact，但 portable 对非发布端输入的接受面更宽是事实。推荐继续声明单个 exact / `*` / `^` / `~` / 带比较符交集；审计旧 signed 清单后收敛 portable 语法，保留合法 `=1.0.0 =1.0.0` 交集测试。未经审计不写死“历史上绝无该数据”。

上述位置描述的是修复前观察。现已修复该单一函数：裸 exact 只允许一个；交集每项必须显式 comparator，所有项先解析再求值，避免首项 false 掩盖后续坏语法。先把目标向量改成共同拒绝，修前 range 子集 28 项中 5 项真实失败（`range-red.log`），再改生产函数，完整 145 项变绿（`conformance-green.log`）。schema 仅描述此语法，注明 procedural validator 检查语义，未擅自扩大为通用 npm semver。

当前 checkout 审计遍历 19,555 个可读 JSON/JSON5，514 处 range 记录（509 个字符串，另 5 个 schema 元数据对象），发布 grammar 非法值 0、已签 envelope 祖先下非法值 0；对这些合法 range 在六个 stable SDK 版本比较 Node/portable，差异 0。`range-audit.json` 保存路径、JSON 路径、源 SHA、签名祖先标记。排除了缓存、构建目录与 `.xcresult`，跳过超过 32MB 文件；未检查压缩归档、远程 registry 或已离线设备的数据，不能推断这些范围历史上绝无坏输入。没有格式迁移、签名重写或旧数据删除。

路径差异位于 `artifact-manifest.mjs` 的 `validateArtifactPath`、`foundation-module-runtime/src/index.ts:112` 的 `safePath`，以及 `HarmonyReleasePlan.ets:31` 的 `releasePath`。后者额外施加 ASCII segment、长度 512、深度 32 的执行策略。这证明当前执行门禁拒绝 Unicode，不证明 HarmonyOS 文件系统本身不能读 Unicode。

| 向量                                       | Node 通用合同（不含平台发布策略） | Android/iOS RN 合同层                           | Harmony RN 合同层                               | Harmony native Plan 纯函数 |
| ------------------------------------------ | --------------------------------- | ----------------------------------------------- | ----------------------------------------------- | -------------------------- |
| `assets/icon.png`                          | 接受                              | 共用 portable/safePath 接受                     | 共用 portable/safePath 接受                     | 接受                       |
| `资源/icon.png`                            | 接受                              | 共用 portable/safePath 接受；未执行原生文件 API | 共用 portable/safePath 接受；未执行原生文件 API | 拒绝 `E_RELEASE_PATH`      |
| `../entry.js`、绝对路径、百分号编码、query | 拒绝                              | 拒绝                                            | 拒绝                                            | 拒绝                       |

现已通过 `module-contracts/platform-artifact-policy.mjs` 落地 Harmony 发布预检，声明 ASCII segment / 512 字符 / 32 层限制。ASCII 使此处字符数同时等于 UTF-8 字节数。没有扩大到所有平台或放宽 native Plan；公共 historical validator/safePath 不改。跨端模块若选择 Unicode 逻辑名，应由构建器产生安全 ASCII 物理路径并重新生成库存、artifactId 和签名，禁止下载后重命名破坏不可变身份。native adapter 对已下载旧 candidate 的早诊断和恢复尚未完成。

拟定回退语义：发布前发现 Harmony 不支持路径即拒绝该平台 variant；端上发现超限应在执行前拒绝 candidate 并保留可用健康版本。若进入组合 release，应通过原有失败/Boot 链路恢复上一完整组合，不能临时忽略单个文件或只回滚一个依赖模块。本轮仅验证 module-only 的失败恢复，尚未执行 Unicode artifact 原生拒绝到全局组合回退，必须单列后续测试。

### 平台发布预检的实际边界与证据

Root 认可方案后，本切片只修改两个现有生产文件：`artifact-manifest.mjs` 在通用清单/库存校验完成后、creator 返回供调用方签名前执行 policy；`services/release-api/service.mjs` 在新 upload 已验签后落库前、release draft 生成签名前、以及发布/推广/回滚/resolve 的同一 `validateRelease` 门禁执行。灰度目标与 baseline 都需验证；`stop` 会把流量导向 baseline，因此旧 baseline 在 stop 前也验证。新 helper 不依赖 manifest 实现，避免循环 import；附 `.d.mts` 声明。

历史 `validateArtifactManifest`、`signedArtifact`、GET artifact/release 仍可读取/验签曾登记的清单；历史坏 draft 的 publish、已发布坏目标的 promote/rollback、灰度坏 baseline 与 stop 均被拒绝。artifact import 只建立环境引用，不激活内容，后续统一 release 门禁会拒绝不可执行内容。服务错误码 `platform-path-incompatible` 不暴露路径，creator 本地异常提供具体路径供构建修复。

`platform-publication.test.mjs` 的首次 42 项红测中 8 项失败（4 个 creator 与 4 个真实 HTTP 接纳错误），保留 `platform-publication-red.log`。最终扩展到 54 项：三平台 ASCII/Unicode/leading-dot、512/513 字符、32/33 层全部库存验证；原样 Harmony Plan 纯函数对照；实际 HTTP 新上传/旧 artifact 新 draft、旧 draft publish、历史 published promote/rollback、灰度 baseline/stop，GET 历史读取仍成功。读取真实 SQLite 验证拒绝没有 upload/file/release/audit/渠道状态副作用；draft 签名通过转发实际 `crypto.sign` 的计数探针验证未调用，不替代签名算法。成功路径仍真实签名。

最终与既有 manifest 和 release-service 测试合跑为 84 项通过（其中本切片 54 项，既有 30 项）；旧共享向量另跑 145 项通过。不同 run 不重复累加测试数量。结果和实际输入 SHA 见 `artifacts/foundation-v2/module-protocol-vectors/platform-publication-verification.json`。本测试不是三端 SDK/设备或正式 CI runner 验收，没有签名帧、数据迁移或线上部署。

独立 review 后补充一项真实 HTTP 回归：渠道已由旧服务指向非法 Unicode Harmony published release，历史 artifact GET 仍为 200，但 resolve 返回 400 / `platform-path-incompatible`；SQLite grants 行数、渠道 state/generation、grant audit 及实际 signer 调用均未变化。此项没有生产代码修改，仅定向执行新增目标 1/1 通过（`platform-publication-resolve-targeted.log`）。当前 publication 文件共 55 项，新增后未重跑整套 85 项；之前 84/145 日志保留为当时版本证据，不能当作含新增用例的全量运行。

## 原共享向量切片的未覆盖范围

以下复选框针对上述历史向量专项，不表示当前SDK没有对应实现。当前iOS正常OTA／故障回滚及三端系统证据统一见[测试报告](testing-report.md)，不据旧截点重开已完成开发。

- [x] 仓库内共享向量、真实 Node/portable 验证器与 module-only 故障回退适配。
- [x] 记录实际共用层、平台差异、输入来源和未覆盖项。
- [ ] decision/release/artifact 三层签名的相同共享向量及 grant/TTL/generation/scope 负例；本轮未执行 ReleaseRuntime。
- [ ] Re.Pack federation 与 Harmony Metro 实际构建产物运行相同兼容用例；本轮所有合同样例是 metro-js。
- [ ] Android JCA、iOS Security、Harmony cryptoFramework 原生验签同一份 SPKI/DER 样例，含畸形 key/signature/Unicode 字节边界；不能用 text regex 代替运行。
- [ ] 真实 native adapter 的 OS 锁、库存读写、Boot、健康提交、outbox 和启动失败/组合回退设备验收。
- [ ] 版本 N 旧数据读取、迁移中断、重新启动与受限制降级；当前未改变格式，不意味着已完成升级兼容验证。
- [x] 共享向量已加入根 `protocol:test`／`delivery:test` 及 SDK Jenkins 配置。配置存在不代表远端 runner 已部署；本地记录与实际输入 SHA 分开归档。
- [x] SDK range 依照现有正式发布 grammar 收敛，保留初始观察和红绿证据，完成当前 checkout 清单审计。
- [x] Harmony 按平台发布路径预检，并覆盖历史 draft/推广/回滚/灰度 baseline 激活入口；Android/iOS 合法 Unicode 保留。
- [ ] 压缩历史产物与远程已发布清单审计、native 旧 candidate 早诊断/全局回退、统一错误码策略。

进入共享核心迁移前，应先量化重复规则维护成本、桥接复杂度与构建成本。当前证据支持继续使用已有 TS 共用层和平台 adapter，尚不支持引入 C++ 或删除可靠性机制。
