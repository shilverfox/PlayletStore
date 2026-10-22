# C05 Android S1认证封装：独立验收

- [x] 六新作者文件已核原始SHA合入；旧完整codec不改，Android纯native helper无生产caller/React/Files/Session接线。C2生成工程已先冻结，明确不包含此后新增S1。
- [x] Root在无候选metadata的独立副本实际3/3、444条唯一Kotlin/JCA合同例、完整两TU Android SDK36编译通过。默认0pass/3skip按实登记；不是ART/Keystore执行。
- [x] Root另写独立Node审核器，按审定格式重建54份AAD并实际AES-GCM解密，scope/purpose/header/raw digest相符；A/I各27份reference不等于iOS native已实现。真实完整32record canonical524288B/active frame524326B边界与+1拒绝实证。
- [x] 合入后的完整Root `:app:compileReleaseKotlin` 实际3秒成功，新增Crypto class文件存在；没有打包安装或设备运行。
- [x] 原候选首次private constructor编译失败保留。Root首reference审核错误假定负向量含plainBase64，修正审核器后独立重建AAD通过，原失败log保留。Root首merge审核误要求portable副本含结果文档，停止于写源之前；随后误提前执行的旧树编译/default失败另存，不计S1。成功合入后的新完整编译单独记录。
- [ ] 实际AndroidKeyStore、KeyInfo/非导出/256bit来源、iOS CryptoKit/Keychain、bootstrap/head/WAL、Store与OS投递/Session/Host均未通过本片；认证候选不叫Stable/Received/ready。

封装/API见[作者冻结说明](c05-android-inbox-crypto-s1-r1.md)与[Root范围](c05-inbox-crypto-s1-implementation-scope.md)。Node独立审核见[脚本](../../artifacts/c05-root-inbox-crypto-s1-reference.mjs)，原失败与r2成功日志分别保留。
