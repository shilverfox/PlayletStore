# Foundation Security

源码状态：Android/iOS Keychain/Keystore、P256 验签、文本 SHA-256 与受控文件流式摘要已实现；Node 协议测试通过。原生构建和设备验收由主 agent 执行，未通过的设备不作为已交付支持平台。

## 可信签名与制品摘要

`createNativeSignatureVerifier(binding, trustedKeys)` 接收宿主固定可信 keyId → 公钥映射。manifest 只选择 keyId，不能自带任意公钥进入可信集合。签名算法固定 `ecdsa-p256-sha256`，签名使用 DER ASN.1 base64，公钥使用标准 91 字节 SPKI DER base64；拒绝其他 EC 曲线。Node crypto 的 prime256v1 公钥导出和 `sign('sha256',...)` 是对应工具格式。

Android 使用 `java.security` 的 EC/X509EncodedKeySpec 和 SHA256withECDSA；iOS 检查标准 P256 SPKI 算法前缀，将 65 字节非压缩曲线点交给 SecKey，调用 ECDSASignatureMessageX962SHA256。签名不匹配返回 false；不可用/格式错误显式失败。签名 key rotation、可信 root 管理和撤销策略仍由宿主/控制面提供。

`createNativeDigest(binding)` 返回小文本 digest 函数，适合 canonical manifest JSON，UTF-8 最大 1 MiB。`createNativeFileInspector(binding)` 仅传受控相对 handle，原生按 64 KiB 分块计算 SHA-256 和字节数，最大 512 MiB。不读取 bundle 到 JS，也没有 bundle Base64 传输。

## 安全存储

`createSecureStore(binding, namespace)` 提供 read/write/delete，namespace 和 key 为长度 ≤128 的 `[A-Za-z0-9][A-Za-z0-9._-]*`，value 为 UTF-8 ≤64 KiB。不存在返回 null；验证或 native 失败抛错，绝无普通 KV、明文文件或内存缓存 fallback。

Android：AndroidKeyStore 创建 AES-256-GCM key，别名 `foundation.aesgcm.v1`；每次加密随机 12 字节 IV、128 位 tag，并绑定 package/namespace/key 为 AAD。记录以 FSV1 + IV + ciphertext 格式保存在 noBackupFilesDir/foundation-secure，文件名为 namespace/key 的 SHA-256。写入独占临时文件、fsync、原子替换；Keystore key 丢失或 tag 不匹配导致 read 失败，不重新生成 key 后伪造空数据。

iOS：Keychain GenericPassword，service 包含 bundle ID 与 namespace，account 为 key，使用 WhenUnlockedThisDeviceOnly。锁定设备读取失败、Keychain 返回错误均显式上报。未实现 biometric 门禁、硬件安全级别检测、master-key rotation、迁移及重装会话策略；这些不是当前接口的默认承诺。

namespace 必须由宿主固定/派生为 app/environment/account 作用域，不能把让业务任意输入 namespace 等同于原生权限隔离。SessionManager 接入时负责退出/切环境/切账号的删除与代次取消，Keychain/Keystore 不自行管理业务会话。

## 注册与接口

宿主注册 Android FoundationSecurityPackage，iOS Sources 纳入 FoundationSecurity.mm。NativeModules.FoundationSecurity 方法：

- read(namespace,key) → string|null
- write(namespace,key,value) / delete(namespace,key) → void
- verify({algorithm,payload,signature,publicKey}) → boolean
- sha256(payload) → 64 位小写 hex
- inspectFile(handle) → {size,sha256}
- seal(scope,payload) / verifySeal(scope,payload,tag)：应用与scope绑定的HMAC-SHA256状态完整性，scope为64位lowercase hex、payload最大1MiB UTF-8；缺失verify密钥返回false，不创建新密钥。`createNativeIntegrity`校验Unicode/规范Base64/返回类型，原生异常不暴露payload或key。
- claimReleaseRealm()：A/I每个原生module实例仅允许一次领取realm身份，宿主还需在执行remote前检查全局状态。

纯 TS 模块不自行 import RN，binding 由宿主注入。Node 测试用独立 Node crypto 绑定验证协议格式，不冒充 SecKey/AndroidKeyStore 运行证据。

验证：`node --test packages/foundation-security/*.test.ts` 共14项；`tsc -p packages/foundation-security/tsconfig.tests.json` 严格检查。新增scope/Unicode/1MiB/规范tag及异常脱敏回归。Android/iOS实际HMAC与CAS/重启证据见[原生发布消费报告](../../docs/tasks/native-release-consumer.md)。iOS用Keychain保存随机secret，不能宣称SecureEnclave硬件不可导出；接口不会将密钥返回JS。完整安全迁移/轮换/设备矩阵仍待。
