# B15b 原生密钥 possession canonical v1

状态：Root 冻结的独立纯编码/密码子任务输入。不是密钥入主协议验收，也不授予任何 Session、producer 或 Host 能力。原 candidate credential canonical v1、core wire 和完整 payload codec 均不改。

目标是证明原生当前持有的 candidate key 与首次入主计划的准确字节绑定。完整入主仍依赖受保护的 INTENT/BOUND/FINAL、已有安装材料认证的 P/R、真实 source/floors 和同一 composite C；单独验证此 HMAC 不构成原生授权。

输入是以下 exact 对象。拒绝遗漏、未知键、null、布尔数值、强制转换、非整数或不等于 1 的版本。只有 appId/installation 使用既有 Id：ASCII `/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/`；不 trim 或归一化。新 keyId/enrollmentTransactionId/sessionTransactionId 采用原生新生成的小写 UUID `8-4-4-4-12` 十六进制格式，固定 36 字节；这是新协议的定位约束，不改变历史 sourceFloors 内原 iOS 事务 UUID 大小写。

```ts
type CandidateKeyPossessionTargetV1 = Readonly<{
  formatVersion: 1;
  purpose: "session-candidate-key-binding-v1";
  algorithm: "HMAC-SHA256";
  candidateCanonicalVersion: 1;
  appId: Id;
  installation: Id;
  keyId: LowercaseNativeUUID;
  enrollmentTransactionId: LowercaseNativeUUID;
  planCipherHash: Hex32;
  sourceSessionCipherHash: Hex32;
  compositePrepareCipherHash: Hex32;
  sessionTransactionId: LowercaseNativeUUID;
  sessionCandidateCipherHash: Hex32;
  challenge: Hex32;
}>;
```

`Hex32` 严格为 64 个小写十六进制字符，消息中解码为准确 32 字节；不接受大写、前缀、空格或其它长度。普通对象接口的上游必须已经使用严格原始 JSON parser 拒绝重复 decoded key、非法 UTF-8 与孤立 surrogate。纯编码接口不会恢复对象构造前已丢失的原始文本信息。

消息字节顺序固定为：

```text
ASCII("foundation-session-candidate-key-possession-v1") || 0x00
|| U32BE(1) || U32BE(1)
|| TEXT("session-candidate-key-binding-v1")
|| TEXT("HMAC-SHA256")
|| TEXT(appId) || TEXT(installation)
|| TEXT(keyId) || TEXT(enrollmentTransactionId)
|| HEX32(planCipherHash) || HEX32(sourceSessionCipherHash)
|| HEX32(compositePrepareCipherHash) || TEXT(sessionTransactionId)
|| HEX32(sessionCandidateCipherHash) || HEX32(challenge)
```

`TEXT` 是 `U32BE(ASCII byte length) || exact bytes`，不是 JSON、字符数量或 native-endian 数值。两个 U32 分别是绑定格式和 credential canonical 版本。输入的每个可变字段都必须改变消息；四个固定字段也须逐一验证。消息最大长度准确为 **906 字节**，由上述固定字段和边界直接计算，测试以最大 appId/installation 实际验证，不能预留任意 padding。

Android 使用真实传入的 `SecretKey` 直接执行 JCA `Mac(HmacSHA256)`，不读取 encoded、不构造替代 SecretKeySpec；iOS 使用 native NSData 32 字节独立 candidate key 执行 CommonCrypto。公开 synthetic key 仅用于测试。输出为 32 字节 HMAC，比较接口仅对两个准确 32 字节值作固定长度 constant-time 比较，31/33 字节必须拒绝。错误只暴露固定无材料错误码；不输出 key、消息、TAG 或 P/R/C 私有绑定。

实现应提供纯 `canonicalBytes / possession / constantTimeEqual32 / matches`；不提供 key 创建、查询、重建、React export、文件 I/O、latch 更新或业务 credential mint。后续 native wrapper 必须控制 key handle，只有 FINAL 后才允许正常 credential mint；BOUND 仅允许这次入主的准确 C 发布与私有 possession 校验。任何纯 helper 成功不能替代该门禁。

共享输入：[公开 synthetic fixture](../../packages/foundation-native-debug/test-cases/key-possession-v1.json)，17 组 golden、81 组反例；[生成器](../../packages/foundation-native-debug/test-tools/generate-key-possession-v1-fixtures.mjs) 的 `--check` 应逐字节一致。最大 906 字节和黄金消息/HMAC 必须在不同语言中独立复算，再用于双端原生验收。fixture 只含公开材料，不是生产 key 导入入口。

验收使用共享公开 synthetic goldens，并在两端实际 native helper 中验证：所有可变字段的独立扰动、最大 ID、字段分帧、UUID 和 hex 严格性、exact 键、原生高精度版本值、输入不变，以及每个 TAG 的逐字节篡改和长度反例。Android SDK、iOS SDK 编译证据需与源码 SHA 同源。新的共享 fixture 不得修改既有 19 组 credential canonical golden。
