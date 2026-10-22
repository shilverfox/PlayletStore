# H19 B2a：原生签名内容复验（私有候选，未合入）

基线：CI r31 实际 1,063 输入，sourceDigest `6afc19b6a0b11a66dfddca96ad0789b189a2249c9b97f606a1e659ed1d851dec`。仅私有候选开发；SDK、鸿蒙设备、Root 修改为 0。

## 本片目标与精确边界

旧 `FoundationReleaseRuntime.authority` 在 HMAC envelope 与 `selectReleaseCombo` 后返回内容，尚未原生复验完整 `CachedCombo` 的发布/制品签名。真实 host 反例中，旧 Runtime 接收被改坏的 release/artifact 签名，以及只满足编译配置 API24、实际运行 API23 不满足的制品。B2a 在相同方法实际接入新的 ArkTS `verifySignedReleaseContent`，校验 shared 契约现有的 canonical Spec→releaseId、原 releaseSignature 帧、各 manifest→artifactId、制品 P256 签名、完整 host/SDK/capability/实际 OS API 与依赖/布局/库存，拒绝后不执行远端 JS、draw reservation 或 Boot begin/health。

现有 releaseSignature 的帧仍为 `{schemaVersion,appId,environment,releaseId,spec}`，artifactSignature 仍签完整 manifest，不修改任何签名/发行协议。CachedCombo 本身没有签名的 channel/generation/issuedAt/expiresAt；本片只做格式与 code-owned scope 匹配，不能把这些字段或 sealed combo 升为原生执行 Plan、策略授权或 Boot 健康证据。新增正例明确展示 generation/channel 同步变更不改变既有签名帧，不将这种内容验证称为这些字段的 P256 授权。离线内容复验不自行要求在线 download decision 的 TTL，也不声称取代 A 的有效期/revision/private floor。

输入在首个 await 前有界捕获，拒绝非 JSON 数值、过深/过量节点与 UTF-8 >1MiB；返回是 native 内捕获副本。每个成功 crypto await 后重验消费方提供的具体 Realm closure。Runtime 同时收紧 `readEnvelope`/authority 各 async 边界的真实 Realm guard，并在末尾重读 Boot。正常执行使用现有 concrete instance/HostLease/epoch；退役期间的账务清理保留现有 assertOwned 路径，不重新授予执行。实际 OS API 直接来自 `@ohos.deviceInfo.sdkApiVersion`，不从 release config 的编译 SDK 数字或 JS 输入获得。新函数不注册为 TM、JS event 或授权凭据，也不生成可给 JS 的 permit。

## 作者范围（8）

- 新 `apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleaseSignedContent.ets`。
- `apps/harmony/harmony/entry/src/main/ets/foundation/FoundationReleaseRuntime.ets`：实际 authority/边界接线。
- `apps/harmony/tooling/release-execution.test.cjs`：加载真实新验证器，显式 host deviceInfo24；既有 reseal 篡改断言改为更早的精确制品 identity 拒绝。
- 新 `apps/harmony/tooling/release-signed-content.test.cjs` 与唯一 `entry/src/test/release-signed-content.test.cjs` wrapper。
- `packages/tooling/foundation-verification-plan.mjs` 与其 test：真实源存在时要求唯一发现注册，缺 wrapper 在子进程启动前拒绝。
- 本独立任务文档。

不改 A Admission/AuthorityStore、Realm、Plan 原接口、C++ draw/router/SDK adapter、Boot/BootPolicy、shared SDK 或发布服务。三个正式/fixture/host 开关保持各自基线值：`HARMONY_RELEASE_EXECUTION_READY=false`、`kFormalRenderAuthorityReady=false`、`kNativeObservationFixture=false`；release-host.enabled=false。不把 B1 R6 私有 observation fixture 当授权。

## 验证与未完成事项

新增 host 实际执行 authored ArkTS + Node 标准 P256，独立 shared validator/manifest 正例同帧互验；实际旧 Runtime/新 Runtime 三反例红绿。覆盖六个内容 crypto 返回切点 owner 撤销、producer 修改、错误/非布尔验签、release/artifact 身份/签名/host/SDK/OS/依赖/布局/库存负例；实际 Runtime 背景撤销和 Boot rotation 均无远端/Boot效果。RNOH/OS/本地 MAC/Boot 仍为明确 host ports，不是设备证据。旧 release-execution/control/preparation 继续复验，实际 Metro graph 不在 source-only 时如实 skip；严格 TypeScript 只证明语法/类型，不是 ArkTS SDK 实编。

后续 B2/C 必须继续：

1. 将内容验证、A 签名策略和当前 concrete owner/epoch 合成原生私有 Plan 身份；明确 channel/generation 的真正受信来源/防回放，不新增 caller boolean、JS 数值 ticket 或 signature frame 的虚构授权。
2. 在 C++ formal 入口真实消费该 Plan，绑定实际 RN instance/surface 与 Native draw/drain；当前 B1 只证明两根 callback，不证明 GPU/pixel/business ready。D3 unregister 运行缺口仍保留，不能借 D4 补齐。
3. 全局硬化 FoundationBoot.markRelease(healthy:boolean)/prepareReleaseHealth：当前 owner、有效策略、真实 owned mounted-ready、单调窗口、物理撤权/drain 与锁序最终原生复验；不能让旧 bool 接口绕过新 consumer。
4. durable intent、Boot health journal/shared CAS/ACK 崩溃恢复，以及 healthy/failed outbox 和真实服务重试；不可把当前只有 healthy 能力说成 failed 已有。
5. 实际 API24 双 ABI SDK、Root 新 owned 设备真实两模块与签名复验/前后台/取消/健康计数。A 的历史 P256 设备通过不替代本新 ArkTS 路径的实际验收。

本片不关闭整个 H19，不宣称正式发布、业务健康、三端或设备验收完成。

## R2：末端 Boot block 竞态补查

独立 peer 真实 Runtime/Realm + Node P256 反例：最后一条 artifact 验签 await 期间，当前 release 被加入 Boot.blockedReleaseIds；R1 最后只核对 bootId/recoveryRequired，错误返回该内容。R2 只在同一末端快照追加与初始快照相同的 blockedReleaseIds 检查。保留 R1 冻结证据，原 peer 的 expected-reject 脚本真实旧红→新绿，新增主机回归保证完成三次签名校验后才按 E_STALE_BOOT 拒绝，并且远端/Boot 健康调用为 0。此修改不扩张签名帧、Plan 权限或健康权限。Root 后续新增 S3a 八项源码与一项文档只读记录，不在本片作者或 source1067 归档中，合入只能选择本片八项作者，不能覆盖 Root 树。

## R3: actual ArkTS type correction candidate

The sole R2 SDK attempt failed CompileArkTS (exit255/14.58s); both Metro stages passed, all1075 source bytes stayed unchanged, and all observed own groups/descendants physically exited. The actual errors are the Record releasePayload literal without an explicit interface and Runtime FoundationPolicyCrypto implementing NativePolicyCrypto being passed to duplicate SignedContentCrypto under ArkTS nominal typing. R3 changes only SignedContent type declarations: explicit five-field ReleaseSignaturePayload and the one imported Admission NativePolicyCrypto; both duplicate local crypto interfaces are removed. Runtime remains cc1ff018...782c. Canonical frames, validation statements and false gates are unchanged. Host TypeScript is not an ArkTS SDK pass. The old SDK observed vendor hdc rport tcp:8081 tcp:8081; preserved as an implicit side effect, with no new manual device commands. New SDK execution still requires a separate Root scope; candidate/preparation runs no SDK/Metro/device operations.
