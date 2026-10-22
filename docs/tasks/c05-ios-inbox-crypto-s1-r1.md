# C05 iOS Inbox Crypto S1 r1：native-private active 封装

本片在独立 candidate 实现 iOS S1，不改旧 codec/Files/purpose，不接 key discovery/bootstrap、floor、WAL、Session、Host、React 或 OS 投递，不创建或安装额外探针 App。S1 只有私有密码候选，不代表 Stable/Received/Current/ready/grant。

## 文件与 API

明确作者合入允许集只有以下 7 文件：

1. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxCryptoV1.h`
2. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxCryptoV1.mm`
3. `apps/mobile/ios/Boilerplate/FoundationDeepLinkInboxCryptoKitV1.swift`
4. `apps/mobile/ios/Boilerplate.xcodeproj/project.pbxproj`（仅两个 Sources、三个 fileRef/group）
5. `packages/foundation-native-debug/ios-deep-link-inbox-crypto.test.mjs`
6. `packages/foundation-native-debug/test-tools/DeepLinkInboxCryptoIOSRunner.mm`
7. 本文档。

只读复用完整 `FoundationDeepLinkInboxCodecV1.h`，SHA256 `080eacfaa4227ed36e6f634539a4fdee0e83f0573cb8ed6780545ba6088bae2f`；Root 已冻结跨端 `c05-inbox-crypto-v1.json`，SHA256 `79598dbaa3473178cfa355db0d80deeadaecddcd37308b5432b9131f8059f0f7`；reference generator 同样只读。没有 fork/简化 schema/URL/数值/TTL/successor 规则。

`FDIE1::SealActive(NSDictionary*, const FDIC1::Scope&, NSData* existing32ByteKey)` 返回防变 frame bytes；`FDIE1::OpenActive(NSData* frame, scope, key)` 返回 `shared_ptr<const CryptoCandidate>`。候选构造器私有、不可复制；canonicalBytes/ledger 返回防变的新快照，frameHash 为准确完整 frame SHA256，description 固定 `CryptoCandidate(private)`，不导出 raw key/path 或授权。

key 是 native 调用方明确提供的恰好 32 字节材料。没有获取、生成、派生、持久化 key，没有借旧 Session/Boot/candidate key 作为来源，也不声称 Keychain/ThisDeviceOnly/不可导出/安装授权。Swift 使用公开 CryptoKit `SymmetricKey` 与 `AES.GCM`；未采用 CommonCrypto SPI。只在本 TU 控制的 mutable plaintext/key scratch 上通过公开 `memset_s` 清零；不可宣称 Foundation/Swift/CryptoKit/系统全部副本或候选 plaintext 被安全擦除。

## 精确协议及拒绝顺序

完全复用 Android S1 frame：`FDIB`+byte1 format+byte1 active role+U32BE sealedLength，10 字节 header；sealed 为 nonce12+ciphertext+tag16，whole=plain+38。plain 非空且≤524288，whole≤524326，拒任何未知 role/version/magic、unsigned 越界、长度不等、trailing/truncation。

AAD 是 ASCII `foundation-deeplink-inbox-aead-v1`、NUL、header10B，再依次 U32BE byteLength+appId/inboxInstallation/platform/`native-deep-link-inbox-active-v1` ASCII。expected scope 来自 native 参数，平台只接受 ios，app/UUID 沿原 codec 规则；不从 frame 选择用途或 scope。ledger 内 purpose 仍是旧 `native-deep-link-ingress-v1`。

seal 先 scope、完整旧 Encode→Decode→Encode snapshot 和大小检查，再读取 key/调用 AEAD；生产调用 `AES.GCM.seal` 时省略 nonce 参数，由 CryptoKit 获得真实随机 nonce，无 deterministic nonce 注入接口。open 先 scope、bounded frame 防变副本、完整 header/长度检查，再检查 key/真实 AEAD 认证，最后旧完整 Decode→Encode 并与认证明文逐字节相等。有效 tag 不能让非 canonical JSON/duplicate/非法 UTF8/unknown/不合法完整 ledger 通过。

错误固定为 `FoundationDeepLinkInboxCryptoV1` NSException，reason 仅 `E_INVALID_REQUEST`、`E_INBOX_CAPACITY` 或 `E_INBOX_AUTHENTICATION`，userInfo=nil；Swift 内部错误也换为固定 NSError 且无底层 cause，外层不暴露该 NSError。没有 key/tag/link/path/cipher 或原异常消息输出。frame/scope/ledger 的 preflight 不读 key；wrong/missing/非32B key 或 AEAD 失败统一认证错误。

Swift 明确 `@objc(FDIInboxCryptoKitV1)` runtime name 和两个 error: selector；ObjC++ 内部 ABI 声明不依赖 App 模块名，便于生成工程复用。真实 swiftc emitted `-Swift.h` 由 host 和三 SDK compiler 调用验证 class/method/error/result 类型；不是 grep 字符串模拟链接。App 现有 bridging header 使 internal @objc API 出现在该 App 的生成头中，未将 bridge 作为 RN/通用 seal 服务注册。

## 执行证据与准确统计

```sh
FOUNDATION_IOS_INBOX_CRYPTO_TESTS=1 node --test packages/foundation-native-debug/ios-deep-link-inbox-crypto.test.mjs
```

最终便携 copy 不依赖 candidate metadata、绝对作者路径或 Root 输出。默认 0 pass / 3 明确 skip；opt-in 3/3，0 skip，0 fail：

- Node 独立 reference 精确重生成 + 54 次固定 AEAD open，完整检查 frameHash/AAD/bytes。两平台公开 synthetic key/nonce 仅用于测试 reference，未改 frozen golden。
- macOS 主机完整新 ObjC++/Swift + 旧完整 codec 真实 CryptoKit 执行 **392 个命名合同例**：12 iOS 正向、随机 seal/open、15 iOS 认证后严格负例与 cap+1、27 Android scope 互拒、每个 nonce/cipher/tag 字节篡改、header/unsigned长度/trailing/truncation/cap、pre-key sentinel、opaque error、key32B、候选防变与 native input 不保留。私有构造器另经真实 compiler 负编译；Node 独立 open 12 份 native 随机 seal，逐 bytes 比对明文。
- 三真实 SDK：arm64/x86_64 iOS Simulator、arm64 iPhoneOS，各编译完整生产 `.mm` 与 `.swift`，真实生成头契约 object，再混合链接 dylib。无 TestBackend、抽取 TU、替代实现或设备执行。

64 次随机 nonce 采样无重复是一条命名例中的内部动作，不额外计 64 cases，不证明随机性或永不重复；12 次 Node native-seal open 和 54 reference 是独立密码学对照统计，不与 392 相加为 native cases。Android 向量在 iOS 只计 expected platform preflight 拒绝，不称 Android Crypto provider 测试。本次主机 CryptoKit 不是 iOS Simulator runtime/物理设备或 Keychain 验证。

首轮真实 `.mm` 编译暴露 Darwin 无 `explicit_bzero`、C++ ADL `Encode` 歧义；改公开 `memset_s` 和私有 `EncodedSnapshot` 后重编通过。首次 harness 将负例不存在的 plainBase64 当输入失败，改为真实 CryptoKit 认证解包公开 +1 frame 后测试 seal 容量。首次 SDK symbol 检查误用 `nm -g` 忽略 internal Swift ObjC class，本地 class 实际存在，改完整 nm 观察。所有失败日志保留，未改 golden/旧 codec 或放松 predicate。

## 现有 mobile 完整 target 实际集成

`integration/workspace` 为现有 mobile App/Pods/RN 依赖的独立 APFS clone，不 pod install，不联网，不修改 Root。构建前 85656 regular file 与 Root 逐项 dev/ino 不同；9333 symlink canonical 目标全在 candidate；加三个新作者文件后 85659 输入 SHA 已完整冻结。实际 App target pbx 仅注册两 Sources，旧 SwiftUI/cache/Host/App 逻辑保持复制时输入。

现有 Boilerplate workspace/scheme，Debug、generic iOS Simulator、arm64，新的独立 DerivedData/module/cache/TMPDIR，NODE_BINARY 显式且 RCT_NO_LAUNCH_PACKAGER=1。完整 xcodebuild 2026-10-15T22:19:16Z→22:20:26Z、exit0/BUILD SUCCEEDED；完整 codegen/Pods/new Swift/new ObjC++/最终链接实际执行。官方 Debug Simulator 流程明确跳过 JS bundling，不冒称新的 JS bundle 或运行验收。

实际输出 `Boilerplate.app` 50 文件/102212780 字节，CODE_SIGNING_ALLOWED=NO，未签名、未安装、未启动。Debug 入口可执行文件的主体在 `Boilerplate.debug.dylib`，新 SealActive/OpenActive/CryptoKit runtime class 实际出现在该 dylib。真实 target 的 `Boilerplate-Swift.h` 另编译 ObjC selector 契约：包含 UIKit/RCTAppDelegate 公共头、关闭独立 compiler 的 modules 后通过；这不是改生产 target flags。前期独立生成头尝试缺 superclass/module/C++ folly 环境等失败原日志保留，完整 App target 本身首次构建即通过。

94 项 Root native/项目/锁/关键脚本 before/after 无漂移；Root 依赖与服务未写，全部实际构建输出留在 candidate。完整产物、实际两个 object、真实生成头/response/link list、SDK dylib/objects、host raw/commands、完整 App bytes 和输入摘要随本片证据归档。仅 S1 片在候选中编译进入完整 App，没有生产 caller，不等于 App 已启用 Inbox 能力。

I-G 已经独立验收并按另一个 cleanup 合同精确卸载 G / shutdown E4BC，原 319 文件归档不变；S1 没有启动或安装任何 App、设备。正式 S2 key/discovery/bootstrap、S3 WAL/floor、S4 Store/session/OS glue 均在本片范围之外。
