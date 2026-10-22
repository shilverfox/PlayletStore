# B15b 双端原生 key possession v1 纯函数

状态：纯原生实现与 host native/SDK 编译验收已完成，待 Root 独立复验。OS key/latch provider、首次入主、Session/React/Host 接线不在此片；本函数成功不授予任何能力。

实现严格消费 [Root 冻结合同](b15b-candidate-key-possession-v1.md) 的 exact 14 字段。两个版本必须是准确数值 1（非 bool，不经高精度到 double 的先行舍入）；app/install 仍为既有 ASCII Id，三项新 UUID 必须 lowercase 36 字节，五项 hash/challenge 必须 lowercase hex32。消息固定分帧，最大实际为 906 字节。不修改旧 credential canonical、full codec、policy、composite 或共享 fixture。

## Native API

Android `FoundationSessionCandidateKeyPossessionV1`：

```kotlin
canonicalBytes(target: JSONObject): ByteArray
possession(target: JSONObject, key: SecretKey): ByteArray
constantTimeEqual32(left: ByteArray, right: ByteArray): Boolean
matches(target: JSONObject, key: SecretKey, expected: ByteArray): Boolean
```

`MAX_MESSAGE_BYTES=906`。无材料错误为 `InvalidInput/E_INVALID_REQUEST` 或 provider 失败时 `CryptoUnavailable/E_CRYPTO_UNAVAILABLE`。直接将传入的 native SecretKey 交给 JCA Mac，不读取 encoded，不构建替代 key。原生 wrapper 负责独立 HMAC key 的 handle、大小/算法/latch 生命周期和所有授权门禁。

iOS `FoundationSessionCandidateKeyPossessionV1.h`（Objective-C++，无旧 helper 依赖）：

```objc
NSData *FCKP1Canonical(NSDictionary *target);
NSData *FCKP1Possession(NSDictionary *target, NSData *nativeKey);
BOOL FCKP1Equal32(NSData *left, NSData *right);
BOOL FCKP1Matches(NSDictionary *target, NSData *nativeKey, NSData *expected);
```

均为 native-private static 函数；`FCKP1MaxMessageBytes=906`。传入准确 32B native key 材料，由 CommonCrypto 计算。异常 name 为 `FoundationSessionCandidateKeyPossessionV1`，reason 固定 `E_INVALID_REQUEST`。不会查询、创建、导出 OS key，也不接受 JS key。

两端比较只在两值均为 32B 时执行固定长度 constant-time primitive/循环；31B/33B 返回 false。`matches` 的错误 expected 长度也只返回 false，不签发、重建或恢复任何授权。

纯对象接口无法恢复上游 parser 已经舍弃的原始信息。wrapper 仍须先使用严格原始 JSON parser，拒绝重复 decoded keys、非法 UTF-8 和 surrogate；本接口不会冒充原始 parser。

## 实际验证

`packages/foundation-native-debug/key-possession-native.test.mjs` 编译实际两个新 production helper，未以 reference model 替换。执行两个独立 native suites：

- 每端 17 组 golden：逐字节 canonical、实际长度、SHA-256、实际 HMAC 全一致；最大 app/install 消息确为 906B。
- 每端 81 组共享负例：exact keys、版本、UUID、hex、ASCII ID、null/Unicode/surrogate 等全部拒绝，错误不含材料。
- 每端每 golden 的 32 个 TAG 位置逐一篡改，共 544 次；equal 和 matches 都拒绝。另拒绝 31B/33B TAG。
- 每端两个版本字段各四个高精度/指数原生反例，共 8 项，不因 double rounding 接受；准确原生 decimal 1.0000 与整数 1 的消息相同。
- positive 输入前后不变；K 返回 message 的外部修改不影响下一次结果。iOS 返回独立不可变 NSData。iOS 31B/33B native key 材料均以固定错误拒绝。
- Kotlin 2.1.20/JDK17 使用 synthetic SecretKeySpec 运行 JCE；另以实际 Android SDK android.jar 编译 production 源码。
- Objective-C++/CommonCrypto 在 macOS native 执行；另以 arm64 iOS simulator SDK 编译。
- 测试前后核对新源码/测试及 Root 冻结合同、fixture、generator 和两个旧 credential helper 的 SHA 不变，精确删除自身临时目录。

运行：

```sh
FOUNDATION_NATIVE_KEY_POSSESSION_TESTS=1 \
  /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node \
  --test packages/foundation-native-debug/key-possession-native.test.mjs
```

默认未设置开关时会明确 skip，不可将 skip 当验收通过。测试 synthetic key 是公开 fixture；JCE provider 内部读取 synthetic SecretKeySpec 不代表生产 helper 导出 AndroidKeyStore key。此片没有 AndroidKeyStore/Keychain 设备运行证据，未创建 key 或 latch、未操作设备/服务/fixtures、未执行真实首次绑定或发布 composite。

源码清单与只读输入 SHA 在 `packages/foundation-native-debug/test-cases/key-possession-native-source.json`；实际日志在 `artifacts/p1-batch15b-native-key-possession-v1/`。Root 冻结合同及三个输入文件保持原 SHA。
