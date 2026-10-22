# C05 iOS Inbox Crypto S1：Root 验收

已精确合入 7 个作者文件：3 个 native Crypto 源、Xcode Sources 引用、测试 wrapper/runner 和结果文档。旧完整 codec、跨端 frame/AAD/golden 保持不变。

- [x] Root 在只有 8 个相关源/fixture 的独立拷贝实际执行 3/3，0 skip、0 fail：392 个 native 主机合同例，54 个 Node 固定向量解密和 12 个原生随机 seal 的独立 Node 解密。
- [x] 三 SDK 完整 Swift/ObjC++ 混合链接、生成 Swift header 的真实 selector 契约、私有 constructor 负编译通过。最终冻结与 Root 测试 8 个输入 SHA 完全一致。
- [x] 212 个归档成员长度、SHA、实际来源字节独立核对；归档 SHA `e55885b079279426f66f1f44046f07a4716638ba500a77aca0cd4ce81c58f643`。
- [x] 子 agent 的独立 CoW 工程完整 Debug arm64 Simulator target 构建通过。Root 核对完整 50-file App，并从实际 debug dylib 独立读取到新 Swift class 和 seal/open 符号。这不是 Root 第二次完整 Xcode 构建。
- [x] pbxproj 仅新增两个 Sources、三个 file reference/group；Root before SHA 准确匹配后合入，plutil 验证通过。
- [ ] 新 App 的运行、Keychain key 来源、生产 caller、Files/bootstrap/WAL 与 Session/Host 接线：本片未执行。

实现使用公开 CryptoKit AES.GCM，生产 seal 不接受 nonce 参数；先验证 scope/frame/容量，认证后调用完整旧 codec 并要求 canonical bytes 完全相同。固定错误不含 cause/path/link/key/cipher。32-byte native key 参数不证明 ThisDeviceOnly 来源；可控 mutable 副本清零不等于平台所有副本均清零。

完整 Debug target 按官方行为跳过 Simulator JS bundle，unsigned、未安装；不能据此声称新 Root UI 已运行。早期编译及生成 header 探索失败日志保留。后续统一 CI r12 包含本次合入与独立的 Root UI 修复，两者验收范围分列。

证据：[Root 报告](../../artifacts/p1-c05-root-ios-inbox-crypto-s1-r1-validation.json)、[Root 独立执行日志](../../artifacts/p1-c05-root-ios-inbox-crypto-s1-preliminary-tests.log)、[冻结清单](../../artifacts/p1-c05-root-ios-inbox-crypto-s1-r1/s1-archive-index-r1.json)。
