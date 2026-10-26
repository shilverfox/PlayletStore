# ADR 0007：以兼容的安全传输入口修复完整文本

状态：实施与运行验收中（2026-10-25）。适用于 Security `.1` 传输和 `.2` iOS 保真修复，不追溯改写 `.0` 验收范围。

## 依据

独立薄壳中的实际 RN/Hermes 验证发现，Android／iOS 的直接参数和 map 字符串均会在 NUL 处截断。旧存储读回 prefix，SHA 得到 prefix 摘要，P-256 接受 prefix 签名而拒绝完整输入签名，HMAC 无法区分仅 NUL 后缀不同的输入。不含 NUL 的 Unicode／emoji 正常。这是桥接输入缺陷，不能靠移动源码、模型测试或修改预期值解决。

对应原始记录：[Android](../../../artifacts/foundation-v2/native-security/mobile/android-string-diagnostic-r1/records.json)、[iOS](../../../artifacts/foundation-v2/native-security/mobile/ios-string-diagnostic-r1/records.json)。

Harmony 的实际输入哈希与 HMAC 保留完整 NUL；其旧凭证 decoder 在原生内部将 NUL 读成空格。独立原生 codec 对照确认 decodeToString 保留完整文本及非零 byteOffset。实际 API23 未观察到输入缓冲区变更，不能把上游其他版本的原地变更行为当成该设备事实。

[原生 codec 对照](../../../artifacts/foundation-v2/native-security/harmony/codec-diagnostic-r1/conclusion.json)与桥接诊断分别记录，不能混作同一种平台缺陷。

iOS `.1` 的实际 Keychain 与 Foundation 分层诊断还发现：标准 JSON 字符串解析和 UTF-8 Data 解码均会移除首个 U+FEFF。受影响的不仅是值，也包括字段名；带 BOM 的非法字段可能被归一化为合法字段。因此 `.1` 暂不能作为最终交付候选。见[分层诊断](../../../artifacts/foundation-v2/native-security/mobile/ios-bom-investigation-r1.json)。

## 决定

移动原生库新增可选 executeEncoded，旧九方法保留。SDK `.1` 自动选用这个入口，将八个共通操作编码为有界、可打印 ASCII JSON；原生恢复文本后调用旧操作一次，保留队列、namespace、错误和算法边界。响应也通过同样的 ASCII JSON 返回，再执行原有结果验证。错误或坏响应不回退旧桥。

Harmony 只修改凭证 plaintext 的一次解码，不为接口数量对齐增加传输层。JSON envelope、密钥、AAD、密文格式及 HMAC 域保持原样。Boot、Session、claimReleaseRealm 与发布权威不进入通用传输白名单。

采用 JSON 转义是为了复用标准解析器并避免维护另一套 UTF-8/Base64 转换；最坏长度按原有 1MiB 输入和六倍转义有界。代价是额外的编码、解析和内存复制，需要在相应限制内使用。此次修复留在独立能力库，未修改 RN 运行时或扩展已有补丁。

最终候选 SDK 与 native `.2` 配套交付，可选 peer 精确匹配。SDK `.2` 保持 `.1` 实现与公开声明，只提升精确 native peer；iOS `.2` 在每个 JSON 字符串 token 解码和 Keychain UTF-8 解码前临时添加 ASCII 前缀，标准解析后只移除这个前缀，再做原有严格验证。字段名、重复键与值均须保真，不能只修 read/write。原始协议和持久化字节不变；Android／Harmony 原生实现保留 `.1`。保留 `.0`／`.1` 原包、真实失败记录和实际已发布包的升级对照。旧移动写入前已经丢弃的后缀无法恢复；Harmony 旧密文保留的完整文本可以由新 decoder 读取。降级到旧二进制仍有其旧缺陷，不以数据格式兼容掩盖这一点。

## 验收与后续

必须分别通过旧接口保护、新帧负例、SDK ports、安装后公开声明与行为、实际原生构建和真实系统运行；在同一测试身份下保留旧数据与 OS 密钥，验证旧版、修复版、降级及恢复。正式签名、真机、其他 RN 组合分别记录。Harmony API23 的正式应用沙箱拒绝通过官方 API 创建符号链接夹具（13900012）；该 OS 负例明确未验，其余操作继续独立验收，不能以不存在的路径或源码 ports 替代真实符号链接。

此次结论不代表 Files、HTTP 等其他字符串桥自动修复。后续按实际任意文本字段审计影响，逐项复现后决定是否复用传输方案。协议细节与本批验收状态见[Security 接入](../security-integration.md)。
