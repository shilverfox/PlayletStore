# C05 Android S2a：只读密钥发现与首次绑定格式

Root 已审阅完整 S2 提案并核对 17 个输入。仅批准 S2a 在独立 candidate 实施；尚未合入或验收生产实现。[冻结提案及批准范围](../../artifacts/p1-c05-root-android-s2-plan-r1/root-approval.json)。

- [x] 范围：新增 `FoundationDeepLinkInboxKeyProviderV1.kt` 与 `FoundationDeepLinkInboxBootstrapCodecV1.kt`，加完整 runner、wrapper 和独立密码学对照。
- [x] 使用实际 Context 固定 app；bounded namespace discovery 和 load-only KeyInfo 校验。扫描最多 4096 项；达到上限且仍有项目必须拒绝，不能以部分观察判 empty。
- [x] 冻结五 role alias 语法：intent/aes/auth/bound/complete。当前仅解析/发现/加载，不创建 alias 或推进 marker。
- [x] descriptor/FDII binding 只做严格格式与认证验证，raw cap16KiB；完整空 ledger 必须由既有 S1/旧 codec 校验。unknown、重复字段、错误数字/UTF8、trailing 及不同 scope 拒绝。
- [x] AUTH 仅用于 `bootstrap-possession-v1`，不批准未来 saved-state 双用途，不返回通用 key/MAC/seal 服务。
- [x] `openBoundInitial` 必须匹配实际 OS BOUND、准确 binding digest、真实 HMAC/AES 与完整空 ledger。私有封闭结果不表示 Stable/Current/Received 或可执行业务。
- [x] `NoInstallationEvidence` 只表示本次完整观察无材料，不授权初始化；未知/缺失/畸形/OS 错误不 repair/reset。Android 获取系统 noBackup base 的固有 OS 行为不等于创建 Inbox 私有 child。
- [ ] 新代码、模型/真实 JCA 测试、完整 SDK 与宿主编译：待交验。
- [ ] S2b 的 sibling 三 leaf、初始化 IO、INTENT→BOUND→COMPLETE、partial 前缀恢复、实际预算与设备探针：仍待独立评审，不在本片实施。
- [ ] S3 current head/WAL、Store、真实 OS 投递与唯一 Session/Host 接线：后续内容。

既有 Files 六 leaf/预算、prepare-only RO 和 Session/Candidate/Boot 密钥用途保持各自合同。测试模型不得称为真实 AndroidKeyStore/ART；本次不启动设备。
