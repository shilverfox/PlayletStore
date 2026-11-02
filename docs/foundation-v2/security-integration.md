# Security 接入与既有数据兼容

R27 接入坐标以归档 [BOM](BOM.md) 为准；当前公开 API／可信初始化见[@foundation/security README](../../packages/foundation-security/README.md)。历史构建与运行段落只保留其原版本和资格，不自动作为 R27 全平台通过。

本轮将完整原生 Security 能力与公开 RN SDK 版本化。最终 `.2` 的双端四阶段、鸿蒙五阶段升级／降级／恢复已通过真实系统验证，鸿蒙符号链接负例有明确 OS 夹具限制；不能以库编译通过推导全部旧数据兼容。

`@foundation/security@0.1.0-next.6` 提供编译 ESM／完整声明，应用显式注入原生绑定；`@foundation/native-security@0.1.0-next.6` 提供完整 Android library、iOS Pod 和 Harmony HAR，没有 JS 根入口。

## 当前安装版本

`.3` 是已完成分发验收的文档／元数据修复版：SDK／native 必须配套 `.3`，Storage 保持 `.1`、Files 保持 `.0`。冻结 `.2` 的 Android／Harmony 当前安装段落曾错误标 `.1`，会与 SDK 的精确 peer 冲突；原包保留，`.3` 通过五份文档的当前版本标记及 manifest/catalog 门禁修正，已重新完成二十包打包、实体 SDK 安装和本机发布源验证。

```sh
npm install --save-exact @foundation/security@0.1.0-next.6 @foundation/native-security@0.1.0-next.6
```

使用自部署 scope 包源和项目实际依赖锁。原生安装配置继续按平台指南；不能用 `--legacy-peer-deps` 掩盖混装。`.3` 的 SDK 实现、声明和三端原生代码与 `.2` 完全相同，系统行为依据继承已封存 `.2` 的实际运行；不声称另做 `.3` OS 升级试验。

## 公开接口

| 接口                          | 能力与约束                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------- |
| createSecureStore             | namespace 内 read／write／delete；值按 UTF-8 限 65536 字节，无明文／内存兜底 |
| createNativeSignatureVerifier | 复制可信公钥映射，P-256 SPKI／DER，未知 keyId 不进入原生验签                 |
| createNativeDigest            | SHA-256，保留 Unicode／NUL 原字节，限 1048576 UTF-8 字节                     |
| createNativeFileInspector     | 相对受控 handle、regular-file／symlink 等原生检查，流式摘要最大 512MiB       |
| createNativeIntegrity         | 64 位小写 hex scope、应用身份绑定 HMAC、规范的 32 字节 base64 tag            |
| NativeReleaseRealmBinding     | 仅 Android／iOS 的 host-facing claimReleaseRealm；不是鸿蒙能力               |

通用桥名为 `FoundationSecurity`，共通八方法为 read、write、delete、verify、sha256、inspectFile、seal、verifySeal。移动双端保留 claimReleaseRealm，并新增供 SDK 使用的 executeEncoded；鸿蒙继续其既有八方法和原生发布协调，不添加伪实现来对齐数量。

```ts
import {
  createSecureStore,
  createNativeDigest,
  createNativeIntegrity,
  createNativeSignatureVerifier,
  createNativeFileInspector,
} from "@foundation/security";

const store = createSecureStore(nativeSecurity, "business-account");
await store.write("token", "value");
const value = await store.read("token");
const digest = await createNativeDigest(nativeSecurity)("中文😀");
const integrity = createNativeIntegrity(nativeSecurity, scope64LowercaseHex);
const tag = await integrity.seal(serializedState);
const intact = await integrity.verify(serializedState, tag);
const verifier = createNativeSignatureVerifier(nativeSecurity, trustedHostKeys);
const valid = await verifier.verify(signedPayload);
const info = await createNativeFileInspector(nativeSecurity).inspectFile(
  "staging/module/index.bundle",
);
```

没有隐式 RN 依赖、JS 加密替代或新增取消／dispose API；在途 promise 继续按原生现有队列语义完成。Store 包装错误并保留 cause，Integrity 脱敏原生错误，signature／digest／inspection 保留原生异常传播。接入方不能假设所有错误具有相同诊断字段或日志策略。

## `.1` 传输与 `.2` iOS 保真修复

真实 RN/Hermes 验证发现两个既有缺陷：Android／iOS 的直接参数与 map 字符串在 NUL 处截断，存储、SHA、P-256 与 HMAC 输入均受影响；Harmony API23 的旧 plaintext decoder 将 NUL 读成空格。ASCII 与不含 NUL 的 Unicode／emoji 正常，不能把问题泛化成全部 Unicode 损坏。

SDK `.1` 与移动原生库 `.1` 配套使用，自动选择可选 `executeEncoded`。这是实际运行修复，不是元数据改版。请求／响应只让可打印 ASCII JSON 穿过 RN 桥，原生 JSON 恢复完整 UTF-16 文本，再调用旧操作一次。旧九方法保留；直接调用它们仍有既有文本限制。Harmony `.1` 不需要该入口，只替换凭证 plaintext decoder；SDK 仍走其原八方法。

请求精确字段为 `protocolVersion:1`、`operation`、`arguments`；响应精确字段为 `protocolVersion:1`、`value`。版本必须为数字，不能是布尔值。两端限制可打印 ASCII 和 6295552 字符；解码后还执行原有 UTF-8 大小、namespace、路径和密码学校验，不接受孤立 surrogate。传输格式错误或原生调用失败均不转走旧入口。

| operation   | arguments                                | value                |
| ----------- | ---------------------------------------- | -------------------- |
| read        | namespace、key                           | string 或 null       |
| write       | namespace、key、value                    | null                 |
| delete      | namespace、key                           | null                 |
| verify      | algorithm、payload、signature、publicKey | boolean              |
| sha256      | payload                                  | 64 位小写 hex        |
| inspectFile | handle                                   | size、sha256         |
| seal        | scope、payload                           | canonical base64 tag |
| verifySeal  | scope、payload、tag                      | boolean              |

claimReleaseRealm、Boot、Session 或发布准入均不进入该通用传输白名单。SDK 没有 executeEncoded 时保留正确自定义 ports／Harmony 的既有路径；当前标准 npm 图将 SDK `.3` 的可选 native peer 精确锁定 `.3`。SDK 实现与 `.1` 相同，精确 peer 确保获取 iOS 后续修复。只升级 JS 不能修补旧移动二进制，也不能推导其他原生模块的字符串桥已修。

持久化格式和文本转换要分别判断：Harmony 旧密文中完整的 NUL 可以由新 decoder 恢复，不需重写；旧移动桥在加密前已丢弃的后缀无法还原。新库读取实际存在的旧内容，并保留原密钥和格式；降级到旧二进制仍会重新遇到旧转换缺陷。原包和红例证据保留，修复通过新版本交付。

iOS `.1` 的实际运行进一步发现首个 U+FEFF 被 Foundation JSON 解析和 Keychain UTF-8 解码丢弃；字段名同样受影响。`.2` 修复版以临时 ASCII 前缀保护每个 JSON 字符串 token 和 Data 解码，恢复后再执行精确字段、重复键及原有校验，不改变 wire version 1、密文或密钥。原 `.1` 归档与失败记录保留；`.2` 已独立完成重新安装和系统验收，未沿用 Android `.1` 的结果代替 iOS 修复证明。

技术取舍与验收依据见 [ADR 0007](adr/0007-security-text-transport.md)。

## 原生安装边界

Android 通过正常 RN CLI autolinking 注册 Security，NativeStorage `.1` 提供共享文件提交助手。Storage 自身没有 ReactPackage，消费应用仍需按[Android 指南](../../packages/foundation-native-security/ANDROID.md)显式包含已安装 Storage Gradle project。这是宿主依赖配置，不复制核心实现；实际薄壳对模板的必要配置差异应保留。

iOS 正常 `pod install`，唯一 `FoundationSecurity` 实现由新 Pod 提供。必须移除旧宿主编译引用，避免同名类重复。Security 自身不引用 iOS Storage 实现；跨平台 npm 依赖仍可能使 autolinking 构建该 helper Pod。实际 Keychain 所需应用身份、签名与 entitlement 由消费宿主提供，详见[iOS 指南](../../packages/foundation-native-security/IOS.md)。本机 Simulator 的测试身份不代表正式签名或真机已验收。

Harmony HAR 精确依赖 RNOH 与 NativeFiles，通过 OHPM 正常消费二进制 HAR，并在顶层 override 到实际验证的 RNOH／Files 产物。NPM NativeFiles 为可选 peer，移动端只用 Security 时不强制引入另一个 Files 桥。Security 的 ETS／C++ package 各注册一次。既有三个宿主文件只转发 canonical classes，Boot／Bundle／Release 引用同一套 helper 和静态串行队列。

独立 HAR 使用 FoundationSecurityError，主宿主通过仅原生可配置的 factory 保留旧 HTTP FoundationError 构造身份；factory 不进入 JS 桥。不能为一个错误类把完整 HTTP 实现带入 Security，也不能在旧宿主上默换依赖方可能观察的错误身份。

## 必须保留的持久化 ABI

| 平台    | 凭证数据                                                                                                                                                                           | 完整性域                                                                                        |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Android | noBackupFilesDir/foundation-secure；SHA-256(namespace + NUL + key) 文件名；foundation.aesgcm.v1；FSV1 + 12 字节 IV + GCM ciphertext/tag；AAD 绑定 host packageName、namespace、key | foundation.integrity.hmac.v1.scope；payload 绑定 release-state 域、host appId、scope、原文      |
| iOS     | Keychain foundation.secure.mainBundleId.namespace 服务、key account；WhenUnlockedThisDeviceOnly                                                                                    | foundation.integrity.mainBundleId.v1 服务、scope account；32 字节 secret 与应用身份绑定 payload |
| Harmony | filesDir/foundation-secure；现有 namespace/key hash alias；version1 nonce/ciphertext JSON；AES-GCM 的 alias/v1 AAD 与空值前缀                                                      | generic foundation.state.v1.scope 与原生 Boot foundation.boot.v1.scope 分开，payload 域也不同   |

Java namespace、Pod bundle 或 HAR 名称都不能替换实际宿主 appId。抽取不更换密钥、不重写已有记录格式，也不以生成新密钥掩盖旧记录读取失败。原生缺 key、损坏记录、HUKS 查询错误及不可信路径继续拒绝。

Android 拒绝大小写不敏感的 foundation-session／session-v2 前缀；iOS 保留大小写敏感的 session-v2／foundation-session-v2 前缀；鸿蒙保留既有 alias／根目录与原生专用域隔离，不在抽取时静默添加同一 denylist。Generic HMAC、加解密与验签不是调用者身份认证、单调防回滚或任意 JS 隔离。Native Session、Boot 和 ReleaseAuthorityStore 的密钥及准入不能被 generic API 替代。

## 已验版本与边界

| 版本 | 结论                                                                                                     |
| ---- | -------------------------------------------------------------------------------------------------------- |
| `.0` | 完整能力抽取；真实系统随后暴露移动 NUL 输入截断、鸿蒙 NUL 读成空格。保留原包，不作为完整文本的最终候选。 |
| `.1` | 修复移动 ASCII 传输和鸿蒙 decoder；iOS 实测首 BOM 丢失，保留红例与原包。                                 |
| `.2` | 移动双端四阶段、鸿蒙五阶段真实升级／只读降级／恢复通过；相同身份、旧数据和 OS 密钥保留。                 |
| `.3` | 当前安装文档／精确 peer 修复版；实现和声明保持 `.2` 字节，二十包分发验收已完成，系统行为明确继承 `.2`。  |

Android 旧 INPUT 在 NUL 截断，但旧 RETURN 可完整返回新版写入的 NUL 文本；iOS 旧版返回 prefix。两端旧输入都不能验证完整新 NUL MAC。鸿蒙旧版读回空格，原生完整输入 MAC 仍可验证。密文格式兼容不能概括这些行为差异。

鸿蒙官方 API 在本次 API23 沙箱拒绝创建符号链接（13900012）；该 OS 负例为 NOT_VERIFIED，其余真实文件、目录／traversal、八操作和完整性检查通过。测试专用同 UID helper 只创建夹具，恢复原样生成器壳后再执行严格检查，没有增权或绕过 OS。

`.2` 证据：[主控封存](../../artifacts/foundation-v2/native-security/verification-native2.json)、[Android](../../artifacts/foundation-v2/native-security/mobile/android-published-native2-r1/runtime-report.json)、[iOS](../../artifacts/foundation-v2/native-security/mobile/ios-published-native2-r1/runtime-report.json)、[Harmony](../../artifacts/foundation-v2/native-security/harmony/runtime-next2-r6/verification.json)。源码 ports、实际构建、OS 操作和正式发布是不同范围；早期捕获源码三阶段对照也不冒充实际已归档包升级。

设备锁定、硬件密钥、系统压力、真机及完整 Session／Boot／发布链未由本批证明。长期包源与远端 runner 按用户要求暂缓。[可复跑工具](../../tools/runtime-acceptance/SECURITY.md)说明测试身份、签名、产物和清理方式，测试入口不作为正式产品依赖。

## 持续回归

`npm run delivery:test` 与 `ci/Jenkinsfile.sdk-delivery` 保留可移植 SDK／边界回归。`npm run delivery:security-ios-test` 与独立 [macOS CI 配置](../../ci/Jenkinsfile.security) 执行实际 Foundation 解析／UTF-8 代码回归，RN 宏和 Keychain 返回为显式 ports，不操作真实 Keychain；该门禁不能放进 Linux job 后靠 skip 表示通过。CI 配置已落地，远端 runner 尚未部署。真实模拟器与原生安装升级另按本批运行报告验收。

`.3` 分发证据：[二十包与哈希](../../artifacts/foundation-v2/security-documentation/packages-sha256.json)、[两个实体消费者](../../artifacts/foundation-v2/security-documentation/installed-consumers.json)、[本机包源](../../artifacts/foundation-v2/security-documentation/registry/verification.json)、[当前安装文档](../../artifacts/foundation-v2/security-documentation/independent-packaged-documents.json)。门禁只校验标记内的第一方当前坐标，全文语义和外部版本仍需要评审。
