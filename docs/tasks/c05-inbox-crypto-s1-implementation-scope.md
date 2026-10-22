# C05 Inbox S1：active认证封装实施范围

2026-10-16。Root审定[只读缺口提案](c05-inbox-store-crypto-wal-next-proposal.md)，21项输入SHA与当前源一致。先Android独立候选实现并冻结跨端公开测试向量，iOS随后按相同格式实现；当前仅授权S1，不把提案中的S2/S3/S4视为已批准实现。

- [x] S1范围：新增native-private active frame/AAD与真实AES-GCM、既有完整ingress codec的认证解码；不修改旧codec或Session/Image用途。
- [x] frame精确为`FDIB`四ASCII字节、format byte1、role byte1、U32BE sealedLength，共10B header；sealed为nonce12+ciphertext+tag16，无额外尾部。plaintext须为旧codec产生的canonical UTF8，最多524288B；whole最多524326B，小于既有768KiB物理上限。
- [x] AAD精确为ASCII `foundation-deeplink-inbox-aead-v1`、NUL、header10B，再依次U32BE长度前缀和appId UTF8、inboxInstallation ASCII、platform ASCII、purpose ASCII。active封装purpose固定`native-deep-link-inbox-active-v1`，不替换ledger原purpose `native-deep-link-ingress-v1`。
- [x] expected scope来自native参数，沿旧codec app/UUID/platform规则；非法scope/frame/长度/角色在调用密码原语前拒绝。open有界检查后AEAD认证，再完整codec decode且必须与重新encode canonical bytes一致。sealed输入不能选择expected scope或用途。
- [x] seal必须真实native随机nonce，生产无nonce注入；Android既有SecretKey不读取encoded，也不借接口声明证明256bit/KeyStore来源。iOS后续严格32B native材料亦不冒充ThisDeviceOnly来源。
- [x] 返回封闭防变副本，只是认证候选，不叫Stable/Received/Current/Grant。所有错误固定opaque且不带cause/path/link/key/cipher/tag，不接JS/React或通用seal服务。
- [x] 测试采用明确synthetic32B key、独立Node reference固定nonce仅open向量；真实JCA往返/篡改/错scope/严格ledger/最大bytes+1、完整SDK编译与源码冻结。循环或随机样本不冒充随机性证明/正式Keystore能力。
- [x] Android实现已Root独立444主机JCA、54加密对照、完整SDK/Kotlin及CI r11验收合入，[范围与证据](c05-android-inbox-crypto-s1-root-validation.md)；iOS后续独立对应，不提前计双端通过。
- [x] Android 真实 ART/AndroidKeyStore 三进程 69 条命名断言及原 frame 冷读已独验；[端上范围](c05-android-inbox-crypto-appuid-root-validation.md)。probe 自建 alias/loader 不等于正式 S2；iOS S1 CryptoKit 对应实现正在独立 candidate 开发。
- [ ] 正式existing-key来源、OS discovery/首次bootstrap、受保护head、prepared/WAL、Store/OS投递与唯一Session接线属于后续S2/S3/S4。S1没有生产调用者，不生成密钥、不创建文件、不开放capability。

旧Files prepare-only保持RO；本次不改变其权限、六leaf/预算，不拿旧Session key、candidate key、Boot key或旧domain冒用Inbox授权。Root总控与最终验收，子agent仅在独立候选写新增S1文件。
