# C05 Android Inbox Crypto S1：真实 ART/Keystore 独立验收

Root 已验收真实 Android API34/arm64 模拟器上 3 个进程、同一 App UID10141 的 69 条命名断言。CREATE/EXERCISE/COLD-READ 分别为 13/44/12 条；PID 为 2045/2141/2474。

- [x] 102 个归档成员与当前证据逐字节匹配；归档 SHA `caac61bca23f6229412a4a243e8a0f486653222950a65373d8b869bf4544b8b6`。
- [x] 36 个端上执行前冻结输入、2 个完整 Root 生产 TU 保持一致；APK 中 DEX 与构建输出一致。
- [x] 实际安装 APK 的 SHA 与冻结包相同，APK 签名验证通过。
- [x] 真实 AndroidKeyStoreSecretKey：AES256、GENERATED、encrypt/decrypt、GCM/NoPadding、不要求用户认证、encoded-null。
- [x] 密钥生成调用为 1→0→0；fixture 写调用为 2→1→0；跨进程加载同一 alias 并解密原始文件。
- [x] 完整旧 codec 验证 32 record、524288-byte canonical plaintext、524326-byte frame；超过上限和篡改拒绝通过。
- [x] 3 份现场原生报告与归档原字节一致；2 个原始 frame 的现场 SHA 与早期记录一致，选定节点元数据跨阶段一致。
- [x] Root 目视复核 3 张截图，UIAutomator 的阶段、通过状态和行数一致。
- [x] 精确清理已留证并独立确认关闭；[清理补充](../../artifacts/p1-c05-root-g-and-crypto-cleanup-r1-validation.json)，原归档保持清理前状态。

实际 KeyInfo 的 securityLevel 为 software(0)，不是硬件或 StrongBox 证明。8 个 nonce 样本属于一条断言；20 个篡改位置按原命名行计数。报告只公开 frame 摘要，不导出私有 scope UUID、frame 或密钥材料。

密钥生成、加载和 fixture 属于独立 probe；生产 S1 仍只提供 seal/open。本次没有实现 S2 key discovery、bootstrap、floor/WAL、系统投递或 Session/Host 授权，也没有模拟 IO 中崩溃或断电。

证据：[Root 报告](../../artifacts/p1-c05-root-android-inbox-crypto-appuid-r1-validation.json)、[可复核脚本](../../artifacts/c05-root-android-inbox-crypto-appuid-r1-acceptance.py)、[冻结材料](../../artifacts/p1-c05-inbox-crypto-appuid-r68ab27a598cc/source.json)。
